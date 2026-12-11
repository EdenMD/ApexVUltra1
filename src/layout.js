'use strict';
/**
 * layout.js — APEX Engine Relative Layout System v1.0
 * ─────────────────────────────────────────────────────────────────────────
 * A pre-render layout pass that computes x/y for layers that declare a
 * layout container, using the same mental model as XML/Android layouts.
 *
 * HOW IT WORKS:
 *   Before any frame is drawn, resolveLayout() walks every scene.
 *   Layers inside a { layout: { type: ... } } container get their x/y
 *   computed automatically. Layers with hardcoded x/y and no layout
 *   declaration are left completely untouched — backward compatible.
 *
 * LAYOUT TYPES:
 *   linear   — children stack top-to-bottom or left-to-right with a gap
 *   stack    — children sit on top of each other (same position, z by order)
 *   relative — each child positions itself relative to a named sibling
 *   grid     — children fill a rows×cols grid (great for stat/icon rows)
 *   anchor   — children snap to one of 9 compass points (top-left, center, ...)
 *   flex     — real CSS flexbox port: direction, wrap, justify, align, gap
 *   css      — literal CSS-style insets per child: top/left/right/bottom
 *              (px or '%'), plus translate:[x%,y%] for the classic
 *              translate(-50%,-50%) centering trick
 *   absolute — opt-in passthrough (current default behaviour, no-op)
 *
 * `flex` and `css` exist for anything the named presets above don't cover
 * cleanly — same escape hatch CSS itself provides when a design doesn't fit
 * a named layout mode. The others stay because they're faster to write for
 * their common case; nothing here replaces anything.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * USAGE IN CONFIG:
 *
 *   // LINEAR — vertical stack, auto y for every child
 *   {
 *     layout: {
 *       type:      'linear',
 *       direction: 'column',   // 'column' (default) | 'row'
 *       x:         540,        // anchor x (centre of children by default)
 *       y:         300,        // top of first child
 *       gap:       32,         // pixels between children
 *       align:     'center',   // 'start' | 'center' | 'end'
 *       padding:   [48, 40],   // [top/bottom, left/right] inside container
 *     },
 *     layers: [
 *       { type: 'text', text: 'Title',    fontSize: 80  },   // ← no x/y needed
 *       { type: 'text', text: 'Subtitle', fontSize: 44  },
 *       { type: 'text', text: 'Body',     fontSize: 36  },
 *     ],
 *   }
 *
 *   // STACK — layers share the same anchor point, z-ordered by array order
 *   {
 *     layout: {
 *       type:   'stack',
 *       x:      540,
 *       y:      960,
 *       align:  'center',
 *     },
 *     layers: [
 *       { type: 'shape',   ... },   // bottom
 *       { type: 'image',   ... },   // middle
 *       { type: 'text',    ... },   // top
 *     ],
 *   }
 *
 *   // RELATIVE — each child anchors to a named sibling
 *   {
 *     layout: { type: 'relative' },
 *     layers: [
 *       { id: 'title',  type: 'text', text: 'Hello', x: 540, y: 400 },
 *       { id: 'badge',  type: 'text', text: '🔥',
 *         relativeTo: 'title', anchor: 'below', offset: 24 },
 *       { id: 'body',   type: 'text', text: 'Some body copy',
 *         relativeTo: 'badge', anchor: 'below', offset: 40 },
 *       { id: 'footer', type: 'text', text: 'Tap to learn more',
 *         relativeTo: 'body',  anchor: 'below', offset: 60 },
 *     ],
 *   }
 *
 *   // ABSOLUTE — explicit x/y on every layer, layout system is a no-op
 *   // (this is the existing default — no layout key needed at all)
 *   {
 *     layers: [
 *       { type: 'text', text: 'Title', x: 540, y: 400 },
 *     ],
 *   }
 *
 * ─────────────────────────────────────────────────────────────────────────
 * CHILD LAYER PROPERTIES (all optional):
 *
 *   id          {string}  — identifier for relative anchoring
 *   relativeTo  {string}  — id of sibling to anchor against (relative only)
 *   anchor      {string}  — 'below'|'above'|'right-of'|'left-of'|'center-of'
 *   offset      {number}  — pixel gap from the anchor edge (default: 0)
 *   layoutAlign {string}  — per-child override of container align
 *   noLayout    {boolean} — exempt this child from layout computation
 *
 * ─────────────────────────────────────────────────────────────────────────
 * REFLOW COMPATIBILITY:
 *   When a scene uses layout, the old reflow pass is SKIPPED for that scene.
 *   Scenes without a layout declaration continue to use reflow as before.
 *   This makes the two systems fully coexistent — migrate scene by scene.
 * ─────────────────────────────────────────────────────────────────────────
 */

