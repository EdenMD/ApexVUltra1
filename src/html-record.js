'use strict';
/**
 * html-record.js — APEX Engine v2.5
 * ─────────────────────────────────────────────────────────────────────────
 * Records HTML animations and web pages as video frame sequences,
 * then composites them into scenes exactly like any other layer.
 *
 * SUPPORTS:
 *   - Local HTML files committed to the repo  (src: './animations/chart.html')
 *   - Live public URLs                         (src: 'https://example.com')
 *   - Localhost servers spun up during CI      (src: 'http://localhost:3000')
 *
 * ── AUDIO SYNC (v2.5) ────────────────────────────────────────────────────
 *   Set audioSync: true to defer recording until after TTS + beat generation.
 *   The page then receives a full audio data injection before recording starts.
 *
 *   window.__APEX_AUDIO__ — injected once before recording:
 *     {
 *       words:        [{word, start, end}]   — TTS word timings
 *       beats:        [{t, type, velocity}]  — beat timeline events
 *       amplitudes:   number[]               — TTS RMS per frame (0–1)
 *       bgAmplitudes: number[]               — BG music RMS per frame (0–1)
 *       bpm:          number
 *       duration:     number
 *       fps:          number
 *     }
 *
 *   'apexframe' CustomEvent — dispatched EVERY frame before screenshot:
 *     event.detail: {
 *       t:           number        — current time in seconds
 *       f:           number        — frame index
 *       word:        string|null   — active TTS word at this frame
 *       wordData:    object|null   — full {word, start, end} object
 *       beat:        string|null   — beat type that fired ('kick','snare','hihat'...)
 *       beatData:    object|null   — full {t, type, velocity} object
 *       amplitude:   number        — TTS amplitude (0–1)
 *       bgAmplitude: number        — BG music amplitude (0–1)
 *       bpm:         number
 *     }
 *
 *   HTML usage:
 *     window.addEventListener('apexframe', (e) => {
 *       const { t, word, amplitude, beat } = e.detail;
 *       if (word)           subtitle.textContent = word;
 *       if (beat === 'kick') orb.classList.add('pulse');
 *       bar.style.height   = (amplitude * 200) + 'px';
 *     });
 *
 * ── INTERACTION SCRIPTING ─────────────────────────────────────────────────
 *   interactions: [
 *     // ── Mouse ──
 *     { at: 0.5,  action: 'click',             selector: '#btn' },
 *     { at: 0.8,  action: 'double-click',      selector: '.item' },
 *     { at: 1.0,  action: 'right-click',       selector: '.menu-trigger' },
 *     { at: 1.2,  action: 'hover',             selector: '.card' },
 *     { at: 1.5,  action: 'mouse-move',        x: 540, y: 960, speed: 300 },
 *     { at: 2.0,  action: 'drag',              fromSelector: '.card', toX: 800, toY: 600, duration: 0.6 },
 *     { at: 2.5,  action: 'drag',              fromX: 100, fromY: 200, toX: 800, toY: 1200 },
 *
 *     // ── Keyboard ──
 *     { at: 3.0,  action: 'type',              selector: '#input', text: 'hello', speed: 80 },
 *     { at: 3.5,  action: 'key-press',         key: 'Enter' },
 *     { at: 3.6,  action: 'key-press',         keys: ['Control', 'a'] },
 *     { at: 3.7,  action: 'key-press',         text: 'replace text' },
 *     { at: 3.9,  action: 'clear',             selector: '#input' },
 *     { at: 4.0,  action: 'set-value',         selector: '#count', value: '42' },
 *
 *     // ── Scroll ──
 *     { at: 4.5,  action: 'scroll',            y: 800, speed: 200, easing: 'ease-in-out' },
 *     { at: 5.0,  action: 'scroll-into-view',  selector: '#section-3', behavior: 'smooth' },
 *     { at: 5.5,  action: 'swipe',             x1: 540, y1: 1400, x2: 540, y2: 400, duration: 0.4 },
 *
 *     // ── DOM ──
 *     { at: 6.0,  action: 'add-class',         selector: '.box', className: 'active' },
 *     { at: 6.2,  action: 'remove-class',      selector: '.box', className: 'hidden' },
 *     { at: 6.4,  action: 'toggle-class',      selector: '.box', className: 'glow' },
 *     { at: 6.6,  action: 'set-style',         selector: '.box', styles: { background: 'red', opacity: '0.5' } },
 *     { at: 6.8,  action: 'set-attr',          selector: 'img#hero', attr: 'src', value: './new.png' },
 *     { at: 7.0,  action: 'inject-html',       selector: '#container', html: '<p>Live</p>', mode: 'append' },
 *     { at: 7.2,  action: 'remove-element',    selector: '.old-item' },
 *     { at: 7.4,  action: 'dispatch-event',    selector: '.chart', event: 'dataupdate', detail: { value: 99 } },
 *
 *     // ── Animation ──
 *     { at: 7.6,  action: 'animate-element',   selector: '.orb',
 *                 keyframes: [{ transform: 'scale(1)' }, { transform: 'scale(1.5)' }],
 *                 duration: 400, easing: 'ease-out', fill: 'forwards', wait: true },
 *
 *     // ── Page ──
 *     { at: 8.0,  action: 'zoom',              level: 1.5 },
 *     { at: 8.5,  action: 'local-storage',     key: 'theme', value: 'dark' },
 *     { at: 9.0,  action: 'evaluate',          fn: 'document.title = "Live"' },
 *     { at: 9.2,  action: 'wait',              duration: 0.3 },
 *     { at: 9.5,  action: 'wait-for',          selector: '.loaded', timeout: 5000 },
 *     { at: 9.8,  action: 'focus',             selector: '#input' },
 *     { at: 10.0, action: 'select',            selector: 'select', value: 'option2' },
 *   ]
 *
 * ── CONFIG ────────────────────────────────────────────────────────────────
 *   {
 *     type:       'html-record',
 *     src:        './animations/chart.html',
 *     audioSync:  true,               // NEW: defer recording, inject audio data
 *     duration:   5.0,
 *     fps:        30,
 *     viewport:   { width: 1080, height: 1920 },
 *     x:          0,  y: 0,
 *     width:      1080, height: 1920,
 *     fit:        'cover',
 *     waitFor:    '#ready',
 *     waitMs:     500,
 *     interactions: [ ... ],
 *   }
 * ─────────────────────────────────────────────────────────────────────────
 */

const path  = require('path');
const fs    = require('fs');
const fse   = require('fs-extra');
const crypto = require('crypto');

// ── Puppeteer ─────────────────────────────────────────────────────────────────
let puppeteer = null;
try {
    puppeteer = require('puppeteer');
    console.log('[HTMLRec] Puppeteer loaded ✓');
} catch (_) {}

function getPuppeteer() { return puppeteer; }

async function ensurePuppeteer() {
    if (puppeteer) return true;
    console.error('[HTMLRec] Puppeteer not available.');
    console.error('[HTMLRec] Make sure "puppeteer" is in your npm install step.');
    return false;
}

// ── Main recording function ───────────────────────────────────────────────────

/**
 * Record an HTML page or URL as a PNG frame sequence.
 *
 * @param {object}      layer      — html-record layer definition from config
 * @param {string}      workDir    — engine work directory for temp files
 * @param {number}      fps        — frames per second
 * @param {object|null} audioData  — audio data for audioSync layers (null = no sync)
 * @returns {string[]}             — PNG file paths, one per frame
 */
// ── Device presets ───────────────────────────────────────────────────────────
// Puppeteer's KnownDevices only covers phones/tablets — the entries below
// alias short, memorable names to the exact strings Puppeteer expects.
// Desktop/laptop sizes aren't in KnownDevices at all (there's no "mobile
// emulation" concern for them), so those are hand-rolled plain viewports.
const PHONE_DEVICE_ALIASES = {
    'iphone':          'iPhone 15 Pro',
    'iphone-15':       'iPhone 15',
    'iphone-15-pro':   'iPhone 15 Pro',
    'iphone-se':       'iPhone SE',
    'iphone-13':       'iPhone 13',
    'iphone-13-pro':   'iPhone 13 Pro',
    'ipad':            'iPad Pro 11',
    'ipad-mini':       'iPad Mini',
    'android':         'Pixel 7',
    'pixel':           'Pixel 7',
    'pixel-5':         'Pixel 5',
    'galaxy-s':        'Galaxy S9+',
};

const DESKTOP_DEVICE_PRESETS = {
    'macbook-air':   { width: 1440, height: 900,  deviceScaleFactor: 2, isMobile: false, hasTouch: false, isLandscape: true },
    'macbook-pro':   { width: 1512, height: 982,  deviceScaleFactor: 2, isMobile: false, hasTouch: false, isLandscape: true },
    'laptop':        { width: 1440, height: 900,  deviceScaleFactor: 2, isMobile: false, hasTouch: false, isLandscape: true },
    'desktop':       { width: 1920, height: 1080, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isLandscape: true },
    'desktop-1080p': { width: 1920, height: 1080, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isLandscape: true },
    'desktop-4k':    { width: 3840, height: 2160, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isLandscape: true },
};

// Resolve `layer.device` into a Puppeteer-compatible device descriptor
// ({ viewport, userAgent }) or a plain viewport-only object for desktop
// presets. Returns null if `device` isn't set (falls through to the
// existing plain layer.viewport behavior, fully backward compatible).
function resolveDevicePreset(deviceKey, pup) {
    if (!deviceKey) return null;
    const key = String(deviceKey).toLowerCase();

    if (DESKTOP_DEVICE_PRESETS[key]) {
        return { viewport: DESKTOP_DEVICE_PRESETS[key], userAgent: null };
    }

    const knownName = PHONE_DEVICE_ALIASES[key] || deviceKey;
    const KnownDevices = pup.KnownDevices || pup.devices; // KnownDevices is current; `devices` was the older export name
    const descriptor = KnownDevices && KnownDevices[knownName];
    if (!descriptor) {
        const available = Object.keys(PHONE_DEVICE_ALIASES).concat(Object.keys(DESKTOP_DEVICE_PRESETS));
        throw new Error(
            `[HTMLRec] Unknown device "${deviceKey}". Available: ${available.join(', ')}. ` +
            `(Phone/tablet names are aliases into Puppeteer's own device list — if you need one ` +
            `not aliased here, check Object.keys(puppeteer.KnownDevices) for the exact name and ` +
            `pass it directly.)`
        );
    }
    return descriptor;
}

