'use strict';
/**
 * stickman.js — APEX Engine v2.7 — RICO-STYLE REWRITE
 * ─────────────────────────────────────────────────────────────────────────
 * Complete overhaul to match Rico Animations visual style:
 *   • FRONT-FACING ¾ view — every limb always visible at idle
 *   • Thick filled limbs with rounded capsule joints
 *   • Large cartoony head with detailed face expressions
 *   • Lip-sync: mouth shape driven by live TTS amplitude data
 *   • Multi-stickman: characters: [...] array in a single layer
 *   • Skin tones, outfits, accessories, name labels
 *
 * NEW LAYER TYPES added to engine:
 *   'stickman'   — single or multi-character scene
 *   'scene-prop' — scenery (house, tree, road, bench, lamp, sign, building, fence)
 *   'weather'    — rain | snow | clouds | lightning | fog | sunny | storm
 *   'asset-3d'   — sprite/image with perspective tilt + drop shadow
 */

const { clamp, lerp, ease } = require('./easing');
const path = require('path');

const D2R = Math.PI / 180;

// ── Rico proportions — front-facing cartoony skeleton ─────────────────────
const PROP = {
    headR:      44,
    neckLen:    14,
    torsoH:     96,
    torsoW:     54,
    hipW:       40,
    shoulderY:  -96,
    armLen:     82,
    armR:       10,
    legLen:     100,
    legR:       11,
    jointR:     13,
    armSpread:  28,
    legSpread:  20,
    eyeOffX:    0.33,
    eyeOffY:    -0.08,
    mouthOffY:  0.42,
};

const SKIN_TONES = {
    light:   '#FDBCB4',
    medium:  '#C68642',
    tan:     '#A0522D',
    brown:   '#8D5524',
    dark:    '#4A2912',
    default: '#FDBCB4',
};

// ── Keyframe helper ────────────────────────────────────────────────────────
function sampleKeyframes(frames, t, fallback) {
    if (!frames || !frames.length) return fallback;
    if (t <= frames[0].t) return frames[0].angle;
    for (let i = 0; i < frames.length - 1; i++) {
        const a = frames[i], b = frames[i + 1];
        if (t >= a.t && t <= b.t) {
            const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
            return lerp(a.angle, b.angle, f);
        }
    }
    return frames[frames.length - 1].angle;
}

// ── Walk / Run / Dance poses ───────────────────────────────────────────────
function walkPose(phase, style) {
    const s = Math.sin(phase * 2 * Math.PI);
    switch (style) {
        case 2: return { rLeg:-38*s, lLeg:38*s, rArm:30*s, lArm:-30*s, bobY:Math.abs(s)*-16, torsoTilt:4*s, headTilt:5*s };
        case 3: return { rLeg:-22*s, lLeg:22*s, rArm:15*s, lArm:-15*s, bobY:28+Math.abs(s)*-4, torsoTilt:2*s, headTilt:0 };
        case 4: return { rLeg:-55*s, lLeg:55*s, rArm:55*s, lArm:-55*s, bobY:Math.abs(s)*-24, torsoTilt:6*s, headTilt:4 };
        default:return { rLeg:-30*s, lLeg:30*s, rArm:28*s, lArm:-28*s, bobY:Math.abs(s)*-10, torsoTilt:3*s, headTilt:3*s };
    }
}

function dancePose(phase, style) {
    if (typeof style === 'string') return namedDancePose(phase, style);
    const s = Math.sin(phase * 2 * Math.PI);
    const s2= Math.sin(phase * 4 * Math.PI);
    const c = Math.cos(phase * 2 * Math.PI);
    switch (style) {
        case 2: return { rArm:phase<0.5?-80:10, lArm:phase<0.5?10:80, rLeg:8*s, lLeg:-8*s, bobY:Math.abs(s)*-8, hipShiftX:16*s, torsoTilt:10*s, headTilt:8*s };
        case 3: { const st=Math.floor(phase*8)/8, ss=Math.sin(st*2*Math.PI)>=0?1:-1;
                  return { rArm:ss*65, lArm:-ss*65, rLeg:0, lLeg:0, bobY:0, hipShiftX:ss*12, torsoTilt:ss*8, headTilt:ss*14 }; }
        case 4: return { rArm:-110+28*s, lArm:110-28*s, rLeg:-18*Math.abs(s), lLeg:-18*Math.abs(s), bobY:Math.abs(s)*-38, hipShiftX:0, torsoTilt:0, headTilt:0 };
        default:return { rArm:-55+38*s, lArm:55-38*s2, rLeg:12*s, lLeg:-12*s, bobY:Math.abs(c)*-12, hipShiftX:12*s, torsoTilt:8*s, headTilt:10*s };
    }
}

function namedDancePose(phase, name) {
    const s = Math.sin(phase * 2 * Math.PI);
    switch (name) {
        case 'floss': { const dir=Math.sin(phase*4*Math.PI)>=0?1:-1;
            return { rArm:dir*95, lArm:-dir*95, rLeg:6*s, lLeg:-6*s, bobY:Math.abs(s)*-10, hipShiftX:-dir*12, torsoTilt:dir*8, headTilt:dir*6 }; }
        case 'wave': return { rArm:-155+22*Math.sin(phase*6*Math.PI), lArm:20, rLeg:0, lLeg:0, bobY:0, hipShiftX:0, torsoTilt:0, headTilt:4*s };
        case 'bounce':return { rArm:-32, lArm:32, rLeg:0, lLeg:0, bobY:Math.abs(s)*-22, hipShiftX:0, torsoTilt:0, headTilt:0 };
        default:      return { rArm:-145+22*s, lArm:145-22*s, rLeg:-12*Math.abs(s), lLeg:-12*Math.abs(s), bobY:Math.abs(s)*-32, hipShiftX:8*s, torsoTilt:4*s, headTilt:8*s };
    }
}

// ── Expressions & Gestures ─────────────────────────────────────────────────
const EXPRESSIONS = {
    neutral:       { mouth:'flat',    eyes:'dot',    headTiltAdd:0  },
    happy:         { mouth:'smile',   eyes:'dot',    headTiltAdd:0  },
    sad:           { mouth:'frown',   eyes:'half',   headTiltAdd:10 },
    surprised:     { mouth:'o',       eyes:'wide',   headTiltAdd:0,  rArmOverride:-140, lArmOverride:140 },
    talking:       { mouth:'talk',    eyes:'dot',    headTiltAdd:0  },
    thinking:      { mouth:'flat',    eyes:'dot',    headTiltAdd:-8, rArmOverride:-165  },
    'scratch-head':{ mouth:'flat',    eyes:'dot',    headTiltAdd:0,  rArmOverride:-175, scratchWiggle:true },
    excited:       { mouth:'smile',   eyes:'star',   headTiltAdd:0,  rArmOverride:-155, lArmOverride:155  },
    angry:         { mouth:'frown',   eyes:'angry',  headTiltAdd:-5 },
    shout:         { mouth:'shout',   eyes:'wide',   headTiltAdd:0,  rArmOverride:-130, lArmOverride:130  },
    laugh:         { mouth:'laugh',   eyes:'squint', headTiltAdd:5  },
    wink:          { mouth:'smile',   eyes:'wink',   headTiltAdd:0  },
    nervous:       { mouth:'nervous', eyes:'dot',    headTiltAdd:6,  sweat:true },
    love:          { mouth:'smile',   eyes:'heart',  headTiltAdd:0  },
};

const GESTURES = {
    'point-right':  { rArmOverride:85,   lArmOverride:null },
    'point-left':   { rArmOverride:null,  lArmOverride:-85  },
    'thumbsup':     { rArmOverride:45,   lArmOverride:null  },
    'arms-up':      { rArmOverride:175,  lArmOverride:175   },
    'wave-right':   { rArmOverride:-125, lArmOverride:null,  wiggle:true },
    'wave-left':    { rArmOverride:null,  lArmOverride:125,  wiggle:true },
    'facepalm':     { rArmOverride:-170, lArmOverride:null   },
    'crossed-arms': { rArmOverride:40,   lArmOverride:-40   },
    'shrug':        { rArmOverride:60,   lArmOverride:-60   },
};

const LOCOMOTION = new Set(['idle','walk','run','jump','moonwalk','dance']);
const _seqCache  = new WeakMap();

function getResolvedSequence(layer) {
    if (_seqCache.has(layer)) return _seqCache.get(layer);
    const entries = layer.sequence || [];
    let cursorX = layer.x ?? 0;
    const resolved = entries.map((entry, i) => {
        const next = entries[i+1];
        const duration = entry.duration ?? (next ? Math.max(0.1, next.t-entry.t) : 2);
        const name = entry.action;
        let action, expression, gesture, bubble;
        if (LOCOMOTION.has(name)) {
            const fromX=cursorX, toX=entry.toX??fromX;
            action={ type:name, style:entry.style??1, from:{x:fromX}, to:{x:toX}, startAt:entry.t, duration, loop:entry.loop??(name==='dance') };
            cursorX=toX;
        } else if (name==='thought'||name==='speech') {
            bubble={ text:entry.text, type:name, startAt:entry.t, duration };
        } else if (GESTURES[name]) { gesture=name;
        } else if (EXPRESSIONS[name]) { expression=name; }
        return { startAt:entry.t, duration, action, expression, gesture, bubble };
    });
    _seqCache.set(layer, resolved);
    return resolved;
}

function findActiveSegment(resolved, t) {
    let active=null;
    for (const seg of resolved) { if (t>=seg.startAt) active=seg; else break; }
    return active;
}

// ── Color utils ────────────────────────────────────────────────────────────
function parseHex(h) {
    h=h.replace('#','');
    if(h.length===3) h=h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
    return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];
}
function shiftColor(hex,amt) {
    try {
        const c=parseHex(hex);
        return `rgb(${clamp(c[0]+Math.round(amt*255),0,255)},${clamp(c[1]+Math.round(amt*255),0,255)},${clamp(c[2]+Math.round(amt*255),0,255)})`;
    } catch(e) { return hex; }
}
const lighten=(h,a)=>shiftColor(h,a);
const darken =(h,a)=>shiftColor(h,-a);

// ── Draw capsule limb ──────────────────────────────────────────────────────
function drawCapsule(ctx, x1, y1, x2, y2, r, color) {
    const dx=x2-x1, dy=y2-y1, len=Math.sqrt(dx*dx+dy*dy);
    if(len<0.5) return;
    const nx=-dy/len, ny=dx/len;
    ctx.beginPath();
    ctx.moveTo(x1+nx*r,y1+ny*r);
    ctx.lineTo(x2+nx*r,y2+ny*r);
    ctx.arc(x2,y2,r,Math.atan2(ny,nx),Math.atan2(-ny,-nx),false);
    ctx.lineTo(x1-nx*r,y1-ny*r);
    ctx.arc(x1,y1,r,Math.atan2(-ny,-nx),Math.atan2(ny,nx),false);
    ctx.closePath();
    const g=ctx.createLinearGradient(x1+nx*r,y1+ny*r,x1-nx*r,y1-ny*r);
    g.addColorStop(0,lighten(color,0.18));
    g.addColorStop(1,darken(color,0.22));
    ctx.fillStyle=g; ctx.fill();
    ctx.strokeStyle=darken(color,0.35); ctx.lineWidth=1.5; ctx.stroke();
}

