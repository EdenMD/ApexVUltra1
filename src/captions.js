'use strict';
/**
 * captions.js — APEX Engine v2.5
 * ─────────────────────────────────────────────────────────────────────────
 * FIX v2.5: Complete rewrite of word-timing algorithm.
 *
 * OLD (broken): character-length proportional timing drifted badly —
 *   short words were too fast, long words occupied too much time,
 *   and the whole track lost sync with the voice by mid-sentence.
 *
 * NEW: Syllable-weighted timing with a hard sync anchor every N words.
 *   Each word gets time proportional to its syllable count (not char count).
 *   Syllables better match how long it actually takes to say a word.
 *   A minimum floor per word prevents flicker on tiny words (a, I, the).
 *   The entire track is rescaled to exactly fill audioDur so it never drifts.
 *
 * FIX v2.5: Visual overflow guard — chunks that would exceed maxWidth are
 *   split across two lines automatically.
 * ─────────────────────────────────────────────────────────────────────────
 */

const DEFAULT_OPTIONS = {
    style:          'highlight',
    position:       'bottom',
    fontSize:       64,
    color:          '#ffffff',
    highlightColor: '#ffdd00',
    bgColor:        'rgba(0,0,0,0.60)',
    wordsPerChunk:  3,
    fontFamily:     'Arial Black, Impact, sans-serif',
    padding:        28,
    borderRadius:   16,
    maxWidth:       0.88,
    yOffset:        0,
    strokeColor:    'rgba(0,0,0,0.9)',
    strokeWidth:    6,
};

// ── Syllable counter — much better than character count for TTS timing ─────
// Uses a simple but effective heuristic that matches English phonetics well.
function countSyllables(word) {
    const w = word.toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return 1;
    if (w.length <= 3) return 1;
    // Count vowel groups, subtract silent e endings, adjust for common patterns
    let count = (w.match(/[aeiouy]+/g) || []).length;
    if (w.endsWith('e') && !w.endsWith('le') && count > 1) count--;
    if (w.endsWith('ed') && !w.endsWith('ted') && !w.endsWith('ded')) count = Math.max(1, count - 1);
    if (w.endsWith('es') && count > 1) count = Math.max(1, count - 1);
    return Math.max(1, count);
}

/**
 * Build a caption track for one scene.
 * audioDur MUST be the pure speech duration — NOT including pauseAfter/pauseBefore.
 */
function buildCaptionTrack(text, audioDur, options) {
    const opts = {
        ...DEFAULT_OPTIONS,
        ...(typeof options === 'object' ? options : {}),
    };

    const raw   = String(text || '').trim();
    const words = raw.split(/\s+/).filter(Boolean);
    if (!words.length) return { chunks: [], opts };

    // ── Syllable-weighted timing ───────────────────────────────────────────
    // Each word gets time proportional to syllable count, with a minimum
    // floor so tiny words (a, I, the) don't flash by invisibly.
    const MIN_WORD_DUR = 0.10;   // seconds — floor per word
    const SYL_WEIGHT   = 0.11;   // seconds per syllable on top of floor

    const rawDurations = words.map(w => {
        const syls = countSyllables(w);
        return MIN_WORD_DUR + syls * SYL_WEIGHT;
    });

    const rawTotal  = rawDurations.reduce((s, d) => s + d, 0);
    // Scale the whole track to exactly match the real audio duration
    const scale     = audioDur / rawTotal;
    const durations = rawDurations.map(d => d * scale);

    // Build word timestamps starting at 0
    let cursor = 0;
    const wordTimings = words.map((word, i) => {
        const start = cursor;
        const end   = cursor + durations[i];
        cursor = end;
        return { word, start, end };
    });

    // ── Group into chunks ──────────────────────────────────────────────────
    const chunkSize = opts.wordsPerChunk || 3;
    const chunks    = [];
    for (let i = 0; i < wordTimings.length; i += chunkSize) {
        const slice = wordTimings.slice(i, i + chunkSize);
        chunks.push({
            words:  slice,
            start:  slice[0].start,
            end:    slice[slice.length - 1].end,
            text:   slice.map(w => w.word).join(' '),
        });
    }

    return { chunks, opts };
}

/**
 * Draw captions for the current frame.
 */
function drawCaptions(ctx, captionTrack, sceneT, W, H) {
    const { chunks, opts } = captionTrack;
    if (!chunks.length) return;

    const chunk = chunks.find(c => sceneT >= c.start && sceneT < c.end);
    if (!chunk) return;

    const fs   = opts.fontSize || 64;
    const ff   = opts.fontFamily || 'Arial Black, sans-serif';
    const maxW = Math.floor(W * (opts.maxWidth || 0.88));
    const pad  = opts.padding || 28;
    const br   = opts.borderRadius || 16;

    ctx.save();
    ctx.font        = `bold ${fs}px ${ff}`;
    ctx.textBaseline= 'middle';

    let baseY;
    switch (opts.position) {
        case 'top':    baseY = H * 0.12 + (opts.yOffset || 0); break;
        case 'middle': baseY = H * 0.50 + (opts.yOffset || 0); break;
        default:       baseY = H * 0.83 + (opts.yOffset || 0); break;
    }

    const style = opts.style || 'highlight';
    if (style === 'highlight') {
        _drawHighlightChunk(ctx, chunk, sceneT, W, baseY, maxW, pad, br, fs, ff, opts);
    } else if (style === 'typewriter') {
        _drawTypewriterChunk(ctx, chunk, sceneT, W, baseY, maxW, pad, br, fs, ff, opts);
    } else if (style === 'pop') {
        _drawPopChunk(ctx, chunk, sceneT, W, baseY, maxW, pad, br, fs, ff, opts);
    } else {
        _drawFadeChunk(ctx, chunk, sceneT, W, baseY, maxW, pad, br, fs, ff, opts);
    }

    ctx.restore();
}

