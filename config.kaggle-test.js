/**
 * config.kaggle-test.js — tests the Kaggle GPU features only
 *   1–2. AI image (SDXL on Kaggle), photoreal + illustration
 *   3.   Chatterbox — default voice (no sample)
 *   4.   Chatterbox — cloned from your sample
 *   5.   Word timing (GPU aligner) on the cloned voice
 *   6.   Kokoro baseline
 *
 * Dynamic config: before the engine starts, it downloads your voice sample
 * and converts it (AAC/MP3/anything) to clean mono WAV with ffmpeg, then
 * uses the local WAV. If ffmpeg or the download fails, it falls back to the
 * original URL so the run never breaks.
 *
 * Run: gh workflow run "Generate Video" -f config=config.kaggle-test.js
 */
const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SAMPLE_URL = 'https://files.catbox.moe/ya072o.aac';
const SAMPLE_WAV = path.resolve('voices', 'my-voice.wav');

async function prepareVoiceSample() {
    if (fs.existsSync(SAMPLE_WAV) && fs.statSync(SAMPLE_WAV).size > 10000) return SAMPLE_WAV;
    try {
        fs.mkdirSync(path.dirname(SAMPLE_WAV), { recursive: true });
        const res = await fetch(SAMPLE_URL, { signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(`download HTTP ${res.status}`);
        const raw = SAMPLE_WAV.replace(/\.wav$/, path.extname(SAMPLE_URL) || '.audio');
        fs.writeFileSync(raw, Buffer.from(await res.arrayBuffer()));
        // mono · 24 kHz · first 30 s · trimmed silence at the start
        const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', raw,
            '-af', 'silenceremove=start_periods=1:start_threshold=-45dB',
            '-ac', '1', '-ar', '24000', '-t', '30', SAMPLE_WAV], { timeout: 60000 });
        if (r.status !== 0 || !fs.existsSync(SAMPLE_WAV)) throw new Error('ffmpeg conversion failed');
        console.log(`[Config] Voice sample ready: ${SAMPLE_WAV}`);
        return SAMPLE_WAV;
    } catch (e) {
        console.warn(`[Config] Voice sample prep failed (${e.message}) — using the original URL`);
        return SAMPLE_URL;
    }
}

module.exports = async () => {
    const MY_VOICE = await prepareVoiceSample();
    return {
    output: { title: 'kaggle-gpu-test', format: 'portrait', fps: 30, crf: 22 },
    defaults: { voice: 'am_adam', transition: 'fade' },

    scenes: [
        // 1 ── AI image: photoreal
        {
            tts: { text: 'Test one. A photorealistic image generated on the Kaggle GPU.' },
            layers: [
                { type: 'ai-image', prompt: 'a lone astronaut standing on a red desert planet, two moons in the sky, dust storm on the horizon',
                  style: 'cinematic', genWidth: 768, genHeight: 1344, seed: 7,
                  x: 0, y: 0, width: 1080, height: 1920, fit: 'cover', kenBurns: 'zoom-in', kenBurnsAmount: 0.1 },
                { type: 'text', text: 'SDXL · PHOTOREAL', x: 540, y: 220, fontSize: 64, color: '#ffffff', stroke: true, strokeColor: '#000', strokeWidth: 6 },
            ],
        },

        // 2 ── AI image: illustration
        {
            tts: { text: 'Test two. The same model in an illustrated style.' },
            layers: [
                { type: 'ai-image', prompt: 'cozy japanese street at night, lanterns, rain reflections, cat on a wall',
                  style: 'illustration', genWidth: 768, genHeight: 1344, seed: 21,
                  x: 0, y: 0, width: 1080, height: 1920, fit: 'cover', kenBurns: 'zoom-out', kenBurnsAmount: 0.1 },
                { type: 'text', text: 'SDXL · ILLUSTRATION', x: 540, y: 220, fontSize: 64, color: '#ffffff', stroke: true, strokeColor: '#000', strokeWidth: 6 },
            ],
        },

        // 3 ── Chatterbox, default voice (no sample)
        {
            tts: { text: 'Test three. This is Chatterbox with its default voice. Notice the natural rhythm and emotion.',
                   engine: 'chatterbox', exaggeration: 0.55, cfgWeight: 0.5 },
            captions: { style: 'highlight', position: 'bottom', fontSize: 58, color: '#fff', highlightColor: '#4ecdc4',
                        bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88 },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#002020', '#000'] },
                { type: 'neon-text', text: 'CHATTERBOX', x: 540, y: 700, fontSize: 104 },
                { type: 'text', text: 'default voice', x: 540, y: 830, fontSize: 48, color: 'rgba(255,255,255,0.8)' },
                { type: 'waveform', vizStyle: 'bars', x: 80, y: 1050, width: 920, height: 120, bars: 48, color: '#4ecdc4' },
            ],
        },

        // 4 ── Chatterbox, cloned from your sample
        {
            tts: { text: 'Test four. This line is spoken in a voice cloned from the sample audio file.',
                   engine: 'chatterbox', voiceSample: MY_VOICE, exaggeration: 0.5, cfgWeight: 0.5 },
            captions: { style: 'highlight', position: 'bottom', fontSize: 58, color: '#fff', highlightColor: '#ffdd00',
                        bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88 },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#201000', '#000'] },
                { type: 'neon-text', text: 'VOICE CLONE', x: 540, y: 700, fontSize: 104 },
                { type: 'text', text: 'from your sample', x: 540, y: 830, fontSize: 48, color: 'rgba(255,255,255,0.8)' },
                { type: 'waveform', vizStyle: 'bars', x: 80, y: 1050, width: 920, height: 120, bars: 48, color: '#ffdd00' },
            ],
        },

        // 5 ── Word timing (GPU aligner) on the cloned voice
        {
            lyricsTiming: 'whisperx',
            tts: { text: 'Test five. Every word should light up exactly when it is spoken.',
                   engine: 'chatterbox', voiceSample: MY_VOICE },
            layers: [
                { type: 'gradient', gradientType: 'linear', colors: ['#200020', '#000'], angle: 180 },
                { type: 'lyrics-line', position: 'middle', fontSize: 74, activeColor: '#ffdd00',
                  doneColor: '#ffffff', pendingColor: 'rgba(255,255,255,0.35)' },
            ],
        },

        // 6 ── Kokoro baseline for comparison
        {
            tts: { text: 'Test six. This is Kokoro, for comparison with Chatterbox.', voice: 'af_heart' },
            captions: { style: 'highlight', position: 'bottom', fontSize: 58, color: '#fff', highlightColor: '#ff3b5c',
                        bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88 },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0010', '#000'] },
                { type: 'neon-text', text: 'KOKORO', x: 540, y: 760, fontSize: 110 },
            ],
        },
    ],
};
};