async function recordHTML(layer, workDir, fps, audioData = null) {
    const pup = getPuppeteer();
    if (!pup) throw new Error('Puppeteer not available');

    // FIX (inline html black screen): must be `let`, not `const` — the inline
    // `layer.html` branch below reassigns it to `inline_<hash>` (used for the
    // frame cache key and logs). With `const` that assignment threw
    // "Assignment to constant variable", recordAllHTML swallowed the error,
    // left _framePaths empty, and drawHTMLRecord painted its #0a0a0a fallback.
    let src             = layer.src || '';
    const duration      = layer.duration || (audioData && audioData.duration) || 3.0;
    const recordFps     = layer.fps || fps || 30;
    const devicePreset  = resolveDevicePreset(layer.device, pup);
    // A device preset's viewport takes over entirely when set — mixing
    // layer.viewport with layer.device would be ambiguous about which wins.
    const viewport      = devicePreset ? devicePreset.viewport : (layer.viewport || { width: 1080, height: 1920 });
    const interactions  = layer.interactions || [];
    const waitFor       = layer.waitFor || null;
    const waitMs        = layer.waitMs || 300;

    const totalFrames = Math.ceil(duration * recordFps);
    const frameMs     = 1000 / recordFps;

    // Resolve src — local file → file:// URL
    //
    // FIX: `src` can carry a query string (e.g. the phone-frame.html wrapper
    // pattern: './animations/phone-frame.html?url=...&w=760&h=1650'). The
    // query string is meant for the PAGE to read via location.search once
    // loaded — it was never meant to be part of the FILESYSTEM path. Passing
    // the whole thing straight into path.resolve()/fs.existsSync() made the
    // code look for a file literally named "phone-frame.html?url=...",
    // which obviously doesn't exist, even though the real file is sitting
    // right there in animations/. Split the query/hash off BEFORE touching
    // the filesystem, then reattach it to the file:// URL afterward — Chrome
    // does support query strings on local file:// URLs, so the wrapper page
    // can still read them via location.search once loaded.
    let url = src;
    if (layer.html && typeof layer.html === 'string') {
        const hash = crypto.createHash('md5').update(layer.html).digest('hex').slice(0, 12);
        const tempDir = path.join(workDir, 'inline-html');
        fse.ensureDirSync(tempDir);
        const tempFilePath = path.join(tempDir, `snippet_${hash}.html`);

        let finalHtml = layer.html.trim();
        if (!/<!DOCTYPE\s+html/i.test(finalHtml) && !/<html/i.test(finalHtml)) {
            finalHtml = `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <style>\n    *, *::before, *::after { box-sizing: border-box; }\n    html, body {\n      margin: 0;\n      padding: 0;\n      width: 100%;\n      height: 100%;\n      overflow: hidden;\n      background: transparent;\n      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;\n    }\n  </style>\n</head>\n<body>\n  ${finalHtml}\n</body>\n</html>`;
        }

        fs.writeFileSync(tempFilePath, finalHtml, 'utf8');
        url = `file://${path.resolve(tempFilePath)}`;
        src = `inline_${hash}`;
    } else if (src && !src.startsWith('http') && !src.startsWith('file://')) {
        const queryIdx  = src.search(/[?#]/);
        const filePart  = queryIdx === -1 ? src : src.slice(0, queryIdx);
        const queryPart = queryIdx === -1 ? ''  : src.slice(queryIdx);

        const abs = path.resolve(process.cwd(), filePart);
        if (!fs.existsSync(abs)) throw new Error(`HTML file not found: ${abs}`);
        url = `file://${abs}${queryPart}`;
    }

    if (!url) {
        throw new Error('[HTMLRec] Layer must specify either "src" or "html".');
    }

    // Frame output directory
    const syncTag    = audioData ? '_audiosync' : '';
    const deviceTag  = layer.device ? `_${sanitizeName(String(layer.device))}` : '';
    const cacheKey = `${sanitizeName(src)}${syncTag}${deviceTag}_${Math.round(duration * 100)}_${recordFps}`;
    const frameDir = path.join(workDir, 'html-frames', cacheKey);
    fse.ensureDirSync(frameDir);

    console.log(`[HTMLRec] Recording: ${src}${audioData ? ' (audio-synced)' : ''}`);
    console.log(`[HTMLRec] Duration : ${duration}s  FPS: ${recordFps}  Frames: ${totalFrames}`);
    console.log(`[HTMLRec] Viewport : ${viewport.width}×${viewport.height}${layer.device ? ` (device: ${layer.device})` : ''}`);

    // FIX (CI hangs / wedged renderer): the previous flag set left Chrome
    // running its full multi-process model (site isolation, background
    // extensions/apps, timer throttling toggles, etc.) inside a GH Actions
    // runner that's also carrying a 6GB Node heap (--max-old-space-size) on a
    // ~7GB box. Under that memory/CPU pressure the renderer process can go
    // unresponsive to CDP commands without actually crashing — screenshots
    // just hang until SHOT_TIMEOUT_MS, over and over, which is exactly the
    // "every frame times out, no recovery" pattern seen in CI. These extra
    // flags trim Chrome's process/memory footprint; they don't fix a wedged
    // renderer once it happens (that's what relaunchBrowser() below is for),
    // but they make wedging less likely in the first place.
    const launchOpts = {
        headless: 'new',
        protocolTimeout: 120_000,  // 2 min per CDP command — safety net, not the real fix (see recoverableScreenshot below)
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-accelerated-2d-canvas',
            '--disable-gpu',
            '--disable-extensions',
            '--disable-component-extensions-with-background-pages',
            '--disable-default-apps',
            '--disable-background-networking',
            '--disable-background-timer-throttling',
            '--disable-backgrounding-occluded-windows',
            '--disable-renderer-backgrounding',
            '--disable-ipc-flooding-protection',
            '--disable-features=TranslateUI,BackForwardCache,site-per-process',
            '--metrics-recording-only',
            '--mute-audio',
            '--no-first-run',
            '--window-size=' + viewport.width + ',' + viewport.height,
        ],
    };

    // Prefer an explicitly configured browser (e.g. apt-installed chromium-browser
    // in CI) over Puppeteer's own managed download, which may not be present.
    const execPath = process.env.PUPPETEER_EXECUTABLE_PATH || layer.executablePath || null;
    if (execPath) launchOpts.executablePath = execPath;

    async function launchBrowser() {
        try {
            return await pup.launch(launchOpts);
        } catch (e) {
            throw new Error(
                `[HTMLRec] Could not launch a browser (${e.message}). ` +
                `Set PUPPETEER_EXECUTABLE_PATH to a valid Chrome/Chromium binary, ` +
                `or run "npx puppeteer browsers install chrome" before rendering.`
            );
        }
    }

    // FIX: page bootstrap is now a function, not inline code, so it can be
    // re-run against a brand-new page after relaunchBrowser() recovers from
    // a wedged renderer (see recoverableScreenshot below). Everything a
    // fresh page needs — viewport/device emulation, animation pause/resume,
    // navigation, audio injection, cursor injection — lives here so recovery
    // reconstructs the exact same starting state as the first attempt.
    async function preparePage(browserInstance) {
        const p = await browserInstance.newPage();

        // Surface page-side errors/warnings in the CI log. Without this,
        // a JS exception inside the casing (a bad CDN load, a null ref,
        // a WebGL context failure, etc.) is completely invisible — the
        // frame just renders blank/wrong with no clue why.
        p.on('console', (msg) => {
            const type = msg.type();
            if (type === 'error' || type === 'warning') {
                console.log(`[Page ${type}] ${msg.text()}`);
            }
        });
        p.on('pageerror', (err) => {
            console.log(`[Page error] ${err.message}`);
        });
        p.on('requestfailed', (req) => {
            console.log(`[Page request failed] ${req.url()} — ${req.failure()?.errorText || 'unknown'}`);
        });

        if (devicePreset && devicePreset.userAgent) {
        // Full device descriptor (phone/tablet) — sets viewport, userAgent,
        // and touch emulation together. This is what actually makes a site
        // render its mobile layout: many sites branch on UA sniffing or
        // `(pointer: coarse)` media queries, not just viewport width, so
        // setViewport() alone with a narrow width can silently still render
        // the desktop layout squeezed into a small window.
        await p.emulate(devicePreset);
    } else {
        await p.setViewport({
            width: viewport.width,
            height: viewport.height,
            deviceScaleFactor: viewport.deviceScaleFactor ?? 1,
            isMobile: viewport.isMobile ?? false,
            hasTouch: viewport.hasTouch ?? false,
        });
    }

    // Disable animations initially — we control time manually
    await p.addStyleTag({
        content: `*, *::before, *::after {
            animation-play-state: paused !important;
            transition-duration: 0s !important;
        }`,
    });

    // ── Inject audio + generic config data BEFORE navigation ───────────────
    // FIX (real bug, not a style choice): this used to run via p.evaluate()
    // AFTER p.goto() resolved. That's too late for any page whose own
    // inline <script> reads window.__APEX_DATA__/__APEX_AUDIO__
    // synchronously at load (e.g. recap-board.html reads it, renders, and
    // sets data-ready="1" all in one synchronous pass while the document is
    // still parsing) — that script has already run and consumed
    // `undefined` long before p.goto() even returns, since script execution
    // happens as part of navigation/parsing, not after it finishes. The old
    // post-navigation injection landed the data in the page, but only
    // *after* the page had already rendered its empty/default state — the
    // exact symptom: static content only, injected data never shows.
    // page.evaluateOnNewDocument() runs the given function before any of
    // the target document's own scripts, on every subsequent navigation —
    // that's the fix: inject pre-nav instead of post-nav.
    if (audioData) {
        const audioPayload = {
            words:        audioData.words        || [],
            beats:        audioData.beats        || [],
            amplitudes:   Array.from(audioData.amplitudes    || []),
            bgAmplitudes: Array.from(audioData.bgAmplitudes  || []),
            asmrEvents:   audioData.asmrEvents    || [],
            asmrType:     audioData.asmrType      || null,
            bpm:          audioData.bpm           || 0,
            duration:     audioData.duration      || duration,
            fps:          recordFps,
        };
        await p.evaluateOnNewDocument((data) => {
            window.__APEX_AUDIO__ = data;
            window.__APEX_TIME__  = 0;
        }, audioPayload);
        console.log(`[HTMLRec] Audio injected (pre-nav): ${audioPayload.words.length} words, ${audioPayload.beats.length} beats, bpm=${audioPayload.bpm}`);
    }

    // Any config can set `layer.data` to ANY JSON-serializable value — an
    // object, array, whatever — and it lands in the recorded page as
    // window.__APEX_DATA__ before the page's own scripts run. No shape is
    // assumed or enforced here — that's the page template's job.
    if (layer.data !== undefined) {
        try {
            await p.evaluateOnNewDocument((data) => { window.__APEX_DATA__ = data; }, layer.data);
            console.log(`[HTMLRec] Data injected (pre-nav): ${JSON.stringify(layer.data).length} bytes as window.__APEX_DATA__`);
        } catch (e) {
            console.warn(`[HTMLRec] layer.data injection failed (${e.message}) — is it JSON-serializable? Functions/circular refs won't survive structured clone.`);
        }
    }

    // Navigate
    try {
        await p.goto(url, { waitUntil: 'networkidle0', timeout: 30_000 });
    } catch (e) {
        await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    }

    if (waitFor) {
        try { await p.waitForSelector(waitFor, { timeout: 10_000 }); }
        catch (_) { console.warn(`[HTMLRec] waitFor '${waitFor}' not found — continuing`); }
    }

    if (waitMs > 0) {
        await p.evaluate(ms => new Promise(r => setTimeout(r, ms)), waitMs);
    }

    // Re-enable animations
    await p.evaluate(() => {
        const s = document.createElement('style');
        s.textContent = '*, *::before, *::after { animation-play-state: running !important; }';
        document.head.appendChild(s);
    });

    // ── Cursor injection ──────────────────────────────────────────────────
    const cursorCfg = layer.cursor !== undefined
        ? layer.cursor
        : { style: 'dot', color: '#ff3b3b', size: 28, glow: true };

    if (cursorCfg) {
        await p.evaluate((cfg) => {
            const hideStyle = document.createElement('style');
            hideStyle.textContent = '* { cursor: none !important; }';
            document.head.appendChild(hideStyle);

            const el    = document.createElement('div');
            el.id       = '__apex_cursor__';
            const size  = cfg.size  || 28;
            const color = cfg.color || '#ff3b3b';
            const glow  = cfg.glow !== false;
            const style = cfg.style || 'dot';

            let css = `
                position: fixed;
                width: ${size}px; height: ${size}px;
                pointer-events: none;
                z-index: 2147483647;
                transform: translate(-50%, -50%);
                transition: transform 0.08s ease;
                left: -100px; top: -100px;
            `;

            if (style === 'dot') {
                css += `background:${color}; border-radius:50%;
                    ${glow ? `box-shadow:0 0 ${size}px ${color},0 0 ${size*2}px ${color}55;` : ''}`;
            } else if (style === 'circle') {
                css += `background:transparent; border-radius:50%; border:3px solid ${color};
                    ${glow ? `box-shadow:0 0 ${size/2}px ${color};` : ''}`;
            } else if (style === 'crosshair') {
                css += 'background:transparent; border:none;';
                const xs = document.createElement('style');
                xs.textContent = `
                    #__apex_cursor__::before,#__apex_cursor__::after{content:'';position:absolute;background:${color};${glow?`box-shadow:0 0 6px ${color};`:''}}
                    #__apex_cursor__::before{width:2px;height:100%;left:50%;top:0;transform:translateX(-50%);}
                    #__apex_cursor__::after{height:2px;width:100%;top:50%;left:0;transform:translateY(-50%);}
                `;
                document.head.appendChild(xs);
            } else if (style === 'spotlight') {
                css += `background:radial-gradient(circle,${color}33 0%,transparent 70%);border-radius:50%;
                    width:${size*3}px;height:${size*3}px;border:2px solid ${color}66;`;
            } else if (style === 'ring') {
                css += `background:transparent;border-radius:50%;border:2px solid ${color};
                    ${glow?`box-shadow:0 0 8px ${color},inset 0 0 8px ${color}44;`:''}`;
                const inner = document.createElement('div');
                inner.style.cssText = `position:absolute;width:${size/3}px;height:${size/3}px;
                    background:${color};border-radius:50%;top:50%;left:50%;
                    transform:translate(-50%,-50%);${glow?`box-shadow:0 0 6px ${color};`:''}`;
                el.appendChild(inner);
            }

            el.style.cssText = css;
            document.body.appendChild(el);
            document.addEventListener('mousemove', e => {
                el.style.left = e.clientX + 'px';
                el.style.top  = e.clientY + 'px';
            });
            document.addEventListener('mousedown', () => {
                el.style.transform = 'translate(-50%,-50%) scale(0.75)';
            });
            document.addEventListener('mouseup', () => {
                el.style.transform = 'translate(-50%,-50%) scale(1)';
            });
        }, cursorCfg);

        const vp = layer.viewport || { width: 1080, height: 1920 };
        await p.mouse.move(vp.width / 2, vp.height / 2);
    }

        // ── Iframe interaction target (phone-frame.html wrapper pattern) ───
        // When a layer records a wrapper page that embeds the real target
        // site in an <iframe> (see animations/phone-frame.html), selectors
        // in `interactions` are meant to match the SITE's DOM, not the
        // wrapper's. Page.$()/page.evaluate() only ever see the top-level
        // document, so without this, every interaction would silently miss
        // (querySelector returns null for anything inside the iframe).
        // Stashing the resolved Frame on the page object itself (rather than
        // threading a second return value through preparePage's caller)
        // keeps relaunchBrowser()'s replay logic working unchanged — it
        // already just calls preparePage() again and reuses whatever it
        // gets back.
        p.__apexTargetFrame = null;
        if (layer.iframeSelector) {
            try {
                const frameHandle = await p.waitForSelector(layer.iframeSelector, { timeout: 10_000 });
                const childFrame  = await frameHandle.contentFrame();
                if (childFrame) {
                    p.__apexTargetFrame = childFrame;
                } else {
                    console.warn(`[HTMLRec] iframeSelector '${layer.iframeSelector}' matched an element with no contentFrame — interactions will run against the wrapper page instead.`);
                }
            } catch (e) {
                console.warn(`[HTMLRec] iframeSelector '${layer.iframeSelector}' not found (${e.message}) — interactions will run against the wrapper page instead.`);
            }
        }

        return p;
    }

    // ── Virtual time engine ──────────────────────────────────────────────
    // FIX (frame-accuracy): without this, the page's own clock (Date.now,
    // performance.now, requestAnimationFrame, and — critically — the
    // browser's internal compositor clock that drives native CSS
    // @keyframes/transitions) runs on real wall-clock time, while this loop
    // captures frames as fast as it can with no pacing. On a fast CI run,
    // more frames get captured than real time elapses, under-sampling the
    // animation (it looks slow-motion / doesn't complete a full cycle in
    // the expected duration); on a slow run, the opposite. Either way the
    // result isn't reproducible run-to-run, and doesn't match the layer's
    // stated `duration`.
    //
    // CDP's Emulation.setVirtualTimePolicy replaces the browser's actual
    // internal time source for this page — not a JS-side monkey-patch of
    // Date.now/performance.now (which would miss native CSS animations
    // entirely, since those are driven by the compositor, not the JS
    // engine). 'advance' policy does NOT block on pending network activity
    // (only 'pauseIfNetworkFetchesPending' does, and that mode is known to
    // be unreliable) — real fetches/XHRs on a live interaction-demo page
    // keep resolving on their own schedule, unaffected.
    //
    // Opt out with `layer.realTime: true` if a page genuinely depends on
    // real timers behaving normally (rare — e.g. something polling a
    // real clock display, or timing itself against actual elapsed wall time).
    //
    // FIX (root cause of the audio-synced wedge): audio-synced layers call
    // page.evaluate() to dispatch the 'apexframe' CustomEvent on EVERY
    // frame, on top of the Emulation.setVirtualTimePolicy advance call this
    // engine already does every frame, on top of the screenshot itself —
    // three CDP round-trips per frame instead of two. That's the exact
    // "constant stream of extra Emulation.* traffic alongside screenshots"
    // pattern known to trigger the Puppeteer/Chrome captureScreenshot hang
    // (puppeteer/puppeteer#12712), and it reproduces deterministically even
    // on a freshly relaunched browser — which is what we actually observed
    // in CI (2 clean relaunches, same failure point both times). That
    // rules out generic memory/CPU contention as the trigger for this
    // layer type specifically.
    //
    // Virtual time also buys nothing for this class of layer: audio-synced
    // pages are meant to be driven entirely by the injected frame data
    // (amplitude/beat/word), not by the browser's native animation clock —
    // there's no @keyframes/rAF loop that needs frame-accurate virtual time
    // to render correctly. Real-time pacing (the existing !vtEnabled
    // fallback below) is sufficient and removes the extra Emulation.*
    // traffic entirely. Set `layer.frameAccurate: true` to opt back into
    // virtual time for an audio-synced layer that genuinely has its own
    // native CSS animations running independent of the apexframe dispatch.
    //
    // FIX (this run's failure): a LIVE external URL is a second, independent
    // reason to skip virtual time by default, unrelated to audio sync. Local
    // static HTML files have no real ongoing network/background-JS activity
    // once loaded, so freezing their clock via virtual time is clean. A live
    // external site keeps real requests going after load (fonts, analytics,
    // polling, etc.) — those don't resolve cleanly while the page's clock is
    // frozen/stepped by Emulation.setVirtualTimePolicy, and the renderer can
    // end up waiting on a compositor frame that depends on one of those
    // never-resolving-under-VT tasks. That's consistent with what we saw:
    // navigation and waitFor both completed normally, and only the
    // screenshot itself (which needs a committed compositor frame) hung —
    // for the full 45s frame-0 grace period, not a "just needs longer"
    // amount of time. There's also no real benefit to virtual time here:
    // we're recording the site's actual live behavior, not a fixed-duration
    // authored animation with a "correct" playback speed to match.
    // `layer.frameAccurate: true` still opts back in if a specific live
    // page genuinely needs frame-accurate timing.
    //
    // FIX (phone-frame.html case): a layer with `iframeSelector` set is the
    // SAME situation even when its own top-level `src` is a local file —
    // that's exactly what the phone-frame.html wrapper is: a local shell
    // whose whole purpose is embedding a live external site in an iframe.
    // The live background activity (and the VT-freeze conflict with it) is
    // happening one level down, not at the top-level src, so checking only
    // `src` missed it entirely. Any layer that declares iframeSelector is
    // treated as "has embedded live content" for this purpose, regardless
    // of how the target URL got into that iframe.
    const isLiveUrl = /^https?:\/\//i.test(src) || !!layer.iframeSelector;

    async function startVirtualTime(p) {
        if (layer.realTime === true) return { client: null, enabled: false };
        if (audioData && layer.frameAccurate !== true) {
            console.log(`[HTMLRec] Audio-synced layer — skipping virtual time by default (real-time pacing is sufficient; set layer.frameAccurate: true to override).`);
            return { client: null, enabled: false };
        }
        if (isLiveUrl && layer.frameAccurate !== true) {
            console.log(`[HTMLRec] Live external content (direct URL or framed via iframeSelector) — skipping virtual time by default (real background network/JS activity doesn't play well with a frozen page clock; set layer.frameAccurate: true to override).`);
            return { client: null, enabled: false };
        }
        try {
            const client = await p.target().createCDPSession();
            await client.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
            return { client, enabled: true };
        } catch (e) {
            console.warn(`[HTMLRec] Virtual time unavailable (${e.message}) — falling back to real-time capture, frame timing may drift.`);
            return { client: null, enabled: false };
        }
    }

    // ── Launch + prepare the first browser/page ──────────────────────────
    // `browser`, `page`, `vtClient`, `vtEnabled` are `let` (not `const`)
    // specifically so relaunchBrowser() below can swap in a fresh instance
    // of each mid-recording without restructuring the frame loop that reads
    // them — every reference to `page`/`vtClient`/`vtEnabled` after this
    // point always sees whatever the most recent (re)launch assigned.
    let browser    = await launchBrowser();
    let page       = await preparePage(browser);
    let vtSession  = await startVirtualTime(page);
    let vtClient   = vtSession.client;
    let vtEnabled  = vtSession.enabled;

    async function advanceVirtualTime(ms) {
        return new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; vtClient.off('Emulation.virtualTimeBudgetExpired', finish); resolve(); } };
            vtClient.on('Emulation.virtualTimeBudgetExpired', finish);
            vtClient.send('Emulation.setVirtualTimePolicy', { policy: 'advance', budget: ms })
                .catch(finish);
            // Safety net — never let a stalled budget-expired event hang the recording.
            setTimeout(finish, Math.max(200, ms * 4));
        });
    }

    // FIX: Page.captureScreenshot is a known source of hangs under headless
    // Chrome + the CDP protocol (puppeteer/puppeteer#12712) — it can simply
    // never resolve, independent of page complexity. Under CI memory/CPU
    // pressure (see the launch-flags comment above) this stops being a rare
    // one-off and becomes a wedged renderer: EVERY subsequent screenshot on
    // that page times out too, because the process itself has stopped
    // responding to CDP — no amount of waiting or per-screenshot retrying
    // fixes that, only a fresh renderer process does. Rather than let one
    // stuck frame (or a fully wedged page) take down an entire multi-minute
    // recording, or silently duplicate hundreds of frames while burning
    // 15s each:
    //   1. Every screenshot is bounded (SHOT_TIMEOUT_MS). No same-page retry
    //      (see below for why).
    //   2. A few consecutive failures → relaunchBrowser() closes the wedged
    //      browser entirely and starts a fresh one, replaying navigation,
    //      audio injection, and any interactions already fired — this is
    //      the actual fix for CDP wedging, not just disabling virtual time.
    //   3. If relaunching doesn't help (repeat wedging) or the relaunch
    //      budget is exhausted, fall back to duplicating the previous frame
    //      so a handful of bad frames don't sink the whole recording.
    //   4. A hard failure-budget guard aborts the layer outright once it's
    //      clear the renderer isn't recovering — this is what actually
    //      stops a single wedged layer from consuming the entire CI job's
    //      145-minute timeout one 15s screenshot at a time.
    // FIX: give frame 0 more room before giving up. Frame 0 is the one
    // screenshot that has no fallback if it fails (there's no previous
    // frame to duplicate) — a real, slow-loading site (cold-starting
    // server, heavy first paint, slow assets) can legitimately take longer
    // than SHOT_TIMEOUT_MS to be ready to render, and that's a very
    // different situation from a wedged renderer. Rather than raise
    // SHOT_TIMEOUT_MS globally (which would just make genuine-wedge
    // detection slower for the other ~99% of frames), only these two
    // moments get extra grace:
    //   - frameIndex 0 of the whole recording (no fallback exists yet)
    //   - the first screenshot right after a relaunch (fresh navigation,
    //     page may still be settling in — same situation as frame 0, just
    //     mid-recording)
    // Every other frame still uses the tight SHOT_TIMEOUT_MS so a genuinely
    // wedged renderer is still caught fast.
    const SHOT_TIMEOUT_MS          = 15_000;
    const FIRST_FRAME_TIMEOUT_MS   = 45_000;
    const POST_RELAUNCH_TIMEOUT_MS = 25_000;
    const MAX_CONSECUTIVE_FAIL = 2;
    const MAX_RELAUNCHES       = 2;     // total browser relaunches allowed per layer
    const MIN_FRAMES_FOR_BUDGET_CHECK = 10;
    const MAX_FAILURE_RATIO    = 0.5;   // abort if >50% of attempted frames have failed
    let consecutiveFailures    = 0;
    let totalFailures          = 0;
    let relaunchCount          = 0;
    let interactionIdx         = 0;      // declared here (not just below) so relaunchBrowser can replay fired interactions
    let justRelaunched         = false;  // set by relaunchBrowser(), consumed by the next recoverableScreenshot call

    async function withTimeout(promise, ms) {
        let timer;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
        });
        try { return await Promise.race([promise, timeout]); }
        finally { clearTimeout(timer); }
    }

    async function relaunchBrowser() {
        relaunchCount++;
        console.warn(`\n[HTMLRec] Renderer appears wedged — relaunching browser (attempt ${relaunchCount}/${MAX_RELAUNCHES}).`);

        if (vtClient) { try { await vtClient.detach(); } catch (_) {} }
        try { await browser.close(); } catch (_) {}

        browser = await launchBrowser();
        page    = await preparePage(browser);

        const vtSession = await startVirtualTime(page);
        vtClient  = vtSession.client;
        vtEnabled = vtSession.enabled;

        // The fresh page reloaded from t=0 — fast-forward virtual time to the
        // frame we were actually on so the animation doesn't visibly jump
        // backward after recovery. Best-effort only: this restores the
        // page's *clock*, not DOM mutations from earlier interactions, which
        // is why those are replayed separately just below.
        if (vtEnabled && lastFrameT > 0) {
            await advanceVirtualTime(lastFrameT * 1000);
        }

        // Replay interactions that had already fired on the wedged page —
        // otherwise any DOM state they caused (clicks, typed text, class
        // toggles, etc.) is silently lost on the new page.
        if (interactionIdx > 0) {
            console.warn(`[HTMLRec] Replaying ${interactionIdx} interaction(s) fired before the relaunch.`);
            for (let i = 0; i < interactionIdx; i++) {
                await runInteraction(page.__apexTargetFrame || page, interactions[i], page).catch(e =>
                    console.warn(`[HTMLRec] Replayed interaction '${interactions[i].action}' failed: ${e.message}`)
                );
            }
        }

        consecutiveFailures = 0;
        justRelaunched      = true;
    }

    async function recoverableScreenshot(framePath, lastGoodFramePath, frameIndex, allowRelaunch = true) {
        const isFirstFrameEver  = frameIndex === 0 && !lastGoodFramePath;
        const isFirstAfterRelaunch = justRelaunched;
        const effectiveTimeout =
            isFirstFrameEver      ? FIRST_FRAME_TIMEOUT_MS :
            isFirstAfterRelaunch  ? POST_RELAUNCH_TIMEOUT_MS :
            SHOT_TIMEOUT_MS;
        justRelaunched = false; // consumed regardless of outcome — only the very next attempt gets the grace period

        try {
            await withTimeout(
                page.screenshot({ path: framePath, type: 'png', fullPage: false }),
                effectiveTimeout
            );
            consecutiveFailures = 0;
            return framePath;
        } catch (e) {
            const tier = isFirstFrameEver ? 'frame-0' : isFirstAfterRelaunch ? 'post-relaunch' : 'normal';
            console.warn(`\n[HTMLRec] Screenshot failed (${e.message}) [${tier} timeout: ${effectiveTimeout}ms]`);
            // Deliberately NOT retrying page.screenshot() on the same page here:
            // Promise.race() above doesn't cancel the underlying call, so a
            // retry would fire a second screenshot to the same framePath while
            // the first (abandoned, but still potentially running) one could
            // still write to it in the background — a real risk of a
            // corrupted/conflicting file. If the page is genuinely wedged, a
            // same-page retry won't help anyway — see relaunchBrowser above.
        }

        consecutiveFailures++;
        totalFailures++;

        if (allowRelaunch && consecutiveFailures >= MAX_CONSECUTIVE_FAIL && relaunchCount < MAX_RELAUNCHES) {
            try {
                await relaunchBrowser();
                // One retry against the fresh browser for this same frame —
                // allowRelaunch=false so a second failure right after a
                // relaunch falls through to frame duplication / budget-check
                // below instead of recursing into another relaunch attempt.
                return await recoverableScreenshot(framePath, lastGoodFramePath, frameIndex, false);
            } catch (relaunchErr) {
                console.warn(`[HTMLRec] Relaunch failed (${relaunchErr.message}) — falling back to frame duplication.`);
            }
        } else if (relaunchCount >= MAX_RELAUNCHES && consecutiveFailures >= MAX_CONSECUTIVE_FAIL) {
            // We've already burned every relaunch attempt and it's STILL
            // failing back-to-back on a fresh browser — that rules out a
            // transient wedge and points at something deterministic (e.g.
            // this exact layer/traffic pattern triggering the hang). Don't
            // spend the next 100+ frames duplicating one failure at a time
            // waiting for the ratio check below to catch up; abort now.
            throw new Error(
                `Aborting recording — screenshots kept failing after exhausting all ${MAX_RELAUNCHES} browser ` +
                `relaunches (${totalFailures} total failures so far). This isn't a transient CDP hiccup.`
            );
        } else if (vtEnabled && consecutiveFailures >= MAX_CONSECUTIVE_FAIL) {
            console.warn(`[HTMLRec] Relaunch budget exhausted (${relaunchCount}/${MAX_RELAUNCHES}) — disabling virtual time for the rest of this recording.`);
            vtEnabled = false;
        }

        // Hard budget guard — once a meaningful sample of frames has failed
        // even after relaunch attempts, the renderer isn't going to
        // self-heal. Abort THIS layer now (existing per-layer error handling
        // in the caller skips it) rather than let the loop grind through
        // every remaining frame at SHOT_TIMEOUT_MS each — that arithmetic is
        // exactly how one wedged layer ate the entire 145-minute CI job.
        const framesAttempted = frameIndex + 1;
        if (framesAttempted >= MIN_FRAMES_FOR_BUDGET_CHECK && (totalFailures / framesAttempted) > MAX_FAILURE_RATIO) {
            throw new Error(
                `Aborting recording — ${totalFailures}/${framesAttempted} frames failed and the renderer did not ` +
                `recover after ${relaunchCount} relaunch attempt(s). Not worth burning the rest of the CI budget on this layer.`
            );
        }

        if (lastGoodFramePath && fs.existsSync(lastGoodFramePath)) {
            fs.copyFileSync(lastGoodFramePath, framePath);
            console.warn(`[HTMLRec] Reused previous frame for ${path.basename(framePath)} (screenshot failed).`);
            return framePath;
        }

        // No previous frame to fall back to — this only happens if frame 0
        // itself fails twice (even post-relaunch), which points at the
        // page/site not being loadable at all rather than mid-recording CDP
        // contention. Don't fabricate a placeholder or leave a silent gap in
        // the sequence — throw and let the existing per-layer error handling
        // in the caller take over (that layer gets skipped/reverted, not the
        // whole render).
        throw new Error(`First frame could not be captured: ${framePath}`);
    }

    // ── Frame capture loop ────────────────────────────────────────────────
    const framePaths   = [];
    let lastGoodFrame   = null;
    let lastFrameT      = 0;

    for (let f = 0; f < totalFrames; f++) {
        const frameT    = f / recordFps;
        const framePath = path.join(frameDir, `frame_${String(f).padStart(6, '0')}.png`);

        // Advance the page's own clock by exactly one frame's worth of time
        // before doing anything else this iteration — frame 0 captures the
        // page's initial state at t=0, unadvanced.
        if (vtEnabled && f > 0) {
            await advanceVirtualTime(frameMs);
        }

        // Fire due interactions
        while (
            interactionIdx < interactions.length &&
            interactions[interactionIdx].at <= frameT
        ) {
            const action = interactions[interactionIdx];
            const target = page.__apexTargetFrame || page;
            await runInteraction(target, action, page).catch(e =>
                console.warn(`[HTMLRec] Interaction '${action.action}' at t=${action.at} failed: ${e.message}`)
            );
            // Keep the wrapper's drawn cursor (phone-frame.html) in sync when
            // interactions run inside an iframe — see that file's header
            // comment for why passive mousemove tracking can't do this on
            // its own across a frame boundary. No-op if the wrapper doesn't
            // define __apexSetCursor (e.g. a plain, non-iframe recording).
            if (page.__apexTargetFrame && action.selector) {
                try {
                    const el = await target.$(action.selector);
                    const box = el && await el.boundingBox();
                    if (box) {
                        await page.evaluate((x, y) => {
                            if (window.__apexSetCursor) window.__apexSetCursor(x, y);
                        }, box.x + box.width / 2, box.y + box.height / 2).catch(() => {});
                    }
                } catch (_) { /* best-effort only — never fail the recording over cursor cosmetics */ }
            }
            interactionIdx++;
        }

        // ── Audio frame dispatch ──────────────────────────────────────────
        if (audioData) {
            const amp       = audioData.amplitudes   ? (audioData.amplitudes[f]   || 0) : 0;
            const bgAmp     = audioData.bgAmplitudes ? (audioData.bgAmplitudes[f] || 0) : 0;
            const frameDurS = 1 / recordFps;
            const word      = (audioData.words || []).find(w => frameT >= w.start && frameT < w.end) || null;
            const beat      = (audioData.beats || []).find(b => Math.abs(b.t - frameT) < frameDurS * 1.5) || null;
            const asmrEvent = (audioData.asmrEvents || []).find(e => Math.abs(e.t - frameT) < frameDurS * 1.5) || null;

            await page.evaluate((fd) => {
                window.__APEX_TIME__ = fd.t;
                window.dispatchEvent(new CustomEvent('apexframe', { detail: fd }));
            }, {
                t:           frameT,
                f,
                word:        word ? word.word  : null,
                wordData:    word,
                beat:        beat ? beat.type  : null,
                beatData:    beat,
                asmr:        asmrEvent ? asmrEvent.type : null,
                asmrData:    asmrEvent,
                asmrType:    audioData.asmrType || null,
                amplitude:   amp,
                bgAmplitude: bgAmp,
                bpm:         audioData.bpm || 0,
            }).catch(() => {});
        }

        // Screenshot — bounded, retried, and self-healing (see recoverableScreenshot above)
        const capturedPath = await recoverableScreenshot(framePath, lastGoodFrame, f);
        if (capturedPath) {
            framePaths.push(capturedPath);
            lastGoodFrame = capturedPath;
        }
        lastFrameT = frameT;

        // Fallback pacing ONLY — under virtual time control (the normal
        // case), advanceVirtualTime() at the top of the loop already handles
        // this exactly, and this real-time wait would just double-pace on
        // top of it for no correctness benefit. This path only runs if CDP
        // virtual time was unavailable and we fell back to real-time capture.
        if (!vtEnabled) {
            await page.evaluate(ms => new Promise(r => {
                const start = performance.now();
                requestAnimationFrame(function tick(now) {
                    if (now - start >= ms) return r();
                    requestAnimationFrame(tick);
                });
                setTimeout(r, ms);
            }), frameMs).catch(() => {});
        }

        if (f % 30 === 0) {
            process.stdout.write(`\r[HTMLRec] Captured ${f + 1}/${totalFrames} frames`);
        }
    }

    process.stdout.write(`\r[HTMLRec] Captured ${totalFrames}/${totalFrames} frames ✓\n`);
    if (vtClient) { try { await vtClient.detach(); } catch (_) {} }
    await browser.close();
    return framePaths;
}

