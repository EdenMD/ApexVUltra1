'use strict';
/**
 * giphy-api.js — APEX Engine Giphy Integration
 * ─────────────────────────────────────────────────────────────────────────
 * Resolves { type: 'giphy' } layers before render using the Giphy API.
 * Supports animated GIFs, stickers, and MP4 renditions.
 *
 * HOW IT WORKS:
 *   Pre-render (Phase -0.5 in engine-ci.js):
 *     1. Fetch GIF/sticker metadata from Giphy API (search or direct ID)
 *     2. Download the GIF or MP4 to work/giphy/
 *     3. Decode GIF frames → PNG sequence  (via omggif)
 *        OR extract MP4 frames             (via FFmpeg)
 *     4. Mutate layer in-place:
 *          type  → 'image-sequence'
 *          srcs  → [frame0.png, frame1.png, ...]
 *          cutEvery → seconds per frame (1 / gif_fps)
 *        The render loop then handles animation automatically via
 *        drawImageSequence() — no changes to the render pipeline needed.
 *
 * CONFIG USAGE:
 *   // Search by keyword:
 *   { type: 'giphy', query: 'mind blown', rating: 'g',
 *     x: 200, y: 400, width: 500, height: 500, fit: 'contain' }
 *
 *   // Fetch by Giphy ID (precise, no randomness):
 *   { type: 'giphy', id: 'xT9IgG50Lg7ezFfGQE',
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' }
 *
 *   // Sticker (transparent PNG frames):
 *   { type: 'giphy', query: 'fire', sticker: true,
 *     x: 300, y: 800, width: 480, height: 480, fit: 'contain' }
 *
 *   // MP4 rendition (smoother, larger file):
 *   { type: 'giphy', query: 'explosion', preferMp4: true,
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' }
 *
 * LAYER PROPERTIES (all optional except query or id):
 *   query      {string}  — search term
 *   id         {string}  — Giphy GIF ID (skips search, deterministic)
 *   sticker    {boolean} — search stickers endpoint instead of GIFs
 *   rating     {string}  — 'g' | 'pg' | 'pg-13' | 'r'  (default: 'g')
 *   preferMp4  {boolean} — use MP4 rendition instead of GIF (default: false)
 *   resultIndex{number}  — which search result to use (default: 0)
 *   loop       {boolean} — loop animation for scene duration (default: true)
 *   opacity    {number}  — 0–1 compositing opacity (passed through to image)
 *   blend      {string}  — canvas globalCompositeOperation
 *   x, y       {number}  — position on canvas
 *   width      {number}  — display width  (default: 480)
 *   height     {number}  — display height (default: 480)
 *   fit        {string}  — 'contain' | 'cover' | 'fill'  (default: 'contain')
 *   borderRadius{number} — rounded corners on the frame
 *
 * REQUIRED SECRET:
 *   GIPHY_API_KEY — set as a GitHub Actions secret (see REQUIREMENTS.md)
 *
 * ─────────────────────────────────────────────────────────────────────────
 */

const path         = require('path');
const fs           = require('fs');
const fse          = require('fs-extra');
const https        = require('https');
const http         = require('http');
const crypto       = require('crypto');
const { execSync } = require('child_process');

// ── API key — GitHub Actions secret only, never hardcoded ─────────────────
const GIPHY_API_KEY = process.env.GIPHY_API_KEY || null;

const GIPHY_SEARCH_URL  = 'https://api.giphy.com/v1/gifs/search';
const GIPHY_STICKER_URL = 'https://api.giphy.com/v1/stickers/search';
const GIPHY_GET_URL     = 'https://api.giphy.com/v1/gifs/';

// ── Cache: query → array of Giphy result objects (avoid repeat API calls) ─
const giphyResultsCache = new Map();

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ══════════════════════════════════════════════════════════════════════════

