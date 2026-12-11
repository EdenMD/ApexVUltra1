'use strict';
/**
 * pexels-video.js — APEX Engine Pexels Video Integration
 * ─────────────────────────────────────────────────────────────────────────
 * Resolves { type: 'pexels-video' } layers before render using the Pexels
 * Video API (https://www.pexels.com/api/documentation/#videos-overview).
 *
 * Pexels video clips are shot footage (not GIFs), so this module trims the
 * clip to a sane length, extracts a PNG frame sequence with FFmpeg, and
 * hands it to the SAME `image-sequence` render path Giphy uses. No changes
 * to the render loop are needed.
 *
 * HOW IT WORKS:
 *   Post-TTS (Phase 1.1 in engine-ci.js, right after TTS/video resolution,
 *   right before Giphy):
 *     1. Search api.pexels.com/videos/search for the query (or fetch a
 *        specific video by id).
 *     2. Pick the best `video_files` rendition for the requested
 *        orientation/quality (defaults to an HD file closest to 1080p so
 *        frame extraction stays fast).
 *     3. Download the MP4 to work/pexels-video/.
 *     4. Trim to `maxDuration` seconds (default 6s) and extract frames
 *        with FFmpeg at `fps` (default: source fps, capped at 30).
 *     5. Mutate layer in-place:
 *          type  → 'image-sequence'
 *          srcs  → [frame0.png, frame1.png, ...]
 *          cutEvery → 1 / fps
 *        Same loop/hold semantics as Giphy's image-sequence layers.
 *
 * WHY TRIM: documentary b-roll clips on Pexels commonly run 10-40s at
 * 24-60fps. Extracting the whole thing would produce thousands of PNGs per
 * clip. Scene lengths in APEX are driven by narration/TTS length (usually
 * a few seconds), and `loop:true` (default) wraps the trimmed sequence to
 * fill however long the scene actually ends up being — so a short trim is
 * both faster and visually seamless for narration-paced documentary edits.
 *
 * CONFIG USAGE:
 *   // Search by keyword — landscape footage, good for full-bleed b-roll:
 *   { type: 'pexels-video', query: 'stormy ocean waves', orientation: 'landscape',
 *     x: 0, y: 0, width: 1920, height: 1080, fit: 'cover' }
 *
 *   // Portrait clip for vertical/shorts documentaries:
 *   { type: 'pexels-video', query: 'walking through forest', orientation: 'portrait',
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' }
 *
 *   // Fetch by exact Pexels video id (deterministic, no search):
 *   { type: 'pexels-video', id: 855564,
 *     x: 0, y: 0, width: 1920, height: 1080, fit: 'cover' }
 *
 *   // Longer, slower-cut trim + a different result from the same search:
 *   { type: 'pexels-video', query: 'archival city street', resultIndex: 2,
 *     maxDuration: 10, x: 0, y: 0, width: 1920, height: 1080, fit: 'cover' }
 *
 * LAYER PROPERTIES (all optional except query or id):
 *   query        {string}  — search term
 *   id           {number}  — exact Pexels video id (skips search)
 *   orientation  {string}  — 'landscape' | 'portrait' | 'square' (default: 'landscape')
 *   minWidth     {number}  — minimum source width to accept   (default: 1280)
 *   resultIndex  {number}  — which search result to use        (default: 0)
 *   maxDuration  {number}  — seconds of the clip to extract  (default: scene's real duration)
 *   fps          {number}  — extraction frame rate, capped 30  (default: source fps)
 *   loop         {boolean} — loop the trimmed clip for the full scene (default: true)
 *   keepAudio    {boolean} — extract and keep the clip's own audio (default: false)
 *   audioVolume  {number}  — kept-audio volume, 0-2 (default: 1, baked in at extraction)
 *   opacity, blend, x, y, width, height, fit, borderRadius — same as any image layer
 *
 * REQUIRED SECRET:
 *   PEXELS_API_KEY — https://www.pexels.com/api  (free, 200 req/hr, 20k/mo)
 *   Licensing: all Pexels photos/videos are under the Pexels License — free
 *   for personal AND commercial use, no attribution legally required
 *   (crediting the creator is appreciated, not mandatory). Note Pexels does
 *   NOT indemnify against third-party claims, so this is not legal advice —
 *   review the Pexels Terms of Service (pexels.com/license) for anything
 *   high-stakes.
 *
 * ─────────────────────────────────────────────────────────────────────────
 */

const path         = require('path');
const fs           = require('fs');
const fse          = require('fs-extra');
const https        = require('https');
const http          = require('http');
const crypto        = require('crypto');
const { execSync }  = require('child_process');