const { createCanvas } = require('canvas');
const { getCaptionZone } = require('./captions');

// Canvas for text measurement — reused across all layout calls
let _mc = null;
function getMC() {
    if (!_mc) _mc = createCanvas(1080, 1920).getContext('2d');
    return _mc;
}

// ── Canvas dimensions ─────────────────────────────────────────────────────
const W = 1080;
const H = 1920;

// ── Safe zone (FIX v2.6: unified with layers.js reflow — was 1780 here vs
//    1620 there, two different "safe bottom" values disagreeing with each
//    other AND with where captions actually render. Now both use 1620 as
//    the generic floor, and resolveLayout() additionally tightens this
//    per-scene against the real caption box via getCaptionZone()). ────────
const SAFE_TOP    = 140;
const SAFE_BOTTOM = 1620;
const SAFE_LEFT   = 40;
const SAFE_RIGHT  = 1040;

// ── Layer types that are full-frame and have no meaningful height ─────────
const PASSTHROUGH_TYPES = new Set([
    'gradient', 'overlay', 'background', 'image', 'image-sequence',
    'giphy', 'html-record', 'waveform', 'audio-reactive-border',
    'scanlines', 'grid', 'particles', 'avatar',
    'svg-draw', 'stickman', 'scene-prop',   // NEW v2.6
    'video', 'pexels-video',                // NEW — pre-mutation video layers, full-frame like image
    'stock-image', 'stock-image-sequence',  // NEW — pre-mutation stock-image layers, same reasoning
]);

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ══════════════════════════════════════════════════════════════════════════

/**
 * Walk all scenes, resolve layout for any scene that declares one.
 * Mutates layer x/y in place — runs once before render phase.
 * @param {object[]} scenes
 */
function resolveLayout(scenes) {
    for (const scene of scenes) {
        if (!scene.layers || !scene.layout) continue;

        // FIX v2.6: compute the real caption box for THIS scene (if it has
        // captions) and tighten the safe-zone bounds so layout never places
        // content where captions will actually be drawn.
        const capZone = scene.captions ? getCaptionZone(scene.captions, H) : null;
        let bounds = { top: SAFE_TOP, bottom: SAFE_BOTTOM };
        if (capZone) {
            if (capZone.position === 'top') {
                bounds = { top: Math.max(SAFE_TOP, capZone.bottom), bottom: SAFE_BOTTOM };
            } else {
                // 'bottom' (default) and 'middle' both eat into the bottom of the frame
                bounds = { top: SAFE_TOP, bottom: Math.min(SAFE_BOTTOM, capZone.top) };
            }
        }

        applyLayout(scene.layout, scene.layers, bounds);
        // Mark so prepareScene skips reflow for this scene
        scene.__layoutResolved = true;
    }
}

/**
 * Called from prepareScene in layers.js to decide if reflow should run.
 * Returns true if the scene already has layout applied.
 */
function hasLayout(scene) {
    return scene.__layoutResolved === true;
}

// ══════════════════════════════════════════════════════════════════════════
// LAYOUT RESOLVERS
// ══════════════════════════════════════════════════════════════════════════

function applyLayout(layout, layers, bounds) {
    bounds = bounds || { top: SAFE_TOP, bottom: SAFE_BOTTOM };
    const type = layout.type ?? 'absolute';
    switch (type) {
        case 'linear':   applyLinear(layout, layers, bounds);   break;
        case 'stack':    applyStack(layout, layers, bounds);    break;
        case 'relative': applyRelative(layout, layers, bounds); break;
        case 'grid':     applyGrid(layout, layers, bounds);     break;
        case 'anchor':   applyAnchor(layout, layers, bounds);   break;
        case 'flex':     applyFlex(layout, layers, bounds);     break;
        case 'css':      applyCss(layout, layers, bounds);      break;
        case 'absolute': /* no-op — honour hardcoded x/y */ break;
        default:
            console.warn(`[Layout] Unknown layout type "${type}" — treating as absolute`);
    }
}

