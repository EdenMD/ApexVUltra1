'use strict';
/**
 * tts-kokoro.js  —  APEX Engine v2.0
 *
 * Primary:  Kokoro-82M via kokoro Python package (neural, emotional)
 * Fallback: espeak-ng (robotic but always works)
 *
 * Kokoro voice naming:
 *   a = American English,  b = British English
 *   f = female,  m = male
 *   e.g. af_heart = American Female "Heart"
 */

const { spawn, execSync } = require('child_process');
const fs   = require('fs');
const path = require('path');
const gpuRemote = require('./gpu-remote');

// ── Voice catalogue — full Kokoro-82M v1.0 voice list ─────────────────────
const VOICES = {
    // ── American English (lang_code='a') ───────────────────────────────────
    'af_heart':    { lang: 'a', gender: 'female', style: 'warm, expressive — best general female' },
    'af_bella':    { lang: 'a', gender: 'female', style: 'bright, clear — upbeat content' },
    'af_sarah':    { lang: 'a', gender: 'female', style: 'natural, conversational — storytelling' },
    'af_nicole':   { lang: 'a', gender: 'female', style: 'soft, gentle — calm/meditation' },
    'af_sky':      { lang: 'a', gender: 'female', style: 'energetic, youthful — entertainment' },
    'af_aoede':    { lang: 'a', gender: 'female', style: 'melodic, smooth — narrative' },
    'af_kore':     { lang: 'a', gender: 'female', style: 'crisp, articulate — education' },
    'af_nova':     { lang: 'a', gender: 'female', style: 'confident, modern — tech/corporate' },
    'af_river':    { lang: 'a', gender: 'female', style: 'calm, flowing — documentary' },
    'am_adam':     { lang: 'a', gender: 'male',   style: 'authoritative, deep — documentary/finance' },
    'am_michael':  { lang: 'a', gender: 'male',   style: 'friendly, mid-range — casual/tutorial' },
    'am_fenrir':   { lang: 'a', gender: 'male',   style: 'deep, gravelly — drama/thriller' },
    'am_puck':     { lang: 'a', gender: 'male',   style: 'light, playful — comedy/lifestyle' },
    'am_echo':     { lang: 'a', gender: 'male',   style: 'resonant, clear — news/announcement' },
    'am_eric':     { lang: 'a', gender: 'male',   style: 'warm, trustworthy — brand/explainer' },
    'am_liam':     { lang: 'a', gender: 'male',   style: 'young, energetic — sports/gaming' },
    'am_onyx':     { lang: 'a', gender: 'male',   style: 'smooth, velvety — luxury/premium' },
    'am_santa':    { lang: 'a', gender: 'male',   style: 'jolly, booming — character/festive' },
    // ── British English (lang_code='b') ────────────────────────────────────
    'bf_emma':     { lang: 'b', gender: 'female', style: 'refined, articulate — formal/education' },
    'bf_isabella': { lang: 'b', gender: 'female', style: 'warm, storytelling — history/narrative' },
    'bf_alice':    { lang: 'b', gender: 'female', style: 'elegant, precise — corporate/luxury' },
    'bf_lily':     { lang: 'b', gender: 'female', style: 'bright, charming — lifestyle/travel' },
    'bm_george':   { lang: 'b', gender: 'male',   style: 'deep, commanding — documentary/dark' },
    'bm_lewis':    { lang: 'b', gender: 'male',   style: 'crisp, professional — news/finance' },
    'bm_daniel':   { lang: 'b', gender: 'male',   style: 'authoritative, measured — politics/history' },
    'bm_fable':    { lang: 'b', gender: 'male',   style: 'dramatic, theatrical — storytelling' },
    'bm_will':     { lang: 'b', gender: 'male',   style: 'casual, conversational — vlog/podcast' },
    // ── Japanese (lang_code='j') ────────────────────────────────────────────
    'jf_alpha':     { lang: 'j', gender: 'female', style: 'soft, anime-style' },
    'jf_gongitsune':{ lang: 'j', gender: 'female', style: 'warm, storytelling' },
    'jf_nezumi':    { lang: 'j', gender: 'female', style: 'bright, youthful' },
    'jf_tebukuro':  { lang: 'j', gender: 'female', style: 'gentle, calm' },
    'jm_kumo':      { lang: 'j', gender: 'male',   style: 'deep, dramatic' },
    // ── Mandarin Chinese (lang_code='z') ────────────────────────────────────
    'zf_xiaobei':  { lang: 'z', gender: 'female', style: 'warm, expressive' },
    'zf_xiaoni':   { lang: 'z', gender: 'female', style: 'bright, clear' },
    'zf_xiaoxiao': { lang: 'z', gender: 'female', style: 'soft, natural' },
    'zf_xiaoyi':   { lang: 'z', gender: 'female', style: 'energetic' },
    'zm_yunxi':    { lang: 'z', gender: 'male',   style: 'authoritative' },
    'zm_yunxia':   { lang: 'z', gender: 'male',   style: 'deep, dramatic' },
    'zm_yunyang':  { lang: 'z', gender: 'male',   style: 'warm, friendly' },
    // ── Spanish (lang_code='e') ─────────────────────────────────────────────
    'ef_dora':     { lang: 'e', gender: 'female', style: 'warm, expressive' },
    'em_alex':     { lang: 'e', gender: 'male',   style: 'authoritative' },
    'em_santa':    { lang: 'e', gender: 'male',   style: 'jolly, booming' },
    // ── French (lang_code='f') ──────────────────────────────────────────────
    'ff_siwis':    { lang: 'f', gender: 'female', style: 'elegant, articulate' },
    // ── Hindi (lang_code='h') ───────────────────────────────────────────────
    'hf_alpha':    { lang: 'h', gender: 'female', style: 'warm, expressive' },
    'hf_beta':     { lang: 'h', gender: 'female', style: 'clear, articulate' },
    'hm_omega':    { lang: 'h', gender: 'male',   style: 'deep, authoritative' },
    'hm_psi':      { lang: 'h', gender: 'male',   style: 'warm, friendly' },
    // ── Italian (lang_code='i') ─────────────────────────────────────────────
    'if_sara':     { lang: 'i', gender: 'female', style: 'warm, expressive' },
    'im_nicola':   { lang: 'i', gender: 'male',   style: 'deep, authoritative' },
    // ── Portuguese (lang_code='p') ──────────────────────────────────────────
    'pf_dora':     { lang: 'p', gender: 'female', style: 'warm, expressive' },
    'pm_alex':     { lang: 'p', gender: 'male',   style: 'authoritative' },
    'pm_santa':    { lang: 'p', gender: 'male',   style: 'jolly, booming' },
};

