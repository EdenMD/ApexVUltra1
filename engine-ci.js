#!/usr/bin/env node
'use strict';
/**
 * engine-ci.js  —  APEX Video Engine v2.3
 *
 * Fix: canvas composite state reset before every frame.
 * Any transition that leaks globalCompositeOperation or globalAlpha
 * is now neutralised before the next frame starts.
 */

const path    = require('path');
const fs      = require('fs');
const fse     = require('fs-extra');
const { createCanvas, loadImage } = require('canvas');

const { ensureKokoro, prefetchTTS, generateTTS, getAudioDuration, extractAmplitudeEnvelope, generateSilence } = require('./src/tts-kokoro');
const { VideoEncoder }       = require('./src/encoder');
const { drawLayer, prepareScene } = require('./src/layers');
const { drawAvatar, resetBlink }  = require('./src/avatar');
const { ParticleEmitter }    = require('./src/particles');
const { drawTransition, getTransitionDuration } = require('./src/transitions');
const { clamp, ease, tween, progress } = require('./src/easing');
const { generateAIImages }   = require('./src/image-gen');
const { resolveStockImages } = require('./src/image-api');
const { resolveGiphyLayers } = require('./src/giphy-api');
const { resolvePexelsVideoLayers } = require('./src/pexels-video');
const { resolveVideoLayers } = require('./src/video-source');
const { resolveYouTubeVideoLayers } = require('./src/youtube-video');
const { resolveLayout       } = require('./src/layout');
const { resolveBgMusic, buildAudioLayer } = require('./src/audio-fetch');
const { buildCaptionTrack, drawCaptions } = require('./src/captions');
const { recordAllHTML, recordAllHTMLAudioSynced, drawHTMLRecord } = require('./src/html-record');
const { getWordTimings, buildLyricsTrack } = require('./src/subtitle-burn');
const { generateBeat, buildBeatState, loopBeatToVideoDur } = require('./src/beat-gen');
const { generateASMR } = require('./src/asmr-gen');

// ── Config ──────────────────────────────────────────────────────────────────
// config.js can now export any of:
//   - a plain object                   module.exports = { output, scenes }
//   - a function returning one          module.exports = () => ({ ... })
//   - an async function returning one   module.exports = async () => ({ ... })
//   - a Promise resolving to one        module.exports = (async () => ({...}))()
// This is what makes a dynamic config possible — fetch data from your own
// server, a CMS, a spreadsheet, generated prompts, whatever — build the
// scenes array from it, and return/resolve it. Nothing on the engine side
// needs to know or care which shape you used; require() itself stays
// synchronous (Node has no async require), it's what we DO with the
// exported value afterward that's now async-aware.
const CONFIG_FILE = process.env.VIDEO_CONFIG || 'config.js';
const CONFIG_PATH = path.resolve(process.cwd(), CONFIG_FILE);
if (!fs.existsSync(CONFIG_PATH)) {
    console.error(`[Engine] Config not found: ${CONFIG_PATH}`);
    process.exit(1);
}

async function resolveConfig(configPath) {
    const exported = require(configPath);
    const resolved = (typeof exported === 'function') ? await exported() : await exported;
    if (!resolved || typeof resolved !== 'object') {
        throw new Error(
            `[Engine] Config at ${configPath} did not resolve to an object ` +
            `(got ${typeof resolved}). module.exports must be an object, a ` +
            `function returning one, an async function returning one, or a ` +
            `Promise that resolves to one.`
        );
    }
    if (!Array.isArray(resolved.scenes)) {
        throw new Error(`[Engine] Resolved config has no "scenes" array — check your config's return value.`);
    }
    return resolved;
}

// ── Defaults ────────────────────────────────────────────────────────────────
const DEFAULTS = {
    fps: 30, width: 1080, height: 1920, format: 'portrait',
    crf: 18, preset: 'medium', bgMusicVol: 0.22, quality: 92,
    workDir: './work', outputDir: './work',
};

// Populated inside main() once config resolution (sync or async) completes.
// Declared here, not inside main(), because several functions defined
// further down the file (buildOutputName, buildTimeline, generateAllTTS,
// renderScene) reference these via closure rather than as parameters —
// they only need config to actually be resolved by the time THEY run,
// which main() guarantees since it awaits resolution before calling any of them.
let config, cfg, W, H, FPS, TMP_AUDIO;

// ══════════════════════════════════════════════════════════════════════════
// CANVAS STATE RESET — called before every frame
// Prevents any leaked state from transitions (compositeOperation, alpha,
// shadow, transform) from corrupting subsequent frames.
// This is the fix for the "frozen at scene 8" bug.