// ── LINEAR ─────────────────────────────────────────────────────────────────
// Children are arranged in a single axis (column or row).
// Engine measures each child's natural size and assigns positions.
function applyLinear(layout, layers, bounds) {
    const direction = layout.direction ?? 'column';
    const align     = layout.align     ?? 'center';
    const gap       = layout.gap       ?? 24;
    const padV      = Array.isArray(layout.padding) ? (layout.padding[0] ?? 0) : (layout.padding ?? 0);
    const padH      = Array.isArray(layout.padding) ? (layout.padding[1] ?? 0) : (layout.padding ?? 0);

    // Container anchor
    const anchorX = layout.x ?? W / 2;
    const anchorY = layout.y ?? bounds.top;

    const children = layers.filter(l => !l.noLayout && !PASSTHROUGH_TYPES.has(l.type));

    if (direction === 'column') {
        // Measure all children first to get heights
        const measured = children.map(l => measureLayer(l));

        let cursor = anchorY + padV;
        for (let i = 0; i < children.length; i++) {
            const l   = children[i];
            const m   = measured[i];
            const childAlign = l.layoutAlign ?? align;

            // Assign y — top of the layer's bounding box
            l.y = cursor + m.h / 2;

            // Assign x based on alignment
            if (childAlign === 'center') {
                l.x = anchorX;
            } else if (childAlign === 'start') {
                l.x = (layout.x ?? SAFE_LEFT) + padH + m.w / 2;
            } else if (childAlign === 'end') {
                l.x = (layout.x ?? SAFE_RIGHT) - padH - m.w / 2;
            }

            cursor += m.h + gap;
        }

    } else if (direction === 'row') {
        // Measure all children for widths
        const measured = children.map(l => measureLayer(l));

        let cursor = anchorX + padH;
        for (let i = 0; i < children.length; i++) {
            const l   = children[i];
            const m   = measured[i];
            const childAlign = l.layoutAlign ?? align;

            l.x = cursor + m.w / 2;

            if (childAlign === 'center') {
                l.y = anchorY;
            } else if (childAlign === 'start') {
                l.y = (layout.y ?? bounds.top) + padV + m.h / 2;
            } else if (childAlign === 'end') {
                l.y = (layout.y ?? bounds.bottom) - padV - m.h / 2;
            }

            cursor += m.w + gap;
        }
    }

    // Final fit + clamp — nothing escapes the safe zone (incl. caption-aware bound)
    const availW = Math.min(layout.maxWidth ?? W * 0.88, SAFE_RIGHT - SAFE_LEFT);
    for (const l of children) {
        const boxBottom = (l.y ?? 0) + measureLayer(l).h / 2;
        if (boxBottom > bounds.bottom) {
            fitTextToBox(l, availW, Math.max(40, bounds.bottom - ((l.y ?? 0) - measureLayer(l).h / 2)), SAFE_RIGHT - SAFE_LEFT);
        }
        clampToSafeZone(l, bounds);
    }
}

// ── STACK ──────────────────────────────────────────────────────────────────
// All children share the same anchor. Layer order = z-order (bottom to top).
function applyStack(layout, layers, bounds) {
    const anchorX = layout.x     ?? W / 2;
    const anchorY = layout.y     ?? H / 2;
    const align   = layout.align ?? 'center';

    const children = layers.filter(l => !l.noLayout && !PASSTHROUGH_TYPES.has(l.type));

    for (const l of children) {
        const childAlign = l.layoutAlign ?? align;
        const m = measureLayer(l);

        if (childAlign === 'center') {
            l.x = anchorX;
            l.y = anchorY;
        } else if (childAlign === 'start') {
            l.x = anchorX + m.w / 2;
            l.y = anchorY + m.h / 2;
        } else if (childAlign === 'end') {
            l.x = anchorX - m.w / 2;
            l.y = anchorY - m.h / 2;
        }

        // Per-child offset override for fine-tuning within the stack
        if (l.stackOffsetX !== undefined) l.x += l.stackOffsetX;
        if (l.stackOffsetY !== undefined) l.y += l.stackOffsetY;

        const availH = Math.max(40, bounds.bottom - (l.y - m.h / 2));
        if (m.h > availH) {
            fitTextToBox(l, Math.min(l.maxWidth ?? W * 0.88, SAFE_RIGHT - SAFE_LEFT), availH, SAFE_RIGHT - SAFE_LEFT);
        }
        clampToSafeZone(l, bounds);
    }
}

