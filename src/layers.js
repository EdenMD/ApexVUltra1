'use strict';
const { drawHTMLRecord } = require('./html-record');
'use strict';
/**
 * layers.js — APEX Video Engine v2.0
 *
 * Layer types:
 *   ORIGINAL: background | gradient | image | text | kinetic-text | shape |
 *             waveform | chart | mockup | countdown | progress-bar |
 *             divider | overlay | grid | scanlines
 *
 *   NEW v2.1: stat-counter | ticker | meter | list-reveal |
 *             comparison | quote-card
 */

const { ease, clamp, lerp, tween, progress } = require('./easing');
const { hasLayout } = require('./layout');
const { getCaptionZone } = require('./captions');

// ── Extended visual types (v2.2) ───────────────────────────────────────────
// Loaded lazily so layers.js stays self-contained; extra types dispatched below.
let _extra = null;
function getExtra() {
    if (!_extra) _extra = require('./layers-extra');
    return _extra;
}
// NEW v2.6: svg-draw + stickman/scene-prop, same lazy-load pattern.
let _svgDraw = null;
function getSvgDraw() {
    if (!_svgDraw) _svgDraw = require('./svg-draw');
    return _svgDraw;
}
let _stickman = null;
function getStickman() {
    if (!_stickman) _stickman = require('./stickman');
    return _stickman;
}
const path = require('path');
const fs   = require('fs');

// ── Image cache ─────────────────────────────────────────────────────────────
const imgCache = new Map();
async function getCachedImage(loadImage, src) {
    if (imgCache.has(src)) {
        const e = imgCache.get(src);
        if (e && typeof e.width === 'number') return e;
        return await e;
    }
    const p = loadImage(src).then(img => { imgCache.set(src, img); return img; })
                            .catch(err => { imgCache.delete(src); throw err; });
    imgCache.set(src, p);
    return await p;
}

// ══════════════════════════════════════════════════════════════════════════
// ADVANCED REFLOW SYSTEM v2.0
// ══════════════════════════════════════════════════════════════════════════
/**
 * Goals:
 *   1. No text layer ever overflows the safe canvas zone
 *   2. No two content layers ever visually collide
 *   3. Text that is too wide is scaled down — never clipped
 *   4. split-screen text respects its column boundaries
 *   5. stat-counter + labels stay together as a unit
 *   6. list-reveal items never bleed below the caption zone
 *   7. comparison bars auto-shrink if total height exceeds available space
 *   8. Every mutation is stored on the layer object so it runs ONCE
 *
 * Zone definitions (portrait 1080×1920):
 *   SAFE_TOP      = 140    — above this: series badge / hookLayer only
 *   SAFE_BOTTOM   = 1620   — below this: caption track lives (±260px)
 *   CAPTION_TOP   = 1640   — hard caption start
 *   SAFE_LEFT     = 40     — min left margin
 *   SAFE_RIGHT    = 1040   — max right edge
 *   SAFE_WIDTH    = 1000   — usable width
 *   CENTRE_X      = 540
 *
 * Layer types that participate in reflow:
 *   content  : text, kinetic-text, stat-counter, quote-card
 *   compound : list-reveal, comparison (manage their own children)
 *   contained: split-screen (reflows each side independently)
 *   exempt   : gradient, overlay, image, html-record, progress-bar,
 *              audio-reactive-border, waveform, background
 *              (these are intentional full-frame elements)
 */

const SAFE_TOP     = 140;
const SAFE_BOTTOM  = 1620;
const SAFE_LEFT    = 40;
const SAFE_RIGHT   = 1040;
const SAFE_WIDTH   = SAFE_RIGHT - SAFE_LEFT;   // 1000px
// FIX v2.6: CAPTION_TOP used to be a hardcoded 1640 constant that was never
// actually referenced anywhere — dead code from an earlier, unfinished fix.
// The real caption box is now computed per-scene from the scene's actual
// caption config via getCaptionZone() (see reflowLayers below), because
// captions can be 'top'/'middle'/'bottom', custom fontSize, or yOffset —
// no single constant can represent that correctly.
const GAP_MIN      = 28;   // minimum vertical gap between any two content layers
const MIN_FONT      = 30;  // readable floor — was 18, unreadable on a phone screen
const MIN_FONT_HARD  = 18;  // absolute last-resort floor, only after widening + MIN_FONT fail
const _reflowCache = new WeakMap();

// Layer types that are full-frame backgrounds — exempt from reflow
const EXEMPT_TYPES = new Set([
    'gradient','overlay','background','image','image-sequence',
    'html-record','waveform','audio-reactive-border','scanlines','grid',
    'progress-bar','divider','ticker','giphy',
    'svg-draw','stickman','scene-prop',   // NEW v2.6 — not text-flow content
    'weather','asset-3d',                 // NEW v2.7 — weather + 3D assets
]);

// Layer types that participate as single content blocks
const CONTENT_TYPES = new Set(['text','kinetic-text','stat-counter','quote-card']);

// Layer types that manage their own internal layout
const COMPOUND_TYPES = new Set(['list-reveal','comparison','split-screen','countdown-reveal','poll-card','fake-chat','phone-mockup']);

// ── Measurement context — reused across calls ──────────────────────────────
let _mc = null;
function getMC() {
    if (!_mc) {
        const { createCanvas } = require('canvas');
        _mc = createCanvas(1080, 1920).getContext('2d');
    }
    return _mc;
}

// ── Measure the true bounding box of a text/stat layer ────────────────────
function measureLayer(l, W, H) {
    const mc  = getMC();
    const x   = l.x ?? W / 2;
    const y   = l.y ?? H / 2;

    if (l.type === 'stat-counter') {
        // stat-counter is: big number + label below + sublabel above
        const fs   = l.fontSize ?? 140;
        const lfs  = l.labelFontSize ?? 42;
        const top  = y - fs * 0.72 - (l.sublabel ? lfs * 1.1 : 0);
        const bot  = y + fs * 0.72 + (l.label    ? lfs * 1.4 : 0);
        mc.font    = `bold ${fs}px ${l.fontFamily ?? 'Impact'}`;
        const prefix = l.prefix ?? '', suffix = l.suffix ?? '';
        const str  = `${prefix}${l.value ?? 0}${suffix}`;
        const tw   = mc.measureText(str).width;
        return { top, bottom: bot, left: x - tw/2, right: x + tw/2, w: tw, h: bot - top };
    }

    // text / kinetic-text
    const fs   = l.fontSize ?? 60;
    const ff   = l.fontFamily ?? 'Arial Black';
    const maxW = Math.min(l.maxWidth ?? W * 0.88, SAFE_WIDTH);
    const lh   = (l.lineHeight ?? 1.2) * fs;
    mc.font    = `bold ${fs}px ${ff}`;

    const segs  = String(l.text ?? '').split('\n');
    const lines = [];
    for (const seg of segs) {
        const words = seg.split(/\s+/).filter(Boolean);
        if (!words.length) { lines.push(''); continue; }
        let line = '';
        for (const w of words) {
            const test = line ? line + ' ' + w : w;
            if (mc.measureText(test).width > maxW && line) {
                lines.push(line); line = w;
            } else { line = test; }
        }
        if (line) lines.push(line);
    }

    const th   = lines.length * lh;
    const maxLineW = Math.max(...lines.map(ln => mc.measureText(ln).width), 1);
    const align = l.align ?? 'center';
    let left, right;
    if (align === 'center') { left = x - maxLineW/2; right = x + maxLineW/2; }
    else if (align === 'left') { left = x; right = x + maxLineW; }
    else { left = x - maxLineW; right = x; }

    return {
        top:    y - th / 2,
        bottom: y + th / 2,
        left:   Math.max(SAFE_LEFT, left),
        right:  Math.min(SAFE_RIGHT, right),
        w:      maxLineW,
        h:      th,
        lines,
    };
}

// ── Shrink a text layer until it fits within maxW and maxH ────────────────
// FIX: widen first (rewrap into a wider column costs nothing visually and
// often avoids shrinking entirely), then binary-search down to the readable
// floor (MIN_FONT), and only fall through to MIN_FONT_HARD if that still
// doesn't fit — instead of the old behaviour which jumped straight to an
// 18px floor any time vertical repositioning alone wasn't enough.
function shrinkToFit(l, W, maxW, maxH, boundsW) {
    const mc  = getMC();
    const fs0 = l.fontSize   ?? 60;
    const ff  = l.fontFamily ?? 'Arial Black';
    const lh0 = l.lineHeight ?? 1.2;

    function fitsAt(fs, w, lh) {
        mc.font    = `bold ${fs}px ${ff}`;
        const segs = String(l.text ?? '').split('\n');
        const lines = [];
        for (const seg of segs) {
            const words = seg.split(/\s+/).filter(Boolean);
            if (!words.length) { lines.push(''); continue; }
            let line = '';
            for (const word of words) {
                const test = line ? line + ' ' + word : word;
                if (mc.measureText(test).width > w && line) { lines.push(line); line = word; }
                else { line = test; }
            }
            if (line) lines.push(line);
        }
        const totalH = lines.length * (lh * fs);
        const maxLW  = Math.max(...lines.map(ln => mc.measureText(ln).width), 1);
        return maxLW <= w && totalH <= maxH;
    }

    // Step 1: widen toward the true safe width — NOT an arbitrary multiplier
    // of the current box, the actual usable column (SAFE_WIDTH, or narrower
    // if the caller passed a tighter boundsW). Most layers already default
    // to ~88% of SAFE_WIDTH, so this typically recovers only a modest amount
    // — real headroom comes from step 2 below.
    const wideW = Math.min(boundsW ?? SAFE_WIDTH, SAFE_WIDTH);
    if (wideW > maxW && fitsAt(fs0, wideW, lh0)) {
        l.maxWidth = wideW;
        return fs0;
    }
    const useW = Math.max(maxW, wideW);

    // Step 2: tighten line-height before touching font size at all. Going
    // from the 1.2 default down to 1.0 recovers ~15% of vertical space for
    // a multi-line block with zero perceptible quality loss — cheaper than
    // shrinking the font and should be tried first.
    const tightLH = Math.max(1.0, lh0 - 0.2);
    if (tightLH < lh0 && fitsAt(fs0, useW, tightLH)) {
        l.maxWidth   = useW;
        l.lineHeight = tightLH;
        return fs0;
    }

    // Step 3: binary-search the largest font size >= MIN_FONT (readable
    // floor), using whatever width/line-height headroom steps 1-2 bought.
    let lo = MIN_FONT, hi = fs0, best = null;
    for (let iter = 0; iter < 14; iter++) {
        const mid = Math.floor((lo + hi) / 2);
        if (fitsAt(mid, useW, tightLH)) { best = mid; lo = mid + 1; }
        else { hi = mid - 1; }
    }
    if (best !== null) {
        l.maxWidth   = useW;
        l.lineHeight = tightLH;
        return best;
    }

    // Step 4: last resort — the hard floor, rather than clipping content.
    l.maxWidth   = useW;
    l.lineHeight = tightLH;
    return MIN_FONT_HARD;
}

// ── Main reflow pass ───────────────────────────────────────────────────────
// FIX v2.6: now takes `scene` so it can compute the REAL caption box for
// this specific scene (position/fontSize/yOffset can all differ scene to
// scene) instead of using a guessed constant that disagreed with where
// captions actually render.
function reflowLayers(layers, W, H, scene) {
    if (!layers || !layers.length) return;

    const capZone = scene?.captions ? getCaptionZone(scene.captions, H) : null;
    let effSafeTop    = SAFE_TOP;
    let effSafeBottom = SAFE_BOTTOM;
    if (capZone) {
        if (capZone.position === 'top') {
            effSafeTop    = Math.max(SAFE_TOP, capZone.bottom);
        } else {
            // 'bottom' (default) and 'middle' both eat into the lower frame
            effSafeBottom = Math.min(SAFE_BOTTOM, capZone.top);
        }
    }

    // ── Pass 0: Width + compound reflow
    // Run before any position changes so measurements are based on correct font sizes.
    for (const l of layers) {
        if (EXEMPT_TYPES.has(l.type)) continue;

        if (CONTENT_TYPES.has(l.type)) {
            const availW = Math.min(l.maxWidth ?? SAFE_WIDTH, SAFE_WIDTH);
            if ((l.maxWidth ?? 0) > SAFE_WIDTH) l.maxWidth = SAFE_WIDTH;
            const mc = getMC();
            mc.font  = `bold ${l.fontSize ?? 60}px ${l.fontFamily ?? 'Arial Black'}`;
            const allWords = String(l.text ?? '').split(/\s+/).filter(Boolean);
            const maxWordW = allWords.length
                ? Math.max(...allWords.map(w => mc.measureText(w).width)) : 0;
            if (maxWordW > availW * 0.95) {
                l.fontSize = shrinkToFit(l, W, availW * 0.92, H * 0.55);
            }
        }

        if (COMPOUND_TYPES.has(l.type)) reflowCompound(l, W, H, effSafeBottom);
    }

    // ── Pass 1: Build obstacle list
    // hookLayers are fixed obstacles — they block others but don't move themselves.
    // All other content layers are movers.
    // enterAt/exitAt windows are respected: two layers that never co-exist in time
    // do NOT count as collisions.
    function timeOverlap(a, b, sceneDur) {
        const aIn  = a.enterAt ?? 0,       aOut = a.exitAt  ?? sceneDur;
        const bIn  = b.enterAt ?? 0,       bOut = b.exitAt  ?? sceneDur;
        return aIn < bOut && bIn < aOut;
    }
    const sceneDur = 9999; // conservative — reflow runs once at scene prep

    const obstacles = layers
        .filter(l => CONTENT_TYPES.has(l.type) && l.hookLayer)
        .map(l => ({ ...measureLayer(l, W, H), layer: l, fixed: true }));

    const movers = layers
        .filter(l => CONTENT_TYPES.has(l.type) && !l.hookLayer && !l.noReflow)
        .sort((a, b) => (a.y ?? H/2) - (b.y ?? H/2));

    // ── Pass 2: Iterative collision resolution
    // Run up to MAX_SWEEPS sweeps until no layer moves more than 1px.
    // Each sweep processes movers top-to-bottom, checking against all
    // already-resolved layers (obstacles + earlier movers with live positions).
    const MAX_SWEEPS = 6;
    const resolved   = [...obstacles]; // grows as each mover is placed

    for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
        let anyMoved = false;

        for (const l of movers) {
            let box = measureLayer(l, W, H);

            // Check against every resolved layer
            for (const r of resolved) {
                // Time overlap check — skip if they never co-exist on screen
                if (!timeOverlap(l, r.layer, sceneDur)) continue;

                // Horizontal overlap — skip if clearly side-by-side
                const hOverlap = box.left < r.right + 4 && box.right > r.left - 4;
                if (!hOverlap) continue;

                // Vertical collision — push current layer down
                if (box.top < r.bottom + GAP_MIN) {
                    const shift = (r.bottom + GAP_MIN) - box.top;
                    if (shift > 0.5) {
                        l.y = (l.y ?? H / 2) + shift;
                        box = measureLayer(l, W, H);
                        anyMoved = true;
                    }
                }
            }

            // Sub-pass: overflow below safe zone.
            // FIX v2.6: reposition UP first (using the real per-scene caption
            // boundary), and only shrink the font as a last resort when there
            // truly isn't room — the old code shrunk first using a guessed
            // constant, which is why text could collapse to near-unreadable
            // size even when there was plenty of headroom above it.
            if (box.bottom > effSafeBottom) {
                const overflow = box.bottom - effSafeBottom;
                const wouldBeTop = box.top - overflow;

                if (wouldBeTop >= effSafeTop) {
                    // Enough headroom — just slide it up, no shrink needed.
                    l.y = (l.y ?? H / 2) - overflow;
                    box = measureLayer(l, W, H);
                    anyMoved = true;
                } else {
                    // Move up as far as the safe top allows, THEN shrink only
                    // whatever overflow remains.
                    l.y = (l.y ?? H / 2) + (effSafeTop - box.top);
                    box = measureLayer(l, W, H);
                    if (box.bottom > effSafeBottom) {
                        const availH = Math.max(40, effSafeBottom - box.top);
                        const availW = Math.min(l.maxWidth ?? SAFE_WIDTH, SAFE_WIDTH);
                        l.fontSize   = shrinkToFit(l, W, availW, availH * 0.92, SAFE_WIDTH);
                        box          = measureLayer(l, W, H);
                    }
                    anyMoved = true;
                }
            }

            // Sub-pass: overflow above safe top — clamp
            if (box.top < effSafeTop) {
                l.y = (l.y ?? H/2) + (effSafeTop - box.top);
                box = measureLayer(l, W, H);
                anyMoved = true;
            }

            // Update this mover's position in the resolved list for subsequent movers
            const existing = resolved.findIndex(r => r.layer === l);
            const live = { ...box, layer: l, fixed: false };
            if (existing >= 0) resolved[existing] = live;
            else               resolved.push(live);
        }

        if (!anyMoved) break; // stable — no point running more sweeps
    }

    // ── Pass 3: stat-counter unit integrity (shrink number + label together)
    for (const l of layers) {
        if (l.type !== 'stat-counter') continue;
        const fs  = l.fontSize ?? 140;
        const lfs = l.labelFontSize ?? 42;
        const y   = l.y ?? H / 2;
        const unitBottom = y + fs * 0.72 + (l.label ? lfs * 1.4 : 0);
        if (unitBottom > effSafeBottom) {
            const scale     = Math.max(0.2,
                (effSafeBottom - (y - fs * 0.72)) / (unitBottom - (y - fs * 0.72))
            );
            l.fontSize      = Math.max(MIN_FONT, Math.floor(fs  * scale * 0.92));
            l.labelFontSize = Math.max(14,        Math.floor(lfs * scale * 0.92));
        }
    }
}