// ══════════════════════════════════════════════════════════════════════════
function resetCanvasState(ctx) {
    ctx.globalCompositeOperation = 'source-over'; // ← key fix: transition leaks this
    ctx.globalAlpha    = 1.0;
    ctx.shadowBlur     = 0;
    ctx.shadowOffsetX  = 0;
    ctx.shadowOffsetY  = 0;
    ctx.shadowColor    = 'transparent';
    ctx.lineDash       = [];
    try { ctx.setLineDash([]); } catch (_) {}
    ctx.filter         = 'none';
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    config = await resolveConfig(CONFIG_PATH);
    cfg    = { ...DEFAULTS, ...config.output };
    if (cfg.format === 'landscape') { cfg.width = cfg.width || 1920; cfg.height = cfg.height || 1080; }
    if (cfg.format === 'square')    { cfg.width = 1080; cfg.height = 1080; }
    W = cfg.width; H = cfg.height; FPS = cfg.fps;

    ['', 'tts', 'music', 'sfx', 'ai-images', 'stock-images', 'url-images']
        .forEach(d => fse.ensureDirSync(path.join(cfg.workDir, d)));
    fse.ensureDirSync(cfg.outputDir);
    TMP_AUDIO = path.join(cfg.workDir, 'tts');

    // Remote GPU: start TTS now so it overlaps with image gen + HTML capture.
    if (process.env.APEX_GPU_URL) {
        prefetchTTS(config.scenes.filter(s => s.tts && s.tts.text).map(s => ({
            text: s.tts.text,
            options: {
                voice:   s.tts.voice   || config.defaults?.voice   || 'af_heart',
                emotion: s.tts.emotion || 'neutral',
                speed:   s.tts.speed   || config.defaults?.speed,
                ...chatterboxOpts(s.tts),
            },
        })));
    }

    console.log('');
    console.log('╔══════════════════════════════════════════╗');
    console.log('║   APEX Video Engine v2.4  —  CI Mode     ║');
    console.log('╚══════════════════════════════════════════╝');
    console.log(`[Engine] Config  : ${CONFIG_FILE}`);
    console.log(`[Engine] Output  : ${W}×${H} @ ${FPS}fps  CRF${cfg.crf} ${cfg.preset}`);
    console.log(`[Engine] Scenes  : ${config.scenes.length}`);
    console.log('');

    // ── Phase -1: Image resolution ────────────────────────────────────────
    const hasStock  = config.scenes.some(s => s.layers?.some(l =>
    l.type === 'stock-image' || l.type === 'stock-image-sequence'));
    const hasUrlImg = config.scenes.some(s => s.layers?.some(l =>
        l.type === 'image' && l.src?.startsWith('http')));
    if (hasStock || hasUrlImg) {
        console.log('[Engine] ── Phase -1: Image Resolution ──');
        await resolveStockImages(config.scenes, cfg.workDir);
    }

    // ── Phase -0.75: Layout resolution ───────────────────────────────────
    const hasLayoutScenes = config.scenes.some(s => s.layout);
    if (hasLayoutScenes) {
        console.log('[Engine] ── Phase -0.75: Layout Resolution ──');
        resolveLayout(config.scenes);
        const count = config.scenes.filter(s => s.__layoutResolved).length;
        console.log(`[Engine]  ✓ ${count} scene(s) resolved via layout system\n`);
    }

    // NOTE: Video/Pexels-video resolution moved to Phase 1.05/1.1, right after
    // TTS — see below. Scene duration for TTS-driven scenes isn't known until
    // narration audio is generated, so extracting video frames here (before
    // TTS) meant guessing a duration instead of using the real one.

    // ── Phase -0.5: Giphy resolution ──────────────────────────────────────
    const hasGiphy = config.scenes.some(s => s.layers?.some(l => l.type === 'giphy'));
    if (hasGiphy) {
        console.log('[Engine] ── Phase -0.5: Giphy Resolution ──');
        await resolveGiphyLayers(config.scenes, cfg.workDir);
        console.log('');
    }

    // ── Phase 0: AI image generation ─────────────────────────────────────
    const hasAI = config.scenes.some(s => s.layers?.some(l => l.type === 'ai-image'));
    if (hasAI) {
        console.log('[Engine] ── Phase 0: AI Image Generation ──');
        await generateAIImages(config.scenes, cfg.workDir);
        console.log('');
    }

    // ── Phase 0.25: HTML recording (non-audioSync layers only) ────────────
    // Layers with audioSync: true are deferred to Phase 1.6 (after TTS + beats).
    const hasHTML = config.scenes.some(s => s.layers?.some(l => l.type === 'html-record'));
    if (hasHTML) {
        console.log('[Engine] ── Phase 0.25: HTML Recording ──');
        await recordAllHTML(config.scenes, cfg.workDir, FPS);
        const deferredCount = config.scenes.reduce((n, s) =>
            n + (s.layers || []).filter(l => l.type === 'html-record' && l.audioSync).length, 0);
        if (deferredCount > 0)
            console.log(`[HTMLRec] ${deferredCount} audio-synced layer(s) deferred → Phase 1.6`);
        console.log('');
    }

    // ── Phase 0.4: Beat generation ─────────────────────────────────────────
    let beatResult = null;
    if (config.output?.beat) {
        console.log('[Engine] ── Phase 0.4: Beat Generation ──');
        beatResult = await generateBeat(config.output.beat, cfg.workDir);
        if (beatResult) {
            console.log(`[BeatGen] Timeline: ${beatResult.timeline.events?.length} events @ ${beatResult.timeline.bpm}bpm`);
        }
        console.log('');
    }

    // ── Phase 0.45: ASMR audio generation ────────────────────────────────
    // Same contract as beat-gen: config-driven, zero-API, FFmpeg-synthesized.
    // Unlike a beat (a rhythm bed under narration), ASMR audio is usually
    // the video's main attraction, so it takes priority over both beat and
    // bgMusic when present — see Phase 0.5 below.
    let asmrResult = null;
    if (config.output?.asmr) {
        console.log('[Engine] ── Phase 0.45: ASMR Audio Generation ──');
        asmrResult = await generateASMR(config.output.asmr, cfg.workDir);
        if (asmrResult) {
            console.log(`[ASMRGen] Timeline: ${asmrResult.timeline.events?.length} events, type=${asmrResult.timeline.type}`);
        }
        console.log('');
    }

    // ── Phase 0.5: Background music ───────────────────────────────────────
    console.log('[Engine] ── Phase 0.5: Audio Setup ──');
    let resolvedBgMusic = await resolveBgMusic(config.output?.bgMusic, cfg.workDir);

    // Priority: generated ASMR audio > generated beat > configured bgMusic.
    // Loop it to fill the full video duration after we know totalDur.
    if (asmrResult?.wavPath) {
        resolvedBgMusic = asmrResult.wavPath;
        // `output.asmr.bgVolume` is a dedicated, clearly-named knob for
        // "how loud does the ASMR bed sit as background audio" — takes
        // priority over the generic bgMusicVol default (0.22) so you don't
        // have to know that ASMR-as-bgMusic even goes through that path.
        if (config.output.asmr.bgVolume !== undefined) {
            cfg.bgMusicVol = Math.max(0, Math.min(2, config.output.asmr.bgVolume));
        }
        console.log(`[Audio] BG music  : asmr.wav (generated, type=${asmrResult.timeline.type}, vol=${cfg.bgMusicVol})`);
    } else if (beatResult?.wavPath) {
        resolvedBgMusic = beatResult.wavPath;  // will be looped after timeline built
        console.log(`[Audio] BG music  : beat.wav (generated)`);
    } else {
        console.log(resolvedBgMusic
            ? `[Audio] BG music  : ${path.basename(resolvedBgMusic)}`
            : '[Audio] No background music.');
    }
    console.log('');

    // ── Phase 1: TTS ──────────────────────────────────────────────────────
    console.log('[Engine] ── Phase 1: TTS ──');
    await ensureKokoro(cfg.workDir);
    const sceneAudio = await generateAllTTS(config.scenes);

    // ── Phase 1.05: Video layer resolution (generic url/path) ──────────────
    // Runs after TTS (not before, like the other resolution phases) because
    // it needs sceneAudio[i].duration — the real, narration-computed scene
    // length — to decide how much of the source clip to extract by default.
    // A scene's actual on-screen time isn't knowable until TTS has run.
    const hasVideo = config.scenes.some(s => s.layers?.some(l => l.type === 'video'));
    if (hasVideo) {
        console.log('[Engine] ── Phase 1.05: Video Resolution ──');
        await resolveVideoLayers(config.scenes, cfg.workDir, sceneAudio);
        console.log('');
    }

    // ── Phase 1.1: Pexels video resolution ──────────────────────────────────
    // Same reasoning as Phase 1.05 above.
    const hasPexelsVideo = config.scenes.some(s => s.layers?.some(l => l.type === 'pexels-video'));
    if (hasPexelsVideo) {
        console.log('[Engine] ── Phase 1.1: Pexels Video Resolution ──');
        await resolvePexelsVideoLayers(config.scenes, cfg.workDir, sceneAudio);
        console.log('');
    }

    // ── Phase 1.15: YouTube video resolution ────────────────────────────────
    // Same reasoning as Phase 1.05/1.1 above — needs sceneAudio[i].duration.
    const hasYouTubeVideo = config.scenes.some(s => s.layers?.some(l => l.type === 'youtube-video'));
    if (hasYouTubeVideo) {
        console.log('[Engine] ── Phase 1.15: YouTube Video Resolution ──');
        await resolveYouTubeVideoLayers(config.scenes, cfg.workDir, sceneAudio);
        console.log('');
    }

    // ── Build caption tracks ──────────────────────────────────────────────
    const captionTracks = config.scenes.map((scene, i) => {
        if (!scene.captions) return null;
        const text = scene.tts?.text || '';
        // FIX: Must use audioDur (pure TTS speech seconds) NOT duration (which includes pauseAfter).
        const audioDur = sceneAudio[i]?.audioDur ?? sceneAudio[i]?.duration ?? 3;
        return buildCaptionTrack(text, audioDur, scene.captions);
    });
    if (captionTracks.some(Boolean))
        console.log(`[Engine] Captions: ${captionTracks.filter(Boolean).length} scene(s) tracked`);

    // ── Phase 1.2: Word timings + Lyrics tracks ───────────────────────────
    // For any scene with subtitleBurn, lyrics=true, or lyricsText,
    // build precise word timings (WhisperX if available, syllable estimator fallback).
    // These are injected into lyrics-line layers at render time.
    const lyricsNeedsWiring = config.scenes.some(s =>
        s.lyrics || s.lyricsText || s.subtitleBurn ||
        s.layers?.some(l => l.type === 'lyrics-line')
    );
    const wordTimingTracks = [];
    if (lyricsNeedsWiring) {
        console.log('[Engine] ── Phase 1.2: Subtitle / Lyrics Alignment ──');
        for (let i = 0; i < config.scenes.length; i++) {
            const scene   = config.scenes[i];
            const sa      = sceneAudio[i];
            const needsWt = scene.lyrics || scene.lyricsText || scene.subtitleBurn ||
                            scene.layers?.some(l => l.type === 'lyrics-line');
            if (!needsWt) { wordTimingTracks.push(null); continue; }
            const text    = scene.lyricsText || scene.tts?.text || '';
            const dur     = sa?.audioDur ?? sa?.duration ?? 3;
            const wt      = await getWordTimings(scene, sa?.wavPath || null, dur, cfg.workDir);
            const wpl     = scene.lyricsWordsPerLine ?? 5;
            const track   = buildLyricsTrack(wt, wpl);
            wordTimingTracks.push(track);
            console.log(`[Engine] Scene ${i+1}: ${wt.length} words aligned`);
            // Inject track into any lyrics-line layers so they can render
            if (scene.layers) {
                scene.layers.forEach(layer => {
                    if (layer.type === 'lyrics-line' && !layer.lyricsTrack) {
                        layer.lyricsTrack = track;
                    }
                });
            }
        }
        console.log('');
    } else {
        config.scenes.forEach(() => wordTimingTracks.push(null));
    }

    // ── Phase 1.6: Audio-synced HTML recording ────────────────────────────
    // Runs AFTER TTS (word timings available) and beat generation.
    // Injects window.__APEX_AUDIO__ + dispatches 'apexframe' every frame.
    const hasAudioSyncHTML = config.scenes.some(s =>
        s.layers?.some(l => l.type === 'html-record' && l.audioSync)
    );
    if (hasAudioSyncHTML) {
        console.log('[Engine] ── Phase 1.6: Audio-Synced HTML Recording ──');

        // Each scene's start time in the FINAL video timeline. Needed because
        // frame 0 of a scene's own recording is NOT frame 0 of the global
        // beat timeline for any scene after the first — without this, beat
        // matching and bg-music sampling are silently wrong for every scene
        // but the first. Mirrors buildTimeline()'s duration formula, which
        // runs later in the file and isn't available yet at this point.
        let cursorT = 0;
        const sceneStartTimes = [];
        for (let i = 0; i < config.scenes.length; i++) {
            sceneStartTimes.push(cursorT);
            cursorT += config.scenes[i].duration ?? sceneAudio[i]?.duration ?? 3;
        }

        // Real background-music/beat energy, sampled with wraparound from the
        // RAW (pre-loop) bg audio file. FIX: this used to be hardcoded to an
        // all-zero array, so `bgAmplitude` in every audioSync HTML page was
        // always 0 regardless of what was actually playing. The final mix
        // loops this same file from its start via `-stream_loop`, so wrapping
        // into its own natural duration (mod) gives the same energy values
        // the final render will actually play at any given global time —
        // even though the loop-to-full-duration pass itself hasn't run yet
        // at this point in the pipeline.
        let bgEnvelopeFull = null;
        if (resolvedBgMusic && fs.existsSync(resolvedBgMusic)) {
            try {
                const bgDurProbe = await getAudioDuration(resolvedBgMusic);
                const bgFrames   = Math.max(1, Math.ceil(bgDurProbe * FPS));
                bgEnvelopeFull   = await extractAmplitudeEnvelope(resolvedBgMusic, FPS, bgFrames);
            } catch (e) {
                console.warn('[Engine] Could not extract bg music envelope for audioSync:', e.message);
            }
        }

        const syncAudioData = [];
        for (let i = 0; i < config.scenes.length; i++) {
            const scene        = config.scenes[i];
            const sa           = sceneAudio[i];
            const hasSyncLayer = scene.layers?.some(l => l.type === 'html-record' && l.audioSync);

            if (!hasSyncLayer || !sa) { syncAudioData.push(null); continue; }

            // Flat word array — flatten from lyricsTrack if available, else run fresh
            let words = [];
            if (wordTimingTracks[i]?.lines) {
                words = wordTimingTracks[i].lines.flatMap(line => line.words);
            } else if (scene.tts?.text) {
                words = await getWordTimings(scene, sa.wavPath, sa.audioDur ?? sa.duration ?? 3, cfg.workDir);
            }

            const sceneDurS   = sa.audioDur ?? sa.duration ?? 3;
            const sceneFrames = Math.ceil(sceneDurS * FPS);
            const sceneStartS = sceneStartTimes[i];
            const sceneStartF = Math.floor(sceneStartS * FPS);

            // Per-frame TTS amplitude envelope for this scene (already scene-relative)
            const amplitudes  = (sa.wavPath && fs.existsSync(sa.wavPath))
                ? await extractAmplitudeEnvelope(sa.wavPath, FPS, sceneFrames)
                : new Float32Array(sceneFrames).fill(0);

            // FIX: real bg-music energy instead of hardcoded zero, wrapped
            // into this scene's own frame window.
            let bgAmplitudes;
            if (bgEnvelopeFull && bgEnvelopeFull.length) {
                bgAmplitudes = new Float32Array(sceneFrames);
                for (let f = 0; f < sceneFrames; f++) {
                    bgAmplitudes[f] = bgEnvelopeFull[(sceneStartF + f) % bgEnvelopeFull.length];
                }
            } else {
                bgAmplitudes = new Float32Array(sceneFrames).fill(0);
            }

            // FIX: beat.t values only span ONE loop cycle (timeline.totalDur)
            // — the actual audio is what gets looped across the full video,
            // separately, via ffmpeg. Treating .t as a single absolute
            // timeline (as a naive slice-and-shift would) silently drops
            // every beat for any scene starting after the first loop cycle
            // (e.g. anything past ~10s with a 4-bar loop). Reconstruct every
            // repetition of the loop that overlaps this scene's absolute
            // window, then re-baseline to scene-relative time — same
            // wraparound principle as bgAmplitudes above. If beat.loop was
            // explicitly disabled, the track truly is one-shot and .t is
            // already the literal absolute time, so skip the reconstruction.
            const globalBeats = beatResult?.timeline?.events  || [];
            const loopDur     = beatResult?.timeline?.totalDur || 0;
            const beatLoops   = config.output?.beat?.loop !== false;

            let beats;
            if (beatLoops && loopDur > 0) {
                beats = [];
                const firstRep = Math.floor(sceneStartS / loopDur);
                const lastRep  = Math.floor((sceneStartS + sceneDurS) / loopDur);
                for (let rep = firstRep; rep <= lastRep; rep++) {
                    const repOffset = rep * loopDur;
                    for (const b of globalBeats) {
                        const absT = b.t + repOffset;
                        if (absT >= sceneStartS && absT < sceneStartS + sceneDurS) {
                            beats.push({ ...b, t: absT - sceneStartS });
                        }
                    }
                }
            } else {
                beats = globalBeats
                    .filter(b => b.t >= sceneStartS && b.t < sceneStartS + sceneDurS)
                    .map(b => ({ ...b, t: b.t - sceneStartS }));
            }

            // Same wraparound reconstruction as beats above, for ASMR's own
            // event timeline (taps/crinkles/swells) — the ASMR wav gets
            // looped across the full video the same way a beat does, so
            // events past one loop cycle need the same repeat-and-rebase.
            const globalAsmr  = asmrResult?.timeline?.events   || [];
            const asmrLoopDur = asmrResult?.timeline?.duration || 0;
            const asmrLoops   = config.output?.asmr?.loop !== false;

            let asmrEvents;
            if (asmrLoops && asmrLoopDur > 0) {
                asmrEvents = [];
                const firstRep = Math.floor(sceneStartS / asmrLoopDur);
                const lastRep  = Math.floor((sceneStartS + sceneDurS) / asmrLoopDur);
                for (let rep = firstRep; rep <= lastRep; rep++) {
                    const repOffset = rep * asmrLoopDur;
                    for (const ev of globalAsmr) {
                        const absT = ev.t + repOffset;
                        if (absT >= sceneStartS && absT < sceneStartS + sceneDurS) {
                            asmrEvents.push({ ...ev, t: absT - sceneStartS });
                        }
                    }
                }
            } else {
                asmrEvents = globalAsmr
                    .filter(ev => ev.t >= sceneStartS && ev.t < sceneStartS + sceneDurS)
                    .map(ev => ({ ...ev, t: ev.t - sceneStartS }));
            }

            syncAudioData.push({
                words,
                beats,
                amplitudes,
                bgAmplitudes,
                asmrEvents,
                asmrType: asmrResult?.timeline?.type || null,
                bpm:      beatResult?.timeline?.bpm || 0,
                duration: sceneDurS,
            });
        }

        await recordAllHTMLAudioSynced(config.scenes, cfg.workDir, FPS, syncAudioData);
        console.log('');
    }

    // ── Handle lyrics scenes with custom audioSrc ─────────────────────────
    // If a scene has audioSrc (a music file URL or local path), download it
    // and use it as that scene's audio instead of TTS.
    for (let i = 0; i < config.scenes.length; i++) {
        const scene = config.scenes[i];
        if (!scene.audioSrc) continue;
        console.log(`[Engine] Scene ${i+1}: resolving custom audioSrc...`);
        try {
            const ext      = path.extname(scene.audioSrc) || '.mp3';
            const localPath= path.join(cfg.workDir, 'tts', `scene_${i}_custom${ext}`);
            if (!fs.existsSync(localPath)) {
                if (scene.audioSrc.startsWith('http')) {
                    const { downloadFile } = require('./src/image-api');
                    await downloadFile(scene.audioSrc, localPath);
                } else {
                    fs.copyFileSync(path.resolve(scene.audioSrc), localPath);
                }
            }
            // Convert to WAV if needed for duration detection
            const wavLocal = localPath.replace(ext, '.wav');
            if (!fs.existsSync(wavLocal)) {
                const { spawnSync: spS } = require('child_process');
                spS('ffmpeg', ['-y','-i',localPath,'-ar','44100','-ac','2',wavLocal], {timeout:60000});
            }
            const { getAudioDuration } = require('./src/tts-kokoro');
            const dur = await getAudioDuration(fs.existsSync(wavLocal) ? wavLocal : localPath);
            sceneAudio[i] = { wavPath: fs.existsSync(wavLocal) ? wavLocal : localPath, duration: dur, audioDur: dur };
            console.log(`[Engine] Scene ${i+1}: custom audio ${dur.toFixed(2)}s`);

            // Re-run word timing alignment on the actual music audio
            if (scene.lyricsText) {
                const wt    = await getWordTimings(scene, sceneAudio[i].wavPath, dur, cfg.workDir);
                const track = buildLyricsTrack(wt, scene.lyricsWordsPerLine ?? 5);
                wordTimingTracks[i] = track;
                if (scene.layers) {
                    scene.layers.forEach(layer => {
                        if (layer.type === 'lyrics-line') layer.lyricsTrack = track;
                    });
                }
            }
        } catch(e) {
            console.warn(`[Engine] Scene ${i+1} audioSrc failed:`, e.message);
        }
    }

    // All GPU work (TTS, images, word timing) is done by this point — free
    // Kaggle now instead of keeping it running through the whole render.
    await require('./src/gpu-remote').shutdown('GPU work finished');

    const timeline    = buildTimeline(config.scenes, sceneAudio);
    const totalDur    = timeline[timeline.length - 1].endTime;
    const totalFrames = Math.ceil(totalDur * FPS);
    console.log(`[Engine] Total duration : ${totalDur.toFixed(2)}s  (${totalFrames} frames)`);

    // Loop beat to fill full video duration now that totalDur is known
    if (beatResult?.wavPath && config.output?.beat?.loop !== false) {
        resolvedBgMusic = await loopBeatToVideoDur(beatResult.wavPath, totalDur, cfg.workDir);
        console.log(`[BeatGen] Beat looped to ${totalDur.toFixed(2)}s`);
    }

    // ── Phase 1.5: SFX + mix ─────────────────────────────────────────────
    console.log('');
    console.log('[Engine] ── Phase 1.5: SFX & Audio Mix ──');
    const finalBgMusic = await buildAudioLayer(
        config.scenes, timeline, resolvedBgMusic,
        cfg.bgMusicVol, totalDur, cfg.workDir
    );

    // ── Phase 2: Rendering ────────────────────────────────────────────────
    console.log('[Engine] ── Phase 2: Rendering ──');
    const outFile    = path.join(cfg.outputDir, buildOutputName());
    const audioPaths = sceneAudio.map(s => s.wavPath).filter(Boolean);

    // Scene-aligned "kept" source-clip audio (video/pexels-video layers with
    // keepAudio: true). Concatenated end-to-end the same way voicePaths is,
    // so each scene's clip audio plays during exactly that scene's window.
    // Scenes with no keepAudio layer get an equal-length silent filler so
    // the concat stays time-aligned with the voice track.
    const hasSourceAudio = config.scenes.some(s => s.layers?.some(l => l._audioPath));
    let sourceAudioPaths = [];
    if (hasSourceAudio) {
        console.log('[Engine] Source-clip audio (keepAudio) present — building per-scene track.');
        const srcAudioDir = path.join(cfg.workDir, 'source-audio');
        fse.ensureDirSync(srcAudioDir);
        for (let i = 0; i < config.scenes.length; i++) {
            const scene    = config.scenes[i];
            const withAudio = scene.layers?.find(l => l._audioPath && fs.existsSync(l._audioPath));
            const sceneDur  = sceneAudio[i]?.duration ?? scene.duration ?? 3;
            if (withAudio) {
                sourceAudioPaths.push(withAudio._audioPath);
            } else {
                const silPath = path.join(srcAudioDir, `silence-${i}.wav`);
                await generateSilence(silPath, sceneDur);
                sourceAudioPaths.push(silPath);
            }
        }
    }

    console.log('[Engine] Extracting amplitude envelopes...');
    const ampEnvelopes = await extractAllEnvelopes(sceneAudio, FPS);

    const R = {
        timeline, totalDur, totalFrames, ampEnvelopes, captionTracks,
        beatTimeline: beatResult?.timeline ?? null,
    };

    // ── Parallel render (APEX_RENDER_WORKERS) ────────────────────────────
    // Splits the frame range into chunks (snapped to scene starts), renders
    // each in its own Node process, joins the video segments with a stream
    // copy and mixes the audio once over the whole video. Any problem →
    // falls back to the original single-process render below.
    let rendered = false;
    const nWorkers = resolveRenderWorkers(totalFrames);
    if (nWorkers > 1) {
        try {
            rendered = await renderParallel(nWorkers, R, outFile,
                { audioPaths, finalBgMusic, sourceAudioPaths });
        } catch (e) {
            console.warn(`[Engine] Parallel render failed (${e.message}) — falling back to single-process render.`);
        }
    }

    if (!rendered) {
    const encoder    = new VideoEncoder({
        outPath: outFile, fps: FPS, width: W, height: H,
        crf: cfg.crf, preset: cfg.preset, format: cfg.format,
        videoDurSecs: totalDur,  // FIX: exact duration — no +2 padding that caused silent tail
    });
    encoder.start(audioPaths, finalBgMusic, cfg.bgMusicVol, sourceAudioPaths);

    const canvas = createCanvas(W, H);
    const ctx    = canvas.getContext('2d');

    let lastPct = -1;
    for (let f = 0; f < totalFrames; f++) {
        if (encoder._dead) {
            console.warn('[Engine] Encoder closed early at frame', f);
            break;
        }

        await renderFrame(f, ctx, R);
        encoder.writeFrame(canvas.toBuffer('image/jpeg', { quality: cfg.quality / 100 }));

        const pct = Math.floor(f / totalFrames * 100);
        if (pct !== lastPct && pct % 5 === 0) {
            process.stdout.write(`\r[Engine] Rendering... ${pct}%  (frame ${f}/${totalFrames})`);
            lastPct = pct;
        }
    }

    process.stdout.write('\r[Engine] Rendering... 100% ✓\n');

    // ── Phase 3: Encode ───────────────────────────────────────────────────
    console.log('[Engine] ── Phase 3: Encoding ──');
    await encoder.finish();
    }

    if (config.output?.cleanup !== false) {
        console.log('[Engine] Cleaning up temp files...');
        fse.removeSync(TMP_AUDIO);
    }

    const stat = fs.statSync(outFile);
    console.log('');
    console.log('╔══════════════════════════════════════════╗');
    console.log(`║  ✓ Complete: ${path.basename(outFile).padEnd(27)}║`);
    console.log(`║  Size: ${(stat.size/1024/1024).toFixed(1).padEnd(6)} MB                          ║`);
    console.log('╚══════════════════════════════════════════╝');
}