// ── Emotion speed presets ──────────────────────────────────────────────────
// All emotions use speed 1.0 — emotion is expressed via voice character only,
// not speed manipulation which causes unnatural pacing.
const EMOTION_PRESETS = {
    neutral:   { speed: 1.0 },
    happy:     { speed: 1.0 },
    excited:   { speed: 1.0 },
    sad:       { speed: 1.0 },
    angry:     { speed: 1.0 },
    whisper:   { speed: 1.0 },
    dramatic:  { speed: 1.0 },
    energetic: { speed: 1.0 },
    calm:      { speed: 1.0 },
    sarcastic: { speed: 1.0 },
};

// ── Voice FX presets — effects layered on top of any voice ───────────────
// NEW v2.6 / expanded v2.6.1: "voice editing" feature. Usage in config:
//   tts: { voice: 'af_heart', voiceFX: 'chipmunk' }
//   tts: { voice: 'af_heart', voiceFX: 'robot' }
//   tts: { voice: 'af_heart', voiceFX: { pitch: 1.35 } }
//   tts: { voice: 'af_heart', voiceFX: 'fast', effectStrength: 1.4 }
const VOICE_FX_PRESETS = {
    chipmunk: { pitch: 1.5  },   // higher + faster — classic chipmunk
    helium:   { pitch: 1.8  },   // even more extreme high pitch
    deep:     { pitch: 0.8  },   // lower + slower — deep/serious voice
    bass:     { pitch: 0.7  },   // heavier deep voice
    demon:    { pitch: 0.6  },   // very deep, ominous
    giant:    { pitch: 0.65 },   // alias of demon-ish, narrative naming
    robot:    { robot: true },  // NEW v2.6.1 — metallic/robotic timbre
    echo:     { echo: true  },  // NEW v2.6.1 — echo/reverb tail
    fast:     { tempo: 1.4  },  // NEW v2.6.1 — speed up, pitch unchanged
    slow:     { tempo: 0.7  },  // NEW v2.6.1 — slow down, pitch unchanged
    whisper:  { whisper: true, volume: 0.6 },  // NEW — breathy ASMR whisper, quieter by default
    '8d':     { spatial8D: true },              // NEW — slow stereo orbit
};

