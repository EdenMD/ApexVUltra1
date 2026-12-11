'use strict';
/**
 * youtube-video.js — APEX Engine YouTube Video Integration
 * ─────────────────────────────────────────────────────────────────────────
 * Resolves { type: 'youtube-video' } layers before render by *searching*
 * YouTube via yt-dlp — same shape as `pexels-video`, but the search/fetch
 * step hits YouTube (through yt-dlp) instead of the Pexels API. Everything
 * after "get an mp4 locally" — trim, frame-extract, mutate to
 * `image-sequence`, cache — reuses pexels-video.js's own helpers directly,
 * exactly like `video-source.js` already does. One extraction/caching code
 * path, three ways to feed it a source video (url/path, Pexels search,
 * YouTube search).
 *
 * HOW IT WORKS:
 *   Post-TTS (Phase 1.15 in engine-ci.js, right after Pexels video
 *   resolution): by this point sceneAudio[i].duration — the real,
 *   narration-computed length the scene will actually play for — is known:
 *     1. Search YouTube for `query` via `yt-dlp "ytsearch<N>:<query>" -J
 *        --flat-playlist` (or skip straight to a video if `videoId` is
 *        given).
 *     2. Pick `resultIndex` from the result list.
 *     3. Download that video with yt-dlp — video-only stream by default
 *        (`bv*`, no audio requested at all, since this engine's video
 *        layers never keep source audio — see NO AUDIO below).
 *     4. Trim to `maxDuration` seconds and extract PNG frames with FFmpeg,
 *        via `extractMp4Frames` (imported from pexels-video.js — identical
 *        trim-then-fps-filter approach).
 *     5. Mutate layer in-place → type: 'image-sequence', same as every
 *        other video-sourcing layer in this engine.
 *
 * CONFIG USAGE:
 *   // Search by keyword:
 *   { type: 'youtube-video', query: 'soviet tank column parade',
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' }
 *
 *   // Different result from the same search:
 *   { type: 'youtube-video', query: 'f-14 tomcat carrier landing',
 *     resultIndex: 2, maxDuration: 8,
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' }
 *
 *   // Exact video by id (deterministic, no search):
 *   { type: 'youtube-video', videoId: 'dQw4w9WgXcQ',
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' }
 *
 *   // Cap search quality/height explicitly:
 *   { type: 'youtube-video', query: 'apollo 11 launch archival footage',
 *     quality: 'bv*[height<=720][ext=mp4]/bv*[height<=720]/bv*',
 *     x: 0, y: 0, width: 1920, height: 1080, fit: 'cover' }
 *
 * LAYER PROPERTIES (all optional except query or videoId):
 *   query        {string}  — search term
 *   videoId      {string}  — exact YouTube video id, e.g. 'dQw4w9WgXcQ' (skips search)
 *   resultIndex  {number}  — which search result to use            (default: 0)
 *   maxResults   {number}  — how many search results to fetch      (default: max(resultIndex+1, 8))
 *   maxDuration  {number}  — seconds of the clip to extract        (default: scene's real duration)
 *   fps          {number}  — extraction frame rate, capped 30      (default: source fps)
 *   loop         {boolean} — loop the trimmed clip for the full scene (default: true)
 *   quality      {string}  — yt-dlp `-f` format selector override
 *                            (default: 'bv*[height<=1080][ext=mp4]/bv*[height<=1080]/bv*[ext=mp4]/bv*')
 *   opacity, blend, x, y, width, height, fit, borderRadius — same as any image layer
 *
 * REQUIRES: yt-dlp on PATH. No API key — see the "Install yt-dlp" step in
 * .github/workflows/generate-video.yml (`pip3 install -U yt-dlp`).
 *
 * NO AUDIO: same rule as `video`/`pexels-video` — this layer never
 * extracts or mixes source audio into the render (see those files' own
 * "No Audio" sections for why: looping + amix/adelay cost). The default
 * `quality` format selector (`bv*...`) requests video-only streams from
 * yt-dlp specifically so there's no audio track to discard in the first
 * place — faster download, same result.
 *
 * A NOTE ON REUSING DOWNLOADED YOUTUBE FOOTAGE: YouTube's Terms of Service
 * restrict downloading videos outside YouTube's own offline-playback
 * features, and reused footage can still trigger a Content ID claim
 * against the original uploader regardless of how it's used downstream.
 * That's a per-clip judgment call for whoever picks the search queries —
 * this layer doesn't make it for you.
 * ─────────────────────────────────────────────────────────────────────────
 */

const path   = require('path');
const fs     = require('fs');
const fse    = require('fs-extra');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const {
    extractMp4Frames,
    mutateToImageSequence,
    degradeLayer,
    saveFrameManifest,
    loadFrameManifest,
} = require('./pexels-video');