// ── GRID ───────────────────────────────────────────────────────────────────
// Children fill a fixed rows×cols grid, left-to-right, top-to-bottom.
// Ideal for icon rows, stat comparisons, feature lists — anything with a
// known, uniform item count. No manual x/y math required.
//
//   layout: { type: 'grid', cols: 2, rows: 2, x: 540, y: 900,
//             cellW: 460, cellH: 300, gapX: 40, gapY: 40 }
function applyGrid(layout, layers, bounds) {
    const children = layers.filter(l => !l.noLayout && !PASSTHROUGH_TYPES.has(l.type));
    const cols   = layout.cols ?? Math.ceil(Math.sqrt(children.length));
    const gapX   = layout.gapX ?? layout.gap ?? 32;
    const gapY   = layout.gapY ?? layout.gap ?? 32;
    const cellW  = layout.cellW ?? Math.floor(((layout.width ?? (SAFE_RIGHT - SAFE_LEFT)) - gapX * (cols - 1)) / cols);
    const rows   = layout.rows ?? Math.ceil(children.length / cols);
    const cellH  = layout.cellH ?? Math.floor(((layout.height ?? (bounds.bottom - bounds.top)) - gapY * (rows - 1)) / rows);

    const gridW  = cols * cellW + (cols - 1) * gapX;
    const gridH  = rows * cellH + (rows - 1) * gapY;
    const originX = (layout.x ?? W / 2) - gridW / 2;
    const originY = layout.y ?? bounds.top;

    children.forEach((l, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        l.x = originX + col * (cellW + gapX) + cellW / 2;
        l.y = originY + row * (cellH + gapY) + cellH / 2;

        const availH = cellH - 8;
        const m = measureLayer(l);
        if (m.h > availH) fitTextToBox(l, cellW - 16, availH, cellW - 16);
        clampToSafeZone(l, bounds);
    });
}

// ── ANCHOR ─────────────────────────────────────────────────────────────────
// Nine compass-point presets (like CSS object-position) — the fastest way
// for an AI-authored config to say "put this in the corner" without any
// coordinate math at all.
//
//   layout: { type: 'anchor', padding: [140, 40] }
//   layers: [
//     { type: 'text', text: 'BREAKING', anchorPoint: 'top-left' },
//     { type: 'text', text: '5.4M views', anchorPoint: 'bottom-right' },
//   ]
const ANCHOR_POINTS = new Set([
    'top-left', 'top-center', 'top-right',
    'center-left', 'center', 'center-right',
    'bottom-left', 'bottom-center', 'bottom-right',
]);
function applyAnchor(layout, layers, bounds) {
    const children = layers.filter(l => !l.noLayout && !PASSTHROUGH_TYPES.has(l.type));
    const padV = Array.isArray(layout.padding) ? (layout.padding[0] ?? 0) : (layout.padding ?? 40);
    const padH = Array.isArray(layout.padding) ? (layout.padding[1] ?? 0) : (layout.padding ?? 40);

    for (const l of children) {
        const point = ANCHOR_POINTS.has(l.anchorPoint) ? l.anchorPoint : 'center';
        const m = measureLayer(l);
        const [vPos, hPos] = point.includes('-') ? point.split('-') : ['center', 'center'];

        if (hPos === 'left')       l.x = SAFE_LEFT + padH + m.w / 2;
        else if (hPos === 'right') l.x = SAFE_RIGHT - padH - m.w / 2;
        else                       l.x = layout.x ?? W / 2;

        if (vPos === 'top')        l.y = bounds.top + padV + m.h / 2;
        else if (vPos === 'bottom')l.y = bounds.bottom - padV - m.h / 2;
        else                       l.y = layout.y ?? (bounds.top + bounds.bottom) / 2;

        const availH = vPos === 'top' ? bounds.bottom - l.y + m.h / 2
                      : vPos === 'bottom' ? l.y + m.h / 2 - bounds.top
                      : bounds.bottom - bounds.top;
        if (m.h > availH) fitTextToBox(l, SAFE_RIGHT - SAFE_LEFT - padH * 2, availH, SAFE_RIGHT - SAFE_LEFT);
        clampToSafeZone(l, bounds);
    }
}

