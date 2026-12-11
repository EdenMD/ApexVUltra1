# Brain Clash Ad: Animation Speed Fix

How the `config_brain-clash-ad.js` animations were brought back to their designed speed, why it works, and how to repeat it on any other config.

---

## 1. Summary

| | |
|---|---|
| **Symptom** | Animations in the Brain Clash ad played too fast, by an amount that changed from run to run |
| **Root cause** | All 6 scenes ran on the browser's real clock, not on video time |
| **Fix** | Every animation is now seeked to the video time `t` the engine sends each frame |
| **Result** | Speed no longer depends on how fast the CI machine renders. Same frames in gives the same pictures out |
| **Files changed** | The HTML inside the 6 `html-record` layers. Nothing else in the config |

There is no speed factor to apply. The fix removes the clock from the equation, so there is nothing to slow down by a constant.

---

## 2. What was wrong

Every scene in the config is an `html-record` layer with:

```js
{ type: 'html-record', audioSync: true, fps: 30, ... }   // no frameAccurate
```

The recorder normally pauses the page clock (CDP virtual time) and advances it by exactly one frame per screenshot, which gives exact speed. It skips virtual time when a layer has `audioSync: true` and no `frameAccurate: true`:

```
Audio-synced layer — skipping virtual time by default
```

With virtual time off, the page runs on the real clock. Each captured frame costs real time (screenshot plus evaluate) on top of the frame wait, but the video only advances one frame (33.3 ms at 30 fps). The page therefore animates for longer than the video shows:

```
speed = (frameMs + overheadMs) / frameMs
```

The Brain Clash pages are heavy (350 to 725 KB each, with embedded base64 screenshots), so `overheadMs` was large:

| Overhead per frame | Speed-up at 30 fps |
|---|---|
| 50 ms | 2.5x |
| 100 ms | 4.0x |
| 150 ms | 5.5x |
| 300 ms | 10.0x |

Two things were affected:

1. **Infinite CSS keyframe animations** (spin, drift, bob, pulse, ring, fall, shine) ran several times too fast.
2. **The `.rv` reveals.** They used a CSS transition (opacity .4s, transform .65s with an overshoot curve). On the real clock, a 650 ms pop finished within a frame or two, so it looked instant instead of bouncy.

Because overhead depends on the machine and its load, the speed-up was never constant. A fixed compensation factor would have been wrong on the next run.

---

## 3. The fix

Principle: **make every animation a function of video time `t`.** The engine already sends `t` to the page on every frame through the `apexframe` event, and `t` is exact. Seeking to it makes the picture identical whether the frame took 10 ms or 500 ms to capture.

### 3.1 Infinite CSS animations: seek them

On every `apexframe`, pause each CSS animation and set its clock to video time:

```js
function seek(t) {
  document.getAnimations().forEach((a) => {
    if (typeof CSSAnimation !== 'undefined' && a instanceof CSSAnimation) {
      a.pause();
      a.currentTime = t * 1000;
    }
  });
}
seek(0);   // freeze at load, before the first frame arrives
```

Negative `animation-delay` values (used on the falling coins) still work, because `currentTime` is measured from the start of the delay phase.

### 3.2 Reveals: explicit, seekable animations

The CSS transition was replaced by two Web Animations created at the moment a reveal triggers, then paused and seeked like everything else:

| Property | From | To | Duration | Easing |
|---|---|---|---|---|
| `opacity` | 0 | 1 | 400 ms | `ease` |
| `transform` | `translateY(60px) scale(.82)` | `none` | 650 ms | `cubic-bezier(.2, 1.5, .4, 1)` |

These are the same timings and easing as the original CSS, so the look is unchanged. Only the clock changed. Each reveal records its start time `t0` and is positioned at `(t - t0) * 1000` ms on every frame.

Elements with an inline `transform: none` (the coin layer) skip the transform animation, as they did before.

### 3.3 CSS edits that support it

```css
.rv { transition: none !important; }            /* no real-clock transition fighting the seeked one */
.rv.gone { opacity: 0; transform: scale(.7); }  /* was !important, which would hide the seeked 'gone' animation */
```

`.rv.gone` is never triggered in this config (no `data-hw` or `data-ht` attributes), but the rule was fixed so it works if you add one later.

### 3.4 What did not change

- Reveal triggers are the same: a word match (`data-w`) or a time (`data-t`).
- All scene, voice, transition and output settings.
- Every non-HTML field in the config. This was checked by comparing the original and patched objects with the HTML removed.

---

## 4. The final script

This is the script that now sits at the bottom of each scene's HTML:

```html
<script>
(function () {
  function n(w) { return (w || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  var E = [].slice.call(document.querySelectorAll('[data-w],[data-t]'));
  var TL = [];

  function mk(e, kf, dur, ease, t) {
    var a = e.animate(kf, { duration: dur, easing: ease, fill: 'forwards' });
    a.pause(); a.currentTime = 0;
    TL.push({ a: a, t0: t });
  }

  function seek(t) {
    var all = document.getAnimations();
    for (var i = 0; i < all.length; i++) {
      var a = all[i];
      if (typeof CSSAnimation !== 'undefined' && a instanceof CSSAnimation) { a.pause(); a.currentTime = t * 1000; }
    }
    for (var j = 0; j < TL.length; j++) TL[j].a.currentTime = Math.max(0, (t - TL[j].t0) * 1000);
  }

  seek(0);

  window.addEventListener('apexframe', function (ev) {
    var d = ev.detail || {}, w = n(d.word), t = +d.t || 0;
    E.forEach(function (e) {
      var on = e.classList.contains('on'), gone = e.classList.contains('gone');
      var ew = e.getAttribute('data-w'), et = e.getAttribute('data-t');
      var hw = e.getAttribute('data-hw'), ht = e.getAttribute('data-ht');
      if (!on && !gone && ((ew && ew === w) || (et !== null && t >= parseFloat(et)))) {
        e.classList.add('on');
        mk(e, [{ opacity: 0 }, { opacity: 1 }], 400, 'ease', t);
        if (e.style.transform !== 'none')
          mk(e, [{ transform: 'translateY(60px) scale(.82)' }, { transform: 'none' }], 650, 'cubic-bezier(.2,1.5,.4,1)', t);
      }
      if (on && !gone && ((hw && hw === w) || (ht !== null && ht !== '' && t >= parseFloat(ht)))) {
        e.classList.add('gone');
        mk(e, [{ opacity: 1 }, { opacity: 0 }], 300, 'ease', t);
        mk(e, [{ transform: 'none' }, { transform: 'scale(.7)' }], 300, 'ease', t);
      }
    });
    seek(t);
  });

  document.body.setAttribute('data-ready', '1');
})();
</script>
```

(The file contains it minified on a few lines. It is the same code.)

---

## 5. How it was verified

A Chromium test fed each scene's HTML the same sequence of 90 `apexframe` events twice:

- **Fast feed:** frames dispatched back to back.
- **Slow feed:** 150 ms of real time between frames, to mimic a slow recorder.

Computed `opacity` and `transform` were captured at 9 sample frames (0, 3, 6, 12, 20, 30, 45, 60, 89) for the reveals and for the spinning rays, drifting background, coin, floating element and avatar.

| Version | Frames that differed between fast and slow feed |
|---|---|
| Original, all 6 scenes | **All 9 sampled frames, in every scene** |
| Patched, all 6 scenes | **None** |

The patched values also match video time exactly. For example, the rotating rays layer (one turn per 50 s) sits at 7.2 degrees at t = 1 s, however long the capture took. All six patched pages loaded and handled `apexframe` with no JavaScript errors.

**Not tested:** a full render through your real recorder in CI. Run one and check that spin, bob and drift look natural in real seconds, and that reveals pop over about 0.65 s.

---

## 6. Why not the other options