const PEXELS_API_KEY  = process.env.PEXELS_API_KEY || null;
const PEXELS_VIDEO_SEARCH_URL = 'https://api.pexels.com/videos/search';
const PEXELS_VIDEO_GET_URL    = 'https://api.pexels.com/videos/videos/';

// Cache of raw search results, keyed by query::orientation, so multiple
// layers sharing a query (via resultIndex) only fire one API call.
const pexelsResultsCache = new Map();

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ══════════════════════════════════════════════════════════════════════════

async function resolvePexelsVideoLayers(scenes, workDir, sceneAudio) {
    const videoDir = path.join(workDir, 'pexels-video');
    fse.ensureDirSync(videoDir);

    const tasks = [];
    scenes.forEach((scene, i) => {
        if (!scene.layers) return;
        for (const layer of scene.layers) {
            if (layer.type === 'pexels-video') {
                tasks.push({ layer, videoDir, sceneDuration: sceneAudio?.[i]?.duration ?? scene.duration ?? 6 });
            }
        }
    });

    if (tasks.length === 0) {
        console.log('[PexelsVideo] No pexels-video layers found.');
        return;
    }

    if (!PEXELS_API_KEY) {
        console.error('[PexelsVideo] ✗ PEXELS_API_KEY is not set. Add it as a GitHub Actions secret.');
        console.error('[PexelsVideo]   Get a free key at https://www.pexels.com/api  (see Requirements.md)');
        for (const { layer } of tasks) degradeLayer(layer);
        return;
    }

    console.log(`[PexelsVideo] Resolving ${tasks.length} pexels-video layer(s)...`);

    for (const task of tasks) {
        await resolvePexelsVideoLayer(task.layer, task.videoDir, task.sceneDuration);
    }

    const resolved = tasks.filter(t => t.layer.type === 'image-sequence').length;
    console.log(`[PexelsVideo] ✓ ${resolved}/${tasks.length} layer(s) ready.\n`);
}

// ══════════════════════════════════════════════════════════════════════════
// INTERNAL — resolve a single layer
// ══════════════════════════════════════════════════════════════════════════

async function resolvePexelsVideoLayer(layer, videoDir, sceneDuration) {
    const orientation = layer.orientation  ?? 'landscape';
    const minWidth     = layer.minWidth    ?? 1280;
    const resultIndex  = layer.resultIndex ?? 0;
    // Defaults to the scene's real (narration-computed) duration, not a guess.
    const maxDuration  = layer.maxDuration ?? sceneDuration ?? 6;

    const cacheKey = (layer.id
        ? `id::${layer.id}`
        : `q::${(layer.query || 'nature').toLowerCase().trim()}::${orientation}::${resultIndex}`)
        + (layer.keepAudio ? `::audio::${layer.audioVolume ?? 1}` : '');
    const hashId    = crypto.createHash('md5').update(cacheKey).digest('hex').slice(0, 12);
    const framesDir = path.join(videoDir, hashId);

    // ── Cache hit — frames already extracted ───────────────────────────────
    if (fs.existsSync(framesDir)) {
        const cached = loadFrameManifest(framesDir);
        if (cached) {
            console.log(`[PexelsVideo] Cached: "${(layer.query || layer.id || '').toString().slice(0, 40)}"`);
            mutateToImageSequence(layer, cached.srcs, cached.fps);
            if (layer.keepAudio && cached.audioPath && fs.existsSync(cached.audioPath)) {
                layer._audioPath = cached.audioPath;
            }
            return;
        }
    }

    // ── Fetch metadata ──────────────────────────────────────────────────────
    let videoData;
    try {
        videoData = layer.id
            ? await fetchById(layer.id)
            : await fetchByQuery(layer.query || 'nature', orientation, resultIndex, minWidth);
    } catch (e) {
        console.warn(`[PexelsVideo] ✗ API fetch failed for "${layer.query || layer.id}": ${e.message.slice(0, 80)}`);
        degradeLayer(layer);
        return;
    }

    if (!videoData) {
        console.warn(`[PexelsVideo] ✗ No results for "${layer.query || layer.id}"`);
        degradeLayer(layer);
        return;
    }

    // ── Pick the best video_files rendition ────────────────────────────────
    const file = pickVideoFile(videoData.video_files, minWidth);
    if (!file) {
        console.warn(`[PexelsVideo] ✗ No usable video_files for id ${videoData.id}`);
        degradeLayer(layer);
        return;
    }

    // ── Download ─────────────────────────────────────────────────────────
    fse.ensureDirSync(framesDir);
    const localFile = path.join(framesDir, 'source.mp4');

    try {
        console.log(`[PexelsVideo] Downloading: "${(layer.query || videoData.id).toString().slice(0, 50)}" (${file.width}x${file.height})`);
        await downloadFile(file.link, localFile);
    } catch (e) {
        console.warn(`[PexelsVideo] ✗ Download failed: ${e.message.slice(0, 80)}`);
        degradeLayer(layer);
        return;
    }

    // ── Trim + extract frames ───────────────────────────────────────────────
    let srcs, fps;
    try {
        ({ srcs, fps } = await extractMp4Frames(localFile, framesDir, maxDuration, layer.fps));
    } catch (e) {
        console.warn(`[PexelsVideo] ✗ Frame extraction failed: ${e.message.slice(0, 80)}`);
        degradeLayer(layer);
        return;
    }

    if (!srcs || srcs.length === 0) {
        console.warn(`[PexelsVideo] ✗ No frames extracted for "${layer.query || layer.id}"`);
        degradeLayer(layer);
        return;
    }

    // ── Optional: keep the clip's own audio ─────────────────────────────────
    let audioPath = null;
    if (layer.keepAudio) {
        audioPath = extractClipAudio(localFile, framesDir, maxDuration, sceneDuration, layer.loop ?? true, layer.audioVolume ?? 1.0);
        if (audioPath) {
            console.log(`[PexelsVideo]  ✓ kept source audio (${(sceneDuration > maxDuration && (layer.loop ?? true)) ? 'looped to ' + sceneDuration + 's' : 'trimmed to ' + maxDuration + 's'})`);
        } else {
            console.log('[PexelsVideo]  — no audio stream on source clip, or extraction failed.');
        }
    }

    saveFrameManifest(framesDir, { srcs, fps, audioPath });
    console.log(`[PexelsVideo]  ✓ ${srcs.length} frames @ ${fps.toFixed(1)}fps (${maxDuration}s trim)`);
    mutateToImageSequence(layer, srcs, fps);
    if (audioPath) layer._audioPath = audioPath;
}

