'use strict';
/**
 * transitions.js
 * 
 * Scene transition system. Each transition receives two canvas buffers
 * (outgoing + incoming) and blends them based on progress t ∈ [0,1].
 * 
 * Types: fade | wipe-left | wipe-right | wipe-up | wipe-down |
 *        zoom-in | zoom-out | glitch | slide-left | slide-right |
 *        dissolve | rotate | iris | split-h | split-v
 */

const { ease, clamp } = require('./easing');

/**
 * Draw a transition frame onto ctx.
 * @param {CanvasRenderingContext2D} ctx   - target context
 * @param {Canvas} fromCanvas              - outgoing scene canvas
 * @param {Canvas} toCanvas               - incoming scene canvas
 * @param {number} t                      - progress 0→1
 * @param {string} type                   - transition type
 * @param {number} W                      - canvas width
 * @param {number} H                      - canvas height
 */
function drawTransition(ctx, fromCanvas, toCanvas, t, type, W, H) {
    ctx.save();

    switch (type) {

        case 'fade':
        default: {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            ctx.globalAlpha = p;
            ctx.drawImage(toCanvas, 0, 0);
            break;
        }

        case 'wipe-right': {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            ctx.drawImage(toCanvas, 0, 0, W, H, 0, 0, W * p, H);
            // Hard edge with slight glow
            ctx.fillStyle = 'rgba(255,255,255,0.25)';
            ctx.fillRect(W * p - 4, 0, 8, H);
            break;
        }

        case 'wipe-left': {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            const x = W * (1 - p);
            ctx.drawImage(toCanvas, x, 0, W * p, H, x, 0, W * p, H);
            ctx.fillStyle = 'rgba(255,255,255,0.25)';
            ctx.fillRect(x - 4, 0, 8, H);
            break;
        }

        case 'wipe-down': {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            ctx.drawImage(toCanvas, 0, 0, W, H * p, 0, 0, W, H * p);
            ctx.fillStyle = 'rgba(255,255,255,0.2)';
            ctx.fillRect(0, H * p - 4, W, 8);
            break;
        }

        case 'wipe-up': {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            const y = H * (1 - p);
            ctx.drawImage(toCanvas, 0, y, W, H * p, 0, y, W, H * p);
            ctx.fillStyle = 'rgba(255,255,255,0.2)';
            ctx.fillRect(0, y - 4, W, 8);
            break;
        }

        case 'zoom-in': {
            const p = ease.easeOut4(clamp(t));
            // From canvas shrinks away
            ctx.save();
            const sc = 1 + p * 0.15;
            ctx.translate(W/2, H/2); ctx.scale(sc, sc); ctx.translate(-W/2,-H/2);
            ctx.globalAlpha = 1 - p;
            ctx.drawImage(fromCanvas, 0, 0);
            ctx.restore();
            // To canvas zooms in from large
            ctx.save();
            const sc2 = 1.15 - p * 0.15;
            ctx.translate(W/2, H/2); ctx.scale(sc2, sc2); ctx.translate(-W/2,-H/2);
            ctx.globalAlpha = p;
            ctx.drawImage(toCanvas, 0, 0);
            ctx.restore();
            break;
        }

        case 'zoom-out': {
            const p = ease.easeOut4(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            ctx.save();
            const sc = 0.1 + p * 0.9;
            ctx.translate(W/2, H/2); ctx.scale(sc, sc); ctx.translate(-W/2,-H/2);
            ctx.globalAlpha = p;
            ctx.drawImage(toCanvas, 0, 0);
            ctx.restore();
            break;
        }

        case 'slide-left': {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, -W * p, 0);
            ctx.drawImage(toCanvas,  W * (1 - p), 0);
            // Shadow between slides
            const grad = ctx.createLinearGradient(W*(1-p)-20, 0, W*(1-p)+20, 0);
            grad.addColorStop(0, 'rgba(0,0,0,0)');
            grad.addColorStop(0.5, 'rgba(0,0,0,0.3)');
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, W, H);
            break;
        }

        case 'slide-right': {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, W * p, 0);
            ctx.drawImage(toCanvas, -W * (1 - p), 0);
            break;
        }

        case 'glitch': {
            // FIX: Use deterministic pseudo-random seeded by t so the same frame
            // always produces the same glitch pattern. Math.random() was non-deterministic
            // — each frame rendered differently causing temporal noise artifacts.
            // FIX: Removed ctx.filter = 'url(...)' — invalid in node-canvas, threw silent errors.
            const p = clamp(t);
            // Deterministic LCG seeded by frame position
            let seed = Math.floor(t * 10000) * 1664525 + 1013904223;
            const rand = () => { seed = (seed * 1664525 + 1013904223) & 0xffffffff; return (seed >>> 0) / 0xffffffff; };

            if (p < 0.5) {
                ctx.drawImage(fromCanvas, 0, 0);
                const slices = 12;
                const sliceH = H / slices;
                for (let i = 0; i < slices; i++) {
                    if (rand() > 0.4) {
                        const offset = (rand() - 0.5) * 60 * (p * 2);
                        const sy = i * sliceH;
                        ctx.save();
                        ctx.globalCompositeOperation = 'source-over';
                        ctx.drawImage(fromCanvas, 0, sy, W, sliceH, offset, sy, W, sliceH);
                        ctx.restore();
                    }
                }
                // RGB split — additive overlay without ctx.filter (not supported in node-canvas)
                ctx.save();
                ctx.globalCompositeOperation = 'screen';
                ctx.globalAlpha = 0.1 * (p * 2);
                ctx.drawImage(fromCanvas, 8, 0);
                ctx.globalAlpha = 0.1 * (p * 2);
                ctx.drawImage(fromCanvas, -8, 0);
                ctx.restore();
            } else {
                const p2 = (p - 0.5) * 2;
                ctx.drawImage(toCanvas, 0, 0);
                const slices = 10;
                const sliceH = H / slices;
                for (let i = 0; i < slices; i++) {
                    if (rand() > p2) {
                        const offset = (rand() - 0.5) * 40 * (1 - p2);
                        const sy = i * sliceH;
                        ctx.drawImage(fromCanvas, 0, sy, W, sliceH, offset, sy, W, sliceH);
                    }
                }
                if (p2 < 0.85) {
                    ctx.globalAlpha = (1 - p2) * 0.7;
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, W, H);
                }
            }
            break;
        }

        case 'iris': {
            const p = ease.easeOut(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            ctx.save();
            ctx.beginPath();
            ctx.arc(W/2, H/2, Math.max(W, H) * p * 0.75, 0, Math.PI*2);
            ctx.clip();
            ctx.drawImage(toCanvas, 0, 0);
            ctx.restore();
            break;
        }

        case 'split-h': {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            // Top half slides up, bottom half slides down to reveal incoming
            ctx.drawImage(toCanvas, 0, 0, W, H/2,  0, -H/2*(1-p), W, H/2);
            ctx.drawImage(toCanvas, 0, H/2, W, H/2, 0, H/2 + H/2*(1-p), W, H/2);
            break;
        }

        case 'split-v': {
            const p = ease.easeInOut(clamp(t));
            ctx.drawImage(fromCanvas, 0, 0);
            ctx.drawImage(toCanvas, 0, 0, W/2, H, -W/2*(1-p), 0, W/2, H);
            ctx.drawImage(toCanvas, W/2, 0, W/2, H, W/2+W/2*(1-p), 0, W/2, H);
            break;
        }

        case 'rotate': {
            const p = ease.easeInOut(clamp(t));
            ctx.save();
            ctx.translate(W/2, H/2);
            ctx.rotate(p * Math.PI * 2);
            ctx.globalAlpha = 1 - p;
            ctx.drawImage(fromCanvas, -W/2, -H/2);
            ctx.restore();
            ctx.save();
            ctx.translate(W/2, H/2);
            ctx.rotate(-Math.PI * 2 * (1-p));
            ctx.globalAlpha = p;
            ctx.drawImage(toCanvas, -W/2, -H/2);
            ctx.restore();
            break;
        }

        case 'zoom-cut': {
            // Outgoing scene crashes toward viewer (scale 1→2.5) while fading out.
            // Incoming scene explodes from tiny (0.15→1) — punch zoom energy.
            // First half: outgoing zooms in. Second half: incoming settles from overshoot.
            const p = clamp(t);
            if (p < 0.5) {
                const ep = ease.easeIn(p * 2);               // 0→1 for first half
                const scale = 1 + ep * 1.8;                  // 1 → 2.8
                ctx.save();
                ctx.translate(W/2, H/2);
                ctx.scale(scale, scale);
                ctx.globalAlpha = 1 - ep;
                ctx.drawImage(fromCanvas, -W/2, -H/2);
                ctx.restore();
            } else {
                const ep = ease.easeOut((p - 0.5) * 2);      // 0→1 for second half
                // Elastic overshoot: 0.12 → 1.06 → 1.0
                const elasticP = ep < 0.7
                    ? 0.12 + (ep / 0.7) * 1.0
                    : 1.12 - ((ep - 0.7) / 0.3) * 0.12;
                ctx.save();
                ctx.translate(W/2, H/2);
                ctx.scale(elasticP, elasticP);
                ctx.globalAlpha = Math.min(1, ep * 1.4);
                ctx.drawImage(toCanvas, -W/2, -H/2);
                ctx.restore();
                // White flash at the cut point
                if (p < 0.58) {
                    ctx.fillStyle = `rgba(255,255,255,${(0.58 - p) / 0.08 * 0.6})`;
                    ctx.fillRect(0, 0, W, H);
                }
            }
            break;
        }
    }

    ctx.globalAlpha = 1;
    ctx.restore();
}

// Transition duration in seconds (default if not specified in config)
const TRANSITION_DURATIONS = {
    fade: 0.5, 'wipe-right': 0.45, 'wipe-left': 0.45, 'wipe-down': 0.45, 'wipe-up': 0.45,
    'zoom-in': 0.5, 'zoom-out': 0.5, 'slide-left': 0.4, 'slide-right': 0.4, 'zoom-cut': 0.45,
    glitch: 0.6, iris: 0.55, 'split-h': 0.45, 'split-v': 0.45, rotate: 0.6,
};

function getTransitionDuration(type) {
    return TRANSITION_DURATIONS[type] ?? 0.5;
}

module.exports = { drawTransition, getTransitionDuration };