// ── FLEX ───────────────────────────────────────────────────────────────────
// A real CSS-flexbox port — for the cases grid/anchor/linear don't cover
// cleanly: uneven item counts, mixed sizes, wrapping rows of chips/tags,
// space-between distribution, etc. Same mental model as CSS `display: flex`.
//
//   layout: {
//     type: 'flex', direction: 'row', wrap: true,
//     justify: 'space-between',   // 'start'|'center'|'end'|'space-between'|'space-around'|'space-evenly'
//     align:   'center',          // cross-axis: 'start'|'center'|'end'
//     gap: 24, x: 540, y: 900, width: 900, height: 500,
//   }
function applyFlex(layout, layers, bounds) {
    const children = layers.filter(l => !l.noLayout && !PASSTHROUGH_TYPES.has(l.type));
    if (!children.length) return;

    const direction = layout.direction ?? 'row';
    const wrap      = layout.wrap === true;
    const justify   = layout.justify ?? 'start';
    const align     = layout.align   ?? 'center';
    const gap       = layout.gap ?? 24;

    const boxW = layout.width  ?? (SAFE_RIGHT - SAFE_LEFT);
    const boxH = layout.height ?? (bounds.bottom - bounds.top);
    const boxX = layout.x ?? W / 2;
    const boxY = layout.y ?? (bounds.top + bounds.bottom) / 2;
    const boxLeft = boxX - boxW / 2;
    const boxTop  = boxY - boxH / 2;

    const isRow = direction === 'row';
    const mainLen  = isRow ? boxW : boxH;

    const sizes = children.map(l => {
        const m = measureLayer(l);
        return { l, m, main: isRow ? m.w : m.h, cross: isRow ? m.h : m.w };
    });

    // Greedy wrap into lines — like flex-wrap: wrap. Single line if wrap is off.
    const lines = [];
    let current = [], currentLen = 0;
    for (const item of sizes) {
        const addedLen = current.length ? item.main + gap : item.main;
        if (wrap && current.length && currentLen + addedLen > mainLen) {
            lines.push(current);
            current = [item]; currentLen = item.main;
        } else {
            current.push(item); currentLen += addedLen;
        }
    }
    if (current.length) lines.push(current);

    const crossLen = isRow ? boxH : boxW;
    const lineCross = Math.max(...lines.map(line => Math.max(...line.map(i => i.cross))), 1);
    const totalCross = lines.length * lineCross + (lines.length - 1) * gap;
    let crossCursor = (crossLen - totalCross) / 2; // center the set of lines, like content:center

    for (const line of lines) {
        const usedMain = line.reduce((s, i) => s + i.main, 0) + gap * (line.length - 1);
        const freeMain = Math.max(0, mainLen - usedMain);

        let mainCursor, mainGap = gap;
        switch (justify) {
            case 'center':        mainCursor = freeMain / 2; break;
            case 'end':           mainCursor = freeMain; break;
            case 'space-between': mainCursor = 0; mainGap = line.length > 1 ? gap + freeMain / (line.length - 1) : gap; break;
            case 'space-around':  mainCursor = freeMain / line.length / 2; mainGap = gap + freeMain / line.length; break;
            case 'space-evenly':  mainCursor = freeMain / (line.length + 1); mainGap = gap + freeMain / (line.length + 1); break;
            default:               mainCursor = 0; // 'start'
        }

        for (const item of line) {
            const { l, m, main, cross } = item;
            let crossPos;
            if (align === 'start')      crossPos = crossCursor;
            else if (align === 'end')   crossPos = crossCursor + (lineCross - cross);
            else                         crossPos = crossCursor + (lineCross - cross) / 2; // 'center' / 'stretch' fallback

            const mainCenter  = mainCursor + main / 2;
            const crossCenter = crossPos + cross / 2;

            if (isRow) { l.x = boxLeft + mainCenter; l.y = boxTop + crossCenter; }
            else       { l.y = boxTop  + mainCenter; l.x = boxLeft + crossCenter; }

            // Fit if this item's cross-axis size overflows its line (mainly
            // matters for column-direction text that's taller than expected).
            if (!isRow && m.h > lineCross) {
                fitTextToBox(l, boxW, lineCross, boxW);
            }
            clampToSafeZone(l, bounds);

            mainCursor += main + mainGap;
        }
        crossCursor += lineCross + gap;
    }
}