// ── TTS ───────────────────────────────────────────────────────────────────────
// Chatterbox options: per-scene tts.* wins, else config.defaults.chatterbox.*
//   tts: { engine: 'chatterbox', voiceSample: './voices/me.wav', exaggeration: 0.6, cfgWeight: 0.4 }
// config.defaults.ttsEngine: 'chatterbox' makes it the default for every scene.
function chatterboxOpts(tts = {}) {
    const d = config.defaults?.chatterbox || {};
    const engine = tts.engine || config.defaults?.ttsEngine;
    if (engine !== 'chatterbox') return {};
    return {
        engine,
        voiceSample:  tts.voiceSample  ?? d.voiceSample,
        exaggeration: tts.exaggeration ?? d.exaggeration,
        cfgWeight:    tts.cfgWeight    ?? d.cfgWeight,
        temperature:  tts.temperature  ?? d.temperature,
    };
}

async function generateAllTTS(scenes) {
    const results = [];
    // Remote GPU: kick off every scene's TTS in parallel up front (no-op
    // without APEX_GPU_URL). Options mirror the loop below exactly.
    prefetchTTS(scenes.filter(s => s.tts && s.tts.text).map(s => ({
        text: s.tts.text,
        options: {
            voice:   s.tts.voice   || config.defaults?.voice   || 'af_heart',
            emotion: s.tts.emotion || 'neutral',
            speed:   s.tts.speed   || config.defaults?.speed,
            ...chatterboxOpts(s.tts),
        },
    })));
    for (let i = 0; i < scenes.length; i++) {
        const scene = scenes[i];
        if (!scene.tts) { results.push({ wavPath: null, duration: scene.duration || 3 }); continue; }
        const wavPath = path.join(TMP_AUDIO, `scene_${i}.wav`);
        const opts = {
            voice:   scene.tts.voice   || config.defaults?.voice   || 'af_heart',
            emotion: scene.tts.emotion || 'neutral',
            speed:   scene.tts.speed   || config.defaults?.speed,
            // NEW v2.6: voice editing — 'chipmunk' | 'bass' | 'deep' | 'helium' |
            // 'demon' | 'robot' | 'echo' | 'fast' | 'slow' preset name, or a
            // custom { pitch, tempo, robot, echo } object.
            voiceFX: scene.tts.voiceFX || config.defaults?.voiceFX,
            effectStrength: scene.tts.effectStrength ?? config.defaults?.effectStrength,
            ...chatterboxOpts(scene.tts),
        };
        try {
            await generateTTS(scene.tts.text, wavPath, opts);
            const dur        = await getAudioDuration(wavPath);
            const pauseAfter = scene.tts.pauseAfter  ?? 0.4;
            const pauseBefore= scene.tts.pauseBefore ?? 0;
            const total      = dur + pauseAfter + pauseBefore;
            const { spawnSync: spawnS } = require('child_process');

            // Build the audio file: [optional silence before] + speech + [silence after]
            // FIX: pauseBefore was previously only counted in 'total' but never actually
            // prepended as silence — TTS always started at t=0 making visuals ahead of voice.
            // FIX: All pauses (before AND after) now get real silence WAVs concatenated.
            let finalWav  = wavPath;
            let finalDur  = dur;
            const segments = [];

            if (pauseBefore > 0) {
                const silBefore = path.join(TMP_AUDIO, `scene_${i}_sil_before.wav`);
                await generateSilence(silBefore, pauseBefore);
                if (fs.existsSync(silBefore)) segments.push(silBefore);
            }
            segments.push(wavPath);
            if (pauseAfter > 0) {
                const silAfter = path.join(TMP_AUDIO, `scene_${i}_sil_after.wav`);
                await generateSilence(silAfter, pauseAfter);
                if (fs.existsSync(silAfter)) segments.push(silAfter);
            }

            if (segments.length > 1) {
                const paddedPath = path.join(TMP_AUDIO, `scene_${i}_padded.wav`);
                const inputs  = segments.flatMap(s => ['-i', s]);
                const n       = segments.length;
                const concat  = spawnS('ffmpeg', [
                    '-y', ...inputs,
                    '-filter_complex', `${segments.map((_,j)=>`[${j}:a]`).join('')}concat=n=${n}:v=0:a=1[aout]`,
                    '-map', '[aout]', paddedPath
                ], { timeout: 30000 });
                if (concat.status === 0 && fs.existsSync(paddedPath)) {
                    finalWav = paddedPath;
                    finalDur = await getAudioDuration(paddedPath);
                }
            }

            results.push({ wavPath: finalWav, duration: Math.max(total, finalDur), audioDur: dur });
            console.log(`[TTS] Scene ${i+1}/${scenes.length}: ${dur.toFixed(2)}s  (total: ${total.toFixed(2)}s)`);
        } catch (e) {
            console.error(`[TTS] Scene ${i} failed:`, e.message);
            results.push({ wavPath: null, duration: scene.duration || 3 });
        }
    }
    return results;
}