// ── Interaction executor ──────────────────────────────────────────────────────
//
// `content` is where selectors get resolved — either the top-level `page`,
// or (when a layer uses the phone-frame.html iframe wrapper pattern) the
// embedded site's Frame. `page` is always the real Puppeteer Page, needed
// because .mouse / .keyboard / .touchscreen only exist there — Frame has no
// concept of "the input device," only "a document to query." Puppeteer
// still resolves element coordinates from a Frame to page-absolute
// viewport coordinates automatically, so page.mouse.move()/click() work
// correctly on iframe-nested elements once you have their boundingBox().
async function runInteraction(content, action, page) {
    page = page || content; // backward-compatible default for any 1-2-arg caller
    switch (action.action) {

        // ── Mouse ────────────────────────────────────────────────────────────

        case 'click': {
            const el = await content.$(action.selector);
            if (el) await el.click({ delay: action.delay || 0 });
            break;
        }

        case 'double-click': {
            // Double-click an element
            const el = await content.$(action.selector);
            if (el) await el.click({ clickCount: 2, delay: action.delay || 50 });
            break;
        }

        case 'right-click': {
            // Right-click — fires contextmenu event
            const el = await content.$(action.selector);
            if (el) await el.click({ button: 'right', delay: action.delay || 0 });
            break;
        }

        case 'hover': {
            const el = await content.$(action.selector);
            if (el) await el.hover();
            break;
        }

        case 'mouse-move': {
            // Smooth animated mouse movement — always page-level; there's no
            // per-frame notion of "the mouse."
            const mx    = action.x || 540;
            const my    = action.y || 960;
            const spd   = action.speed || 400;
            const curX  = await page.evaluate(() => window._apexMouseX || 540);
            const curY  = await page.evaluate(() => window._apexMouseY || 960);
            const dist  = Math.sqrt(Math.pow(mx - curX, 2) + Math.pow(my - curY, 2));
            const durMs = Math.max((dist / spd) * 1000, 100);
            const steps = Math.ceil(durMs / 16);
            for (let s = 0; s <= steps; s++) {
                const p  = s / steps;
                const ep = p < 0.5 ? 2 * p * p : -1 + (4 - 2 * p) * p;
                await page.mouse.move(
                    curX + (mx - curX) * ep,
                    curY + (my - curY) * ep
                );
                await sleep(16);
            }
            await page.evaluate((x, y) => { window._apexMouseX = x; window._apexMouseY = y; }, mx, my);
            break;
        }

        case 'drag': {
            // Drag from fromSelector/fromX,fromY to toSelector/toX,toY
            // { fromSelector?, fromX?, fromY?, toSelector?, toX?, toY?, duration?, easing? }
            let startX, startY, endX, endY;

            if (action.fromSelector) {
                const el  = await content.$(action.fromSelector);
                if (!el) break;
                const box = await el.boundingBox();
                startX = box.x + box.width  / 2;
                startY = box.y + box.height / 2;
            } else {
                startX = action.fromX || 0;
                startY = action.fromY || 0;
            }

            if (action.toSelector) {
                const el  = await content.$(action.toSelector);
                if (!el) break;
                const box = await el.boundingBox();
                endX = box.x + box.width  / 2;
                endY = box.y + box.height / 2;
            } else {
                endX = action.toX || 0;
                endY = action.toY || 0;
            }

            const dragDur = (action.duration || 0.5) * 1000;
            const steps   = Math.ceil(dragDur / 16);
            const easeFns = {
                'linear':      p => p,
                'ease-in':     p => p * p,
                'ease-out':    p => p * (2 - p),
                'ease-in-out': p => p < 0.5 ? 2 * p * p : -1 + (4 - 2 * p) * p,
            };
            const ef = easeFns[action.easing || 'ease-in-out'];

            await page.mouse.move(startX, startY);
            await page.mouse.down();
            for (let s = 1; s <= steps; s++) {
                const p = ef(Math.min(s / steps, 1));
                await page.mouse.move(startX + (endX - startX) * p, startY + (endY - startY) * p);
                await sleep(dragDur / steps);
            }
            await page.mouse.up();
            break;
        }

        // ── Keyboard ─────────────────────────────────────────────────────────

        case 'type': {
            const el = await content.$(action.selector);
            if (el) {
                await el.click();
                await el.type(action.text || '', { delay: action.speed || 50 });
            }
            break;
        }

        case 'key-press': {
            // Single key:   { key: 'Enter' }
            // Combo:        { keys: ['Control', 'a'] }
            // Type text:    { text: 'hello world' }
            // Always page-level: keyboard events go to whatever element
            // currently has DOM focus, which the browser correctly routes
            // into an iframe on its own if a click/type there set focus.
            if (action.text) {
                await page.keyboard.type(action.text, { delay: action.delay || 0 });
            } else if (action.keys && action.keys.length > 0) {
                const keys = action.keys;
                for (let k = 0; k < keys.length - 1; k++) await page.keyboard.down(keys[k]);
                await page.keyboard.press(keys[keys.length - 1]);
                for (let k = keys.length - 2; k >= 0; k--) await page.keyboard.up(keys[k]);
            } else if (action.key) {
                await page.keyboard.press(action.key);
            }
            break;
        }

        case 'clear': {
            // Clear an input field (triple-click selects all, then delete)
            const el = await content.$(action.selector);
            if (el) {
                await el.click({ clickCount: 3 });
                await page.keyboard.press('Backspace');
            }
            break;
        }

        case 'set-value': {
            // Programmatically set input .value and fire input + change events
            // { selector, value }
            if (action.selector) {
                await content.evaluate((sel, val) => {
                    const el = document.querySelector(sel);
                    if (!el) return;
                    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
                        window.HTMLInputElement.prototype, 'value'
                    )?.set;
                    if (nativeInputValueSetter) {
                        nativeInputValueSetter.call(el, val);
                    } else {
                        el.value = val;
                    }
                    el.dispatchEvent(new Event('input',  { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                }, action.selector, String(action.value ?? ''));
            }
            break;
        }

        // ── Scroll ───────────────────────────────────────────────────────────

        case 'scroll': {
            const speed   = action.speed || 120;
            const targetY = action.y !== undefined ? action.y : 0;
            const targetX = action.x !== undefined ? action.x : 0;
            const easing  = action.easing || 'ease-in-out';

            const currentY = await content.evaluate(() => window.scrollY);
            const currentX = await content.evaluate(() => window.scrollX);
            const deltaY   = targetY - currentY;
            const deltaX   = targetX - currentX;
            const distance = Math.sqrt(deltaY * deltaY + deltaX * deltaX);
            if (distance < 1) break;

            const durationMs = Math.max((distance / speed) * 1000, 200);
            const stepMs     = 16;
            const stepCount  = Math.ceil(durationMs / stepMs);
            const easeFns    = {
                'linear':      p => p,
                'ease-in':     p => p * p,
                'ease-out':    p => p * (2 - p),
                'ease-in-out': p => p < 0.5 ? 2 * p * p : -1 + (4 - 2 * p) * p,
            };
            const easeFn = easeFns[easing] || easeFns['ease-in-out'];

            for (let s = 0; s <= stepCount; s++) {
                const eased = easeFn(Math.min(s / stepCount, 1));
                await content.evaluate((y, x) => window.scrollTo(x, y),
                    currentY + deltaY * eased,
                    currentX + deltaX * eased
                );
                await sleep(stepMs);
            }
            break;
        }

        case 'scroll-into-view': {
            // Scroll a selector into the viewport
            // { selector, behavior: 'smooth'|'instant', block: 'start'|'center'|'end' }
            if (action.selector) {
                await content.evaluate((sel, behavior, block) => {
                    const el = document.querySelector(sel);
                    if (el) el.scrollIntoView({ behavior: behavior || 'smooth', block: block || 'start' });
                }, action.selector, action.behavior || 'smooth', action.block || 'start');
                await sleep(action.waitMs || 300);
            }
            break;
        }

        case 'swipe': {
            // Always page-level — touchscreen is an input device, like mouse.
            const { x1 = 540, y1 = 1400, x2 = 540, y2 = 400, duration: swipeDur = 0.4 } = action;
            const steps = Math.ceil(swipeDur * 30);
            await page.touchscreen.tap(x1, y1);
            for (let s = 0; s <= steps; s++) {
                const p  = s / steps;
                const cx = x1 + (x2 - x1) * p;
                const cy = y1 + (y2 - y1) * p;
                await content.evaluate((x, y) => {
                    document.dispatchEvent(new TouchEvent('touchmove', {
                        bubbles: true,
                        changedTouches: [new Touch({
                            identifier: 1, target: document.body, clientX: x, clientY: y
                        })],
                    }));
                }, cx, cy);
                await sleep(swipeDur * 1000 / steps);
            }
            break;
        }

        // ── DOM manipulation ──────────────────────────────────────────────────

        case 'add-class': {
            // { selector, className }
            if (action.selector) {
                await content.evaluate((sel, cls) => {
                    document.querySelectorAll(sel).forEach(el => el.classList.add(cls));
                }, action.selector, action.className || '');
            }
            break;
        }

        case 'remove-class': {
            // { selector, className }
            if (action.selector) {
                await content.evaluate((sel, cls) => {
                    document.querySelectorAll(sel).forEach(el => el.classList.remove(cls));
                }, action.selector, action.className || '');
            }
            break;
        }

        case 'toggle-class': {
            // { selector, className }
            if (action.selector) {
                await content.evaluate((sel, cls) => {
                    document.querySelectorAll(sel).forEach(el => el.classList.toggle(cls));
                }, action.selector, action.className || '');
            }
            break;
        }

        case 'set-style': {
            // { selector, styles: { background: 'red', opacity: '0.5' } }
            if (action.selector && action.styles) {
                await content.evaluate((sel, styles) => {
                    document.querySelectorAll(sel).forEach(el => {
                        Object.assign(el.style, styles);
                    });
                }, action.selector, action.styles);
            }
            break;
        }

        case 'set-attr': {
            // { selector, attr, value }
            if (action.selector && action.attr) {
                await content.evaluate((sel, attr, val) => {
                    document.querySelectorAll(sel).forEach(el => el.setAttribute(attr, val));
                }, action.selector, action.attr, String(action.value ?? ''));
            }
            break;
        }

        case 'inject-html': {
            // { selector, html, mode: 'replace'|'append'|'prepend' }
            if (action.selector && action.html) {
                const mode = action.mode || 'replace';
                await content.evaluate((sel, html, mode) => {
                    const el = document.querySelector(sel);
                    if (!el) return;
                    if (mode === 'replace')  el.innerHTML = html;
                    else if (mode === 'append')  el.insertAdjacentHTML('beforeend', html);
                    else if (mode === 'prepend') el.insertAdjacentHTML('afterbegin', html);
                }, action.selector, action.html, mode);
            }
            break;
        }

        case 'remove-element': {
            // { selector } — removes first matching element from the DOM
            if (action.selector) {
                await content.evaluate((sel) => {
                    document.querySelectorAll(sel).forEach(el => el.remove());
                }, action.selector);
            }
            break;
        }

        case 'dispatch-event': {
            // Fire a custom DOM event on a selector
            // { selector, event: 'myevent', detail: { value: 42 }, bubbles: true }
            if (action.selector && action.event) {
                await content.evaluate((sel, evtName, detail, bubbles) => {
                    const el = document.querySelector(sel);
                    if (el) el.dispatchEvent(new CustomEvent(evtName, { detail, bubbles: bubbles !== false }));
                }, action.selector, action.event, action.detail || {}, action.bubbles !== false);
            }
            break;
        }

        // ── Animation ─────────────────────────────────────────────────────────

        case 'animate-element': {
            // Web Animations API
            // { selector, keyframes, duration, easing, fill, iterations, wait }
            if (action.selector && action.keyframes) {
                await content.evaluate((sel, kf, dur, ease, fill, iter) => {
                    const el = document.querySelector(sel);
                    if (el) el.animate(kf, {
                        duration:   dur  || 400,
                        easing:     ease || 'ease',
                        fill:       fill || 'forwards',
                        iterations: iter || 1,
                    });
                }, action.selector, action.keyframes, action.duration || 400,
                   action.easing || 'ease', action.fill || 'forwards', action.iterations || 1);
                if (action.wait) await sleep(action.duration || 400);
            }
            break;
        }

        // ── Page ──────────────────────────────────────────────────────────────

        case 'zoom': {
            // { level: 1.5 } — set CSS zoom on the root element
            await content.evaluate((level) => {
                document.documentElement.style.zoom = String(level);
            }, action.level || 1);
            break;
        }

        case 'local-storage': {
            // { key, value } — set a localStorage item
            await content.evaluate((k, v) => {
                try { localStorage.setItem(k, v); } catch (_) {}
            }, String(action.key || ''), String(action.value ?? ''));
            break;
        }

        case 'wait-for': {
            // { selector, timeout? } — wait until selector appears in DOM
            if (action.selector) {
                try {
                    await content.waitForSelector(action.selector, { timeout: action.timeout || 5000 });
                } catch (_) {
                    console.warn(`[HTMLRec] wait-for: selector '${action.selector}' timed out`);
                }
            }
            break;
        }

        case 'wait': {
            await sleep((action.duration || 0.5) * 1000);
            break;
        }

        case 'focus': {
            const el = await content.$(action.selector);
            if (el) await el.focus();
            break;
        }

        case 'select': {
            if (action.selector && action.value) {
                await content.select(action.selector, action.value);
            }
            break;
        }

        case 'evaluate': {
            if (action.fn) {
                await content.evaluate(new Function(action.fn));
            }
            break;
        }

        default:
            console.warn(`[HTMLRec] Unknown interaction action: '${action.action}'`);
    }
}

// ── Phase 0.25 recording — non-audioSync layers only ─────────────────────────

/**
 * Called from engine-ci.js Phase 0.25.
 * Records all html-record layers that do NOT have audioSync: true.
 * AudioSync layers are handled separately by recordAllHTMLAudioSynced (Phase 1.6).
 */
// ── Parallel recording pool ───────────────────────────────────────────────────
// APEX_HTML_CONCURRENCY (default 1 = original sequential behaviour). Each
// recordHTML() launches its own browser, so N > 1 records N layers at once.
// Layers that resolve to the same frame directory (same src / inline html)
// are chained so they never write the same files concurrently.
function _layerDirKey(layer, si, li) {
    if (layer.src) return 'src:' + layer.src;
    if (layer.html) return 'html:' + crypto.createHash('md5').update(layer.html).digest('hex');
    return `idx:${si}:${li}`;
}
// 'auto' (or 'max') = as many browsers as the machine can hold: one per CPU
// core, capped by free RAM (~700 MB per headless Chrome at 1080p, keeping
// ~1.5 GB for Node + ffmpeg). A number forces that many; unset = 1.
function _htmlConcurrency() {
    const raw = String(process.env.APEX_HTML_CONCURRENCY || '1').toLowerCase();
    if (raw === 'auto' || raw === 'max') {
        const os = require('os');
        const byRam = Math.floor((os.freemem() - 1.5 * 1024 ** 3) / (700 * 1024 ** 2));
        return Math.max(1, Math.min(os.cpus().length, byRam));
    }
    return Math.max(1, parseInt(raw, 10) || 1);
}

async function runHTMLPool(items, fn) {
    const limit = _htmlConcurrency();
    if (limit === 1 || items.length < 2) {
        for (const it of items) await fn(it);
        return;
    }
    console.log(`[HTMLRec] Recording with concurrency ${limit}`);
    const groups = new Map();
    for (const it of items) {
        const k = _layerDirKey(it.layer, it.si, it.li);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(it);
    }
    const queue = [...groups.values()];
    const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
        while (queue.length) {
            const group = queue.shift();
            for (const it of group) await fn(it);
        }
    });
    await Promise.all(workers);
}