// ── CSS ────────────────────────────────────────────────────────────────────
// Literal CSS-style inset positioning — for when none of the named presets
// fit and you just want to place things the way you would in a stylesheet:
// `top`/`left`/`right`/`bottom` (px number or 'NN%' string, percentage of
// the container), plus an optional `translate: [xPct, yPct]` applied as a
// percentage of the ELEMENT's OWN size — the exact `top:50%; left:50%;
// transform: translate(-50%,-50%)` centering trick, ported directly.
//
//   layout: { type: 'css' }
//   layers: [
//     { type: 'text', text: 'TOP-LEFT 40PX',   css: { top: 40, left: 40 } },
//     { type: 'text', text: 'BOTTOM-RIGHT 5%', css: { bottom: '5%', right: '5%' } },
//     { type: 'text', text: 'DEAD CENTER',     css: { top: '50%', left: '50%', translate: [-50, -50] } },
//     { type: 'text', text: 'HALFWAY DOWN, LEFT EDGE',
//       css: { top: '50%', left: 0, translate: [0, -50] } },
//   ]
function resolveInset(val, containerLen) {
    if (val === undefined) return undefined;
    if (typeof val === 'string' && val.trim().endsWith('%')) {
        return (parseFloat(val) / 100) * containerLen;
    }
    return val;
}
function applyCss(layout, layers, bounds) {
    const children = layers.filter(l => !l.noLayout && !PASSTHROUGH_TYPES.has(l.type));

    const boxW = layout.width  ?? (SAFE_RIGHT - SAFE_LEFT);
    const boxH = layout.height ?? (bounds.bottom - bounds.top);
    const boxLeft = layout.x !== undefined ? layout.x - boxW / 2 : SAFE_LEFT;
    const boxTop  = layout.y !== undefined ? layout.y - boxH / 2 : bounds.top;
    const boxRight  = boxLeft + boxW;
    const boxBottom = boxTop  + boxH;

    for (const l of children) {
        const css = l.css ?? {};
        const m   = measureLayer(l);

        const top    = resolveInset(css.top,    boxH);
        const left   = resolveInset(css.left,   boxW);
        const right  = resolveInset(css.right,  boxW);
        const bottom = resolveInset(css.bottom, boxH);

        // Horizontal: left wins over right if both given (same as CSS with
        // an explicit width — here the "width" is just the text's own size).
        let x;
        if (left !== undefined)       x = boxLeft + left + m.w / 2;
        else if (right !== undefined) x = boxRight - right - m.w / 2;
        else                            x = boxLeft + boxW / 2; // no horizontal inset — center

        let y, availH = boxH;
        if (top !== undefined) {
            y = boxTop + top + m.h / 2;
            availH = boxBottom - (boxTop + top);
        } else if (bottom !== undefined) {
            y = boxBottom - bottom - m.h / 2;
            availH = boxBottom - bottom - boxTop;
        } else {
            y = boxTop + boxH / 2; // no vertical inset — center
        }

        // translate: [xPct, yPct] — percentage of the ELEMENT's own box,
        // exactly like CSS `transform: translate(Npct, Npct)`.
        if (Array.isArray(css.translate)) {
            const [txPct, tyPct] = css.translate;
            if (typeof txPct === 'number') x += (txPct / 100) * m.w;
            if (typeof tyPct === 'number') y += (tyPct / 100) * m.h;
        }

        l.x = x;
        l.y = y;

        if (m.h > availH) fitTextToBox(l, boxW, Math.max(40, availH), boxW);
        clampToSafeZone(l, bounds);
    }
}

// ── RELATIVE ───────────────────────────────────────────────────────────────
// Each child declares relativeTo: 'siblingId' and anchor: 'below' etc.
// Dependency chain is resolved in topological order.
function applyRelative(layout, layers, bounds) {
    // Build an id map for all layers that have an id
    const byId = new Map();
    for (const l of layers) {
        if (l.id) byId.set(l.id, l);
    }

    // Topological sort — resolve layers with no relativeTo first,
    // then those that depend on already-resolved layers.
    const resolved = new Set();
    const maxPasses = layers.length + 1;

    // First pass: layers with no relativeTo (they have hardcoded x/y)
    for (const l of layers) {
        if (!l.relativeTo || l.noLayout || PASSTHROUGH_TYPES.has(l.type)) {
            resolved.add(l.id ?? Symbol());
        }
    }

    // Iterative resolution — each pass resolves layers whose anchor is ready
    for (let pass = 0; pass < maxPasses; pass++) {
        let anyResolved = false;

        for (const l of layers) {
            if (!l.relativeTo || l.noLayout || PASSTHROUGH_TYPES.has(l.type)) continue;
            if (resolved.has(l.id)) continue; // already done

            const anchor = byId.get(l.relativeTo);
            if (!anchor) {
                console.warn(`[Layout] relativeTo "${l.relativeTo}" not found — skipping "${l.id}"`);
                resolved.add(l.id);
                continue;
            }

            // Only resolve if the anchor is already resolved
            if (!resolved.has(anchor.id)) continue;

            const am     = measureLayer(anchor);
            const lm     = measureLayer(l);
            const offset = l.offset ?? 0;

            switch (l.anchor ?? 'below') {
                case 'below':
                    l.x = l.x ?? anchor.x ?? W / 2;
                    l.y = (anchor.y ?? H / 2) + am.h / 2 + offset + lm.h / 2;
                    break;
                case 'above':
                    l.x = l.x ?? anchor.x ?? W / 2;
                    l.y = (anchor.y ?? H / 2) - am.h / 2 - offset - lm.h / 2;
                    break;
                case 'right-of':
                    l.x = (anchor.x ?? W / 2) + am.w / 2 + offset + lm.w / 2;
                    l.y = l.y ?? anchor.y ?? H / 2;
                    break;
                case 'left-of':
                    l.x = (anchor.x ?? W / 2) - am.w / 2 - offset - lm.w / 2;
                    l.y = l.y ?? anchor.y ?? H / 2;
                    break;
                case 'center-of':
                    l.x = anchor.x ?? W / 2;
                    l.y = anchor.y ?? H / 2;
                    break;
                default:
                    console.warn(`[Layout] Unknown anchor "${l.anchor}" on "${l.id}"`);
            }

            const availH = Math.max(40, bounds.bottom - ((l.y ?? 0) - lm.h / 2));
            if (lm.h > availH) {
                fitTextToBox(l, Math.min(l.maxWidth ?? W * 0.88, SAFE_RIGHT - SAFE_LEFT), availH, SAFE_RIGHT - SAFE_LEFT);
            }
            clampToSafeZone(l, bounds);
            resolved.add(l.id);
            anyResolved = true;
        }

        if (!anyResolved) break; // nothing more to resolve
    }

    // Warn about any unresolved layers (circular dependency or missing id)
    for (const l of layers) {
        if (l.relativeTo && !resolved.has(l.id)) {
            console.warn(`[Layout] Could not resolve "${l.id}" — possible circular dependency`);
        }
    }
}