async function extractAllEnvelopes(sceneAudio, fps) {
    const envelopes = [];
    for (const sa of sceneAudio) {
        if (sa.wavPath && fs.existsSync(sa.wavPath)) {
            envelopes.push(await extractAmplitudeEnvelope(
                sa.wavPath, fps, Math.ceil(sa.duration * fps)
            ));
        } else {
            envelopes.push(null);
        }
    }
    return envelopes;
}

// ── Timeline ──────────────────────────────────────────────────────────────────
function buildTimeline(scenes, sceneAudio) {
    const tl = []; let t = 0;
    for (let i = 0; i < scenes.length; i++) {
        const dur       = scenes[i].duration ?? sceneAudio[i].duration ?? 3;
        const transType = scenes[i].transition || config.defaults?.transition || 'fade';
        const transDur  = scenes[i].transitionDuration ?? getTransitionDuration(transType);
        // Guard: transition cannot exceed half the scene duration
        const safeTranDur = Math.min(transDur, dur * 0.45);
        tl.push({ startTime: t, endTime: t + dur, dur, transType, transDur: safeTranDur });
        t += dur;
    }
    return tl;
}

function resolveFrame(globalT, timeline, scenes) {
    for (let i = 0; i < timeline.length; i++) {
        const { startTime, endTime, dur, transType, transDur } = timeline[i];
        if (globalT > endTime && i < timeline.length - 1) continue;
        if (globalT > endTime) {
            return {
                scene: scenes[i], sceneIdx: i, sceneT: dur, sceneDur: dur,
                transitionT: null, transitionType: null, fromScene: null, fromSceneIdx: null,
            };
        }
        const sceneT = globalT - startTime;
        if (i < timeline.length - 1 && transDur > 0 && sceneT >= dur - transDur) {
            const tT = clamp((sceneT - (dur - transDur)) / transDur);
            return {
                scene: scenes[i+1], sceneIdx: i+1, sceneDur: timeline[i+1].dur,
                sceneT: 0, transitionT: tT, transitionType: transType,
                fromScene: scenes[i], fromSceneIdx: i,
            };
        }
        return {
            scene: scenes[i], sceneIdx: i, sceneT, sceneDur: dur,
            transitionT: null, transitionType: null, fromScene: null, fromSceneIdx: null,
        };
    }
    const last = scenes[scenes.length - 1];
    return {
        scene: last, sceneIdx: scenes.length - 1,
        sceneT: timeline[timeline.length - 1].dur,
        sceneDur: timeline[timeline.length - 1].dur,
        transitionT: null, transitionType: null, fromScene: null, fromSceneIdx: null,
    };
}