async function recordAllHTML(scenes, workDir, fps) {
    const layers = [];

    scenes.forEach((scene, si) => {
        (scene.layers || []).forEach((layer, li) => {
            if (layer.type === 'html-record' && !layer.audioSync) {
                layers.push({ layer, si, li });
            }
        });
    });

    if (!layers.length) return;

    console.log(`[HTMLRec] Found ${layers.length} html-record layer(s) (non-synced)`);

    const ready = await ensurePuppeteer();
    if (!ready) {
        console.error('[HTMLRec] Puppeteer unavailable — html-record layers will use dark fallback');
        return;
    }

    await runHTMLPool(layers, async ({ layer, si, li }) => {
        let identifier = layer.src;
        if (!identifier && layer.html) {
            identifier = 'inline_' + crypto.createHash('md5').update(layer.html).digest('hex').slice(0, 12);
        }
        const cacheKey  = sanitizeName(identifier || `scene${si}_layer${li}`);
        const dur100    = Math.round((layer.duration || 3) * 100);
        const rfps      = layer.fps || fps;
        const cacheFile = path.join(workDir, 'html-frames',
            `${cacheKey}_${dur100}_${rfps}`, 'frames.json');

        if (fs.existsSync(cacheFile)) {
            const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
            if (cached.length > 0 && fs.existsSync(cached[0])) {
                console.log(`[HTMLRec] Cache hit: ${layer.src || identifier} (${cached.length} frames)`);
                layer._framePaths = cached;
                return;
            }
        }

        try {
            const framePaths = await recordHTML(layer, workDir, fps);
            layer._framePaths = framePaths;
            const cacheDir    = path.dirname(cacheFile);
            fse.ensureDirSync(cacheDir);
            fs.writeFileSync(cacheFile, JSON.stringify(framePaths));
            console.log(`[HTMLRec] ✓ ${layer.src || identifier} → ${framePaths.length} frames cached`);
        } catch (err) {
            console.error(`[HTMLRec] ✗ Failed to record '${layer.src || identifier}': ${err.message}`);
            layer._framePaths = [];
        }
    });
}

