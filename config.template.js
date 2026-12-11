/**
 * config.template.js — starter: narrated video with AI pictures and captions
 *
 * 1. Change each scene's `tts.text` and the image `prompt`.
 * 2. Optional: put a voice sample at voices/my-voice.wav to narrate in your own
 *    cloned voice (otherwise Chatterbox uses its built-in voice).
 * 3. Save as your own file (e.g. config.mychannel.js), push, then:
 *      gh workflow run "Generate Video" -f config=config.mychannel.js
 *
 * Guide: documentations/Using_ApexVUltra.md
 */
const CAPTIONS = {
    style: 'highlight', position: 'bottom', fontSize: 60, color: '#ffffff',
    highlightColor: '#ffdd00', bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88,
};

// One helper so every scene shares the same look
const scene = (text, prompt, seed, transition = 'fade') => ({
    transition, transitionDuration: 0.5,
    tts: { text },
    captions: CAPTIONS,
    layers: [
        { type: 'ai-image', prompt, style: 'cinematic', genWidth: 768, genHeight: 1344, seed,
          x: 0, y: 0, width: 1080, height: 1920, fit: 'cover', kenBurns: 'zoom-in', kenBurnsAmount: 0.1 },
        { type: 'gradient', gradientType: 'linear', colors: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.55)'], angle: 180 },
    ],
});

module.exports = {
    output: {
        title: 'my-first-video', format: 'portrait', fps: 30, crf: 22,
        beat: { bpm: 90, bars: 8, genre: 'lofi', key: 'Amin', vol: 0.18 },     // quiet background music
        postProcess: { vignette: true, vignetteStrength: 0.3 },
    },

    defaults: {
        ttsEngine: 'chatterbox',                                               // remove these 2 lines for Kokoro
        chatterbox: { voiceSample: './voices/my-voice.wav', exaggeration: 0.5, cfgWeight: 0.5 },
        voice: 'am_adam',                                                      // Kokoro voice (fallback)
    },

    scenes: [
        scene('Every great road begins with a single decision to start walking.',
              'a lone traveller on a mountain road at sunrise, golden light, wide shot', 11),
        scene('Small steps feel slow, but they add up faster than you think.',
              'stone steps climbing a misty green hillside, soft morning light', 12, 'zoom-in'),
        scene('And one day you look back and see how far you have come.',
              'view from a high ridge looking down at a winding path and valley, dramatic clouds', 13, 'slide-left'),
        scene('So start today. Your future self will thank you.',
              'sunrise over a calm lake with mountains, hopeful warm colours', 14, 'fade'),
    ],
};
