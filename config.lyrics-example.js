/**
 * config.lyrics-example.js — lyric video / your-own-narration template
 *
 * audioSrc  : your song or voice recording (local path or URL)
 * lyricsText: the exact words sung/spoken in this scene
 * lyricsTiming: 'whisperx' → each word lights up when it's actually heard
 *   (Kaggle GPU aligner if connected, else local WhisperX, else estimate)
 *
 * Split a song into one scene per verse/chorus for the best accuracy,
 * using audio files cut to each section.
 */
module.exports = {
    output: { title: 'lyric-video', format: 'portrait', fps: 30, crf: 20,
              postProcess: { vignette: true, vignetteStrength: 0.4 } },
    defaults: { transition: 'fade' },
    scenes: [
        {
            audioSrc:     './audio/verse1.mp3',          // ← your file
            lyricsText:   'Replace this with the exact words of verse one',
            lyricsTiming: 'whisperx',
            lyricsWordsPerLine: 5,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0035', '#000'] },
                { type: 'particles', particleType: 'dust', rate: 15 },
                { type: 'waveform', vizStyle: 'bars', x: 80, y: 1500, width: 920, height: 120, bars: 48, color: '#ff3b5c' },
                { type: 'lyrics-line', position: 'middle', fontSize: 76, activeColor: '#ffdd00',
                  doneColor: '#ffffff', pendingColor: 'rgba(255,255,255,0.35)' },
            ],
        },
    ],
};