| Option | Why not |
|---|---|
| Multiply durations by a constant | Overhead changes per machine and per run. A constant is right once, then wrong |
| `frameAccurate: true` on the layers | Restores virtual time, but the recorder source warns that audioSync plus virtual time can hang screenshots in CI (puppeteer#12712). Worth testing, riskier than seeking |
| `realTime: true` | Same real-clock problem |
| Lighter pages (smaller images) | Reduces overhead but does not remove it. The speed-up would still exist |

Seeking is the only option where the result is correct by construction.

---

## 7. Reusing this on another config

### 7.1 Automatically

`apply-seek-patch.js` (below, also provided as a file) patches every `html-record` layer that uses the standard reveal script. It is idempotent: running it twice changes nothing the second time. It reproduced the delivered Brain Clash config byte for byte.

```bash
node apply-seek-patch.js config_brain-clash-ad.js config_brain-clash-ad.fixed.js
```

It assumes the standard reveal markup: `.rv` elements with `data-w` or `data-t`, and the same CSS rules. If another config uses different markup, copy the pattern in section 3 by hand.

### 7.2 For new HTML scenes

Follow these rules and no patch is needed:

1. Set `fps` on the layer, equal to the engine fps.
2. Never advance state with `setTimeout`, `setInterval`, `requestAnimationFrame` loops, or `Date.now()` deltas.
3. Do not use CSS `transition` for anything timed. Create a Web Animation, pause it, and seek it.
4. Start every scene with `seek(0)` and update on `apexframe`.
5. Library timelines: GSAP `tl.pause(); tl.time(t)`, Anime.js `anim.seek(t * 1000)`, Lottie `anim.goToAndStop(t * 1000, false)`.

More background and a diagnosis checklist: [html-record-timing.md](html-record-timing.md).

---

## 8. Checking any config for this problem

Quick checks in the CI log of a render:

1. A line containing `skipping virtual time` or `Virtual time unavailable` means the layer ran on the real clock.
2. A `Duration / FPS / Frames` line where FPS is not your engine fps means a recording and playback mismatch.

To measure the actual speed-up on a real-clock layer, drop this into the HTML temporarily:

```js
let last = null;
const FPS = 30;
window.addEventListener('apexframe', () => {
  const now = performance.now();
  if (last !== null) console.log('speed x', ((now - last) / (1000 / FPS)).toFixed(2));
  last = now;
});
```

A value near 1.00 means correct speed. Anything above 1 is the speed-up.

---

## Appendix: `apply-seek-patch.js`

```js
#!/usr/bin/env node
// Usage: node apply-seek-patch.js <in-config.js> <out-config.js>
// Rewrites every html-record layer whose HTML uses the standard apexframe
// reveal script so all motion is driven by video time instead of the real clock.
const fs = require('fs');
const path = require('path');
const [, , IN, OUT] = process.argv;
if (!IN || !OUT) { console.error('usage: node apply-seek-patch.js <in> <out>'); process.exit(1); }

const raw = fs.readFileSync(IN, 'utf8');
const cfg = require(path.resolve(IN));

const SEEK_SCRIPT = `<script>(function(){function n(w){return (w||'').toLowerCase().replace(/[^a-z0-9]/g,'')}
var E=[].slice.call(document.querySelectorAll('[data-w],[data-t]'));
var TL=[];
function mk(e,kf,dur,ease,t){var a=e.animate(kf,{duration:dur,easing:ease,fill:'forwards'});a.pause();a.currentTime=0;TL.push({a:a,t0:t})}
function seek(t){var all=document.getAnimations();
 for(var i=0;i<all.length;i++){var a=all[i];if(typeof CSSAnimation!=='undefined'&&a instanceof CSSAnimation){a.pause();a.currentTime=t*1000}}
 for(var j=0;j<TL.length;j++)TL[j].a.currentTime=Math.max(0,(t-TL[j].t0)*1000)}
seek(0);
window.addEventListener('apexframe',function(ev){var d=ev.detail||{},w=n(d.word),t=+d.t||0;E.forEach(function(e){var on=e.classList.contains('on'),gone=e.classList.contains('gone');
 var ew=e.getAttribute('data-w'),et=e.getAttribute('data-t'),hw=e.getAttribute('data-hw'),ht=e.getAttribute('data-ht');
 if(!on&&!gone&&((ew&&ew===w)||(et!==null&&t>=parseFloat(et)))){e.classList.add('on');
  mk(e,[{opacity:0},{opacity:1}],400,'ease',t);
  if(e.style.transform!=='none')mk(e,[{transform:'translateY(60px) scale(.82)'},{transform:'none'}],650,'cubic-bezier(.2,1.5,.4,1)',t)}
 if(on&&!gone&&((hw&&hw===w)||(ht!==null&&ht!==''&&t>=parseFloat(ht)))){e.classList.add('gone');
  mk(e,[{opacity:1},{opacity:0}],300,'ease',t);mk(e,[{transform:'none'},{transform:'scale(.7)'}],300,'ease',t)}});
 seek(t)});
document.body.setAttribute('data-ready','1')})();</script>`;

let patched = 0, skipped = 0;
cfg.scenes.forEach((sc, i) => (sc.layers || []).forEach((l) => {
  if (l.type !== 'html-record' || !l.html) return;
  if (!/apexframe/.test(l.html) || /a\.pause\(\);a\.currentTime=0/.test(l.html)) { skipped++; return; }
  let h = l.html;
  h = h.replace('.rv.gone{opacity:0!important;transform:scale(.7)!important;transition:all .3s}', '.rv.gone{opacity:0;transform:scale(.7)}');
  h = h.replace('</style>', '.rv{transition:none!important}</style>');
  const re = /<script>[\s\S]*?<\/script>/;
  if (!re.test(h)) throw new Error('scene ' + i + ': no <script> found');
  l.html = h.replace(re, () => SEEK_SCRIPT);
  patched++;
}));

const header = raw.split('\n').filter((x) => x.startsWith('//')).join('\n');
fs.writeFileSync(OUT, (header ? header + '\n' : '') + 'module.exports = ' + JSON.stringify(cfg) + ';\n');
console.log(`patched ${patched} layer(s), skipped ${skipped}`);
```