// ── Phase 1.6 recording — audioSync layers with injected audio data ───────────

/**
 * Called from engine-ci.js Phase 1.6, AFTER TTS and beat generation.
 * Records all html-record layers that have audioSync: true.
 *
 * @param {object[]} scenes        — all scenes from config
 * @param {string}   workDir       — engine work dir
 * @param {number}   fps           — global output FPS
 * @param {Array}    sceneAudioData — per-scene audio data objects (null for scenes without audioSync)
 *   Each entry: { words, beats, amplitudes, bgAmplitudes, bpm, duration } | null
 */
async function recordAllHTMLAudioSynced(scenes, workDir, fps, sceneAudioData) {
    const layers = [];

    scenes.forEach((scene, si) => {
        (scene.layers || []).forEach((layer, li) => {
            if (layer.type === 'html-record' && layer.audioSync) {
                layers.push({ layer, si, li, audioData: sceneAudioData[si] || null });
            }
        });
    });

    if (!layers.length) return;

    console.log(`[HTMLRec] Found ${layers.length} audio-synced html-record layer(s)`);

    const ready = await ensurePuppeteer();
    if (!ready) {
        console.error('[HTMLRec] Puppeteer unavailable — audio-synced html-record layers will use dark fallback');
        return;
    }

    await runHTMLPool(layers, async ({ layer, si, li, audioData }) => {
        // Audio-synced layers always re-record (no caching — audio data changes output)
        try {
            const displayRef  = layer.src || (layer.html ? 'inline-html' : 'layer');
            const framePaths  = await recordHTML(layer, workDir, fps, audioData);
            layer._framePaths = framePaths;
            console.log(`[HTMLRec] ✓ (audio-synced) ${displayRef} → ${framePaths.length} frames`);
        } catch (err) {
            const displayRef = layer.src || (layer.html ? 'inline-html' : 'layer');
            console.error(`[HTMLRec] ✗ Failed audio-synced record '${displayRef}': ${err.message}`);
            layer._framePaths = [];
        }
    });
}