function drawJoint(ctx, x, y, r, color) {
    ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2);
    const g=ctx.createRadialGradient(x-r*0.3,y-r*0.3,0,x,y,r);
    g.addColorStop(0,lighten(color,0.25));
    g.addColorStop(1,darken(color,0.15));
    ctx.fillStyle=g; ctx.fill();
    ctx.strokeStyle=darken(color,0.4); ctx.lineWidth=1.5; ctx.stroke();
}

function drawFoot(ctx, x, y, dir, color) {
    ctx.beginPath();
    ctx.ellipse(x+dir*14,y+8,22,9,0,0,Math.PI*2);
    ctx.fillStyle=darken(color,0.3); ctx.fill();
    ctx.strokeStyle=darken(color,0.5); ctx.lineWidth=1.5; ctx.stroke();
}

// ── Outfit ─────────────────────────────────────────────────────────────────
function drawOutfit(ctx, outfit, skin, P) {
    const o=outfit||{};
    const shirtC=o.shirt||'#3a7bd5', pantsC=o.pants||'#1a1a2e';
    const sw=P.torsoW, hw=P.hipW;

    // Shirt trapezoid
    ctx.beginPath();
    ctx.moveTo(-sw/2,P.shoulderY); ctx.lineTo(sw/2,P.shoulderY);
    ctx.lineTo(hw/2,0);            ctx.lineTo(-hw/2,0);
    ctx.closePath();
    const tg=ctx.createLinearGradient(-sw/2,P.shoulderY,sw/2,0);
    tg.addColorStop(0,lighten(shirtC,0.1));
    tg.addColorStop(1,darken(shirtC,0.15));
    ctx.fillStyle=tg; ctx.fill();
    ctx.strokeStyle=darken(shirtC,0.3); ctx.lineWidth=2; ctx.stroke();

    // Collar V
    ctx.strokeStyle=darken(shirtC,0.4); ctx.lineWidth=2.5;
    ctx.beginPath();
    ctx.moveTo(-sw*0.18,P.shoulderY);
    ctx.lineTo(0,P.shoulderY+16);
    ctx.lineTo(sw*0.18,P.shoulderY);
    ctx.stroke();

    // Pants
    const pantsH=P.torsoH*0.28;
    ctx.beginPath();
    ctx.moveTo(-hw/2,0); ctx.lineTo(hw/2,0);
    ctx.lineTo(hw/2+4,pantsH); ctx.lineTo(-hw/2-4,pantsH);
    ctx.closePath();
    ctx.fillStyle=pantsC; ctx.fill();
    ctx.strokeStyle=darken(pantsC,0.3); ctx.lineWidth=1.5; ctx.stroke();

    // Belt
    ctx.fillStyle=darken(pantsC,0.4); ctx.fillRect(-hw/2-2,-6,hw+4,10);
    ctx.fillStyle='#c8a84b'; ctx.fillRect(-8,-5,16,8);

    return { shoeColor: o.shoes||'#222222' };
}