// ── Compound layer reflow ──────────────────────────────────────────────────
// Each compound type manages its own internal geometry.
// FIX v2.6: effSafeBottom is the real per-scene caption-aware boundary
// computed once in reflowLayers and passed down here, instead of each
// compound type guessing its own constant (list-reveal used 1620 via
// SAFE_BOTTOM, comparison used a totally separate H*0.84 ≈ 1612.8 — two
// different numbers for the same conceptual boundary).
function reflowCompound(l, W, H, effSafeBottom) {
    effSafeBottom = effSafeBottom ?? SAFE_BOTTOM;

    if (l.type === 'list-reveal') {
        const items  = l.items ?? [];
        if (!items.length) return;
        const y      = l.y ?? H * 0.35;
        const fs     = l.fontSize ?? 48;
        const ff     = l.fontFamily ?? 'Arial Black,sans-serif';
        const lh     = (l.lineHeight ?? 1.7) * fs;
        const maxW   = Math.min(l.maxWidth ?? W * 0.78, SAFE_WIDTH - 80);

        // FIX: the old code assumed every item is exactly ONE line
        // (totalH = items.length * lh), so an item that actually wraps to
        // 2+ lines was never accounted for here, AND drawListReveal's own
        // renderer positioned every item at `y + i*lh` regardless of how
        // many lines the previous item actually used — causing item N to
        // overlap item N-1's wrapped second line. Real fix: measure each
        // item's true wrapped line count and use that for both the height
        // check here and the cursor in the renderer (see drawListReveal).
        const mc = getMC();
        mc.font  = `bold ${fs}px ${ff}`;
        const bulletW = mc.measureText(l.bullet || '▸').width + 16;
        const lineCounts = items.map(item =>
            wrapTextToLines(mc, String(item), maxW - bulletW).length);
        const totalLines = lineCounts.reduce((a, b) => a + b, 0);
        const totalH      = totalLines * lh;

        // If total height would overflow the real safe zone, shrink font
        if (y + totalH > effSafeBottom) {
            const availH  = effSafeBottom - y;
            const scale   = Math.max(0.15, availH / totalH * 0.92);
            l.fontSize    = Math.max(MIN_FONT, Math.floor(fs * scale));
        }

        // Clamp maxWidth
        l.maxWidth = maxW;
    }

    if (l.type === 'comparison') {
        const items    = l.items ?? [];
        if (!items.length) return;
        const x        = l.x ?? 60;
        const y        = l.y ?? H * 0.25;
        const w        = Math.min(l.width ?? W * 0.88, W - x - 20);
        let   bh       = l.barHeight ?? 70;
        let   fs       = l.fontSize ?? 34;
        const gap      = (l.gap ?? 1.6) * bh;
        const totalH   = items.length * gap;
        const availH   = effSafeBottom - y;

        if (totalH > availH * 0.92) {
            const scale  = (availH * 0.88) / totalH;
            l.barHeight  = Math.max(30, Math.floor(bh * scale));
            l.fontSize   = Math.max(MIN_FONT, Math.floor(fs * scale));
        }
        l.width = w;
    }

    if (l.type === 'split-screen') {
        // Each side has its own text — reflow independently within its column
        const splitX = Math.round((l.split ?? 0.5) * W);
        const cols   = [
            { cfg: l.left,  colW: splitX },
            { cfg: l.right, colW: W - splitX },
        ];
        for (const { cfg, colW } of cols) {
            if (!cfg) continue;
            const safeColW = colW - 32;  // inner padding

            // Label font
            if ((cfg.labelSize ?? 72) > safeColW * 0.18) {
                cfg.labelSize = Math.max(MIN_FONT, Math.floor(safeColW * 0.18));
            }

            // Body text — measure and shrink if needed
            if (cfg.bodyText) {
                const mc      = getMC();
                let   bfs     = cfg.bodySize ?? 44;
                mc.font       = `bold ${bfs}px ${cfg.bodyFont ?? 'Arial Black'}`;
                const words   = String(cfg.bodyText).replace(/\n/g, ' ').split(/\s+/).filter(Boolean);
                const maxWW   = Math.max(...words.map(w => mc.measureText(w).width), 1);
                if (maxWW > safeColW * 0.9) {
                    bfs          = Math.max(MIN_FONT, Math.floor(bfs * (safeColW * 0.88 / maxWW)));
                    cfg.bodySize = bfs;
                }

                // Check total body height
                mc.font        = `bold ${bfs}px ${cfg.bodyFont ?? 'Arial Black'}`;
                const lines    = cfg.bodyText.split('\n');
                const totalBH  = lines.length * (bfs * 1.35);
                const bodyY    = cfg.bodyY ?? 500;
                const emojiY   = cfg.emojiY ?? 820;
                const emojiSz  = cfg.emojiSize ?? 100;
                const unitBot  = Math.max(bodyY + totalBH, emojiY + emojiSz / 2);

                if (unitBot > effSafeBottom) {
                    const availH     = effSafeBottom - bodyY;
                    const scale      = availH / (unitBot - bodyY) * 0.90;
                    cfg.bodySize     = Math.max(MIN_FONT, Math.floor(bfs * scale));
                    cfg.emojiSize    = Math.max(40, Math.floor(emojiSz * scale));
                    cfg.emojiY       = Math.min(emojiY, effSafeBottom - cfg.emojiSize);
                }
            }
        }
    }
}

function prepareScene(scene, W, H) {
    if (!scene?.layers || _reflowCache.has(scene.layers)) return;
    // If the layout system already resolved this scene, skip reflow entirely.
    // The two systems are mutually exclusive per scene — migrate scene by scene.
    if (hasLayout(scene)) {
        _reflowCache.set(scene.layers, true);
        return;
    }
    reflowLayers(scene.layers, W, H, scene);
    _reflowCache.set(scene.layers, true);
}