// ── Scene renderer ────────────────────────────────────────────────────────────
// ── One frame (shared by the single-process loop and parallel workers) ──────
// Body moved verbatim from the original render loop.
async function renderFrame(f, ctx, R) {
    const { timeline, totalDur, ampEnvelopes, captionTracks, beatTimeline } = R;
    const globalT = f / FPS;
    const { scene, sceneIdx, sceneT, sceneDur, transitionT, transitionType,
            fromScene, fromSceneIdx } = resolveFrame(globalT, timeline, config.scenes);
    const ampEnv = ampEnvelopes[sceneIdx] || null;

    const beatState = buildBeatState(beatTimeline, sceneT, globalT, totalDur);

    resetCanvasState(ctx);

    if (transitionT !== null && fromScene) {
        const fc = createCanvas(W, H);
        const tc = createCanvas(W, H);
        const fcCtx = fc.getContext('2d');
        const tcCtx = tc.getContext('2d');
        resetCanvasState(fcCtx);
        resetCanvasState(tcCtx);

        await renderScene(
            fcCtx, fromScene, fromSceneIdx,
            timeline[fromSceneIdx].dur, timeline[fromSceneIdx].dur * 0.9,
            ampEnvelopes[fromSceneIdx], FPS, f, null, beatState
        );
        await renderScene(
            tcCtx, scene, sceneIdx,
            sceneDur, 0, ampEnv, FPS, 0, null, beatState
        );

        resetCanvasState(ctx);
        try {
            drawTransition(ctx, fc, tc, transitionT, transitionType, W, H);
        } catch (err) {
            console.warn(`[Engine] Transition '${transitionType}' failed at frame ${f}: ${err.message}`);
            ctx.drawImage(tc, 0, 0);
        }
        resetCanvasState(ctx);
    } else {
        await renderScene(ctx, scene, sceneIdx, sceneDur, sceneT, ampEnv, FPS, f, captionTracks[sceneIdx], beatState);
    }
}