let kokoroReady  = false;
let kokoroPyPath = null;

// ─────────────────────────────────────────────────────────────────────────────
// ensureKokoro
// ─────────────────────────────────────────────────────────────────────────────
async function ensureKokoro(workDir) {
    const kokoroDir = path.resolve(workDir, '..', 'kokoro');
    const flagFile  = path.join(kokoroDir, '.ready');
    const pyDest    = path.join(kokoroDir, 'generate.py');

    // Always (re)write the script so engine updates propagate on cached runs
    fs.mkdirSync(kokoroDir, { recursive: true });
    fs.writeFileSync(pyDest, buildPyScript());

    // Remote GPU online → Kokoro runs on Kaggle; skip local checks/installs.
    if (gpuRemote.enabled && await gpuRemote.available('tts')) {
        kokoroPyPath = pyDest;
        kokoroReady  = true;
        console.log('[TTS] Using remote GPU Kokoro — local install skipped');
        return;
    }

    // The .ready flag can come from a restored cache while the Python packages
    // are missing (GPU-mode runs skip the pip install). Verify it really works.
    if (fs.existsSync(flagFile)) {
        let ok = false;
        try {
            execSync('python3 -c "import numpy, soundfile, kokoro"', { stdio: 'ignore', timeout: 60000 });
            ok = true;
        } catch (e) { /* fall through to install */ }
        if (ok) {
            kokoroPyPath = pyDest;
            kokoroReady  = true;
            console.log('[TTS] Kokoro ready (cached)');
            return;
        }
        console.log('[TTS] Cached Kokoro flag found but packages are missing — reinstalling');
        try { fs.unlinkSync(flagFile); } catch (e) {}
    }

    console.log('[TTS] Installing Kokoro TTS (first run ~2–3 min)...');

    try {
        execSync('pip install -q "kokoro>=0.9.4" "misaki[en]" soundfile numpy', {
            stdio: 'inherit',
            timeout: 360000,
        });
    } catch (e) {
        console.warn('[TTS] pip warning:', e.message.slice(0, 120));
    }

    fs.writeFileSync(flagFile, Date.now().toString());
    kokoroPyPath = pyDest;
    kokoroReady  = true;
    console.log('[TTS] Kokoro installed ✓');
}