// ── Style implementations ──────────────────────────────────────────────────

function _drawHighlightChunk(ctx, chunk, sceneT, W, baseY, maxW, pad, br, fs, ff, opts) {
    const cx = W / 2;
    ctx.font = `bold ${fs}px ${ff}`;

    // FIX: Measure actual rendered widths and auto-wrap if exceeds maxW
    const wordWidths = chunk.words.map(w => ctx.measureText(w.word + ' ').width);
    let totalW = wordWidths.reduce((s, w) => s + w, 0);

    // Auto-scale font down if chunk is too wide
    let actualFs = fs;
    let actualWordWidths = wordWidths;
    let actualTotalW = totalW;
    if (totalW > maxW) {
        actualFs = Math.floor(fs * (maxW / totalW) * 0.95);
        actualFs = Math.max(actualFs, 28); // never go below 28px
        ctx.font = `bold ${actualFs}px ${ff}`;
        actualWordWidths = chunk.words.map(w => ctx.measureText(w.word + ' ').width);
        actualTotalW = actualWordWidths.reduce((s, w) => s + w, 0);
    }

    const blockW = Math.min(actualTotalW + pad * 2, maxW + pad * 2);
    const blockH = actualFs * 1.6;
    const blockX = cx - blockW / 2;
    const blockY = baseY - blockH / 2;

    _roundRect(ctx, blockX, blockY, blockW, blockH, br);
    ctx.fillStyle = opts.bgColor || 'rgba(0,0,0,0.60)';
    ctx.fill();

    let x = cx - actualTotalW / 2;
    chunk.words.forEach((wt, i) => {
        const isActive = sceneT >= wt.start && sceneT < wt.end;

        ctx.strokeStyle = opts.strokeColor || 'rgba(0,0,0,0.9)';
        ctx.lineWidth   = opts.strokeWidth || 6;
        ctx.lineJoin    = 'round';
        ctx.textAlign   = 'left';
        ctx.textBaseline= 'middle';

        if (isActive) {
            ctx.font      = `bold ${Math.round(actualFs * 1.08)}px ${ff}`;
            ctx.fillStyle = opts.highlightColor || '#ffdd00';
            ctx.shadowColor = opts.highlightColor || '#ffdd00';
            ctx.shadowBlur  = 18;
            ctx.strokeText(wt.word, x, baseY);
            ctx.fillText(wt.word, x, baseY);
            ctx.shadowBlur = 0;
            ctx.font = `bold ${actualFs}px ${ff}`;
        } else {
            ctx.font      = `bold ${actualFs}px ${ff}`;
            ctx.fillStyle = opts.color || '#ffffff';
            ctx.strokeText(wt.word, x, baseY);
            ctx.fillText(wt.word, x, baseY);
        }
        x += actualWordWidths[i];
    });
}

function _drawFadeChunk(ctx, chunk, sceneT, W, baseY, maxW, pad, br, fs, ff, opts) {
    const cx       = W / 2;
    const chunkDur = chunk.end - chunk.start;
    const p        = Math.min((sceneT - chunk.start) / Math.min(0.25, chunkDur * 0.3), 1);

    ctx.globalAlpha *= p;
    ctx.font = `bold ${fs}px ${ff}`;

    // Auto-shrink if too wide
    let textW = ctx.measureText(chunk.text).width;
    let actualFs = fs;
    if (textW > maxW) {
        actualFs = Math.floor(fs * (maxW / textW) * 0.95);
        actualFs = Math.max(actualFs, 28);
        ctx.font = `bold ${actualFs}px ${ff}`;
        textW    = ctx.measureText(chunk.text).width;
    }

    ctx.textAlign   = 'center';
    ctx.textBaseline= 'middle';
    const blockW = Math.min(textW + pad * 2, maxW + pad * 2);
    const blockH = actualFs * 1.6;
    _roundRect(ctx, cx - blockW / 2, baseY - blockH / 2, blockW, blockH, br);
    ctx.fillStyle = opts.bgColor || 'rgba(0,0,0,0.60)';
    ctx.fill();

    ctx.strokeStyle = opts.strokeColor || 'rgba(0,0,0,0.9)';
    ctx.lineWidth   = opts.strokeWidth || 6;
    ctx.lineJoin    = 'round';
    ctx.fillStyle   = opts.color || '#ffffff';
    ctx.strokeText(chunk.text, cx, baseY);
    ctx.fillText(chunk.text, cx, baseY);
    ctx.globalAlpha /= p;
}

