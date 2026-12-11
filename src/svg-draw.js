'use strict';
/**
 * svg-draw.js — APEX Engine v2.6 / v2.6.1 — NEW FEATURE
 * ─────────────────────────────────────────────────────────────────────────
 * Lets a scene draw arbitrary SVG path data, with a "drawing itself" reveal
 * animation (the line traces itself in over time), then optionally fills.
 *
 * USAGE — inline path data:
 *   {
 *     type: 'svg-draw',
 *     x: 540, y: 960,            // where the SVG's (0,0) origin lands on canvas
 *     scale: 1,                  // uniform scale applied to all path coords
 *     drawDur: 1.4,               // seconds to fully trace all paths
 *     stagger: 0.15,              // seconds between each path starting to draw
 *     fillAfter: true,            // fill each path once its stroke completes
 *     loop: false,                // if true, the draw-in repeats every drawDur+holdDur
 *     paths: [
 *       { d: 'M10 10 L90 10 L90 90 Z', stroke: '#ffffff', strokeWidth: 6,
 *         fill: '#e8c84a', lineCap: 'round' },
 *       { d: 'M20 50 C 20 20, 80 20, 80 50', stroke: '#6deaf8' },
 *     ],
 *   }
 *
 * USAGE — loading an external .svg file (NEW v2.6.1):
 *   { type: 'svg-draw', src: './assets/svg/house.svg', x: 200, y: 800,
 *     width: 400, height: 400,        // fit the source viewBox into this box
 *     animate: true, animDur: 1.5 }   // omit `animate` (or set false) for a
 *                                     // static render with no draw-in effect
 * `src` files are parsed for <path d="...">, <rect>, <circle>, <line>,
 * <polyline>, and <polygon> elements (each converted to path data). This is
 * a deliberate subset, not full SVG — enough for hand-authored icon/scenery
 * assets like the ones shipped in assets/svg/. Full CSS/gradient/group-
 * transform support is out of scope.
 *
 * SUPPORTED PATH COMMANDS: M/m, L/l, H/h, V/v, C/c, Q/q, S/s, Z/z
 * NOT supported: A/a (elliptical arc) — falls back to a straight line to the
 * arc's endpoint with a one-time console.warn. Arc flattening is intentionally
 * out of scope for v1; nearly all generated/hand-drawn icon paths use the
 * commands above. Re-export your arcs as cubic curves if you need them drawn.
 * ─────────────────────────────────────────────────────────────────────────
 */

const { clamp, ease } = require('./easing');
const fs = require('fs');

// ══════════════════════════════════════════════════════════════════════════
// SVG PATH PARSER + FLATTENER
// Converts a 'd' attribute string into an array of subpaths, each an array
// of {x,y} points (already flattened — curves sampled into line segments).
// ══════════════════════════════════════════════════════════════════════════

