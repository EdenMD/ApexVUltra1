'use strict';
/**
 * beat-gen.js — APEX Engine Beat Generator v1.0
 * ══════════════════════════════════════════════════════════════════════════
 *
 * JS wrapper around beat-gen.py.
 * Called by engine-ci.js during Phase 0.4 (before TTS).
 *
 * What it does:
 *   1. Calls beat-gen.py with the beat config from output.beat
 *   2. Gets back: beat.wav  +  beat-timeline.json
 *   3. Injects the beat WAV as bgMusic replacement
 *   4. Injects the beat timeline into every scene's layer state
 *      so beat-sync layers (audio-reactive-border, countdown-reveal,
 *      html-record animations) all pulse on exact beat events
 *
 * Config shape (in output block):
 *   beat: {
 *     bpm:    140,
 *     bars:   8,
 *     genre:  'hiphop',     // hiphop|trap|lofi|cinematic|edm|afrobeats|drill|military
 *     key:    'Cmin',       // Cmaj|Dmin|Amin|Fmaj|Gmaj etc
 *     layers: ['kick','snare','hihat','bass','melody'],
 *     swing:  0.12,         // 0=straight, 0.3=heavy swing (overrides genre default)
 *     reverb: 0.2,          // 0-1 reverb room size
 *     loop:   true,         // loop beat to fill video duration
 *     vol:    0.18,         // mix volume (0-1, default 0.18)
 *     instruments: {        // OPTIONAL — override any of the 128 GM instruments
 *       bass:   'violin',   // by name (case-insensitive) or raw GM program number 0-127
 *       melody: 'trumpet',  // unset slots keep the genre's normal default
 *       pad:    'string_ensemble_1',
 *       fx:     'fx_2_soundtrack',
 *     },
 *   }
 *
 * Full instrument name list: see GM_INSTRUMENTS in beat-gen.py — all 128
 * General MIDI instruments are available (the soundfont already contains
 * every one of them; this just exposes picking one instead of the fixed
 * bass/melody defaults).
 *
 * Beat-sync in layers:
 *   Any layer can access the beat timeline via state.beatTimeline.
 *   Beat-reactive layers use state.beatTimeline.events to find
 *   the nearest kick/snare and drive visual intensity.
 *
 *   Convenience: state.onKick(t)  → 0-1 pulse value (1=just hit, 0=stale)
 *                state.onSnare(t) → 0-1 pulse value
 *                state.onBeat(t)  → 0-1 pulse on any beat
 */

const path    = require('path');
const fs      = require('fs');
const fse     = require('fs-extra');
const { spawn } = require('child_process');

const BEAT_GEN_PY = path.join(__dirname, 'beat-gen.py');

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC: generateBeat
// ══════════════════════════════════════════════════════════════════════════

/**
 * Generate a beat from config.output.beat.
 * Returns { wavPath, timeline } or null if beat not configured.
 */
async function generateBeat(beatConfig, workDir) {
    if (!beatConfig) return null;

    const beatDir  = path.join(workDir, 'beat');
    fse.ensureDirSync(beatDir);

    const outWav   = path.join(beatDir, 'beat.wav');
    const outJson  = path.join(beatDir, 'beat-timeline.json');

    // Cache: if same config hash → reuse
    const configHash = JSON.stringify(beatConfig);
    const hashFile   = path.join(beatDir, 'config.hash');
    const cacheValid = fs.existsSync(outWav) && fs.existsSync(outJson) &&
                       fs.existsSync(hashFile) &&
                       fs.readFileSync(hashFile, 'utf8') === configHash &&
                       fs.statSync(outWav).size > 10000;

    if (cacheValid) {
        console.log('[BeatGen] Using cached beat.');
        const timeline = JSON.parse(fs.readFileSync(outJson, 'utf8'));
        return { wavPath: outWav, timeline };
    }

    console.log(`[BeatGen] Generating beat — genre=${beatConfig.genre ?? 'hiphop'} bpm=${beatConfig.bpm ?? 140} key=${beatConfig.key ?? 'Cmin'} bars=${beatConfig.bars ?? 8}`);

    const params = {
        outWav,
        outJson,
        bpm:    beatConfig.bpm    ?? 140,
        bars:   beatConfig.bars   ?? 8,
        genre:  beatConfig.genre  ?? 'hiphop',
        key:    beatConfig.key    ?? 'Cmin',
        layers: beatConfig.layers ?? ['kick','snare','hihat','bass','melody'],
        swing:  beatConfig.swing  ?? null,
        reverb: beatConfig.reverb ?? 0.2,
        instruments: beatConfig.instruments ?? null,
    };

    const ok = await runPython(params);
    if (!ok || !fs.existsSync(outWav) || fs.statSync(outWav).size < 1000) {
        console.warn('[BeatGen] Beat generation failed — no beat audio.');
        return null;
    }

    // Save config hash for caching
    fs.writeFileSync(hashFile, configHash);

    const timeline = fs.existsSync(outJson)
        ? JSON.parse(fs.readFileSync(outJson, 'utf8'))
        : { bpm: params.bpm, bars: params.bars, events: [], beatDur: 60/params.bpm, totalDur: 0 };

    const kb = Math.round(fs.statSync(outWav).size / 1024);
    console.log(`[BeatGen] ✓ Beat ready — ${kb}KB WAV, ${timeline.events?.length ?? 0} events, ${timeline.totalDur?.toFixed(2)}s`);

    return { wavPath: outWav, timeline };
}

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC: buildBeatState
// Extends the render state object with beat-reactive helpers
// Called once per frame by engine-ci, injected into state{}
// ══════════════════════════════════════════════════════════════════════════