// ── Canvas compositing ────────────────────────────────────────────────────────

async function drawHTMLRecord(ctx, layer, W, H, sceneT, sceneDur, loadImage) {
    const frames = layer._framePaths;
    if (!frames || !frames.length) {
        ctx.fillStyle = '#0a0a0a';
        ctx.fillRect(layer.x || 0, layer.y || 0, layer.width || W, layer.height || H);
        return;
    }

    const fps      = layer.fps || 30;
    const frameIdx = Math.min(Math.floor(sceneT * fps), frames.length - 1);
    const framePath = frames[frameIdx];

    if (!framePath || !fs.existsSync(framePath)) {
        ctx.fillStyle = '#0a0a0a';
        ctx.fillRect(layer.x || 0, layer.y || 0, layer.width || W, layer.height || H);
        return;
    }

    try {
        const img = await loadImage(framePath);
        if (layer.deviceFrame) {
            // FIX (cropped/cut-off device-frame content): drawDeviceFrame used
            // to trust layer.width/layer.height as-is and force a 'cover' fit
            // of the recorded image into that exact box. If the box's aspect
            // ratio doesn't match the actual recorded viewport (e.g. a
            // hand-picked 800×1500 box vs. an iPhone 15 Pro's real ~393×852
            // capture), 'cover' has no choice but to crop the sides to fill
            // the mismatched shape — that's what was cutting text off.
            //
            // Fix the root cause instead of asking every config author to
            // hand-compute the exact aspect ratio of whatever device they
            // picked: treat layer.x/y/width/height as a maximum bounding box,
            // and fit the frame (bezel + screen content together) to the
            // recorded image's REAL aspect ratio inside it — centered, like
            // 'contain'. Nothing gets cropped, for any device/box combo, and
            // the config only has to specify roughly how much space to give
            // the recording, not its exact pixel-perfect shape.
            const fitted = fitBoxToImageAspect(layer, img.width, img.height, W, H);
            drawDeviceFrame(ctx, img, { ...layer, ...fitted }, W, H);
        } else {
            _drawFitted(ctx, img, layer, W, H);
        }
    } catch (err) {
        ctx.fillStyle = '#0a0a0a';
        ctx.fillRect(layer.x || 0, layer.y || 0, layer.width || W, layer.height || H);
    }
}