function parsePathToSubpaths(d, curveSamples = 20) {
    const tokens = tokenizePath(d);
    const subpaths = [];
    let current = null;       // current subpath point array
    let cx = 0, cy = 0;       // current point
    let startX = 0, startY = 0;
    let prevCtrl = null;      // for smooth curves (S/s) — reflection of last control point
    let warnedArc = false;

    const pushPoint = (x, y) => { if (current) current.push({ x, y }); };

    for (const tok of tokens) {
        const { cmd, args } = tok;
        const rel = cmd === cmd.toLowerCase();
        const C = cmd.toUpperCase();

        switch (C) {
            case 'M': {
                for (let i = 0; i + 1 < args.length; i += 2) {
                    const x = rel ? cx + args[i]     : args[i];
                    const y = rel ? cy + args[i + 1] : args[i + 1];
                    current = [];
                    subpaths.push(current);
                    current.push({ x, y });
                    cx = x; cy = y; startX = x; startY = y;
                }
                prevCtrl = null;
                break;
            }
            case 'L': {
                for (let i = 0; i + 1 < args.length; i += 2) {
                    const x = rel ? cx + args[i]     : args[i];
                    const y = rel ? cy + args[i + 1] : args[i + 1];
                    pushPoint(x, y);
                    cx = x; cy = y;
                }
                prevCtrl = null;
                break;
            }
            case 'H': {
                for (const a of args) {
                    const x = rel ? cx + a : a;
                    pushPoint(x, cy);
                    cx = x;
                }
                prevCtrl = null;
                break;
            }
            case 'V': {
                for (const a of args) {
                    const y = rel ? cy + a : a;
                    pushPoint(cx, y);
                    cy = y;
                }
                prevCtrl = null;
                break;
            }
            case 'C': {
                for (let i = 0; i + 5 < args.length; i += 6) {
                    const x1 = rel ? cx + args[i]     : args[i];
                    const y1 = rel ? cy + args[i + 1] : args[i + 1];
                    const x2 = rel ? cx + args[i + 2] : args[i + 2];
                    const y2 = rel ? cy + args[i + 3] : args[i + 3];
                    const x  = rel ? cx + args[i + 4] : args[i + 4];
                    const y  = rel ? cy + args[i + 5] : args[i + 5];
                    sampleCubic(pushPoint, cx, cy, x1, y1, x2, y2, x, y, curveSamples);
                    prevCtrl = { x: 2 * x - x2, y: 2 * y - y2 };
                    cx = x; cy = y;
                }
                break;
            }
            case 'S': {
                for (let i = 0; i + 3 < args.length; i += 4) {
                    const x2 = rel ? cx + args[i]     : args[i];
                    const y2 = rel ? cy + args[i + 1] : args[i + 1];
                    const x  = rel ? cx + args[i + 2] : args[i + 2];
                    const y  = rel ? cy + args[i + 3] : args[i + 3];
                    const c1 = prevCtrl || { x: cx, y: cy };
                    sampleCubic(pushPoint, cx, cy, c1.x, c1.y, x2, y2, x, y, curveSamples);
                    prevCtrl = { x: 2 * x - x2, y: 2 * y - y2 };
                    cx = x; cy = y;
                }
                break;
            }
            case 'Q': {
                for (let i = 0; i + 3 < args.length; i += 4) {
                    const x1 = rel ? cx + args[i]     : args[i];
                    const y1 = rel ? cy + args[i + 1] : args[i + 1];
                    const x  = rel ? cx + args[i + 2] : args[i + 2];
                    const y  = rel ? cy + args[i + 3] : args[i + 3];
                    sampleQuad(pushPoint, cx, cy, x1, y1, x, y, curveSamples);
                    prevCtrl = { x: 2 * x - x1, y: 2 * y - y1 };
                    cx = x; cy = y;
                }
                break;
            }
            case 'A': {
                // Arc not supported — fall back to a straight line to the endpoint.
                if (!warnedArc) {
                    console.warn('[svg-draw] "A" (arc) command not supported — drawing straight line to endpoint instead. Re-export arcs as cubic curves for accurate results.');
                    warnedArc = true;
                }
                for (let i = 0; i + 6 < args.length; i += 7) {
                    const x = rel ? cx + args[i + 5] : args[i + 5];
                    const y = rel ? cy + args[i + 6] : args[i + 6];
                    pushPoint(x, y);
                    cx = x; cy = y;
                }
                prevCtrl = null;
                break;
            }
            case 'Z': {
                pushPoint(startX, startY);
                cx = startX; cy = startY;
                prevCtrl = null;
                break;
            }
            default:
                // Unknown command — ignore safely.
                break;
        }
    }

    return subpaths.filter(sp => sp.length > 1);
}

function sampleCubic(push, x0, y0, x1, y1, x2, y2, x3, y3, n) {
    for (let i = 1; i <= n; i++) {
        const t = i / n, mt = 1 - t;
        const x = mt*mt*mt*x0 + 3*mt*mt*t*x1 + 3*mt*t*t*x2 + t*t*t*x3;
        const y = mt*mt*mt*y0 + 3*mt*mt*t*y1 + 3*mt*t*t*y2 + t*t*t*y3;
        push(x, y);
    }
}

