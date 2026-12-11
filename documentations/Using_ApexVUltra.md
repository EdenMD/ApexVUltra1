# Using ApexVUltra

A practical guide to making videos. Copy a recipe, change the words, run it.
(How the engine works inside is in [Ultra_Internals.md](Ultra_Internals.md) — you don't need it to make videos.)

## Contents
1. [What you can make](#1-what-you-can-make)
2. [One-time setup](#2-one-time-setup)
3. [Make your first video](#3-make-your-first-video)
4. [How a config is organised](#4-how-a-config-is-organised)
5. [Recipes](#5-recipes)
6. [Voices](#6-voices)
7. [Images](#7-images)
8. [Captions, lyrics and word timing](#8-captions-lyrics-and-word-timing)
9. [Looks: layers, transitions, music](#9-looks-layers-transitions-music)
10. [Running, watching, downloading](#10-running-watching-downloading)
11. [Speed and Kaggle usage](#11-speed-and-kaggle-usage)
12. [Problems and fixes](#12-problems-and-fixes)
13. [Cheat sheet](#13-cheat-sheet)

---

## 1. What you can make

| Video type | How |
|---|---|
| Narrated explainer with AI pictures | Recipe A |
| Narration in **your own cloned voice** | Recipe B |
| Stick man story / explainer | Recipe C |
| Lyric video from a song | Recipe D |
| Your own recording as narration | Recipe E |
| Data video (counters, charts) | Recipe F |
| Animated web page / HTML scenes | Recipe G |
| 3D scenes (CPU only, no GPU needed) | [APEX_3D_Cookbook.md](APEX_3D_Cookbook.md) |

Output: a finished MP4 (portrait 1080×1920 by default) built by GitHub Actions
and uploaded automatically.

---

## 2. One-time setup

1. **Create the repo** from the zip (Termux):
   ```bash
   cd ~ && unzip -q "/storage/emulated/0/Download/ApexVUltraN.zip" && cd ApexVUltra1 \
    && git init -q -b main && git add . \
    && git -c user.name="EdenMD" -c user.email="EdenMD@users.noreply.github.com" commit -qm init \
    && gh repo create ApexVUltra1 --public --source=. --push
   ```
   Keep the repo **public** — public repos get 4 CPU cores and 16 GB, which makes rendering much faster.
2. **Add secrets** (paste the value when asked):
   ```bash
   gh secret set KAGGLE_USERNAME      # your exact Kaggle username
   gh secret set KAGGLE_KEY           # your Kaggle API token (keep the KGAT_ prefix)
   ```
   Optional media keys, only for the layers you use:
   `PEXELS_API_KEY`, `PIXABAY_API_KEY`, `UNSPLASH_ACCESS_KEY`, `GIPHY_API_KEY`,
   `SERPAPI_API_KEY`, `FREESOUND_API_KEY`, `POLLINATIONS_API_KEY`.
3. **Kaggle account:** phone-verified, with GPU quota left (~30 h/week).

No Kaggle secrets? Everything still works — just slower and with simpler voices
and images.

### Updating later
```bash
unset GITHUB_TOKEN; cd ~ && rm -rf apex_tmp && unzip -q "/storage/emulated/0/Download/ApexVUltraN.zip" -d apex_tmp \
 && cp -r apex_tmp/ApexVUltra1/. ApexVUltra1/ && rm -rf apex_tmp && cd ApexVUltra1 \
 && git add -A && git -c user.name="EdenMD" -c user.email="EdenMD@users.noreply.github.com" commit -m "update" ; \
 git pull --rebase origin main && git push
```

---

## 3. Make your first video

1. Open **`config.template.js`** — a ready 4-scene narrated video.
2. Change the `text` of each scene and the image `prompt`.
3. (Optional) put a voice sample at `voices/my-voice.wav` (see [Voices](#6-voices)).
4. Save it as your own file, e.g. `config.mychannel.js`, then push and run:
   ```bash
   git add -A && git commit -m "my video" && git push
   gh workflow run "Generate Video" -f config=config.mychannel.js
   gh run watch
   ```
5. The finished MP4 is uploaded at the end of the run (see [§10](#10-running-watching-downloading)).

The workflow also runs on every push using `config.js`.

---

## 4. How a config is organised

```js
module.exports = {
  output:   { title: 'my-video', format: 'portrait', fps: 30, crf: 22,
              beat: { bpm: 90, bars: 8, genre: 'lofi', key: 'Amin', vol: 0.2 } },   // background music
  defaults: { voice: 'am_adam', transition: 'fade' },                               // applied to every scene
  scenes: [
    {
      tts:      { text: 'What the narrator says.' },        // the voice for this scene
      captions: { style: 'highlight', position: 'bottom' }, // on-screen words
      layers: [                                             // drawn bottom → top
        { type: 'ai-image', prompt: '…' },
        { type: 'text', text: 'TITLE', x: 540, y: 300 },
      ],
    },
  ],
};
```

- **A scene lasts as long as its voice-over** (or its `duration` if you set one).
- **Layers stack in order** — the first is the background.
- Canvas is **1080 × 1920** in portrait. `x: 540` is the horizontal centre.
- `defaults` are overridden by anything inside a scene.
- A config can also be a **function** (even async) if you need code to run first.

---

## 5. Recipes

Copy the scene you need into the `scenes` array.

### A. Narrated scene with an AI picture
```js
{
  transition: 'fade',
  tts: { text: 'The Roman Empire built roads that lasted two thousand years.' },
  captions: { style: 'highlight', position: 'bottom', fontSize: 60, color: '#fff',
              highlightColor: '#ffdd00', bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88 },
  layers: [
    { type: 'ai-image', prompt: 'ancient roman road through green hills at sunrise, wide shot',
      style: 'cinematic', genWidth: 768, genHeight: 1344, seed: 7,
      x: 0, y: 0, width: 1080, height: 1920, fit: 'cover',
      kenBurns: 'zoom-in', kenBurnsAmount: 0.1 },
  ],
}
```
Tips: describe the picture plainly; set a `seed` to get the same image again;
use the same `style` across scenes for a consistent look.

### B. Narrate in your cloned voice
Set it once for the whole video:
```js
defaults: {
  ttsEngine: 'chatterbox',
  chatterbox: { voiceSample: './voices/my-voice.wav', exaggeration: 0.5, cfgWeight: 0.5 },
},
```
Or per scene: `tts: { text: '…', engine: 'chatterbox', voiceSample: './voices/my-voice.wav' }`.
See [Voices](#6-voices) for how to record a good sample.

### C. Stick man scene
```js
{
  tts: { text: 'Meet Alex. He is having a very good day.' },
  layers: [
    { type: 'gradient', gradientType: 'linear', colors: ['#87CEEB', '#e0f4ff'], angle: 180 },
    { type: 'weather', effect: 'clouds', density: 0.4, speed: 0.3 },
    { type: 'scene-prop', propType: 'tree',     x: 950, y: 1520 },
    { type: 'scene-prop', propType: 'building', x: 150, y: 1520 },
    { type: 'scene-prop', propType: 'road',     x: 540, y: 1620, length: 1080, scroll: true },
    { type: 'stickman', characters: [
        { id: 'alex', x: 300, y: 1500, skin: 'light', outfit: { shirt: '#3a7bd5', pants: '#1a1a2e' },
          action: { type: 'walk', style: 1, from: { x: 120 }, to: { x: 540 }, startAt: 0, duration: 3 },
          expression: 'talking', lipSync: true, name: 'Alex',
          speechBubble: { text: 'Hello!', type: 'speech', startAt: 0.5, duration: 2 } },
    ] },
  ],
}
```
- **Props:** `house tree road bench lamp sign building fence`.
- **Weather:** `rain snow clouds lightning storm fog sunny`.
- **Actions:** `walk idle dance` (dance styles such as `floss`), plus gestures like `wave-right`, `thumbsup`.
- Full list: `documentations/Stickman_v27.md`.

### D. Lyric video
```js
{
  audioSrc: './audio/verse1.mp3',            // your song
  lyricsText: 'the exact words that are sung',
  lyricsTiming: 'whisperx',                  // each word lights up when sung
  layers: [
    { type: 'gradient', gradientType: 'radial', colors: ['#1a0035', '#000'] },
    { type: 'particles', particleType: 'dust', rate: 15 },
    { type: 'waveform', vizStyle: 'bars', x: 80, y: 1500, width: 920, height: 120, bars: 48, color: '#ff3b5c' },
    { type: 'lyrics-line', position: 'middle', fontSize: 76, activeColor: '#ffdd00',
      doneColor: '#ffffff', pendingColor: 'rgba(255,255,255,0.35)' },
  ],
}
```
Put the song in `audio/`. **One scene per verse/chorus** (cut the audio into parts)
for the most accurate timing. Template: `config.lyrics-example.js`.

### E. Your own recording as narration
Same as D but with `audioSrc` and your spoken text — no `tts`. The recording sets
the scene's length. Use `lyricsTiming: 'whisperx'` + a `lyrics-line` layer to show
the words in time.

### F. Data scene
```js
{
  tts: { text: 'Coverage reached ninety two percent.' },
  layers: [
    { type: 'gradient', gradientType: 'radial', colors: ['#1a0010', '#000'] },
    { type: 'stat-counter', value: 92, suffix: '%', label: 'coverage', x: 540, y: 420, fontSize: 110 },
    { type: 'chart', chartType: 'bar', x: 90, y: 700, width: 900, height: 500,
      data: [{ label: 'TTS', value: 40 }, { label: 'Images', value: 65 }, { label: 'Render', value: 90 }] },
    { type: 'progress-ring', cx: 540, cy: 1500, radius: 160, thickness: 26, value: 0.8, color: '#4ecdc4' },
  ],
}
```

### G. Animated HTML page
```js
{
  tts: { text: 'This animation was built as a web page.' },
  layers: [
    { type: 'html-record', src: './animations/dna_break.html', duration: 4.0, fps: 30,
      viewport: { width: 1080, height: 1920 }, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
  ],
}
```
Add `audioSync: true` to make the page react to beats, words and loudness
(see `animations/audiosync_orb.html` and `documentations/AUDIOSYNC.md`).
More ready pages are in `ApexCasing/` and `animations/`.

### H. 3D scenes
Blueprint-comic and cinematic 3D scenes are built as `html-record` layers — see
[APEX_3D_Cookbook.md](APEX_3D_Cookbook.md). If an HTML animation plays too fast or
at an uneven speed, read [html-record-timing.md](html-record-timing.md) and
[brain-clash-animation-speed-fix.md](brain-clash-animation-speed-fix.md)
(includes `apply-seek-patch.js` to fix existing configs).

### More ideas
Chat bubbles (`fake-chat`), notification cards (`notification-card`), quote cards
(`quote-card`), avatars (`avatar`), neon text (`neon-text`), particles
(`fire sparks confetti snow bubbles stars dust matrix`). Examples of all of them
are in `config.ultra-test.js`.

---

## 6. Voices

### Kokoro (default — fast, many voices)
```js
tts: { text: '…', voice: 'af_heart', emotion: 'excited', speed: 1.0 }
```
Voices such as `af_heart`, `am_adam` (a = American, f/m = female/male). Set a
default in `defaults.voice`.

### Chatterbox (more human, emotion, voice cloning)
```js
tts: { text: '…', engine: 'chatterbox', voiceSample: './voices/my-voice.wav',
       exaggeration: 0.5, cfgWeight: 0.5 }
```

| Setting | Effect |
|---|---|
| `voiceSample` | Path or URL of your sample; leave out for the built-in voice |
| `exaggeration` | 0.25 flat → 1.0 very dramatic |
| `cfgWeight` | Lower = slower, more deliberate delivery |
| `temperature` | Higher = more varied delivery |

**A good voice sample**
- 10–20 seconds, one speaker, quiet room, no music or echo.
- Speak naturally in the mood you want in the video.
- Any format works (WAV, MP3, AAC…). Put it in `voices/`.
- Only clone voices you have permission to use.

**When to use which:** Kokoro for long videos and quick drafts; Chatterbox for
the scenes where delivery matters. Chatterbox is slower. If it can't run, the
scene automatically uses Kokoro.

---

## 7. Images

```js
{ type: 'ai-image', prompt: '…', style: 'cinematic',
  genWidth: 768, genHeight: 1344, seed: 42, negative: 'text, watermark',
  x: 0, y: 0, width: 1080, height: 1920, fit: 'cover', kenBurns: 'zoom-in' }
```

| Setting | What it does |
|---|---|
| `style` | `cinematic documentary illustration anime realistic dark bright news portrait aerial abstract retro fantasy scifi nature` |
| `genWidth/genHeight` | Shape of the generated picture (768×1344 = portrait) |
| `seed` | Same seed + same prompt = same image |
| `negative` | Things to avoid |
| `kenBurns` | `zoom-in` / `zoom-out` slow motion on the picture |

**Prompt tips**
- Be concrete: subject, place, lighting, camera ("wide shot", "close-up").
- Photoreal and cinematic scenes work best; text inside images usually comes out wrong — use a `text` layer instead.
- For cartoons: `flat 2D cartoon illustration, thick black outlines, simple shapes, vector style`.
- Characters won't look identical between images; use the `stickman` layer for a repeating character.
- If an image is wrong, change the `seed`.

**No stock-photo keys needed** for AI images. Stock layers (Pexels, Unsplash, Giphy…)
need their own secrets.

---

## 8. Captions, lyrics and word timing

### Captions (words on screen while narrating)
```js
captions: { style: 'highlight', position: 'bottom', fontSize: 60, color: '#ffffff',
            highlightColor: '#ffdd00', bgColor: 'rgba(0,0,0,0.55)', wordsPerChunk: 3, maxWidth: 0.88 }
```
Styles: `highlight`, `pop`, `typewriter`. `wordsPerChunk` = words shown at a time.

### Exact word timing
Add `lyricsTiming: 'whisperx'` (or `subtitleBurn: 'whisperx'`) to a scene. Words then
light up exactly when spoken, instead of being estimated. It's used by the
`lyrics-line` layer and by captions on that scene.

---

## 9. Looks: layers, transitions, music

### Transitions (between scenes)
`fade wipe-right wipe-left wipe-down wipe-up zoom-in zoom-out slide-left slide-right glitch iris split-h split-v rotate zoom-cut`
```js
{ transition: 'zoom-in', transitionDuration: 0.5, … }
```

### Background music (generated beat)
```js
output: { beat: { bpm: 100, bars: 8, genre: 'lofi', key: 'Amin', vol: 0.22 } }
```
Lower `vol` for quieter music under the voice.

### Look and feel
```js
output: { format: 'portrait', fps: 30, crf: 22,           // crf: lower = better quality, bigger file
          postProcess: { vignette: true, vignetteStrength: 0.35 } }
```
`format` also accepts landscape. 30 fps and crf 20–23 is a good default.

### Handy layers
`gradient` (backgrounds), `text`, `neon-text`, `particles`, `waveform`, `weather`,
`scene-prop`, `stickman`, `avatar`, `chart`, `stat-counter`, `progress-ring`,
`fake-chat`, `notification-card`, `quote-card`, `lyrics-line`, `html-record`, `ai-image`.

---

## 10. Running, watching, downloading

```bash
gh workflow run "Generate Video" -f config=config.mychannel.js   # start
gh run watch                                                     # follow live
gh run list --limit 5                                            # recent runs
```
- The workflow's last step uploads the MP4 through the engine's upload chain; check the run's final log lines for the link.
- Also on every `git push` the workflow runs `config.js`.
- To cancel a run: GitHub → Actions → the run → **Cancel**. Kaggle is stopped automatically.

**What the log tells you**

| Log line | Meaning |
|---|---|
| `✅ GPU server online` | Kaggle connected |
| `[ImageGen] Generating N image(s) on remote GPU` | Images made by your Kaggle model |
| `[TTS] ✓ (Chatterbox)` / `(GPU)` | Voice made on Kaggle |
| `[SubBurn] ✓ (GPU) aligned N words` | Word timing from Kaggle |
| `Parallel render: 4 workers` | Fast multi-core render |
| `[kaggle-stop-all] ✓ no running…` | Kaggle fully stopped |

---

## 11. Speed and Kaggle usage

**What makes runs fast**
- Public repo (4 cores).
- Kaggle connected (images, voices, word timing on GPU).
- Parallel render and parallel HTML recording are on by default.

**Typical timeline:** Kaggle online in ~1 minute; models ready in 3–5 minutes (while GitHub sets up); GPU work finishes first, then the CPU render.

**Save Kaggle GPU quota (~30 h/week)**
- The engine stops Kaggle as soon as the GPU work is done, and cancels leftover sessions at the end.
- Only the models your config uses are loaded — a video with no AI images doesn't load the image model.
- Avoid running tests back-to-back needlessly; each run starts a fresh Kaggle session.
- If you ever open a Kaggle notebook yourself, stop it at kaggle.com → your profile → **Active Events**.

**Settings you can change** (workflow → *Generate video* step → `env`)

| Setting | Default | Change it to… |
|---|---|---|
| `APEX_RENDER_WORKERS` | `auto` | `1` to render on one core (if you run out of memory) |
| `APEX_HTML_CONCURRENCY` | `auto` | `1` if HTML recording crashes |
| `APEX_X264_PRESET` | `veryfast` | `medium` for smaller, better-compressed files (slower) |

---

## 12. Problems and fixes

| What you see | What to do |
|---|---|
| Voice sounds robotic | Kaggle wasn't used — look for `[TTS] ✓ (GPU)`; if missing, see "Kaggle didn't connect" |
| Voice isn't my clone | Log shows `Chatterbox unavailable … using Kokoro` — check `voiceSample` path and that the Kaggle log says `chatterbox ready` |
| Images look low quality / not from Kaggle | Look for `Generating N image(s) on remote GPU`; if absent, Kaggle didn't connect |
| Kaggle didn't connect | The run continues with local fallbacks. Check the **Start Kaggle GPU server** step: is `🚀 Kaggle GPU kernel pushed` there? If not, re-check `KAGGLE_USERNAME` / `KAGGLE_KEY` (keep `KGAT_`) and phone verification |
| Slow Kaggle start | Kaggle queues GPUs when busy; it's usually 1–3 minutes |
| Words don't line up with the voice | Add `lyricsTiming: 'whisperx'` to that scene |
| Lyrics drift | Cut the song into one scene per verse/chorus; use the exact lyrics |
| Out of memory / render crashes | Set `APEX_RENDER_WORKERS` to `2` (or `1`) and `APEX_HTML_CONCURRENCY` to `1` |
| `git push` rejected (fetch first) | `git pull --rebase origin main && git push` |
| `Could not resolve host: github.com` | Your phone has no internet — retry |
| A scene is too short/long | Set `duration` (seconds) on the scene; otherwise it follows the voice |
| Image text is garbled | Use a `text` layer instead of text inside the AI image |
| Config error / blank run | Run `node -e "require('./config.mychannel.js')"` locally in Termux to catch typos |

When asking for help, send the failing step's log lines.

---

## 13. Cheat sheet

```bash
# run a video
gh workflow run "Generate Video" -f config=config.mychannel.js && gh run watch

# update the repo from a new zip
unset GITHUB_TOKEN; cd ~ && rm -rf apex_tmp && unzip -q "/storage/emulated/0/Download/ApexVUltraN.zip" -d apex_tmp \
 && cp -r apex_tmp/ApexVUltra1/. ApexVUltra1/ && rm -rf apex_tmp && cd ApexVUltra1 \
 && git add -A && git -c user.name="EdenMD" -c user.email="EdenMD@users.noreply.github.com" commit -m update ; \
 git pull --rebase origin main && git push

# secrets
gh secret set KAGGLE_USERNAME ; gh secret set KAGGLE_KEY ; gh secret list
```

| I want to… | Use |
|---|---|
| Narrate with AI images | Recipe A |
| Use my voice | `ttsEngine: 'chatterbox'` + `voiceSample` |
| Make a lyric video | Recipe D + `lyricsTiming: 'whisperx'` |
| Repeatable image | `seed` on the `ai-image` layer |
| Stick man story | Recipe C |
| Quieter music | lower `beat.vol` |
| Test everything | `config.ultra-test.js` / `config.kaggle-test.js` |
