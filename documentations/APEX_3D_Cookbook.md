# APEX 3D Cookbook

CPU-only 3D scenes for html-record configs. No WebGL, no GPU. This is how the 3D art in the light-speed, space-elevator, superintelligence and Brain Clash videos is made.

## 1. What you can make

Two looks, one method:

- **Blueprint Comic** (explainer scenes): blue drafting grid, white line work, comic tags, dimension lines, stamps. Used between the 3D scenes of the light-speed video.
- **Cinematic 3D** (space, daylight low-poly worlds): lit solids, glow, film grain, vignette, HUD labels that appear on the spoken word. Used in the light-speed, space-elevator and superintelligence videos.

Every scene is one html-record layer. The page draws itself from the time and words the engine sends it. Nothing is pre-rendered.

## 2. How a scene plugs into APEX

```js
const scene = (bg, tts, layer, transition = 'fade') => ({
  transition, tts: { text: tts, pauseAfter: .25 }, captions: false,
  layers: [{ type: 'background', color: bg }, layer]
});
const layer = html => ({ type: 'html-record', html, audioSync: true, cursor: false,
  waitFor: '[data-ready="1"]', fps: 30, viewport: { width: 1080, height: 1920 },
  x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' });
module.exports = {
  output: { title: 'my-video', format: 'portrait', fps: 30, crf: 23, preset: 'medium' },
  defaults: { voice: 'am_adam', speed: 1.0, transition: 'fade', transitionDuration: .3 },
  scenes: [ /* scene(...) */ ]
};
```

The page contract:

- Set `document.body.setAttribute('data-ready','1')` when the first frame is drawn.
- The engine fires `apexframe` events on `window`. `detail.t` is seconds into the scene, `detail.word` is the word being spoken (can be empty).
- Draw from `t`. Never from the wall clock. Then every frame can be reproduced.

Status: I verified all of this against simulated events in headless Chromium, not in your real recorder. Your recorder is the real test.

## 3. The engine

Files: `engine3d.js` (core), `common.js` (spheres, lofts, glow, Earth, Moon), `common2.js` (trees, people, terrain, ground). A build script pastes them into the config as template strings, so the final config is one file.

### 3.1 Camera

`setCam(pos, target, focal, cx, cy, up)` then `proj(p)` returns `{x,y,z}` or `null` if the point is closer than 0.05 to the camera. Portrait values: focal 900 to 1500, cx 540, cy 860 to 900. Pass `up` for top-down views (for example `[0,0,-1]`), otherwise the camera flips.

### 3.2 Draw list (painter's algorithm)

`mesh(faces, opts)` adds polygons. `line(a,b,color,width,{add,bias})` adds a 3D line. `disk(center, radius, fn)` draws a shaded circle at a 3D point (planets, atoms). `flush()` sorts everything far to near and paints it.

Rule: ground in its own flush, then objects, then glow and HUD. Big flat faces sort badly against objects standing on them.

| mesh option | meaning |
| --- | --- |
| base | surface colour \[r,g,b\] |
| light | point light position \[x,y,z\] |
| amb | ambient 0 to 1 (.1 night, .5 daylight) |
| spec, shin | highlight strength, tightness |
| closed | cull back faces (use for solids) |
| dbl | two-sided (panels, floors) |
| emissive | ignore lighting (glowing things) |
| alpha | transparency |
| edge, edgeW | outline colour, width |
| bias | pull toward camera when sorting |
| dark, k | fade from dark to base by light (blueprint look) |

### 3.3 Primitives

- `boxF(c,[w,h,d])` and `boxO(c,ax,ay,az,[w,h,d])` for rotated boxes.
- `cylF(p0,p1,r,seg)` between any two points. Rails, limbs, towers, dishes.
- `coneF(base,tip,r,seg)` for arrows, rocket noses, pine trees.
- `planeF(c,hu,hv,nu,nv)` a grid of cells. Solar panels, floors, sails.
- `sphereF(c,r,lat,lon,jitter,seed)` low-poly rocks, foliage, probes.
- `loft(x0,z0,y0,y1,radiusFn,seg,sides)` tapered tubes. The cable-thickness comparison is three lofts.

### 3.4 Glow and finish

- `glow(x,y,r,col,a)` additive radial gradient (suns, engine flames, lens bloom).
- `glowLine(a,b,col,w)` three additive layers, a beam with a white core.
- `mkStars`, `drawStars`, `nebula` for the sky. `skyBG` and `daySky` for gradients.
- `post(t,vig)` vignette plus film grain. Cheap and it makes everything look filmed.

