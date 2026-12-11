'use strict';
/**
 * asmr-gen.js — APEX Engine ASMR Audio Generator v1.0
 * ══════════════════════════════════════════════════════════════════════════
 * Config-driven, zero-API ASMR audio synthesis (same philosophy as
 * audio-fetch.js's SFX_SYNTH: everything is generated with FFmpeg lavfi,
 * no downloads, fully deterministic when a seed is given).
 *
 * Mirrors beat-gen.js's contract exactly, so it plugs into engine-ci.js
 * the same way:
 *   1. Called from Phase 0.4b (right after beat generation, before bg
 *      music) with config.output.asmr.
 *   2. Produces asmr.wav + asmr-timeline.json.
 *   3. Returned { wavPath, timeline } gets used two ways downstream:
 *        - wavPath is usable anywhere a wav is usable today: as
 *          output.bgMusic, or as a specific scene's own audio track —
 *          the existing extractAmplitudeEnvelope() pipeline in
 *          engine-ci.js already turns ANY wav into a per-frame amplitude
 *          array for window.__APEX_AUDIO__.amplitudes with no changes.
 *        - timeline.events is the thing that's actually new: exact
 *          {t, type, intensity} moments (a tap, a crinkle-pop, a
 *          squelch) that pure amplitude can't disambiguate. engine-ci.js
 *          slices this per-scene the same way it already slices
 *          beatResult.timeline.events, and html-record.js injects it as
 *          window.__APEX_AUDIO__.asmrEvents. ApexCasing templates read
 *          that array and drive visuals off it directly (see
 *          ApexCasing/asmr-visualizer.html for the reference template).
 *
 * Config shape (output.asmr or a per-scene scene.asmr):
 *   asmr: {
 *     type:      'tapping',   // tapping|crinkle|scratching|brushing|
 *                              // rain|water|ice|slime|combo
 *     duration:  30,           // seconds of audio to generate
 *     intensity: 0.6,          // 0-1, overall loudness/density
 *     density:   1.0,          // 0-1, event rate multiplier (discrete types)
 *     seed:      42,           // deterministic PRNG seed (omit → random)
 *     vol:       0.7,          // 0-1 mix volume (this layer, before bgVolume)
 *     loop:      true,         // loop to fill video duration (like bgMusic)
 *     bgVolume:  0.35,         // 0-2 — final level when used as the video's
 *                              // background audio (engine-ci.js gives this
 *                              // priority over the generic bgMusicVol
 *                              // default, since that name doesn't obviously
 *                              // apply to ASMR content otherwise)
 *     triggers: [              // OPTIONAL — exact event timing straight from
 *       { t: 2.4, intensity: 0.9 },              // config, instead of only
 *       { t: 6.1, intensity: 0.5, type: 'tap' },  // algorithmic scheduling.
 *     ],                       // Any field a trigger skips (pitch, len...)
 *                              // still gets a sensible randomized default.
 *                              // Discrete textures only (tapping, crinkle,
 *                              // ice, slime, or a custom discrete texture).
 *   }
 *
 *   // Layer multiple textures under one bed (e.g. rain + occasional taps):
 *   // each layer can carry its own `triggers` independently.
 *   asmr: { type: 'combo', duration: 30, bgVolume: 0.4, layers: [
 *     { type: 'rain',    vol: 0.5 },
 *     { type: 'tapping', vol: 0.4, triggers: [{ t: 3 }, { t: 9.5 }, { t: 14 }] },
 *   ] }
 *
 * DISCRETE vs CONTINUOUS textures:
 *   Discrete (tapping, crinkle, ice, slime) place individually-timed
 *   one-shot bursts and emit one timeline event per burst.
 *   Continuous (rain, water, brushing, scratching) are a filtered-noise
 *   bed with a slow amplitude LFO; timeline events mark each LFO swell
 *   peak, so visuals still have something rhythmic to key off even
 *   though the underlying texture never fully stops.
 *
 * EXTENSIBILITY — defining brand-new textures from the config file:
 *   config.js is a real executable module, not JSON, so a config can
 *   define its own texture generator inline — no engine changes needed.
 *   Two ways in, both merge into the same TEXTURES table this file's
 *   built-ins live in:
 *
 *   1. Inline via `customTextures` on the asmr config (defined right next
 *      to the video that uses it — the common case):
 *        asmr: {
 *          type: 'combo', duration: 20,
 *          customTextures: {
 *            'keyboard': {
 *              kind: 'discrete',
 *              scheduleEvents(dur, cfg, rng) {              // where + how many
 *                const events = [];
 *                let t = 0.05;
 *                while (t < dur) {
 *                  events.push({ t, gain: 0.5 + rng() * 0.5, pitch: 900 + rng()*1400 });
 *                  t += 0.08 + rng() * 0.18;                // typing cadence
 *                }
 *                return events;
 *              },
 *              burstSource(ev) {                             // one ffmpeg lavfi source per event
 *                return `anoisesrc=d=0.03:color=white:r=44100,` +
 *                       `bandpass=f=${ev.pitch}:width_type=h:width=1200,` +
 *                       `afade=t=out:st=0.006:d=0.024,volume=${(0.7*ev.gain).toFixed(3)}`;
 *              },
 *              eventType: 'key',                             // shows up as timeline event .type
 *            },
 *          },
 *          layers: [{ type: 'keyboard', vol: 0.6 }],
 *        }
 *      A continuous custom texture needs `bedFilter(dur, cfg) → lavfi filter
 *      string` + `lfoFreq` instead of scheduleEvents/burstSource — see
 *      the built-in `rain`/`water`/`brushing` definitions below for the shape.
 *
 *   2. Programmatically via `registerTexture(name, def)`, exported from
 *      this module, if a texture is shared across several config files
 *      (put it in a small shared .js the configs both require):
 *        const { registerTexture } = require('./src/asmr-gen');
 *        registerTexture('keyboard', { kind: 'discrete', ... });
 *      Both routes register into the same shared texture table — inline
 *      `customTextures` is just the convenient shorthand for "register
 *      this, then use it," written at the point it's used.
 *
 *   Every ffmpeg lavfi source (`bedFilter`/`burstSource`) is just a
 *   string — anything ffmpeg's lavfi input format understands is fair
 *   game (anoisesrc, sine, aecho, chorus, tremolo, bandpass/lowpass/
 *   highpass, aphaser, flanger, etc.), so this covers most "new ASMR
 *   sound" ideas without touching engine code at all.
 */

