'use strict';
/**
 * layers-extra.js — APEX Engine v2.2 Extended Visual Types
 * ─────────────────────────────────────────────────────────────────────────
 * 16 new layer types — all pure canvas, zero dependencies.
 *
 *  Data visualisation:
 *    timeline       — vertical event timeline with animated draw
 *    bubble-chart   — value-sized floating bubbles
 *    heatmap        — animated grid with color intensity
 *    radial-bars    — concentric Apple-Watch-style progress rings
 *    number-roll    — slot-machine digit roller
 *    icon-counter   — emoji/symbol grid fill (infographic style)
 *    score-card     — VS / scoreboard card
 *    flow-chart     — boxes + animated connecting arrows
 *    leaderboard    — rank list with animated position change
 *
 *  Text / typographic effects:
 *    glitch-text    — RGB chromatic aberration split
 *    neon-text      — pulsing neon sign glow
 *    word-cloud     — words at varying sizes, staggered fade in
 *    split-reveal   — text halves slide apart dramatically
 *
 *  UI / notification:
 *    notification-card — phone notification slide-in
 *    map-callout       — pin drop + label on a simple map
 *    progress-ring     — single large circular fill indicator
 */

const { clamp, ease, tween, progress } = require('./easing');

// ════════════════════════════════════════════════════════════════════════
// HELPERS (local)
// ════════════════════════════════════════════════════════════════════════

function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function easeOut3(p) { return 1 - Math.pow(1 - clamp(p), 3); }
function easeInOut(p) { p = clamp(p); return p < 0.5 ? 2*p*p : -1+(4-2*p)*p; }
function elastic(p) {
    p = clamp(p);
    if (p === 0 || p === 1) return p;
    return Math.pow(2, -10*p) * Math.sin((p - 0.075) * (2*Math.PI) / 0.3) + 1;
}

const PALETTE = ['#ff3b5c','#00cfff','#57cc99','#e8c84a','#a855f7','#ff8c00','#4a9eff','#ff6b9d'];