// ══════════════════════════════════════════════════════════════════════════
// MASTER DISPATCHER
// ══════════════════════════════════════════════════════════════════════════
async function drawLayer(ctx, layer, state, deps) {
    const { W, H, t, sceneT, sceneDur, amp, fps, frameNum } = state;
    const { createCanvas, loadImage } = deps;
    const alpha = layer.opacity??1;
    if(alpha<=0)return;
    ctx.save();
    ctx.globalAlpha=alpha;
    // FIX: Hard clip every layer to canvas bounds — prevents any visual element
    // from rendering outside the frame and corrupting neighbouring regions.
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    // hookLayer: force this layer visible from frame 0 (first 3 seconds)
    if(layer.hookLayer) { layer = { ...layer, enterAt:0, exitAt:layer.exitAt??3, startT:0, animDur:layer.animDur??0.2 }; }
    if(layer.enterAt!==undefined||layer.exitAt!==undefined){
        const ea=layer.enterAt??0, xa=layer.exitAt??sceneDur;
        const ed=layer.enterDur??0.3, xd=layer.exitDur??0.25;
        const ip=ed>0?clamp((sceneT-ea)/ed):(sceneT>=ea?1:0);
        const op=xd>0?clamp((sceneT-(xa-xd))/xd):0;
        ctx.globalAlpha=alpha*ip*(1-op);
        if(ctx.globalAlpha<=0.01){ctx.restore();return;}
    }
    switch(layer.type){
        // ── Original types ────────────────────────────────────────────────
        case 'background':    drawBackground(ctx,layer,W,H,sceneT); break;
        case 'gradient':      drawGradient(ctx,layer,W,H,sceneT); break;
        case 'image':          await drawImage(ctx,layer,W,H,sceneT,sceneDur,loadImage); break;
        case 'image-sequence': await drawImageSequence(ctx,layer,W,H,sceneT,sceneDur,loadImage); break;
        case 'giphy':          await drawImageSequence(ctx,layer,W,H,sceneT,sceneDur,loadImage); break;
        case 'html-record':    await drawHTMLRecord(ctx,layer,W,H,sceneT,sceneDur,loadImage); break;
        case 'text':          drawText(ctx,layer,W,H,sceneT,sceneDur,amp); break;
        case 'kinetic-text':  drawKineticText(ctx,layer,W,H,sceneT,sceneDur,amp); break;
        case 'shape':         drawShape(ctx,layer,W,H,sceneT); break;
        case 'waveform':      drawWaveform(ctx,layer,W,H,amp,sceneT,frameNum,state.ampEnv); break;
        case 'chart':         drawChart(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'mockup':        await drawMockup(ctx,layer,W,H,sceneT,loadImage); break;
        case 'progress-bar':  drawProgressBar(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'countdown':     drawCountdown(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'divider':       drawDivider(ctx,layer,W,H,sceneT); break;
        case 'overlay':       drawOverlay(ctx,layer,W,H,sceneT); break;
        case 'grid':          drawGrid(ctx,layer,W,H); break;
        case 'scanlines':     drawScanlines(ctx,layer,W,H); break;
        // ── NEW v2.1 types ────────────────────────────────────────────────
        case 'stat-counter':  drawStatCounter(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'ticker':        drawTicker(ctx,layer,W,H,sceneT); break;
        case 'meter':         drawMeter(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'list-reveal':   drawListReveal(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'comparison':    drawComparison(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'quote-card':    drawQuoteCard(ctx,layer,W,H,sceneT); break;
        case 'split-screen':     await drawSplitScreen(ctx,layer,W,H,sceneT,sceneDur,loadImage); break;
        case 'phone-mockup':     await drawPhoneMockup(ctx,layer,W,H,sceneT,sceneDur,loadImage); break;
        case 'countdown-reveal':  drawCountdownReveal(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'poll-card':         drawPollCard(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'typewriter-reveal': drawTypewriterReveal(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'audio-reactive-border': drawAudioReactiveBorder(ctx,layer,W,H,sceneT,amp,state); break;
        case 'fake-chat':         drawFakeChat(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'lyrics-line':       drawLyricsLine(ctx,layer,W,H,sceneT,amp); break;
        // ── Extended types (layers-extra.js) ────────────────────────────────
        case 'timeline':           getExtra().drawTimeline(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'bubble-chart':       getExtra().drawBubbleChart(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'heatmap':            getExtra().drawHeatmap(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'radial-bars':        getExtra().drawRadialBars(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'number-roll':        getExtra().drawNumberRoll(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'icon-counter':       getExtra().drawIconCounter(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'score-card':         getExtra().drawScoreCard(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'flow-chart':         getExtra().drawFlowChart(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'leaderboard':        getExtra().drawLeaderboard(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'glitch-text':        getExtra().drawGlitchText(ctx,layer,W,H,sceneT); break;
        case 'neon-text':          getExtra().drawNeonText(ctx,layer,W,H,sceneT); break;
        case 'word-cloud':         getExtra().drawWordCloud(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'split-reveal':       getExtra().drawSplitReveal(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'notification-card':  getExtra().drawNotificationCard(ctx,layer,W,H,sceneT); break;
        case 'map-callout':        getExtra().drawMapCallout(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'progress-ring':      getExtra().drawProgressRing(ctx,layer,W,H,sceneT,sceneDur); break;
        // NEW v2.6 features
        case 'svg-draw':           getSvgDraw().drawSvgDraw(ctx,layer,W,H,sceneT,sceneDur); break;
        case 'stickman':           getStickman().drawStickman(ctx,layer,W,H,sceneT,sceneDur,amp); break;
        case 'scene-prop':         getStickman().drawSceneProp(ctx,layer,W,H,sceneT); break;
        case 'weather':            getStickman().drawWeather(ctx,layer,W,H,sceneT); break;
        case 'asset-3d':           await getStickman().drawAsset3D(ctx,layer,W,H,sceneT,loadImage); break;
    }
    ctx.restore();
}

// ══════════════════════════════════════════════════════════════════════════
// ORIGINAL LAYER IMPLEMENTATIONS
// ══════════════════════════════════════════════════════════════════════════

function drawBackground(ctx,l,W,H,t){
    ctx.fillStyle=l.color||'#000';ctx.fillRect(0,0,W,H);
    if(l.noise){
        ctx.globalAlpha=l.noiseOpacity??0.04;const sz=3;
        for(let y=0;y<H;y+=sz*2)for(let x=0;x<W;x+=sz*2)
            if(((x*y+Math.floor(t*30))%7)<3){ctx.fillStyle='rgba(255,255,255,0.5)';ctx.fillRect(x,y,sz,sz);}
        ctx.globalAlpha=1;
    }
    if(l.vignette!==false){
        const v=ctx.createRadialGradient(W/2,H/2,H*0.3,W/2,H/2,H*0.85);
        v.addColorStop(0,'rgba(0,0,0,0)');v.addColorStop(1,`rgba(0,0,0,${l.vignetteStrength??0.45})`);
        ctx.fillStyle=v;ctx.fillRect(0,0,W,H);
    }
}

function drawGradient(ctx,l,W,H,t){
    const type=l.gradientType||'linear',colors=l.colors||['#000','#111'];
    const angle=((l.angle??180)+(l.animated?t*20:0))*Math.PI/180;
    let grad;
    if(type==='radial'){grad=ctx.createRadialGradient(W/2,H/2,0,W/2,H/2,Math.max(W,H)*0.72);}
    else{const x1=W/2-Math.cos(angle)*W,y1=H/2-Math.sin(angle)*H,x2=W/2+Math.cos(angle)*W,y2=H/2+Math.sin(angle)*H;grad=ctx.createLinearGradient(x1,y1,x2,y2);}
    colors.forEach((c,i)=>grad.addColorStop(i/(colors.length-1),c));
    ctx.fillStyle=grad;ctx.fillRect(0,0,W,H);
    if(l.vignette!==false){
        const v=ctx.createRadialGradient(W/2,H/2,H*0.25,W/2,H/2,H*0.8);
        v.addColorStop(0,'rgba(0,0,0,0)');v.addColorStop(1,`rgba(0,0,0,${l.vignetteStrength??0.4})`);
        ctx.fillStyle=v;ctx.fillRect(0,0,W,H);
    }
}

async function drawImage(ctx,l,W,H,t,dur,loadImage){
    if(!l.src)return;
    let img;try{img=await getCachedImage(loadImage,l.src);}catch{return;}
    if(!img)return;
    const x=l.x??0,y=l.y??0,w=l.width??W,h=l.height??H,fit=l.fit||'cover';
    ctx.save();
    ctx.beginPath();
    if(l.borderRadius)roundRect(ctx,x,y,w,h,l.borderRadius);else ctx.rect(x,y,w,h);
    ctx.clip();
    let base;
    if(fit==='cover')base=Math.max(w/img.width,h/img.height);
    else if(fit==='contain')base=Math.min(w/img.width,h/img.height);
    else{ctx.drawImage(img,x,y,w,h);ctx.restore();return;}
    const p=Math.min(t/Math.max(dur,0.001),1),ep=p<0.5?2*p*p:-1+(4-2*p)*p;
    const amt=l.kenBurnsAmount??0.07;
    let ex=1.0,ox=0,oy=0,rot=0;
    switch(l.kenBurns){
        case 'zoom-in':      ex=1+amt*ep;break;
        case 'zoom-out':     ex=1+amt*(1-ep);break;
        case 'pan-left':     ex=1+amt*0.4;ox= amt*w*0.6*(1-ep);break;
        case 'pan-right':    ex=1+amt*0.4;ox=-amt*w*0.6*(1-ep);break;
        case 'pan-up':       ex=1+amt*0.4;oy= amt*h*0.5*(1-ep);break;
        case 'pan-down':     ex=1+amt*0.4;oy=-amt*h*0.5*(1-ep);break;
        case 'drift':        ex=1+amt*0.5*ep;ox=amt*w*0.25*Math.sin(ep*Math.PI*0.5);oy=amt*h*0.15*ep;break;
        case 'drift-reverse':ex=1+amt*0.5*(1-ep);ox=-amt*w*0.25*Math.sin(ep*Math.PI*0.5);oy=-amt*h*0.15*ep;break;
        // NEW — didn't exist before. 'rotate' was only ever a *scene
        // transition* type (see documentations/configsyntrax.md) and a
        // *shape*-layer animation (drawShape's animation:'spin'), never a
        // Ken Burns option for images. amt still controls degrees here —
        // default kenBurnsAmount 0.07 -> ~6°, a subtle sway; set amt higher
        // (e.g. 0.3-0.4) or pass rotateDeg explicitly for a punchier spin.
        // Extra scale (ex) keeps the rotated corners covering the frame
        // instead of revealing empty space at the edges.
        case 'rotate-cw':    ex=1+amt*0.5; rot= (l.rotateDeg ?? amt*90)*Math.PI/180*ep; break;
        case 'rotate-ccw':   ex=1+amt*0.5; rot=-(l.rotateDeg ?? amt*90)*Math.PI/180*ep; break;
        default:ex=1.0;break;
    }
    const fs=base*ex,iw=img.width*fs,ih=img.height*fs;
    if (rot) {
        const cx=x+w/2+ox, cy=y+h/2+oy;
        ctx.translate(cx,cy);
        ctx.rotate(rot);
        ctx.drawImage(img,-iw/2,-ih/2,iw,ih);
    } else {
        ctx.drawImage(img,x+(w-iw)/2+ox,y+(h-ih)/2+oy,iw,ih);
    }
    ctx.restore();
}

// ── image-sequence: multiple srcs cut on a timer within one scene ──────────
// { type:'image-sequence', srcs:['./img1.png','./img2.png'], cutEvery:3,
//   kenBurns:'zoom-in', fit:'cover', x:0, y:0, width:1080, height:1920 }
//
// Per-slide Ken Burns variation (NEW): pass `kenBurnsSequence` — an array
// of { kenBurns, kenBurnsAmount, rotateDeg } — to give each slide its own
// animation instead of every slide sharing one `kenBurns` value. Cycles
// (index % array.length) if there are more slides than entries. Falls
// back to the single shared `kenBurns`/`kenBurnsAmount` exactly as before
// when `kenBurnsSequence` isn't set — existing configs are unaffected.
async function drawImageSequence(ctx,l,W,H,t,dur,loadImage){
    const srcs=l.srcs||[];if(!srcs.length)return;
    const cutEvery=l.cutEvery??Math.max(1,dur/srcs.length);
    // _gifLoop: true  → wrap frame index so GIF loops for full scene duration
    // _gifLoop: false → clamp to last frame when GIF ends
    let idx;
    if(l._gifLoop!==false){
        // Modulo wrap: loops seamlessly regardless of scene length vs GIF length
        idx=Math.floor(t/cutEvery)%srcs.length;
    }else{
        idx=Math.min(Math.floor(t/cutEvery),srcs.length-1);
    }
    const segT=t-(Math.floor(t/cutEvery)*cutEvery);
    const kb=Array.isArray(l.kenBurnsSequence)&&l.kenBurnsSequence.length
        ? l.kenBurnsSequence[idx%l.kenBurnsSequence.length]
        : null;
    const seg={ ...l, type:'image', src:srcs[idx],
        ...(kb?{kenBurns:kb.kenBurns,kenBurnsAmount:kb.kenBurnsAmount,rotateDeg:kb.rotateDeg}:{}) };
    await drawImage(ctx,seg,W,H,segT,cutEvery,loadImage);
}

function drawText(ctx,l,W,H,t,dur,amp){
    const text=String(l.text||'');
    const x=l.x??W/2, y=l.y??H/2;
    // Reflow may have reduced fontSize — always honour it, never go below MIN_FONT
    const fs=Math.max(MIN_FONT, l.fontSize??60);
    const ff=l.fontFamily??'Arial Black,Impact,sans-serif';
    const color=l.color||'#fff',align=l.align||'center';
    // Hard-clamp maxWidth to safe zone — belt and braces after reflow pass
    const maxW=Math.min(l.maxWidth??W*0.88, SAFE_WIDTH);
    const anim=l.animation||'none';let dx=0,dy=0,scale=1,ca=1;
    const p=progress(t,l.startT??0,(l.startT??0)+(l.animDur??0.5));
    switch(anim){
        case 'slide-up':    dy=tween(60,0,p,'easeOut');   ca=p;break;
        case 'slide-down':  dy=tween(-60,0,p,'easeOut');  ca=p;break;
        case 'slide-left':  dx=tween(80,0,p,'easeOut');   ca=p;break;
        case 'slide-right': dx=tween(-80,0,p,'easeOut');  ca=p;break;
        case 'pop':         scale=tween(0.3,1,p,'elastic');ca=clamp(p*3);break;
        case 'bounce-in':   dy=tween(-H*0.12,0,p,'bounce');ca=clamp(p*2);break;
        case 'fade':        ca=p;break;
        case 'typewriter':  break;
        case 'pulse':       scale=1+0.04*Math.sin(t*Math.PI*3.5);break;
        case 'shake':       if(amp>0.3){dx=(Math.random()-0.5)*amp*12;dy=(Math.random()-0.5)*amp*6;}break;
    }
    ctx.save();
    ctx.font=`${l.fontWeight||'bold'} ${fs}px ${ff}`;
    ctx.textAlign=align;ctx.textBaseline=l.baseline||'middle';
    ctx.translate(x+dx,y+dy);if(scale!==1)ctx.scale(scale,scale);
    if(l.shadow){ctx.shadowColor=l.shadowColor||'rgba(0,0,0,0.7)';ctx.shadowBlur=l.shadowBlur??18;ctx.shadowOffsetX=l.shadowOffsetX??0;ctx.shadowOffsetY=l.shadowOffsetY??4;}
    if(l.glow){ctx.shadowColor=l.glowColor||color;ctx.shadowBlur=l.glowBlur??30;}
    ctx.globalAlpha*=ca;
    if(l.stroke){ctx.strokeStyle=l.strokeColor||'#000';ctx.lineWidth=l.strokeWidth??4;ctx.lineJoin='round';wrapText(ctx,text,0,0,maxW,(l.lineHeight??1.2)*fs,'stroke',anim,t,l);}
    if(l.gradient){
        const longestLine=String(text).split('\n').reduce((a,b)=>a.length>b.length?a:b,'');
        const gw=Math.min(maxW,ctx.measureText(longestLine||text).width*0.55+fs*0.5);
        const gr=ctx.createLinearGradient(-gw,-fs/2,gw,fs/2);
        l.gradient.forEach((c,i)=>gr.addColorStop(i/(l.gradient.length-1),c));
        ctx.fillStyle=gr;
    }else ctx.fillStyle=color;
    wrapText(ctx,text,0,0,maxW,(l.lineHeight??1.2)*fs,'fill',anim,t,l);
    ctx.restore();
}

function wrapText(ctx,text,x,y,maxW,lineH,mode,anim,t,l){
    const segs=String(text).split('\n'),lines=[];
    for(const seg of segs){
        const words=seg.split(' ').filter(Boolean);
        if(!words.length){lines.push('');continue;}
        let line='';
        for(const w of words){const ts=line?line+' '+w:w;if(ctx.measureText(ts).width>maxW&&line){lines.push(line);line=w;}else line=ts;}
        if(line)lines.push(line);
    }
    const th=(lines.length-1)*lineH;
    lines.forEach((ln,i)=>{
        const ly=y+i*lineH-th/2;
        if(anim==='typewriter'){const ch=Math.floor(t/(l.animDur??2)*ln.length);const v=ln.slice(0,ch);if(mode==='fill')ctx.fillText(v,x,ly);else ctx.strokeText(v,x,ly);}
        else{if(mode==='fill')ctx.fillText(ln,x,ly);else ctx.strokeText(ln,x,ly);}
    });
}

function drawKineticText(ctx,l,W,H,t,dur,amp){
    const words=String(l.text||'').split(' ').filter(Boolean);
    const x=l.x??W/2,y=l.y??H/2,fs=l.fontSize??72,ff=l.fontFamily??'Impact,Arial Black,sans-serif';
    const color=l.color||'#fff',hi=l.highlightColor||'#ffdd00',ks=l.kineticStyle||'pop';
    const mwd=l.minWordDur??0.28,sup=Array.isArray(l.wordTiming)&&l.wordTiming.length===words.length;
    let timing;
    if(sup){timing=[];let c=0;for(let i=0;i<words.length;i++){const[ws,we]=l.wordTiming[i];const ss=Math.max(ws,c),se=Math.max(ss+mwd,we);timing.push([ss,se]);c=se;}}
    else{const u=dur*0.92,pw=Math.max(mwd,u/words.length);timing=words.map((_,i)=>[i*pw,(i+1)*pw]);}
    ctx.save();ctx.font=`bold ${fs}px ${ff}`;ctx.textAlign='center';ctx.textBaseline='middle';
    const rh=fs*1.42,wpr=l.wordsPerRow??3,tr=Math.ceil(words.length/wpr),bh=(tr-1)*rh;
    words.forEach((word,i)=>{
        const[ws,we]=timing[i];if(t<ws)return;
        const col=i%wpr,row=Math.floor(i/wpr);
        const wx=x+(col-(wpr-1)/2)*(W/wpr*0.88),wy=y+row*rh-bh/2;
        const ia=t>=ws&&t<we;
        ctx.save();ctx.translate(wx,wy);
        switch(ks){
            case 'pop':{const ep=clamp((t-ws)/0.14);ctx.scale(ease.elastic(ep),ease.elastic(ep));ctx.globalAlpha*=ia?1:0.5;ctx.fillStyle=ia?hi:color;if(ia){ctx.shadowColor=hi;ctx.shadowBlur=20;}ctx.strokeStyle='#000';ctx.lineWidth=fs*0.07;ctx.lineJoin='round';ctx.strokeText(word,0,0);ctx.fillText(word,0,0);break;}
            case 'fly':{const ep=clamp((t-ws)/0.18);ctx.translate(0,tween(-50,0,ep,'easeOut'));ctx.globalAlpha*=clamp(ep*3)*(ia?1:0.45);ctx.fillStyle=ia?hi:color;if(ia){ctx.shadowColor=hi;ctx.shadowBlur=18;}ctx.fillText(word,0,0);break;}
            case 'glow':{const ep=clamp((t-ws)/0.12);ctx.globalAlpha*=clamp(ep*4)*(ia?1:0.4);ctx.fillStyle=ia?hi:color;ctx.shadowColor=ia?hi:'transparent';ctx.shadowBlur=ia?45:0;ctx.fillText(word,0,0);if(ia)ctx.fillText(word,0,0);break;}
            case 'stamp':{const ep=clamp((t-ws)/0.09);const sc=tween(2.8,1,ep,'easeOut4');ctx.scale(sc,sc);ctx.globalAlpha*=ia?1:0.38;ctx.strokeStyle='#000';ctx.lineWidth=7/sc;ctx.lineJoin='round';ctx.strokeText(word,0,0);ctx.fillStyle=ia?hi:color;ctx.fillText(word,0,0);break;}
        }
        ctx.restore();
    });
    ctx.restore();
}

function drawShape(ctx,l,W,H,t){
    const x=l.x??W/2,y=l.y??H/2,w=l.width??200,h=l.height??200,color=l.color||'#fff';
    let scale=1,rot=l.rotation??0;
    if(l.animation==='spin')    rot+=t*(l.speed??1)*Math.PI*2;
    if(l.animation==='pulse')   scale=1+0.08*Math.sin(t*Math.PI*(l.speed??2));
    if(l.animation==='breathe') scale=1+0.15*Math.sin(t*Math.PI*(l.speed??0.8));
    ctx.save();ctx.translate(x,y);ctx.rotate(rot);ctx.scale(scale,scale);
    if(l.shadow){ctx.shadowColor=l.shadowColor||'rgba(0,0,0,0.5)';ctx.shadowBlur=l.shadowBlur||20;}
    if(l.glow){ctx.shadowColor=l.glowColor||color;ctx.shadowBlur=l.glowBlur||40;}
    ctx.fillStyle=color;ctx.strokeStyle=l.strokeColor||color;ctx.lineWidth=l.strokeWidth??3;
    switch(l.shape){
        case 'rect':case 'rectangle':
            if(l.borderRadius){roundRect(ctx,-w/2,-h/2,w,h,l.borderRadius);ctx.fill();if(l.stroke)ctx.stroke();}
            else{ctx.fillRect(-w/2,-h/2,w,h);if(l.stroke)ctx.strokeRect(-w/2,-h/2,w,h);}break;
        case 'circle':ctx.beginPath();ctx.arc(0,0,w/2,0,Math.PI*2);ctx.fill();if(l.stroke)ctx.stroke();break;
        case 'triangle':ctx.beginPath();ctx.moveTo(0,-h/2);ctx.lineTo(w/2,h/2);ctx.lineTo(-w/2,h/2);ctx.closePath();ctx.fill();if(l.stroke)ctx.stroke();break;
        case 'star':drawStarShape(ctx,0,0,l.spikes||5,w/2,w/4);ctx.fill();if(l.stroke)ctx.stroke();break;
        case 'diamond':ctx.beginPath();ctx.moveTo(0,-h/2);ctx.lineTo(w/2,0);ctx.lineTo(0,h/2);ctx.lineTo(-w/2,0);ctx.closePath();ctx.fill();if(l.stroke)ctx.stroke();break;
        case 'line':ctx.beginPath();ctx.moveTo(-w/2,0);ctx.lineTo(w/2,0);ctx.strokeStyle=color;ctx.lineWidth=l.thickness??4;ctx.lineCap='round';ctx.stroke();break;
        case 'arrow':drawArrow(ctx,-w/2,0,w/2,0,l.thickness??6,color);break;
    }
    ctx.restore();
}

function drawWaveform(ctx,l,W,H,amp,t,frameNum,ampEnv){
    const x=l.x??0,y=l.y??H*0.85,w=l.width??W,h=l.height??120;
    const color=l.color||'#fff',style=l.vizStyle||'bars',bars=l.bars??48;
    ctx.save();ctx.fillStyle=color;ctx.strokeStyle=color;
    const getEnv=()=>ampEnv?(ampEnv[Math.min(frameNum,ampEnv.length-1)]||amp):amp;
    switch(style){
        case 'bars':{
            const bw=w/bars*0.72,gap=w/bars;
            for(let i=0;i<bars;i++){
                const phase=i/bars*Math.PI*4+t*8,envV=getEnv();
                const ba=envV*(0.4+0.6*Math.abs(Math.sin(phase))),bh=ba*h;
                const bx=x+i*gap,by=y-bh;
                const gr=ctx.createLinearGradient(0,y,0,y-h);
                gr.addColorStop(0,color+'33');gr.addColorStop(1,color);
                ctx.fillStyle=gr;roundRect(ctx,bx,by,bw,bh,bw/2);ctx.fill();
            }break;
        }
        case 'wave':{
            ctx.beginPath();
            for(let i=0;i<=bars*2;i++){
                const px=x+(i/(bars*2))*w,envV=getEnv();
                const py=y-Math.sin(i*0.5+t*10)*envV*h*0.5;
                i===0?ctx.moveTo(px,py):ctx.lineTo(px,py);
            }
            ctx.strokeStyle=color;ctx.lineWidth=l.lineWidth??3;ctx.lineCap='round';ctx.lineJoin='round';ctx.stroke();break;
        }
        case 'circle':{
            const cx=l.cx??W/2,cy=l.cy??H/2,r=l.radius??120;
            for(let i=0;i<bars;i++){
                const angle=(i/bars)*Math.PI*2-Math.PI/2,envV=getEnv();
                const bl=envV*(0.3+0.7*Math.abs(Math.sin(i*0.4+t*6)))*r*0.5;
                ctx.beginPath();ctx.moveTo(cx+Math.cos(angle)*r,cy+Math.sin(angle)*r);
                ctx.lineTo(cx+Math.cos(angle)*(r+bl),cy+Math.sin(angle)*(r+bl));
                ctx.strokeStyle=color;ctx.lineWidth=w/bars*0.5;ctx.lineCap='round';ctx.stroke();
            }break;
        }
        case 'mirror':{
            const bw=w/bars*0.72,gap=w/bars;
            for(let i=0;i<bars;i++){
                const envV=getEnv(),ba=envV*(0.4+0.6*Math.abs(Math.sin(i*0.3+t*7)));
                const bh=ba*h/2,bx=x+i*gap;
                ctx.fillStyle=color;roundRect(ctx,bx,y-bh,bw,bh,bw/2);ctx.fill();
                roundRect(ctx,bx,y,bw,bh,bw/2);ctx.fill();
            }break;
        }
        case 'dots':{
            const gap=w/(bars+1);
            for(let i=0;i<bars;i++){
                const envV=getEnv(),phase=i/bars*Math.PI*2+t*5;
                const radius=(envV*0.6+0.1)*h*0.18*(0.5+0.5*Math.abs(Math.sin(phase)));
                const cx2=x+(i+1)*gap,cy2=y-envV*h*0.3*Math.sin(i*0.4+t*4);
                ctx.beginPath();ctx.arc(cx2,cy2,Math.max(2,radius),0,Math.PI*2);
                ctx.fillStyle=color;ctx.fill();
            }break;
        }
        case 'spectrum':{
            // Color-shifting spectrum bars
            const bw=w/bars*0.85,gap=w/bars;
            for(let i=0;i<bars;i++){
                const envV=getEnv(),phase=i/bars*Math.PI*4+t*6;
                const bh=(envV*(0.3+0.7*Math.abs(Math.sin(phase))))*h;
                const bx=x+i*gap,by=y-bh;
                const hue=Math.floor((i/bars*360+t*60)%360);
                ctx.fillStyle=`hsla(${hue},100%,60%,0.85)`;
                roundRect(ctx,bx,by,bw,bh,3);ctx.fill();
            }break;
        }
    }
    ctx.restore();
}

function drawChart(ctx,l,W,H,t,dur){
    const x=l.x??W*0.07,y=l.y??H*0.25,w=l.width??W*0.86,h=l.height??H*0.45;
    const type=l.chartType||'bar',data=l.data||[];
    const colors=l.colors||['#ff3b5c','#4ecdc4','#ffe66d','#a8e6cf','#ff8b94','#c77dff'];
    const animP=clamp(t/(l.animDur??Math.min(dur,1.5)));
    if(!data.length)return;
    ctx.save();
    switch(type){
        case 'bar':{
            const max=Math.max(...data.map(d=>d.value||d));
            const bw=w/data.length*0.65,gap=w/data.length;
            ctx.strokeStyle='rgba(255,255,255,0.2)';ctx.lineWidth=1;
            ctx.beginPath();ctx.moveTo(x,y+h);ctx.lineTo(x+w,y+h);ctx.stroke();
            // Horizontal grid lines
            for(let g=0;g<=4;g++){
                const gy=y+h-g*(h/4);
                ctx.strokeStyle='rgba(255,255,255,0.08)';ctx.lineWidth=1;
                ctx.beginPath();ctx.moveTo(x,gy);ctx.lineTo(x+w,gy);ctx.stroke();
            }
            data.forEach((d,i)=>{
                const val=d.value??d,pct=(val/max)*animP,bh=pct*h;
                const bx=x+i*gap+(gap-bw)/2,by=y+h-bh;
                const c=d.color||colors[i%colors.length];
                const gr=ctx.createLinearGradient(0,by,0,y+h);
                gr.addColorStop(0,c);gr.addColorStop(1,c+'44');
                ctx.fillStyle=gr;roundRect(ctx,bx,by,bw,bh,bw*0.12);ctx.fill();
                ctx.shadowColor=c;ctx.shadowBlur=14;ctx.fill();ctx.shadowBlur=0;
                if(animP>0.8&&bh>10){
                    const vfs=Math.max(16,Math.min(26,Math.round(bw*0.36)));
                    ctx.fillStyle='#fff';ctx.font=`bold ${vfs}px Arial`;
                    ctx.textAlign='center';ctx.textBaseline='bottom';
                    ctx.shadowColor='rgba(0,0,0,0.8)';ctx.shadowBlur=5;
                    ctx.fillText(String(val),bx+bw/2,by-4);ctx.shadowBlur=0;
                }
                if(d.label){
                    const lfs=Math.max(14,Math.min(20,Math.round(bw*0.26)));
                    ctx.fillStyle='rgba(255,255,255,0.6)';ctx.font=`${lfs}px Arial`;
                    ctx.textAlign='center';ctx.textBaseline='top';
                    ctx.fillText(String(d.label).slice(0,8),bx+bw/2,y+h+8);
                }
            });break;
        }
        case 'line':{
            const max=Math.max(...data.map(d=>d.value??d));
            const pts=data.map((d,i)=>[x+(i/(data.length-1))*w,y+h-((d.value??d)/max)*h*animP]);
            const ag=ctx.createLinearGradient(0,y,0,y+h);
            ag.addColorStop(0,(l.lineColor||colors[0])+'55');ag.addColorStop(1,'transparent');
            ctx.fillStyle=ag;ctx.beginPath();ctx.moveTo(pts[0][0],y+h);
            pts.forEach(([px,py])=>ctx.lineTo(px,py));
            ctx.lineTo(pts[pts.length-1][0],y+h);ctx.closePath();ctx.fill();
            ctx.strokeStyle=l.lineColor||colors[0];ctx.lineWidth=l.lineWidth??4;
            ctx.lineJoin='round';ctx.lineCap='round';ctx.beginPath();
            pts.forEach(([px,py],i)=>i===0?ctx.moveTo(px,py):ctx.lineTo(px,py));ctx.stroke();
            pts.forEach(([px,py],i)=>{
                ctx.beginPath();ctx.arc(px,py,7,0,Math.PI*2);ctx.fillStyle=l.lineColor||colors[0];ctx.fill();
                ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();
                if(data[i].label){ctx.fillStyle='rgba(255,255,255,0.65)';ctx.font='22px Arial';ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillText(String(data[i].label),px,py-14);}
            });break;
        }
        case 'pie':case 'donut':{
            const cx=l.cx??x,cy=l.cy??y,r=Math.min(w,h)*0.42,ir=type==='donut'?r*0.5:0;
            const total=data.reduce((s,d)=>s+(d.value??d),0);let startA=-Math.PI/2;
            data.forEach((d,i)=>{
                const val=d.value??d,sw=(val/total)*Math.PI*2*animP;
                const c=d.color||colors[i%colors.length],mid=startA+sw/2;
                const ox=l.explode?Math.cos(mid)*10:0,oy=l.explode?Math.sin(mid)*10:0;
                ctx.save();ctx.translate(ox,oy);
                ctx.beginPath();ctx.moveTo(cx,cy);ctx.arc(cx,cy,r,startA,startA+sw);
                if(ir>0)ctx.arc(cx,cy,ir,startA+sw,startA,true);
                ctx.closePath();ctx.fillStyle=c;ctx.shadowColor=c;ctx.shadowBlur=12;ctx.fill();
                ctx.restore();
                if(animP>0.9&&d.label){
                    const lx=cx+Math.cos(mid)*(r*1.3),ly=cy+Math.sin(mid)*(r*1.3);
                    ctx.font=`bold 26px Arial`;
                    ctx.textAlign=Math.cos(mid)>0?'left':'right';ctx.textBaseline='middle';
                    ctx.fillStyle=c;ctx.shadowColor='rgba(0,0,0,0.9)';ctx.shadowBlur=8;
                    ctx.fillText(d.label,lx,ly);ctx.shadowBlur=0;
                }
                startA+=sw;
            });break;
        }
        case 'horizontal-bar':{
            // Horizontal bars — great for ranking/leaderboard
            const max=Math.max(...data.map(d=>d.value??d));
            const bh=Math.min(70,(h/data.length)*0.65),gap=h/data.length;
            data.forEach((d,i)=>{
                const val=d.value??d,pct=(val/max)*animP;
                const bw2=pct*w*0.75,by=y+i*gap+(gap-bh)/2;
                const c=d.color||colors[i%colors.length];
                // Track
                ctx.fillStyle='rgba(255,255,255,0.08)';
                roundRect(ctx,x+w*0.22,by,w*0.75,bh,bh/2);ctx.fill();
                // Bar
                const gr=ctx.createLinearGradient(x+w*0.22,0,x+w*0.22+w*0.75,0);
                gr.addColorStop(0,c);gr.addColorStop(1,c+'66');
                ctx.fillStyle=gr;ctx.shadowColor=c;ctx.shadowBlur=10;
                roundRect(ctx,x+w*0.22,by,bw2,bh,bh/2);ctx.fill();ctx.shadowBlur=0;
                // Rank number
                ctx.fillStyle='rgba(255,255,255,0.5)';ctx.font=`bold ${bh*0.7}px Arial`;
                ctx.textAlign='center';ctx.textBaseline='middle';
                ctx.fillText(`#${i+1}`,x+w*0.09,by+bh/2);
                // Label
                ctx.fillStyle='#fff';ctx.font=`bold ${Math.min(bh*0.55,28)}px Arial`;
                ctx.textAlign='left';ctx.fillText(String(d.label||''),x+w*0.22+12,by+bh/2);
                // Value
                if(animP>0.5){
                    ctx.fillStyle=c;ctx.font=`bold ${Math.min(bh*0.55,28)}px Arial`;
                    ctx.textAlign='left';
                    ctx.fillText(String(val)+(d.unit||''),x+w*0.22+bw2+12,by+bh/2);
                }
            });break;
        }
    }
    ctx.restore();
}

async function drawMockup(ctx,l,W,H,t,loadImage){
    const type=l.mockupType||'phone',x=l.x??W/2,y=l.y??H/2,mw=l.width??340,mh=l.height??620;
    const color=l.frameColor||'#1a1a2e',p=clamp(t/(l.animDur??0.5)),sc=ease.elastic(p);
    ctx.save();ctx.translate(x,y);ctx.scale(sc,sc);
    if(type==='phone'){
        ctx.fillStyle=color;ctx.shadowColor='rgba(0,0,0,0.6)';ctx.shadowBlur=40;ctx.shadowOffsetY=20;
        roundRect(ctx,-mw/2,-mh/2,mw,mh,38);ctx.fill();ctx.shadowBlur=0;
        ctx.fillStyle='#000';roundRect(ctx,-mw/2+10,-mh/2+10,mw-20,mh-20,28);ctx.fill();
        ctx.fillStyle=color;roundRect(ctx,-mw*0.22,-mh/2+10,mw*0.44,28,14);ctx.fill();
        ctx.fillRect(mw/2-2,-mh*0.15,5,40);ctx.fillRect(-mw/2-3,-mh*0.18,5,28);ctx.fillRect(-mw/2-3,-mh*0.09,5,28);
        ctx.save();roundRect(ctx,-mw/2+12,-mh/2+42,mw-24,mh-72,22);ctx.clip();
        if(l.screenContent){ctx.fillStyle=l.screenBg||'#0f0f0f';ctx.fillRect(-mw/2+12,-mh/2+42,mw-24,mh-72);}
        ctx.restore();
        ctx.fillStyle='#fff';ctx.globalAlpha=0.3;roundRect(ctx,-30,mh/2-18,60,5,3);ctx.fill();
    }else if(type==='browser'){
        ctx.fillStyle=color;ctx.shadowColor='rgba(0,0,0,0.5)';ctx.shadowBlur=30;
        roundRect(ctx,-mw/2,-mh/2,mw,mh,16);ctx.fill();ctx.shadowBlur=0;
        ctx.fillStyle='#2a2a3e';roundRect(ctx,-mw/2,-mh/2,mw,44,16);ctx.fill();
        ctx.fillStyle='#2a2a3e';ctx.fillRect(-mw/2,-mh/2+28,mw,16);
        [['#ff5f57',-mw/2+20],['#febc2e',-mw/2+40],['#28c840',-mw/2+60]].forEach(([c,bx])=>{ctx.beginPath();ctx.arc(bx,-mh/2+22,7,0,Math.PI*2);ctx.fillStyle=c;ctx.fill();});
        ctx.fillStyle='#1a1a2e';roundRect(ctx,-mw/2+90,-mh/2+12,mw-110,20,10);ctx.fill();
        ctx.fillStyle='rgba(255,255,255,0.4)';ctx.font='12px Arial';ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillText(l.url||'apex-engine.dev',0,-mh/2+22);
        ctx.fillStyle=l.screenBg||'#fff';ctx.fillRect(-mw/2,-mh/2+44,mw,mh-44);
    }
    ctx.restore();
}

function drawProgressBar(ctx,l,W,H,t,dur){
    const x=l.x??W*0.1,y=l.y??H*0.92,w=l.width??W*0.8,h=l.height??12;
    const pct=l.progress??clamp(t/dur),anim=ease.easeInOut(pct);
    ctx.save();
    ctx.fillStyle=l.trackColor||'rgba(255,255,255,0.2)';roundRect(ctx,x,y-h/2,w,h,h/2);ctx.fill();
    const gr=ctx.createLinearGradient(x,0,x+w,0);
    (l.colors||[l.color||'#ff3b5c',l.color2||'#ff8c00']).forEach((c,i,a)=>gr.addColorStop(i/(a.length-1),c));
    ctx.fillStyle=gr;ctx.shadowColor=l.color||'#ff3b5c';ctx.shadowBlur=15;
    roundRect(ctx,x,y-h/2,w*anim,h,h/2);ctx.fill();ctx.shadowBlur=0;
    if(l.showLabel){ctx.fillStyle='#fff';ctx.font=`bold ${h*1.4}px Arial`;ctx.textAlign='right';ctx.textBaseline='middle';ctx.fillText(`${Math.round(pct*100)}%`,x+w,y-h);}
    ctx.restore();
}

function drawCountdown(ctx,l,W,H,t,dur){
    const from=l.from??5,curr=Math.ceil(from-t);if(curr<=0)return;
    const p=1-(t%1),sc=1+(1-p)*0.4;
    ctx.save();ctx.translate(l.x??W/2,l.y??H/2);ctx.scale(sc,sc);ctx.globalAlpha=p;
    ctx.font=`bold ${l.fontSize??180}px Arial Black,Impact`;ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillStyle=l.color||'#fff';ctx.shadowColor=l.color||'#fff';ctx.shadowBlur=40;ctx.fillText(String(curr),0,0);
    ctx.restore();
}

function drawDivider(ctx,l,W,H,t){
    const y=l.y??H/2,x1=l.x1??W*0.1,x2=l.x2??W*0.9;
    const ap=clamp(t/(l.animDur??0.4)),cx=(x1+x2)/2,hw=(x2-x1)/2*ap;
    const gr=ctx.createLinearGradient(cx-hw,0,cx+hw,0);
    gr.addColorStop(0,'transparent');gr.addColorStop(0.1,l.color||'rgba(255,255,255,0.6)');
    gr.addColorStop(0.9,l.color||'rgba(255,255,255,0.6)');gr.addColorStop(1,'transparent');
    ctx.strokeStyle=gr;ctx.lineWidth=l.thickness??2;ctx.beginPath();ctx.moveTo(cx-hw,y);ctx.lineTo(cx+hw,y);ctx.stroke();
}

function drawOverlay(ctx,l,W,H,t){
    ctx.fillStyle=l.color||'rgba(0,0,0,0.3)';ctx.fillRect(0,0,W,H);
    if(l.grain){
        const sz=2;ctx.globalAlpha=l.grainOpacity??0.05;
        for(let yy=0;yy<H;yy+=sz*2)for(let xx=0;xx<W;xx+=sz*2)
            if(((xx*yy*3+Math.floor(t*24))%5)<2){ctx.fillStyle='rgba(255,255,255,0.8)';ctx.fillRect(xx,yy,sz,sz);}
        ctx.globalAlpha=1;
    }
}

function drawGrid(ctx,l,W,H){
    ctx.strokeStyle='rgba(255,0,255,0.2)';ctx.lineWidth=1;
    const cols=l.cols??6,rows=l.rows??12;
    for(let i=0;i<=cols;i++){const x=i*W/cols;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();}
    for(let i=0;i<=rows;i++){const y=i*H/rows;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke();}
    ctx.strokeStyle='rgba(255,0,255,0.5)';
    ctx.beginPath();ctx.moveTo(W/2,0);ctx.lineTo(W/2,H);ctx.stroke();
    ctx.beginPath();ctx.moveTo(0,H/2);ctx.lineTo(W,H/2);ctx.stroke();
}

function drawScanlines(ctx,l,W,H){
    ctx.fillStyle='rgba(0,0,0,0.18)';
    const step=l.spacing??4;for(let y=0;y<H;y+=step*2)ctx.fillRect(0,y,W,step);
}

// ══════════════════════════════════════════════════════════════════════════
// NEW v2.1 LAYER TYPES
// ══════════════════════════════════════════════════════════════════════════

/**
 * stat-counter
 * Counts up from 0 to a display value with easing.
 * Shows a large animated number with optional prefix/suffix and label.
 *
 * { type:'stat-counter', value:400, prefix:'$', suffix:'B',
 *   label:'NET WORTH', x:540, y:700, fontSize:140,
 *   color:'#e8c84a', labelColor:'#fff', animDur:2.0 }
 */
function drawStatCounter(ctx,l,W,H,t,dur){
    const x=l.x??W/2,y=l.y??H/2;
    const fs=l.fontSize??140,lfs=l.labelFontSize??42;
    const color=l.color||'#ffffff',lcolor=l.labelColor||'rgba(255,255,255,0.65)';
    const ff=l.fontFamily??'Impact,Arial Black,sans-serif';
    const animDur=l.animDur??Math.min(dur*0.75,2.0);
    const p=clamp(t/animDur);
    // Ease out cubic — fast start, slow finish for dramatic effect
    const ep=1-Math.pow(1-p,3);
    const targetVal=l.value??100;
    const startVal=l.startValue??0;
    const currentVal=startVal+(targetVal-startVal)*ep;

    // Format the number
    let displayStr;
    if(l.format==='integer'||Number.isInteger(targetVal)){
        displayStr=Math.round(currentVal).toLocaleString();
    }else{
        displayStr=currentVal.toFixed(l.decimals??1);
    }
    const prefix=l.prefix||'', suffix=l.suffix||'';
    const fullStr=`${prefix}${displayStr}${suffix}`;

    ctx.save();
    // Shadow/glow
    if(l.glow!==false){ctx.shadowColor=l.glowColor||color;ctx.shadowBlur=l.glowBlur??35;}
    // Gradient fill
    if(l.gradient){
        const gr=ctx.createLinearGradient(x-200,y-fs/2,x+200,y+fs/2);
        l.gradient.forEach((c,i)=>gr.addColorStop(i/(l.gradient.length-1),c));
        ctx.fillStyle=gr;
    }else ctx.fillStyle=color;
    ctx.font=`bold ${fs}px ${ff}`;
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(fullStr,x,y);

    // Label below — clamped so it never escapes canvas
    if(l.label){
        ctx.shadowBlur=0;ctx.fillStyle=lcolor;ctx.font=`bold ${lfs}px ${ff}`;
        // FIX: clamp label position to caption-safe zone (H*0.84)
        const labelY = Math.min(y + fs*0.68, H*0.84 - lfs);
        ctx.fillText(l.label, x, labelY);
    }
    // Sublabel above (optional) — clamped so it never goes off top
    if(l.sublabel){
        ctx.shadowBlur=0;ctx.fillStyle='rgba(255,255,255,0.4)';
        ctx.font=`${lfs*0.75}px Arial`;
        // FIX: clamp sublabel to top safe zone
        const subY = Math.max(y - fs*0.65, lfs * 1.2);
        ctx.fillText(l.sublabel, x, subY);
    }
    ctx.restore();
}

/**
 * ticker
 * Horizontal scrolling news-ticker text.
 *
 * { type:'ticker', text:'Breaking news text here • more text',
 *   y:1750, height:72, bgColor:'#e63946', textColor:'#fff',
 *   label:'BREAKING', labelBg:'#000', speed:180, fontSize:34 }
 */
function drawTicker(ctx,l,W,H,t){
    const y=l.y??H*0.9,height=l.height??72,speed=l.speed??160;
    const bgColor=l.bgColor||'rgba(0,0,0,0.85)';
    const textColor=l.textColor||'#ffffff';
    const fs=l.fontSize??34,ff=l.fontFamily??'Arial Black,sans-serif';
    const text=String(l.text||'');
    const labelText=l.label||'';
    const labelBg=l.labelBg||'#e63946';
    const labelW=labelText?W*0.22:0;

    ctx.save();

    // Background bar
    ctx.fillStyle=bgColor;ctx.fillRect(0,y,W,height);

    // Label badge (left side)
    if(labelText){
        ctx.fillStyle=labelBg;ctx.fillRect(0,y,labelW,height);
        ctx.fillStyle='#fff';ctx.font=`bold ${fs*0.85}px ${ff}`;
        ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillText(labelText,labelW/2,y+height/2);
        // Separator triangle
        ctx.fillStyle=bgColor;
        ctx.beginPath();ctx.moveTo(labelW,y);ctx.lineTo(labelW+24,y);
        ctx.lineTo(labelW,y+height);ctx.closePath();ctx.fill();
    }

    // Scrolling text — clip to ticker area
    ctx.save();
    ctx.beginPath();ctx.rect(labelW+4,y,W-labelW-4,height);ctx.clip();

    ctx.font=`bold ${fs}px ${ff}`;ctx.fillStyle=textColor;
    ctx.textBaseline='middle';ctx.textAlign='left';

    // Measure text width to determine scroll loop point
    const textW=ctx.measureText(text+'     ').width;
    const offset=((t*speed)%(textW))%textW;
    const drawX=labelW+8-offset;

    // Draw text twice to create seamless loop
    ctx.fillText(text+'     •     ',drawX,y+height/2);
    ctx.fillText(text+'     •     ',drawX+textW,y+height/2);

    ctx.restore();

    // Top/bottom border lines
    ctx.fillStyle=l.borderColor||'rgba(255,255,255,0.15)';
    ctx.fillRect(0,y,W,2);ctx.fillRect(0,y+height-2,W,2);

    ctx.restore();
}

/**
 * meter
 * Circular arc gauge / percentage meter.
 *
 * { type:'meter', value:85, cx:540, cy:700, radius:220,
 *   thickness:22, color:'#00cfff', trackColor:'rgba(255,255,255,0.1)',
 *   label:'ACCURACY', labelFontSize:42, animDur:1.5,
 *   startAngle:-210, sweepAngle:240, showValue:true }
 */
function drawMeter(ctx,l,W,H,t,dur){
    const cx=l.cx??W/2,cy=l.cy??H/2,r=l.radius??200,thick=l.thickness??22;
    const color=l.color||'#00cfff',trackColor=l.trackColor||'rgba(255,255,255,0.1)';
    const value=Math.min(100,Math.max(0,l.value??75));
    const animDur=l.animDur??Math.min(dur*0.7,1.8);
    const p=clamp(t/animDur),ep=1-Math.pow(1-p,2.5); // ease-out
    const currentValue=value*ep;

    // Arc angles — default: 210° arc centered at bottom
    const startDeg=l.startAngle??-210, sweepDeg=l.sweepAngle??240;
    const startRad=(startDeg-90)*Math.PI/180;
    const sweepRad=sweepDeg*Math.PI/180;
    const endRad=startRad+(sweepRad*(currentValue/100));

    ctx.save();

    // Track arc (background)
    ctx.beginPath();ctx.arc(cx,cy,r,startRad,startRad+sweepRad);
    ctx.strokeStyle=trackColor;ctx.lineWidth=thick;ctx.lineCap='round';ctx.stroke();

    // Value arc
    if(currentValue>0){
        // Color gradient along arc — create via multiple segments for smooth effect
        const gradient=ctx.createLinearGradient(cx-r,cy,cx+r,cy);
        if(l.gradient){l.gradient.forEach((c,i)=>gradient.addColorStop(i/(l.gradient.length-1),c));}
        else{gradient.addColorStop(0,color);gradient.addColorStop(1,l.color2||color);}
        ctx.beginPath();ctx.arc(cx,cy,r,startRad,endRad);
        ctx.strokeStyle=gradient;ctx.lineWidth=thick;ctx.lineCap='round';
        ctx.shadowColor=color;ctx.shadowBlur=l.glowBlur??20;
        ctx.stroke();ctx.shadowBlur=0;
    }

    // Center value text
    if(l.showValue!==false){
        const vfs=l.valueFontSize??Math.round(r*0.46);
        ctx.font=`bold ${vfs}px Impact,Arial Black,sans-serif`;
        ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillStyle=color;ctx.shadowColor=color;ctx.shadowBlur=15;
        ctx.fillText(`${Math.round(currentValue)}${l.unit||'%'}`,cx,cy-(l.label?vfs*0.18:0));
        ctx.shadowBlur=0;
    }

    // Label below center
    if(l.label){
        const lfs=l.labelFontSize??Math.round(r*0.18);
        ctx.font=`bold ${lfs}px Arial,sans-serif`;
        ctx.fillStyle=l.labelColor||'rgba(255,255,255,0.55)';
        ctx.shadowBlur=0;
        ctx.fillText(l.label,cx,cy+(l.showValue!==false?r*0.28:0));
    }

    ctx.restore();
}

// ── Word-wrap helper shared by list-reveal's reflow pass AND its renderer ──
// FIX v2.6: previously each place did its own inline wrap loop, and the
// renderer positioned every item by index alone (y + i*lh) with no memory
// of how many lines a PREVIOUS item actually wrapped to. Both now call this
// single function so line counts always agree and a cumulative cursor can
// be built that accounts for real wrapped height.
function wrapTextToLines(ctx, text, maxW) {
    const words = String(text).split(' ');
    const lines = [];
    let line = '';
    for (const w of words) {
        const test = line ? line + ' ' + w : w;
        if (ctx.measureText(test).width > maxW && line) {
            lines.push(line); line = w;
        } else { line = test; }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
}

/**
 * list-reveal
 * Bullet-point list that reveals items one by one.
 *
 * { type:'list-reveal', items:['Point one','Point two','Point three'],
 *   x:100, y:500, fontSize:48, color:'#fff',
 *   bullet:'▸', bulletColor:'#e8c84a', itemDur:0.9,
 *   lineHeight:1.7, animStyle:'slide-up' }
 */
function drawListReveal(ctx,l,W,H,t,dur){
    const items=l.items||[];if(!items.length)return;
    const x=l.x??80,y=l.y??H*0.35;
    const fs=l.fontSize??48,ff=l.fontFamily??'Arial Black,sans-serif';
    const color=l.color||'#ffffff';
    const bullet=l.bullet||'▸', bulletColor=l.bulletColor||'#e8c84a';
    const lh=(l.lineHeight??1.7)*fs;
    const itemDur=l.itemDur??Math.min((dur*0.8)/items.length, 1.2);
    const animStyle=l.animStyle||'slide-up';
    const maxW=l.maxWidth??W*0.78;

    ctx.save();
    ctx.font=`bold ${fs}px ${ff}`;
    const bulletW=ctx.measureText(bullet).width+16;

    // FIX: pre-wrap every item ONCE and build a true cumulative cursor that
    // accounts for items that wrap to 2+ lines. The old code placed every
    // item at `y + i*lh` (one line assumed per item), so any item that
    // actually wrapped made the next item start on top of its second line.
    // Cursor is built independent of reveal-time/opacity so items never
    // shift position as they animate in.
    const wrappedLines = items.map(item => wrapTextToLines(ctx, String(item), maxW - bulletW));
    const itemY = [];
    { let cursor = y;
      for (let i = 0; i < items.length; i++) { itemY.push(cursor); cursor += wrappedLines[i].length * lh; } }

    items.forEach((item,i)=>{
        const itemStart=i*itemDur*(l.stagger??0.7);
        const itemP=clamp((t-itemStart)/(itemDur*0.5));
        if(itemP<=0)return;

        const ep=itemP<0.5?2*itemP*itemP:-1+(4-2*itemP)*itemP;
        const iy=itemY[i];
        let dx=0,dy=0,alpha=1;

        switch(animStyle){
            case 'slide-up':  dy=30*(1-ep);alpha=ep;break;
            case 'slide-left':dx=-60*(1-ep);alpha=ep;break;
            case 'fade':      alpha=ep;break;
            case 'pop':       const sc2=0.3+ep*0.7;dx=(1-sc2)*-50;alpha=Math.min(1,ep*2);break;
            default:          alpha=ep;break;
        }

        ctx.save();
        ctx.globalAlpha*=alpha;
        ctx.translate(dx,dy);

        // Bullet
        ctx.font=`bold ${fs}px ${ff}`;
        ctx.fillStyle=bulletColor;ctx.textAlign='left';ctx.textBaseline='middle';
        ctx.shadowColor=bulletColor;ctx.shadowBlur=10;
        ctx.fillText(bullet,x,iy);ctx.shadowBlur=0;

        // Item text — uses the SAME pre-wrapped lines as the cursor above,
        // so what's drawn always matches what was measured.
        ctx.fillStyle=color;ctx.shadowColor='rgba(0,0,0,0.6)';ctx.shadowBlur=8;
        let lineY=iy;
        for (const line of wrappedLines[i]) {
            ctx.fillText(line,x+bulletW,lineY);
            lineY+=lh;
        }
        ctx.shadowBlur=0;
        ctx.restore();
    });

    ctx.restore();
}

/**
 * comparison
 * Side-labeled horizontal bars for comparing values.
 * Great for ranking, before/after, data comparisons.
 *
 * { type:'comparison',
 *   items:[
 *     {label:'Mansa Musa', value:400, color:'#e8c84a'},
 *     {label:'Elon Musk',  value:200, color:'#00cfff'},
 *   ],
 *   x:60, y:400, width:960, barHeight:70,
 *   fontSize:34, animDur:1.5, unit:'B' }
 */
function drawComparison(ctx,l,W,H,t,dur){
    const items=l.items||[];if(!items.length)return;
    const x=l.x??60,y=l.y??H*0.25;
    // FIX: clamp width so bars never exceed canvas bounds
    const w=Math.min(l.width??W*0.88, W-x-20);
    let bh=l.barHeight??70;
    const gap=(l.gap??1.6)*bh;
    let fs=l.fontSize??34;
    const ff=l.fontFamily??'Arial,sans-serif';
    const animDur=l.animDur??Math.min(dur*0.7,1.8);
    const p=clamp(t/animDur),ep=1-Math.pow(1-p,2.5);
    const max=Math.max(...items.map(i=>i.value??0));
    const labelW=l.labelWidth??w*0.30,barAreaW=w-labelW-20;
    const unit=l.unit||'';

    // FIX: auto-shrink barHeight + fontSize if total height would overflow canvas
    const CAPTION_SAFE = H * 0.84;  // don't draw below caption zone
    const totalH = items.length * gap;
    if (y + totalH > CAPTION_SAFE) {
        const scale = (CAPTION_SAFE - y) / totalH;
        bh   = Math.max(30, Math.floor(bh * scale));
        fs   = Math.max(18, Math.floor(fs * scale));
    }
    const safeGap = (l.gap??1.6)*bh;

    ctx.save();

    items.forEach((item,i)=>{
        const val=item.value??0,pct=(val/max)*ep;
        const barW=pct*barAreaW,by=y+i*safeGap;
        const c=item.color||`hsl(${i*60},80%,60%)`;

        // Label
        ctx.font=`bold ${fs}px ${ff}`;
        ctx.fillStyle=item.labelColor||'rgba(255,255,255,0.85)';
        ctx.textAlign='right';ctx.textBaseline='middle';
        ctx.fillText(String(item.label||''),x+labelW-10,by+bh/2);

        // Track
        ctx.fillStyle='rgba(255,255,255,0.07)';
        roundRect(ctx,x+labelW,by,barAreaW,bh,bh/2);ctx.fill();

        // Bar
        if(barW>0){
            const gr=ctx.createLinearGradient(x+labelW,0,x+labelW+barAreaW,0);
            gr.addColorStop(0,c);gr.addColorStop(1,c+'88');
            ctx.fillStyle=gr;ctx.shadowColor=c;ctx.shadowBlur=12;
            roundRect(ctx,x+labelW,by,barW,bh,bh/2);ctx.fill();ctx.shadowBlur=0;
        }

        // Value label
        if(ep>0.3&&barW>60){
            ctx.fillStyle='rgba(255,255,255,0.9)';ctx.font=`bold ${fs*0.9}px ${ff}`;
            ctx.textAlign='left';ctx.textBaseline='middle';
            ctx.fillText(`${val}${unit}`,x+labelW+barW+12,by+bh/2);
        }

        // Rank indicator on bar
        if(l.showRank!==false&&ep>0.5&&barW>bh){
            ctx.font=`bold ${fs*0.75}px ${ff}`;
            ctx.fillStyle='rgba(255,255,255,0.4)';
            ctx.textAlign='left';ctx.textBaseline='middle';
            ctx.fillText(`#${i+1}`,x+labelW+12,by+bh/2);
        }
    });

    // Optional title
    if(l.title){
        ctx.font=`bold ${fs*1.1}px ${ff}`;ctx.fillStyle='rgba(255,255,255,0.45)';
        ctx.textAlign='left';ctx.textBaseline='bottom';ctx.fillText(l.title,x,y-14);
    }

    ctx.restore();
}

/**
 * quote-card
 * Styled pull quote with large decorative quotation marks.
 *
 * { type:'quote-card', text:'Generosity that broke economies.',
 *   attribution:'— Historical Record, 1324',
 *   x:540, y:800, width:900,
 *   fontSize:54, color:'#ffffff', accentColor:'#e8c84a',
 *   animDur:0.6 }
 */
function drawQuoteCard(ctx,l,W,H,t){
    const x=l.x??W/2,y=l.y??H/2;
    const fs=l.fontSize??54,ff=l.fontFamily??'Georgia,serif';
    const color=l.color||'#ffffff',accent=l.accentColor||'#e8c84a';
    const maxW=l.width??W*0.83,anim=l.animDur??0.5;
    const p=clamp(t/anim),ep=1-Math.pow(1-p,2.5);

    ctx.save();
    ctx.globalAlpha*=ep;

    // Background card (optional)
    if(l.showCard!==false){
        ctx.fillStyle=l.cardColor||'rgba(0,0,0,0.42)';
        const cardH=fs*4+80;
        roundRect(ctx,x-maxW/2-30,y-cardH/2,maxW+60,cardH,20);
        ctx.fill();
    }

    // Opening quotation mark
    const qfs=fs*2.8;
    ctx.save();
    ctx.font=`bold ${qfs}px Georgia,serif`;
    ctx.fillStyle=accent;ctx.globalAlpha*=0.7;
    ctx.textAlign='left';ctx.textBaseline='top';
    ctx.fillText('\u201C',x-maxW/2-10,y-fs*1.8);
    ctx.restore();

    // Quote text
    ctx.font=`italic ${fs}px ${ff}`;ctx.fillStyle=color;
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.shadowColor='rgba(0,0,0,0.5)';ctx.shadowBlur=12;
    // Word wrap
    const words=String(l.text||'').split(' '),lines2=[];
    let line='';
    ctx.font=`italic ${fs}px ${ff}`;
    for(const w of words){
        const ts=line?line+' '+w:w;
        if(ctx.measureText(ts).width>maxW&&line){lines2.push(line);line=w;}else line=ts;
    }
    if(line)lines2.push(line);
    const lh=fs*1.35,th=(lines2.length-1)*lh;
    lines2.forEach((ln,i)=>{ctx.fillText(ln,x,y-th/2+i*lh);});
    ctx.shadowBlur=0;

    // Closing quotation mark
    ctx.save();
    ctx.font=`bold ${qfs}px Georgia,serif`;ctx.fillStyle=accent;ctx.globalAlpha*=0.7;
    ctx.textAlign='right';ctx.textBaseline='bottom';
    ctx.fillText('\u201D',x+maxW/2+10,y+th/2+fs*0.8);
    ctx.restore();

    // Attribution
    if(l.attribution){
        ctx.font=`${fs*0.52}px ${ff}`;ctx.fillStyle=accent;ctx.globalAlpha*=0.85;
        ctx.textAlign='center';ctx.textBaseline='top';
        ctx.fillText(l.attribution,x,y+th/2+fs*1.1);
    }

    // Accent lines left and right
    if(l.showLines!==false){
        const lw2=maxW*0.15;
        ctx.save();
        ctx.strokeStyle=accent;ctx.lineWidth=2;ctx.globalAlpha*=0.5;
        ctx.beginPath();ctx.moveTo(x-maxW/2,y+th/2+fs*1.85);ctx.lineTo(x-maxW/2+lw2,y+th/2+fs*1.85);ctx.stroke();
        ctx.beginPath();ctx.moveTo(x+maxW/2,y+th/2+fs*1.85);ctx.lineTo(x+maxW/2-lw2,y+th/2+fs*1.85);ctx.stroke();
        ctx.restore();
    }

    ctx.restore();
}

// ══════════════════════════════════════════════════════════════════════════
// HELPERS
// ══════════════════════════════════════════════════════════════════════════
function roundRect(ctx,x,y,w,h,r){
    r=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x+r,y);
    ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();
}
function drawStarShape(ctx,cx,cy,spikes,outer,inner){
    let rot=Math.PI/2*3,step=Math.PI/spikes;ctx.beginPath();ctx.moveTo(cx,cy-outer);
    for(let i=0;i<spikes;i++){ctx.lineTo(cx+Math.cos(rot)*outer,cy+Math.sin(rot)*outer);rot+=step;ctx.lineTo(cx+Math.cos(rot)*inner,cy+Math.sin(rot)*inner);rot+=step;}
    ctx.closePath();
}
function drawArrow(ctx,x1,y1,x2,y2,lw,color){
    const angle=Math.atan2(y2-y1,x2-x1),hl=lw*3;
    ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=lw;ctx.lineCap='round';
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2-Math.cos(angle)*hl,y2-Math.sin(angle)*hl);ctx.stroke();
    ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x2-Math.cos(angle-0.45)*hl*1.5,y2-Math.sin(angle-0.45)*hl*1.5);ctx.lineTo(x2-Math.cos(angle+0.45)*hl*1.5,y2-Math.sin(angle+0.45)*hl*1.5);ctx.closePath();ctx.fill();
}

// ════════════════════════════════════════════════════════════════════════
// COUNTDOWN-REVEAL  v1.0
// Dramatic 3-2-1 countdown then a big reveal — forces completion rate up.
// { type:'countdown-reveal', from:3, label:'THE NUMBER IS',
//   revealText:'$1.3M', revealColor:'#00ff88', revealSize:160,
//   countColor:'#ffffff', countSize:220, flashColor:'rgba(255,255,255,0.7)',
//   animDur:3.5 }
// ════════════════════════════════════════════════════════════════════════
function drawCountdownReveal(ctx, l, W, H, t, dur) {
    const from       = l.from ?? 3;
    const animDur    = l.animDur ?? (from + 0.8);
    const perCount   = (animDur - 0.6) / from;   // seconds per digit
    const revealAt   = from * perCount;

    ctx.save();
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    const cx = W / 2, cy = H / 2;

    if (t < revealAt) {
        // Countdown phase
        const countIdx  = Math.floor(t / perCount);            // 0-based
        const digit     = from - countIdx;
        const segT      = (t % perCount) / perCount;           // 0→1 within this digit
        const pulse     = 1 + 0.18 * Math.sin(segT * Math.PI);// breathe in then out
        const fade      = segT > 0.75 ? 1 - (segT - 0.75) / 0.25 : 1;

        // Outer ring
        const ringR = 200 * pulse;
        ctx.strokeStyle = (l.countColor ?? '#ffffff') + '44';
        ctx.lineWidth   = 4;
        ctx.beginPath(); ctx.arc(cx, cy, ringR, 0, Math.PI * 2); ctx.stroke();

        // Arc fill — fills as digit counts down
        ctx.strokeStyle = l.countColor ?? '#ffffff';
        ctx.lineWidth   = 8;
        ctx.shadowColor = l.countColor ?? '#ffffff';
        ctx.shadowBlur  = 30;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, -Math.PI/2, -Math.PI/2 + segT * Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur  = 0;

        // Digit
        const fs = l.countSize ?? 220;
        ctx.font        = `bold ${fs}px Impact, Arial Black`;
        ctx.fillStyle   = l.countColor ?? '#ffffff';
        ctx.globalAlpha *= fade;
        ctx.shadowColor = l.countColor ?? '#ffffff';
        ctx.shadowBlur  = 40;
        ctx.strokeStyle = 'rgba(0,0,0,0.9)';
        ctx.lineWidth   = 8;
        ctx.strokeText(String(digit), cx, cy);
        ctx.fillText(String(digit), cx, cy);
        ctx.shadowBlur  = 0;

    } else {
        // Reveal phase
        const revealAge = t - revealAt;
        const revealP   = Math.min(1, revealAge / 0.5);
        const elastic   = revealP < 0.6
            ? (revealP / 0.6) * 1.12
            : 1.12 - ((revealP - 0.6) / 0.4) * 0.12;

        // Flash
        if (revealAge < 0.18) {
            ctx.fillStyle = l.flashColor ?? 'rgba(255,255,255,0.65)';
            ctx.fillRect(0, 0, W, H);
        }

        // Label above
        if (l.label) {
            ctx.font      = `bold ${l.labelSize ?? 48}px Arial Black, Impact`;
            ctx.fillStyle = 'rgba(255,255,255,0.70)';
            ctx.strokeStyle= 'rgba(0,0,0,0.85)'; ctx.lineWidth = 5;
            ctx.strokeText(l.label, cx, cy - (l.revealSize ?? 160) * elastic * 0.75);
            ctx.fillText(l.label, cx, cy - (l.revealSize ?? 160) * elastic * 0.75);
        }

        // Reveal text
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(elastic, elastic);
        const rfs = l.revealSize ?? 160;
        ctx.font        = `bold ${rfs}px Impact, Arial Black`;
        ctx.fillStyle   = l.revealColor ?? '#00ff88';
        ctx.strokeStyle = 'rgba(0,0,0,0.90)'; ctx.lineWidth = 8;
        ctx.shadowColor = l.revealColor ?? '#00ff88';
        ctx.shadowBlur  = 55;
        ctx.strokeText(l.revealText ?? 'REVEAL', 0, 0);
        ctx.fillText(l.revealText ?? 'REVEAL', 0, 0);
        ctx.shadowBlur  = 0;
        ctx.restore();
    }
    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// POLL-CARD  v1.0
// Fake TikTok-style poll — two options, animated fill bars.
// { type:'poll-card', question:'Would you leave him?',
//   optionA:'YES 💔', optionB:'NO 😤',
//   colorA:'#ff3b5c', colorB:'#00cfff',
//   percentA:68,       // visual fill — shown after animReveal seconds
//   animReveal: 2.0,   // seconds before results animate in
//   animDur: 1.5 }
// ════════════════════════════════════════════════════════════════════════
function drawPollCard(ctx, l, W, H, t, dur) {
    const cx        = W / 2;
    const cy        = l.y ?? H * 0.52;
    const cardW     = Math.min(l.width ?? 920, W - 60);
    const cardH     = l.height ?? 380;
    const cardX     = cx - cardW / 2;
    const cardY     = cy - cardH / 2;
    const br        = l.borderRadius ?? 28;
    const entryP    = Math.min(1, t / 0.5);
    const slideY    = (1 - entryP) * 80;
    const revealAt  = l.animReveal ?? 1.8;
    const animDur   = l.animDur ?? 1.2;
    const revealP   = clamp((t - revealAt) / animDur);
    const pA        = (l.percentA ?? 65) / 100;
    const pB        = 1 - pA;
    const colorA    = l.colorA ?? '#ff3b5c';
    const colorB    = l.colorB ?? '#00cfff';
    const barH      = l.barHeight ?? 80;
    const gap       = 18;
    const ff        = l.fontFamily ?? 'Arial Black, Impact, sans-serif';

    ctx.save();
    ctx.translate(0, slideY);
    ctx.globalAlpha *= entryP;

    // Card background
    function rr2(x,y,w,h,r){ r=Math.min(r,w/2,h/2); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }

    rr2(cardX, cardY, cardW, cardH, br);
    ctx.fillStyle = 'rgba(10,10,20,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Question
    const qfs = l.questionSize ?? 42;
    ctx.font         = `bold ${qfs}px ${ff}`;
    ctx.fillStyle    = '#ffffff';
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle  = 'rgba(0,0,0,0.8)'; ctx.lineWidth = 5;
    const qy = cardY + qfs * 0.9;
    ctx.strokeText(l.question ?? 'Which side are you on?', cx, qy);
    ctx.fillText(l.question ?? 'Which side are you on?', cx, qy);

    // Option bars
    const barY1 = cardY + qfs * 1.9;
    const barY2 = barY1 + barH + gap;
    const bx    = cardX + 16;
    const bw    = cardW - 32;
    const bfs   = l.optionSize ?? 36;

    [[l.optionA ?? 'Option A', colorA, pA, barY1],
     [l.optionB ?? 'Option B', colorB, pB, barY2]
    ].forEach(([label, color, pct, by]) => {
        // Track
        rr2(bx, by, bw, barH, 14); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
        // Fill bar — animated
        const fillW = bw * pct * revealP;
        if (fillW > 28) {
            rr2(bx, by, fillW, barH, 14);
            const grad = ctx.createLinearGradient(bx, 0, bx + fillW, 0);
            grad.addColorStop(0, color + 'cc');
            grad.addColorStop(1, color);
            ctx.fillStyle = grad;
            ctx.fill();
        }
        // Label
        ctx.font      = `bold ${bfs}px ${ff}`;
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0,0,0,0.9)'; ctx.shadowBlur = 6;
        ctx.fillText(label, bx + 18, by + barH / 2);
        ctx.shadowBlur = 0;
        // Percentage
        if (revealP > 0.2) {
            ctx.font      = `bold ${bfs}px ${ff}`;
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'right';
            ctx.globalAlpha *= revealP;
            ctx.fillText(`${Math.round(pct * 100)}%`, bx + bw - 14, by + barH / 2);
            ctx.globalAlpha /= revealP;
        }
    });

    // "Vote in comments" nudge
    ctx.font      = `${28}px Arial`;
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Vote in the comments 👇', cx, barY2 + barH + 26);

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// TYPEWRITER-REVEAL  v1.0
// Full-scene text that types itself onto a dark background, character by
// character — forces viewers to wait for the sentence to finish.
// { type:'typewriter-reveal', lines:['Rule 1:','Never chase.','Build.'],
//   lineDelay:0.4,    // seconds gap between lines starting
//   charSpeed:0.045,  // seconds per character
//   fontSize:72, color:'#ffffff', highlightLastLine:'#e8c84a',
//   bgColor:'rgba(0,0,0,0.0)',    // transparent — overlays on existing bg
//   cursorColor:'#e8c84a', cursorChar:'|', showCursor:true }
// ════════════════════════════════════════════════════════════════════════
function drawTypewriterReveal(ctx, l, W, H, t, dur) {
    const lines      = l.lines ?? ['Type your text here.'];
    const charSpeed  = l.charSpeed ?? 0.042;
    const lineDelay  = l.lineDelay ?? 0.5;
    const fs         = l.fontSize ?? 72;
    const ff         = l.fontFamily ?? 'Arial Black, Impact, sans-serif';
    const color      = l.color ?? '#ffffff';
    const hlColor    = l.highlightLastLine ?? color;
    const cx         = W / 2;
    const startY     = l.y ?? H * 0.38;
    const lh         = fs * 1.45;
    const showCursor = l.showCursor !== false;
    const cursorChar = l.cursorChar ?? '|';
    const cursorCol  = l.cursorColor ?? '#e8c84a';
    const cursorBlink= Math.sin(t * 6) > 0;

    ctx.save();
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';

    lines.forEach((line, li) => {
        const lineStartT = li * lineDelay;
        if (t < lineStartT) return;

        const elapsed   = t - lineStartT;
        const charsShown= Math.floor(elapsed / charSpeed);
        const display   = String(line).slice(0, charsShown);
        const isLast    = li === lines.length - 1;
        const lineColor = isLast ? hlColor : color;
        const ly        = startY + li * lh;
        const isDone    = charsShown >= line.length;

        // Auto-shrink if too wide
        let actualFs = fs;
        ctx.font = `bold ${fs}px ${ff}`;
        const tw = ctx.measureText(line).width;
        if (tw > W * 0.88) {
            actualFs = Math.floor(fs * (W * 0.88 / tw) * 0.96);
            ctx.font = `bold ${actualFs}px ${ff}`;
        }

        ctx.strokeStyle = 'rgba(0,0,0,0.92)'; ctx.lineWidth = 7; ctx.lineJoin = 'round';
        ctx.fillStyle   = lineColor;
        ctx.shadowColor = lineColor; ctx.shadowBlur = isLast ? 30 : 0;

        ctx.strokeText(display, cx, ly);
        ctx.fillText(display, cx, ly);
        ctx.shadowBlur = 0;

        // Cursor on the currently-typing line
        if (showCursor && !isDone && cursorBlink) {
            const doneW = ctx.measureText(display).width;
            ctx.font      = `bold ${actualFs}px monospace`;
            ctx.fillStyle = cursorCol;
            ctx.shadowColor= cursorCol; ctx.shadowBlur = 15;
            ctx.fillText(cursorChar, cx + doneW / 2 + actualFs * 0.3, ly);
            ctx.shadowBlur = 0;
        }
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// AUDIO-REACTIVE-BORDER  v1.0
// Pulsing coloured border that breathes with the audio amplitude.
// Uses the live `amp` value (0-1) passed from the engine.
// { type:'audio-reactive-border',
//   color:'#e8c84a', color2:'#ff3b5c',  // gradient across border
//   thickness:12,                         // px
//   glowBlur:40,
//   minAlpha:0.15, maxAlpha:0.90,
//   cornerRadius:0 }
// ════════════════════════════════════════════════════════════════════════
function drawAudioReactiveBorder(ctx, l, W, H, t, amp, state) {
    const safeAmp = typeof amp === 'number' ? amp : 0.3;

    // Beat-sync: if a beat timeline is present, layer the kick pulse on top of amp
    // This makes the border explode on kick hits — much more cinematic than amp alone
    const kickPulse  = state?.onKick  ? state.onKick()  : 0;
    const snarePulse = state?.onSnare ? state.onSnare() : 0;
    const beatBoost  = Math.max(kickPulse * 0.9, snarePulse * 0.5);
    const combinedAmp = Math.min(1, safeAmp + beatBoost);

    const minA      = l.minAlpha ?? 0.12;
    const maxA      = l.maxAlpha ?? 0.88;
    const alpha     = minA + (maxA - minA) * combinedAmp;
    const thickness = (l.thickness ?? 12) * (0.7 + 0.3 * combinedAmp);
    const blur      = (l.glowBlur ?? 38) * (0.4 + 0.6 * combinedAmp);
    const cr        = l.cornerRadius ?? 0;
    const c1        = l.color  ?? '#e8c84a';
    const c2        = l.color2 ?? '#ff3b5c';

    // On kick: flash to kick-color if set
    const flashColor = kickPulse > 0.7 ? (l.kickColor ?? c1) : c1;

    // Gradient going around the frame
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0,   flashColor);
    grad.addColorStop(0.5, c2);
    grad.addColorStop(1,   flashColor);

    ctx.save();
    ctx.globalAlpha   = alpha;
    ctx.strokeStyle   = grad;
    ctx.lineWidth     = thickness;
    ctx.shadowColor   = flashColor;
    ctx.shadowBlur    = blur;
    ctx.lineCap       = 'round';
    ctx.lineJoin      = 'round';

    const off = thickness / 2;
    if (cr > 0) {
        ctx.beginPath();
        ctx.moveTo(off + cr, off);
        ctx.arcTo(W - off, off,     W - off, H - off, cr);
        ctx.arcTo(W - off, H - off, off,     H - off, cr);
        ctx.arcTo(off,     H - off, off,     off,     cr);
        ctx.arcTo(off,     off,     W - off, off,     cr);
        ctx.closePath();
    } else {
        ctx.beginPath();
        ctx.rect(off, off, W - thickness, H - thickness);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// FAKE-CHAT  v1.0
// Animated iMessage-style chat bubbles that type in one by one.
// Messages can come from 'left' (her/them) or 'right' (you).
// Perfect for relationship content — "what to say when she goes cold",
// "the text that changes everything", "how high-value men reply".
//
// { type:'fake-chat',
//   phoneFrame: true,            // draw phone bezel around chat
//   bgColor: '#000000',          // chat background
//   messages: [
//     { from:'left',  text:'Hey... you ok?',        delay:0.0 },
//     { from:'right', text:'Yeah. Just busy.',       delay:1.2, typing:0.8 },
//     { from:'left',  text:'Oh. ok 😐',              delay:2.8 },
//     { from:'right', text:'',                        delay:4.0, status:'Read 9:41 AM' },
//   ],
//   leftName:  'Her',
//   rightName: 'You',
//   leftColor:  '#e5e5ea',   // bubble bg
//   rightColor: '#0b84fe',
//   leftText:   '#000000',
//   rightText:  '#ffffff',
//   fontSize:   36,
//   x: 60, y: 300, width: 960,
// }
// ════════════════════════════════════════════════════════════════════════
function drawFakeChat(ctx, l, W, H, t, dur) {
    const messages  = l.messages ?? [];
    const chatX     = l.x ?? 60;
    const chatY     = l.y ?? 260;
    const chatW     = Math.min(l.width ?? 960, W - chatX * 2);
    const fs        = l.fontSize ?? 36;
    const ff        = l.fontFamily ?? '-apple-system, Arial, sans-serif';
    const lcol      = l.leftColor  ?? '#e5e5ea';
    const rcol      = l.rightColor ?? '#0b84fe';
    const ltxt      = l.leftText   ?? '#000000';
    const rtxt      = l.rightText  ?? '#ffffff';
    const bpad      = 20;
    const br        = 22;
    const maxBubbleW= chatW * 0.72;
    const tailSize  = 12;

    // Typing indicator dots
    function drawTyping(bx, by, bw, bh, color) {
        const dotR = 6, spacing = 20;
        const dcx  = bx + bpad + dotR;
        const dcy  = by + bh / 2;
        for (let d = 0; d < 3; d++) {
            const bounce = Math.sin(t * 6 + d * 0.9) * 5;
            ctx.beginPath();
            ctx.arc(dcx + d * spacing, dcy + bounce, dotR, 0, Math.PI * 2);
            ctx.fillStyle = color === lcol ? '#8e8e93' : '#ffffffaa';
            ctx.fill();
        }
    }

    function rr2(x,y,w,h,r){ r=Math.min(r,w/2,h/2,1); ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath(); }

    ctx.save();
    ctx.font = `${fs}px ${ff}`;

    let curY = chatY;

    messages.forEach((msg, mi) => {
        const msgDelay  = msg.delay ?? mi * 1.2;
        const typingDur = msg.typing ?? 0.6;
        const isLeft    = msg.from !== 'right';
        const bgCol     = isLeft ? lcol : rcol;
        const fgCol     = isLeft ? ltxt : rtxt;

        if (t < msgDelay) return;

        const msgAge = t - msgDelay;
        const isTyping = msgAge < typingDur;
        const showP    = isTyping ? 0 : Math.min(1, (msgAge - typingDur) / 0.25);

        if (showP <= 0 && !isTyping) return;

        ctx.globalAlpha = showP > 0 ? showP : 1;

        const text      = msg.text ?? '';
        const isEmpty   = text.trim() === '' && !msg.status;

        // Measure bubble
        ctx.font = `${fs}px ${ff}`;
        const words     = text.split(' ');
        // Word-wrap
        const wlines    = [];
        let cur         = '';
        for (const w of words) {
            const test = cur ? cur + ' ' + w : w;
            if (ctx.measureText(test).width > maxBubbleW - bpad * 2) {
                if (cur) wlines.push(cur);
                cur = w;
            } else { cur = test; }
        }
        if (cur) wlines.push(cur);
        if (wlines.length === 0 && !isTyping) wlines.push('');

        const lineH   = fs * 1.35;
        const bw      = isTyping ? 90 :
                        Math.min(Math.max(...wlines.map(wl => ctx.measureText(wl).width)) + bpad * 2, maxBubbleW);
        const bh      = isTyping ? fs * 1.4 : wlines.length * lineH + bpad * 1.2;
        const bx      = isLeft ? chatX : chatX + chatW - bw;
        const by      = curY;

        // Bubble bg
        ctx.shadowColor = 'rgba(0,0,0,0.22)';
        ctx.shadowBlur  = 10;
        rr2(bx, by, bw, bh, br);
        ctx.fillStyle = bgCol;
        ctx.fill();
        ctx.shadowBlur = 0;

        // Tail
        const tailX = isLeft ? bx - 1 : bx + bw + 1;
        const tailY = by + bh - tailSize * 1.5;
        ctx.beginPath();
        if (isLeft) {
            ctx.moveTo(tailX, tailY);
            ctx.lineTo(tailX + tailSize, tailY + tailSize);
            ctx.lineTo(tailX, tailY + tailSize * 1.8);
        } else {
            ctx.moveTo(tailX, tailY);
            ctx.lineTo(tailX - tailSize, tailY + tailSize);
            ctx.lineTo(tailX, tailY + tailSize * 1.8);
        }
        ctx.fillStyle = bgCol;
        ctx.fill();

        if (isTyping) {
            drawTyping(bx, by, bw, bh, bgCol);
        } else {
            // Text
            ctx.font         = `${fs}px ${ff}`;
            ctx.fillStyle    = fgCol;
            ctx.textAlign    = 'left';
            ctx.textBaseline = 'top';
            wlines.forEach((wl, wi) => {
                ctx.fillText(wl, bx + bpad, by + bpad * 0.6 + wi * lineH);
            });
        }

        // Status line (Read / Delivered)
        if (msg.status && !isTyping && showP > 0.8) {
            ctx.font      = `${fs * 0.65}px ${ff}`;
            ctx.fillStyle = 'rgba(255,255,255,0.45)';
            ctx.textAlign = isLeft ? 'left' : 'right';
            ctx.textBaseline = 'top';
            const sx = isLeft ? bx : bx + bw;
            ctx.fillText(msg.status, sx, by + bh + 4);
        }

        curY += bh + (isLeft ? 14 : 12);
        ctx.globalAlpha = 1;
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
/**
 * Renders a vertical split-screen with two sides — perfect for
 * "Him vs Her", "Wrong vs Right", "Before vs After", relationship comparisons.
 *
 * Each side has its own:
 *   - Background image (from picsum/URL) OR solid colour
 *   - Colour overlay tint
 *   - Header label (e.g. "HIM", "HER", "WRONG", "RIGHT")
 *   - Body text (multi-line, word-wrapped)
 *   - Label colour
 *
 * The divider line animates in (grows from centre) and pulses.
 * Each side slides in from its edge on entry.
 *
 * Config shape:
 * {
 *   type: 'split-screen',
 *
 *   // Layout
 *   split:       0.5,          // 0-1 where the divider sits (default centre)
 *   dividerColor:'#ffffff',    // divider line colour
 *   dividerWidth: 4,           // px
 *   dividerGlow:  true,
 *   dividerIcon: '⚡',         // optional emoji/symbol in divider centre
 *   animDur:     0.6,          // how long the slide-in takes
 *
 *   left: {
 *     image:       'https://picsum.photos/seed/abc/1080/1920',  // optional
 *     color:       '#0a0010',    // bg colour if no image
 *     tint:        'rgba(80,0,120,0.55)',  // overlay on top of image
 *     label:       'HER',
 *     labelColor:  '#ff6b9d',
 *     labelSize:   72,
 *     labelY:      340,          // Y position of label
 *     bodyText:    'Sends 3\nread receipts\nand waits.',
 *     bodyColor:   '#ffffff',
 *     bodySize:    44,
 *     bodyY:       520,
 *     emoji:       '😭',         // large emoji shown below body
 *     emojiSize:   110,
 *     emojiY:      820,
 *   },
 *
 *   right: {
 *     image:       'https://picsum.photos/seed/xyz/1080/1920',
 *     color:       '#000a10',
 *     tint:        'rgba(0,60,100,0.55)',
 *     label:       'HIM',
 *     labelColor:  '#00cfff',
 *     labelSize:   72,
 *     labelY:      340,
 *     bodyText:    'Leaves it\non read and\ngoes to the gym.',
 *     bodyColor:   '#ffffff',
 *     bodySize:    44,
 *     bodyY:       520,
 *     emoji:       '💪',
 *     emojiSize:   110,
 *     emojiY:      820,
 *   },
 * }
 */
async function drawSplitScreen(ctx, l, W, H, t, dur, loadImage) {
    const splitX   = Math.round((l.split ?? 0.5) * W);
    const animDur  = l.animDur ?? 0.5;
    const slideP   = clamp(t / animDur);                        // 0→1 entry
    const eP       = 1 - Math.pow(1 - slideP, 3);              // ease-out-cubic
    const divW     = l.dividerWidth ?? 4;
    const divColor = l.dividerColor ?? '#ffffff';
    const divGlow  = l.dividerGlow !== false;
    const divIcon  = l.dividerIcon ?? null;

    const sides = [
        { cfg: l.left,  x: 0,      w: splitX,    dir: -1 },   // slides in from left
        { cfg: l.right, x: splitX, w: W - splitX, dir:  1 },   // slides in from right
    ];

    for (const { cfg, x, w, dir } of sides) {
        if (!cfg) continue;
        const slideOffset = (1 - eP) * w * dir;

        ctx.save();
        // Clip to this side's column
        ctx.beginPath();
        ctx.rect(x, 0, w, H);
        ctx.clip();
        ctx.translate(slideOffset, 0);

        // ── Background ────────────────────────────────────────────────────
        if (cfg.image) {
            let img;
            try { img = await getCachedImage(loadImage, cfg.image); } catch { img = null; }
            if (img) {
                const scale = Math.max(w / img.width, H / img.height);
                const iw = img.width * scale, ih = img.height * scale;
                ctx.drawImage(img, x + (w - iw) / 2, (H - ih) / 2, iw, ih);
            } else {
                ctx.fillStyle = cfg.color ?? '#111';
                ctx.fillRect(x, 0, w, H);
            }
        } else {
            ctx.fillStyle = cfg.color ?? '#111';
            ctx.fillRect(x, 0, w, H);
        }

        // ── Colour tint overlay ───────────────────────────────────────────
        if (cfg.tint) {
            ctx.fillStyle = cfg.tint;
            ctx.fillRect(x, 0, w, H);
        }

        // ── Label (HIM / HER / WRONG / RIGHT etc) ────────────────────────
        if (cfg.label) {
            const lfs  = cfg.labelSize ?? 72;
            const lff  = cfg.labelFont ?? 'Impact, Arial Black, sans-serif';
            const lcol = cfg.labelColor ?? '#ffffff';
            const lY   = cfg.labelY ?? 320;
            const cx   = x + w / 2;

            ctx.save();
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'middle';
            ctx.font         = `bold ${lfs}px ${lff}`;

            // Glow
            ctx.shadowColor  = lcol;
            ctx.shadowBlur   = 28;
            ctx.fillStyle    = lcol;
            // Stroke for legibility
            ctx.strokeStyle  = 'rgba(0,0,0,0.85)';
            ctx.lineWidth    = 6;
            ctx.lineJoin     = 'round';
            ctx.strokeText(cfg.label, cx, lY);
            ctx.fillText(cfg.label, cx, lY);
            ctx.shadowBlur   = 0;
            ctx.restore();
        }

        // ── Body text (multi-line, centred) ───────────────────────────────
        if (cfg.bodyText) {
            const bfs   = cfg.bodySize ?? 44;
            const bff   = cfg.bodyFont ?? 'Arial Black, sans-serif';
            const bcol  = cfg.bodyColor ?? '#ffffff';
            const bY    = cfg.bodyY ?? 500;
            const cx    = x + w / 2;
            const lines = String(cfg.bodyText).split('\n');
            const lh    = bfs * 1.35;

            ctx.save();
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'middle';
            ctx.font         = `bold ${bfs}px ${bff}`;
            ctx.strokeStyle  = 'rgba(0,0,0,0.90)';
            ctx.lineWidth    = 5;
            ctx.lineJoin     = 'round';

            // Auto-shrink if any line too wide
            let actualFs = bfs;
            const maxLineW = w * 0.88;
            for (const line of lines) {
                if (ctx.measureText(line).width > maxLineW) {
                    actualFs = Math.floor(bfs * (maxLineW / ctx.measureText(line).width) * 0.95);
                    actualFs = Math.max(actualFs, 22);
                    ctx.font = `bold ${actualFs}px ${bff}`;
                    break;
                }
            }

            lines.forEach((line, i) => {
                const ly = bY + i * (actualFs * 1.35);
                ctx.fillStyle = bcol;
                ctx.shadowColor = 'rgba(0,0,0,0.8)';
                ctx.shadowBlur  = 8;
                ctx.strokeText(line, cx, ly);
                ctx.fillText(line, cx, ly);
            });
            ctx.shadowBlur = 0;
            ctx.restore();
        }

        // ── Emoji ─────────────────────────────────────────────────────────
        if (cfg.emoji) {
            const es = cfg.emojiSize ?? 100;
            const eY = cfg.emojiY ?? 820;
            const cx = x + w / 2;
            const bounce = 1 + 0.06 * Math.sin(t * 3.5);
            ctx.save();
            ctx.translate(cx, eY);
            ctx.scale(bounce, bounce);
            ctx.font         = `${es}px Arial`;
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(cfg.emoji, 0, 0);
            ctx.restore();
        }

        ctx.restore(); // end clip + translate
    }

    // ── Divider line — grows from centre top to bottom ────────────────────
    const lineP   = clamp(t / (animDur * 0.7));
    const lineH   = H * lineP;
    const lineY0  = (H - lineH) / 2;

    if (divGlow) {
        ctx.shadowColor = divColor;
        ctx.shadowBlur  = 18;
    }
    ctx.strokeStyle = divColor;
    ctx.lineWidth   = divW;
    ctx.lineCap     = 'round';
    ctx.beginPath();
    ctx.moveTo(splitX, lineY0);
    ctx.lineTo(splitX, lineY0 + lineH);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // ── Divider centre icon ───────────────────────────────────────────────
    if (divIcon && lineP > 0.9) {
        const iconAlpha = clamp((lineP - 0.9) / 0.1);
        const iconBounce = 1 + 0.08 * Math.sin(t * 4.0);
        ctx.save();
        ctx.globalAlpha = iconAlpha;
        ctx.translate(splitX, H / 2);
        ctx.scale(iconBounce, iconBounce);

        // Circle bg
        ctx.beginPath();
        ctx.arc(0, 0, 42, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,0.75)';
        ctx.fill();
        ctx.strokeStyle = divColor;
        ctx.lineWidth   = divW;
        ctx.stroke();

        // Icon
        ctx.font         = '46px Arial';
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(divIcon, 0, 2);
        ctx.restore();
    }
}


// ════════════════════════════════════════════════════════════════════════
// LYRICS-LINE  v1.0
// ════════════════════════════════════════════════════════════════════════
function drawLyricsLine(ctx, l, W, H, t, amp) {
    const track    = l.lyricsTrack;
    if (!track || !track.lines || !track.lines.length) return;
    const lines    = track.lines;
    const fs       = l.fontSize   ?? 72;
    const ff       = l.fontFamily ?? 'Impact, Arial Black, sans-serif';
    const actCol   = l.activeColor  ?? '#e8c84a';
    const penCol   = l.pendingColor ?? '#ffffff';
    const doneCol  = l.doneColor    ?? 'rgba(255,255,255,0.38)';
    const strkCol  = l.strokeColor  ?? 'rgba(0,0,0,0.90)';
    const strkW    = l.strokeWidth  ?? 6;
    const glowCol  = l.glowColor    ?? actCol;
    const glowBlur = l.glowBlur     ?? 30;
    const revDur   = l.lineRevealDur ?? 0.20;
    const safeAmp  = typeof amp === 'number' ? amp : 0.3;
    let baseY;
    switch (l.position) {
        case 'top':    baseY = H * 0.14; break;
        case 'middle': baseY = H * 0.50; break;
        default:       baseY = H * 0.80; break;
    }
    baseY += (l.yOffset ?? 0);
    ctx.save();
    const curLineIdx = lines.findIndex(ln => t >= ln.start && t < ln.end);
    const showIdxes  = [];
    if (curLineIdx >= 0)     showIdxes.push(curLineIdx);
    if (curLineIdx > 0)      showIdxes.unshift(curLineIdx - 1);
    if (curLineIdx + 1 < lines.length && t >= lines[curLineIdx+1].start - 0.1)
        showIdxes.push(curLineIdx + 1);
    showIdxes.forEach(li => {
        const line    = lines[li]; if (!line) return;
        const isPrev  = li < curLineIdx;
        const isNext  = li > curLineIdx;
        const slideAge= t - line.start;
        const slideOut= t - line.end;
        const eIn     = Math.min(1, 1 - Math.pow(1 - Math.min(1, Math.max(0, slideAge/revDur)), 3));
        const fadeOut = isPrev ? Math.max(0, 1 - slideOut / 0.3) : 1;
        if (fadeOut <= 0) return;
        const lineY   = baseY + (isNext ? fs*1.6 : 0) + (1-eIn)*40;
        ctx.globalAlpha = fadeOut * (isNext ? 0.35 : 1);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `bold ${fs}px ${ff}`;
        const words = line.words;
        let totalW = words.reduce((s,w)=>s+ctx.measureText(w.word+' ').width,0);
        let actualFs = fs;
        if (totalW > W*0.90) {
            actualFs = Math.max(28, Math.floor(fs*(W*0.90/totalW)*0.96));
            ctx.font = `bold ${actualFs}px ${ff}`;
            totalW   = words.reduce((s,w)=>s+ctx.measureText(w.word+' ').width,0);
        }
        let wordX = W/2 - totalW/2;
        words.forEach(wt => {
            const ww       = ctx.measureText(wt.word+' ').width;
            const isSpoken = t >= wt.end;
            const isCur    = t >= wt.start && t < wt.end;
            const wordCol  = isCur ? actCol : isSpoken ? doneCol : penCol;
            const ps       = isCur ? (1 + 0.06*safeAmp) : 1;
            ctx.save();
            ctx.translate(wordX+ww/2, lineY); ctx.scale(ps,ps);
            ctx.font=`bold ${actualFs}px ${ff}`; ctx.textAlign='center'; ctx.textBaseline='middle';
            ctx.strokeStyle=strkCol; ctx.lineWidth=strkW; ctx.lineJoin='round'; ctx.fillStyle=wordCol;
            if (isCur) { ctx.shadowColor=glowCol; ctx.shadowBlur=glowBlur*(0.5+0.5*safeAmp); }
            ctx.strokeText(wt.word,0,0); ctx.fillText(wt.word,0,0);
            ctx.shadowBlur=0; ctx.restore();
            wordX += ww;
        });
    });
    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// PHONE-MOCKUP  v1.0
// ════════════════════════════════════════════════════════════════════════
/**
 * Renders a realistic iPhone-style phone bezel around screen content.
 * The content inside the phone can be:
 *   - An image (src)
 *   - A fake-chat layer rendered inside it (chat: [...messages])
 *   - A solid colour + text
 *
 * Perfect for: "POV: you send this text", notification screenshots,
 * app screenshots, DM conversations, relationship content.
 *
 * { type: 'phone-mockup',
 *   x: 90,              // left edge of phone (default centered)
 *   y: 180,             // top edge of phone
 *   phoneW: 900,        // phone outer width  (default 900)
 *   phoneH: 1560,       // phone outer height (default 1560)
 *   color: '#1c1c1e',   // phone body colour
 *   screenColor: '#000',
 *   notchStyle: 'island', // 'island' (Dynamic Island) | 'notch' | 'none'
 *   showButtons: true,
 *   screenPad: 0,       // inner padding inside screen
 *
 *   // Content inside the screen — pick ONE:
 *   src: 'https://picsum.photos/seed/x/800/1400',  // image fills screen
 *   screenBg: '#000',    // solid bg colour for text/chat content
 *
 *   // Optional: status bar text
 *   carrier: 'Vodacom',
 *   time: '9:41',
 *   batteryPct: 85,
 *
 *   // Optional: app header bar (like iMessage)
 *   appHeader: { name: 'Sarah ❤️', avatar: null, online: true },
 *
 *   // Optional: render fake chat INSIDE the phone
 *   // Same format as the standalone fake-chat layer
 *   chat: {
 *     messages: [...],
 *     leftColor: '#e5e5ea',
 *     rightColor: '#0b84fe',
 *     fontSize: 28,
 *   },
 * }
 */
async function drawPhoneMockup(ctx, l, W, H, t, dur, loadImage) {
    const pW    = Math.min(l.phoneW ?? 900, W - 40);
    const pH    = l.phoneH ?? Math.round(pW * 1.96);
    const px    = l.x ?? (W - pW) / 2;
    const py    = l.y ?? (H - pH) / 2;
    const br    = pW * 0.09;                    // corner radius
    const body  = l.color ?? '#1c1c1e';
    const entryP = Math.min(1, t / (l.animDur ?? 0.5));
    const eP    = 1 - Math.pow(1 - entryP, 3);
    const slideY = (1 - eP) * 60;

    ctx.save();
    ctx.translate(0, slideY);
    ctx.globalAlpha *= eP;

    // ── Phone body shadow ─────────────────────────────────────────────
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur  = 40;
    ctx.shadowOffsetY = 14;

    // Phone body
    function rr(x, y, w, h, r) {
        r = Math.min(r, w/2, h/2);
        ctx.beginPath();
        ctx.moveTo(x+r, y);
        ctx.arcTo(x+w, y, x+w, y+h, r);
        ctx.arcTo(x+w, y+h, x, y+h, r);
        ctx.arcTo(x, y+h, x, y, r);
        ctx.arcTo(x, y, x+w, y, r);
        ctx.closePath();
    }

    rr(px, py, pW, pH, br);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;

    // Phone edge highlight
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth   = 2;
    ctx.stroke();

    // ── Screen area ───────────────────────────────────────────────────
    const sPad  = pW * 0.025;
    const sTopPad = pW * 0.055;    // top gap for notch
    const sBotPad = pW * 0.055;
    const sx    = px + sPad;
    const sy    = py + sTopPad;
    const sw    = pW - sPad * 2;
    const sh    = pH - sTopPad - sBotPad;
    const sbr   = br * 0.78;

    rr(sx, sy, sw, sh, sbr);
    ctx.fillStyle = l.screenBg ?? l.screenColor ?? '#000000';
    ctx.fill();

    // Clip everything inside screen
    ctx.save();
    rr(sx, sy, sw, sh, sbr);
    ctx.clip();

    // ── Screen image ──────────────────────────────────────────────────
    if (l.src) {
        let img;
        try { img = await getCachedImage(loadImage, l.src); } catch { img = null; }
        if (img) {
            const scale = Math.max(sw / img.width, sh / img.height);
            const iw = img.width * scale, ih = img.height * scale;
            ctx.drawImage(img, sx + (sw - iw)/2, sy + (sh - ih)/2, iw, ih);
        }
    }

    // ── Status bar ────────────────────────────────────────────────────
    const sbH   = sh * 0.056;
    const sbY   = sy + sbH * 0.1;
    const sfs   = sbH * 0.70;
    const carrier = l.carrier ?? '';
    const timeStr = l.time ?? '9:41';

    ctx.font      = `bold ${sfs}px -apple-system, Arial, sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign    = 'left';
    if (carrier) ctx.fillText(carrier, sx + sw * 0.06, sbY + sbH/2);
    ctx.textAlign = 'right';
    // Battery icon
    const bPct = (l.batteryPct ?? 80) / 100;
    const bW = sfs * 1.6, bH = sfs * 0.75;
    const bx = sx + sw - sw*0.05 - bW, by = sbY + sbH/2 - bH/2;
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, bW * 0.9, bH);
    ctx.fillStyle = bPct > 0.2 ? '#34c759' : '#ff3b30';
    ctx.fillRect(bx + 1.5, by + 1.5, (bW * 0.9 - 3) * bPct, bH - 3);
    // Time
    ctx.font = `bold ${sfs}px -apple-system, Arial`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(timeStr, sx + sw/2, sbY + sbH/2);

    // ── App header bar (optional) ─────────────────────────────────────
    let contentStartY = sy + sbH * 1.3;
    if (l.appHeader) {
        const ah     = l.appHeader;
        const aHH    = sh * 0.09;
        const aY     = contentStartY;
        contentStartY += aHH + sh * 0.01;

        ctx.fillStyle = 'rgba(28,28,30,0.96)';
        ctx.fillRect(sx, aY, sw, aHH);

        // Back arrow
        ctx.strokeStyle = '#0b84fe';
        ctx.lineWidth   = 2.5;
        ctx.lineCap     = 'round';
        ctx.beginPath();
        ctx.moveTo(sx + sw*0.07, aY + aHH/2);
        ctx.lineTo(sx + sw*0.04, aY + aHH/2);
        ctx.stroke();

        // Avatar circle
        const avR  = aHH * 0.35;
        const avCX = sx + sw * 0.5, avCY = aY + aHH * 0.5;
        ctx.beginPath();
        ctx.arc(avCX, avCY, avR, 0, Math.PI * 2);
        ctx.fillStyle = '#636366';
        ctx.fill();
        if (ah.online) {
            ctx.beginPath();
            ctx.arc(avCX + avR*0.65, avCY + avR*0.65, avR*0.28, 0, Math.PI*2);
            ctx.fillStyle = '#34c759';
            ctx.fill();
        }

        // Name
        const nhFs = aHH * 0.30;
        ctx.font      = `bold ${nhFs}px -apple-system, Arial`;
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ah.name ?? '', avCX, avCY + avR + nhFs * 0.75);

        // Separator
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth   = 1;
        ctx.beginPath();
        ctx.moveTo(sx, aY + aHH);
        ctx.lineTo(sx + sw, aY + aHH);
        ctx.stroke();
    }

    // ── Chat inside screen (optional) ─────────────────────────────────
    if (l.chat) {
        const chatLayer = {
            ...l.chat,
            type: 'fake-chat',
            x: sx + 8,
            y: contentStartY + 8,
            width: sw - 16,
            phoneFrame: false,
        };
        // Scale font to fit inside phone screen
        if (!chatLayer.fontSize) chatLayer.fontSize = Math.round(sw * 0.038);
        drawFakeChat(ctx, chatLayer, W, H, t, dur);
    }

    ctx.restore();  // end screen clip

    // ── Dynamic Island / notch ────────────────────────────────────────
    const ns = l.notchStyle ?? 'island';
    if (ns === 'island') {
        const iW = pW * 0.30, iH = sTopPad * 0.50;
        const ix = px + pW/2 - iW/2, iy = py + sTopPad * 0.18;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(ix, iy, iW, iH, iH/2)
                      : (ctx.beginPath(), ctx.arc(ix + iH/2, iy + iH/2, iH/2, 0, Math.PI*2), ctx.arc(ix + iW - iH/2, iy + iH/2, iH/2, 0, Math.PI*2));
        ctx.fillStyle = '#000000';
        ctx.fill();
    } else if (ns === 'notch') {
        const nW = pW * 0.42, nH = sTopPad * 0.55;
        const nx = px + pW/2 - nW/2, ny = py;
        ctx.beginPath();
        ctx.rect(nx, ny, nW, nH);
        ctx.fillStyle = '#000';
        ctx.fill();
    }

    // ── Side buttons ─────────────────────────────────────────────────
    if (l.showButtons !== false) {
        const btnW = pW * 0.022, btnR = btnW / 2;
        ctx.fillStyle = 'rgba(80,80,90,0.9)';
        // Power button (right side)
        const bx2 = px + pW - btnW * 0.5;
        [pH*0.28, pH*0.28 + pW*0.18].forEach(by2 => {
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(bx2, py + by2, btnW, pW*0.14, btnR)
                          : ctx.rect(bx2, py + by2, btnW, pW*0.14);
            ctx.fill();
        });
        // Volume buttons (left side)
        const bxL = px - btnW * 0.5;
        [pH*0.22, pH*0.35, pH*0.35 + pW*0.16].forEach(by2 => {
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(bxL, py + by2, btnW, pW*0.13, btnR)
                          : ctx.rect(bxL, py + by2, btnW, pW*0.13);
            ctx.fill();
        });
    }

    // ── Home indicator bar ────────────────────────────────────────────
    const hiW = pW * 0.28;
    const hiH = pH * 0.006;
    const hiX = px + pW/2 - hiW/2;
    const hiY = py + pH - sBotPad * 0.45;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(hiX, hiY, hiW, hiH, hiH/2)
                  : ctx.fillRect(hiX, hiY, hiW, hiH);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fill();

    ctx.restore();
}

module.exports = { drawLayer, prepareScene };