const DEFAULT_QUALITY =
    'bv*[height<=1080][ext=mp4]/bv*[height<=1080]/bv*[ext=mp4]/bv*';

// How many search results to try downloading (starting at resultIndex,
// walking forward) before a query-based layer gives up. Absorbs per-video
// failures (age-restricted/region-blocked/private/deleted) — see the big
// comment at the call site in resolveYouTubeVideoLayer for what this does
// and doesn't fix.
const YT_MAX_DOWNLOAD_ATTEMPTS = 3;

// Optional path to a cookies.txt (Netscape format) exported from a signed-in
// YouTube session. Not required for most videos, but yt-dlp on datacenter
// IPs (GitHub Actions included) increasingly hits YouTube's "Sign in to
// confirm you're not a bot" check even for public videos — a cookies file
// is the reliable fix for that once the player_client workaround below
// stops being enough. Unset by default; set this env var in the workflow
// (pointing at a file written from a secret) to turn it on.
const YT_COOKIES_FILE = process.env.YTDLP_COOKIES_FILE || null;

// Cache of raw search results, keyed by query::maxResults, so multiple
// layers sharing a query (via resultIndex) only fire one yt-dlp search.
const ytResultsCache = new Map();

let ytDlpChecked    = false;
let ytDlpAvailable  = false;

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ══════════════════════════════════════════════════════════════════════════

async function resolveYouTubeVideoLayers(scenes, workDir, sceneAudio) {
    const videoDir = path.join(workDir, 'youtube-video');
    fse.ensureDirSync(videoDir);

    const tasks = [];
    scenes.forEach((scene, i) => {
        if (!scene.layers) return;
        for (const layer of scene.layers) {
            if (layer.type === 'youtube-video') {
                tasks.push({ layer, sceneDuration: sceneAudio?.[i]?.duration ?? scene.duration ?? 6 });
            }
        }
    });

    if (tasks.length === 0) {
        console.log('[YouTubeVideo] No youtube-video layers found.');
        return;
    }

    if (!checkYtDlp()) {
        console.error('[YouTubeVideo] ✗ yt-dlp not found on PATH.');
        console.error('[YouTubeVideo]   Install it: pip3 install -U yt-dlp  (see generate-video.yml)');
        for (const { layer } of tasks) degradeLayer(layer);
        return;
    }

    console.log(`[YouTubeVideo] Resolving ${tasks.length} youtube-video layer(s)...`);

    for (const { layer, sceneDuration } of tasks) {
        await resolveYouTubeVideoLayer(layer, videoDir, sceneDuration);
    }

    const resolved = tasks.filter(t => t.layer.type === 'image-sequence').length;
    console.log(`[YouTubeVideo] ✓ ${resolved}/${tasks.length} layer(s) ready.\n`);
}

// ══════════════════════════════════════════════════════════════════════════
// INTERNAL — resolve a single layer
// ══════════════════════════════════════════════════════════════════════════

