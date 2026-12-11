'use strict';
/**
 * gpu-remote.js — optional client for the APEX Kaggle GPU server
 * (kaggle/apex_gpu_server.py).
 *
 * Fully opt-in. Nothing changes unless APEX_GPU_URL is set. Every call
 * returns null on any failure so callers fall back to the existing local
 * path (Kokoro on CPU, Pollinations, local WhisperX, estimator).
 *
 * Env:
 *   APEX_GPU_URL          e.g. https://xxxx.trycloudflare.com
 *   APEX_GPU_KEY          shared secret (must match API_KEY in the server)
 *   APEX_GPU_CONCURRENCY  parallel requests (default 4)
 *   APEX_GPU_TIMEOUT_MS   per-request timeout (default 95000; tunnel cap is ~100s)
 */

const fs     = require('fs');
const crypto = require('crypto');

const BASE        = (process.env.APEX_GPU_URL || '').trim().replace(/\/+$/, '');
const KEY         = (process.env.APEX_GPU_KEY || '').trim();
const CONCURRENCY = Math.max(1, parseInt(process.env.APEX_GPU_CONCURRENCY || '4', 10));
const TIMEOUT_MS  = Math.max(5000, parseInt(process.env.APEX_GPU_TIMEOUT_MS || '95000', 10));

let _health   = null;   // Promise<object|null>
let _disabled = false;  // set after repeated failures so we stop waiting on a dead server
let _failures = 0;

// ── Tiny semaphore ──────────────────────────────────────────────────────────
let _active = 0;
const _queue = [];
function _acquire() {
    if (_active < CONCURRENCY) { _active++; return Promise.resolve(); }
    return new Promise(r => _queue.push(r));
}
function _release() {
    const next = _queue.shift();
    if (next) next(); else _active--;
}

async function _request(path, body, { raw = false, retries = 2 } = {}) {
    if (!BASE || _disabled) return null;
    for (let attempt = 0; attempt <= retries; attempt++) {
        await _acquire();
        const ctrl  = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        try {
            const res = await fetch(BASE + path, {
                method:  body ? 'POST' : 'GET',
                headers: { 'content-type': 'application/json', 'x-apex-key': KEY },
                body:    body ? JSON.stringify(body) : undefined,
                signal:  ctrl.signal,
            });
            if (!res.ok) {
                const msg = (await res.text().catch(() => '')).slice(0, 200);
                // 4xx (bad input / auth) won't fix itself — don't retry
                if (res.status >= 400 && res.status < 500) {
                    console.warn(`[GPU] ${path} → HTTP ${res.status} ${msg}`);
                    return null;
                }
                throw new Error(`HTTP ${res.status} ${msg}`);
            }
            _failures = 0;
            return raw ? Buffer.from(await res.arrayBuffer()) : await res.json();
        } catch (e) {
            if (attempt === retries) {
                console.warn(`[GPU] ${path} failed: ${e.message}`);
                if (++_failures >= 5) {
                    _disabled = true;
                    console.warn('[GPU] Too many failures — disabling remote GPU for this run (local fallback).');
                }
                return null;
            }
            await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
        } finally {
            clearTimeout(timer);
            _release();
        }
    }
    return null;
}

/** Resolves to the server's /health JSON, or null if not configured/unreachable. Cached. */
function health() {
    if (!BASE) return Promise.resolve(null);
    if (!_health) {
        _health = _request('/health', null, { retries: 3 }).then(h => {
            if (h && h.ok) {
                console.log(`[GPU] Remote GPU server online: ${BASE} | GPUs: ${h.gpus} | image model: ${h.image_model}`);
                return h;
            }
            console.warn('[GPU] APEX_GPU_URL set but server not reachable — using local fallbacks.');
            return null;
        });
    }
    return _health;
}

// Models load progressively on Kaggle. If `feature` is still in the server's
// "loading" list, wait for it (up to APEX_GPU_LOAD_WAIT_MS, default 10 min).
// One shared wait per feature, so parallel callers don't each poll.
const _featureWait = new Map();
async function available(feature) {
    const h = await health();
    if (!h || _disabled) return false;
    if (!feature) return true;
    if ((h.features || []).includes(feature)) return true;
    if (!_featureWait.has(feature)) {
        _featureWait.set(feature, (async () => {
            const deadline = Date.now() + parseInt(process.env.APEX_GPU_LOAD_WAIT_MS || '600000', 10);
            let warned = false;
            while (Date.now() < deadline && !_disabled) {
                const cur = await _request('/health', null, { retries: 1 });
                if (!cur) return false;
                if ((cur.features || []).includes(feature)) {
                    if (warned) console.log(`[GPU] ${feature} ready`);
                    return true;
                }
                if (!(cur.loading || []).includes(feature)) return false;   // failed or not requested
                if (!warned) { console.log(`[GPU] Waiting for '${feature}' to finish loading on Kaggle...`); warned = true; }
                await new Promise(r => setTimeout(r, 5000));
            }
            console.warn(`[GPU] '${feature}' not available — using local fallback.`);
            return false;
        })());
    }
    return _featureWait.get(feature);
}

// ── TTS ─────────────────────────────────────────────────────────────────────
const _ttsMemo = new Map();
/** Memoized: identical (text, voice, speed) requests share one network call. */
function tts(text, voice, speed) {
    const key = crypto.createHash('sha1').update(`${text}\u0000${voice}\u0000${speed}`).digest('hex');
    if (!_ttsMemo.has(key)) {
        _ttsMemo.set(key, (async () => {
            if (!(await available('tts'))) return null;
            const buf = await _request('/tts', { text, voice, speed }, { raw: true });
            return buf && buf.length > 1000 ? buf : null;
        })());
    }
    return _ttsMemo.get(key);
}