// ── Face ───────────────────────────────────────────────────────────────────
function drawFace(ctx, R, expr, t, lipAmp, skin) {
    const eyeX=R*PROP.eyeOffX, eyeY=R*PROP.eyeOffY;
    const eyeR=R*0.13;

    // Eye whites
    ctx.fillStyle='#ffffff';
    ctx.beginPath(); ctx.ellipse(-eyeX,eyeY,eyeR*1.4,eyeR*1.15,0,0,Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.ellipse( eyeX,eyeY,eyeR*1.4,eyeR*1.15,0,0,Math.PI*2); ctx.fill();
    ctx.strokeStyle='#222'; ctx.lineWidth=1.8;
    ctx.beginPath(); ctx.ellipse(-eyeX,eyeY,eyeR*1.4,eyeR*1.15,0,0,Math.PI*2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse( eyeX,eyeY,eyeR*1.4,eyeR*1.15,0,0,Math.PI*2); ctx.stroke();

    const drawPupil=(px,py)=>{
        ctx.fillStyle='#1a1a2e';
        ctx.beginPath(); ctx.arc(px+eyeR*0.18,py+eyeR*0.1,eyeR*0.75,0,Math.PI*2); ctx.fill();
        ctx.fillStyle='#ffffff';
        ctx.beginPath(); ctx.arc(px+eyeR*0.28,py,eyeR*0.28,0,Math.PI*2); ctx.fill();
    };

    if (expr.eyes==='wide') {
        drawPupil(-eyeX,eyeY); drawPupil(eyeX,eyeY);
    } else if (expr.eyes==='half') {
        drawPupil(-eyeX,eyeY); drawPupil(eyeX,eyeY);
        ctx.fillStyle=skin||SKIN_TONES.default;
        ctx.beginPath(); ctx.ellipse(-eyeX,eyeY-eyeR*0.6,eyeR*1.4,eyeR*0.8,0,Math.PI,Math.PI*2); ctx.fill();
        ctx.beginPath(); ctx.ellipse( eyeX,eyeY-eyeR*0.6,eyeR*1.4,eyeR*0.8,0,Math.PI,Math.PI*2); ctx.fill();
    } else if (expr.eyes==='squint') {
        ctx.strokeStyle='#222'; ctx.lineWidth=2.5;
        ctx.beginPath(); ctx.arc(-eyeX,eyeY,eyeR,0.1*Math.PI,0.9*Math.PI); ctx.stroke();
        ctx.beginPath(); ctx.arc( eyeX,eyeY,eyeR,0.1*Math.PI,0.9*Math.PI); ctx.stroke();
    } else if (expr.eyes==='angry') {
        drawPupil(-eyeX,eyeY+eyeR*0.2); drawPupil(eyeX,eyeY+eyeR*0.2);
        ctx.strokeStyle='#1a1a1a'; ctx.lineWidth=3;
        ctx.beginPath(); ctx.moveTo(-eyeX-eyeR*1.3,eyeY-eyeR*1.6); ctx.lineTo(-eyeX+eyeR*0.6,eyeY-eyeR*1.1); ctx.stroke();
        ctx.beginPath(); ctx.moveTo( eyeX+eyeR*1.3,eyeY-eyeR*1.6); ctx.lineTo( eyeX-eyeR*0.6,eyeY-eyeR*1.1); ctx.stroke();
    } else if (expr.eyes==='wink') {
        drawPupil(-eyeX,eyeY);
        ctx.strokeStyle='#222'; ctx.lineWidth=2.5;
        ctx.beginPath(); ctx.arc(eyeX,eyeY,eyeR,0.05*Math.PI,0.95*Math.PI); ctx.stroke();
    } else if (expr.eyes==='heart') {
        [-eyeX,eyeX].forEach(px=>{
            ctx.fillStyle='#e63'; ctx.save();
            ctx.translate(px,eyeY); ctx.scale(0.45,0.45);
            ctx.beginPath(); ctx.moveTo(0,0);
            ctx.bezierCurveTo(-18,-20,-36,0,-18,16);
            ctx.bezierCurveTo(0,32,18,16,18,16);
            ctx.bezierCurveTo(36,0,18,-20,0,0);
            ctx.fill(); ctx.restore();
        });
    } else if (expr.eyes==='star') {
        const drawStar=(px,py)=>{
            const spikes=5,or=eyeR*1.1,ir=eyeR*0.5;
            ctx.fillStyle='#FFD700'; ctx.beginPath();
            for(let i=0;i<spikes*2;i++){
                const r=i%2===0?or:ir, a=(i/(spikes*2))*Math.PI*2-Math.PI/2;
                i===0?ctx.moveTo(px+Math.cos(a)*r,py+Math.sin(a)*r):ctx.lineTo(px+Math.cos(a)*r,py+Math.sin(a)*r);
            }
            ctx.closePath(); ctx.fill();
        };
        drawStar(-eyeX,eyeY); drawStar(eyeX,eyeY);
    } else {
        drawPupil(-eyeX,eyeY); drawPupil(eyeX,eyeY);
        ctx.strokeStyle='#333'; ctx.lineWidth=2;
        ctx.beginPath(); ctx.arc(-eyeX,eyeY-eyeR*1.8,eyeR*1.3,-0.6*Math.PI,-0.4*Math.PI); ctx.stroke();
        ctx.beginPath(); ctx.arc( eyeX,eyeY-eyeR*1.8,eyeR*1.3,-0.6*Math.PI,-0.4*Math.PI); ctx.stroke();
    }

    // Nose
    ctx.fillStyle=darken(skin||SKIN_TONES.default,0.12);
    ctx.beginPath(); ctx.ellipse(0,eyeY+R*0.28,R*0.08,R*0.06,0,0,Math.PI*2); ctx.fill();

    // Mouth
    const my=R*PROP.mouthOffY, mw=R*0.38;
    const openness=lipAmp?lipAmp*R*0.28+2:0;
    ctx.strokeStyle='#333'; ctx.lineWidth=2.2; ctx.fillStyle='#222';

    if (expr.mouth==='talk'||openness>2) {
        const ht=Math.max(openness,4);
        ctx.beginPath(); ctx.ellipse(0,my,mw*0.7,ht,0,0,Math.PI*2);
        ctx.fillStyle='#fff'; ctx.fill();
        ctx.strokeStyle='#333'; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-mw*0.7,my); ctx.lineTo(mw*0.7,my);
        ctx.strokeStyle='#444'; ctx.lineWidth=1.5; ctx.stroke();
    } else if (expr.mouth==='smile') {
        ctx.beginPath(); ctx.arc(0,my-R*0.12,mw*0.9,0.08*Math.PI,0.92*Math.PI); ctx.stroke();
        ctx.fillStyle=darken(skin||SKIN_TONES.default,0.08);
        ctx.beginPath(); ctx.arc(-mw*1.1,my-R*0.05,R*0.05,0,Math.PI*2); ctx.fill();
        ctx.beginPath(); ctx.arc( mw*1.1,my-R*0.05,R*0.05,0,Math.PI*2); ctx.fill();
    } else if (expr.mouth==='frown') {
        ctx.beginPath(); ctx.arc(0,my+R*0.18,mw*0.9,1.08*Math.PI,1.92*Math.PI); ctx.stroke();
    } else if (expr.mouth==='o') {
        ctx.beginPath(); ctx.ellipse(0,my,R*0.16,R*0.2,0,0,Math.PI*2); ctx.stroke();
    } else if (expr.mouth==='shout') {
        ctx.beginPath(); ctx.ellipse(0,my,R*0.22,R*0.28,0,0,Math.PI*2);
        ctx.fillStyle='#222'; ctx.fill();
    } else if (expr.mouth==='laugh') {
        ctx.beginPath(); ctx.arc(0,my-R*0.08,mw,0,Math.PI); ctx.fill(); ctx.stroke();
    } else if (expr.mouth==='nervous') {
        ctx.beginPath(); ctx.moveTo(-mw*0.7,my);
        for(let i=0;i<=4;i++) ctx.lineTo(-mw*0.7+i*mw*0.35,my+(i%2===0?-4:4));
        ctx.stroke();
    } else {
        ctx.beginPath(); ctx.moveTo(-mw*0.55,my); ctx.lineTo(mw*0.55,my); ctx.stroke();
    }

    // Sweat drop
    if (expr.sweat) {
        const bob=Math.sin(t*3)*3;
        ctx.fillStyle='#66aaff';
        ctx.beginPath(); ctx.arc(R*0.72,-R*0.15+bob,R*0.1,0,Math.PI*2); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(R*0.72,-R*0.25+bob);
        ctx.lineTo(R*0.64,-R*0.08+bob);
        ctx.lineTo(R*0.80,-R*0.08+bob);
        ctx.closePath(); ctx.fill();
    }
}

// ── Bubble ─────────────────────────────────────────────────────────────────
function roundRect(ctx,x,y,w,h,r){
    ctx.beginPath();
    ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath();
}
function wrapText(ctx,text,cx,cy,maxW,lineH){
    const words=text.split(' '),lines=[];let line='';
    for(const w of words){const tt=line?line+' '+w:w;if(ctx.measureText(tt).width>maxW&&line){lines.push(line);line=w;}else line=tt;}
    if(line)lines.push(line);
    const sy=cy-((lines.length-1)*lineH)/2;
    lines.forEach((l,i)=>ctx.fillText(l,cx,sy+i*lineH));
}
function drawBubble(ctx,cfg,anchorX,anchorY,t){
    const startAt=cfg.startAt??0,duration=cfg.duration??3;
    if(t<startAt||(duration>0&&t>startAt+duration))return;
    const p=clamp((t-startAt)/0.3);
    const isSpeech=(cfg.type||'thought')==='speech';
    const bx=anchorX+(cfg.offsetX??80),by=anchorY+(cfg.offsetY??-30);
    const w=cfg.width??240,h=cfg.height??100;
    ctx.save();
    ctx.globalAlpha*=ease.easeOut(p);
    ctx.translate(bx,by);
    ctx.scale(0.7+0.3*ease.back(p),0.7+0.3*ease.back(p));
    ctx.shadowBlur=14;ctx.shadowColor='rgba(0,0,0,0.18)';
    ctx.fillStyle=cfg.bg||'#ffffff';ctx.strokeStyle=cfg.border||'#333333';ctx.lineWidth=3;
    roundRect(ctx,-w/2,-h,w,h,22);ctx.fill();ctx.shadowBlur=0;ctx.stroke();
    if(isSpeech){
        ctx.beginPath();ctx.moveTo(-16,0);ctx.lineTo(16,0);ctx.lineTo(-18,28);ctx.closePath();ctx.fill();ctx.stroke();
    } else {
        [[-w*0.3,14,10],[-w*0.4,30,6]].forEach(([cx,cy,r])=>{ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();ctx.stroke();});
    }
    ctx.fillStyle=cfg.textColor||'#111111';
    ctx.font=`${cfg.fontWeight||'bold'} ${cfg.fontSize||22}px ${cfg.fontFamily||'Arial,sans-serif'}`;
    ctx.textAlign='center';ctx.textBaseline='middle';
    wrapText(ctx,String(cfg.text||''),0,-h/2,w*0.82,(cfg.fontSize||22)*1.3);
    ctx.restore();
}

// ── Single character draw ──────────────────────────────────────────────────
function drawCharacter(ctx, cfg, W, H, t, globalAmp) {
    const scale=cfg.scale??1;
    const skin=SKIN_TONES[cfg.skin]||cfg.skin||SKIN_TONES.default;
    const P=PROP;

    // Resolve sequence
    let effAction=cfg.action, effExpression=cfg.expression;
    let effGesture=cfg.gesture, effBubble=cfg.speechBubble||cfg.thoughtBubble;
    if(cfg.sequence){
        const seg=findActiveSegment(getResolvedSequence(cfg),t);
        if(seg){
            if(seg.action) effAction=seg.action;
            if(seg.expression) effExpression=seg.expression;
            if(seg.gesture) effGesture=seg.gesture;
            if(seg.bubble) effBubble=seg.bubble;
        }
    }

    // Base pose
    let pose={rLeg:0,lLeg:0,rArm:-28,lArm:28,bobY:0,hipShiftX:0,torsoTilt:0,headTilt:0};
    let hipX=cfg.x??W/2, hipY=cfg.y??H*0.78, facing=cfg.facing??1;

    const action=effAction;
    if(action){
        const startAt=action.startAt??0,duration=action.duration??2;
        let localT=t-startAt;
        if(action.loop) localT=duration>0?((localT%duration)+duration)%duration:0;
        const actionT=clamp(localT/duration);

        if(action.type==='walk'||action.type==='run'){
            const isRun=action.type==='run';
            const strideDur=action.strideDur??(isRun?0.42:0.8);
            const phase=duration>0?(clamp(localT,0,duration)/strideDur)%1:0;
            Object.assign(pose,walkPose(phase<0?phase+1:phase,isRun?4:(action.style??1)));
            if(action.from&&action.to){
                hipX=lerp(action.from.x??hipX,action.to.x??hipX,actionT);
                hipY=lerp(action.from.y??hipY,action.to.y??hipY,actionT);
                facing=(action.to.x??hipX)>=(action.from.x??hipX)?1:-1;
            }
        } else if(action.type==='jump'){
            const arc=4*actionT*(1-actionT);
            pose.bobY=-(action.height??150)*Math.max(0,arc);
            pose.rArm=-150;pose.lArm=150;pose.rLeg=-20*arc;pose.lLeg=20*arc;
            if(action.from&&action.to) hipX=lerp(action.from.x??hipX,action.to.x??hipX,actionT);
        } else if(action.type==='moonwalk'){
            const strideDur=action.strideDur??0.6;
            const phase=duration>0?(clamp(localT,0,duration)/strideDur)%1:0;
            const s=Math.sin(phase*2*Math.PI);
            pose.rLeg=8*s;pose.lLeg=-8*s;pose.rArm=-95;pose.lArm=38;
            pose.bobY=Math.abs(s)*-4;pose.torsoTilt=-10;facing=-1;
            if(action.from&&action.to) hipX=lerp(action.from.x??hipX,action.to.x??hipX,actionT);
        } else if(action.type==='dance'){
            const loopDur=action.loopDur??1.2;
            const phase=loopDur>0?(Math.max(0,localT)/loopDur)%1:0;
            const dp=dancePose(phase,action.style??1);
            Object.assign(pose,dp);hipX+=(dp.hipShiftX??0);
        } else if(action.type==='idle'){
            pose.bobY=Math.sin(t*1.6)*5;pose.headTilt=Math.sin(t*0.7)*2.5;
        }
    }

    // Manual keyframe overrides
    const kf=cfg.pose||{};
    if(kf.rightArm) pose.rArm=sampleKeyframes(kf.rightArm,t,pose.rArm);
    if(kf.leftArm)  pose.lArm=sampleKeyframes(kf.leftArm, t,pose.lArm);
    if(kf.rightLeg) pose.rLeg=sampleKeyframes(kf.rightLeg,t,pose.rLeg);
    if(kf.leftLeg)  pose.lLeg=sampleKeyframes(kf.leftLeg, t,pose.lLeg);
    if(kf.headTilt) pose.headTilt=sampleKeyframes(kf.headTilt,t,pose.headTilt);

    // Expression overrides
    const exprName=effExpression||'neutral';
    const expr=EXPRESSIONS[exprName]||EXPRESSIONS.neutral;
    let headTilt=(pose.headTilt||0)+(expr.headTiltAdd||0);
    let scratchWiggle=expr.scratchWiggle?Math.sin(t*12)*10:0;
    if(expr.rArmOverride!==undefined) pose.rArm=expr.rArmOverride+scratchWiggle;
    if(expr.lArmOverride!==undefined) pose.lArm=expr.lArmOverride;

    // Gesture overrides
    if(effGesture&&GESTURES[effGesture]){
        const g=GESTURES[effGesture],wig=g.wiggle?Math.sin(t*10)*10:0;
        if(g.rArmOverride!=null) pose.rArm=g.rArmOverride+wig;
        if(g.lArmOverride!=null) pose.lArm=g.lArmOverride+wig;
    }

    // Lip sync
    let lipAmp=0;
    if(cfg.lipSync===true) lipAmp=globalAmp??0;
    else if(typeof cfg.lipSync==='number') lipAmp=cfg.lipSync;
    if(exprName==='talking'&&lipAmp===0) lipAmp=(Math.sin(t*14)*0.5+0.5)*0.7;

    // DRAW
    const hipDrawX=hipX+(pose.hipShiftX||0);
    const hipDrawY=hipY+(pose.bobY||0);

    ctx.save();
    ctx.translate(hipDrawX,hipDrawY);
    ctx.scale(scale*facing,scale);

    const {shoeColor}=drawOutfit(ctx,cfg.outfit,skin,P);

    // Legs
    const drawLeg=(side,angleDeg)=>{
        const lx=side*P.legSpread, rad=angleDeg*D2R;
        const dx=Math.sin(rad)*20, dy=Math.cos(rad)*P.legLen;
        drawCapsule(ctx,lx,0,lx+dx*0.5,dy*0.5,P.legR,skin);
        drawJoint(ctx,lx+dx*0.5,dy*0.5,P.jointR,skin);
        drawCapsule(ctx,lx+dx*0.5,dy*0.5,lx+dx,dy,P.legR-1,skin);
        drawFoot(ctx,lx+dx,dy,side,shoeColor);
    };
    drawLeg(1,pose.rLeg);
    drawLeg(-1,pose.lLeg);

    ctx.save();
    if(pose.torsoTilt) ctx.rotate(pose.torsoTilt*D2R);

    // Arms
    const drawArm=(side,angleDeg)=>{
        const ax=side*P.armSpread, ay=P.shoulderY+14, rad=angleDeg*D2R;
        const dx=Math.sin(rad)*P.armLen, dy=Math.cos(rad)*P.armLen*-1;
        const ex=ax+dx, ey=ay+dy;
        drawCapsule(ctx,ax,ay,ax+dx*0.5,ay+dy*0.5,P.armR,skin);
        drawJoint(ctx,ax+dx*0.5,ay+dy*0.5,P.jointR-1,skin);
        drawCapsule(ctx,ax+dx*0.5,ay+dy*0.5,ex,ey,P.armR-1,skin);
        ctx.beginPath();ctx.arc(ex,ey,P.jointR-2,0,Math.PI*2);
        ctx.fillStyle=skin;ctx.fill();
        ctx.strokeStyle=darken(skin,0.3);ctx.lineWidth=1.5;ctx.stroke();
    };
    drawArm(1,pose.rArm);
    drawArm(-1,pose.lArm);

    // Head
    const headY=P.shoulderY-P.neckLen-P.headR;
    drawCapsule(ctx,0,P.shoulderY,0,P.shoulderY-P.neckLen,P.jointR-2,skin);

    ctx.save();
    ctx.translate(0,headY);
    ctx.rotate(headTilt*D2R);

    ctx.beginPath();ctx.arc(0,0,P.headR,0,Math.PI*2);
    const hg=ctx.createRadialGradient(-P.headR*0.3,-P.headR*0.35,0,0,0,P.headR);
    hg.addColorStop(0,lighten(skin,0.18));hg.addColorStop(1,darken(skin,0.08));
    ctx.fillStyle=hg;ctx.fill();
    ctx.strokeStyle=darken(skin,0.35);ctx.lineWidth=2;ctx.stroke();

    // Ears
    ctx.beginPath();ctx.arc(-P.headR,0,P.headR*0.22,0,Math.PI*2);ctx.fillStyle=skin;ctx.fill();ctx.strokeStyle=darken(skin,0.3);ctx.lineWidth=1.5;ctx.stroke();
    ctx.beginPath();ctx.arc( P.headR,0,P.headR*0.22,0,Math.PI*2);ctx.fill();ctx.stroke();

    // Hair
    const hairColor=cfg.outfit?.hair||'#1a1a1a';
    ctx.fillStyle=hairColor;
    ctx.beginPath();ctx.ellipse(0,-P.headR*0.55,P.headR*0.85,P.headR*0.55,0,Math.PI,Math.PI*2);ctx.fill();
    ctx.strokeStyle=darken(hairColor,0.2);ctx.lineWidth=1.2;
    for(let i=-3;i<=3;i++){
        ctx.beginPath();ctx.moveTo(i*8,-P.headR*0.9);ctx.quadraticCurveTo(i*8+4,-P.headR*0.6,i*10,-P.headR*0.4);ctx.stroke();
    }

    drawFace(ctx,P.headR,expr,t,lipAmp,skin);
    ctx.restore();
    ctx.restore();

    // Shoulder joints
    drawJoint(ctx,P.armSpread,P.shoulderY+14,P.jointR,skin);
    drawJoint(ctx,-P.armSpread,P.shoulderY+14,P.jointR,skin);

    ctx.restore();

    // Bubble
    if(effBubble){
        drawBubble(ctx,effBubble,
            hipDrawX+(P.headR*scale*facing*1.2),
            hipDrawY+(P.shoulderY-P.neckLen-P.headR*2)*scale,t);
    }

    // Name label
    if(cfg.name){
        ctx.save();
        ctx.font=`bold ${Math.round(22*scale)}px Arial,sans-serif`;
        ctx.textAlign='center';ctx.textBaseline='bottom';
        ctx.fillStyle=cfg.nameColor||'#ffffff';
        ctx.shadowBlur=6;ctx.shadowColor='rgba(0,0,0,0.7)';
        ctx.fillText(cfg.name,hipDrawX,hipDrawY+(P.shoulderY-P.neckLen-P.headR*2-8)*scale);
        ctx.restore();
    }
}

// ── Character style router ─────────────────────────────────────────────────
function routeCharacter(ctx, cfg, W, H, t, amp) {
    const style = cfg.style || 'classic';
    if (style === 'chibi') return drawChibiCharacter(ctx, cfg, W, H, t, amp);
    return drawCharacter(ctx, cfg, W, H, t, amp); // default: classic
}

// ── Public drawStickman ────────────────────────────────────────────────────
function drawStickman(ctx, layer, W, H, t, dur, amp) {
    if(layer.characters&&Array.isArray(layer.characters)){
        for(const ch of layer.characters) routeCharacter(ctx,ch,W,H,t,amp);
        return;
    }
    routeCharacter(ctx,layer,W,H,t,amp);
}

// ══════════════════════════════════════════════════════════════════════════
// CHIBI ANIME STYLE — Based on SVG reference analysis
// Head ~50% total height, stubby limbs, mitten hands, no visible joints,
// huge gradient eyes, cheek blush, small mouth low on face.
// All actions/expressions/gestures/lipSync work identically to classic.
// Usage: { type:'stickman', style:'chibi', ... }
// ══════════════════════════════════════════════════════════════════════════

// Chibi proportions — everything relative to headR
const CHIBI = {
    headR:      58,    // large — dominates the character
    headRY:     62,    // slightly taller than wide (anime oval)
    chinDrop:   12,    // how far chin drops below center (soft point)
    neckH:       6,    // almost no neck
    bodyW:      52,    // torso width
    bodyH:      48,    // torso height — very short
    bodyR:      14,    // corner radius on torso rounded rect
    armW:       14,    // arm tube half-width
    armLen:     52,    // short stubby arms
    armSpread:  30,    // how far out from body center arms start
    armRestAng: 38,    // idle arm angle — always slightly out
    legW:       16,    // leg tube half-width
    legLen:     68,    // leg length
    legSpread:  18,    // half-distance between legs
    footW:      26,    // foot ellipse half-width
    footH:      10,    // foot ellipse half-height
    eyeRX:      13,    // eye horizontal radius
    eyeRY:      16,    // eye vertical radius (tall anime eyes)
    eyeOffX:    0.38,  // fraction of headR
    eyeOffY:    0.0,   // centered vertically on head
    pupilR:      7,
    blushR:     10,    // cheek blush radius
    blushOffX:  0.52,
    blushOffY:  0.28,
    mouthOffY:  0.52,  // low on face
    browH:       3,
    browOffY:  -0.32,  // above eyes
};

function drawChibiCharacter(ctx, cfg, W, H, t, globalAmp) {
    const scale  = cfg.scale ?? 1;
    const skin   = SKIN_TONES[cfg.skin] || cfg.skin || SKIN_TONES.default;
    const C      = CHIBI;

    // ── Resolve sequence (reuse classic resolver) ──────────────────────────
    let effAction=cfg.action, effExpression=cfg.expression;
    let effGesture=cfg.gesture, effBubble=cfg.speechBubble||cfg.thoughtBubble;
    if(cfg.sequence){
        const seg=findActiveSegment(getResolvedSequence(cfg),t);
        if(seg){
            if(seg.action) effAction=seg.action;
            if(seg.expression) effExpression=seg.expression;
            if(seg.gesture) effGesture=seg.gesture;
            if(seg.bubble) effBubble=seg.bubble;
        }
    }

    // ── Pose resolution (reuse classic action math) ────────────────────────
    let pose={rLeg:0,lLeg:0,rArm:C.armRestAng,lArm:-C.armRestAng,
              bobY:0,hipShiftX:0,torsoTilt:0,headTilt:0};
    let hipX=cfg.x??W/2, hipY=cfg.y??H*0.78, facing=cfg.facing??1;

    const action=effAction;
    if(action){
        const startAt=action.startAt??0,duration=action.duration??2;
        let localT=t-startAt;
        if(action.loop) localT=duration>0?((localT%duration)+duration)%duration:0;
        const actionT=clamp(localT/duration);

        if(action.type==='walk'||action.type==='run'){
            const isRun=action.type==='run';
            const strideDur=action.strideDur??(isRun?0.42:0.8);
            const phase=duration>0?(clamp(localT,0,duration)/strideDur)%1:0;
            const wp=walkPose(phase<0?phase+1:phase,isRun?4:(action.style??1));
            // Chibi arms swing less dramatically
            Object.assign(pose,{
                rLeg:wp.rLeg*0.7, lLeg:wp.lLeg*0.7,
                rArm:C.armRestAng+wp.rArm*0.5, lArm:-C.armRestAng+wp.lArm*0.5,
                bobY:wp.bobY*0.6, torsoTilt:wp.torsoTilt*0.5, headTilt:wp.headTilt*0.6,
            });
            if(action.from&&action.to){
                hipX=lerp(action.from.x??hipX,action.to.x??hipX,actionT);
                hipY=lerp(action.from.y??hipY,action.to.y??hipY,actionT);
                facing=(action.to.x??hipX)>=(action.from.x??hipX)?1:-1;
            }
        } else if(action.type==='jump'){
            const arc=4*actionT*(1-actionT);
            pose.bobY=-(action.height??120)*Math.max(0,arc);
            pose.rArm=-130;pose.lArm=130;pose.rLeg=-15*arc;pose.lLeg=15*arc;
            if(action.from&&action.to) hipX=lerp(action.from.x??hipX,action.to.x??hipX,actionT);
        } else if(action.type==='dance'){
            const loopDur=action.loopDur??1.2;
            const phase=loopDur>0?(Math.max(0,localT)/loopDur)%1:0;
            const dp=dancePose(phase,action.style??1);
            pose.rArm=C.armRestAng+(dp.rArm??0)*0.6;
            pose.lArm=-C.armRestAng+(dp.lArm??0)*0.6;
            pose.rLeg=(dp.rLeg??0)*0.7; pose.lLeg=(dp.lLeg??0)*0.7;
            pose.bobY=(dp.bobY??0)*0.8; pose.headTilt=(dp.headTilt??0)*0.7;
            hipX+=(dp.hipShiftX??0)*0.5;
        } else if(action.type==='moonwalk'){
            const strideDur=0.6;
            const phase=duration>0?(clamp(localT,0,duration)/strideDur)%1:0;
            const s=Math.sin(phase*2*Math.PI);
            pose.rLeg=6*s;pose.lLeg=-6*s;
            pose.rArm=C.armRestAng-60;pose.lArm=-C.armRestAng+20;
            pose.torsoTilt=-8;facing=-1;
            if(action.from&&action.to) hipX=lerp(action.from.x??hipX,action.to.x??hipX,actionT);
        } else if(action.type==='idle'){
            pose.bobY=Math.sin(t*1.4)*4;
            pose.headTilt=Math.sin(t*0.6)*3;
            pose.rArm=C.armRestAng+Math.sin(t*0.8)*4;
            pose.lArm=-C.armRestAng-Math.sin(t*0.8)*4;
        }
    }

    // Keyframe overrides
    const kf=cfg.pose||{};
    if(kf.rightArm) pose.rArm=sampleKeyframes(kf.rightArm,t,pose.rArm);
    if(kf.leftArm)  pose.lArm=sampleKeyframes(kf.leftArm, t,pose.lArm);
    if(kf.rightLeg) pose.rLeg=sampleKeyframes(kf.rightLeg,t,pose.rLeg);
    if(kf.leftLeg)  pose.lLeg=sampleKeyframes(kf.leftLeg, t,pose.lLeg);
    if(kf.headTilt) pose.headTilt=sampleKeyframes(kf.headTilt,t,pose.headTilt);

    // Expression arm overrides
    const exprName=effExpression||'neutral';
    const expr=EXPRESSIONS[exprName]||EXPRESSIONS.neutral;
    let headTilt=(pose.headTilt||0)+(expr.headTiltAdd||0);
    const scratchWiggle=expr.scratchWiggle?Math.sin(t*12)*8:0;
    if(expr.rArmOverride!==undefined) pose.rArm=expr.rArmOverride+scratchWiggle;
    if(expr.lArmOverride!==undefined) pose.lArm=expr.lArmOverride;

    // Gesture overrides
    if(effGesture&&GESTURES[effGesture]){
        const g=GESTURES[effGesture],wig=g.wiggle?Math.sin(t*10)*8:0;
        if(g.rArmOverride!=null) pose.rArm=g.rArmOverride+wig;
        if(g.lArmOverride!=null) pose.lArm=g.lArmOverride+wig;
    }

    // Lip sync
    let lipAmp=0;
    if(cfg.lipSync===true) lipAmp=globalAmp??0;
    else if(typeof cfg.lipSync==='number') lipAmp=cfg.lipSync;
    if(exprName==='talking'&&lipAmp===0) lipAmp=(Math.sin(t*14)*0.5+0.5)*0.65;

    // ── DRAW ──────────────────────────────────────────────────────────────
    const hipDrawX=hipX+(pose.hipShiftX||0);
    const hipDrawY=hipY+(pose.bobY||0);
    const outfit=cfg.outfit||{};
    const shirtC=outfit.shirt||'#3a7bd5';
    const pantsC=outfit.pants||'#1a1a2e';
    const shoeC =outfit.shoes||'#222222';
    const hairC =outfit.hair ||'#1a1a1a';

    ctx.save();
    ctx.translate(hipDrawX, hipDrawY);
    ctx.scale(scale*facing, scale);

    // ── Shadow ellipse on ground ───────────────────────────────────────────
    ctx.save();
    ctx.scale(1/facing,1); // undo flip for shadow so it's not mirrored
    const sg=ctx.createRadialGradient(0,6,0,0,6,C.legSpread*2.2);
    sg.addColorStop(0,'rgba(0,0,0,0.28)');sg.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=sg;
    ctx.beginPath();ctx.ellipse(0,6,C.legSpread*2.2,8,0,0,Math.PI*2);ctx.fill();
    ctx.restore();

    // ── Legs (drawn first, behind body) ───────────────────────────────────
    const drawChibiLeg=(side,angleDeg)=>{
        const lx=side*C.legSpread;
        const rad=angleDeg*D2R;
        const sw=Math.sin(rad)*18; // slight sway
        const legX2=lx+sw, legY2=C.legLen;

        // Upper leg
        ctx.beginPath();
        ctx.moveTo(lx-C.legW*0.9,0);
        ctx.lineTo(lx+C.legW*0.9,0);
        ctx.lineTo(legX2+C.legW*0.75,legY2*0.5);
        ctx.lineTo(legX2-C.legW*0.75,legY2*0.5);
        ctx.closePath();
        ctx.fillStyle=pantsC;ctx.fill();
        ctx.strokeStyle=darken(pantsC,0.3);ctx.lineWidth=1.5;ctx.stroke();

        // Knee — subtle, no harsh circle
        ctx.beginPath();ctx.arc(legX2,legY2*0.5,C.legW*0.78,0,Math.PI*2);
        ctx.fillStyle=darken(pantsC,0.08);ctx.fill();

        // Lower leg (skin coloured shin)
        ctx.beginPath();
        ctx.moveTo(legX2-C.legW*0.75,legY2*0.5);
        ctx.lineTo(legX2+C.legW*0.75,legY2*0.5);
        ctx.lineTo(legX2+C.legW*0.6,legY2);
        ctx.lineTo(legX2-C.legW*0.6,legY2);
        ctx.closePath();
        ctx.fillStyle=skin;ctx.fill();
        ctx.strokeStyle=darken(skin,0.25);ctx.lineWidth=1.2;ctx.stroke();

        // Foot — rounded oval
        ctx.beginPath();
        ctx.ellipse(legX2+side*6,legY2+C.footH,C.footW,C.footH,0,0,Math.PI*2);
        ctx.fillStyle=shoeC;ctx.fill();
        ctx.strokeStyle=darken(shoeC,0.3);ctx.lineWidth=1.5;ctx.stroke();
        // Shoe highlight
        ctx.beginPath();
        ctx.ellipse(legX2+side*4,legY2+C.footH-3,C.footW*0.4,C.footH*0.5,0,0,Math.PI*2);
        ctx.fillStyle='rgba(255,255,255,0.18)';ctx.fill();
    };
    drawChibiLeg(1,pose.rLeg);
    drawChibiLeg(-1,pose.lLeg);

    // ── Torso (shirt) ──────────────────────────────────────────────────────
    ctx.save();
    if(pose.torsoTilt) ctx.rotate(pose.torsoTilt*D2R);

    const bw=C.bodyW,bh=C.bodyH,br=C.bodyR;
    const by=-(C.neckH+bh); // top of body relative to hip

    // Body rounded rect
    ctx.beginPath();
    ctx.moveTo(-bw/2+br,by);
    ctx.arcTo(bw/2,by,bw/2,by+bh,br);
    ctx.arcTo(bw/2,by+bh,-bw/2,by+bh,br*0.5);
    ctx.arcTo(-bw/2,by+bh,-bw/2,by,br*0.5);
    ctx.arcTo(-bw/2,by,-bw/2+br,by,br);
    ctx.closePath();
    const tg=ctx.createLinearGradient(0,by,0,by+bh);
    tg.addColorStop(0,lighten(shirtC,0.15));tg.addColorStop(1,darken(shirtC,0.1));
    ctx.fillStyle=tg;ctx.fill();
    ctx.strokeStyle=darken(shirtC,0.3);ctx.lineWidth=2;ctx.stroke();

    // Collar — small U neckline
    ctx.beginPath();
    ctx.arc(0,by+4,bw*0.18,0.8*Math.PI,Math.PI*0.2,true);
    ctx.strokeStyle=darken(shirtC,0.4);ctx.lineWidth=2;ctx.stroke();

    // ── Arms (chibi: short, stubby, rounded mitten hands) ─────────────────
    const shoulderY=by+8;
    const drawChibiArm=(side,angleDeg)=>{
        const ax=side*(bw/2-4), ay=shoulderY;
        const rad=angleDeg*D2R;
        // Arm direction: angle measured from pointing straight down
        const endX=ax+Math.sin(rad)*C.armLen;
        const endY=ay-Math.cos(rad)*C.armLen;
        const midX=ax+Math.sin(rad)*C.armLen*0.5;
        const midY=ay-Math.cos(rad)*C.armLen*0.5;

        // Upper arm
        ctx.beginPath();
        ctx.moveTo(ax-side*C.armW*0.7,ay-2);
        ctx.quadraticCurveTo(midX-side*C.armW*0.5,midY,midX,midY);
        ctx.quadraticCurveTo(midX+side*C.armW*0.5,midY,ax+side*C.armW*0.7,ay-2);
        ctx.closePath();
        ctx.fillStyle=skin;ctx.fill();
        ctx.strokeStyle=darken(skin,0.2);ctx.lineWidth=1.2;ctx.stroke();

        // Forearm
        ctx.beginPath();
        ctx.moveTo(midX-C.armW*0.5,midY);
        ctx.lineTo(midX+C.armW*0.5,midY);
        ctx.lineTo(endX+C.armW*0.4,endY);
        ctx.lineTo(endX-C.armW*0.4,endY);
        ctx.closePath();
        ctx.fillStyle=skin;ctx.fill();
        ctx.strokeStyle=darken(skin,0.2);ctx.lineWidth=1.2;ctx.stroke();

        // Mitten hand — rounded blob, no individual fingers
        ctx.beginPath();
        ctx.ellipse(endX,endY,C.armW*1.1,C.armW*0.9,rad,0,Math.PI*2);
        ctx.fillStyle=skin;ctx.fill();
        ctx.strokeStyle=darken(skin,0.25);ctx.lineWidth=1.5;ctx.stroke();
        // Thumb nub
        ctx.beginPath();
        ctx.ellipse(endX+Math.cos(rad)*C.armW*0.8,endY-Math.sin(rad)*C.armW*0.8,
            C.armW*0.45,C.armW*0.35,rad+0.5,0,Math.PI*2);
        ctx.fillStyle=skin;ctx.fill();
        ctx.strokeStyle=darken(skin,0.2);ctx.lineWidth=1;ctx.stroke();

        // Shirt sleeve overlay (upper third)
        ctx.beginPath();
        ctx.moveTo(ax-side*C.armW*0.7,ay-2);
        ctx.quadraticCurveTo(midX*0.4+ax*0.6-side*C.armW*0.4,midY*0.4+ay*0.6,midX*0.4+ax*0.6,midY*0.4+ay*0.6);
        ctx.quadraticCurveTo(midX*0.4+ax*0.6+side*C.armW*0.4,midY*0.4+ay*0.6,ax+side*C.armW*0.7,ay-2);
        ctx.closePath();
        ctx.fillStyle=lighten(shirtC,0.05);ctx.fill();
        ctx.strokeStyle=darken(shirtC,0.25);ctx.lineWidth=1.2;ctx.stroke();
    };
    drawChibiArm(1, pose.rArm);
    drawChibiArm(-1, pose.lArm);

    // ── Head ───────────────────────────────────────────────────────────────
    const headCY=by-C.headR+C.neckH;  // head center Y (sits on body top)

    ctx.save();
    ctx.translate(0, headCY);
    ctx.rotate(headTilt*D2R);

    // Head shape — slightly oval, soft chin
    ctx.beginPath();
    // Top arc
    ctx.arc(0,0,C.headR, Math.PI, 0, false);
    // Soft pointed chin
    ctx.bezierCurveTo(C.headR, C.headRY*0.6, C.headR*0.4, C.headRY+C.chinDrop, 0, C.headRY+C.chinDrop);
    ctx.bezierCurveTo(-C.headR*0.4, C.headRY+C.chinDrop, -C.headR, C.headRY*0.6, -C.headR, 0);
    ctx.closePath();

    // Head gradient — lighter top, slightly warmer bottom
    const hg=ctx.createRadialGradient(-C.headR*0.25,-C.headR*0.3,0,0,0,C.headR*1.1);
    hg.addColorStop(0,lighten(skin,0.22));
    hg.addColorStop(0.7,skin);
    hg.addColorStop(1,darken(skin,0.1));
    ctx.fillStyle=hg;ctx.fill();
    ctx.strokeStyle=darken(skin,0.3);ctx.lineWidth=2;ctx.stroke();

    // ── Hair ──────────────────────────────────────────────────────────────
    // Hair cap — covers top half of head + bangs
    ctx.fillStyle=hairC;
    // Main hair cap
    ctx.beginPath();
    ctx.arc(0,-C.headR*0.1,C.headR+3,Math.PI*1.05,Math.PI*-0.05,false);
    ctx.lineTo(C.headR*0.85,C.headR*0.1);
    ctx.arc(0,0,C.headR, 0.05*Math.PI, Math.PI*1.05, true);
    ctx.closePath();
    ctx.fill();ctx.strokeStyle=darken(hairC,0.25);ctx.lineWidth=1.5;ctx.stroke();

    // Bangs — 3 front hair tufts
    const bangColor=lighten(hairC,0.08);
    ctx.fillStyle=bangColor;
    [[-C.headR*0.48,-C.headR*0.55],[-C.headR*0.12,-C.headR*0.72],[C.headR*0.28,-C.headR*0.6]].forEach(([bx,by2],i)=>{
        ctx.beginPath();
        ctx.ellipse(bx,by2,C.headR*0.22,C.headR*0.3,i*0.3-0.2,0,Math.PI*2);
        ctx.fill();
        ctx.strokeStyle=darken(hairC,0.2);ctx.lineWidth=1;ctx.stroke();
    });

    // Side hair strands
    ctx.beginPath();
    ctx.moveTo(-C.headR*0.9,C.headR*0.05);
    ctx.bezierCurveTo(-C.headR*1.0,C.headR*0.4,-C.headR*0.95,C.headR*0.7,-C.headR*0.8,C.headR*0.9);
    ctx.lineWidth=C.headR*0.22;ctx.strokeStyle=hairC;ctx.lineCap='round';ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(C.headR*0.9,C.headR*0.05);
    ctx.bezierCurveTo(C.headR*1.0,C.headR*0.4,C.headR*0.95,C.headR*0.7,C.headR*0.8,C.headR*0.9);
    ctx.lineWidth=C.headR*0.22;ctx.strokeStyle=hairC;ctx.lineCap='round';ctx.stroke();

    // ── Ears ──────────────────────────────────────────────────────────────
    ctx.beginPath();ctx.ellipse(-C.headR+2,C.headR*0.12,C.headR*0.18,C.headR*0.14,0,0,Math.PI*2);
    ctx.fillStyle=skin;ctx.fill();ctx.strokeStyle=darken(skin,0.25);ctx.lineWidth=1.5;ctx.stroke();
    ctx.beginPath();ctx.ellipse(C.headR-2,C.headR*0.12,C.headR*0.18,C.headR*0.14,0,0,Math.PI*2);
    ctx.fill();ctx.stroke();

    // ── Face ──────────────────────────────────────────────────────────────
    drawChibiFace(ctx, C, expr, t, lipAmp, skin, outfit);

    ctx.restore(); // head
    ctx.restore(); // torso tilt

    ctx.restore(); // character

    // ── Bubble (screen space) ──────────────────────────────────────────────
    const totalH=(C.headR*2+C.bodyH+C.legLen)*scale;
    if(effBubble){
        const bAnchorX=hipDrawX+(C.headR*scale*facing*1.1);
        const bAnchorY=hipDrawY-(totalH*0.85);
        drawBubble(ctx,effBubble,bAnchorX,bAnchorY,t);
    }

    // ── Name label ─────────────────────────────────────────────────────────
    if(cfg.name){
        ctx.save();
        ctx.font=`bold ${Math.round(20*scale)}px Arial,sans-serif`;
        ctx.textAlign='center';ctx.textBaseline='bottom';
        ctx.fillStyle=cfg.nameColor||'#ffffff';
        ctx.shadowBlur=6;ctx.shadowColor='rgba(0,0,0,0.7)';
        ctx.fillText(cfg.name, hipDrawX, hipDrawY-(totalH+10)*scale);
        ctx.restore();
    }
}

// ── Chibi face ─────────────────────────────────────────────────────────────
function drawChibiFace(ctx, C, expr, t, lipAmp, skin, outfit) {
    const eyeX=C.headR*C.eyeOffX, eyeY=C.headR*C.eyeOffY;

    // ── Cheek blush (always visible, anime staple) ─────────────────────────
    const blushColor=outfit?.blush||'rgba(255,140,160,0.35)';
    ctx.fillStyle=blushColor;
    ctx.beginPath();ctx.ellipse(-C.headR*C.blushOffX,C.headR*C.blushOffY,C.blushR*1.4,C.blushR*0.7,0,0,Math.PI*2);ctx.fill();
    ctx.beginPath();ctx.ellipse( C.headR*C.blushOffX,C.headR*C.blushOffY,C.blushR*1.4,C.blushR*0.7,0,0,Math.PI*2);ctx.fill();

    // ── Eyebrows ───────────────────────────────────────────────────────────
    const browY=eyeY-C.eyeRY-C.browH*3;
    ctx.strokeStyle=outfit?.browColor||darken(outfit?.hair||'#1a1a1a',0.1);
    ctx.lineWidth=C.browH;ctx.lineCap='round';

    if(expr.eyes==='angry'){
        // Angry angled brows
        ctx.beginPath();ctx.moveTo(-eyeX-C.eyeRX,-browY-6);ctx.lineTo(-eyeX+C.eyeRX*0.6,browY+4);ctx.stroke();
        ctx.beginPath();ctx.moveTo( eyeX+C.eyeRX, -browY-6);ctx.lineTo( eyeX-C.eyeRX*0.6,browY+4);ctx.stroke();
    } else if(expr.eyes==='sad'||expr.mouth==='frown'){
        // Sad raised inner brows
        ctx.beginPath();ctx.moveTo(-eyeX-C.eyeRX,browY);ctx.quadraticCurveTo(-eyeX,browY-8,-eyeX+C.eyeRX,browY+2);ctx.stroke();
        ctx.beginPath();ctx.moveTo( eyeX-C.eyeRX,browY+2);ctx.quadraticCurveTo( eyeX,browY-8, eyeX+C.eyeRX,browY);ctx.stroke();
    } else {
        // Normal gentle arch
        ctx.beginPath();ctx.moveTo(-eyeX-C.eyeRX,browY);ctx.quadraticCurveTo(-eyeX,browY-6,-eyeX+C.eyeRX,browY);ctx.stroke();
        ctx.beginPath();ctx.moveTo( eyeX-C.eyeRX,browY);ctx.quadraticCurveTo( eyeX,browY-6, eyeX+C.eyeRX,browY);ctx.stroke();
    }

    // ── Eyes ───────────────────────────────────────────────────────────────
    const drawChibiEye=(px,py,flip)=>{
        if(expr.eyes==='squint'){
            // Happy squint — just a curved line
            ctx.strokeStyle='#1a1a1a';ctx.lineWidth=3;
            ctx.beginPath();ctx.arc(px,py+C.eyeRY*0.3,C.eyeRX,Math.PI,Math.PI*2);ctx.stroke();
            return;
        }
        if(expr.eyes==='wink'&&flip>0){
            ctx.strokeStyle='#1a1a1a';ctx.lineWidth=3;
            ctx.beginPath();ctx.moveTo(px-C.eyeRX,py);ctx.quadraticCurveTo(px,py+C.eyeRY*0.5,px+C.eyeRX,py);ctx.stroke();
            return;
        }

        // White of eye
        ctx.beginPath();ctx.ellipse(px,py,C.eyeRX*1.05,C.eyeRY*1.05,0,0,Math.PI*2);
        ctx.fillStyle='#ffffff';ctx.fill();
        ctx.strokeStyle='#222';ctx.lineWidth=1.8;ctx.stroke();

        if(expr.eyes==='heart'){
            ctx.fillStyle='#e63';ctx.save();ctx.translate(px,py);ctx.scale(0.55,0.55);
            ctx.beginPath();ctx.moveTo(0,-4);ctx.bezierCurveTo(-14,-20,-28,2,-14,16);ctx.bezierCurveTo(0,28,14,16,14,16);ctx.bezierCurveTo(28,2,14,-20,0,-4);
            ctx.fill();ctx.restore();return;
        }
        if(expr.eyes==='star'){
            ctx.fillStyle='#FFD700';ctx.save();ctx.translate(px,py);
            ctx.beginPath();
            for(let i=0;i<10;i++){const r=i%2===0?C.eyeRY*0.85:C.eyeRY*0.4,a=i/10*Math.PI*2-Math.PI/2;i===0?ctx.moveTo(Math.cos(a)*r,Math.sin(a)*r):ctx.lineTo(Math.cos(a)*r,Math.sin(a)*r);}
            ctx.closePath();ctx.fill();ctx.restore();return;
        }

        // Iris — large anime gradient
        const ig=ctx.createRadialGradient(px-C.pupilR*0.3,py-C.pupilR*0.4,0,px,py,C.eyeRY*0.9);
        const eyeColor=outfit?.eyeColor||'#4a90e2';
        ig.addColorStop(0,lighten(eyeColor,0.35));
        ig.addColorStop(0.45,eyeColor);
        ig.addColorStop(1,darken(eyeColor,0.4));
        ctx.beginPath();ctx.ellipse(px,py,C.eyeRX*0.82,C.eyeRY*0.88,0,0,Math.PI*2);
        ctx.fillStyle=ig;ctx.fill();

        // Pupil
        ctx.beginPath();ctx.ellipse(px+1,py+2,C.pupilR*0.65,C.pupilR,0,0,Math.PI*2);
        ctx.fillStyle='#0d0d1a';ctx.fill();

        // Anime shine — two highlights
        ctx.fillStyle='rgba(255,255,255,0.9)';
        ctx.beginPath();ctx.ellipse(px-C.eyeRX*0.28,py-C.eyeRY*0.35,C.eyeRX*0.26,C.eyeRY*0.24,0,0,Math.PI*2);ctx.fill();
        ctx.fillStyle='rgba(255,255,255,0.55)';
        ctx.beginPath();ctx.ellipse(px+C.eyeRX*0.22,py+C.eyeRY*0.22,C.eyeRX*0.14,C.eyeRY*0.13,0,0,Math.PI*2);ctx.fill();

        if(expr.eyes==='wide'){
            // Wide eyes — extra outer ring
            ctx.strokeStyle=darken(eyeColor,0.5);ctx.lineWidth=1.5;
            ctx.beginPath();ctx.ellipse(px,py,C.eyeRX*1.0,C.eyeRY*1.0,0,0,Math.PI*2);ctx.stroke();
        }

        // Lower lash line
        ctx.strokeStyle='#222';ctx.lineWidth=2;
        ctx.beginPath();ctx.moveTo(px-C.eyeRX,py+C.eyeRY*0.6);ctx.lineTo(px+C.eyeRX,py+C.eyeRY*0.6);ctx.stroke();
    };
    drawChibiEye(-eyeX,eyeY,-1);
    drawChibiEye( eyeX,eyeY, 1);

    // Half-lid for sad/sleepy
    if(expr.eyes==='half'){
        ctx.fillStyle=darken(skin,0.05);
        ctx.beginPath();ctx.ellipse(-eyeX,eyeY-C.eyeRY*0.5,C.eyeRX*1.1,C.eyeRY*0.65,0,Math.PI,Math.PI*2);ctx.fill();
        ctx.beginPath();ctx.ellipse( eyeX,eyeY-C.eyeRY*0.5,C.eyeRX*1.1,C.eyeRY*0.65,0,Math.PI,Math.PI*2);ctx.fill();
    }

    // ── Nose — tiny dot, barely there ─────────────────────────────────────
    ctx.fillStyle=darken(skin,0.14);
    ctx.beginPath();ctx.ellipse(0,C.headR*0.28,3.5,2.5,0,0,Math.PI*2);ctx.fill();

    // ── Mouth ─────────────────────────────────────────────────────────────
    const my=C.headR*C.mouthOffY;
    const mw=C.headR*0.28;
    const openH=lipAmp?lipAmp*C.headR*0.22+2:0;

    ctx.strokeStyle='#333';ctx.lineWidth=2;ctx.lineCap='round';

    if(expr.mouth==='talk'||openH>2){
        ctx.beginPath();ctx.ellipse(0,my,mw*0.7,Math.max(openH,3),0,0,Math.PI*2);
        ctx.fillStyle='#a0182a';ctx.fill();
        // Teeth
        ctx.fillStyle='#fff';ctx.fillRect(-mw*0.55,my-1,mw*1.1,Math.max(openH*0.5,2));
        ctx.strokeStyle='#333';ctx.lineWidth=1.5;
        ctx.beginPath();ctx.ellipse(0,my,mw*0.7,Math.max(openH,3),0,0,Math.PI*2);ctx.stroke();
    } else if(expr.mouth==='smile'||expr.mouth==='laugh'){
        ctx.beginPath();ctx.arc(0,my-mw*0.3,mw*0.85,0.1*Math.PI,0.9*Math.PI);ctx.stroke();
        if(expr.mouth==='laugh'){
            ctx.fillStyle='#a0182a';ctx.beginPath();ctx.arc(0,my-mw*0.3,mw*0.85,0.1*Math.PI,0.9*Math.PI);ctx.fill();
        }
    } else if(expr.mouth==='frown'){
        ctx.beginPath();ctx.arc(0,my+mw*0.5,mw*0.85,1.1*Math.PI,1.9*Math.PI);ctx.stroke();
    } else if(expr.mouth==='o'){
        ctx.beginPath();ctx.ellipse(0,my,mw*0.5,mw*0.6,0,0,Math.PI*2);ctx.stroke();
    } else if(expr.mouth==='shout'){
        ctx.beginPath();ctx.ellipse(0,my,mw*0.65,mw*0.75,0,0,Math.PI*2);
        ctx.fillStyle='#a0182a';ctx.fill();ctx.strokeStyle='#333';ctx.stroke();
    } else if(expr.mouth==='nervous'){
        ctx.beginPath();ctx.moveTo(-mw,my);
        for(let i=0;i<=4;i++) ctx.lineTo(-mw+i*mw*0.5,my+(i%2===0?-3:3));ctx.stroke();
    } else {
        // Neutral — small flat line
        ctx.beginPath();ctx.moveTo(-mw*0.6,my);ctx.lineTo(mw*0.6,my);ctx.stroke();
    }

    // Sweat drop
    if(expr.sweat){
        const bob=Math.sin(t*3)*2;
        ctx.fillStyle='#66aaff';
        ctx.beginPath();ctx.arc(C.headR*0.7,-C.headR*0.1+bob,C.headR*0.09,0,Math.PI*2);ctx.fill();
        ctx.beginPath();ctx.moveTo(C.headR*0.7,-C.headR*0.2+bob);ctx.lineTo(C.headR*0.62,-C.headR*0.05+bob);ctx.lineTo(C.headR*0.78,-C.headR*0.05+bob);ctx.closePath();ctx.fill();
    }
}

// ══════════════════════════════════════════════════════════════════════════
// SCENE PROPS
// ══════════════════════════════════════════════════════════════════════════
function drawSceneProp(ctx, layer, W, H, t) {
    const x=layer.x??W/2,y=layer.y??H/2,scale=layer.scale??1;
    ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);
    switch(layer.propType){
        case 'house':    drawHouse(ctx,layer);break;
        case 'tree':     drawTree(ctx,layer);break;
        case 'road':     drawRoad(ctx,layer,t);break;
        case 'bench':    drawBench(ctx,layer);break;
        case 'lamp':     drawLamp(ctx,layer,t);break;
        case 'sign':     drawSign(ctx,layer);break;
        case 'building': drawBuilding(ctx,layer);break;
        case 'fence':    drawFence(ctx,layer);break;
    }
    ctx.restore();
}