### 3.5 HUD helpers

`tagbox` (boxed label), `callout` (leader line with title and subtitle, clamped to stay on screen), `txt`, `big` (glowing headline), `hl` (line).

## 4. Smallest working scene

```js
var LABELS = [{ id: 't1', t: .4 }, { id: 'go', w: 'launch', t: 3 }];
var ST = mkStars(7, 900);
function render(t) {
  ctx.fillStyle = '#01020a'; ctx.fillRect(0, 0, W, H);
  setCam([0, 6, 16], [0, 1, 0], 1100, 540, 900);
  drawStars(ST, t);
  mesh(boxF([0, 1, 0], [2, 2, 2]), { base: [200, 205, 215], light: [30, 60, 40], amb: .25, spec: .6, closed: true });
  flush();
  var a = fade('go', t, .5);
  if (a > 0) tagbox('LIFTOFF', 540, 360, 34, '#ffd23f', a);
  post(t, .5);
}
```

The wrapper adds `<canvas id='c'>`, the engine, your scene code and a final `boot();` which draws frame 0, sets `data-ready` and listens for `apexframe`.

## 5. Word-synced animation

`LABELS` lists things that appear on a spoken word: `{ id, w: 'word', t: fallbackSeconds }`. The first time that word is heard (lowercase, letters and digits only, so forty-five becomes fortyfive) or `t` passes, the label is revealed. Helpers:

- `age(id,t)` seconds since reveal, -1 if not yet.
- `fade(id,t,dur)` 0 to 1 fade-in.
- `vis(id,t,hold)` fade in, stay, then fade out after `hold` seconds.

Rules that avoided clutter:

- Pick a trigger word that occurs once in the line.
- Keep each `hold` shorter than the gap to the next label.
- Estimate fallback `t` as word index divided by about 2.7 (words per second at normal speed).
- Never place key content below y of about 1640, where captions sit.

Timing modes: if events arrive every frame, the scene renders on each event. If they arrive only per word, the scene interpolates time between events so motion stays smooth.

## 6. Recipes

### 6.1 Space hardware (stations, climbers, dishes)

Dark base colour, a point light at the Sun, low ambient, a little spec. Solar panels are `planeF` with 10 by 4 cells, `dbl:true`, spec .9. Gold foil bodies: base \[205,155,70\], spec .7. Add a thin edge colour so shapes read against black. Add `glow` where lasers hit or lights are on.

### 6.2 Planets, Earth, Moon

`addEarth(center,R,spin,sunDir)` projects continent polygons as real 3D points on the sphere, so it works from any camera angle (top-down, side, close). It adds a day and night terminator, city lights on the dark side, clouds and an atmosphere rim. `addMoon` draws a cratered disk. Both are drawn as shaded disks, so they stay smooth and cheap.

### 6.3 Low-poly trees and people

- `addTree(x,y,z,h,seed,t,opts)`: trunk cylinder plus stacked cones (pine) or a jittered sphere (round). Sway comes from a sine of time. `opts.gold` blends to gold (Midas scene), `opts.scale` grows it (time-lapse forest).
- `addPerson(feet,yaw,pose,opts)`: oriented boxes for pelvis and torso, a sphere head, cylinder limbs built from joint angles. Pose fields: `lL, rL` (hip, knee), `lA, rA` (shoulder, elbow), `lean`, `bob`, `hip` (lower it to sit). `walkPose(phase)` gives a walk cycle. The function returns the head and hand positions so you can attach cups, bows or labels.
- Add `shadow(x,z,r)` blobs under everything. They ground the scene more than any other trick.

### 6.4 Terrain

`terrainF(heightFn,x0,x1,z0,z1,n)` makes faces. `bandMesh(faces,bands,light)` colours them by altitude: grass, rock, snow.

### 6.5 Physics you can trust

Animate from formulas of `t`, not from stored state. Used so far:

- Free fall with bounce: `y = y0 - 0.5*g*tau^2`, then reflect with a restitution of about .3 (falling logs).
- Inclined roll: `a = g*sin(a) - mu*g*cos(a)`, `s = s0 - 0.5*a*v^2` (the boulder).
- Projectile: `x = v*cos(th)*tau`, `y = y0 + v*sin(th)*tau - 0.5*g*tau^2`. Test a hit by checking the crossing of the target plane, not nearness.
- Orbits and escape: RK4 integration in scaled units (the slingshot scene). Run it once on first use, cache the path.
- Growth: `r = r0*exp(k*distance)` (the snowball).
- Standing wave plus travelling pulse for a swaying cable.
- Pathfinding: BFS on a grid, then walk the path at constant speed (maze agents).

