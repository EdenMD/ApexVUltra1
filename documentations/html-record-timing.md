# html-record.js — Animation Speed & Timing

APEX Engine v2.5. Explains how recorded HTML animations can play faster or slower than authored, how much, and how to prevent it.

---

## 1. TL;DR

| Situation | Speed factor |
|---|---|
| Local HTML, virtual time active, `fps` set correctly | **1.0x (exact)** |
| Virtual time skipped (see §3) | **Faster, typically 2x to 10x+, not constant** |
| `layer.fps` unset and engine fps differs from 30 | `30 / engineFps` (e.g. 60fps engine = 0.5x, 24fps engine = 1.25x) |

**Rule:** always set `fps` on the layer to match the engine fps, and make every animation that runs in a non-virtual-time mode a function of `apexframe`'s `t`, not of the browser clock.

---

## 2. How timing works

### 2.1 Recording (`recordHTML`)

```
recordFps   = layer.fps || engineFps || 30
frameMs     = 1000 / recordFps
totalFrames = ceil(duration * recordFps)
```

Frame loop, per frame `f`:

1. If virtual time is enabled and `f > 0`: advance the page clock by exactly `frameMs` (`Emulation.setVirtualTimePolicy` with `policy: 'advance', budget: frameMs`).
2. Fire interactions whose `at <= f / recordFps`.
3. If `audioData`: dispatch `apexframe` with `t = f / recordFps`.
4. Screenshot to `frame_NNNNNN.png`.
5. If virtual time is **not** enabled: wait `frameMs` of real time (rAF / setTimeout fallback).

With virtual time the page's clock (CSS animations, rAF, `setTimeout`, `Date.now`, `performance.now`) advances exactly one frame per screenshot, regardless of how slow the screenshot is. Output is deterministic.

### 2.2 Playback (`drawHTMLRecord`)

```
fps      = layer.fps || 30
frameIdx = min(floor(sceneT * fps), frames.length - 1)
```

Frames are indexed by scene time using `layer.fps` (default 30). Note: this default is **hardcoded 30**, while recording uses the engine fps as fallback. See §4.

---

## 3. When virtual time is skipped (speed-up cause #1)

`startVirtualTime()` returns "disabled" when any of these is true:

| Condition | Log line |
|---|---|
| `layer.realTime === true` | (none, silent) |
| `audioSync: true` / audioData present, and `frameAccurate !== true` | `Audio-synced layer — skipping virtual time by default` |
| `src` starts with `http(s)://`, or `layer.iframeSelector` set (includes the phone-frame wrapper), and `frameAccurate !== true` | `Live external content ... skipping virtual time by default` |
| CDP call throws | `Virtual time unavailable (...) — falling back to real-time capture` |

In these modes the page runs on the **real** clock. Per captured frame:

- Real time elapsed = `screenshotTime + evaluateTime + frameMs` (the fallback wait)
- Video time advanced = `frameMs`

So the page animates for more time than the video shows:

```
speed = (frameMs + overheadMs) / frameMs
```

Examples at 30fps (`frameMs` = 33.3):

| Overhead per frame | Speed-up |
|---|---|
| 50 ms | 2.5x |
| 100 ms | 4.0x |
| 150 ms | 5.5x |
| 300 ms | 10.0x |

At 60fps (`frameMs` = 16.7), the same overhead is worse: 100 ms gives 7x.

`overheadMs` depends on CI load, viewport size, page weight and screenshot time. **It is not a constant and differs run to run.** Never hardcode a compensation factor.

### Measure it

Inside your HTML (audioSync layers only, since `apexframe` only fires there):

```js
let last = null;
const FPS = 30; // your layer fps
window.addEventListener('apexframe', () => {
  const now = performance.now();
  if (last !== null) console.log('speed x', ((now - last) / (1000 / FPS)).toFixed(2));
  last = now;
});
```

`speed x` is real ms per frame divided by frame duration, which equals the speed-up for real-clock animations.

---

## 4. fps mismatch (speed-up/slow-down cause #2)

| Recording fps | Playback fps | Result |
|---|---|---|
| `layer.fps` unset, engine 60 | 30 | 0.5x (slow, also frames dropped on playback) |
| `layer.fps` unset, engine 24 | 30 | 1.25x (fast) |
| `layer.fps` set to N | N | 1.0x |