// ══════════════════════════════════════════════════════════════════════════
// MEASUREMENT
// Returns { w, h } bounding box for a layer's content.
// Used to place layers correctly in linear/stack/relative modes.
// ══════════════════════════════════════════════════════════════════════════

function measureLayer(l) {
    const mc = getMC();

    // ── Text / kinetic-text ───────────────────────────────────────────────
    if (l.type === 'text' || l.type === 'kinetic-text') {
        const fs     = l.fontSize   ?? 60;
        const ff     = l.fontFamily ?? 'Arial Black';
        const lh     = (l.lineHeight ?? 1.2) * fs;
        const maxW   = Math.min(l.maxWidth ?? W * 0.88, SAFE_RIGHT - SAFE_LEFT);
        mc.font      = `bold ${fs}px ${ff}`;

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

        const h = lines.length * lh;
        const w = Math.min(
            Math.max(...lines.map(ln => mc.measureText(ln).width), 1),
            maxW
        );
        return { w, h };
    }

    // ── stat-counter ──────────────────────────────────────────────────────
    if (l.type === 'stat-counter') {
        const fs  = l.fontSize      ?? 140;
        const lfs = l.labelFontSize ?? 42;
        mc.font   = `bold ${fs}px ${l.fontFamily ?? 'Impact'}`;
        const str = `${l.prefix ?? ''}${l.value ?? 0}${l.suffix ?? ''}`;
        const w   = mc.measureText(str).width;
        const h   = fs * 1.44 + (l.label ? lfs * 1.4 : 0) + (l.sublabel ? lfs * 1.1 : 0);
        return { w, h };
    }

    // ── quote-card ────────────────────────────────────────────────────────
    if (l.type === 'quote-card') {
        const cardH = l.height ?? 420;
        const cardW = l.width  ?? W * 0.88;
        return { w: cardW, h: cardH };
    }

    // ── shape / divider / progress-bar / meter / countdown ───────────────
    if (l.type === 'shape')        return { w: l.width ?? 200,  h: l.height ?? 200 };
    if (l.type === 'divider')      return { w: l.width ?? W,    h: l.thickness ?? 3 };
    if (l.type === 'progress-bar') return { w: l.width ?? 800,  h: l.height ?? 40 };
    if (l.type === 'meter')        return { w: l.width ?? 700,  h: l.height ?? 60 };
    if (l.type === 'countdown')    return { w: 400,              h: 200 };

    // ── list-reveal / comparison ──────────────────────────────────────────
    if (l.type === 'list-reveal') {
        const items = l.items ?? [];
        const fs    = l.fontSize  ?? 48;
        const lh    = (l.lineHeight ?? 1.7) * fs;
        return { w: l.maxWidth ?? W * 0.78, h: items.length * lh };
    }
    if (l.type === 'comparison') {
        const items = l.items ?? [];
        const bh    = l.barHeight ?? 70;
        const gap   = (l.gap ?? 1.6) * bh;
        return { w: l.width ?? W * 0.88, h: items.length * gap };
    }

    // ── notification-card ─────────────────────────────────────────────────
    if (l.type === 'notification-card') {
        return { w: l.width ?? 880, h: 130 };
    }

    // ── poll-card / fake-chat / phone-mockup ──────────────────────────────
    if (l.type === 'poll-card')    return { w: l.width ?? W * 0.88, h: l.height ?? 340 };
    if (l.type === 'fake-chat')    return { w: W,                    h: l.height ?? 600 };
    if (l.type === 'phone-mockup') return { w: l.width ?? 460,       h: l.height ?? 820 };

    // ── Passthrough / unknown — zero size, won't affect layout ───────────
    return { w: 0, h: 0 };
}