// ── Chatterbox (expressive TTS + voice cloning) ─────────────────────────────
// Loads in the background on Kaggle, so we poll /health for up to
// APEX_CHATTERBOX_WAIT_MS (default 8 min) before giving up → Kokoro.
function chatterboxReady() { return available('chatterbox'); }

const _sampleCache = new Map();
async function _loadSample(src) {
    if (!src) return null;
    if (_sampleCache.has(src)) return _sampleCache.get(src);
    const p = (async () => {
        try {
            let buf;
            if (/^https?:\/\//i.test(src)) {
                const res = await fetch(src);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                buf = Buffer.from(await res.arrayBuffer());
            } else {
                buf = fs.readFileSync(require('path').resolve(src));
            }
            const ext = (require('path').extname(src.split('?')[0]) || '.wav').toLowerCase();
            return { b64: buf.toString('base64'), ext };
        } catch (e) {
            console.warn(`[GPU] Voice sample '${src}' could not be read (${e.message}) — using Chatterbox default voice.`);
            return null;
        }
    })();
    _sampleCache.set(src, p);
    return p;
}

const _cbMemo = new Map();
function chatterbox(text, o = {}) {
    const key = crypto.createHash('sha1').update(JSON.stringify([text, o.voiceSample, o.exaggeration, o.cfgWeight, o.temperature])).digest('hex');
    if (!_cbMemo.has(key)) {
        _cbMemo.set(key, (async () => {
            if (!(await chatterboxReady())) return null;
            const sample = await _loadSample(o.voiceSample);
            const job = await _request('/chatterbox', {
                text,
                sample_b64:   sample?.b64 || '',
                sample_ext:   sample?.ext || '.wav',
                exaggeration: o.exaggeration ?? 0.5,
                cfgWeight:    o.cfgWeight ?? 0.5,
                temperature:  o.temperature ?? 0.8,
            });
            if (!job || !job.id) return null;
            const deadline = Date.now() + 10 * 60 * 1000;
            while (Date.now() < deadline) {
                await new Promise(r => setTimeout(r, 2000));
                try {
                    const res = await fetch(`${BASE}/job/${job.id}`, { headers: { 'x-apex-key': KEY } });
                    if (res.status === 202) continue;
                    if (!res.ok) { console.warn(`[GPU] Chatterbox job failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`); return null; }
                    const buf = Buffer.from(await res.arrayBuffer());
                    return buf.length > 1000 ? buf : null;
                } catch (e) { /* transient tunnel hiccup — keep polling */ }
            }
            console.warn('[GPU] Chatterbox job timed out');
            return null;
        })());
    }
    return _cbMemo.get(key);
}

// ── Images ──────────────────────────────────────────────────────────────────
async function image(task) {
    if (!(await available('image'))) return false;
    const buf = await _request('/image', {
        prompt:        task.prompt,
        stylePrefix:   task.stylePrefix || '',
        animeStyle:    task.animeStyle  || '',
        model:         task.model,
        width:         task.width,
        height:        task.height,
        steps:         task.steps,
        guidanceScale: task.guidanceScale,
        negative:      task.negative || '',
        seed:          task.seed,
    }, { raw: true });
    if (!buf || buf.length < 1000) return false;
    fs.writeFileSync(task.outPath, buf);
    return true;
}

// ── Word alignment ──────────────────────────────────────────────────────────
async function align(wavPath, text) {
    if (!(await available('align'))) return null;
    if (!wavPath || !fs.existsSync(wavPath)) return null;
    const res = await _request('/align', {
        audio_b64: fs.readFileSync(wavPath).toString('base64'),
        text,
    });
    return res && Array.isArray(res.words) && res.words.length ? res.words : null;
}

/**
 * Tell the Kaggle server to stop (auto mode). Safe to call many times;
 * only the first call does anything. Also signals via ntfy, which works even
 * if the tunnel is down. Never throws.
 */
let _shutdownSent = false;
async function shutdown(reason = 'done') {
    if (_shutdownSent || !BASE || process.env.APEX_GPU_AUTO_SHUTDOWN !== '1') return;
    _shutdownSent = true;
    _disabled = true;
    console.log(`[GPU] Shutting down Kaggle GPU server (${reason})`);
    const tries = [
        fetch(BASE + '/shutdown', { method: 'POST', headers: { 'x-apex-key': KEY },
                                    signal: AbortSignal.timeout(10000) }),
    ];
    const topic = process.env.APEX_NTFY_TOPIC;
    if (topic) tries.push(fetch(`https://ntfy.sh/${topic}-ctl`, { method: 'POST', body: 'STOP',
                                                                 signal: AbortSignal.timeout(10000) }));
    await Promise.allSettled(tries);
}

/** Run async fn over items with limited concurrency (keeps order of results). */
async function mapPool(items, limit, fn) {
    const out = new Array(items.length);
    let i = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        while (i < items.length) {
            const idx = i++;
            out[idx] = await fn(items[idx], idx);
        }
    });
    await Promise.all(workers);
    return out;
}

module.exports = { shutdown, enabled: !!BASE, health, available, tts, chatterbox, image, align, mapPool, CONCURRENCY };