// ── Parallel rendering ──────────────────────────────────────────────────────
// APEX_RENDER_WORKERS: unset/1 = original single process, N = N processes,
// 'auto' = one per CPU core, capped by free RAM (~900 MB per worker).
function resolveRenderWorkers(totalFrames) {
    const raw = String(process.env.APEX_RENDER_WORKERS || '1').toLowerCase();
    let n;
    if (raw === 'auto' || raw === 'max') {
        const os = require('os');
        const byRam = Math.floor((os.freemem() - 1024 ** 3) / (900 * 1024 ** 2));
        n = Math.min(os.cpus().length, byRam);
    } else {
        n = parseInt(raw, 10) || 1;
    }
    // Not worth splitting very short videos (< 2s of frames per worker)
    n = Math.min(n, Math.floor(totalFrames / (FPS * 2)));
    return Math.max(1, n);
}

// Split [0,totalFrames) into n ranges, snapping each cut to the nearest
// scene start when one is close — keeps scenes whole where possible.
function planChunks(n, totalFrames, timeline) {
    const starts = timeline.map(t => Math.round(t.startTime * FPS)).filter(x => x > 0 && x < totalFrames);
    const size   = totalFrames / n;
    const cuts   = [];
    for (let i = 1; i < n; i++) {
        const ideal = Math.round(i * size);
        let best = ideal, bestD = Infinity;
        for (const st of starts) {
            const d = Math.abs(st - ideal);
            if (d < bestD && d <= size * 0.35) { best = st; bestD = d; }
        }
        cuts.push(best);
    }
    const bounds = [0, ...[...new Set(cuts)].sort((x, y) => x - y), totalFrames];
    const ranges = [];
    for (let i = 0; i < bounds.length - 1; i++) {
        if (bounds[i + 1] > bounds[i]) ranges.push([bounds[i], bounds[i + 1]]);
    }
    return ranges;
}