// ── Font floors ────────────────────────────────────────────────────────────
// MIN_READABLE_FONT is the floor layout tries to respect for normal body/title
// text — 18px (the old universal floor) is legible on a monitor but not on a
// phone screen played at speed. Per-layer l.minFontSize can override this
// (e.g. deliberately tiny badges/labels), and MIN_FONT_HARD is the absolute
// last-resort floor if even widening + the readable floor can't make it fit.
const MIN_READABLE_FONT = 30;
const MIN_FONT_HARD     = 18;

// Fit a text-ish layer into an available box: WIDEN first (rewrap into a
// wider column reduces line count / height with zero quality loss), and only
// shrink the font as a last resort — mirrors the same principle already used
// in layers.js reflow, applied here so layout-preset scenes get it too.
function fitTextToBox(l, availW, availH, boundsW) {
    if (l.type !== 'text' && l.type !== 'kinetic-text') return;

    const mc = getMC();
    const ff = l.fontFamily ?? 'Arial Black';
    const minFont = l.minFontSize ?? MIN_READABLE_FONT;
    const lh0 = l.lineHeight ?? 1.2;

    function measure(fs, w, lh) {
        mc.font = `bold ${fs}px ${ff}`;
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
        return lines.length * lh * fs;
    }

    const fs0 = l.fontSize ?? 60;
    if (measure(fs0, availW, lh0) <= availH) return; // already fits — nothing to do

    // Step 1: widen toward the real safe width — most boxes already default
    // to near-full width, so this typically buys little on its own, but it's
    // free when it does apply (e.g. a deliberately narrow maxWidth).
    const maxW = Math.min(boundsW ?? availW, availW * 1.4);
    const useW = maxW > availW ? maxW : availW;
    if (maxW > availW && measure(fs0, useW, lh0) <= availH) {
        l.maxWidth = useW;
        return;
    }

    // Step 2: tighten line-height (1.2 → 1.0 floor) before touching font
    // size — recovers real vertical space with no visible quality loss.
    const tightLH = Math.max(1.0, lh0 - 0.2);
    if (tightLH < lh0 && measure(fs0, useW, tightLH) <= availH) {
        l.maxWidth   = useW;
        l.lineHeight = tightLH;
        return;
    }

    // Step 3: binary-search the largest font size (>= minFont) that fits.
    let lo = minFont, hi = fs0, best = null;
    for (let i = 0; i < 12; i++) {
        const mid = Math.floor((lo + hi) / 2);
        if (measure(mid, useW, tightLH) <= availH) { best = mid; lo = mid + 1; }
        else { hi = mid - 1; }
    }
    if (best !== null) {
        l.fontSize   = best;
        l.maxWidth   = useW;
        l.lineHeight = tightLH;
        return;
    }

    // Step 4: truly last resort — drop to the hard floor rather than clipping.
    l.fontSize   = MIN_FONT_HARD;
    l.maxWidth   = useW;
    l.lineHeight = tightLH;
}

// ── Clamp a layer's resolved position to the safe zone ───────────────────
function clampToSafeZone(l, bounds) {
    const top    = bounds?.top    ?? SAFE_TOP;
    const bottom = bounds?.bottom ?? SAFE_BOTTOM;
    if (l.x !== undefined) l.x = Math.max(SAFE_LEFT, Math.min(SAFE_RIGHT, l.x));
    if (l.y !== undefined) l.y = Math.max(top,        Math.min(bottom,    l.y));
}

// ══════════════════════════════════════════════════════════════════════════
// EXPORTS
// ══════════════════════════════════════════════════════════════════════════

module.exports = { resolveLayout, hasLayout, measureLayer };