// Fits a bounding box to an image's true aspect ratio, centered within the
// originally requested box — same idea as CSS object-fit: contain, but
// operating on the box itself (so the device bezel scales down/up together
// with its screen content) rather than on content inside a fixed box.
function fitBoxToImageAspect(layer, imgW, imgH, W, H) {
    const boxX = layer.x ?? 0;
    const boxY = layer.y ?? 0;
    const boxW = layer.width  ?? W;
    const boxH = layer.height ?? H;
    if (!imgW || !imgH) return { x: boxX, y: boxY, width: boxW, height: boxH };

    const boxAspect = boxW / boxH;
    const imgAspect = imgW / imgH;

    let dw, dh;
    if (imgAspect > boxAspect) {
        // Image is relatively wider than the box → width is the binding constraint.
        dw = boxW;
        dh = boxW / imgAspect;
    } else {
        // Image is relatively taller than the box → height is the binding constraint.
        dh = boxH;
        dw = boxH * imgAspect;
    }

    return {
        x:      boxX + (boxW - dw) / 2,
        y:      boxY + (boxH - dh) / 2,
        width:  dw,
        height: dh,
    };
}

// ── Device frame bezels ─────────────────────────────────────────────────────
// Wraps a recorded frame in a simple, clean device silhouette — for tutorial/
// demo content where "this is a phone" or "this is a desktop app" should be
// visually obvious at a glance. Deliberately plain/modern rather than trying
// to be a pixel-accurate replica of any specific real device.
const DEVICE_FRAME_STYLES = new Set(['iphone', 'phone', 'android', 'macbook', 'laptop', 'desktop', 'desktop-monitor']);