async function resolveYouTubeVideoLayer(layer, videoDir, sceneDuration) {
    if (!layer.query && !layer.videoId) {
        console.warn('[YouTubeVideo] ✗ youtube-video layer needs a "query" or "videoId" — skipping.');
        degradeLayer(layer);
        return;
    }

    const resultIndex = layer.resultIndex ?? 0;
    const maxResults   = layer.maxResults  ?? Math.max(resultIndex + 1, 8);
    // Defaults to the scene's real (narration-computed) duration, not a guess.
    const maxDuration  = layer.maxDuration ?? sceneDuration ?? 6;
    const quality      = layer.quality     ?? DEFAULT_QUALITY;

    const cacheKey = layer.videoId
        ? `id::${layer.videoId}`
        : `q::${(layer.query || '').toLowerCase().trim()}::${resultIndex}`;
    const hashId    = crypto.createHash('md5').update(cacheKey).digest('hex').slice(0, 12);
    const framesDir = path.join(videoDir, hashId);

    // ── Cache hit — frames already extracted ────────────────────────────────
    if (fs.existsSync(framesDir)) {
        const cached = loadFrameManifest(framesDir);
        if (cached) {
            console.log(`[YouTubeVideo] Cached: "${(layer.query || layer.videoId || '').toString().slice(0, 40)}"`);
            mutateToImageSequence(layer, cached.srcs, cached.fps);
            cleanupYouTubeKeys(layer);
            return;
        }
    }

    // ── Resolve a video id + download it ────────────────────────────────
    // videoId given explicitly → exactly one attempt, no fallback (the
    // point of videoId is "get me THIS clip, deterministically").
    // query given → try resultIndex first, then walk forward through the
    // remaining search results (up to YT_MAX_DOWNLOAD_ATTEMPTS) before
    // giving up. This absorbs *per-video* failures (age-restricted,
    // region-blocked, private, deleted) — it does NOT absorb a *systemic*
    // failure (e.g. every request getting YouTube's bot-check), which will
    // still exhaust every attempt and degrade. Read the logged stderr to
    // tell the two apart — see ytDownload()'s error-surfacing below.
    let results = null;
    if (!layer.videoId) {
        try {
            results = await ytSearch(layer.query, maxResults);
        } catch (e) {
            console.warn(`[YouTubeVideo] ✗ Search failed for "${layer.query}": ${describeYtDlpError(e).slice(0, 300)}`);
            degradeLayer(layer);
            return;
        }
        if (!results || results.length === 0) {
            console.warn(`[YouTubeVideo] ✗ No results for "${layer.query}"`);
            degradeLayer(layer);
            return;
        }
    }

    fse.ensureDirSync(framesDir);
    const localFile = path.join(framesDir, 'source.mp4');

    const attempts = layer.videoId
        ? [layer.videoId]
        : buildAttemptList(results, resultIndex, YT_MAX_DOWNLOAD_ATTEMPTS);

    let videoId = null;
    let lastErr = null;
    for (const candidateId of attempts) {
        try {
            console.log(`[YouTubeVideo] Downloading: ${candidateId} (${quality.slice(0, 40)}...)`);
            ytDownload(candidateId, localFile, quality);
            videoId = candidateId;
            break;
        } catch (e) {
            lastErr = e;
            console.warn(`[YouTubeVideo] ✗ Download failed for ${candidateId}: ${describeYtDlpError(e).slice(0, 300)}`);
            // Clean up any partial file yt-dlp left behind before trying the next candidate.
            try { fs.existsSync(localFile) && fs.unlinkSync(localFile); } catch (_) {}
        }
    }

    if (!videoId) {
        console.warn(`[YouTubeVideo] ✗ All ${attempts.length} download attempt(s) failed — giving up on this layer.`);
        degradeLayer(layer);
        return;
    }

    if (!fs.existsSync(localFile)) {
        console.warn(`[YouTubeVideo] ✗ yt-dlp reported success but no file was written for ${videoId}`);
        degradeLayer(layer);
        return;
    }

    // ── Trim + extract frames (identical path to pexels-video/video-source) ─
    let srcs, fps;
    try {
        ({ srcs, fps } = await extractMp4Frames(localFile, framesDir, maxDuration, layer.fps));
    } catch (e) {
        console.warn(`[YouTubeVideo] ✗ Frame extraction failed: ${e.message.slice(0, 80)}`);
        degradeLayer(layer);
        return;
    }

    if (!srcs || srcs.length === 0) {
        console.warn(`[YouTubeVideo] ✗ No frames extracted for ${videoId}`);
        degradeLayer(layer);
        return;
    }

    saveFrameManifest(framesDir, { srcs, fps });
    console.log(`[YouTubeVideo]  ✓ ${srcs.length} frames @ ${fps.toFixed(1)}fps (${maxDuration}s trim)`);
    mutateToImageSequence(layer, srcs, fps);
    cleanupYouTubeKeys(layer);
}

// ══════════════════════════════════════════════════════════════════════════
// YT-DLP CALLS
// ══════════════════════════════════════════════════════════════════════════

function checkYtDlp() {
    if (ytDlpChecked) return ytDlpAvailable;
    ytDlpChecked = true;
    try {
        execFileSync('yt-dlp', ['--version'], { timeout: 10000, stdio: ['ignore', 'ignore', 'ignore'] });
        ytDlpAvailable = true;
    } catch (_) {
        ytDlpAvailable = false;
    }
    return ytDlpAvailable;
}

/**
 * Search YouTube via yt-dlp's built-in `ytsearch<N>:<query>` pseudo-URL and
 * `--flat-playlist` (metadata only — no per-video network round trips just
 * to list results). Cached per query::maxResults so several layers sharing
 * a query (via resultIndex) only search once.
 *
 * execFileSync (not execSync) is used here deliberately — the query is
 * free text a config author writes (can contain quotes, &, $, etc.), and
 * execFileSync passes it as a real argv entry instead of interpolating it
 * into a shell string, so nothing needs manual shell-escaping.
 */