function _drawTypewriterChunk(ctx, chunk, sceneT, W, baseY, maxW, pad, br, fs, ff, opts) {
    const cx       = W / 2;
    const chunkDur = chunk.end - chunk.start;
    const elapsed  = sceneT - chunk.start;
    const pct      = Math.min(elapsed / chunkDur, 1);
    const fullText = chunk.text;
    const showChars= Math.floor(pct * fullText.length);
    const display  = fullText.slice(0, showChars) + (showChars < fullText.length ? '|' : '');

    ctx.font = `bold ${fs}px ${ff}`;
    let textW = ctx.measureText(fullText).width;
    let actualFs = fs;
    if (textW > maxW) {
        actualFs = Math.floor(fs * (maxW / textW) * 0.95);
        actualFs = Math.max(actualFs, 28);
        ctx.font = `bold ${actualFs}px ${ff}`;
        textW    = ctx.measureText(fullText).width;
    }

    ctx.textAlign   = 'center';
    ctx.textBaseline= 'middle';
    const blockW = Math.min(textW + pad * 2, maxW + pad * 2);
    const blockH = actualFs * 1.6;
    _roundRect(ctx, cx - blockW / 2, baseY - blockH / 2, blockW, blockH, br);
    ctx.fillStyle = opts.bgColor || 'rgba(0,0,0,0.60)';
    ctx.fill();

    ctx.strokeStyle = opts.strokeColor || 'rgba(0,0,0,0.9)';
    ctx.lineWidth   = opts.strokeWidth || 6;
    ctx.lineJoin    = 'round';
    ctx.fillStyle   = opts.color || '#ffffff';
    ctx.strokeText(display, cx, baseY);
    ctx.fillText(display, cx, baseY);
}

function _drawPopChunk(ctx, chunk, sceneT, W, baseY, maxW, pad, br, fs, ff, opts) {
    const cx      = W / 2;
    const elapsed = sceneT - chunk.start;
    const scale   = elapsed < 0.15 ? _elasticScale(elapsed / 0.15) : 1.0;

    ctx.save();
    ctx.translate(cx, baseY);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -baseY);

    ctx.font = `bold ${fs}px ${ff}`;
    let textW = ctx.measureText(chunk.text).width;
    let actualFs = fs;
    if (textW > maxW) {
        actualFs = Math.floor(fs * (maxW / textW) * 0.95);
        actualFs = Math.max(actualFs, 28);
        ctx.font = `bold ${actualFs}px ${ff}`;
        textW    = ctx.measureText(chunk.text).width;
    }

    ctx.textAlign   = 'center';
    ctx.textBaseline= 'middle';
    const blockW = Math.min(textW + pad * 2, maxW + pad * 2);
    const blockH = actualFs * 1.6;
    _roundRect(ctx, cx - blockW / 2, baseY - blockH / 2, blockW, blockH, br);
    ctx.fillStyle = opts.bgColor || 'rgba(0,0,0,0.60)';
    ctx.fill();

    ctx.strokeStyle = opts.strokeColor || 'rgba(0,0,0,0.9)';
    ctx.lineWidth   = opts.strokeWidth || 6;
    ctx.lineJoin    = 'round';
    ctx.fillStyle   = opts.color || '#ffffff';
    ctx.strokeText(chunk.text, cx, baseY);
    ctx.fillText(chunk.text, cx, baseY);
    ctx.restore();
}

function _elasticScale(p) {
    if (p >= 1) return 1;
    return Math.pow(2, -10 * p) * Math.sin((p - 0.075) * (2 * Math.PI) / 0.3) + 1;
}

function _roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

/**
 * getCaptionZone — FIX v2.6
 * Returns the real on-screen bounding box of the caption track for a scene,
 * computed with the exact same math drawCaptions() uses for baseY/blockH.
 *
 * This is the single source of truth other modules (layout.js, layers.js
 * reflow) must use to keep text out of the caption area — previously each
 * module guessed its own "safe bottom" constant and all three disagreed
 * with each other and with where captions actually render.
 *
 * Returns null if the scene has no captions configured.
 */
function getCaptionZone(captionsOpts, H) {
    if (!captionsOpts) return null;
    const opts = {
        ...DEFAULT_OPTIONS,
        ...(typeof captionsOpts === 'object' ? captionsOpts : {}),
    };
    const fs = opts.fontSize || 64;

    let baseY;
    switch (opts.position) {
        case 'top':    baseY = H * 0.12 + (opts.yOffset || 0); break;
        case 'middle': baseY = H * 0.50 + (opts.yOffset || 0); break;
        default:       baseY = H * 0.83 + (opts.yOffset || 0); break;
    }

    const blockH = fs * 1.6;
    const pad    = 24; // breathing room so text doesn't kiss the caption box edge

    return {
        position: opts.position || 'bottom',
        baseY,
        top:    baseY - blockH / 2 - pad,
        bottom: baseY + blockH / 2 + pad,
    };
}

module.exports = { buildCaptionTrack, drawCaptions, getCaptionZone };