function sampleQuad(push, x0, y0, x1, y1, x2, y2, n) {
    for (let i = 1; i <= n; i++) {
        const t = i / n, mt = 1 - t;
        const x = mt*mt*x0 + 2*mt*t*x1 + t*t*x2;
        const y = mt*mt*y0 + 2*mt*t*y1 + t*t*y2;
        push(x, y);
    }
}

// Tokenize a path 'd' string into { cmd, args } commands.
function tokenizePath(d) {
    const cmdRe = /([MLHVCSQTAZmlhvcsqtaz])([^MLHVCSQTAZmlhvcsqtaz]*)/g;
    const tokens = [];
    let m;
    while ((m = cmdRe.exec(d)) !== null) {
        const cmd = m[1];
        const args = (m[2].match(/-?\d*\.?\d+(?:e-?\d+)?/g) || []).map(Number);
        tokens.push({ cmd, args });
    }
    return tokens;
}

// ══════════════════════════════════════════════════════════════════════════
// GEOMETRY HELPERS
// ══════════════════════════════════════════════════════════════════════════

function subpathLength(points) {
    let len = 0;
    for (let i = 1; i < points.length; i++) {
        len += Math.hypot(points[i].x - points[i-1].x, points[i].y - points[i-1].y);
    }
    return len;
}

// Draw the first `progress` fraction (0..1) of a polyline's total length.
function strokePartialPolyline(ctx, points, progressFrac) {
    if (points.length < 2) return;
    const total = subpathLength(points);
    if (total <= 0) return;
    const targetLen = total * clamp(progressFrac);

    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    let acc = 0;
    for (let i = 1; i < points.length; i++) {
        const segLen = Math.hypot(points[i].x - points[i-1].x, points[i].y - points[i-1].y);
        if (acc + segLen <= targetLen) {
            ctx.lineTo(points[i].x, points[i].y);
            acc += segLen;
        } else {
            const remain = targetLen - acc;
            const f = segLen > 0 ? remain / segLen : 0;
            const x = points[i-1].x + (points[i].x - points[i-1].x) * f;
            const y = points[i-1].y + (points[i].y - points[i-1].y) * f;
            ctx.lineTo(x, y);
            break;
        }
    }
    ctx.stroke();
}

function fillPolyline(ctx, subpaths) {
    ctx.beginPath();
    for (const points of subpaths) {
        if (!points.length) continue;
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
        ctx.closePath();
    }
    ctx.fill();
}

// ══════════════════════════════════════════════════════════════════════════
// EXTERNAL .svg FILE LOADER — NEW v2.6.1
// Deliberate subset parser: <path>, <rect>, <circle>, <line>, <polyline>,
// <polygon>. Good enough for hand-authored icon/scenery assets (see
// assets/svg/) without pulling in a full SVG/DOM dependency.
// ══════════════════════════════════════════════════════════════════════════
const _fileCache = new Map(); // keyed by file path — shared across layers

function loadSvgFile(src) {
    if (_fileCache.has(src)) return _fileCache.get(src);
    const raw = fs.readFileSync(src, 'utf8');
    const result = { viewBox: parseViewBox(raw), paths: extractShapesAsPaths(raw) };
    _fileCache.set(src, result);
    return result;
}