// ════════════════════════════════════════════════════════════════════════
// 1. TIMELINE
// Vertical event timeline — line draws down, dots pop in, cards slide right.
// { type:'timeline', items:[{label:'1324',text:'Begins pilgrimage',color:'#e8c84a'},...],
//   x:80, y:300, lineColor:'#333', dotSize:22, cardWidth:680,
//   itemSpacing:200, animDur:2.5 }
// ════════════════════════════════════════════════════════════════════════
function drawTimeline(ctx, l, W, H, t, dur) {
    const items    = l.items || [];
    if (!items.length) return;
    const x        = l.x ?? 120;
    const y        = l.y ?? 300;
    const spacing  = l.itemSpacing ?? Math.min(200, (H - y - 200) / items.length);
    const dotR     = (l.dotSize ?? 22) / 2;
    const cardW    = l.cardWidth ?? 680;
    const animDur  = l.animDur ?? Math.min(dur * 0.85, 3.0);
    const lineColor= l.lineColor ?? 'rgba(255,255,255,0.15)';
    const fs       = l.fontSize ?? 38;
    const ff       = l.fontFamily ?? 'Arial Black, sans-serif';
    const totalH   = (items.length - 1) * spacing;

    ctx.save();

    // Animated vertical line draw
    const lineP  = easeOut3(t / (animDur * 0.7));
    const lineH  = totalH * lineP;
    ctx.strokeStyle = lineColor;
    ctx.lineWidth   = l.lineWidth ?? 3;
    ctx.lineCap     = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + lineH);
    ctx.stroke();

    items.forEach((item, i) => {
        const itemStart = (i / items.length) * animDur * 0.85;
        const itemP     = easeOut3((t - itemStart) / 0.45);
        if (itemP <= 0) return;

        const iy    = y + i * spacing;
        const color = item.color || PALETTE[i % PALETTE.length];

        // Dot
        ctx.beginPath();
        ctx.arc(x, iy, dotR * elastic(itemP), 0, Math.PI * 2);
        ctx.fillStyle   = color;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 18;
        ctx.fill();
        ctx.shadowBlur  = 0;

        // Dot ring
        ctx.beginPath();
        ctx.arc(x, iy, dotR + 5, 0, Math.PI * 2);
        ctx.strokeStyle = color + '55';
        ctx.lineWidth   = 2;
        ctx.stroke();

        // Connector line to card
        const connP = clamp((itemP - 0.3) / 0.5);
        if (connP > 0) {
            ctx.strokeStyle = color + '60';
            ctx.lineWidth   = 2;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(x + dotR + 4, iy);
            ctx.lineTo(x + dotR + 4 + 40 * connP, iy);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        // Card slide in
        const cardP  = clamp((itemP - 0.2) / 0.6);
        const cardEP = easeOut3(cardP);
        const cardX  = x + dotR + 48 + (1 - cardEP) * 80;
        const cardY  = iy - fs * 0.9;
        const cardH  = item.text ? fs * 2.6 : fs * 1.6;

        ctx.globalAlpha *= cardEP;

        // Card background
        rr(ctx, cardX, cardY, cardW, cardH, 12);
        ctx.fillStyle = item.cardBg || 'rgba(255,255,255,0.06)';
        ctx.fill();
        rr(ctx, cardX, cardY, 5, cardH, 3);
        ctx.fillStyle = color;
        ctx.fill();

        // Label (year/title)
        ctx.font        = `bold ${fs * 0.82}px ${ff}`;
        ctx.fillStyle   = color;
        ctx.textAlign   = 'left';
        ctx.textBaseline= 'top';
        ctx.shadowColor = color;
        ctx.shadowBlur  = 8;
        ctx.fillText(String(item.label || ''), cardX + 20, cardY + 10);
        ctx.shadowBlur  = 0;

        // Body text
        if (item.text) {
            ctx.font      = `${fs * 0.68}px ${ff}`;
            ctx.fillStyle = 'rgba(255,255,255,0.75)';
            ctx.fillText(String(item.text).slice(0, 42), cardX + 20, cardY + fs * 0.9);
        }

        ctx.globalAlpha = 1;
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 2. BUBBLE CHART
// Circles sized by value, float up from bottom, color-coded.
// { type:'bubble-chart', data:[{label:'Africa',value:54,color:'#e8c84a'},...],
//   cx:540, cy:960, maxRadius:160, animDur:1.8 }
// ════════════════════════════════════════════════════════════════════════
function drawBubbleChart(ctx, l, W, H, t, dur) {
    const data     = l.data || [];
    if (!data.length) return;
    const cx       = l.cx ?? W / 2;
    const cy       = l.cy ?? H / 2;
    const maxR     = l.maxRadius ?? 160;
    const animDur  = l.animDur ?? Math.min(dur * 0.75, 2.0);
    const maxVal   = Math.max(...data.map(d => d.value ?? 1));
    const ff       = l.fontFamily ?? 'Arial Black, sans-serif';

    // Layout bubbles in a rough circle arrangement
    const positions = [];
    const n = data.length;
    for (let i = 0; i < n; i++) {
        const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
        const r     = (data[i].value / maxVal) * maxR;
        const dist  = l.spread ?? (maxR * 1.6 + r * 0.4);
        positions.push({
            x: cx + Math.cos(angle) * dist,
            y: cy + Math.sin(angle) * dist,
            r,
        });
    }

    ctx.save();

    data.forEach((d, i) => {
        const itemStart = (i / n) * animDur * 0.5;
        const p         = easeOut3((t - itemStart) / 0.55);
        if (p <= 0) return;

        const { x, y, r } = positions[i];
        const ep           = elastic(p);
        const color        = d.color || PALETTE[i % PALETTE.length];
        const cr           = r * ep;

        // Float up offset
        const floatY = Math.sin(t * 1.2 + i * 0.8) * (l.floatAmount ?? 12);

        // Bubble
        ctx.beginPath();
        ctx.arc(x, y + floatY, cr, 0, Math.PI * 2);
        const grad = ctx.createRadialGradient(x - cr*0.25, y + floatY - cr*0.25, 0, x, y + floatY, cr);
        grad.addColorStop(0, color + 'ee');
        grad.addColorStop(1, color + '88');
        ctx.fillStyle   = grad;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 20;
        ctx.fill();
        ctx.shadowBlur  = 0;

        // Ring
        ctx.strokeStyle = color;
        ctx.lineWidth   = 2;
        ctx.globalAlpha *= 0.4;
        ctx.stroke();
        ctx.globalAlpha /= 0.4;

        if (p > 0.5 && cr > 20) {
            // Value
            const vfs = Math.max(16, Math.min(cr * 0.55, 52));
            ctx.font        = `bold ${vfs}px ${ff}`;
            ctx.fillStyle   = '#fff';
            ctx.textAlign   = 'center';
            ctx.textBaseline= 'middle';
            ctx.shadowColor = 'rgba(0,0,0,0.6)';
            ctx.shadowBlur  = 6;
            ctx.fillText(String(d.value ?? ''), x, y + floatY - (d.label ? vfs * 0.3 : 0));
            ctx.shadowBlur  = 0;

            // Label
            if (d.label && cr > 35) {
                ctx.font      = `${Math.max(12, vfs * 0.62)}px ${ff}`;
                ctx.fillStyle = 'rgba(255,255,255,0.7)';
                ctx.fillText(String(d.label).slice(0, 10), x, y + floatY + vfs * 0.55);
            }
        }
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 3. HEATMAP
// Grid cells fill in with color intensity. Good for activity/frequency data.
// { type:'heatmap', data:[[1,3,5,2],[4,8,6,1],...],
//   x:60, y:300, cellSize:80, gap:6, animDur:1.8,
//   colors:['#001830','#0066ff','#00cfff','#ffffff'] }
// ════════════════════════════════════════════════════════════════════════
function drawHeatmap(ctx, l, W, H, t, dur) {
    const data     = l.data || [[1,2,3],[4,5,6],[7,8,9]];
    const x0       = l.x ?? 60;
    const y0       = l.y ?? 300;
    const cs       = l.cellSize ?? 80;
    const gap      = l.gap ?? 6;
    const animDur  = l.animDur ?? Math.min(dur * 0.75, 2.0);
    const colors   = l.colors ?? ['#0a0a20','#0044aa','#00aaff','#aaddff','#ffffff'];
    const rowLabels= l.rowLabels || [];
    const colLabels= l.colLabels || [];
    const ff       = l.fontFamily ?? 'Arial, sans-serif';
    const lfs      = l.labelFontSize ?? 24;

    // Flatten to find max
    const flat   = data.flat();
    const maxVal = Math.max(...flat.map(Number), 1);
    const rows   = data.length;
    const cols   = Math.max(...data.map(r => r.length));

    const labelOffX = rowLabels.length ? lfs * 3.5 : 0;
    const labelOffY = colLabels.length ? lfs * 1.8 : 0;

    ctx.save();

    // Col labels
    if (colLabels.length) {
        ctx.font      = `${lfs}px ${ff}`;
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        colLabels.forEach((lb, ci) => {
            ctx.fillText(String(lb), x0 + labelOffX + ci * (cs + gap) + cs / 2, y0 + labelOffY - 4);
        });
    }

    data.forEach((row, ri) => {
        // Row label
        if (rowLabels[ri]) {
            ctx.font      = `${lfs}px ${ff}`;
            ctx.fillStyle = 'rgba(255,255,255,0.5)';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(rowLabels[ri]), x0 + labelOffX - 8, y0 + labelOffY + ri * (cs + gap) + cs / 2);
        }

        row.forEach((val, ci) => {
            const cellIdx   = ri * cols + ci;
            const totalCells= rows * cols;
            const cellStart = (cellIdx / totalCells) * animDur * 0.7;
            const p         = easeOut3((t - cellStart) / 0.4);
            if (p <= 0) return;

            const cx2 = x0 + labelOffX + ci * (cs + gap);
            const cy2 = y0 + labelOffY + ri * (cs + gap);
            const norm = clamp(Number(val) / maxVal);

            // Interpolate color along gradient
            const colorIdx = norm * (colors.length - 1);
            const ci1 = Math.floor(colorIdx);
            const ci2 = Math.min(ci1 + 1, colors.length - 1);
            const frac = colorIdx - ci1;

            // Simple hex lerp
            const c1 = hexToRgb(colors[ci1]);
            const c2 = hexToRgb(colors[ci2]);
            const r2 = Math.round(c1[0] + (c2[0]-c1[0]) * frac);
            const g2 = Math.round(c1[1] + (c2[1]-c1[1]) * frac);
            const b2 = Math.round(c1[2] + (c2[2]-c1[2]) * frac);
            const cellColor = `rgb(${r2},${g2},${b2})`;

            ctx.globalAlpha *= p;
            rr(ctx, cx2, cy2, cs * p, cs * p, l.borderRadius ?? 8);
            // Center the growing cell
            ctx.save();
            ctx.translate(cx2 + cs/2, cy2 + cs/2);
            ctx.scale(p, p);
            ctx.translate(-cs/2, -cs/2);
            rr(ctx, 0, 0, cs, cs, l.borderRadius ?? 8);
            ctx.fillStyle   = cellColor;
            ctx.shadowColor = cellColor;
            ctx.shadowBlur  = norm > 0.7 ? 14 : 0;
            ctx.fill();
            ctx.shadowBlur  = 0;

            if (l.showValues && p > 0.7) {
                ctx.font      = `bold ${cs * 0.3}px ${ff}`;
                ctx.fillStyle = norm > 0.5 ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.6)';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(val), cs / 2, cs / 2);
            }
            ctx.restore();
            ctx.globalAlpha /= p;
        });
    });

    ctx.restore();
}

function hexToRgb(hex) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map(c => c+c).join('') : h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ════════════════════════════════════════════════════════════════════════
// 4. RADIAL BARS (concentric rings — Apple Watch style)
// { type:'radial-bars', cx:540, cy:700, rings:[
//     {value:85, color:'#ff3b5c', label:'Steps'},
//     {value:62, color:'#57cc99', label:'Calories'},
//     {value:91, color:'#00cfff', label:'Sleep'},
//   ], ringGap:28, ringThickness:20, animDur:1.8 }
// ════════════════════════════════════════════════════════════════════════
function drawRadialBars(ctx, l, W, H, t, dur) {
    const rings    = l.rings || [];
    if (!rings.length) return;
    const cx       = l.cx ?? W / 2;
    const cy       = l.cy ?? H / 2;
    const thick    = l.ringThickness ?? 22;
    const gap      = l.ringGap ?? thick + 8;
    const animDur  = l.animDur ?? Math.min(dur * 0.75, 2.0);
    const baseR    = l.baseRadius ?? (rings.length * gap + thick);
    const ff       = l.fontFamily ?? 'Impact, Arial Black, sans-serif';
    const start    = -Math.PI / 2;

    ctx.save();

    rings.forEach((ring, i) => {
        const r     = baseR + i * gap;
        const val   = clamp((ring.value ?? 50) / 100);
        const itemStart = (i / rings.length) * animDur * 0.4;
        const p     = easeOut3((t - itemStart) / (animDur * 0.7));
        if (p <= 0) return;

        const color = ring.color || PALETTE[i % PALETTE.length];
        const sweep = val * Math.PI * 2 * p;

        // Track
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = color + '22';
        ctx.lineWidth   = thick;
        ctx.stroke();

        // Value arc
        if (sweep > 0) {
            ctx.beginPath();
            ctx.arc(cx, cy, r, start, start + sweep);
            ctx.strokeStyle = color;
            ctx.lineWidth   = thick;
            ctx.lineCap     = 'round';
            ctx.shadowColor = color;
            ctx.shadowBlur  = 14;
            ctx.stroke();
            ctx.shadowBlur  = 0;
            ctx.lineCap     = 'butt';

            // End dot glow
            const endAngle = start + sweep;
            const dotX = cx + Math.cos(endAngle) * r;
            const dotY = cy + Math.sin(endAngle) * r;
            ctx.beginPath();
            ctx.arc(dotX, dotY, thick / 2 + 2, 0, Math.PI * 2);
            ctx.fillStyle   = color;
            ctx.shadowColor = color;
            ctx.shadowBlur  = 20;
            ctx.fill();
            ctx.shadowBlur  = 0;
        }

        // Label outside ring
        if (ring.label && p > 0.3) {
            const lfs = l.labelFontSize ?? 26;
            ctx.font        = `bold ${lfs}px ${ff}`;
            ctx.fillStyle   = color;
            ctx.textAlign   = 'left';
            ctx.textBaseline= 'middle';
            ctx.globalAlpha *= clamp((p - 0.3) / 0.4);
            ctx.fillText(`${ring.label}  ${Math.round(val * 100)}%`, cx + r + thick / 2 + 14, cy - r + i * 0);
            ctx.globalAlpha /= clamp((p - 0.3) / 0.4);
        }
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 5. NUMBER ROLL (slot-machine digit animation)
// { type:'number-roll', value:'400,000,000,000', x:540, y:700,
//   fontSize:100, color:'#e8c84a', animDur:1.6, prefix:'$', suffix:' USD' }
// ════════════════════════════════════════════════════════════════════════
function drawNumberRoll(ctx, l, W, H, t, dur) {
    const target   = String(l.value ?? '100');
    const x        = l.x ?? W / 2;
    const y        = l.y ?? H / 2;
    const fs       = l.fontSize ?? 100;
    const ff       = l.fontFamily ?? 'Impact, Arial Black, sans-serif';
    const color    = l.color || '#ffffff';
    const prefix   = l.prefix || '';
    const suffix   = l.suffix || '';
    const animDur  = l.animDur ?? Math.min(dur * 0.65, 1.8);

    ctx.save();
    ctx.font        = `bold ${fs}px ${ff}`;
    ctx.textAlign   = 'center';
    ctx.textBaseline= 'middle';

    if (l.gradient) {
        const gr = ctx.createLinearGradient(x - 300, y - fs/2, x + 300, y + fs/2);
        l.gradient.forEach((c, i) => gr.addColorStop(i / (l.gradient.length - 1), c));
        ctx.fillStyle = gr;
    } else {
        ctx.fillStyle = color;
    }

    ctx.shadowColor = l.glowColor || color;
    ctx.shadowBlur  = l.glowBlur ?? 25;

    const chars = (prefix + target + suffix).split('');
    const totalW = ctx.measureText(prefix + target + suffix).width;
    let cx2 = x - totalW / 2;

    chars.forEach((ch, i) => {
        const charW = ctx.measureText(ch).width;

        if (!isNaN(parseInt(ch)) && ch !== ' ') {
            // Digit: roll from 0→target
            const charP  = easeOut3((t - (i / chars.length) * animDur * 0.6) / (animDur * 0.55));
            const rolledDigit = Math.floor(clamp(charP) * parseInt(ch));
            const finalDigit  = charP >= 1 ? ch : String(rolledDigit);

            // Blur effect during roll
            if (charP < 0.95) {
                ctx.globalAlpha *= 0.7;
                ctx.fillText(String((rolledDigit + 1) % 10), cx2 + charW / 2, y - fs * 0.25 * (1 - charP));
                ctx.globalAlpha /= 0.7;
            }
            ctx.fillText(finalDigit, cx2 + charW / 2, y);
        } else {
            // Non-digit (comma, $, etc.) — just fade in
            const charP = easeOut3((t - (i / chars.length) * animDur * 0.3) / 0.3);
            ctx.globalAlpha *= clamp(charP);
            ctx.fillText(ch, cx2 + charW / 2, y);
            ctx.globalAlpha /= clamp(charP);
        }
        cx2 += charW;
    });

    ctx.shadowBlur = 0;
    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 6. ICON COUNTER (fill grid of emoji/symbols one by one)
// Great for "X out of Y" infographic style.
// { type:'icon-counter', total:100, filled:73, icon:'●', emptyIcon:'○',
//   filledColor:'#ff3b5c', emptyColor:'rgba(255,255,255,0.15)',
//   cols:10, x:60, y:400, iconSize:68, gap:8, animDur:2.0 }
// ════════════════════════════════════════════════════════════════════════
function drawIconCounter(ctx, l, W, H, t, dur) {
    const total     = l.total ?? 100;
    const filled    = l.filled ?? 50;
    const icon      = l.icon ?? '●';
    const emptyIcon = l.emptyIcon ?? '○';
    const cols      = l.cols ?? 10;
    const rows      = Math.ceil(total / cols);
    const x0        = l.x ?? 60;
    const y0        = l.y ?? 400;
    const sz        = l.iconSize ?? 68;
    const gap       = l.gap ?? 6;
    const filledColor = l.filledColor || '#ff3b5c';
    const emptyColor  = l.emptyColor  || 'rgba(255,255,255,0.15)';
    const animDur   = l.animDur ?? Math.min(dur * 0.75, 2.2);
    const ff        = l.fontFamily ?? 'Arial';

    ctx.save();
    ctx.font        = `${sz}px ${ff}`;
    ctx.textAlign   = 'center';
    ctx.textBaseline= 'middle';

    for (let i = 0; i < total; i++) {
        const col   = i % cols;
        const row   = Math.floor(i / cols);
        const ix    = x0 + col * (sz + gap) + sz / 2;
        const iy    = y0 + row * (sz + gap) + sz / 2;
        const isFilled = i < filled;

        // Stagger animation
        const itemStart = (i / total) * animDur * 0.7;
        const p         = easeOut3((t - itemStart) / 0.35);
        if (p <= 0) continue;

        ctx.globalAlpha *= p;
        ctx.fillStyle = isFilled ? filledColor : emptyColor;

        if (isFilled) {
            ctx.shadowColor = filledColor;
            ctx.shadowBlur  = isFilled ? 10 : 0;
        }

        ctx.save();
        ctx.translate(ix, iy);
        ctx.scale(elastic(p), elastic(p));
        ctx.fillText(isFilled ? icon : emptyIcon, 0, 0);
        ctx.restore();

        ctx.shadowBlur  = 0;
        ctx.globalAlpha /= p;
    }

    // Summary text below
    if (l.showLabel !== false) {
        const lfs = l.labelFontSize ?? 46;
        const lp  = easeOut3((t - animDur * 0.5) / 0.5);
        ctx.font      = `bold ${lfs}px Arial Black, sans-serif`;
        ctx.fillStyle = filledColor;
        ctx.textAlign = 'left';
        ctx.globalAlpha *= lp;
        const lx = x0;
        const ly = y0 + rows * (sz + gap) + 20;
        ctx.shadowColor = filledColor;
        ctx.shadowBlur  = 12;
        ctx.fillText(`${filled} / ${total}`, lx, ly);
        ctx.shadowBlur  = 0;
        if (l.label) {
            ctx.font      = `${lfs * 0.65}px Arial`;
            ctx.fillStyle = 'rgba(255,255,255,0.5)';
            ctx.fillText(l.label, lx, ly + lfs * 1.1);
        }
        ctx.globalAlpha /= lp;
    }

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 7. SCORE CARD (VS / matchup / before-after)
// { type:'score-card', left:{label:'Before',value:'12%',color:'#ff3b5c'},
//   right:{label:'After',value:'94%',color:'#57cc99'},
//   vsText:'VS', x:540, y:800, width:960, height:280, animDur:0.8 }
// ════════════════════════════════════════════════════════════════════════
function drawScoreCard(ctx, l, W, H, t, dur) {
    const left    = l.left  || { label: 'A', value: '50', color: '#ff3b5c' };
    const right   = l.right || { label: 'B', value: '50', color: '#00cfff' };
    const vsText  = l.vsText ?? 'VS';
    const cx      = l.x ?? W / 2;
    const cy      = l.y ?? H / 2;
    const cardW   = (l.width ?? 940) / 2 - 50;
    const cardH   = l.height ?? 260;
    const animDur = l.animDur ?? 0.7;
    const ff      = l.fontFamily ?? 'Impact, Arial Black, sans-serif';
    const p       = easeOut3(t / animDur);

    ctx.save();

    [left, right].forEach((side, si) => {
        const dir    = si === 0 ? -1 : 1;
        const cardX  = cx + dir * (50 + (1 - p) * 200);
        const color  = side.color || PALETTE[si];

        ctx.globalAlpha *= p;

        // Card background
        rr(ctx, cardX - (si === 0 ? cardW : 0), cy - cardH / 2, cardW, cardH, 16);
        ctx.fillStyle = color + '22';
        ctx.fill();
        // Color accent top bar
        rr(ctx, cardX - (si === 0 ? cardW : 0), cy - cardH / 2, cardW, 8, 4);
        ctx.fillStyle = color;
        ctx.fill();

        // Value
        const vfs = Math.min(cardH * 0.52, 110);
        ctx.font        = `bold ${vfs}px ${ff}`;
        ctx.textAlign   = 'center';
        ctx.textBaseline= 'middle';
        ctx.fillStyle   = color;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 20;
        ctx.fillText(String(side.value), cardX - (si === 0 ? cardW / 2 : -cardW / 2), cy - cardH * 0.08);
        ctx.shadowBlur  = 0;

        // Label
        const lfs = vfs * 0.28;
        ctx.font      = `bold ${lfs}px ${ff}`;
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fillText(String(side.label || ''), cardX - (si === 0 ? cardW / 2 : -cardW / 2), cy + cardH * 0.32);

        ctx.globalAlpha /= p;
    });

    // VS badge center
    const vsp = easeOut3((t - animDur * 0.3) / 0.4);
    if (vsp > 0) {
        const vsr = 52 * elastic(vsp);
        ctx.beginPath();
        ctx.arc(cx, cy, vsr, 0, Math.PI * 2);
        ctx.fillStyle   = '#1a1a2a';
        ctx.strokeStyle = '#444';
        ctx.lineWidth   = 3;
        ctx.fill();
        ctx.stroke();
        ctx.font        = `bold ${vsr * 0.72}px ${ff}`;
        ctx.fillStyle   = '#fff';
        ctx.textAlign   = 'center';
        ctx.textBaseline= 'middle';
        ctx.fillText(vsText, cx, cy);
    }

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 8. FLOW CHART (boxes + animated connecting arrows)
// { type:'flow-chart', nodes:[
//     {id:'a', label:'Config', x:540, y:300, color:'#0066ff'},
//     {id:'b', label:'TTS',    x:300, y:600, color:'#57cc99'},
//     {id:'c', label:'Render', x:780, y:600, color:'#ff3b5c'},
//     {id:'d', label:'Export', x:540, y:900, color:'#e8c84a'},
//   ],
//   edges:[['a','b'],['a','c'],['b','d'],['c','d']],
//   animDur:2.0 }
// ════════════════════════════════════════════════════════════════════════
function drawFlowChart(ctx, l, W, H, t, dur) {
    const nodes   = l.nodes || [];
    const edges   = l.edges || [];
    const animDur = l.animDur ?? Math.min(dur * 0.8, 2.5);
    const bw      = l.boxWidth  ?? 200;
    const bh      = l.boxHeight ?? 70;
    const br      = l.boxRadius ?? 14;
    const ff      = l.fontFamily ?? 'Arial Black, sans-serif';
    const fs      = l.fontSize ?? 34;

    // Build id→node map
    const nodeMap = {};
    nodes.forEach(n => { nodeMap[n.id] = n; });

    ctx.save();

    // Draw edges first (behind nodes)
    edges.forEach(([fromId, toId], i) => {
        const from = nodeMap[fromId];
        const to   = nodeMap[toId];
        if (!from || !to) return;

        const edgeStart = (i / (edges.length + nodes.length)) * animDur * 0.6;
        const ep        = easeOut3((t - edgeStart) / 0.5);
        if (ep <= 0) return;

        const x1 = from.x, y1 = from.y + bh / 2;
        const x2 = to.x,   y2 = to.y - bh / 2;
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;

        // Animated line draw
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(mx + (x2 - x1) * 0.1, my, x2, y1 + (y2 - y1) * ep);
        ctx.strokeStyle = from.color || '#666';
        ctx.lineWidth   = 2.5;
        ctx.lineCap     = 'round';
        ctx.globalAlpha *= 0.6;
        ctx.stroke();
        ctx.globalAlpha /= 0.6;

        // Arrowhead (only when line is fully drawn)
        if (ep > 0.9) {
            const arrowP  = easeOut3((ep - 0.9) / 0.1);
            const aColor  = from.color || '#888';
            const headLen = 14;
            const angle   = Math.atan2(y2 - my, x2 - mx);
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - Math.cos(angle - 0.4) * headLen, y2 - Math.sin(angle - 0.4) * headLen);
            ctx.lineTo(x2 - Math.cos(angle + 0.4) * headLen, y2 - Math.sin(angle + 0.4) * headLen);
            ctx.closePath();
            ctx.fillStyle   = aColor;
            ctx.globalAlpha *= arrowP;
            ctx.fill();
            ctx.globalAlpha /= arrowP;
        }
    });

    // Draw nodes
    nodes.forEach((node, i) => {
        const nodeStart = ((i + edges.length) / (edges.length + nodes.length)) * animDur * 0.5;
        const np        = elastic((t - nodeStart) / 0.4);
        if (np <= 0) return;

        const color = node.color || PALETTE[i % PALETTE.length];
        const nx    = node.x - bw / 2;
        const ny    = node.y - bh / 2;

        ctx.save();
        ctx.translate(node.x, node.y);
        ctx.scale(np, np);
        ctx.translate(-node.x, -node.y);

        // Box
        rr(ctx, nx, ny, bw, bh, br);
        ctx.fillStyle   = color + '33';
        ctx.strokeStyle = color;
        ctx.lineWidth   = 2.5;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 16;
        ctx.fill();
        ctx.stroke();
        ctx.shadowBlur  = 0;

        // Label
        ctx.font        = `bold ${fs}px ${ff}`;
        ctx.fillStyle   = '#fff';
        ctx.textAlign   = 'center';
        ctx.textBaseline= 'middle';
        ctx.fillText(String(node.label || node.id), node.x, node.y);

        ctx.restore();
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 9. LEADERBOARD (rank list with animated numbers + bars)
// { type:'leaderboard', items:[{name:'Mansa Musa',score:400,color:'#e8c84a'},...],
//   x:60, y:300, width:960, rowHeight:90, animDur:1.8, medalEmoji:true }
// ════════════════════════════════════════════════════════════════════════
function drawLeaderboard(ctx, l, W, H, t, dur) {
    const items    = l.items || [];
    if (!items.length) return;
    const x0       = l.x ?? 60;
    const y0       = l.y ?? 300;
    const rh       = l.rowHeight ?? 90;
    const w        = l.width ?? W - x0 * 2;
    const animDur  = l.animDur ?? Math.min(dur * 0.75, 2.0);
    const maxScore = Math.max(...items.map(it => it.score ?? 0));
    const ff       = l.fontFamily ?? 'Arial Black, sans-serif';
    const medals   = ['🥇','🥈','🥉'];

    ctx.save();

    items.forEach((item, i) => {
        const itemStart = (i / items.length) * animDur * 0.55;
        const p         = easeOut3((t - itemStart) / 0.5);
        if (p <= 0) return;

        const ry    = y0 + i * (rh + 8);
        const color = item.color || PALETTE[i % PALETTE.length];
        const score = item.score ?? 0;
        const pct   = score / maxScore;

        // Row slide in from left
        const slideX = x0 - (1 - p) * 200;

        ctx.save();
        ctx.translate(slideX - x0, 0);
        ctx.globalAlpha *= p;

        // Row background
        rr(ctx, x0, ry, w, rh, 12);
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fill();

        // Rank badge
        const badgeW = rh;
        rr(ctx, x0, ry, badgeW, rh, 12);
        ctx.fillStyle = color + '33';
        ctx.fill();

        // Medal / rank number
        ctx.font        = `bold ${rh * 0.48}px ${ff}`;
        ctx.textAlign   = 'center';
        ctx.textBaseline= 'middle';
        if (l.medalEmoji !== false && i < 3) {
            ctx.font = `${rh * 0.46}px Arial`;
            ctx.fillText(medals[i], x0 + badgeW / 2, ry + rh / 2);
        } else {
            ctx.fillStyle = color;
            ctx.font      = `bold ${rh * 0.46}px ${ff}`;
            ctx.fillText(`#${i + 1}`, x0 + badgeW / 2, ry + rh / 2);
        }

        // Name
        const nfs = rh * 0.38;
        ctx.font        = `bold ${nfs}px ${ff}`;
        ctx.fillStyle   = '#fff';
        ctx.textAlign   = 'left';
        ctx.fillText(String(item.name || '').slice(0, 20), x0 + badgeW + 18, ry + rh / 2);

        // Animated score bar (right side)
        const barX = x0 + w * 0.5;
        const barW = w * 0.42;
        const barH = rh * 0.28;
        const barY = ry + (rh - barH) / 2;

        // Track
        rr(ctx, barX, barY, barW, barH, barH / 2);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fill();

        // Bar
        const fillP  = pct * easeOut3((t - itemStart - 0.2) / 0.6);
        rr(ctx, barX, barY, barW * fillP, barH, barH / 2);
        ctx.fillStyle   = color;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 10;
        ctx.fill();
        ctx.shadowBlur  = 0;

        // Score number
        const sfs = rh * 0.4;
        ctx.font        = `bold ${sfs}px ${ff}`;
        ctx.fillStyle   = color;
        ctx.textAlign   = 'right';
        const animScore = Math.round(score * easeOut3((t - itemStart) / animDur));
        ctx.fillText(String(animScore) + (item.unit || ''), x0 + w - 8, ry + rh / 2);

        ctx.restore();
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 10. GLITCH TEXT (RGB chromatic aberration split effect)
// { type:'glitch-text', text:'GLITCH', x:540, y:700, fontSize:120,
//   color:'#fff', glitchIntensity:0.6, glitchFrequency:8 }
// ════════════════════════════════════════════════════════════════════════
function drawGlitchText(ctx, l, W, H, t) {
    const text  = String(l.text || '');
    const x     = l.x ?? W / 2;
    const y     = l.y ?? H / 2;
    const fs    = l.fontSize ?? 120;
    const ff    = l.fontFamily ?? 'Impact, Arial Black, sans-serif';
    const color = l.color || '#ffffff';
    const intensity  = l.glitchIntensity ?? 0.5;
    const freq       = l.glitchFrequency ?? 10;
    const maxWidth   = l.maxWidth ?? W * 0.9;

    ctx.save();
    ctx.font        = `bold ${fs}px ${ff}`;
    ctx.textAlign   = l.align || 'center';
    ctx.textBaseline= 'middle';

    // Glitch: flicker on/off based on time
    const glitchOn = Math.sin(t * freq * Math.PI) > (1 - intensity);

    if (glitchOn) {
        const shift = (Math.random() - 0.5) * fs * 0.08 * intensity;
        // Red channel offset
        ctx.fillStyle   = `rgba(255,0,0,0.7)`;
        ctx.shadowBlur  = 0;
        ctx.fillText(text, x + shift, y - 2);
        // Blue channel offset
        ctx.fillStyle   = `rgba(0,180,255,0.7)`;
        ctx.fillText(text, x - shift, y + 2);
        // Horizontal slice glitch
        const sliceY = y - fs * 0.5 + Math.random() * fs;
        const sliceH = 8 + Math.random() * 20;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, sliceY, W, sliceH);
        ctx.clip();
        ctx.fillStyle   = color;
        ctx.fillText(text, x + shift * 3, y);
        ctx.restore();
    }

    // Main text always on top
    if (l.gradient) {
        const gr = ctx.createLinearGradient(x - 300, y, x + 300, y);
        l.gradient.forEach((c, i) => gr.addColorStop(i / (l.gradient.length - 1), c));
        ctx.fillStyle = gr;
    } else {
        ctx.fillStyle = color;
    }

    if (l.glow) { ctx.shadowColor = l.glowColor || color; ctx.shadowBlur = l.glowBlur ?? 30; }
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 11. NEON TEXT (pulsing neon sign with flicker)
// { type:'neon-text', text:'OPEN', x:540, y:700, fontSize:130,
//   color:'#ff3b5c', glowLayers:5, flicker:true }
// ════════════════════════════════════════════════════════════════════════
function drawNeonText(ctx, l, W, H, t) {
    const text    = String(l.text || '');
    const x       = l.x ?? W / 2;
    const y       = l.y ?? H / 2;
    const fs      = l.fontSize ?? 130;
    const ff      = l.fontFamily ?? 'Impact, Arial Black, sans-serif';
    const color   = l.color || '#ff3b5c';
    const layers  = l.glowLayers ?? 5;
    const flicker = l.flicker !== false;

    // Flicker intensity: occasional dimming
    let flickerAlpha = 1.0;
    if (flicker) {
        const ft = t * 7;
        flickerAlpha = 0.85 + 0.15 * Math.sin(ft * Math.PI);
        if (Math.sin(ft * 3.7 * Math.PI) > 0.94) flickerAlpha *= 0.3; // occasional deep flicker
    }

    ctx.save();
    ctx.font        = `bold ${fs}px ${ff}`;
    ctx.textAlign   = l.align || 'center';
    ctx.textBaseline= 'middle';
    ctx.globalAlpha *= flickerAlpha;

    // Multi-layer glow (outer to inner)
    for (let gi = layers; gi >= 1; gi--) {
        const blur  = gi * (l.glowSpread ?? 14);
        const alpha = (1 / gi) * 0.6;
        ctx.shadowColor = color;
        ctx.shadowBlur  = blur;
        ctx.globalAlpha *= alpha;
        ctx.fillStyle   = color;
        ctx.fillText(text, x, y);
        ctx.globalAlpha /= alpha;
    }

    // White core
    ctx.shadowColor = '#fff';
    ctx.shadowBlur  = 4;
    ctx.fillStyle   = '#fff';
    ctx.fillText(text, x, y);
    ctx.shadowBlur  = 0;

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 12. WORD CLOUD (words at varying sizes, staggered fade-in)
// { type:'word-cloud', words:[
//     {text:'Africa',size:1.0,color:'#e8c84a'},
//     {text:'Gold',size:0.7,color:'#ff8c00'},
//     ...
//   ], cx:540, cy:960, baseFontSize:60, animDur:2.0 }
// ════════════════════════════════════════════════════════════════════════
function drawWordCloud(ctx, l, W, H, t, dur) {
    const words   = l.words || [];
    if (!words.length) return;
    const cx      = l.cx ?? W / 2;
    const cy      = l.cy ?? H / 2;
    const baseFs  = l.baseFontSize ?? 60;
    const animDur = l.animDur ?? Math.min(dur * 0.8, 2.5);
    const ff      = l.fontFamily ?? 'Arial Black, sans-serif';

    // Pre-compute positions in a spiral if not provided
    const positioned = words.map((w, i) => {
        if (w.x !== undefined && w.y !== undefined) return w;
        const angle  = i * 2.4; // golden angle
        const dist   = Math.sqrt(i) * (l.spread ?? 90);
        return { ...w, x: cx + Math.cos(angle) * dist, y: cy + Math.sin(angle) * dist };
    });

    ctx.save();

    positioned.forEach((word, i) => {
        const start = (i / words.length) * animDur * 0.6;
        const p     = easeOut3((t - start) / 0.5);
        if (p <= 0) return;

        const fs    = baseFs * (word.size ?? (0.4 + Math.random() * 0.6));
        const color = word.color || PALETTE[i % PALETTE.length];
        const ep    = elastic(p);

        ctx.save();
        ctx.font        = `bold ${fs}px ${ff}`;
        ctx.textAlign   = 'center';
        ctx.textBaseline= 'middle';
        ctx.globalAlpha *= p;
        ctx.translate(word.x, word.y);
        ctx.scale(ep, ep);
        ctx.fillStyle   = color;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 12;
        ctx.fillText(word.text || '', 0, 0);
        ctx.shadowBlur  = 0;
        ctx.restore();
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 13. SPLIT REVEAL (text halves slide apart — dramatic cinematic effect)
// { type:'split-reveal', text:'REVEALED', x:540, y:700, fontSize:120,
//   color:'#fff', splitGap:8, animDur:0.6 }
// ════════════════════════════════════════════════════════════════════════
function drawSplitReveal(ctx, l, W, H, t, dur) {
    const text    = String(l.text || '');
    const x       = l.x ?? W / 2;
    const y       = l.y ?? H / 2;
    const fs      = l.fontSize ?? 120;
    const ff      = l.fontFamily ?? 'Impact, Arial Black, sans-serif';
    const color   = l.color || '#ffffff';
    const gap     = l.splitGap ?? fs * 0.06;
    const animDur = l.animDur ?? 0.55;
    const p       = easeOut3(t / animDur);
    const ep      = 1 - p; // halves start apart, come together
    const splitDist = gap * (1 + (1 - p) * 8);

    ctx.save();
    ctx.font        = `bold ${fs}px ${ff}`;
    ctx.textAlign   = l.align || 'center';
    ctx.textBaseline= 'middle';

    if (l.gradient) {
        const gr = ctx.createLinearGradient(x - 300, y, x + 300, y);
        l.gradient.forEach((c, i) => gr.addColorStop(i / (l.gradient.length - 1), c));
        ctx.fillStyle = gr;
    } else {
        ctx.fillStyle = color;
    }

    if (l.shadow) { ctx.shadowColor = l.shadowColor || 'rgba(0,0,0,0.7)'; ctx.shadowBlur = l.shadowBlur ?? 18; }
    if (l.glow)   { ctx.shadowColor = l.glowColor || color; ctx.shadowBlur = l.glowBlur ?? 30; }

    const textH = fs;

    // Clip top half
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, y - gap / 2 - splitDist);
    ctx.clip();
    ctx.fillText(text, x, y);
    ctx.restore();

    // Clip bottom half
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y + gap / 2 + splitDist, W, H);
    ctx.clip();
    ctx.fillText(text, x, y);
    ctx.restore();

    // After reveal completes — draw normally (no clip)
    if (p > 0.98) {
        ctx.shadowBlur = 0;
        ctx.fillText(text, x, y);
    }

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 14. NOTIFICATION CARD (phone notification slide-in)
// { type:'notification-card', app:'YouTube', title:'New video',
//   body:'A new video just dropped', icon:'▶',
//   x:540, y:400, width:860, animDur:0.5,
//   appColor:'#ff0000', time:'now' }
// ════════════════════════════════════════════════════════════════════════
function drawNotificationCard(ctx, l, W, H, t) {
    const x       = l.x ?? W / 2;
    const y       = l.y ?? H / 2;
    const w       = l.width ?? 860;
    const h       = l.height ?? 160;
    const animDur = l.animDur ?? 0.5;
    const p       = easeOut3(t / animDur);
    const slideY  = y - (1 - p) * 80;
    const ff      = l.fontFamily ?? 'SF Pro Display, Arial, sans-serif';
    const appColor= l.appColor || '#ff3b5c';

    ctx.save();
    ctx.globalAlpha *= p;

    // Card drop shadow
    ctx.shadowColor  = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur   = 30;
    ctx.shadowOffsetY= 8;

    // Card background
    rr(ctx, x - w / 2, slideY - h / 2, w, h, 20);
    ctx.fillStyle = l.cardColor || 'rgba(28,28,32,0.96)';
    ctx.fill();
    ctx.shadowBlur = ctx.shadowOffsetY = 0;

    // Left color accent
    rr(ctx, x - w / 2, slideY - h / 2, 6, h, 3);
    ctx.fillStyle = appColor;
    ctx.fill();

    // App icon circle
    const iconR = h * 0.28;
    const iconX = x - w / 2 + iconR + 22;
    const iconY = slideY;
    ctx.beginPath();
    ctx.arc(iconX, iconY, iconR, 0, Math.PI * 2);
    ctx.fillStyle   = appColor;
    ctx.shadowColor = appColor;
    ctx.shadowBlur  = 10;
    ctx.fill();
    ctx.shadowBlur  = 0;

    ctx.font        = `bold ${iconR}px Arial`;
    ctx.textAlign   = 'center';
    ctx.textBaseline= 'middle';
    ctx.fillStyle   = '#fff';
    ctx.fillText(l.icon || '🔔', iconX, iconY);

    // App name
    ctx.font      = `bold ${h * 0.2}px ${ff}`;
    ctx.fillStyle = appColor;
    ctx.textAlign = 'left';
    ctx.fillText(String(l.app || 'App').toUpperCase(), iconX + iconR + 16, slideY - h * 0.22);

    // Title
    ctx.font      = `bold ${h * 0.25}px ${ff}`;
    ctx.fillStyle = '#fff';
    ctx.fillText(String(l.title || '').slice(0, 35), iconX + iconR + 16, slideY + h * 0.03);

    // Body
    ctx.font      = `${h * 0.2}px ${ff}`;
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText(String(l.body || '').slice(0, 45), iconX + iconR + 16, slideY + h * 0.27);

    // Time
    if (l.time) {
        ctx.font      = `${h * 0.18}px ${ff}`;
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.textAlign = 'right';
        ctx.fillText(String(l.time), x + w / 2 - 20, slideY - h * 0.22);
    }

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 15. MAP CALLOUT (pin drop + value label on simplified world map dots)
// { type:'map-callout', points:[
//     {label:'Mali',value:'$400B',lat:12,lng:-8,color:'#e8c84a'},
//     {label:'Egypt',value:'Crashed',lat:26,lng:30,color:'#ff3b5c'},
//   ], cx:540, cy:800, scale:3.5, animDur:2.0 }
// ════════════════════════════════════════════════════════════════════════
function drawMapCallout(ctx, l, W, H, t, dur) {
    const points  = l.points || [];
    if (!points.length) return;
    const cx      = l.cx ?? W / 2;
    const cy      = l.cy ?? H / 2;
    const scale   = l.scale ?? 3.5;
    const animDur = l.animDur ?? Math.min(dur * 0.8, 2.5);
    const ff      = l.fontFamily ?? 'Arial Black, sans-serif';
    const mapR    = l.mapRadius ?? 280;

    // Simple world map outline (SVG path approximation as canvas)
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth   = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, mapR, 0, Math.PI * 2);
    ctx.stroke();
    // Longitude lines
    for (let lng = -180; lng <= 180; lng += 30) {
        const rad = (lng / 180) * Math.PI;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(rad) * mapR, cy - mapR);
        ctx.lineTo(cx + Math.cos(rad) * mapR, cy + mapR);
        ctx.strokeStyle = 'rgba(255,255,255,0.04)';
        ctx.stroke();
    }
    // Latitude lines
    for (let lat = -60; lat <= 60; lat += 30) {
        const r2 = Math.cos((lat / 90) * Math.PI / 2) * mapR;
        const yOff = (lat / 90) * mapR;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.abs(yOff || 1), 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.04)';
        ctx.stroke();
    }

    // Plot points
    points.forEach((pt, i) => {
        const itemStart = (i / points.length) * animDur * 0.5;
        const p         = easeOut3((t - itemStart) / 0.55);
        if (p <= 0) return;

        const ep    = elastic(p);
        // Convert lat/lng to canvas position (simple equirectangular)
        const px    = cx + (pt.lng / 180) * mapR * 0.95;
        const py    = cy - (pt.lat / 90)  * mapR * 0.95;
        const color = pt.color || PALETTE[i % PALETTE.length];
        const pinH  = 60 * ep;

        // Pin line
        ctx.strokeStyle = color;
        ctx.lineWidth   = 2.5;
        ctx.globalAlpha *= p;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px, py - pinH);
        ctx.stroke();

        // Pin head
        ctx.beginPath();
        ctx.arc(px, py - pinH, 10 * ep, 0, Math.PI * 2);
        ctx.fillStyle   = color;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 14;
        ctx.fill();
        ctx.shadowBlur  = 0;

        // Callout card
        if (p > 0.6) {
            const cardP  = easeOut3((p - 0.6) / 0.4);
            const cardW  = l.cardWidth ?? 220;
            const cardH  = 80;
            const cardX  = px + 16;
            const cardY  = py - pinH - cardH;

            rr(ctx, cardX, cardY, cardW, cardH, 10);
            ctx.fillStyle = 'rgba(0,0,0,0.8)';
            ctx.fill();
            rr(ctx, cardX, cardY, 4, cardH, 3);
            ctx.fillStyle = color;
            ctx.fill();

            ctx.font      = `bold 28px ${ff}`;
            ctx.fillStyle = color;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(String(pt.label || ''), cardX + 14, cardY + 8);

            ctx.font      = `bold 32px ${ff}`;
            ctx.fillStyle = '#fff';
            ctx.fillText(String(pt.value || ''), cardX + 14, cardY + 40);
        }

        ctx.globalAlpha /= p;
    });

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// 16. PROGRESS RING (single large circular fill — simpler than meter)
// { type:'progress-ring', value:73, cx:540, cy:700, radius:240,
//   thickness:28, color:'#ff3b5c', trackColor:'rgba(255,255,255,0.08)',
//   showPercent:true, label:'Complete', animDur:1.6 }
// ════════════════════════════════════════════════════════════════════════
function drawProgressRing(ctx, l, W, H, t, dur) {
    const cx      = l.cx ?? W / 2;
    const cy      = l.cy ?? H / 2;
    const r       = l.radius ?? 220;
    const thick   = l.thickness ?? 26;
    const value   = clamp((l.value ?? 75) / 100);
    const animDur = l.animDur ?? Math.min(dur * 0.7, 1.8);
    const p       = easeOut3(t / animDur);
    const ep      = value * p;
    const color   = l.color || '#ff3b5c';
    const color2  = l.color2 || color;
    const track   = l.trackColor || 'rgba(255,255,255,0.07)';
    const ff      = l.fontFamily ?? 'Impact, Arial Black, sans-serif';

    ctx.save();

    // Track
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = track;
    ctx.lineWidth   = thick;
    ctx.stroke();

    // Arc
    if (ep > 0) {
        const startAngle = -Math.PI / 2;
        const endAngle   = startAngle + ep * Math.PI * 2;
        const grad       = ctx.createLinearGradient(cx - r, cy, cx + r, cy);
        grad.addColorStop(0, color);
        grad.addColorStop(1, color2);
        ctx.beginPath();
        ctx.arc(cx, cy, r, startAngle, endAngle);
        ctx.strokeStyle = grad;
        ctx.lineWidth   = thick;
        ctx.lineCap     = 'round';
        ctx.shadowColor = color;
        ctx.shadowBlur  = 18;
        ctx.stroke();
        ctx.shadowBlur  = 0;

        // Moving dot at end of arc
        const dotX = cx + Math.cos(endAngle) * r;
        const dotY = cy + Math.sin(endAngle) * r;
        ctx.beginPath();
        ctx.arc(dotX, dotY, thick / 2 + 4, 0, Math.PI * 2);
        ctx.fillStyle   = color;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 22;
        ctx.fill();
        ctx.shadowBlur  = 0;
    }

    // Center percentage
    if (l.showPercent !== false) {
        const pfs = l.percentFontSize ?? Math.round(r * 0.48);
        const displayPct = Math.round(value * 100 * p);
        ctx.font        = `bold ${pfs}px ${ff}`;
        ctx.textAlign   = 'center';
        ctx.textBaseline= 'middle';
        ctx.fillStyle   = color;
        ctx.shadowColor = color;
        ctx.shadowBlur  = 12;
        ctx.fillText(`${displayPct}${l.unit || '%'}`, cx, cy - (l.label ? pfs * 0.2 : 0));
        ctx.shadowBlur  = 0;
    }

    // Label
    if (l.label) {
        const lfs = l.labelFontSize ?? Math.round(r * 0.17);
        ctx.font      = `bold ${lfs}px ${ff}`;
        ctx.fillStyle = l.labelColor || 'rgba(255,255,255,0.45)';
        ctx.textAlign = 'center';
        const pfs2 = l.percentFontSize ?? Math.round(r * 0.48);
        ctx.fillText(l.label, cx, cy + pfs2 * 0.48);
    }

    ctx.restore();
}

// ════════════════════════════════════════════════════════════════════════
// EXPORTS
// ════════════════════════════════════════════════════════════════════════
module.exports = {
    drawTimeline,
    drawBubbleChart,
    drawHeatmap,
    drawRadialBars,
    drawNumberRoll,
    drawIconCounter,
    drawScoreCard,
    drawFlowChart,
    drawLeaderboard,
    drawGlitchText,
    drawNeonText,
    drawWordCloud,
    drawSplitReveal,
    drawNotificationCard,
    drawMapCallout,
    drawProgressRing,
};