/**
 * Walk all scenes, resolve every { type: 'giphy' } layer in-place.
 * @param {object[]} scenes  — config.scenes array
 * @param {string}   workDir — engine work directory
 */
async function resolveGiphyLayers(scenes, workDir) {
    const giphyDir = path.join(workDir, 'giphy');
    fse.ensureDirSync(giphyDir);

    const tasks = [];

    for (const scene of scenes) {
        if (!scene.layers) continue;
        for (const layer of scene.layers) {
            if (layer.type === 'giphy') {
                tasks.push({ layer, giphyDir });
            }
        }
    }

    if (tasks.length === 0) {
        console.log('[Giphy] No giphy layers found.');
        return;
    }

    if (!GIPHY_API_KEY) {
        console.error('[Giphy] ✗ GIPHY_API_KEY is not set. Add it as a GitHub Actions secret.');
        console.error('[Giphy]   See REQUIREMENTS.md for setup instructions.');
        // Degrade gracefully — replace with dark background so render doesn't crash
        for (const { layer } of tasks) {
            layer.type  = 'background';
            layer.color = '#111111';
        }
        return;
    }

    console.log(`[Giphy] Resolving ${tasks.length} giphy layer(s)...`);

    for (const task of tasks) {
        await resolveGiphyLayer(task.layer, task.giphyDir);
    }

    const resolved = tasks.filter(t => t.layer.type === 'image-sequence').length;
    console.log(`[Giphy] ✓ ${resolved}/${tasks.length} layer(s) ready.\n`);
}

// ══════════════════════════════════════════════════════════════════════════
// INTERNAL — resolve a single layer
// ══════════════════════════════════════════════════════════════════════════

async function resolveGiphyLayer(layer, giphyDir) {
    const sticker     = layer.sticker    ?? false;
    const rating      = layer.rating     ?? 'g';
    const preferMp4   = layer.preferMp4  ?? false;
    const resultIndex = layer.resultIndex ?? 0;

    // ── Build a stable cache key ──────────────────────────────────────────
    const cacheKey = layer.id
        ? `id::${layer.id}`
        : `q::${(layer.query || 'funny').toLowerCase().trim()}::${sticker ? 'sticker' : 'gif'}::${rating}::${resultIndex}`;

    const hashId  = crypto.createHash('md5').update(cacheKey).digest('hex').slice(0, 12);
    const framesDir = path.join(giphyDir, hashId);

    // ── Cache hit — frames already decoded ───────────────────────────────
    if (fs.existsSync(framesDir)) {
        const cached = loadFrameManifest(framesDir);
        if (cached) {
            console.log(`[Giphy] Cached: "${(layer.query || layer.id || '').slice(0, 40)}"`);
            mutateToImageSequence(layer, cached.srcs, cached.gifFps);
            return;
        }
    }

    // ── Fetch metadata from Giphy API ─────────────────────────────────────
    let gifData;
    try {
        if (layer.id) {
            gifData = await fetchById(layer.id);
        } else {
            gifData = await fetchByQuery(layer.query || 'funny', sticker, rating, resultIndex);
        }
    } catch (e) {
        console.warn(`[Giphy] ✗ API fetch failed for "${layer.query || layer.id}": ${e.message.slice(0, 80)}`);
        degradeLayer(layer);
        return;
    }

    if (!gifData) {
        console.warn(`[Giphy] ✗ No results for "${layer.query || layer.id}"`);
        degradeLayer(layer);
        return;
    }

    // ── Pick rendition URL ────────────────────────────────────────────────
    const renditions = gifData.images || {};
    let mediaUrl, mediaType;

    if (preferMp4) {
        // MP4: prefer original.mp4, fallback to looping.mp4, then gif
        mediaUrl  = renditions.original?.mp4
                 || renditions.looping?.mp4
                 || renditions.original?.url;
        mediaType = mediaUrl?.endsWith('.mp4') ? 'mp4' : 'gif';
    } else {
        // GIF: always use original for full quality
        mediaUrl  = renditions.original?.url;
        mediaType = 'gif';
    }

    if (!mediaUrl) {
        console.warn(`[Giphy] ✗ No usable URL in renditions for "${gifData.id}"`);
        degradeLayer(layer);
        return;
    }

    // ── Download ──────────────────────────────────────────────────────────
    fse.ensureDirSync(framesDir);
    const ext       = mediaType === 'mp4' ? '.mp4' : '.gif';
    const localFile = path.join(framesDir, `source${ext}`);

    try {
        console.log(`[Giphy] Downloading ${mediaType.toUpperCase()}: "${(gifData.title || layer.query || '').slice(0, 50)}"`);
        await downloadFile(mediaUrl, localFile);
    } catch (e) {
        console.warn(`[Giphy] ✗ Download failed: ${e.message.slice(0, 80)}`);
        degradeLayer(layer);
        return;
    }

    // ── Decode frames ─────────────────────────────────────────────────────
    let srcs, gifFps;

    try {
        if (mediaType === 'mp4') {
            ({ srcs, gifFps } = await extractMp4Frames(localFile, framesDir));
        } else {
            ({ srcs, gifFps } = await decodeGifFrames(localFile, framesDir));
        }
    } catch (e) {
        console.warn(`[Giphy] ✗ Frame decode failed: ${e.message.slice(0, 80)}`);
        degradeLayer(layer);
        return;
    }

    if (!srcs || srcs.length === 0) {
        console.warn(`[Giphy] ✗ No frames decoded for "${layer.query || layer.id}"`);
        degradeLayer(layer);
        return;
    }

    // ── Save manifest for cache ───────────────────────────────────────────
    saveFrameManifest(framesDir, { srcs, gifFps });

    console.log(`[Giphy]  ✓ ${srcs.length} frames @ ${gifFps.toFixed(1)}fps`);
    mutateToImageSequence(layer, srcs, gifFps);
}