// ══════════════════════════════════════════════════════════════════════════
// PEXELS API CALLS
// ══════════════════════════════════════════════════════════════════════════

async function fetchById(id) {
    const url  = `${PEXELS_VIDEO_GET_URL}${encodeURIComponent(id)}`;
    const data = await fetchJSON(url, { Authorization: PEXELS_API_KEY });
    return data || null;
}

async function fetchByQuery(query, orientation, resultIndex, minWidth) {
    const cacheKey = `${query.toLowerCase().trim()}::${orientation}`;

    if (!pexelsResultsCache.has(cacheKey)) {
        const perPage = Math.min(Math.max(resultIndex + 1, 10), 80);
        const url = `${PEXELS_VIDEO_SEARCH_URL}?query=${encodeURIComponent(query)}`
                  + `&orientation=${orientation}&per_page=${perPage}&page=1`;
        const data  = await fetchJSON(url, { Authorization: PEXELS_API_KEY });
        const items = (data?.videos || []).filter(v =>
            (v.video_files || []).some(f => (f.width || 0) >= minWidth));
        pexelsResultsCache.set(cacheKey, items);
        console.log(`[PexelsVideo] Search "${query}" (${orientation}) → ${items.length} usable result(s)`);
    }

    const results = pexelsResultsCache.get(cacheKey) || [];
    if (results.length === 0) return null;

    const idx = Math.min(resultIndex, results.length - 1);
    return results[idx] || null;
}

/**
 * Pick the smallest video_file that still meets minWidth, so we don't
 * download 4K source footage just to downsample it into a canvas layer.
 * Falls back to the largest available file if nothing clears minWidth.
 */
function pickVideoFile(videoFiles, minWidth) {
    const mp4s = (videoFiles || []).filter(f => f.file_type === 'video/mp4' && f.link);
    if (mp4s.length === 0) return null;

    const sorted = [...mp4s].sort((a, b) => (a.width || 0) - (b.width || 0));
    const fit    = sorted.find(f => (f.width || 0) >= minWidth);
    return fit || sorted[sorted.length - 1];
}

// ══════════════════════════════════════════════════════════════════════════
// TRIM + FRAME EXTRACTION — FFmpeg
// ══════════════════════════════════════════════════════════════════════════

async function extractMp4Frames(mp4Path, framesDir, maxDuration, requestedFps) {
    let srcFps = 24;
    try {
        const probe = execSync(
            `ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 "${mp4Path}"`,
            { encoding: 'utf8', timeout: 10000 }
        ).trim();
        if (probe && probe.includes('/')) {
            const [num, den] = probe.split('/').map(Number);
            if (den > 0) srcFps = num / den;
        }
    } catch (_) {
        // Probe failed — use default 24fps
    }

    const targetFps = Math.min(requestedFps || srcFps, 30);
    const framePat  = path.join(framesDir, 'frame_%05d.png');

    // -t trims BEFORE the fps filter so we never decode more of the clip
    // than we need — keeps documentary b-roll (often 15-40s) cheap.
    execSync(
        `ffmpeg -y -i "${mp4Path}" -t ${maxDuration} -vf "fps=${targetFps}" -pix_fmt rgba "${framePat}"`,
        { timeout: 60000 }
    );

    const srcs = fs.readdirSync(framesDir)
        .filter(f => f.startsWith('frame_') && f.endsWith('.png'))
        .sort()
        .map(f => path.join(framesDir, f));

    return { srcs, fps: targetFps };
}

