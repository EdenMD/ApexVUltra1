<p align="center">
  <img src="assets/hero.svg" alt="APEX Video Engine: one config in, a finished marketing video out" width="100%">
</p>

<p align="center">
  <b>Write one config file. Get a voiced, captioned, animated video.</b><br>
  Ads, Shorts, Reels and TikToks without an editor, a GPU or a render farm.
</p>

<p align="center">
  <img alt="Output" src="https://img.shields.io/badge/Output-1080%C3%971920_MP4-14B8A6?style=for-the-badge&labelColor=10213F">
  <img alt="Runs on" src="https://img.shields.io/badge/Runs_on-GitHub_Actions-2F6BFF?style=for-the-badge&labelColor=10213F">
  <img alt="GPU" src="https://img.shields.io/badge/GPU-optional_(Kaggle)-FF8A2A?style=for-the-badge&labelColor=10213F">
  <img alt="Voice" src="https://img.shields.io/badge/Voice-Kokoro_%2B_Chatterbox_cloning-FF4F9A?style=for-the-badge&labelColor=10213F">
</p>

<p align="center">
  <a href="#what-apex-does">What it does</a> ·
  <a href="#why-teams-use-apex">Why APEX</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#what-you-can-build-with-it">Features</a> ·
  <a href="#proof-the-brain-clash-ad">Proof</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#frame-perfect-animation">Animation guide</a>
</p>

> **New here?** Start with [Using_ApexVUltra.md](Using_ApexVUltra.md) — copy-paste recipes for narrated videos, cloned voice, lyric videos and more. GPU/Kaggle details: [Ultra_Internals.md](Ultra_Internals.md). 3D scenes: [APEX_3D_Cookbook.md](APEX_3D_Cookbook.md).

---

## What APEX does

APEX Video Engine turns a plain JavaScript config into a finished short-form video.

You write the script and describe each scene. APEX voices the script, builds every scene (HTML animation, 3D, stock footage, AI images or a ready-made template), syncs the visuals to the spoken words, renders the frames and hands you an MP4.

| | |
|---|---|
| **You provide** | A script and a scene list in one `.js` file |
| **You get** | A 1080×1920 portrait MP4 at 30 fps, voiced and captioned |
| **Voice** | Kokoro TTS, or Chatterbox with voice cloning (via the optional Kaggle GPU), with word-level timings |
| **Visuals** | HTML and CSS animation, three.js 3D, stock video and images, AI images, 8 scene props, templates |
| **Runs on** | GitHub Actions or any CPU machine. A GPU is optional: connect Kaggle for AI images, cloned voices and faster word timing |
| **Scales to** | One ad today, a daily series next month |

---

## Why teams use APEX

<table>
<tr>
<td width="50%" valign="top">

**Ship the same day**
An idea at breakfast can be a finished video by lunch. There is no timeline to scrub and no export queue.

**Variants cost nothing**
Change the hook, the price, the colour or the call to action, then render again. Test five openings instead of guessing at one.

**Your real product on screen**
Embed real app screenshots, record a real web page, or build the interface in HTML. Viewers see what they will actually get.

**Exact brand control**
Colours, type, voice and speed live in the config and the HTML. Every video comes out on brand.

**Everything lives in Git**
A video is a text file. Review it in a pull request, diff two versions, roll back a bad edit.

</td>
<td width="50%" valign="top">

**Visuals fire on the words**
APEX hands your animation the current word and the exact time, so a price appears as the voice says it.