// ══════════════════════════════════════════════════════════════════════════
// GIPHY API CALLS
// ══════════════════════════════════════════════════════════════════════════

async function fetchById(id) {
    const url  = `${GIPHY_GET_URL}${encodeURIComponent(id)}?api_key=${GIPHY_API_KEY}`;
    const data = await fetchJSON(url);
    return data?.data || null;
}

async function fetchByQuery(query, sticker, rating, resultIndex) {
    const endpoint = sticker ? GIPHY_STICKER_URL : GIPHY_SEARCH_URL;
    const cacheKey = `${query.toLowerCase().trim()}::${sticker}::${rating}`;

    // Populate cache if needed
    if (!giphyResultsCache.has(cacheKey)) {
        const limit = Math.max(resultIndex + 1, 10);
        const url   = `${endpoint}?api_key=${GIPHY_API_KEY}`
                    + `&q=${encodeURIComponent(query)}`
                    + `&limit=${limit}`
                    + `&rating=${rating}`
                    + `&lang=en`;
        const data  = await fetchJSON(url);
        const items = data?.data || [];
        giphyResultsCache.set(cacheKey, items);
        console.log(`[Giphy] Search "${query}" → ${items.length} result(s)`);
    }

    const results = giphyResultsCache.get(cacheKey) || [];
    if (results.length === 0) return null;

    // Clamp index to available results
    const idx = Math.min(resultIndex, results.length - 1);
    return results[idx] || null;
}

// ══════════════════════════════════════════════════════════════════════════
// GIF FRAME DECODER — omggif
// Decodes animated GIF into individual PNG frames using node-canvas.
// omggif is already in package.json ("omggif": "^1.0.10").
// ══════════════════════════════════════════════════════════════════════════