const path   = require('path');
const fs     = require('fs');
const fse    = require('fs-extra');
const { execSync } = require('child_process');

const SR = 44100;
const ASMR_GEN_VERSION = 1;

// ── Deterministic PRNG (mulberry32) — same seed → same event layout ────────
function makeRng(seed) {
    let a = (seed >>> 0) || Math.floor(Math.random() * 0xffffffff);
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const clamp01 = v => Math.max(0, Math.min(1, v));

// ══════════════════════════════════════════════════════════════════════════
// TEXTURE DEFINITIONS
// Each texture is either:
//   kind: 'discrete'   → scheduleEvents(dur, cfg, rng) => [{t, dur, gain, ...}]
//                          + burstFilter(ev, idx) => ffmpeg lavfi source args
//   kind: 'continuous' → bedFilter(dur, cfg) => ffmpeg lavfi filter string
//                          + lfoEvents(dur, cfg) => [{t, intensity}]
// ══════════════════════════════════════════════════════════════════════════

const TEXTURES = {
    // ── Discrete: finger taps on a surface ─────────────────────────────
    tapping: {
        kind: 'discrete',
        scheduleEvents(dur, cfg, rng) {
            const density = cfg.density ?? 1.0;
            const avgGap  = 0.55 / Math.max(0.05, density); // seconds between taps
            const events = [];
            let t = avgGap * (0.3 + rng() * 0.7);
            while (t < dur) {
                events.push({ t, gain: 0.55 + rng() * 0.45, pitch: 180 + rng() * 260 });
                t += avgGap * (0.5 + rng() * 1.0);
            }
            return events;
        },
        burstSource(ev) {
            // Short noise click, bandpassed around a per-tap "pitch" to
            // vary which surface it sounds like (wood/plastic/glass-ish).
            const f = ev.pitch;
            return `anoisesrc=d=0.09:color=white:r=${SR},bandpass=f=${f.toFixed(0)}:width_type=h:width=${(f * 1.4).toFixed(0)},` +
                   `afade=t=out:st=0.015:d=0.075,volume=${(0.8 * ev.gain).toFixed(3)}`;
        },
        eventType: 'tap',
        defaultEventFields(rng) { return { pitch: 180 + rng() * 260 }; },
    },

    // ── Discrete: paper / plastic crinkle ──────────────────────────────
    crinkle: {
        kind: 'discrete',
        scheduleEvents(dur, cfg, rng) {
            const density = cfg.density ?? 1.0;
            const events = [];
            let t = 0.05;
            while (t < dur) {
                // Crinkles cluster in little irregular bursts, not evenly spaced.
                const clusterLen = 1 + Math.floor(rng() * 4);
                for (let i = 0; i < clusterLen && t < dur; i++) {
                    events.push({ t, gain: 0.4 + rng() * 0.6 });
                    t += 0.03 + rng() * 0.09;
                }
                t += (0.25 + rng() * 0.9) / Math.max(0.05, density);
            }
            return events;
        },
        burstSource(ev) {
            return `anoisesrc=d=0.045:color=white:r=${SR},highpass=f=2500,` +
                   `afade=t=out:st=0.008:d=0.035,volume=${(0.6 * ev.gain).toFixed(3)}`;
        },
        eventType: 'crinkle',
    },

    // ── Discrete: ice cubes / glass clinks ──────────────────────────────
    ice: {
        kind: 'discrete',
        scheduleEvents(dur, cfg, rng) {
            const density = cfg.density ?? 1.0;
            const avgGap  = 0.9 / Math.max(0.05, density);
            const events = [];
            let t = avgGap * rng();
            while (t < dur) {
                events.push({ t, gain: 0.5 + rng() * 0.5, pitch: 1800 + rng() * 2200 });
                t += avgGap * (0.4 + rng() * 1.2);
            }
            return events;
        },
        burstSource(ev) {
            const f = ev.pitch;
            return `sine=f=${f.toFixed(0)}:d=0.35:r=${SR},` +
                   `aecho=0.6:0.5:60:0.3,afade=t=out:st=0.05:d=0.3,volume=${(0.35 * ev.gain).toFixed(3)}`;
        },
        eventType: 'clink',
        defaultEventFields(rng) { return { pitch: 1800 + rng() * 2200 }; },
    },

    // ── Discrete: slime / squelch ────────────────────────────────────────
    slime: {
        kind: 'discrete',
        scheduleEvents(dur, cfg, rng) {
            const density = cfg.density ?? 1.0;
            const avgGap  = 0.7 / Math.max(0.05, density);
            const events = [];
            let t = avgGap * rng();
            while (t < dur) {
                events.push({ t, gain: 0.5 + rng() * 0.5, len: 0.15 + rng() * 0.3 });
                t += avgGap * (0.6 + rng() * 1.0);
            }
            return events;
        },
        burstSource(ev) {
            return `anoisesrc=d=${ev.len.toFixed(3)}:color=brown:r=${SR},lowpass=f=500,` +
                   `afade=t=in:st=0:d=0.02,afade=t=out:st=${(ev.len * 0.5).toFixed(3)}:d=${(ev.len * 0.5).toFixed(3)},` +
                   `volume=${(0.7 * ev.gain).toFixed(3)}`;
        },
        eventType: 'squelch',
        defaultEventFields(rng) { return { len: 0.15 + rng() * 0.3 }; },
    },

    // ── Continuous: steady rainfall ───────────────────────────────────────
    rain: {
        kind: 'continuous',
        bedFilter(dur, cfg) {
            return `anoisesrc=d=${dur}:color=pink:r=${SR},highpass=f=500,lowpass=f=7000,` +
                   `tremolo=f=0.18:d=0.25,volume=${(cfg.vol ?? 0.5).toFixed(3)}`;
        },
        lfoFreq: 0.18,
        eventType: 'swell',
    },

    // ── Continuous: pouring / running water ────────────────────────────
    water: {
        kind: 'continuous',
        bedFilter(dur, cfg) {
            return `anoisesrc=d=${dur}:color=blue:r=${SR},highpass=f=700,lowpass=f=5500,` +
                   `chorus=0.5:0.8:45:0.35:0.3:2,tremolo=f=0.4:d=0.2,volume=${(cfg.vol ?? 0.45).toFixed(3)}`;
        },
        lfoFreq: 0.4,
        eventType: 'swell',
    },

    // ── Continuous: soft brush strokes ───────────────────────────────────
    brushing: {
        kind: 'continuous',
        bedFilter(dur, cfg) {
            return `anoisesrc=d=${dur}:color=pink:r=${SR},bandpass=f=3500:width_type=h:width=5000,` +
                   `tremolo=f=0.6:d=0.55,volume=${(cfg.vol ?? 0.4).toFixed(3)}`;
        },
        lfoFreq: 0.6,
        eventType: 'stroke',
    },

    // ── Continuous: fingernail scratching ────────────────────────────────
    scratching: {
        kind: 'continuous',
        bedFilter(dur, cfg) {
            return `anoisesrc=d=${dur}:color=white:r=${SR},bandpass=f=4500:width_type=h:width=6000,` +
                   `tremolo=f=2.2:d=0.6,volume=${(cfg.vol ?? 0.35).toFixed(3)}`;
        },
        lfoFreq: 2.2,
        eventType: 'stroke',
    },
};

TEXTURES.tap = TEXTURES.tapping; // alias

// ══════════════════════════════════════════════════════════════════════════
// EXTENSIBILITY — register a custom texture from config.js
// ══════════════════════════════════════════════════════════════════════════

/**
 * Add a new texture to the shared TEXTURES table so config files can
 * define genuinely new ASMR sounds without touching this file. See the
 * "EXTENSIBILITY" doc block at the top for the def shape.
 *
 * Discrete def needs: { kind: 'discrete', scheduleEvents(dur, cfg, rng),
 *                        burstSource(ev), eventType }
 * Continuous def needs: { kind: 'continuous', bedFilter(dur, cfg), lfoFreq, eventType }
 *
 * Process-wide and permanent (not scoped to one generateASMR() call) —
 * for a one-off texture used in a single config, pass `customTextures`
 * on the asmr config object instead; generateASMR merges those in
 * per-call without touching the shared table.
 */
function registerTexture(name, def) {
    if (!name || typeof name !== 'string') {
        throw new Error('[ASMRGen] registerTexture: name must be a non-empty string');
    }
    if (!def || (def.kind !== 'discrete' && def.kind !== 'continuous')) {
        throw new Error(`[ASMRGen] registerTexture('${name}'): def.kind must be 'discrete' or 'continuous'`);
    }
    if (def.kind === 'discrete' && (typeof def.scheduleEvents !== 'function' || typeof def.burstSource !== 'function')) {
        throw new Error(`[ASMRGen] registerTexture('${name}'): discrete textures need scheduleEvents() and burstSource()`);
    }
    if (def.kind === 'continuous' && (typeof def.bedFilter !== 'function' || typeof def.lfoFreq !== 'number')) {
        throw new Error(`[ASMRGen] registerTexture('${name}'): continuous textures need bedFilter() and a numeric lfoFreq`);
    }
    TEXTURES[name] = { eventType: name, ...def };
    console.log(`[ASMRGen] Registered custom texture '${name}' (${def.kind}).`);
}

// ══════════════════════════════════════════════════════════════════════════
// EVENT SCHEDULING helpers shared by continuous textures
// ══════════════════════════════════════════════════════════════════════════
function lfoEvents(dur, freq) {
    const period = 1 / freq;
    const events = [];
    for (let t = period * 0.5; t < dur; t += period) {
        events.push({ t, intensity: 1 });
    }
    return events;
}

// ══════════════════════════════════════════════════════════════════════════
// SINGLE-TEXTURE RENDER: builds one texture's audio + events into a WAV
// of length `dur`, mixed at its own volume. Returns { wavPath, events }.
// ══════════════════════════════════════════════════════════════════════════
function renderTexture(textureName, dur, cfg, rng, outPath) {
    const tex = TEXTURES[textureName];
    if (!tex) throw new Error(`[ASMRGen] Unknown texture type '${textureName}'. Available: ${Object.keys(TEXTURES).join(', ')}`);

    if (tex.kind === 'continuous') {
        const filter = tex.bedFilter(dur, cfg);
        execSync(`ffmpeg -y -f lavfi -i "${filter}" -ar ${SR} -ac 1 "${outPath}"`, { stdio: 'pipe' });
        const events = lfoEvents(dur, tex.lfoFreq).map(e => ({ ...e, type: tex.eventType }));
        return { wavPath: outPath, events };
    }

    // Discrete: schedule events, synth each as its own tiny source, mix
    // them onto a silent base of length `dur` via adelay+amix.
    //
    // If the layer config gives explicit `triggers`, those are used
    // verbatim instead of the algorithmic scheduleEvents() — this is the
    // "nicer/better triggers direct from config" path: exact timing under
    // your control instead of only density/seed knobs. Any field a trigger
    // doesn't specify (pitch, len, ...) still gets a sensible randomized
    // default from the texture's own range, via defaultEventFields().
    let events;
    if (Array.isArray(cfg.triggers) && cfg.triggers.length) {
        events = cfg.triggers
            .map(tr => {
                const fallback = tex.defaultEventFields ? tex.defaultEventFields(rng) : {};
                return {
                    ...fallback,
                    gain: clamp01(tr.intensity ?? tr.gain ?? 0.75),
                    ...tr, // tr.t is required; any tr.pitch/len/etc. wins over the fallback
                };
            })
            .filter(e => typeof e.t === 'number' && e.t >= 0 && e.t < dur)
            .sort((a, b) => a.t - b.t)
            .slice(0, 400);
    } else {
        events = tex.scheduleEvents(dur, cfg, rng).slice(0, 400); // sanity cap
    }

    if (events.length === 0) {
        execSync(`ffmpeg -y -f lavfi -i "anullsrc=r=${SR}:cl=mono:d=${dur}" -ar ${SR} -ac 1 "${outPath}"`, { stdio: 'pipe' });
        return { wavPath: outPath, events: [] };
    }

    const inputs = [`-f lavfi -i "anullsrc=r=${SR}:cl=mono:d=${dur}"`];
    const mixLabels = ['[0:a]'];
    const filterParts = [];
    events.forEach((ev, i) => {
        const src = tex.burstSource(ev);
        inputs.push(`-f lavfi -i "${src}"`);
        const idx = i + 1;
        const delayMs = Math.round(ev.t * 1000);
        filterParts.push(`[${idx}:a]adelay=${delayMs}|${delayMs}[d${idx}]`);
        mixLabels.push(`[d${idx}]`);
    });
    filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0[out]`);

    const cmd = `ffmpeg -y ${inputs.join(' ')} -filter_complex "${filterParts.join(';')}" -map "[out]" -ar ${SR} -ac 1 "${outPath}"`;
    execSync(cmd, { stdio: 'pipe' });

    return { wavPath: outPath, events: events.map(e => ({ t: e.t, intensity: clamp01(e.gain ?? 0.7), type: e.type || tex.eventType })) };
}

// ══════════════════════════════════════════════════════════════════════════
// 8D SPATIALIZATION (optional post-process on the final mixed track)
// "8D audio" = the sound appears to slowly orbit around the listener's
// head. Recreated the standard FFmpeg way: mono→stereo, then an LFO-driven
// per-channel pulsator does the rotation, plus a touch of echo for the
// sense of room/distance as it swings past. Runs once, on the finished
// mix — every texture/layer above stays mono and untouched.
//
// Config (asmrConfig.spatial8D):
//   true                          → defaults (rate 0.12 Hz ≈ 8s per orbit)
//   { rate: 0.12, depth: 0.9,     // rate: Hz, full left-right-left cycles/sec
//     echo: true }                // echo: adds the subtle spatial tail
// ══════════════════════════════════════════════════════════════════════════
function applySpatial8D(inputWav, opts) {
    const rate  = opts?.rate  ?? 0.12;
    const depth = clamp01(opts?.depth ?? 0.9);
    const echo  = opts?.echo !== false;

    const tmpOut = inputWav.replace(/\.wav$/, '.8d.wav');
    const chain = [
        'pan=stereo|c0=c0|c1=c0',                              // mono → stereo (duplicate)
        `apulsator=hz=${rate}:mode=sine:width=${depth.toFixed(2)}`, // the orbit itself
    ];
    if (echo) chain.push('aecho=0.75:0.88:55:0.35');           // subtle spatial tail
    chain.push('alimiter=limit=0.95');                          // keep the pulsation from clipping

    const cmd = `ffmpeg -y -i "${inputWav}" -af "${chain.join(',')}" -ar ${SR} -ac 2 "${tmpOut}"`;
    execSync(cmd, { stdio: 'pipe' });
    fs.renameSync(tmpOut, inputWav);
}

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC: generateASMR
// ══════════════════════════════════════════════════════════════════════════

/**
 * Generate ASMR audio + a visual-sync event timeline from config.output.asmr
 * (or a per-scene scene.asmr, called the same way with its own workDir sub-path).
 * Returns { wavPath, timeline } or null if not configured.
 */
async function generateASMR(asmrConfig, workDir) {
    if (!asmrConfig) return null;

    // Custom textures from config.js register into the same TEXTURES table
    // the built-ins live in, before anything below looks a type up.
    if (asmrConfig.customTextures) {
        for (const [name, def] of Object.entries(asmrConfig.customTextures)) {
            registerTexture(name, def);
        }
    }

    const asmrDir = path.join(workDir, 'asmr');
    fse.ensureDirSync(asmrDir);

    const outWav  = path.join(asmrDir, 'asmr.wav');
    const outJson = path.join(asmrDir, 'asmr-timeline.json');

    // JSON.stringify silently drops function values, so a custom texture's
    // actual generator code (the part most likely to change during
    // iteration) wouldn't otherwise affect the cache key — fold each
    // function's source text in separately so edits invalidate the cache.
    const customTextureSrc = asmrConfig.customTextures
        ? Object.entries(asmrConfig.customTextures)
            .map(([name, def]) => `${name}::${def.kind}::${(def.scheduleEvents || def.bedFilter || '').toString()}::${(def.burstSource || '').toString()}`)
            .join('||')
        : '';
    const configHash = JSON.stringify({ v: ASMR_GEN_VERSION, ...asmrConfig }) + '::' + customTextureSrc;
    const hashFile    = path.join(asmrDir, 'config.hash');
    const cacheValid  = fs.existsSync(outWav) && fs.existsSync(outJson) &&
                        fs.existsSync(hashFile) &&
                        fs.readFileSync(hashFile, 'utf8') === configHash &&
                        fs.statSync(outWav).size > 1000;

    if (cacheValid) {
        console.log('[ASMRGen] Using cached ASMR audio.');
        const timeline = JSON.parse(fs.readFileSync(outJson, 'utf8'));
        return { wavPath: outWav, timeline };
    }

    const dur    = asmrConfig.duration ?? 30;
    const seed   = asmrConfig.seed ?? Math.floor(Math.random() * 1e9);
    const rng    = makeRng(seed);
    const layers = asmrConfig.type === 'combo'
        ? (asmrConfig.layers || [])
        : [{
            type: asmrConfig.type ?? 'tapping', vol: asmrConfig.vol ?? 1,
            density: asmrConfig.density, intensity: asmrConfig.intensity,
            triggers: asmrConfig.triggers,
          }];

    console.log(`[ASMRGen] Generating ASMR audio — layers=[${layers.map(l => l.type).join(', ')}] dur=${dur}s seed=${seed}`);

    // Render each layer to its own temp wav, then mix them together.
    const layerPaths = [];
    let allEvents = [];
    layers.forEach((layerCfg, i) => {
        const layerOut = path.join(asmrDir, `layer-${i}.wav`);
        const { wavPath, events } = renderTexture(layerCfg.type, dur, layerCfg, rng, layerOut);
        layerPaths.push(wavPath);
        allEvents = allEvents.concat(events.map(e => ({ ...e, layer: layerCfg.type })));
    });

    if (layerPaths.length === 1) {
        fse.copySync(layerPaths[0], outWav);
    } else {
        const inputs = layerPaths.map(p => `-i "${p}"`).join(' ');
        const mixIn  = layerPaths.map((_, i) => `[${i}:a]`).join('');
        const cmd = `ffmpeg -y ${inputs} -filter_complex "${mixIn}amix=inputs=${layerPaths.length}:duration=longest:normalize=0[out]" -map "[out]" -ar ${SR} -ac 1 "${outWav}"`;
        execSync(cmd, { stdio: 'pipe' });
    }

    if (asmrConfig.spatial8D) {
        const opts = asmrConfig.spatial8D === true ? {} : asmrConfig.spatial8D;
        console.log(`[ASMRGen] Applying 8D spatialization (rate=${opts.rate ?? 0.12}Hz)...`);
        applySpatial8D(outWav, opts);
    }

    allEvents.sort((a, b) => a.t - b.t);
    const timeline = {
        events: allEvents, duration: dur, type: asmrConfig.type ?? 'tapping', seed,
        spatial8D: !!asmrConfig.spatial8D,
    };

    fs.writeFileSync(outJson, JSON.stringify(timeline, null, 2));
    fs.writeFileSync(hashFile, configHash);

    console.log(`[ASMRGen] Done — ${allEvents.length} events across ${layers.length} layer(s)${asmrConfig.spatial8D ? ', 8D' : ''}.`);
    return { wavPath: outWav, timeline };
}

module.exports = { generateASMR, registerTexture, TEXTURES };