### 6.6 Relativistic starfield

For a star at angle theta from the direction of travel, speed beta, gamma = 1/sqrt(1-beta^2):

- Seen angle: `cos(t') = (cos t + beta) / (1 + beta cos t)`, so the sky bunches ahead.
- Doppler factor: `D = gamma (1 + beta cos t)`. Ahead is more energetic and brighter, behind is redder and dimmer.
- Ramp beta from 0 to .9935 over the scene and zoom the focal length so the circle stays on screen.

### 6.7 Scale and units

- The near plane is 0.05 units. Choose units so your smallest object is about 1 (metres for climbers and people, Earth radii for orbits).
- For huge ranges, use metres and set `STAR_R = 1e10` so stars stay at infinity.
- Hook-style pull-outs from the ground to space: interpolate camera distance exponentially, not linearly.

### 6.8 Blueprint Comic building blocks

- Palette: paper #efe6d3, ink #231b12, blueprint blue #0f3d7a, line #dff0ff, highlight #ffd23f, red #b5402c.
- Blue scenes: grid background, white `dr` draw-on lines, dimension lines with arrows, tag labels with a hard shadow, starburst stickers, red FAIL stamps.
- Alternate paper and blueprint scenes so the eye resets.

### 6.9 Real screenshots and images (image pre-work)

1. Crop status and navigation bars.
2. Blur anything personal (names).
3. Cut avatars with a circular alpha mask, upscale 3x and sharpen lightly.
4. Remove flat backgrounds from mascots by hue.
5. Resize to the display size (a 600 px JPEG is plenty) and embed as base64 data URIs.
6. Show screens in a CSS 3D phone: parent `perspective`, inner `rotateY/rotateX`, rounded bezel, a moving shine.

## 7. Composition rules for 1080 by 1920

- One idea per scene, 12 to 20 seconds.
- Labels: 24 to 40 px monospace on a dark box, one or two at a time, near the thing they name.
- Keep movement slow (orbit about .03 to .08 rad/s), except where speed is the point.
- Darken edges with `post` and keep the focal object at 35 to 65 percent of screen height.

## 8. QA harness

For each scene: load the scene html in headless Chromium, send simulated events every .1 s with words spread at 2.7 words per second, take screenshots at several times, and print the slowest frame. Then build a contact sheet and look at it. This caught almost every bug below. Always check PNGs before any video render.

## 9. Pitfalls and fixes

- A CSS animation that sets `transform` removes the centering transform. Put the animation on an inner element.
- A mesh with no light crashed. A default light now covers it. Remove zero-area faces.
- Two flat faces fighting for order: draw the floor in its own flush.
- Top-down camera with default up: pass `up`.
- Continents mirrored: project real 3D surface points instead of using a flat map formula.
- Labels overlapping: shorten `hold`, move one label.
- Text clipped: measure it, and clamp callouts on screen.
- Hit tests that fired after the target: detect the crossing instead.
- Objects invisible because everything is tiny: scale the world.

## 10. Performance

In my headless CPU test, typical frames took about 40 to 110 ms. The densest scene (a nanotube lattice with about 1,500 atoms and bonds) took 150 to 200 ms. Ways to cut cost: fewer sphere faces, fewer lines, smaller grids, draw atoms as disks, skip off-screen objects. If your recorder steps frames, a slow frame only makes the render longer. If it records in real time, keep scenes under about 60 ms per frame. I have not verified which mode your recorder uses.

## 11. Limits and next upgrades

Current limits: no texture mapping, only blob shadows, painter sort artifacts when large faces intersect, people are mannequins (no faces), no particle physics.

Good next upgrades:

- Textures on rotating quads by drawing the image in vertical strips.
- A torus primitive for rings and wheels.
- Soft shadows by darkening the ground under objects.
- A shared stylebook so every video keeps the same palette and type.

## 12. Cheat sheet

| goal | call |
| --- | --- |
| set the view | setCam(pos, target, focal, 540, 900) |
| draw a solid | mesh(boxF(...), {base, light, closed:true}) then flush() |
| draw a beam | glowLine(a, b, \[255,230,150\], 2.4) |
| shaded sphere | disk(point, radius, fn) or mesh(sphereF(...)) |
| appear on a word | LABELS plus fade(id,t,.5) or vis(id,t,hold) |
| film look | post(t, .5) at the end of render |
| people and trees | addPerson, addTree, shadow |
| planet | addEarth(center, R, spin, sunDir) |