function drawHouse(ctx,l){
    const w=l.width??200,h=l.height??140;
    const wC=l.color||'#e8d8b8',rC=l.roofColor||'#b33b3b',dC=l.doorColor||'#5b3a22';
    ctx.fillStyle='rgba(0,0,0,0.12)';ctx.beginPath();ctx.ellipse(0,8,w*0.55,12,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle=wC;ctx.fillRect(-w/2,-h,w,h);ctx.strokeStyle=darken(wC,0.25);ctx.lineWidth=2;ctx.strokeRect(-w/2,-h,w,h);
    ctx.fillStyle=rC;ctx.beginPath();ctx.moveTo(-w/2-16,-h);ctx.lineTo(0,-h-80);ctx.lineTo(w/2+16,-h);ctx.closePath();ctx.fill();
    ctx.strokeStyle=darken(rC,0.3);ctx.lineWidth=2;ctx.stroke();
    ctx.fillStyle='#888';ctx.fillRect(w*0.2,-h-80,18,40);
    ctx.fillStyle=dC;ctx.fillRect(-w*0.11,-h*0.48,w*0.22,h*0.48);
    ctx.strokeStyle=darken(dC,0.3);ctx.lineWidth=1.5;ctx.strokeRect(-w*0.11,-h*0.48,w*0.22,h*0.48);
    ctx.fillStyle='#c8a84b';ctx.beginPath();ctx.arc(w*0.05,-h*0.24,4,0,Math.PI*2);ctx.fill();
    [[w*0.22,-h*0.82],[-w*0.22,-h*0.82]].forEach(([wx,wy])=>{
        ctx.fillStyle='#cfeeff';ctx.fillRect(wx-w*0.11,wy,w*0.22,h*0.22);
        ctx.strokeStyle='#5b3a22';ctx.lineWidth=2;ctx.strokeRect(wx-w*0.11,wy,w*0.22,h*0.22);
        ctx.beginPath();ctx.moveTo(wx,wy);ctx.lineTo(wx,wy+h*0.22);ctx.moveTo(wx-w*0.11,wy+h*0.11);ctx.lineTo(wx+w*0.11,wy+h*0.11);ctx.stroke();
    });
}

function drawTree(ctx,l){
    const tH=l.trunkHeight??80,tW=l.trunkWidth??24,lR=l.leafRadius??72;
    const tC=l.trunkColor||'#6b4226',lC=l.color||'#3f8f4f';
    ctx.fillStyle='rgba(0,0,0,0.1)';ctx.beginPath();ctx.ellipse(0,6,lR*0.6,10,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle=tC;ctx.fillRect(-tW/2,-tH,tW,tH);
    [[0,-tH-lR*0.6,lR],[-lR*0.55,-tH-lR*0.3,lR*0.72],[lR*0.55,-tH-lR*0.3,lR*0.72]].forEach(([cx,cy,r])=>{
        ctx.fillStyle=lC;ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.fill();
        ctx.fillStyle=lighten(lC,0.1);ctx.beginPath();ctx.arc(cx-r*0.25,cy-r*0.25,r*0.35,0,Math.PI*2);ctx.fill();
    });
}

function drawRoad(ctx,l,t){
    const len=l.length??1200,thick=l.thickness??90;
    const rC=l.color||'#3a3a3a',lC=l.lineColor||'#e8d84a';
    const scroll=l.scroll?(t*(l.scrollSpeed??200))%80:0;
    ctx.fillStyle=rC;ctx.fillRect(-len/2,-thick/2,len,thick);
    ctx.strokeStyle='#555';ctx.lineWidth=4;
    ctx.beginPath();ctx.moveTo(-len/2,-thick/2);ctx.lineTo(len/2,-thick/2);ctx.stroke();
    ctx.beginPath();ctx.moveTo(-len/2,thick/2);ctx.lineTo(len/2,thick/2);ctx.stroke();
    ctx.strokeStyle=lC;ctx.lineWidth=5;ctx.setLineDash([44,32]);ctx.lineDashOffset=-scroll;
    ctx.beginPath();ctx.moveTo(-len/2,0);ctx.lineTo(len/2,0);ctx.stroke();ctx.setLineDash([]);
}

function drawBench(ctx,l){
    const w=l.width??130,h=l.height??60,c=l.color||'#8b6914';
    ctx.fillStyle=c;
    ctx.fillRect(-w/2,-h*0.4,w,h*0.15);ctx.fillRect(-w/2,-h*0.85,w,h*0.12);
    ctx.fillRect(-w*0.45,-h,w*0.08,h);ctx.fillRect(w*0.37,-h,w*0.08,h);
}

function drawLamp(ctx,l,t){
    const h=l.height??200,c=l.color||'#888888';
    ctx.fillStyle=c;ctx.fillRect(-6,-h,12,h);
    ctx.beginPath();ctx.moveTo(0,-h);ctx.lineTo(40,-h);ctx.lineTo(40,-h+20);
    ctx.strokeStyle=c;ctx.lineWidth=8;ctx.stroke();
    ctx.fillStyle='#333';ctx.beginPath();ctx.ellipse(40,-h+14,20,10,0,0,Math.PI*2);ctx.fill();
    const glow=ctx.createRadialGradient(40,-h+20,0,40,-h+20,80);
    const flicker=0.85+Math.sin(t*31)*0.08;
    glow.addColorStop(0,`rgba(255,240,180,${0.35*flicker})`);glow.addColorStop(1,'rgba(255,240,180,0)');
    ctx.fillStyle=glow;ctx.beginPath();ctx.arc(40,-h+20,80,0,Math.PI*2);ctx.fill();
}

function drawSign(ctx,l){
    const w=l.width??160,h=l.height??80,c=l.color||'#ffffff',bc=l.borderColor||'#cc2200';
    ctx.fillStyle='#888';ctx.fillRect(-5,0,10,80);
    ctx.fillStyle=c;roundRect(ctx,-w/2,-h-80,w,h,10);ctx.fill();
    ctx.strokeStyle=bc;ctx.lineWidth=5;ctx.stroke();
    if(l.text){ctx.fillStyle=l.textColor||'#cc2200';ctx.font=`bold ${l.fontSize||22}px Arial,sans-serif`;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(l.text,0,-h/2-80);}
}

function drawBuilding(ctx,l){
    const w=l.width??120,h=l.height??280,c=l.color||'#778899';
    ctx.fillStyle=c;ctx.fillRect(-w/2,-h,w,h);ctx.strokeStyle=darken(c,0.3);ctx.lineWidth=2;ctx.strokeRect(-w/2,-h,w,h);
    const cols=3,rows=6,ww=w*0.18,wh=h*0.08;
    for(let r=0;r<rows;r++)for(let cl=0;cl<cols;cl++){
        ctx.fillStyle=(r+cl)%2===0?'#cfeeff':'#8ab';
        ctx.fillRect(-w*0.28+cl*(w*0.28),-h*0.9+r*(h*0.14),ww,wh);
    }
}

function drawFence(ctx,l){
    const len=l.length??400,h=l.height??70,c=l.color||'#c8a860';
    ctx.strokeStyle=c;ctx.lineWidth=6;
    ctx.beginPath();ctx.moveTo(-len/2,-h*0.6);ctx.lineTo(len/2,-h*0.6);ctx.stroke();
    ctx.beginPath();ctx.moveTo(-len/2,-h*0.3);ctx.lineTo(len/2,-h*0.3);ctx.stroke();
    const posts=Math.round(len/60);
    for(let i=0;i<=posts;i++){
        const px=-len/2+i*(len/posts);
        ctx.fillStyle=c;ctx.beginPath();
        ctx.moveTo(px-6,-h-6);ctx.lineTo(px+6,-h-6);ctx.lineTo(px+6,0);ctx.lineTo(px-6,0);ctx.closePath();ctx.fill();
        ctx.beginPath();ctx.moveTo(px-6,-h-6);ctx.lineTo(px,-h-18);ctx.lineTo(px+6,-h-6);ctx.closePath();ctx.fill();
    }
}

// ══════════════════════════════════════════════════════════════════════════
// WEATHER SYSTEM
// ══════════════════════════════════════════════════════════════════════════
const _weatherPools=new WeakMap();
function getPool(layer,count,factory){
    if(!_weatherPools.has(layer)) _weatherPools.set(layer,Array.from({length:count},factory));
    return _weatherPools.get(layer);
}

function drawWeather(ctx, layer, W, H, t) {
    const effect=layer.effect||'rain', intensity=layer.intensity??0.6, wind=layer.wind??0;
    switch(effect){
        case 'rain':      drawRain(ctx,layer,W,H,t,intensity,wind);break;
        case 'snow':      drawSnow(ctx,layer,W,H,t,intensity,wind);break;
        case 'clouds':    drawClouds(ctx,layer,W,H,t,intensity);break;
        case 'lightning': drawLightning(ctx,layer,W,H,t,intensity);break;
        case 'fog':       drawFog(ctx,layer,W,H,t,intensity);break;
        case 'sunny':     drawSunny(ctx,layer,W,H,t,intensity);break;
        case 'storm':
            drawClouds(ctx,{...layer,cloudColor:'rgba(80,80,100,0.9)'},W,H,t,0.95);
            drawRain(ctx,{...layer,intensity:0.9,wind:0.4},W,H,t,0.9,0.4);
            drawLightning(ctx,layer,W,H,t,0.25);break;
    }
}

function drawRain(ctx,layer,W,H,t,intensity,wind){
    const count=Math.round(120*intensity),color=layer.color||'#88aaff';
    const pool=getPool(layer,count,()=>({x:Math.random()*W,y:Math.random()*H,speed:12+Math.random()*14,len:12+Math.random()*20,alpha:0.3+Math.random()*0.5}));
    ctx.save();ctx.strokeStyle=color;ctx.lineWidth=1.5;
    pool.forEach(p=>{
        p.y+=p.speed;p.x+=wind*p.speed*0.4;
        if(p.y>H+40){p.y=-10;p.x=Math.random()*W;}
        if(p.x>W+20) p.x=-10;
        ctx.globalAlpha=p.alpha*0.85;
        ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(p.x+wind*p.len*0.3,p.y+p.len);ctx.stroke();
    });
    ctx.restore();
}

function drawSnow(ctx,layer,W,H,t,intensity,wind){
    const count=Math.round(90*intensity),color=layer.color||'#ddeeff';
    const pool=getPool(layer,count,()=>({x:Math.random()*W,y:Math.random()*H,r:2+Math.random()*5,speed:1.2+Math.random()*2,drift:(Math.random()-0.5)*0.8,phase:Math.random()*Math.PI*2,alpha:0.6+Math.random()*0.4}));
    ctx.save();
    pool.forEach(p=>{
        p.y+=p.speed;p.x+=p.drift+wind*p.speed*0.5+Math.sin(t*1.2+p.phase)*0.6;
        if(p.y>H+10){p.y=-10;p.x=Math.random()*W;}
        ctx.globalAlpha=p.alpha;ctx.fillStyle=color;
        ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);ctx.fill();
        ctx.fillStyle='rgba(255,255,255,0.5)';ctx.beginPath();ctx.arc(p.x-p.r*0.3,p.y-p.r*0.3,p.r*0.28,0,Math.PI*2);ctx.fill();
    });
    ctx.restore();
}

function drawClouds(ctx,layer,W,H,t,density){
    const count=Math.max(2,Math.round(6*density)),speed=layer.speed??0.3;
    const color=layer.cloudColor||'rgba(220,230,255,0.88)';
    const pool=getPool(layer,count,(_,i)=>({x:Math.random()*W*1.5,y:H*(0.02+Math.random()*0.28),w:160+Math.random()*220,h:60+Math.random()*60,speed:(0.18+Math.random()*0.35)*speed}));
    pool.forEach(p=>{
        p.x-=p.speed;if(p.x<-p.w)p.x=W+p.w+Math.random()*200;
        ctx.save();ctx.translate(p.x,p.y);ctx.fillStyle=color;
        const cw=p.w,ch=p.h;
        ctx.beginPath();
        ctx.arc(0,0,ch*0.6,Math.PI,0,false);
        ctx.arc(cw*0.25,-ch*0.18,ch*0.45,Math.PI,0,false);
        ctx.arc(cw*0.55,-ch*0.08,ch*0.38,Math.PI,0,false);
        ctx.arc(cw*0.78,0,ch*0.32,Math.PI,0,false);
        ctx.lineTo(cw*0.85,ch*0.35);ctx.lineTo(-ch*0.6,ch*0.35);ctx.closePath();ctx.fill();
        const sg=ctx.createLinearGradient(0,-ch*0.3,0,ch*0.35);
        sg.addColorStop(0,'rgba(255,255,255,0)');sg.addColorStop(1,'rgba(180,190,210,0.25)');
        ctx.fillStyle=sg;ctx.fill();ctx.restore();
    });
}

function seededRand(seed){let s=seed*9301+49297;return()=>{s=(s*9301+49297)%233280;return s/233280;};}

function drawLightning(ctx,layer,W,H,t,frequency){
    const flashSeed=Math.floor(t*frequency*8);
    const rng=seededRand(flashSeed+(layer._seed||42));
    if(rng()>0.18)return;
    const x=W*(0.2+rng()*0.6),y0=H*0.05,y1=H*(0.4+rng()*0.35);
    ctx.save();
    ctx.fillStyle=`rgba(200,220,255,${0.12+rng()*0.1})`;ctx.fillRect(0,0,W,H);
    ctx.strokeStyle=`rgba(255,255,200,${0.85+rng()*0.15})`;ctx.lineWidth=3+rng()*4;
    ctx.shadowBlur=24;ctx.shadowColor='#ffffaa';
    ctx.beginPath();let cx=x,cy=y0;ctx.moveTo(cx,cy);
    while(cy<y1){cx+=(rng()-0.5)*80;cy+=30+rng()*40;ctx.lineTo(cx,cy);}
    ctx.stroke();ctx.strokeStyle='#ffffff';ctx.lineWidth=1.5;ctx.stroke();
    ctx.restore();
}

function drawFog(ctx,layer,W,H,t,density){
    for(let i=0;i<5;i++){
        const alpha=(density*0.15)*(1-i*0.15);
        const g=ctx.createLinearGradient(0,H*0.4,0,H);
        g.addColorStop(0,'rgba(200,210,225,0)');g.addColorStop(1,`rgba(200,210,225,${alpha})`);
        ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
    }
}

function drawSunny(ctx,layer,W,H,t,intensity){
    const sx=layer.sunX??W*0.82,sy=layer.sunY??H*0.1,r=layer.sunRadius??70;
    const glow=ctx.createRadialGradient(sx,sy,0,sx,sy,r*3.5);
    glow.addColorStop(0,`rgba(255,240,100,${0.35*intensity})`);glow.addColorStop(1,'rgba(255,240,100,0)');
    ctx.fillStyle=glow;ctx.fillRect(0,0,W,H);
    ctx.fillStyle='#FFE14D';ctx.beginPath();ctx.arc(sx,sy,r,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#FFF176';ctx.beginPath();ctx.arc(sx-r*0.25,sy-r*0.25,r*0.45,0,Math.PI*2);ctx.fill();
    if(layer.rays!==false){
        ctx.save();ctx.translate(sx,sy);ctx.rotate(t*0.25);
        ctx.strokeStyle=`rgba(255,230,80,${0.5*intensity})`;ctx.lineWidth=4;
        for(let i=0;i<12;i++){
            const a=(i/12)*Math.PI*2,r1=r*1.3,r2=r*2.0+Math.sin(t*2+i)*12;
            ctx.beginPath();ctx.moveTo(Math.cos(a)*r1,Math.sin(a)*r1);ctx.lineTo(Math.cos(a)*r2,Math.sin(a)*r2);ctx.stroke();
        }
        ctx.restore();
    }
}

// ══════════════════════════════════════════════════════════════════════════
// ASSET-3D — image sprite with perspective depth illusion
// ══════════════════════════════════════════════════════════════════════════
async function drawAsset3D(ctx, layer, W, H, t, loadImage) {
    const src=layer.src;if(!src)return;
    let img;
    try {
        const fullPath=path.isAbsolute(src)?src:path.join(process.cwd(),src);
        img=await loadImage(fullPath);
    } catch(e) {
        ctx.save();ctx.strokeStyle='#ff6600';ctx.lineWidth=3;
        ctx.strokeRect((layer.x??W/2)-50,(layer.y??H/2)-60,100,80);
        ctx.fillStyle='#ff6600';ctx.font='16px Arial';ctx.textAlign='center';
        ctx.fillText('Missing: '+src,(layer.x??W/2),(layer.y??H/2)-10);
        ctx.restore();return;
    }
    const x=layer.x??W/2,y=layer.y??H/2;
    const w=layer.width??img.width??300,h=layer.height??img.height??300;
    const persp=layer.perspective??0;
    const spinAngle=layer.spin?(t*(layer.spinSpeed??0.5))*D2R*30:0;

    ctx.save();ctx.translate(x,y);
    if(spinAngle)ctx.rotate(spinAngle);
    if(layer.shadow!==false){
        ctx.shadowBlur=layer.shadowBlur??28;ctx.shadowColor=layer.shadowColor??'rgba(0,0,0,0.35)';
        ctx.shadowOffsetX=6+persp*40;ctx.shadowOffsetY=10+persp*20;
    }
    if(persp>0){ctx.transform(1,0,persp*0.25,1,0,0);}
    ctx.drawImage(img,-w/2,-h,w,h);
    ctx.restore();

    // Ground shadow ellipse
    ctx.save();
    const sg=ctx.createRadialGradient(x+persp*30,y+6,0,x+persp*30,y+6,w*0.5);
    sg.addColorStop(0,'rgba(0,0,0,0.3)');sg.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=sg;ctx.beginPath();ctx.ellipse(x+persp*30,y+12,w*0.5,h*0.08,0,0,Math.PI*2);ctx.fill();
    ctx.restore();
}

module.exports = {
    drawStickman, drawSceneProp, drawWeather, drawAsset3D,
    walkPose, dancePose, namedDancePose,
    EXPRESSIONS, GESTURES, SKIN_TONES,
    getResolvedSequence, findActiveSegment,
};