// ─────────────────────────────────────────────────────────────────────────────
// buildPyScript — Python script that runs Kokoro for one utterance
// ─────────────────────────────────────────────────────────────────────────────
function buildPyScript() {
    // Written as a regular string — no template interpolation needed inside
    return [
        '#!/usr/bin/env python3',
        '# Kokoro TTS runner — stdin: JSON params, stdout: OK:<path>',
        'import sys, json, os, warnings',
        'warnings.filterwarnings("ignore")',
        'os.environ["TOKENIZERS_PARALLELISM"] = "false"',
        'os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"',
        'os.environ["TRANSFORMERS_NO_ADVISORY_WARNINGS"] = "1"',
        '# Redirect all library noise to stderr',
        'import logging',
        'logging.disable(logging.WARNING)',
        '',
        'import numpy as np',
        'import soundfile as sf',
        '',
        'params  = json.loads(sys.stdin.read())',
        'text    = params["text"]',
        'voice   = params.get("voice", "af_heart")',
        'speed   = float(params.get("speed", 1.0))',
        'outpath = params["outpath"]',
        '',
        '# lang_code = first char of voice name. All Kokoro languages supported:',
        '# a=American EN, b=British EN, j=Japanese, z=Mandarin,',
        '# e=Spanish, f=French, h=Hindi, i=Italian, p=Portuguese',
        'VALID_LANG = {"a","b","j","z","e","f","h","i","p"}',
        'lang_code = voice[0] if voice[0] in VALID_LANG else "a"',
        '',
        'try:',
        '    from kokoro import KPipeline',
        'except ImportError as e:',
        '    sys.stderr.write("IMPORT_ERROR:" + str(e) + "\\n")',
        '    sys.exit(2)',
        '',
        'try:',
        '    pipe   = KPipeline(lang_code=lang_code)',
        '    chunks = []',
        '    sr     = 24000',
        '',
        '    for _, _, audio in pipe(text, voice=voice, speed=speed, split_pattern=None):',
        '        if audio is None:',
        '            continue',
        '        arr = audio.numpy() if hasattr(audio, "numpy") else np.array(audio, dtype=np.float32)',
        '        arr = np.squeeze(arr).astype(np.float32)',
        '        if arr.ndim == 0 or arr.size == 0:',
        '            continue',
        '        chunks.append(arr)',
        '',
        '    if not chunks:',
        '        chunks = [np.zeros(sr // 2, dtype=np.float32)]',
        '',
        '    sf.write(outpath, np.concatenate(chunks), sr)',
        '    sys.stdout.write("OK:" + outpath + "\\n")',
        '    sys.stdout.flush()',
        '',
        'except Exception as e:',
        '    sys.stderr.write("RUNTIME_ERROR:" + str(e) + "\\n")',
        '    sys.stderr.flush()',
        '    sys.exit(1)',
    ].join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// generateTTS — public entry point.
// NEW v2.6 / expanded v2.6.1: applies voiceFX (chipmunk/bass/robot/echo/
// fast/slow/etc.) as a post-process pass AFTER the audio is generated, so
// it works identically whether Kokoro or the espeak-ng fallback produced
// the file — voice editing isn't tied to one backend.
// ─────────────────────────────────────────────────────────────────────────────
async function generateTTS(text, outPath, options = {}) {
    const resultPath = await _generateTTSCore(text, outPath, options);

    const fx = resolveVoiceFX(options.voiceFX, options.effectStrength ?? 1.0);
    if (fx) await applyVoiceFX(resultPath, fx);

    return resultPath;
}

// Accepts a preset name ('chipmunk', 'robot', 'fast', ...), a custom
// { pitch, tempo, robot, echo, preserveDuration } object, or nothing.
// `strength` (0.3–2.0, default 1.0) scales how far pitch/tempo deviate
// from 1.0 and how intense the robot/echo filters are — this is the
// `effectStrength` knob from the original spec.
function resolveVoiceFX(voiceFX, strength = 1.0) {
    if (!voiceFX) return null;
    let fx = typeof voiceFX === 'string' ? VOICE_FX_PRESETS[voiceFX] : voiceFX;
    if (!fx || typeof fx !== 'object') return null;

    strength = Math.max(0.3, Math.min(2.0, strength || 1.0));
    if (strength === 1.0) return fx;

    // Scale each present dimension toward/away from its neutral value (1.0
    // for pitch/tempo, boolean flags for robot/echo just get a strength tag
    // the filter builders read for intensity).
    const scaled = { ...fx, strength };
    if (fx.pitch  !== undefined) scaled.pitch  = 1 + (fx.pitch  - 1) * strength;
    if (fx.tempo  !== undefined) scaled.tempo  = 1 + (fx.tempo  - 1) * strength;
    if (fx.volume !== undefined) scaled.volume = 1 + (fx.volume - 1) * strength;
    return scaled;
}

// ─────────────────────────────────────────────────────────────────────────────
// applyVoiceFX — builds one ffmpeg filter chain covering whichever
// dimensions are present on the resolved fx object, then runs it once.
// ─────────────────────────────────────────────────────────────────────────────
async function applyVoiceFX(wavPath, fx) {
    const baseSr = await getAudioSampleRate(wavPath);
    const strength = Math.max(0.3, Math.min(2.0, fx.strength ?? 1.0));
    const filters = [];
    const tags = [];

    // Pitch (asetrate/aresample — shifts pitch AND speed together, the
    // classic chipmunk/demon technique). pitch>1 higher+faster, pitch<1
    // lower+slower. preserveDuration compensates speed back via atempo.
    if (fx.pitch !== undefined && fx.pitch !== 1) {
        const pitch = Math.max(0.5, Math.min(2.2, fx.pitch));
        const newSr = Math.round(baseSr * pitch);
        filters.push(`asetrate=${newSr}`, `aresample=${baseSr}`);
        if (fx.preserveDuration) filters.push(...buildAtempoChain(1 / pitch));
        tags.push(`pitch=${pitch.toFixed(2)}`);
    }

    // Tempo only (fast/slow) — pure atempo, pitch stays natural.
    if (fx.tempo !== undefined && fx.tempo !== 1) {
        const tempo = Math.max(0.4, Math.min(2.5, fx.tempo));
        filters.push(...buildAtempoChain(tempo));
        tags.push(`tempo=${tempo.toFixed(2)}`);
    }

    // Robot — metallic/comb-filtered timbre via flanger, intensity scaled
    // by strength.
    if (fx.robot) {
        const depth = Math.round(2 + 3 * strength);
        filters.push(`flanger=delay=0:depth=${depth}:regen=40:width=80:speed=4:shape=triangular:phase=25:interp=linear`);
        tags.push('robot');
    }

    // Echo — classic delayed-repeat tail via aecho, intensity scaled by strength.
    if (fx.echo) {
        const delayMs = Math.round(700 * strength);
        const decay = Math.min(0.9, 0.35 * strength);
        filters.push(`aecho=0.8:0.88:${delayMs}:${decay.toFixed(2)}`);
        tags.push('echo');
    }

    // Whisper — breathy, low-buzz texture for ASMR-style narration: strip
    // the low fundamental, nudge formants up slightly (whispered speech
    // sits higher/airier than voiced speech), smooth the dynamics, and add
    // a touch of chorus for that airy doubled-breath quality. Not a true
    // voiced→unvoiced resynthesis (that needs spectral processing beyond
    // plain ffmpeg filters) but reads convincingly for content use.
    if (fx.whisper) {
        const pitchBump = 1 + 0.07 * strength;   // modest formant lift, scales with strength
        const newSr = Math.round(baseSr * pitchBump);
        filters.push('highpass=f=300', 'lowpass=f=9000');
        filters.push(`asetrate=${newSr}`, `aresample=${baseSr}`, ...buildAtempoChain(1 / pitchBump)); // keep original duration
        filters.push('compand=attacks=0.02:decays=0.3:points=-80/-80|-30/-24|-15/-15|0/-10');
        filters.push('chorus=0.4:0.6:35:0.25:0.2:2');
        tags.push('whisper');
    }

    // Volume — plain gain, applied after any pitch/whisper shaping so it
    // scales the final level rather than getting undone by later stages.
    if (fx.volume !== undefined && fx.volume !== 1) {
        const vol = Math.max(0.05, Math.min(3.0, fx.volume));
        filters.push(`volume=${vol.toFixed(3)}`);
        tags.push(`vol=${vol.toFixed(2)}`);
    }

    // 8D — slow orbiting stereo pan, same recipe as asmr-gen.js's
    // applySpatial8D so a whispered VO and an ASMR bed rotate together.
    if (fx.spatial8D) {
        const opts  = fx.spatial8D === true ? {} : fx.spatial8D;
        const rate  = opts.rate  ?? 0.1;
        const depth = Math.max(0, Math.min(1, opts.depth ?? 0.85));
        filters.push('pan=stereo|c0=c0|c1=c0', `apulsator=hz=${rate}:mode=sine:width=${depth.toFixed(2)}`);
        if (opts.echo !== false) filters.push('aecho=0.7:0.85:50:0.3');
        filters.push('alimiter=limit=0.95');
        tags.push('8D');
    }

    if (!filters.length) return wavPath;

    const tmpPath = wavPath.replace(/\.wav$/i, '_voicefx.wav');
    const ok = await new Promise((resolve) => {
        const proc = spawn('ffmpeg', [
            '-y', '-i', wavPath,
            '-af', filters.join(','),
            '-acodec', 'pcm_s16le',
            '-ar', String(baseSr),
            tmpPath,
        ], { stdio: 'ignore' });
        proc.on('close', code => {
            resolve(code === 0 && fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 100);
        });
        proc.on('error', () => resolve(false));
    });

    if (ok) {
        try {
            fs.unlinkSync(wavPath);
            fs.renameSync(tmpPath, wavPath);
            console.log(`[TTS] ✓ voiceFX applied (${tags.join(', ')})`);
        } catch (e) {
            console.warn('[TTS] voiceFX file swap failed:', e.message);
        }
    } else {
        console.warn('[TTS] voiceFX ffmpeg pass failed — original voice kept');
        try { fs.unlinkSync(tmpPath); } catch {}
    }

    return wavPath;
}

// Back-compat thin wrapper — some earlier code/configs may call this
// directly for a pure pitch shift without going through resolveVoiceFX.
async function applyPitchShift(wavPath, pitch, preserveDuration = false) {
    return applyVoiceFX(wavPath, { pitch, preserveDuration });
}

// ffmpeg's atempo filter only accepts a 0.5–2.0 range per instance — chain
// multiple instances to reach factors outside that range.
function buildAtempoChain(factor) {
    const stages = [];
    let remaining = factor;
    while (remaining > 2.0)  { stages.push('atempo=2.0'); remaining /= 2.0; }
    while (remaining < 0.5)  { stages.push('atempo=0.5'); remaining /= 0.5; }
    stages.push(`atempo=${remaining.toFixed(4)}`);
    return stages;
}

async function getAudioSampleRate(fp) {
    const { execFile } = require('child_process');
    return new Promise(resolve => {
        execFile('ffprobe', [
            '-v', 'quiet', '-print_format', 'json', '-show_streams', fp,
        ], (err, stdout) => {
            if (err) return resolve(24000);
            try {
                const streams = JSON.parse(stdout).streams || [];
                const a = streams.find(s => s.codec_type === 'audio');
                resolve(a?.sample_rate ? parseInt(a.sample_rate, 10) : 24000);
            } catch { resolve(24000); }
        });
    });
}

async function _generateTTSCore(text, outPath, options = {}) {
    if (!kokoroReady) throw new Error('Call ensureKokoro() first');

    const emotion = options.emotion || 'neutral';
    const preset  = EMOTION_PRESETS[emotion] || EMOTION_PRESETS.neutral;
    // FIX: Accept any voice string — don't silently replace unknown voices with af_heart.
    // New voices may be added to Kokoro without being in our catalogue; let them through.
    // If the voice is truly invalid, Kokoro's Python will error and espeak fallback handles it.
    const voice   = options.voice || 'af_heart';
    const speed   = options.speed ?? preset.speed;

    // Remote GPU (Kaggle) path — opt-in via APEX_GPU_URL. Any failure falls
    // through to the unchanged local Kokoro → espeak-ng chain below.
    if (gpuRemote.enabled) {
        const buf = await _remoteTTS(text, options, voice, speed);
        if (buf) {
            fs.writeFileSync(outPath, buf);
            const tag = options.engine === 'chatterbox' && buf._engine === 'chatterbox' ? 'Chatterbox' : 'GPU';
            console.log(`[TTS] ✓ (${tag}) ${path.basename(outPath)} ${(buf.length / 1024).toFixed(1)}KB`);
            return outPath;
        }
    }

    const params = JSON.stringify({ text, voice, speed, outpath: outPath });

    return new Promise((resolve, reject) => {
        const proc = spawn('python3', [kokoroPyPath], {
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        let stdout = '';
        let stderr = '';
        proc.stdout.on('data', d => { stdout += d.toString(); });
        proc.stderr.on('data', d => { stderr += d.toString(); });

        const timer = setTimeout(() => {
            proc.kill('SIGKILL');
            console.warn('[TTS] Kokoro timed out — falling back to espeak-ng');
            generateEspeakFallback(text, outPath, speed).then(resolve).catch(reject);
        }, 120000);

        proc.on('close', code => {
            clearTimeout(timer);
            const fileOk = fs.existsSync(outPath) && fs.statSync(outPath).size > 1000;
            // Use includes() not startsWith() — HF Hub warnings may prefix stdout
            const outOk  = stdout.includes('OK:');

            if (code === 0 && fileOk) {  // trust the file over stdout signal
                const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
                console.log(`[TTS] ✓ Kokoro ${kb} KB  voice=${voice}  emotion=${emotion}  speed=${speed.toFixed(2)}`);
                resolve(outPath);
            } else {
                const errSnip = stderr.replace(/\n/g, ' ').slice(0, 400);
                console.warn(`[TTS] Kokoro failed (exit=${code}) → espeak-ng fallback`);
                if (errSnip) console.warn('[TTS]', errSnip);
                generateEspeakFallback(text, outPath, speed).then(resolve).catch(reject);
            }
        });

        proc.stdin.on('error', () => {});
        proc.stdin.write(params, 'utf8', () => proc.stdin.end());
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// espeak-ng fallback — always available on ubuntu-latest
// ─────────────────────────────────────────────────────────────────────────────
async function generateEspeakFallback(text, outPath, speed = 1.0) {
    // Step 1: generate raw espeak WAV to a temp file
    const rawPath = outPath.replace('.wav', '_raw.wav');
    await new Promise((resolve, reject) => {
        const wpm  = Math.round(160 * speed);
        const proc = spawn('espeak-ng', [
            '-v', 'en-us',
            '-s', String(wpm),
            '-a', '180',
            '-g', '6',
            '-p', '50',      // pitch — 50 = more natural, less high-pitched
            '-w', rawPath,
            text,
        ], { stdio: ['ignore', 'pipe', 'pipe'] });

        let stderr = '';
        proc.stderr.on('data', d => { stderr += d.toString(); });
        proc.on('close', code => {
            if (code === 0 && fs.existsSync(rawPath) && fs.statSync(rawPath).size > 100) {
                resolve();
            } else {
                console.warn('[TTS] espeak-ng failed:', stderr.slice(0, 200));
                reject(new Error('espeak failed'));
            }
        });
    }).catch(() => generateSilence(outPath, 2.5));

    if (!fs.existsSync(rawPath)) return outPath;

    // Step 2: post-process with ffmpeg to warm and soften the robotic sound
    // - lowpass  removes harsh metallic highs
    // - equalizer boosts warmth around 200-800 Hz
    // - aecho    adds tiny room reverb to remove dry robot feel
    // - atempo   fine-tunes speed
    await new Promise((resolve) => {
        const filters = [
            'lowpass=f=7000',                          // cut harsh highs above 7kHz
            'equalizer=f=280:t=o:w=200:g=4',           // warm low-mids +4dB
            'equalizer=f=3500:t=o:w=800:g=-3',         // cut nasal mids -3dB
            'aecho=0.8:0.6:30:0.15',                   // small room echo
            'volume=1.4',                               // compensate for filter loss
        ].join(',');

        const proc = spawn('ffmpeg', [
            '-y', '-i', rawPath,
            '-af', filters,
            '-acodec', 'pcm_s16le',
            '-ar', '24000',
            outPath,
        ], { stdio: 'ignore' });

        proc.on('close', code => {
            try { fs.unlinkSync(rawPath); } catch {}
            if (code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 100) {
                console.log('[TTS] ✓ espeak-ng + warmth filter OK');
                resolve();
            } else {
                // ffmpeg filter failed — just rename raw to output
                try { fs.renameSync(rawPath, outPath); } catch {}
                resolve();
            }
        });
    });

    return outPath;
}

// ─────────────────────────────────────────────────────────────────────────────
// generateSilence — last resort
// ─────────────────────────────────────────────────────────────────────────────
async function generateSilence(outPath, secs = 2.5) {
    return new Promise((resolve, reject) => {
        spawn('ffmpeg', [
            '-y', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono',
            '-t', String(secs), '-acodec', 'pcm_s16le', outPath,
        ], { stdio: 'ignore' }).on('close', code =>
            code === 0 ? resolve(outPath) : reject(new Error('silence gen failed'))
        );
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// getAudioDuration
// ─────────────────────────────────────────────────────────────────────────────
async function getAudioDuration(fp) {
    const { execFile } = require('child_process');
    return new Promise(resolve => {
        execFile('ffprobe', [
            '-v', 'quiet', '-print_format', 'json', '-show_format', fp,
        ], (err, stdout) => {
            if (err) return resolve(2.5);
            try { resolve(parseFloat(JSON.parse(stdout).format.duration) || 2.5); }
            catch { resolve(2.5); }
        });
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// extractAmplitudeEnvelope — RMS per frame for lip-sync & waveform viz
// ─────────────────────────────────────────────────────────────────────────────
async function extractAmplitudeEnvelope(wavPath, fps, totalFrames) {
    return new Promise(resolve => {
        const proc = spawn('ffmpeg', [
            '-i', wavPath,
            '-f', 'f32le', '-ac', '1', '-ar', '16000', 'pipe:1',
        ], { stdio: ['ignore', 'pipe', 'pipe'] });

        const chunks = [];
        proc.stdout.on('data', d => chunks.push(d));
        proc.on('close', () => {
            try {
                const buf     = Buffer.concat(chunks);
                const samples = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
                const sr      = 16000;
                const hop     = Math.max(1, Math.floor(sr / fps));
                const env     = new Float32Array(totalFrames);

                for (let f = 0; f < totalFrames; f++) {
                    const s = f * hop;
                    const e = Math.min(s + hop, samples.length);
                    if (e <= s) continue;
                    let rms = 0;
                    for (let i = s; i < e; i++) rms += samples[i] * samples[i];
                    env[f] = Math.sqrt(rms / (e - s));
                }

                let mx = 0.001;
                for (let i = 0; i < env.length; i++) if (env[i] > mx) mx = env[i];
                for (let i = 0; i < env.length; i++) env[i] /= mx;

                resolve(env);
            } catch {
                resolve(new Float32Array(totalFrames).fill(0.3));
            }
        });
    });
}

// Fire all remote TTS requests at once (bounded concurrency) so the
// sequential per-scene loop in engine-ci.js just picks up finished audio.
// No-op when APEX_GPU_URL isn't set. Uses the exact voice/speed resolution
// of _generateTTSCore so the memo keys match.
// engine: 'chatterbox' → expressive Chatterbox (optional voiceSample clone);
// if Chatterbox isn't available it falls back to Kokoro on the GPU, then to
// local Kokoro / espeak exactly as before.
async function _remoteTTS(text, options, voice, speed) {
    if (options.engine === 'chatterbox') {
        const cb = await gpuRemote.chatterbox(text, options);
        if (cb) { cb._engine = 'chatterbox'; return cb; }
        console.warn('[TTS] Chatterbox unavailable for this scene — using Kokoro');
    }
    return gpuRemote.tts(text, voice, speed);
}

function prefetchTTS(items) {
    if (!gpuRemote.enabled) return;
    for (const { text, options = {} } of items) {
        if (!text) continue;
        const preset = EMOTION_PRESETS[options.emotion || 'neutral'] || EMOTION_PRESETS.neutral;
        _remoteTTS(text, options, options.voice || 'af_heart', options.speed ?? preset.speed).catch(() => {});
    }
}

module.exports = {
    prefetchTTS,
    ensureKokoro,
    generateTTS,
    getAudioDuration,
    extractAmplitudeEnvelope,
    generateSilence,   // FIX: was missing from exports — engine-ci imports this for pauseAfter > 1s
    applyPitchShift,   // back-compat wrapper around applyVoiceFX
    applyVoiceFX,      // NEW v2.6.1: general dispatcher — pitch/tempo/robot/echo
    resolveVoiceFX,    // NEW v2.6.1: preset/string -> fx object, with strength scaling
    VOICES,
    EMOTION_PRESETS,
    VOICE_FX_PRESETS,  // NEW v2.6 / v2.6.1: chipmunk/bass/deep/robot/echo/fast/slow/etc.
};