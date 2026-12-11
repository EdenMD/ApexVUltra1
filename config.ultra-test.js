/**
 * config.ultra-test.js — ApexVUltra1 full-engine smoke test
 *
 * Works with NO secrets and NO Kaggle. Every feature has a fallback:
 *   Kokoro TTS (CPU) · Pollinations/remote-GPU AI image · WhisperX/estimator
 *   word timing · beat generator · HTML recording (plain + audio-synced) ·
 *   parallel render workers · captions · transitions · post-processing.
 *
 * Run:  gh workflow run "Generate Video" -f config=config.ultra-test.js
 * Expect ~45–60s of video. Check the log for [GPU], [HTMLRec], [Worker N].
 */

module.exports = {
    output: {
        title:  'apex-ultra-test',
        format: 'portrait',
        fps:    30,
        crf:    23,
        beat: { bpm: 100, bars: 8, genre: 'lofi', key: 'Amin', vol: 0.22 },
        postProcess: { vignette: true, vignetteStrength: 0.35 },
    },

    defaults: {
        voice:      'am_adam',
        emotion:    'neutral',
        transition: 'fade',
    },

    scenes: [
        // 1 ── Title: gradient, text animations, neon, particles, captions
        {
            transition: 'zoom-in', transitionDuration: 0.5,
            tts: { text: 'Welcome to the Apex Ultra test. Every part of the engine runs in this one video.', emotion: 'excited' },
            captions: { style: 'highlight', position: 'bottom', fontSize: 60, color: '#ffffff',
                        highlightColor: '#ffdd00', bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88 },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0035', '#0d0020', '#000'], vignette: true },
                { type: 'particles', particleType: 'stars', rate: 20 },
                { type: 'neon-text', text: 'APEX ULTRA', x: 540, y: 700, fontSize: 120 },
                { type: 'text', text: 'Full engine test', x: 540, y: 860, fontSize: 52,
                  color: 'rgba(255,255,255,0.85)', animation: 'fade', startT: 0.4, animDur: 0.5 },
            ],
        },

        // 2 ── Stick man world: sky, weather, props, two characters, lip-sync
        {
            transition: 'slide-left', transitionDuration: 0.5,
            tts: { text: 'Here are the stick men. They walk, talk, and react, with mouths synced to the voice.', voice: 'af_heart' },
            layers: [
                { type: 'gradient', gradientType: 'linear', colors: ['#87CEEB', '#e0f4ff'], angle: 180 },
                { type: 'weather', effect: 'clouds', density: 0.4, speed: 0.3 },
                { type: 'scene-prop', propType: 'building', x: 150, y: 1520, scale: 0.9 },
                { type: 'scene-prop', propType: 'tree',     x: 950, y: 1520 },
                { type: 'scene-prop', propType: 'road',     x: 540, y: 1620, length: 1080, scroll: true },
                {
                    type: 'stickman',
                    characters: [
                        { id: 'alex', x: 300, y: 1500, skin: 'light', outfit: { shirt: '#3a7bd5', pants: '#1a1a2e' },
                          action: { type: 'walk', style: 1, from: { x: 120 }, to: { x: 340 }, startAt: 0, duration: 2 },
                          expression: 'talking', gesture: 'wave-right', lipSync: true, name: 'Alex',
                          speechBubble: { text: 'Hey!', type: 'speech', startAt: 0.5, duration: 2 } },
                        { id: 'sam', x: 760, y: 1500, skin: 'brown', outfit: { shirt: '#e63', pants: '#222' },
                          action: { type: 'idle' }, expression: 'happy', gesture: 'thumbsup', name: 'Sam' },
                    ],
                },
            ],
        },

        // 3 ── Weather + dance + run
        {
            transition: 'iris', transitionDuration: 0.5,
            tts: { text: 'Weather effects and motion. Rain falls while one character dances.' },
            layers: [
                { type: 'gradient', gradientType: 'linear', colors: ['#2b3a55', '#0f1626'], angle: 180 },
                { type: 'weather', effect: 'rain', intensity: 0.7, wind: 0.3, color: '#88aaff' },
                { type: 'scene-prop', propType: 'lamp',  x: 850, y: 1500 },
                { type: 'scene-prop', propType: 'bench', x: 540, y: 1500 },
                { type: 'stickman', x: 400, y: 1500, skin: 'medium', expression: 'excited',
                  action: { type: 'dance', style: 'floss', startAt: 0, duration: 4, loop: true } },
            ],
        },

        // 4 ── Data: stat counter, bar chart, progress ring
        {
            transition: 'wipe-up', transitionDuration: 0.4,
            tts: { text: 'Data layers. Counters, charts, and progress rings animate on their own.' },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0010', '#000'] },
                { type: 'stat-counter', value: 92, suffix: '%', label: 'engine coverage', x: 540, y: 420, fontSize: 110 },
                { type: 'chart', chartType: 'bar', x: 90, y: 700, width: 900, height: 500,
                  data: [{ label: 'TTS', value: 40 }, { label: 'Images', value: 65 }, { label: 'Render', value: 90 }, { label: 'Encode', value: 55 }] },
                { type: 'progress-ring', cx: 540, cy: 1500, radius: 160, thickness: 26, value: 0.8, color: '#4ecdc4' },
            ],
        },

        // 5 ── AI image (remote GPU if connected, else Pollinations) with Ken Burns
        {
            transition: 'fade', transitionDuration: 0.5,
            tts: { text: 'An AI generated image, slowly zooming in. With Kaggle connected this comes from your own GPU model.' },
            layers: [
                { type: 'ai-image', prompt: 'ancient city at golden hour, epic wide shot, dramatic clouds',
                  style: 'cinematic', genWidth: 768, genHeight: 1344, seed: 42,
                  x: 0, y: 0, width: 1080, height: 1920, fit: 'cover', kenBurns: 'zoom-in', kenBurnsAmount: 0.12 },
                { type: 'gradient', gradientType: 'linear', colors: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.6)'], angle: 180 },
            ],
        },

        // 6 ── Social mockups: chat, notification, quote
        {
            transition: 'glitch', transitionDuration: 0.4,
            tts: { text: 'Social style layers. A fake chat, a notification, and a quote card.' },
            layers: [
                { type: 'gradient', gradientType: 'linear', colors: ['#111', '#222'], angle: 180 },
                { type: 'fake-chat', x: 60, y: 200, width: 960, fontSize: 36,
                  messages: [
                      { from: 'left',  text: 'Did the render finish?', delay: 0.2 },
                      { from: 'right', text: 'Yes, in parallel!',      delay: 1.0, typing: true },
                  ] },
                { type: 'notification-card', x: 540, y: 1000, width: 860, title: '🔔 Render complete', text: 'apex-ultra-test.mp4 is ready' },
                { type: 'quote-card', text: '"Speed is a feature."', x: 540, y: 1450, width: 920, fontSize: 44,
                  accentColor: '#ff3b5c', showCard: true, showLines: true },
            ],
        },

        // 7 ── Avatar + waveform (amplitude-driven)
        {
            transition: 'zoom-out', transitionDuration: 0.5,
            tts: { text: 'The avatar talks with the voice, and the waveform reacts to every word.', voice: 'af_heart', emotion: 'happy' },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#001a2e', '#000'] },
                { type: 'avatar', x: 540, y: 1000, size: 280, style: 'cartoon', skinTone: '#FDBCB4',
                  hairColor: '#2c1810', hairStyle: 'short', eyeColor: '#4a90d9', accentColor: '#ff3b5c',
                  clothesColor: '#1a1a2e', expression: 'happy', name: 'Apex', motion: 'enter-center' },
                { type: 'waveform', vizStyle: 'bars', x: 80, y: 1600, width: 920, height: 100, bars: 40, color: '#4ecdc4' },
            ],
        },

        // 7b ── Chatterbox: expressive voice (needs Kaggle; otherwise Kokoro reads it)
        //      Add voiceSample: './voices/me.wav' (10–20s clean clip) to clone a voice.
        {
            transition: 'fade', transitionDuration: 0.4,
            tts: { text: 'This line uses Chatterbox. It sounds more human, with real emotion in the delivery.',
                   engine: 'chatterbox', exaggeration: 0.6, cfgWeight: 0.45 },
            captions: { style: 'highlight', position: 'bottom', fontSize: 60, color: '#ffffff',
                        highlightColor: '#4ecdc4', bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88 },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#002020', '#000'] },
                { type: 'neon-text', text: 'CHATTERBOX', x: 540, y: 800, fontSize: 110 },
                { type: 'waveform', vizStyle: 'bars', x: 80, y: 1100, width: 920, height: 120, bars: 48, color: '#4ecdc4' },
            ],
        },

        // 8 ── Precise word timing (WhisperX / GPU align / estimator) + lyrics line
        {
            transition: 'split-v', transitionDuration: 0.5,
            lyricsTiming: 'whisperx',
            tts: { text: 'Word timing test. Each word lights up exactly when it is spoken.' },
            layers: [
                { type: 'gradient', gradientType: 'linear', colors: ['#200020', '#000'], angle: 180 },
                { type: 'lyrics-line', position: 'middle', fontSize: 72, activeColor: '#ffdd00',
                  doneColor: '#ffffff', pendingColor: 'rgba(255,255,255,0.35)' },
            ],
        },

        // 9 ── Plain HTML recording (Puppeteer, parallel pool)
        {
            transition: 'fade', transitionDuration: 0.5,
            tts: { text: 'Plain HTML recording. Chrome captures this page frame by frame.' },
            layers: [
                { type: 'html-record', src: './animations/dna_break.html', duration: 4.0, fps: 30,
                  viewport: { width: 1080, height: 1920 }, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
            ],
        },

        // 10 ── Audio-synced HTML recording (beats, words, amplitude)
        {
            transition: 'fade', transitionDuration: 0.5,
            tts: { text: 'Audio synced recording. The orb pulses on every beat. That completes the test.', emotion: 'excited' },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#060010', '#000'] },
                { type: 'html-record', src: './animations/audiosync_orb.html', audioSync: true, duration: 6.0, fps: 30,
                  viewport: { width: 1080, height: 700 }, x: 0, y: 500, width: 1080, height: 700, fit: 'cover',
                  waitFor: '#ready-flag', waitMs: 200 },
            ],
        },
    ],
};