async function decodeGifFrames(gifPath, framesDir) {
    const { createCanvas } = require('canvas');
    const GifReader         = require('omggif').GifReader;

    const buf    = fs.readFileSync(gifPath);
    const reader = new GifReader(buf);

    const frameCount = reader.numFrames();
    const W          = reader.width;
    const H          = reader.height;

    // Composite canvas — persists between frames for disposal handling
    const canvas  = createCanvas(W, H);
    const ctx     = canvas.getContext('2d');
    // Previous frame canvas — for disposal mode 3 (restore to previous)
    const prevCanvas = createCanvas(W, H);
    const prevCtx    = prevCanvas.getContext('2d');

    const srcs    = [];
    let totalMs   = 0;

    // Pixel buffer — reused each frame
    const pixels = Buffer.alloc(W * H * 4);

    for (let i = 0; i < frameCount; i++) {
        const info = reader.frameInfo(i);

        // Save state before drawing in case next frame needs to restore
        prevCtx.clearRect(0, 0, W, H);
        prevCtx.drawImage(canvas, 0, 0);

        // Disposal: clear region before drawing (disposal mode 2)
        if (info.disposal === 2) {
            ctx.clearRect(info.x, info.y, info.width, info.height);
        }

        // Decode this frame's pixels into buffer
        reader.decodeAndBlitFrameRGBA(i, pixels);

        // Write decoded pixels to an ImageData then put on canvas
        const imgData = ctx.createImageData(W, H);
        imgData.data.set(pixels);
        ctx.putImageData(imgData, 0, 0);

        // Save frame as PNG
        const framePath = path.join(framesDir, `frame_${String(i).padStart(5, '0')}.png`);
        const buf2      = canvas.toBuffer('image/png');
        fs.writeFileSync(framePath, buf2);
        srcs.push(framePath);

        // Disposal mode 3: restore to previous state
        if (info.disposal === 3) {
            ctx.clearRect(0, 0, W, H);
            ctx.drawImage(prevCanvas, 0, 0);
        }

        // GIF delay is in centiseconds (1/100s)
        totalMs += (info.delay || 10) * 10;
    }

    // Average FPS across all frames
    const gifFps = frameCount > 1
        ? frameCount / (totalMs / 1000)
        : 10;

    return { srcs, gifFps: Math.max(1, Math.min(gifFps, 60)) };
}

// ══════════════════════════════════════════════════════════════════════════
// MP4 FRAME EXTRACTOR — FFmpeg
// Extracts frames at native video FPS for smooth playback.
// ══════════════════════════════════════════════════════════════════════════

async function extractMp4Frames(mp4Path, framesDir) {
    // Probe FPS first
    let gifFps = 15;
    try {
        const probe = execSync(
            `ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 "${mp4Path}"`,
            { encoding: 'utf8', timeout: 10000 }
        ).trim();
        // r_frame_rate is like "30/1" or "15000/1001"
        if (probe && probe.includes('/')) {
            const [num, den] = probe.split('/').map(Number);
            if (den > 0) gifFps = num / den;
        }
    } catch (_) {
        // Probe failed — use default 15fps
    }

    // Cap at 30fps for frame count sanity
    const targetFps = Math.min(gifFps, 30);

    const framePat = path.join(framesDir, 'frame_%05d.png');
    execSync(
        `ffmpeg -y -i "${mp4Path}" -vf "fps=${targetFps}" -pix_fmt rgba "${framePat}"`,
        { timeout: 60000 }
    );

    const srcs = fs.readdirSync(framesDir)
        .filter(f => f.startsWith('frame_') && f.endsWith('.png'))
        .sort()
        .map(f => path.join(framesDir, f));

    return { srcs, gifFps: targetFps };
}

// ══════════════════════════════════════════════════════════════════════════
// LAYER MUTATION
// ══════════════════════════════════════════════════════════════════════════

/**
 * Mutate a giphy layer into an image-sequence layer.
 * The render loop calls drawImageSequence() which picks the correct
 * frame based on scene time, advancing through srcs at gifFps.
 *
 * loop:true  — wraps frame index so the GIF loops for the full scene.
 * loop:false — clamps to last frame when GIF finishes.
 */