Cause: record uses `layer.fps || fps || 30`; playback uses `layer.fps || 30`.

---

## 5. Duration mismatch (looks like a speed problem, isn't)

- Layer `duration` shorter than scene: last frame freezes after `duration`.
- Layer `duration` longer than scene: animation is cut off early.

Fix: set layer `duration` equal to the scene duration.

---

## 6. Diagnosis checklist

1. Find the log line `Duration : Xs  FPS: N  Frames: M`. Does `N` equal the engine fps?
2. Search the log for `skipping virtual time` or `Virtual time unavailable`. If present, you are in §3.
3. Check the layer config for `audioSync`, `realTime`, `iframeSelector`, `http(s)` src.
4. Check the layer has an explicit `fps`.
5. Check layer `duration` vs scene duration.
6. If in a real-clock mode, run the §3 measurement snippet to get the actual factor.

---

## 7. Mitigations

### 7.1 Config (always)

```js
{
  type: 'html-record',
  src: './animations/chart.html',   // local file, not a URL
  duration: 5.0,                    // = scene duration
  fps: 30,                          // = engine fps, always explicit
  viewport: { width: 1080, height: 1920 },
}
```

Prefer local HTML files committed to the repo over live URLs, so virtual time stays on.

### 7.2 Author animations as functions of time (required for audioSync / live / iframe layers)

Do not depend on the browser clock. Drive everything from `e.detail.t`:

```js
function render(t) {
  // CSS / WAAPI animations: seek them
  document.getAnimations().forEach(a => {
    a.pause();
    a.currentTime = t * 1000;
  });
  // custom code: compute state from t
  orb.style.transform = `translateY(${Math.sin(t * 2) * 80}px)`;
}

render(0);
window.addEventListener('apexframe', e => render(e.detail.t));
```

Rules:

- No `setTimeout` / `setInterval` / `requestAnimationFrame` loops that accumulate state. Compute state directly from `t`.
- No `Date.now()` / `performance.now()` deltas for animation progress.
- GSAP: `tl.pause(); window.addEventListener('apexframe', e => tl.time(e.detail.t));`
- Anime.js: `anim.pause(); ... anim.seek(e.detail.t * 1000);`
- Lottie: `anim.goToAndStop(e.detail.t * 1000, false);`
- Three.js / canvas: render one frame inside the `apexframe` handler using `t`; do not run your own loop.

Seeking makes the result identical at 1x or 10x capture speed, so the real-clock modes stop mattering.

### 7.3 Avoid the problem modes when possible

- Need audio sync on a page with CSS keyframes, and seeking is impractical: set `frameAccurate: true`. Caveat: the source comments say audioSync + virtual time caused a screenshot hang (puppeteer#12712) in CI. Test it before relying on it.
- Live site recording: speed cannot be controlled. Capture it as real-time and slow nothing; do not use it for authored animations.

### 7.4 Engine-side hardening (optional patches)

1. **Single source of fps.** After recording, store the fps used so playback matches:
   ```js
   // wherever layer._framePaths is assigned in recordHTML's caller
   layer.fps = recordFps;
   ```
2. **Warn loudly** when virtual time is skipped and `audioData` is absent (authored animation will speed up):
   ```js
   console.warn('[HTMLRec] Real-clock mode: CSS/rAF animations will run faster than authored. Drive from apexframe t.');
   ```
3. **Report the measured factor** at the end of a real-clock recording: track `performance.now()` across the loop in Node and log `realElapsedMs / (totalFrames * frameMs)`.
4. **Inject `apexframe` for non-audio layers too**, so every real-clock layer can use the seek pattern in §7.2.

---

## 8. Quick reference

| I want | Do |
|---|---|
| Exact 1.0x timing | Local file, virtual time on, explicit `fps` |
| Audio-synced visuals | Drive from `apexframe` `t` (seek pattern) |
| CSS keyframes + audioSync | Seek with `document.getAnimations()`, or `frameAccurate: true` (test for hangs) |
| Know the actual speed-up | §3 measurement snippet |
| Compensate by a constant | Don't. Overhead varies per run. Use seeking. |

## 9. Not verified

- The `animation-play-state: paused !important; transition-duration: 0s !important` stylesheet injected in `preparePage` was not traced for persistence across navigation. Do not rely on it to freeze or disable animations.
- Overhead numbers in §3 are illustrative. Measure your own.
