'use strict';
/**
 * video-source.js — APEX Engine Generic Video Layer
 * ─────────────────────────────────────────────────────────────────────────
 * Resolves { type: 'video' } layers before render. Unlike `pexels-video.js`
 * (which searches Pexels' API for you), this layer takes a video you (or
 * your own config code) already resolved — a direct download URL from any
 * source (NARA, DVIDS, archive.org, your own CDN, whatever), or a local
 * file path — and turns it into frames the SAME way pexels-video.js does.
 *
 * WHY NOT JUST PLAY <video> IN AN ApexCasing AND RECORD IT:
 * Not viable under this engine's render model. html-record.js drives frame
 * capture by pausing the page with CDP's Emulation.setVirtualTimePolicy and
 * advancing it in fixed budgets between screenshots — that's what makes
 * narration/beat-sync frame-accurate. Virtual time does not govern
 * <video>/media decode (that runs on Chrome's real media pipeline), so a
 * live <video> element's position at each screenshot is unsynced with the
 * virtual-time budget — frozen frames or nondeterministic jumps depending
 * on the Chrome build. Making that path deterministic would mean switching
 * to continuous real-time capture, which reintroduces the exact
 * captureScreenshot hang class html-record.js already has a relaunch/
 * circuit-breaker system to work around, and is slower. Pre-extracting
 * frames with FFmpeg (this file) sidesteps the problem entirely and is the
 * same trick pexels-video.js already uses successfully.
 *
 * HOW IT WORKS:
 *   Post-TTS (Phase 1.05 in engine-ci.js, right after TTS and right before
 *   Pexels video resolution): by this point sceneAudio[i].duration — the
 *   real, narration-computed length the scene will actually play for — is
 *   known, so:
 *     1. If `url` is given, download it. If `path` is given, read it in
 *        place — no network call, no API needed.
 *     2. Trim to `maxDuration` seconds — defaults to the scene's real
 *        duration, not a guess — and extract frames with FFmpeg at `fps`
 *        (default: source fps, capped at 30).
 *     3. Mutate layer in-place → type: 'image-sequence', same as
 *        pexels-video.js — so it inherits every image-layer property
 *        (x, y, width, height, fit, opacity, blend, borderRadius, Ken
 *        Burns, background, etc.) for free via drawImageSequence/drawImage.
 *   Frame extraction, download, caching, and mutation all reuse the exact
 *   functions pexels-video.js uses (imported from there) — one code path,
 *   not a fork of it.
 *
 * DYNAMIC / API-SOURCED VIDEO (NARA, DVIDS, Internet Archive, etc.):
 *   This layer doesn't integrate any specific archive's API — it doesn't
 *   need to. APEX already supports async config functions, so resolve the
 *   direct file URL yourself in config (hit NARA's, DVIDS', or archive.org's
 *   search API, whatever), then hand the resolved link straight to `url`:
 *
 *     layers: [
 *       await (async () => {
 *         const res  = await fetch('https://api.example-archive.gov/search?q=apollo+11');
 *         const data = await res.json();
 *         return { type: 'video', url: data.items[0].downloadUrl,
 *                  x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' };
 *       })(),
 *     ]
 *
 * CONFIG USAGE:
 *   // Direct download link from any API/archive:
 *   { type: 'video', url: 'https://media.example.gov/clip.mp4',
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' }
 *
 *   // Local file already on disk (no download):
 *   { type: 'video', path: './assets/broll/archival-clip.mp4',
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' }
 *
 *   // Longer trim, custom extraction fps:
 *   { type: 'video', url: 'https://media.example.gov/clip.mp4',
 *     maxDuration: 10, fps: 24, x: 0, y: 0, width: 1920, height: 1080 }
 *
 * LAYER PROPERTIES (exactly one of url/path required):
 *   url          {string}  — direct video download URL (http/https)
 *   path         {string}  — local video file path (skips download)
 *   maxDuration  {number}  — seconds of the clip to extract  (default: scene's real duration)
 *   fps          {number}  — extraction frame rate, capped 30  (default: source fps)
 *   loop         {boolean} — loop the trimmed clip for the full scene (default: true)
 *   keepAudio    {boolean} — extract and keep the clip's own audio (default: false)
 *   audioVolume  {number}  — kept-audio volume, 0-2 (default: 1, baked in at extraction)
 *   opacity, blend, x, y, width, height, fit, borderRadius — same as any image layer
 *
 * AUDIO: off by default (source audio is dropped) — set `keepAudio: true`
 * to extract it. It's trimmed to the same `maxDuration` window as the
 * frames, then looped to match if the frame sequence itself is looping
 * (`loop: true`, the default), so a tap/pour/crinkle sound stays synced to
 * its looped visual instead of cutting out after one pass. Wired through
 * to the encoder as this scene's own audio bed, mixed alongside narration
 * and bgMusic — see engine-ci.js's `sourceAudioPaths` and encoder.js's
 * 3-way mix. Off by default because most shorts are narration/music-led
 * and would just mute it anyway; ASMR-style content is the case where you
 * actually want it on, since the clip's own sound IS the content.
 * ─────────────────────────────────────────────────────────────────────────
 */

const path  = require('path');
const fs    = require('fs');
const fse   = require('fs-extra');
const crypto = require('crypto');