/**
 * Extract the source clip's own audio track, trimmed to the same
 * `maxDuration` window used for the frames, then looped (if the visual
 * frame sequence is also looping) to fill the scene's real duration —
 * so the tap/crinkle/pour sound stays in sync with the looped visual
 * instead of cutting out after one pass. Returns the wav path, or null
 * if the clip has no audio stream (ffmpeg failing here isn't fatal —
 * silent stock footage is common, so the caller just gets no audio bed).
 *
 * `volume` (0-2, default 1) is baked in at extraction time — kept source
 * audio usually needs leveling against narration/bgMusic, so this is
 * cheaper than adding a 4th independently-mixed track in the encoder.
 */
function extractClipAudio(mp4Path, framesDir, maxDuration, sceneDuration, loop, volume = 1.0) {
    const trimWav = path.join(framesDir, 'audio-trim.wav');
    const outWav  = path.join(framesDir, 'audio.wav');
    const vol     = Math.max(0, Math.min(2, volume ?? 1.0));

    try {
        execSync(
            `ffmpeg -y -i "${mp4Path}" -t ${maxDuration} -vn -af "volume=${vol}" -ar 44100 -ac 2 "${trimWav}"`,
            { timeout: 30000, stdio: 'pipe' }
        );
    } catch (_) {
        return null; // no audio stream on this clip — not an error
    }

    if (!fs.existsSync(trimWav) || fs.statSync(trimWav).size < 200) return null;

    if (loop && sceneDuration > maxDuration) {
        try {
            execSync(
                `ffmpeg -y -stream_loop -1 -i "${trimWav}" -t ${sceneDuration} -ar 44100 -ac 2 "${outWav}"`,
                { timeout: 30000, stdio: 'pipe' }
            );
            return outWav;
        } catch (_) {
            return trimWav; // loop pass failed — fall back to the single trimmed take
        }
    }

    fs.copyFileSync(trimWav, outWav);
    return outWav;
}

// ══════════════════════════════════════════════════════════════════════════
// LAYER MUTATION
// ══════════════════════════════════════════════════════════════════════════

function mutateToImageSequence(layer, srcs, fps) {
    const loop     = layer.loop ?? true;
    const cutEvery = 1 / fps;

    layer.type       = 'image-sequence';
    layer.srcs        = srcs;
    layer.cutEvery     = cutEvery;
    layer._videoLoop  = loop;
    layer._videoFps   = fps;
    layer._videoFrames= srcs.length;

    layer.width  = layer.width  ?? 1920;
    layer.height = layer.height ?? 1080;
    layer.fit    = layer.fit    ?? 'cover';

    delete layer.query;
    delete layer.id;
    delete layer.orientation;
    delete layer.minWidth;
    delete layer.resultIndex;
    delete layer.maxDuration;
    delete layer.fps;
    delete layer.url;
    delete layer.path;
}

function degradeLayer(layer) {
    layer.type  = 'background';
    layer.color = '#111111';
}

// ══════════════════════════════════════════════════════════════════════════
// FRAME MANIFEST — simple JSON cache metadata
// ══════════════════════════════════════════════════════════════════════════

function saveFrameManifest(framesDir, data) {
    fs.writeFileSync(path.join(framesDir, 'manifest.json'), JSON.stringify(data, null, 2));
}

function loadFrameManifest(framesDir) {
    const mPath = path.join(framesDir, 'manifest.json');
    if (!fs.existsSync(mPath)) return null;
    try {
        const m = JSON.parse(fs.readFileSync(mPath, 'utf8'));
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

function fetchJSON(url, headers = {}) {
    return new Promise((resolve, reject) => {
        const mod = url.startsWith('https') ? https : http;
        const req = mod.get(url, { headers: { 'User-Agent': 'APEX-Engine/2.0', ...headers } }, res => {
            if (res.statusCode === 301 || res.statusCode === 302) {
                return fetchJSON(res.headers.location, headers).then(resolve).catch(reject);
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

module.exports = {
    extractClipAudio,
    resolvePexelsVideoLayers,
    // Shared with video-source.js (generic `video` layer) so both modules
    // use one code path for download/extract/mutate/cache instead of two.
    extractMp4Frames,
    downloadFile,
    mutateToImageSequence,
    degradeLayer,
    saveFrameManifest,
    loadFrameManifest,
};