async function ytSearch(query, maxResults) {
    const cacheKey = `${(query || '').toLowerCase().trim()}::${maxResults}`;
    if (ytResultsCache.has(cacheKey)) return ytResultsCache.get(cacheKey);

    const args = [
        `ytsearch${maxResults}:${query}`,
        '-J',                  // dump one JSON object (search results = a playlist with `entries`)
        '--flat-playlist',     // metadata only, don't resolve each video's formats yet
        '--no-warnings',
    ];

    const raw = execFileSync('yt-dlp', args, {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024 * 20,
    });

    const data    = JSON.parse(raw);
    const results = (data.entries || [])
        .filter(e => e && e.id)
        .map(e => ({ id: e.id, title: e.title || '', duration: e.duration || null }));

    console.log(`[YouTubeVideo] Search "${query}" → ${results.length} result(s)`);
    ytResultsCache.set(cacheKey, results);
    return results;
}

/**
 * Download a single video by id to `outPath`. `-f` defaults to a video-only
 * selector (see DEFAULT_QUALITY) — no audio stream is requested, matching
 * this engine's no-source-audio rule for every video layer type.
 *
 * `--extractor-args youtube:player_client=android,web` works around
 * YouTube's "Sign in to confirm you're not a bot" check, which increasingly
 * hits requests from datacenter/cloud IPs (GitHub Actions runners included)
 * even for ordinary public videos — the android client path isn't subject
 * to the same check as often. This is a workaround, not a guarantee:
 * YouTube tightens this periodically and yt-dlp's maintainers adjust in
 * response (another reason the workflow installs `-U` on every run — see
 * the "Install yt-dlp" step). If it stops being enough, set
 * YTDLP_COOKIES_FILE to a path containing a real cookies.txt (Netscape
 * format, exported from a signed-in browser session) — that's the durable
 * fix once the client-spoofing workaround alone isn't.
 */
function ytDownload(videoId, outPath, quality) {
    const url  = `https://www.youtube.com/watch?v=${videoId}`;
    const args = [
        '-f', quality,
        '--merge-output-format', 'mp4',
        '--no-playlist',
        '--no-warnings',
        '--no-progress',
        '--extractor-args', 'youtube:player_client=android,web',
    ];
    if (YT_COOKIES_FILE && fs.existsSync(YT_COOKIES_FILE)) {
        args.push('--cookies', YT_COOKIES_FILE);
    }
    args.push('-o', outPath, url);
    execFileSync('yt-dlp', args, { timeout: 180000, stdio: ['ignore', 'ignore', 'pipe'] });
}

/**
 * execFileSync's thrown error's `.message` is just "Command failed: yt-dlp
 * -f ... <cmd>" — the actual reason yt-dlp printed to stderr (bot-check,
 * age restriction, private video, network error, etc.) lives in `.stderr`
 * instead, and was being silently discarded by every `e.message.slice(0,
 * 100)` call this module used to make (that's why the logs only ever
 * showed the command line, never why it failed). This pulls the real
 * message out, preferring stderr and falling back to .message.
 */
function describeYtDlpError(e) {
    const stderr = e && e.stderr ? e.stderr.toString('utf8').trim() : '';
    if (stderr) {
        // yt-dlp's actual error line is usually the last non-empty line —
        // everything above it tends to be [youtube]/[download] progress noise.
        const lines = stderr.split('\n').map(l => l.trim()).filter(Boolean);
        return lines[lines.length - 1] || stderr;
    }
    return (e && e.message) || 'unknown error';
}

/**
 * Build the ordered list of video ids to try downloading: resultIndex
 * first, then the next results in the list, up to `maxAttempts` total or
 * until the results run out — whichever is smaller.
 */
function buildAttemptList(results, resultIndex, maxAttempts) {
    const startIdx = Math.min(resultIndex, results.length - 1);
    const ordered  = [];
    for (let i = 0; i < results.length && ordered.length < maxAttempts; i++) {
        const idx = (startIdx + i) % results.length;
        if (!ordered.includes(results[idx].id)) {
            ordered.push(results[idx].id);
            if (i === 0) {
                console.log(`[YouTubeVideo] [${idx}] → ${results[idx].id} — ${(results[idx].title || '').slice(0, 60)}`);
            }
        }
    }
    return ordered;
}

// ══════════════════════════════════════════════════════════════════════════
// LAYER CLEANUP
// ══════════════════════════════════════════════════════════════════════════

// mutateToImageSequence() (pexels-video.js) already deletes the keys it
// knows about (query, id, orientation, minWidth, resultIndex, maxDuration,
// fps, url, path) — these three are specific to this layer and aren't on
// that list.
function cleanupYouTubeKeys(layer) {
    delete layer.videoId;
    delete layer.maxResults;
    delete layer.quality;
}

// ══════════════════════════════════════════════════════════════════════════
// EXPORTS
// ══════════════════════════════════════════════════════════════════════════

module.exports = { resolveYouTubeVideoLayers };