const {
    extractMp4Frames,
    extractClipAudio,
    downloadFile,
    mutateToImageSequence,
    degradeLayer,
    saveFrameManifest,
    loadFrameManifest,
} = require('./pexels-video');

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ══════════════════════════════════════════════════════════════════════════

async function resolveVideoLayers(scenes, workDir, sceneAudio) {
    const videoDir = path.join(workDir, 'video-source');
    fse.ensureDirSync(videoDir);

    const tasks = [];
    scenes.forEach((scene, i) => {
        if (!scene.layers) return;
        for (const layer of scene.layers) {
            if (layer.type === 'video') {
                tasks.push({ layer, sceneDuration: sceneAudio?.[i]?.duration ?? scene.duration ?? 6 });
            }
        }
    });

    if (tasks.length === 0) {
        console.log('[VideoSource] No video layers found.');
        return;
    }

    console.log(`[VideoSource] Resolving ${tasks.length} video layer(s)...`);

    for (const { layer, sceneDuration } of tasks) {
        await resolveVideoLayer(layer, videoDir, sceneDuration);
    }

    const resolved = tasks.filter(t => t.layer.type === 'image-sequence').length;
    console.log(`[VideoSource] ✓ ${resolved}/${tasks.length} layer(s) ready.\n`);
}

// ══════════════════════════════════════════════════════════════════════════
// INTERNAL — resolve a single layer
// ══════════════════════════════════════════════════════════════════════════

async function resolveVideoLayer(layer, videoDir, sceneDuration) {
    if (!layer.url && !layer.path) {
        console.warn('[VideoSource] ✗ video layer needs a "url" or "path" — skipping.');
        degradeLayer(layer);
        return;
    }
    if (layer.url && layer.path) {
        console.warn('[VideoSource] ✗ video layer has both "url" and "path" — pick one. Using "path".');
    }

    // Default to the scene's real (narration-computed) duration, not a guess.
    // `layer.maxDuration` still wins if you want a shorter/looped clip on purpose.
    const maxDuration = layer.maxDuration ?? sceneDuration ?? 6;
    const cacheKey = (layer.path
        ? `path::${path.resolve(layer.path)}`
        : `url::${layer.url}`)
        + (layer.keepAudio ? `::audio::${layer.audioVolume ?? 1}` : '');
    const hashId    = crypto.createHash('md5').update(cacheKey).digest('hex').slice(0, 12);
    const framesDir = path.join(videoDir, hashId);

    // ── Cache hit — frames already extracted ────────────────────────────────
    if (fs.existsSync(framesDir)) {
        const cached = loadFrameManifest(framesDir);
        if (cached) {
            console.log(`[VideoSource] Cached: "${(layer.path || layer.url).toString().slice(0, 60)}"`);
            mutateToImageSequence(layer, cached.srcs, cached.fps);
            if (layer.keepAudio && cached.audioPath && fs.existsSync(cached.audioPath)) {
                layer._audioPath = cached.audioPath;
            }
            return;
        }
    }

    fse.ensureDirSync(framesDir);

    // ── Get the source file locally — download, or read path in place ──────
    let localFile;
    if (layer.path) {
        if (!fs.existsSync(layer.path)) {
            console.warn(`[VideoSource] ✗ path not found: ${layer.path}`);
            degradeLayer(layer);
            return;
        }
        localFile = layer.path;
    } else {
        localFile = path.join(framesDir, 'source.mp4');
        try {
            console.log(`[VideoSource] Downloading: ${layer.url.slice(0, 70)}`);
            await downloadFile(layer.url, localFile);
        } catch (e) {
            console.warn(`[VideoSource] ✗ Download failed: ${e.message.slice(0, 80)}`);
            degradeLayer(layer);
            return;
        }
    }

    // ── Trim + extract frames ───────────────────────────────────────────────
    let srcs, fps;
    try {
        ({ srcs, fps } = await extractMp4Frames(localFile, framesDir, maxDuration, layer.fps));
    } catch (e) {
        console.warn(`[VideoSource] ✗ Frame extraction failed: ${e.message.slice(0, 80)}`);
        degradeLayer(layer);
        return;
    }

    if (!srcs || srcs.length === 0) {
        console.warn(`[VideoSource] ✗ No frames extracted for "${(layer.path || layer.url)}"`);
        degradeLayer(layer);
        return;
    }

    // ── Optional: keep the clip's own audio ─────────────────────────────────
    let audioPath = null;
    if (layer.keepAudio) {
        audioPath = extractClipAudio(localFile, framesDir, maxDuration, sceneDuration, layer.loop ?? true, layer.audioVolume ?? 1.0);
        if (audioPath) {
            console.log(`[VideoSource]  ✓ kept source audio (${(sceneDuration > maxDuration && (layer.loop ?? true)) ? 'looped to ' + sceneDuration + 's' : 'trimmed to ' + maxDuration + 's'})`);
        } else {
            console.log('[VideoSource]  — no audio stream on source clip, or extraction failed.');
        }
    }

    saveFrameManifest(framesDir, { srcs, fps, audioPath });
    console.log(`[VideoSource]  ✓ ${srcs.length} frames @ ${fps.toFixed(1)}fps (${maxDuration}s trim)`);
    mutateToImageSequence(layer, srcs, fps);
    if (audioPath) layer._audioPath = audioPath;
}

// ══════════════════════════════════════════════════════════════════════════
// EXPORTS
// ══════════════════════════════════════════════════════════════════════════

module.exports = { resolveVideoLayers };