// JSON with typed-array / non-finite support. Throws on anything that can't
// survive the trip to a worker (functions, Maps, class instances, Buffers),
// which makes the caller fall back to the single-process render.
function snapshotReplacer(key, value) {
    if (typeof value === 'function') throw new Error(`config contains a function at '${key}'`);
    if (typeof value === 'number' && !Number.isFinite(value)) return { __num: String(value) };
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        if (Buffer.isBuffer(value)) throw new Error(`config contains a Buffer at '${key}'`);
        return { __ta: value.constructor.name, d: Array.from(value) };
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) {
            throw new Error(`config contains a ${value.constructor?.name || 'class'} object at '${key}'`);
        }
    }
    return value;
}
function snapshotReviver(key, value) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (value.__ta && Array.isArray(value.d) && globalThis[value.__ta]) return globalThis[value.__ta].from(value.d);
        if (typeof value.__num === 'string' && Object.keys(value).length === 1) return Number(value.__num);
    }
    return value;
}

async function renderParallel(n, R, outFile, audio) {
    const { spawn } = require('child_process');
    const ranges = planChunks(n, R.totalFrames, R.timeline);
    if (ranges.length < 2) return false;

    const segDir = path.join(cfg.workDir, 'segments');
    fse.emptyDirSync(segDir);
    const snapPath = path.join(segDir, 'snapshot.json');
    fs.writeFileSync(snapPath, JSON.stringify({ config, cfg, W, H, FPS, R }, snapshotReplacer));

    console.log(`[Engine] Parallel render: ${ranges.length} workers → ` +
        ranges.map(([a, b]) => `${a}-${b - 1}`).join(', '));
    const t0 = Date.now();

    const segs = await Promise.all(ranges.map(([a, b], i) => new Promise((resolve, reject) => {
        const seg  = path.join(segDir, `seg_${String(i).padStart(3, '0')}.mp4`);
        const proc = spawn(process.execPath, [__filename], {
            stdio: ['ignore', 'inherit', 'inherit'],
            env: { ...process.env,
                   APEX_WORKER_SNAPSHOT: snapPath, APEX_WORKER_RANGE: `${a}:${b}`,
                   APEX_WORKER_OUT: seg, APEX_WORKER_ID: String(i + 1) },
        });
        proc.on('error', reject);
        proc.on('close', code => {
            if (code !== 0) return reject(new Error(`worker ${i + 1} exited ${code}`));
            if (!fs.existsSync(seg) || fs.statSync(seg).size < 1000) return reject(new Error(`worker ${i + 1} wrote no video`));
            resolve(seg);
        });
    })));

    console.log(`[Engine] All workers done in ${((Date.now() - t0) / 1000).toFixed(1)}s — joining + mixing audio...`);

    const listPath = path.join(segDir, 'concat.txt');
    fs.writeFileSync(listPath, segs.map(sp => `file '${path.resolve(sp).replace(/'/g, "'\\''")}'`).join('\n') + '\n');

    console.log('[Engine] ── Phase 3: Encoding (join) ──');
    const encoder = new VideoEncoder({
        outPath: outFile, fps: FPS, width: W, height: H,
        crf: cfg.crf, preset: cfg.preset, format: cfg.format,
        videoDurSecs: R.totalDur, videoConcatList: listPath,
    });
    encoder.start(audio.audioPaths, audio.finalBgMusic, cfg.bgMusicVol, audio.sourceAudioPaths);
    await encoder.finish();

    if (config.output?.cleanup !== false) fse.removeSync(segDir);
    return true;
}

// Worker process entry: render one frame range to a video-only segment.
async function workerMain() {
    const snap = JSON.parse(fs.readFileSync(process.env.APEX_WORKER_SNAPSHOT, 'utf8'), snapshotReviver);
    ({ config, cfg, W, H, FPS } = snap);
    const R = snap.R;
    const [a, b] = process.env.APEX_WORKER_RANGE.split(':').map(Number);
    const id = process.env.APEX_WORKER_ID || '?';

    const encoder = new VideoEncoder({
        outPath: process.env.APEX_WORKER_OUT, fps: FPS, width: W, height: H,
        crf: cfg.crf, preset: cfg.preset, format: cfg.format, videoOnly: true,
    });
    const done = encoder.start();
    done.catch(() => {});

    const canvas = createCanvas(W, H);
    const ctx    = canvas.getContext('2d');
    let lastPct  = -1;
    for (let f = a; f < b; f++) {
        if (encoder._dead) throw new Error('segment encoder closed early');
        await renderFrame(f, ctx, R);
        const ok = encoder.writeFrame(canvas.toBuffer('image/jpeg', { quality: cfg.quality / 100 }));
        if (!ok && !encoder._dead) await new Promise(r => encoder.proc.stdin.once('drain', r));
        const pct = Math.floor((f - a) / (b - a) * 100);
        if (pct !== lastPct && pct % 10 === 0) {
            console.log(`[Worker ${id}] ${pct}%  (frames ${a}-${b - 1})`);
            lastPct = pct;
        }
    }
    await encoder.finish();
    console.log(`[Worker ${id}] ✓ done`);
}

