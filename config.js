/**
 * config.mosquito.js — "The life cycle of a mosquito"
 * Portrait explainer, ~65 s. Chatterbox voice (cloned from a public sample)
 * + SDXL images generated on Kaggle (no Pollinations unless Kaggle fails).
 *
 * Run: gh workflow run "Generate Video" -f config=config.mosquito.js && gh run watch
 *
 * Log lines to confirm the right backends were used:
 *   [ImageGen] Generating 9 image(s) on remote GPU     -> SDXL on Kaggle (not Pollinations)
 *   [TTS] ✓ (Chatterbox)                               -> Chatterbox voice (not Kokoro)
 * If you see "Spawning Python generator" or "Chatterbox unavailable", Kaggle failed.
 *
 * VOICE SAMPLE
 * LibriSpeech clip (derived from public-domain LibriVox recordings, CC BY 4.0).
 * Credit in the video description: "Voice sample: LibriSpeech (CC BY 4.0)".
 * Swap SAMPLE_URL for your own recording any time. Alternatives on the same host:
 *   103-1240-0000.wav (female), 1069-133699-0000.wav (female), 1081-125237-0000.wav (male)
 *   https://homepages.inf.ed.ac.uk/htang2/notes/speech-samples/<name>
 */
const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SAMPLE_URL = 'https://homepages.inf.ed.ac.uk/htang2/notes/speech-samples/1034-121119-0000.wav';
const SAMPLE_WAV = path.resolve('voices', 'mosquito-voice.wav');

// Download the sample once, convert to clean mono WAV (max 15 s). Falls back to the URL.
async function prepareVoiceSample() {
    if (fs.existsSync(SAMPLE_WAV) && fs.statSync(SAMPLE_WAV).size > 10000) return SAMPLE_WAV;
    try {
        fs.mkdirSync(path.dirname(SAMPLE_WAV), { recursive: true });
        const res = await fetch(SAMPLE_URL, { signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(`download HTTP ${res.status}`);
        const raw = SAMPLE_WAV.replace(/\.wav$/, '.raw.wav');
        fs.writeFileSync(raw, Buffer.from(await res.arrayBuffer()));
        const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', raw,
            '-af', 'silenceremove=start_periods=1:start_threshold=-45dB',
            '-ac', '1', '-ar', '24000', '-t', '15', SAMPLE_WAV], { timeout: 60000 });
        if (r.status !== 0 || !fs.existsSync(SAMPLE_WAV)) throw new Error('ffmpeg conversion failed');
        console.log(`[Config] Voice sample ready: ${SAMPLE_WAV}`);
        return SAMPLE_WAV;
    } catch (e) {
        console.warn(`[Config] Voice sample prep failed (${e.message}) — using the original URL`);
        return SAMPLE_URL;
    }
}

const CAPTIONS = {
    style: 'highlight', position: 'bottom', fontSize: 60, color: '#ffffff',
    highlightColor: '#ffdd00', bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88,
};

const NEG = 'text, letters, watermark, logo, cartoon, deformed, extra legs, extra wings, blurry, low quality';

// One helper so every scene shares the same look.
// label = on-screen stage tag (kept as a text layer because AI images garble text).
const scene = (text, prompt, seed, label, transition = 'fade') => ({
    transition, transitionDuration: 0.5,
    tts: { text },
    captions: CAPTIONS,
    layers: [
        { type: 'ai-image', prompt, style: 'cinematic', negative: NEG,
          genWidth: 768, genHeight: 1344, seed,
          x: 0, y: 0, width: 1080, height: 1920, fit: 'cover',
          kenBurns: seed % 2 ? 'zoom-in' : 'zoom-out', kenBurnsAmount: 0.1 },
        { type: 'gradient', gradientType: 'linear', colors: ['rgba(0,0,0,0.45)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0.6)'], angle: 180 },
        ...(label ? [{ type: 'text', text: label, x: 540, y: 220, fontSize: 64, color: '#ffffff',
                       fontFamily: 'Arial Black, sans-serif', align: 'center',
                       stroke: true, strokeColor: '#000000', strokeWidth: 6 }] : []),
    ],
});

module.exports = async () => {
    const MY_VOICE = await prepareVoiceSample();
    return {
        output: {
            title: 'mosquito-life-cycle', format: 'portrait', fps: 30, crf: 22,
            beat: { bpm: 80, bars: 8, genre: 'lofi', key: 'Amin', vol: 0.12 },
            postProcess: { vignette: true, vignetteStrength: 0.3 },
        },

        defaults: {
            ttsEngine: 'chatterbox',
            chatterbox: { voiceSample: MY_VOICE, exaggeration: 0.45, cfgWeight: 0.5 },
            voice: 'am_adam',                       // Kokoro fallback only
        },

        scenes: [
            scene('A mosquito starts life as a tiny speck on water. Within about a week, it becomes one of the deadliest animals on Earth.',
                  'extreme macro photograph of a female mosquito perched on a green leaf, backlit by golden sunrise, water droplets, shallow depth of field',
                  101, null, 'fade'),

            scene('It begins as an egg. A female lays up to a few hundred, on still water or damp ground that will soon flood.',
                  'macro photograph of tiny dark mosquito eggs floating together on the surface of still pond water, ripples, soft light',
                  102, 'STAGE 1 · EGG', 'zoom-in'),

            scene('Within a day or two, the eggs hatch into larvae, nicknamed wrigglers.',
                  'underwater macro photograph of many tiny translucent mosquito larvae wriggling just below the water surface, bokeh background',
                  103, 'STAGE 2 · LARVA', 'slide-left'),

            scene('Larvae hang under the surface, breathing through a tiny tube, and feed on microscopic food. They shed their skin four times as they grow.',
                  'macro photograph of a mosquito larva hanging head down from the water surface by its breathing tube, side view, clear water, detailed',
                  104, null, 'fade'),

            scene('Then comes the pupa, shaped like a comma. It stops eating and tumbles through the water while its body is rebuilt.',
                  'macro photograph of comma-shaped mosquito pupae floating under the water surface, glossy brown bodies, sunlit pond',
                  105, 'STAGE 3 · PUPA', 'zoom-in'),

            scene('After one to four days, the skin splits. The adult climbs out and rests on the water while its wings dry.',
                  'macro photograph of a newly emerged adult mosquito standing on the water surface beside its empty pupal skin, wings still folded, morning light',
                  106, 'STAGE 4 · ADULT', 'wipe-right'),

            scene('Males feed on nectar. Females do too, but they need blood to make eggs.',
                  'extreme macro photograph of a female mosquito on human skin, proboscis touching the skin, dramatic lighting, sharp detail',
                  107, null, 'fade'),

            scene('After a blood meal, she lays her eggs, and the whole cycle starts again.',
                  'macro photograph of a female mosquito with a swollen abdomen hovering over still water at dusk, warm orange light, reflections',
                  108, null, 'zoom-in'),

            scene('In warm weather, it can take just seven to ten days. Tip out standing water once a week, and the cycle never gets started.',
                  'a tipped over bucket and flower pot pouring out water onto dry ground in a sunny backyard, hopeful warm light, wide shot',
                  109, 'BREAK THE CYCLE', 'fade'),
        ],
    };
};