**Frame-accurate motion**
Animations are driven by video time, so they play at the speed you designed on any machine. See the [animation guide](#frame-perfect-animation).

**No GPU, no render farm, no seats**
It renders on ordinary CPU runners. Your cost is compute minutes, not licences.

**Hands-off pipeline**
Trigger a render by hand or on a schedule, then download the MP4 or let it post for you.

**One engine, many formats**
Ads, explainers, faceless channels, prediction content and fully 3D stories all use the same engine.

</td>
</tr>
</table>

---

## How it works

<p align="center">
  <img src="assets/pipeline.svg" alt="Five steps: write a config, voice it, build scenes, render, publish" width="100%">
</p>

1. **Write a config.** One JS file describes the output, the defaults and each scene.
2. **Voice it.** Kokoro turns each scene's text into speech and returns word-level timings.
3. **Build scenes.** Each scene stacks layers: a background, an HTML animation, a stock clip, a 3D scene, an AI image. Visuals receive the timings so they can react to words.
4. **Render.** Frames are captured, composited with the audio and encoded with FFmpeg.
5. **Publish.** Download the MP4 or let the pipeline upload it.

### A config, abridged

This is the real shape of the Brain Clash ad config, trimmed to one scene:

```js
module.exports = {
  output:   { title: 'brain-clash-ad', format: 'portrait', fps: 30, crf: 23, preset: 'medium' },
  defaults: { voice: 'am_adam', speed: 1.05, transition: 'fade', transitionDuration: 0.3 },

  scenes: [
    {
      transition: 'fade',
      tts: { text: "Think you're smarter than your friends? Prove it in Brain Clash.", pauseAfter: 0.2 },
      captions: false,
      layers: [
        { type: 'background', color: '#150a33' },
        {
          type: 'html-record',            // record any HTML page, frame by frame
          html: '<!doctype html>...',     // or src: './animations/hook.html'
          audioSync: true,                // send word timings to the page
          waitFor: '[data-ready="1"]',
          fps: 30,                        // always match the engine fps
          viewport: { width: 1080, height: 1920 },
          x: 0, y: 0, width: 1080, height: 1920, fit: 'cover',
        },
      ],
    },
    // ...five more scenes
  ],
};
```

---

## What you can build with it

<table>
<tr>
<td width="46%"><img src="assets/voice.svg" alt="Word-synced voice and captions" width="100%"></td>
<td valign="middle">

### Voice that drives the visuals

- Kokoro TTS voices, with a speed setting per project or per scene
- Word-level timings for every line
- Highlight-style captions in your colours, a few words at a time
- Visuals can react to the current word, the time and the beat

A price tag can pop in on the word "free". A button can pulse on "download".

</td>
</tr>
<tr>
<td valign="middle">

### Record any web page

- `html-record` captures HTML, CSS and JavaScript frame by frame
- Load inline HTML, a local file or a URL
- Script interactions: clicks, typing, scrolling
- Wrap a page in a phone frame for app demos
- Inject data with `layer.data`, read it as `window.__APEX_DATA__`

If a browser can draw it, APEX can put it in a video.

</td>
<td width="46%"><img src="assets/html-record.svg" alt="Record any HTML page" width="100%"></td>
</tr>
<tr>
<td width="46%"><img src="assets/3d-scenes.svg" alt="3D scenes without a GPU" width="100%"></td>
<td valign="middle">

### Cinematic 3D on a CPU

- three.js scenes and an `asset-3d` layer
- Camera moves, orbits and fly-throughs
- Fully 3D explainers, such as the light-speed and space-elevator videos
- Renders in headless Chrome on plain CPU runners

3D is how you make a product, a rocket or an idea look big.

</td>
</tr>
<tr>
<td valign="middle">

### Templates called ApexCasings

Reusable HTML templates driven by a trigger engine. You fill in data, the casing handles the motion.

- `stickman-narrator`: a character that explains
- `science-explainer`: diagrams and labels
- `math-latex-explainer`: KaTeX equations that appear as they are spoken
- `dot-map`: places and routes on a dotted map
- Geometry and mensuration: shapes with data-driven labels

</td>
<td width="46%"><img src="assets/templates.svg" alt="Reusable templates" width="100%"></td>
</tr>
<tr>
<td width="46%"><img src="assets/app-ads.svg" alt="App ads in minutes" width="100%"></td>
<td valign="middle">

### App and product ads

The ad recipe that works in 30 seconds:

| Scene | Job |
|---|---|
| Hook | One question or claim the viewer cares about |
| Feature | Show the main thing the product does |
| Feature | Show the thing that makes it different |
| Proof | Rankings, reviews, numbers, a real screen |
| Reward | Why it is worth coming back to |
| Call to action | Name the store, name the app |

</td>
</tr>
<tr>
<td valign="middle">

### Automation

- Start a render from the GitHub Actions tab, or on a schedule
- Keep every config in the repo, named however you like (`drop-08-stg44.js`)
- Download the MP4 as a build artifact
- Optional auto-upload to TikTok at set posting times

A daily series becomes a folder of configs and a schedule.

</td>
<td width="46%"><img src="assets/automation.svg" alt="Runs on GitHub Actions" width="100%"></td>
</tr>
</table>

---

## Proof: the Brain Clash ad

A 30-second app-install ad for a trivia game. Six scenes, one config file, real app screenshots embedded in HTML, word-synced reveals, fade transitions and a wipe-up into the call to action.

<p align="center">
  <img src="assets/storyboard.svg" alt="Storyboard of the Brain Clash ad: hook, solo levels, live duels, leaderboard, clans and coins, install" width="100%">
</p>

| Scene | What the voiceover says | Focus |
|---|---|---|
| Hook | "Think you're smarter than your friends? Prove it in Brain Clash." | Question hook, brand reveal |
| Solo levels | "Climb solo levels packed with trivia, riddles and logic." | A boss at the end of every world |
| Live duels | "Then challenge real players in live head-to-head matches." | Fast, no waiting |
| Leaderboard | "Win to climb the tiers, chase the crown, and take the top spot on the leaderboard." | Tiers and the crown |
| Clans and coins | "Add friends, join a clan, and collect coins, chests and daily rewards." | Rewards, free to play |
| Install | "Download Brain Clash on Google Play." | Store call to action |

### Also built with APEX

- **A weapons-history channel on YouTube Shorts and TikTok.** A locked four-scene formula (hook, creator, design philosophy, call to action), two alternating daily series and a strict naming convention for configs.
- **Match-prediction videos for the 2026 World Cup.** One video per match, with a scoreline hook, win probability and reasoning, rendered from the same template each time.
- **Fully 3D explainers.** The light-speed video and a 16-scene space-elevator video.
- **A maths explainer series.** KaTeX equations that appear in time with the narration.

---

## Where APEX fits

| Use case | Why it works |
|---|---|
| App-install ads | Real screens, a tight script and a store call to action |
| Product and feature launches | Re-render when the product changes |
| Local business promos | Swap the name, offer and phone number per business |
| Daily faceless channels | A formula in code, a new config each day |
| Sports and event content | One template, many matches |
| Education and explainers | Equations, diagrams and 3D that follow the narration |
| Brand and history stories | Cinematic scenes, consistent voice and style |
| A/B testing hooks | Five openings, one command each |

### How it compares

| | Manual editor | Template video apps | APEX |
|---|---|---|---|
| Effort per new video | Hours | Minutes, within the template | Minutes once the config exists |
| Variants for testing | Redo the edit | Limited to the template | Edit one line, re-render |
| Custom visuals | Anything, by hand | What the template allows | Anything a browser can draw, plus 3D |
| Brand control | Manual each time | Template settings | Exact, in code |
| Versioning | Project files | Account history | Git |
| Automation | None | Limited | Scheduled, hands-off |
| Cost model | Seats and hardware | Subscription | CPU minutes |

---

## Quick start

1. **Add a config.** Copy an existing config into your configs folder and change the script, colours and scenes.
2. **Pick a voice.** Set `voice` and `speed` in `defaults`. Try `am_adam`, `bm_george` or `af_heart`.
3. **Run the workflow.** Open the Actions tab, choose the video-generation workflow and run it with your config name.
4. **Download the MP4.** The finished video is attached to the run as an artifact.
5. **Iterate.** Change a line, run again, compare.

> Tip: preview a visual scene as a PNG before you spend a full render on it.

---

## Frame-perfect animation

APEX captures your HTML one frame at a time. When animation speed matters, drive it from video time and it will play exactly as designed.

**The short version**

- Set `fps` on every `html-record` layer, and make it equal to the engine fps.
- On `audioSync` layers, live URLs and `iframeSelector` layers, the page clock is not paused. Drive every animation from the `t` the engine sends.
- Local HTML without `audioSync` runs on a paused clock and plays at exactly 1.0x.

**The pattern that always works**

```js
function render(t) {
  // CSS and Web Animations: seek them to video time
  document.getAnimations().forEach((a) => {
    a.pause();
    a.currentTime = t * 1000;
  });
  // Your own motion: compute state from t, never from the browser clock
  orb.style.transform = `translateY(${Math.sin(t * 2) * 80}px)`;
}

render(0);
window.addEventListener('apexframe', (e) => render(e.detail.t));
```

Avoid `setTimeout`, `setInterval`, `requestAnimationFrame` loops that accumulate state, and `Date.now()` for progress. Full details, speed-up maths and a diagnosis checklist are in [html-record-timing.md](html-record-timing.md).

---

## Layers at a glance

APEX ships 30+ layer types. The ones you will use most:

| Layer | Use it for |
|---|---|
| `background` | Solid colour or gradient base for a scene |
| `html-record` | Any HTML, CSS or JS animation, UI or template |
| Stock images | Search-driven photos for a scene (SerpAPI) |
| `pexels-video` | Stock video clips |
| `youtube-video` | Clips resolved from YouTube search, video only |
| AI images | Generated art, including the `flux-anime` style |
| `asset-3d` | 3D models and scenes |
| `weather` | Weather visuals |
| Scene props | Eight prop types for set dressing |

---

## FAQ

**Do I need a GPU?**
No. APEX renders on CPU, including its 3D scenes.

**Can I use my own brand colours, fonts and voice?**
Yes. Colours and type live in your HTML and config. Voice and speed live in `defaults`.

**Can it show my real app?**
Yes. Embed real screenshots in an HTML scene, wrap them in a phone frame, or record a live page.

**What size is the output?**
Portrait 1080×1920 at 30 fps is the standard. It suits Shorts, Reels and TikTok.

**Does it post for me?**
Optionally. TikTok upload at scheduled times is supported, otherwise download the MP4 from the run.

**How do I keep animation speed correct?**
Follow the [animation guide](#frame-perfect-animation).

---

<p align="center">
  <b>Built by Eden Tech</b><br>
  <sub>One config in. A finished video out.</sub>
</p>