function mutateToImageSequence(layer, srcs, gifFps) {
    const loop      = layer.loop ?? true;
    const cutEvery  = 1 / gifFps;

    // Preserve all positioning/sizing properties, replace type + animation props
    layer.type      = 'image-sequence';
    layer.srcs      = srcs;
    layer.cutEvery  = cutEvery;
    layer._gifLoop  = loop;
    layer._gifFps   = gifFps;
    layer._gifFrames= srcs.length;

    // Default size if not specified
    layer.width  = layer.width  ?? 480;
    layer.height = layer.height ?? 480;
    layer.fit    = layer.fit    ?? 'contain';

    // Remove giphy-specific props that don't belong on image-sequence
    delete layer.query;
    delete layer.id;
    delete layer.sticker;
    delete layer.rating;
    delete layer.preferMp4;
    delete layer.resultIndex;
}

function degradeLayer(layer) {
    layer.type  = 'background';
    layer.color = '#111111';
}

// ══════════════════════════════════════════════════════════════════════════
// FRAME MANIFEST — simple JSON cache metadata
// ══════════════════════════════════════════════════════════════════════════

function saveFrameManifest(framesDir, data) {
    fs.writeFileSync(
        path.join(framesDir, 'manifest.json'),
        JSON.stringify(data, null, 2)
    );
}

function loadFrameManifest(framesDir) {
    const mPath = path.join(framesDir, 'manifest.json');
    if (!fs.existsSync(mPath)) return null;
    try {
        const m = JSON.parse(fs.readFileSync(mPath, 'utf8'));
        // Verify frames still exist on disk
        if (!m.srcs || !m.srcs.length) return null;
        if (!fs.existsSync(m.srcs[0])) return null;
        return m;
    } catch (_) {
        return null;
    }
}

// ══════════════════════════════════════════════════════════════════════════
// HTTP HELPERS
// ══════════════════════════════════════════════════════════════════════════

function fetchJSON(url) {
    return new Promise((resolve, reject) => {
        const mod = url.startsWith('https') ? https : http;
        const req = mod.get(url, { headers: { 'User-Agent': 'APEX-Engine/2.0' } }, res => {
            if (res.statusCode === 301 || res.statusCode === 302) {
                return fetchJSON(res.headers.location).then(resolve).catch(reject);
            }
            if (res.statusCode !== 200) {
                return reject(new Error(`HTTP ${res.statusCode} for ${url.slice(0, 80)}`));
            }
            let raw = '';
            res.on('data', d => { raw += d; });
            res.on('end',  () => {
                try { resolve(JSON.parse(raw)); }
                catch (e) { reject(new Error('JSON parse error: ' + e.message)); }
            });
        });
        req.on('error', reject);
        req.setTimeout(15000, () => { req.destroy(); reject(new Error('Request timeout')); });
    });
}

function downloadFile(fileUrl, outPath) {
    return new Promise((resolve, reject) => {
        const makeReq = (url) => {
            const mod = url.startsWith('https') ? https : http;
            mod.get(url, { headers: { 'User-Agent': 'APEX-Engine/2.0' } }, res => {
                if (res.statusCode === 301 || res.statusCode === 302) {
                    return makeReq(res.headers.location);
                }
                if (res.statusCode !== 200) {
                    return reject(new Error(`HTTP ${res.statusCode}`));
                }
                const file = fs.createWriteStream(outPath);
                res.pipe(file);
                file.on('finish', () => { file.close(); resolve(outPath); });
                file.on('error',  err => { fs.unlink(outPath, () => {}); reject(err); });
            }).on('error', reject).on('timeout', () => reject(new Error('Download timeout')));
        };
        makeReq(fileUrl);
    });
}

// ══════════════════════════════════════════════════════════════════════════
// EXPORTS
// ══════════════════════════════════════════════════════════════════════════

module.exports = { resolveGiphyLayers };