/**
 * Build beat-reactive helpers for the current frame time t.
 * Returns an object merged into state{} before layer rendering.
 *
 * @param {object} timeline   - beat-timeline.json parsed object
 * @param {number} t          - current scene time in seconds
 * @param {number} globalT    - global video time (for looping)
 * @param {number} videoDur   - total video duration (for beat looping)
 */
function buildBeatState(timeline, t, globalT, videoDur) {
    if (!timeline) return { beatTimeline: null, onKick: () => 0, onSnare: () => 0, onBeat: () => 0 };

    const beatDur = timeline.beatDur ?? (60 / (timeline.bpm ?? 140));
    const tDur    = timeline.totalDur ?? 0;
    const events  = timeline.events ?? [];

    // Loop beat time
    const loopedT = tDur > 0 ? (globalT % tDur) : globalT;

    // Find most recent event of each type
    const decayTime = beatDur * 0.55;  // how long the pulse lasts

    function pulseFor(type) {
        let best = null;
        for (const ev of events) {
            if (ev.type !== type) continue;
            const evT = ev.t;
            const delta = loopedT - evT;
            if (delta >= 0 && delta < decayTime) {
                if (!best || delta < (loopedT - best.t)) best = ev;
            }
        }
        if (!best) return 0;
        const delta = loopedT - best.t;
        return Math.max(0, 1 - delta / decayTime);
    }

    function pulseAny() {
        let best = 0;
        for (const ev of events) {
            const delta = loopedT - ev.t;
            if (delta >= 0 && delta < decayTime) {
                const p = Math.max(0, 1 - delta / decayTime);
                if (p > best) best = p;
            }
        }
        return best;
    }

    return {
        beatTimeline: timeline,
        beatT:        loopedT,
        onKick:  () => pulseFor('kick'),
        onSnare: () => pulseFor('snare'),
        onBeat:  () => pulseAny(),
        // Convenience: current beat position within bar (0 to beats_per_bar)
        beatPos: tDur > 0
            ? ((globalT % tDur) / beatDur) % (timeline.bars > 0 ? 4 : 4)
            : 0,
    };
}

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC: loopBeatToVideoDur
// Loops beat.wav to fill the entire video duration
// ══════════════════════════════════════════════════════════════════════════

async function loopBeatToVideoDur(beatWav, totalDur, workDir) {
    if (!beatWav || !fs.existsSync(beatWav)) return beatWav;
    const loopedPath = path.join(workDir, 'beat', 'beat-looped.wav');
    const cmd = `ffmpeg -y -stream_loop -1 -i "${beatWav}" -t ${totalDur.toFixed(3)} ` +
        `-af "afade=t=out:st=${(totalDur - 2).toFixed(3)}:d=2" "${loopedPath}"`;
    const { execSync } = require('child_process');
    try {
        execSync(cmd, { stdio: 'pipe', timeout: 30000 });
        if (fs.existsSync(loopedPath) && fs.statSync(loopedPath).size > 1000) return loopedPath;
    } catch (e) {
        console.warn('[BeatGen] Loop failed:', e.message?.slice(0, 60));
    }
    return beatWav;
}

// ══════════════════════════════════════════════════════════════════════════
// INTERNAL
// ══════════════════════════════════════════════════════════════════════════

function runPython(params) {
    return new Promise((resolve) => {
        const proc = spawn('python3', [BEAT_GEN_PY], {
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        let stdout = '', stderr = '';
        proc.stdout.on('data', d => { stdout += d; process.stdout.write(d); });
        proc.stderr.on('data', d => { stderr += d; });

        proc.on('close', code => {
            if (code !== 0) {
                console.warn('[BeatGen] Python exited', code);
                if (stderr) console.warn('[BeatGen]', stderr.slice(0, 400));
                resolve(false);
            } else {
                resolve(true);
            }
        });

        proc.on('error', err => {
            console.warn('[BeatGen] Spawn error:', err.message);
            resolve(false);
        });

        proc.stdin.write(JSON.stringify(params), 'utf8', () => proc.stdin.end());
    });
}

module.exports = { generateBeat, buildBeatState, loopBeatToVideoDur };