function parseViewBox(raw) {
    const vbMatch = raw.match(/viewBox\s*=\s*["']([\d.\-\s]+)["']/i);
    if (vbMatch) {
        const parts = vbMatch[1].trim().split(/\s+/).map(Number);
        if (parts.length === 4) return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
    }
    const wMatch = raw.match(/<svg[^>]*\swidth\s*=\s*["']?([\d.]+)/i);
    const hMatch = raw.match(/<svg[^>]*\sheight\s*=\s*["']?([\d.]+)/i);
    return { x: 0, y: 0, w: wMatch ? Number(wMatch[1]) : 100, h: hMatch ? Number(hMatch[1]) : 100 };
}

function attr(tag, name) {
    const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
    return m ? m[1] : undefined;
}

function styleColors(tag) {
    const style = attr(tag, 'style') || '';
    const fillFromStyle = style.match(/fill\s*:\s*([^;"']+)/i);
    const strokeFromStyle = style.match(/stroke\s*:\s*([^;"']+)/i);
    return {
        fill: attr(tag, 'fill') || (fillFromStyle ? fillFromStyle[1].trim() : undefined),
        stroke: attr(tag, 'stroke') || (strokeFromStyle ? strokeFromStyle[1].trim() : undefined),
        strokeWidth: attr(tag, 'stroke-width'),
    };
}

function extractShapesAsPaths(raw) {
    const out = [];
    const pushShape = (tag, d) => {
        const c = styleColors(tag);
        out.push({
            d,
            fill: c.fill && c.fill !== 'none' ? c.fill : undefined,
            stroke: c.stroke && c.stroke !== 'none' ? c.stroke : undefined,
            strokeWidth: c.strokeWidth ? Number(c.strokeWidth) : undefined,
        });
    };

    // <path d="...">
    for (const m of raw.matchAll(/<path\b[^>]*\bd\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
        pushShape(m[0], m[1]);
    }
    // <rect x y width height>
    for (const m of raw.matchAll(/<rect\b[^>]*>/gi)) {
        const tag = m[0];
        const x = Number(attr(tag, 'x') || 0), y = Number(attr(tag, 'y') || 0);
        const w = Number(attr(tag, 'width') || 0), h = Number(attr(tag, 'height') || 0);
        if (!w || !h) continue;
        pushShape(tag, `M${x} ${y} H${x + w} V${y + h} H${x} Z`);
    }
    // <circle cx cy r> — 4-bezier approximation
    const KAPPA = 0.5522847498;
    for (const m of raw.matchAll(/<circle\b[^>]*>/gi)) {
        const tag = m[0];
        const cx = Number(attr(tag, 'cx') || 0), cy = Number(attr(tag, 'cy') || 0);
        const r = Number(attr(tag, 'r') || 0);
        if (!r) continue;
        const k = r * KAPPA;
        pushShape(tag,
            `M${cx - r} ${cy} ` +
            `C${cx - r} ${cy - k}, ${cx - k} ${cy - r}, ${cx} ${cy - r} ` +
            `C${cx + k} ${cy - r}, ${cx + r} ${cy - k}, ${cx + r} ${cy} ` +
            `C${cx + r} ${cy + k}, ${cx + k} ${cy + r}, ${cx} ${cy + r} ` +
            `C${cx - k} ${cy + r}, ${cx - r} ${cy + k}, ${cx - r} ${cy} Z`);
    }
    // <line x1 y1 x2 y2>
    for (const m of raw.matchAll(/<line\b[^>]*>/gi)) {
        const tag = m[0];
        const x1 = Number(attr(tag, 'x1') || 0), y1 = Number(attr(tag, 'y1') || 0);
        const x2 = Number(attr(tag, 'x2') || 0), y2 = Number(attr(tag, 'y2') || 0);
        pushShape(tag, `M${x1} ${y1} L${x2} ${y2}`);
    }
    // <polyline points="..."> / <polygon points="...">
    for (const m of raw.matchAll(/<poly(line|gon)\b[^>]*>/gi)) {
        const tag = m[0];
        const pts = (attr(tag, 'points') || '').trim().split(/\s+/).map(p => p.split(',').map(Number));
        if (pts.length < 2) continue;
        const d = `M${pts[0][0]} ${pts[0][1]} ` + pts.slice(1).map(p => `L${p[0]} ${p[1]}`).join(' ')
            + (m[1].toLowerCase() === 'gon' ? ' Z' : '');
        pushShape(tag, d);
    }

    return out;
}


// Cache parsed/flattened subpaths per layer object so we don't re-parse the
// SVG every single frame — parsing is the expensive part, drawing is cheap.
const _parseCache = new WeakMap();

function getParsedPaths(layer, rawPathsOverride) {
    if (_parseCache.has(layer)) return _parseCache.get(layer);
    const rawPaths = rawPathsOverride || layer.paths || [];
    const parsed = rawPaths.map(p => ({
        cfg: p,
        subpaths: parsePathToSubpaths(p.d || '', p.curveSamples ?? 20),
    }));
    _parseCache.set(layer, parsed);
    return parsed;
}

function drawSvgDraw(ctx, layer, W, H, t, dur) {
    const usingSrc = !!layer.src;
    let rawPaths = layer.paths;
    let fitScale = layer.scale ?? 1;

    if (usingSrc) {
        let loaded;
        try {
            loaded = loadSvgFile(layer.src);
        } catch (e) {
            console.warn(`[svg-draw] failed to load src "${layer.src}":`, e.message);
            return;
        }
        rawPaths = loaded.paths;
        if (layer.width || layer.height) {
            const vb = loaded.viewBox;
            const sx = layer.width  ? layer.width  / vb.w : null;
            const sy = layer.height ? layer.height / vb.h : null;
            const fit = (sx && sy) ? Math.min(sx, sy) : (sx || sy || 1);
            fitScale = fit * (layer.scale ?? 1);
        }
    }
    if (!rawPaths || !rawPaths.length) return;

    const x       = layer.x ?? W / 2;
    const y       = layer.y ?? H / 2;
    const scale   = fitScale;
    const drawDur = layer.drawDur ?? layer.animDur ?? 1.4;
    const stagger = layer.stagger ?? 0.15;
    const fillAfter = layer.fillAfter ?? false;
    const easeFn  = layer.ease ? (ease[layer.ease] || ease.easeOut) : ease.easeOut;

    // Inline `paths` default to animated (back-compat with the original
    // shipped behavior). `src`-loaded files default to STATIC (a plain
    // render, no draw-in) unless `animate: true` is explicitly set — this
    // matches "static SVG render" vs "animated draw-on effect" from spec.
    const animate = usingSrc ? (layer.animate === true) : (layer.animate !== false);

    let localT = t;
    if (animate && layer.loop) {
        const holdDur = layer.holdDur ?? 0.6;
        const cycle   = drawDur + rawPaths.length * stagger + holdDur;
        localT = cycle > 0 ? (t % cycle) : t;
    }

    const parsed = getParsedPaths(layer, rawPaths);

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';

    parsed.forEach(({ cfg, subpaths }, i) => {
        let p = 1;
        if (animate) {
            const pStart = i * stagger;
            const pRaw   = clamp((localT - pStart) / drawDur);
            if (pRaw <= 0) return;
            p = easeFn(pRaw);
        }

        ctx.save();
        ctx.strokeStyle = cfg.stroke || layer.stroke || '#ffffff';
        ctx.lineWidth   = (cfg.strokeWidth ?? layer.strokeWidth ?? 6) / Math.max(scale, 0.001);
        ctx.lineCap     = cfg.lineCap || layer.lineCap || 'round';
        if (cfg.opacity !== undefined) ctx.globalAlpha *= cfg.opacity;

        // If the shape has a fill and no meaningful stroke was requested,
        // skip the (invisible) stroke pass and go straight to fill once
        // visible — avoids a wasted stroke call for filled SVG shapes
        // (e.g. rects/circles converted from <rect>/<circle> with fill only).
        const hasVisibleStroke = (cfg.stroke || layer.stroke) || !cfg.fill;
        if (hasVisibleStroke) {
            for (const sp of subpaths) strokePartialPolyline(ctx, sp, p);
        }

        // Fill once the stroke for this path has fully completed (or
        // immediately in static mode, where p is always 1).
        const fillColor = cfg.fill || (fillAfter ? (cfg.stroke || layer.stroke) : null);
        if (fillColor && fillColor !== 'none' && p >= 0.999) {
            ctx.fillStyle = fillColor;
            fillPolyline(ctx, subpaths);
        }
        ctx.restore();
    });

    ctx.restore();
}

module.exports = { drawSvgDraw, parsePathToSubpaths, loadSvgFile, extractShapesAsPaths };
