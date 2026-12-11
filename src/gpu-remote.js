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

async function available(feature) {
    const h = await health();
    if (!h || _disabled) return false;
    return !feature || (h.features || []).includes(feature);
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

module.exports = { enabled: !!BASE, health, available, tts, image, align, mapPool, CONCURRENCY };
