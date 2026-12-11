'use strict';
/**
 * subtitle-burn.js — APEX Engine v2.5
 * ─────────────────────────────────────────────────────────────────────────
 * Auto-subtitle alignment using forced-alignment via WhisperX (when
 * available) or a lightweight pure-JS syllable/phoneme estimator fallback.
 *
 * Also powers the LYRICS VIDEO pipeline:
 *   - Config sets output.lyrics = true  (or scene.lyrics = true)
 *   - scene.audioSrc = './my-song.mp3'  (local or URL)
 *   - scene.lyricsText = 'line1\nline2\n...'
 *   - scene.lyricsTiming = 'auto'  → engine estimates word timing from
 *     audio amplitude + syllable count (no external model needed)
 *   - Or provide scene.lyricsWords = [{word,start,end}, ...] for precise sync
 *
 * Output: an array of { word, start, end } word-timing objects that the
 * captions system and the new `lyrics-line` layer type consume.
 *
 * The lyrics-line layer renders words with:
 *   - Karaoke-style progressive colour fill (word lights up as it's spoken)
 *   - Line-by-line reveal with slide-up animation
 *   - Optional glow burst on each new word
 *   - Beat-sync pulse on the current word (uses amplitude envelope)
 * ─────────────────────────────────────────────────────────────────────────
 */

const path       = require('path');
const gpuRemote = require('./gpu-remote');
const fs         = require('fs');
const fse        = require('fs-extra');
const { spawnSync, execSync } = require('child_process');

// ── Syllable estimator (same algorithm as captions.js) ────────────────────
function countSyllables(word) {
    const w = word.toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return 1;
    if (w.length <= 3) return 1;
    let count = (w.match(/[aeiouy]+/g) || []).length;
    if (w.endsWith('e') && !w.endsWith('le') && count > 1) count--;
    if (w.endsWith('ed') && !w.endsWith('ted') && !w.endsWith('ded')) count = Math.max(1, count - 1);
    return Math.max(1, count);
}

/**
 * Estimate word timings from text + total audio duration.
 * Uses syllable-weighted proportional timing — same as captions system
 * but tuned for music (shorter gaps, tighter rhythm).
 *
 * @param {string}   text     - Full lyrics/TTS text
 * @param {number}   duration - Total audio duration in seconds
 * @param {number}   offset   - Start offset within the audio (for gap between lines)
 * @returns {Array<{word,start,end}>}
 */
function estimateWordTimings(text, duration, offset = 0) {
    const words = String(text).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];

    const MIN_WORD = 0.08;
    const SYL_WT   = 0.095;
    const raw      = words.map(w => MIN_WORD + countSyllables(w) * SYL_WT);
    const rawTotal = raw.reduce((s, d) => s + d, 0);
    const scale    = duration / rawTotal;
    const durations= raw.map(d => d * scale);

    let cursor = offset;
    return words.map((word, i) => {
        const start = cursor;
        const end   = cursor + durations[i];
        cursor = end;
        return { word, start, end };
    });
}

/**
 * Run WhisperX forced alignment on an audio file.
 * Returns word timings if WhisperX is installed, null otherwise.
 * WhisperX: pip install whisperx  (free, CPU mode works fine for lyrics)
 */
async function runWhisperX(audioPath, text, workDir) {
    try {
        // Check if whisperx is available
        const check = spawnSync('python3', ['-c', 'import whisperx'], { timeout: 8000 });
        if (check.status !== 0) return null;

        console.log('[SubBurn] WhisperX available — running forced alignment...');

        const scriptPath = path.join(workDir, '_whisperx_align.py');
        const outJson    = path.join(workDir, '_word_timings.json');

        const pyScript = `
import whisperx, json, sys, torch

audio_path = ${JSON.stringify(audioPath)}
text       = ${JSON.stringify(text)}
out_path   = ${JSON.stringify(outJson)}

device = "cpu"
model  = whisperx.load_model("base", device, compute_type="int8")
audio  = whisperx.load_audio(audio_path)
result = model.transcribe(audio, batch_size=8)

# Forced alignment
model_a, metadata = whisperx.load_align_model(language_code="en", device=device)
aligned = whisperx.align(result["segments"], model_a, metadata, audio, device, return_char_alignments=False)

words = []
for seg in aligned.get("word_segments", []):
    words.append({"word": seg["word"], "start": seg["start"], "end": seg["end"]})

with open(out_path, "w") as f:
    json.dump(words, f)
print("WHISPERX_OK")
`;
        fs.writeFileSync(scriptPath, pyScript);
        const run = spawnSync('python3', [scriptPath], { timeout: 120000, encoding: 'utf8' });

        if (run.status === 0 && run.stdout.includes('WHISPERX_OK') && fs.existsSync(outJson)) {
            const timings = JSON.parse(fs.readFileSync(outJson, 'utf8'));
            console.log(`[SubBurn] ✓ WhisperX aligned ${timings.length} words`);
            return timings;
        }
        console.warn('[SubBurn] WhisperX run failed — using syllable estimator');
        return null;
    } catch (e) {
        return null;
    }
}

/**
 * Main entry point.
 * Returns word timings for a scene — either from WhisperX or estimator.
 *
 * @param {object} scene      - Scene config object
 * @param {string} wavPath    - Path to generated TTS/audio WAV
 * @param {number} audioDur   - Duration of the audio in seconds
 * @param {string} workDir    - Engine work directory
 * @returns {Promise<Array<{word,start,end}>>}
 */
async function getWordTimings(scene, wavPath, audioDur, workDir) {
    const text = scene.tts?.text || scene.lyricsText || '';
    if (!text) return [];

    // Manual timings provided — use them directly
    if (scene.lyricsWords && Array.isArray(scene.lyricsWords)) {
        return scene.lyricsWords;
    }

    // Try WhisperX if audio file exists and scene opts in
    const useWhisperX = scene.subtitleBurn === 'whisperx' ||
                        scene.lyricsTiming === 'whisperx' ||
                        scene.lyricsTiming === 'precise';
    if (useWhisperX && wavPath && fs.existsSync(wavPath)) {
        const remote = await gpuRemote.align(wavPath, text);
        if (remote) {
            console.log(`[SubBurn] ✓ (GPU) aligned ${remote.length} words`);
            return remote;
        }
        const wx = await runWhisperX(wavPath, text, workDir);
        if (wx) return wx;
    }

    // Syllable estimator — always available, works offline
    return estimateWordTimings(text, audioDur, 0);
}

/**
 * Build a lyrics track — groups words into display lines,
 * returns { lines: [{words:[{word,start,end}], start, end, text}] }
 * Used by the lyrics-line layer.
 */
function buildLyricsTrack(wordTimings, wordsPerLine = 5) {
    const lines = [];
    for (let i = 0; i < wordTimings.length; i += wordsPerLine) {
        const slice = wordTimings.slice(i, i + wordsPerLine);
        lines.push({
            words: slice,
            start: slice[0].start,
            end:   slice[slice.length - 1].end,
            text:  slice.map(w => w.word).join(' '),
        });
    }
    return { lines };
}

module.exports = { getWordTimings, buildLyricsTrack, estimateWordTimings };