async function renderScene(ctx, scene, sceneIdx, sceneDur, sceneT, ampEnv, fps, globalFrame, captionTrack, beatState) {
    const t       = sceneT;
    const safeDur = (typeof sceneDur === 'number' && sceneDur > 0.001) ? sceneDur : 3;
    const amp     = ampEnv ? (ampEnv[Math.min(Math.floor(t * fps), ampEnv.length - 1)] || 0) : 0;

    const state = {
        W, H, t, sceneT: t, sceneDur: safeDur, amp, fps,
        frameNum: Math.floor(t * fps), ampEnv,
        // Beat-reactive state — available to ALL layer types
        ...(beatState || {}),
    };
    const deps  = { createCanvas, loadImage };

    // FIX: prepareScene modifies layer.y in-place to resolve text overlaps.
    // Calling it every frame caused layers to drift upward by the overlap-shift amount
    // each frame — after 1800 frames text would be completely off-screen.
    // Only run once per scene by caching a prepared flag on the scene object.
    if (!scene.__prepared) {
        prepareScene(scene, W, H);
        scene.__prepared = true;
    }

    // Always clear with known composite mode
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1.0;
    ctx.clearRect(0, 0, W, H);

    const layers    = scene.layers || [];
    const parallaxY = scene.parallax ? Math.sin(t * 0.3) * 20 : 0;

    for (const layer of layers) {
        if (layer.type === 'avatar' || layer.type === 'particles') continue;

        // Wrap each layer draw in try-catch — one bad layer must not freeze the video
        try {
            if (layer.parallax) {
                ctx.save();
                ctx.translate(0, parallaxY * (layer.parallaxFactor || 1));
                await drawLayer(ctx, layer, state, deps);
                ctx.restore();
            } else {
                await drawLayer(ctx, layer, state, deps);
            }
        } catch (err) {
            console.warn(`[Engine] Layer '${layer.type}' failed at scene ${sceneIdx} t=${t.toFixed(2)}: ${err.message}`);
        }

        // Reset state after every layer — belt-and-braces defence
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowBlur = 0;
    }

    // Particles
    for (const pl of layers.filter(l => l.type === 'particles')) {
        try {
            const emitter = new ParticleEmitter(pl);
            const dt = 1 / fps;
            for (let s = 0; s < Math.floor(t * fps); s++) emitter.update(dt, W, H);
            emitter.draw(ctx);
        } catch (err) {
            console.warn(`[Engine] Particle layer failed: ${err.message}`);
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowBlur = 0;
    }

    // Avatar
    const avatarLayer = layers.find(l => l.type === 'avatar');
    if (avatarLayer) {
        try {
            if (t < 1 / fps) resetBlink();
            drawAvatar(ctx, resolveAvatarMotion(avatarLayer, t, safeDur, W, H), amp, t, 1 / fps);
        } catch (err) {
            console.warn(`[Engine] Avatar failed: ${err.message}`);
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowBlur = 0;
    }

    // Post-process
    // ── Captions — drawn after all layers, before post-process ───────────
    if (captionTrack) {
        try { drawCaptions(ctx, captionTrack, t, W, H); } catch(e) {
            console.warn(`[Engine] Caption draw failed: ${e.message}`);
        }
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowBlur = 0;
    }

    if (scene.postProcess)          applyPostProcess(ctx, scene.postProcess,        W, H, t);
    if (config.output?.postProcess) applyPostProcess(ctx, config.output.postProcess, W, H, t);
}

function applyPostProcess(ctx, pp, W, H, t) {
    ctx.save();
    if (pp.grain) {
        ctx.globalAlpha = pp.grainStrength ?? 0.04;
        const sz = 2;
        for (let y = 0; y < H; y += sz * 3)
            for (let x = 0; x < W; x += sz * 3)
                if (((x*7 + y*13 + Math.floor(t*60)*31) % 17) < 5) {
                    ctx.fillStyle = 'rgba(255,255,255,0.7)';
                    ctx.fillRect(x, y, sz, sz);
                }
    }
    ctx.restore();

    if (pp.vignette) {
        const v = ctx.createRadialGradient(W/2, H/2, H*0.25, W/2, H/2, H*0.85);
        v.addColorStop(0, 'rgba(0,0,0,0)');
        v.addColorStop(1, `rgba(0,0,0,${pp.vignetteStrength ?? 0.5})`);
        ctx.fillStyle = v;
        ctx.fillRect(0, 0, W, H);
    }
    if (pp.scanlines) {
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 2);
    }
    if (pp.colorGrade) {
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.globalAlpha = pp.colorGradeStrength ?? 0.15;
        ctx.fillStyle   = pp.colorGrade;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
    }
}

function buildOutputName() {
    const title = (config.output?.title || 'video')
        .toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    return `${title}-${new Date().toISOString().slice(0, 10)}.mp4`;
}

function resolveAvatarMotion(layer, t, dur, W, H) {
    if (!layer.motion && layer.fromX === undefined) return layer;
    const { clamp: cl, ease: ez } = require('./src/easing');
    const p  = cl(t / Math.max(layer.enterDur ?? 0.55, 0.01));
    const ep = ez.easeOut(p);
    let x = layer.x ?? W / 2, y = layer.y ?? H * 0.7;
    if (layer.fromX !== undefined || layer.fromY !== undefined) {
        x = (layer.fromX ?? x) + (x - (layer.fromX ?? x)) * ep;
        y = (layer.fromY ?? y) + (y - (layer.fromY ?? y)) * ep;
        return { ...layer, x, y };
    }
    switch (layer.motion) {
        case 'slide-in-left':   x = (layer.x??W/2) - W*0.85*(1-ep); break;
        case 'slide-in-right':  x = (layer.x??W/2) + W*0.85*(1-ep); break;
        case 'slide-in-bottom': y = (layer.y??H*.7) + H*0.35*(1-ep); break;
        case 'enter-center':    y = (layer.y??H*.7) + H*0.2*(1-ep); break;
        case 'bounce':          y = (layer.y??H*.7) - H*0.4*(1-ez.bounce(p)); break;
        case 'float':           x = (layer.x??W/2) + Math.sin(t*Math.PI*0.6)*(layer.floatRange??40); break;
        case 'walk-across': {
            const wp = ez.easeInOut(cl(t / dur));
            x = (layer.startX ?? -W*.05) + ((layer.endX ?? W*1.05) - (layer.startX ?? -W*.05)) * wp;
            break;
        }
        case 'shake':
            if (t > 0.1) x = (layer.x??W/2) + Math.sin(t*Math.PI*18)*(layer.shakeAmount??14)*cl(p);
            break;
        case 'exit-left':  { const e2 = cl((t-dur*.6)/(dur*.4)); x = (layer.x??W/2) - W*.9*ez.easeIn(e2); break; }
        case 'exit-right': { const e3 = cl((t-dur*.6)/(dur*.4)); x = (layer.x??W/2) + W*.9*ez.easeIn(e3); break; }
    }
    return { ...layer, x, y };
}

// Kaggle must never be left running: stop it on any exit path of the main
// process (success, error, Ctrl-C / runner cancel). Workers never touch it.
if (!process.env.APEX_WORKER_SNAPSHOT) {
    const gpuStop = require('./src/gpu-remote').shutdown;
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.once(sig, () => { gpuStop(`signal ${sig}`).finally(() => process.exit(130)); });
    }
    process.once('uncaughtException', (e) => {
        console.error('[Engine] Uncaught:', e);
        gpuStop('crash').finally(() => process.exit(1));
    });
}

(process.env.APEX_WORKER_SNAPSHOT ? workerMain() : main())
    .then(async () => {
        if (!process.env.APEX_WORKER_SNAPSHOT) await require('./src/gpu-remote').shutdown('engine finished');
        // Force exit — FFmpeg pipe handles can keep Node alive indefinitely.
        // Without this the process hangs until job timeout, blocking upload.
        console.log('[Engine] Process exiting cleanly.');
        process.exit(0);
    })
    .catch(async e => {
        console.error('[Engine] FATAL:', e);
        if (!process.env.APEX_WORKER_SNAPSHOT) await require('./src/gpu-remote').shutdown('engine failed');
        process.exit(1);
    });