function drawDeviceFrame(ctx, img, layer, W, H) {
    const style = DEVICE_FRAME_STYLES.has(layer.deviceFrame) ? layer.deviceFrame : 'phone';
    const isPhoneStyle = (style === 'iphone' || style === 'phone' || style === 'android');

    const dx = layer.x      ?? 0;
    const dy = layer.y      ?? 0;
    const dw = layer.width  ?? W;
    const dh = layer.height ?? H;

    function rr(x, y, w, h, r) {
        r = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    function drawScreenContent(sx, sy, sw, sh, radius) {
        ctx.save();
        rr(sx, sy, sw, sh, radius);
        ctx.clip();
        // 'cover' fit into the screen cutout
        const scale = Math.max(sw / img.width, sh / img.height);
        const iw = img.width * scale, ih = img.height * scale;
        ctx.drawImage(img, sx + (sw - iw) / 2, sy + (sh - ih) / 2, iw, ih);
        ctx.restore();
    }

    ctx.save();

    if (isPhoneStyle) {
        // ── Phone: rounded body, thin bezel, notch/pill camera cutout ──────
        const bodyColor  = layer.frameColor ?? '#111114';
        // FIX (still-cropped screen content): this used to be ONE bezelPad
        // value derived from dw only, then subtracted from BOTH dw and dh to
        // get the inner screen cutout (sw, sh). That only preserves the
        // cutout's aspect ratio when dw and dh happen to already be close to
        // equal — for a tall phone box (dh far bigger than dw, as any real
        // phone is), subtracting the same absolute pixel amount from both
        // dimensions distorts the cutout's aspect ratio away from the outer
        // frame's. Since the outer frame was just fitted to match the
        // recorded image's real aspect ratio (see fitBoxToImageAspect
        // above), a cutout with a DIFFERENT aspect ratio was still forcing
        // drawScreenContent's cover-fit to crop — which is exactly why the
        // previous fix didn't fully resolve it. Scaling each axis's padding
        // independently (dw*frac horizontally, dh*frac vertically, same
        // fraction) keeps sw:sh identical to dw:dh, so once the outer frame
        // matches the image, the inner cutout does too — no crop left.
        const bezelFrac  = 0.035;
        const bezelPadX  = dw * bezelFrac;
        const bezelPadY  = dh * bezelFrac;
        const bodyRadius = dw * 0.13;
        const screenRadius = bodyRadius * 0.72;

        ctx.shadowColor = 'rgba(0,0,0,0.5)';
        ctx.shadowBlur  = dw * 0.05;
        ctx.shadowOffsetY = dw * 0.02;
        rr(dx, dy, dw, dh, bodyRadius);
        ctx.fillStyle = bodyColor;
        ctx.fill();
        ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

        ctx.strokeStyle = 'rgba(255,255,255,0.10)';
        ctx.lineWidth = Math.max(1, dw * 0.002);
        ctx.stroke();

        const sx = dx + bezelPadX, sy = dy + bezelPadY;
        const sw = dw - bezelPadX * 2, sh = dh - bezelPadY * 2;
        drawScreenContent(sx, sy, sw, sh, screenRadius);

        // Notch / camera pill (style === 'android' gets a smaller centered punch-hole instead)
        if (style === 'android') {
            const holeR = dw * 0.012;
            ctx.beginPath();
            ctx.arc(dx + dw / 2, sy + holeR * 2, holeR, 0, Math.PI * 2);
            ctx.fillStyle = bodyColor;
            ctx.fill();
        } else {
            const notchW = dw * 0.32, notchH = dh * 0.022;
            rr(dx + (dw - notchW) / 2, sy, notchW, notchH, notchH / 2);
            ctx.fillStyle = bodyColor;
            ctx.fill();
        }
    } else if (style === 'macbook' || style === 'laptop') {
        // ── Laptop: screen area with thin bezel + a base bar (hinge/keyboard deck) ──
        const bodyColor = layer.frameColor ?? '#d4d4d8';
        // Same axis-independent-padding fix as the phone branch above.
        const bezelFrac    = 0.045;
        const screenBezelX = dw * bezelFrac;
        const baseH = dh * 0.045;
        const screenH = dh - baseH;
        const screenBezelY = screenH * bezelFrac;

        // Screen bezel
        rr(dx, dy, dw, screenH, dw * 0.02);
        ctx.fillStyle = '#1a1a1c';
        ctx.fill();

        const sx = dx + screenBezelX, sy = dy + screenBezelY;
        const sw = dw - screenBezelX * 2, sh = screenH - screenBezelY * 2;
        drawScreenContent(sx, sy, sw, sh, dw * 0.008);

        // Base / keyboard deck
        ctx.beginPath();
        ctx.moveTo(dx - dw * 0.03, dy + screenH);
        ctx.lineTo(dx + dw + dw * 0.03, dy + screenH);
        ctx.lineTo(dx + dw * 0.56, dy + screenH + baseH);
        ctx.lineTo(dx + dw * 0.44, dy + screenH + baseH);
        ctx.closePath();
        ctx.fillStyle = bodyColor;
        ctx.fill();

        // Trackpad notch hint
        const notchW = dw * 0.12;
        rr(dx + (dw - notchW) / 2, dy + screenH + baseH * 0.15, notchW, baseH * 0.25, baseH * 0.1);
        ctx.fillStyle = 'rgba(0,0,0,0.15)';
        ctx.fill();
    } else {
        // ── Desktop monitor: screen + moderate bezel + stand/foot ──────────
        const bodyColor = layer.frameColor ?? '#1c1c1e';
        // Same axis-independent-padding fix as the phone branch above.
        const bezelFrac = 0.025;
        const bezelX = dw * bezelFrac;
        const standH = dh * 0.09;
        const screenH = dh - standH;
        const bezelY = screenH * bezelFrac;

        rr(dx, dy, dw, screenH, dw * 0.015);
        ctx.fillStyle = bodyColor;
        ctx.fill();

        const sx = dx + bezelX, sy = dy + bezelY;
        const sw = dw - bezelX * 2, sh = screenH - bezelY * 2;
        drawScreenContent(sx, sy, sw, sh, dw * 0.005);

        // Stand neck + foot
        const neckW = dw * 0.09;
        ctx.fillStyle = bodyColor;
        ctx.fillRect(dx + (dw - neckW) / 2, dy + screenH, neckW, standH * 0.55);
        const footW = dw * 0.28;
        rr(dx + (dw - footW) / 2, dy + screenH + standH * 0.55, footW, standH * 0.16, standH * 0.08);
        ctx.fill();
    }

    ctx.restore();
}

// ── Fit modes ─────────────────────────────────────────────────────────────────

function _drawFitted(ctx, img, layer, W, H) {
    const dx  = layer.x      ?? 0;
    const dy  = layer.y      ?? 0;
    const dw  = layer.width  ?? W;
    const dh  = layer.height ?? H;
    const fit = layer.fit    || 'cover';
    const iw  = img.width;
    const ih  = img.height;

    if (fit === 'fill') { ctx.drawImage(img, dx, dy, dw, dh); return; }

    const scaleX = dw / iw;
    const scaleY = dh / ih;

    if (fit === 'contain') {
        const scale = Math.min(scaleX, scaleY);
        const fw = iw * scale, fh = ih * scale;
        ctx.drawImage(img, dx + (dw - fw) / 2, dy + (dh - fh) / 2, fw, fh);
    } else {
        const scale = Math.max(scaleX, scaleY);
        const sw = dw / scale, sh = dh / scale;
        const sx = (iw - sw) / 2, sy = (ih - sh) / 2;
        ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function sanitizeName(str) {
    return String(str).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

module.exports = {
    recordAllHTML,
    recordAllHTMLAudioSynced,
    drawHTMLRecord,
    ensurePuppeteer,
};