# ApexVUltra — Internals (how it works)

> **Looking for how to *use* the engine?** Read [Using_ApexVUltra.md](Using_ApexVUltra.md).
> This page explains the machinery underneath — you rarely need it.

# Kaggle GPU + Parallel Render Pipeline

Complete reference for everything added on top of the original ApexV3 engine:
the remote Kaggle GPU server, Chatterbox voice cloning, parallel rendering,
guaranteed Kaggle shutdown, and the fixes found along the way.

> **Design rule:** every addition is opt-in and falls back to the original
> behaviour. With no GPU secrets set, the engine runs exactly as ApexV3 did.

---

## Contents

1. [Overview](#1-overview)
2. [Architecture](#2-architecture)
3. [Quick start](#3-quick-start)
4. [GitHub secrets](#4-github-secrets)
5. [Config reference](#5-config-reference)
6. [Environment variables](#6-environment-variables)
7. [The Kaggle GPU server](#7-the-kaggle-gpu-server)
8. [Parallel rendering](#8-parallel-rendering)
9. [Workflow, step by step](#9-workflow-step-by-step)
10. [Shutdown guarantees](#10-shutdown-guarantees)
11. [Fallback chains](#11-fallback-chains)
12. [Caching](#12-caching)
13. [Test configs](#13-test-configs)
14. [Troubleshooting](#14-troubleshooting)
15. [Known limits](#15-known-limits)
16. [File map](#16-file-map)
17. [Changelog (Ultra1 → Ultra12)](#17-changelog)
18. [Termux cheat sheet](#18-termux-cheat-sheet)

---

## 1. Overview

| Goal | What was built |
|---|---|
| Faster, better AI images | SDXL (Juggernaut XL v9 + Lightning 8-step LoRA) on Kaggle's GPUs instead of Pollinations |
| Faster / better voice | Kokoro on GPU; **Chatterbox** (expressive, voice cloning) on GPU |
| Precise word timing | faster-whisper aligner on GPU (replaces CPU WhisperX) |
| Faster rendering | Final render split across CPU cores (parallel worker processes) |
| Faster HTML capture | `html-record` layers recorded concurrently |
| Faster encoding | `veryfast` x264 preset, one join pass |
| Never waste Kaggle quota | Multi-layer automatic shutdown + account-wide session cancel |
| Never break the run | Every GPU feature falls back to the old local path |

Typical effect: a 15-minute video that took ~1 hour should drop to roughly
15–25 minutes (final render ~3–4× faster on a 4-core public-repo runner; GPU
phases ~10× faster than CPU).

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph GH["GitHub Actions runner (4 cores, public repo)"]
    W[Workflow] --> E[engine-ci.js]
    E --> P1[Render worker 1]
    E --> P2[Render worker 2]
    E --> P3[Render worker 3]
    E --> P4[Render worker 4]
    P1 & P2 & P3 & P4 --> J[ffmpeg join + audio mix]
  end
  subgraph KG["Kaggle notebook (2× T4)"]
    S[FastAPI server] --- I[SDXL ×2 GPUs]
    S --- K[Kokoro TTS]
    S --- C[Chatterbox TTS]
    S --- A[faster-whisper align]
    S --- T[Cloudflare tunnel]
  end
  W -- "kaggle kernels push" --> KG
  KG -- "tunnel URL via ntfy.sh" --> W
  E -- "HTTPS: /image /tts /chatterbox /align" --> T
  W -. "STOP via ntfy + /shutdown + cancel-all" .-> KG
```

**Data flow of one run**

1. Workflow starts a Kaggle notebook (auto mode) while the runner installs
   its own dependencies — the two run in parallel.
2. Kaggle brings its API + tunnel up in ~1 min and announces the URL on ntfy.sh;
   models keep loading in the background.
3. Engine Phase 0–1: images, TTS and word timing are requested from Kaggle
   (waiting per feature only if it is still loading).
4. As soon as all GPU work is done the engine tells Kaggle to stop.
5. Engine records HTML layers (concurrently), then renders frames in parallel
   worker processes, joins the clips and mixes the audio once.
6. Workflow uploads the video and cancels any Kaggle sessions left on the account.

---

## 3. Quick start

```bash
# Termux — first time (creates the repo)
cd ~ && unzip -q "/storage/emulated/0/Download/ApexVUltraN.zip" && cd ApexVUltra1 \
 && git init -q -b main && git add . \
 && git -c user.name="EdenMD" -c user.email="EdenMD@users.noreply.github.com" commit -qm "init" \
 && gh repo create ApexVUltra1 --public --source=. --push

# Add secrets (see §4), then run a test:
gh workflow run "Generate Video" -f config=config.kaggle-test.js
```

Updating from a newer zip: see [§18](#18-termux-cheat-sheet).

Use a **public** repo: GitHub gives public repos 4 vCPU / 16 GB, private repos
2 vCPU / 7 GB — parallel rendering scales with the core count.

---

## 4. GitHub secrets

| Secret | Needed for | Notes |
|---|---|---|
| `KAGGLE_USERNAME` | Auto mode | Your exact Kaggle username |
| `KAGGLE_KEY` | Auto mode | New-style token (`KGAT_…`, keep the prefix) or legacy key |
| `APEX_GPU_KEY`, `APEX_NTFY_TOPIC` | Manual mode only | Long random strings you also put in the Kaggle cell |
| `PEXELS_API_KEY`, `PIXABAY_API_KEY`, `UNSPLASH_ACCESS_KEY`, `GIPHY_API_KEY`, `SERPAPI_API_KEY`, `FREESOUND_API_KEY`, `POLLINATIONS_API_KEY` | Stock / media layers | Unchanged from ApexV3; skip any you don't use |

```bash
gh secret set KAGGLE_USERNAME
gh secret set KAGGLE_KEY
```

**Kaggle account requirements:** phone-verified (notebook internet access),
GPU quota remaining (~30 h/week).

### Two modes

| | Auto mode | Manual mode |
|---|---|---|
| Trigger | Secrets `KAGGLE_USERNAME` + `KAGGLE_KEY` | Secrets `APEX_GPU_KEY` + `APEX_NTFY_TOPIC` |
| Who starts Kaggle | Workflow (pushes notebook `apex-gpu-server`) | You paste `kaggle/apex_gpu_server.py` into one cell and run it |
| Early shutdown after GPU work | Yes | No (your session is yours) |
| Stop session at the end | Automatic | You stop it manually |

If neither is set → **local mode** (original ApexV3 behaviour).

### Token handling
The workflow detects the token style: `KGAT_*` is written only to
`~/.kaggle/access_token` + `KAGGLE_API_TOKEN`; anything else goes to legacy
`kaggle.json`. Keep the `KGAT_` prefix — it is part of the token.

---

## 5. Config reference

### 5.1 AI images (rendered by Kaggle SDXL when connected)

```js
{ type: 'ai-image', prompt: 'ancient city at golden hour',
  style: 'cinematic',            // cinematic documentary illustration anime realistic dark
                                 // bright news portrait aerial abstract retro fantasy scifi nature
  genWidth: 768, genHeight: 1344,// aspect ratio; server scales to ~1 megapixel
  seed: 42,                      // optional: repeatable image
  negative: 'text, watermark',   // optional: extra negative prompt
  steps: 8, guidanceScale: 6,    // optional (Lightning: steps capped at 12, CFG ignored)
  x:0, y:0, width:1080, height:1920, fit:'cover', kenBurns:'zoom-in' }
```
`model` is ignored on Kaggle (SDXL is always used); it still selects the
Pollinations model in fallback mode.

### 5.2 Voices

```js
// Kokoro (default) — voices like af_heart, am_adam, …
tts: { text: '...', voice: 'af_heart', emotion: 'excited', speed: 1.0 }

// Chatterbox — expressive; optional voice cloning
tts: { text: '...', engine: 'chatterbox',
       voiceSample: './voices/me.wav',   // path or URL; omit for default voice
       exaggeration: 0.5,                // 0.25 flat … 1.0 dramatic
       cfgWeight: 0.5,                   // lower = slower, more deliberate
       temperature: 0.8 }

// Defaults for every scene
defaults: { ttsEngine: 'chatterbox',
            chatterbox: { voiceSample: './voices/me.wav', exaggeration: 0.5, cfgWeight: 0.5 } }
```
Voice-sample tips: 10–20 s, one speaker, no music/echo. Any format works
(the server converts to mono WAV). Only clone voices you have permission to use.
Per-scene `tts.*` overrides `defaults.chatterbox.*`.

### 5.3 Word timing / lyric videos

```js
{ lyricsTiming: 'whisperx',          // or subtitleBurn: 'whisperx'; 'precise' also works
  audioSrc: './audio/verse1.mp3',    // your own song / voice (instead of tts)
  lyricsText: 'exact words sung',
  layers: [ { type: 'lyrics-line', position: 'middle', fontSize: 76,
              activeColor: '#ffdd00', doneColor: '#fff', pendingColor: 'rgba(255,255,255,.35)' } ] }
```
- Own narration or music: use `audioSrc` instead of `tts` — the file becomes the
  scene's audio and sets its duration.
- Best accuracy: one scene per verse/chorus; exact lyrics in `lyricsText`.
- Heavy instrumentation lowers accuracy (vocal isolation would help — not built).
- Alignment order: Kaggle GPU aligner → local WhisperX → syllable estimator.

### 5.4 Dynamic configs
`module.exports` may be an object, a function, or an **async function**. Code
runs before the engine starts (e.g. `config.kaggle-test.js` downloads and
converts the voice sample first). Notes:
- The workflow executes the config once early (to decide which Kaggle models to
  load) and the engine runs it again — side effects happen twice.
- If that early run fails (e.g. missing npm packages) Kaggle simply loads every
  model.
- Parallel render workers never re-run the config; they receive the resolved one.

---

## 6. Environment variables

Set in the workflow's *Generate video* step (delete a line to restore old behaviour).

| Variable | Default | Meaning |
|---|---|---|
| `APEX_GPU_URL` / `APEX_GPU_KEY` | — | Kaggle server URL/key (set automatically by the workflow) |
| `APEX_GPU_CONCURRENCY` | `4` | Parallel requests to the GPU server |
| `APEX_GPU_TIMEOUT_MS` | `95000` | Per-request timeout (tunnel cap ≈100 s) |
| `APEX_GPU_LOAD_WAIT_MS` | `600000` | Max wait for a model that is still loading |
| `APEX_CHATTERBOX_WAIT_MS` | `480000` | (legacy; Chatterbox now waits via the same mechanism) |
| `APEX_GPU_AUTO_SHUTDOWN` | `1` in auto mode | Engine stops Kaggle when GPU work is done |
| `APEX_X264_PRESET` | `veryfast` | Overrides config preset (`medium` = old) |
| `APEX_HTML_CONCURRENCY` | `auto` | HTML layers recorded at once (`1` = old; number forces) |
| `APEX_RENDER_WORKERS` | `auto` | Parallel render processes (`1` = old single process) |

`auto` = one per CPU core, capped by free RAM (~700 MB per Chrome, ~900 MB per
render worker).

---

## 7. The Kaggle GPU server

File: `kaggle/apex_gpu_server.py` (single script; also usable as one notebook cell).

### Startup (progressive)
1. Install packages with `uv` (falls back to pip) — Kaggle's old `torchao` is
   removed (breaks LoRA loading); Kokoro/Chatterbox install with
   `--ignore-requires-python --no-deps` (they run on Kaggle's Python 3.13 stack).
2. Start API + Cloudflare tunnel and **announce the URL** (~1 min).
3. Load models in background threads — *downloads in parallel, construction
   serialized* (see Troubleshooting §14.1).
4. `/health` reports `features` (ready) and `loading` (in progress); the engine
   waits per feature only when it needs it.

Only models the config needs are loaded (workflow scans the config:
`ai-image` → image, any `tts` → tts, `lyricsTiming/subtitleBurn whisperx` → align,
`engine: 'chatterbox'` → chatterbox).

### Endpoints (header `x-apex-key` required)

| Endpoint | Purpose |
|---|---|
| `GET /health` | `{ok, gpus, image_model, features, loading, lightning, uptime}` |
| `POST /tts` | Kokoro → WAV |
| `POST /chatterbox` + `GET /job/{id}` | Chatterbox as a background job (avoids tunnel timeout); optional base64 voice sample |
| `POST /image` | SDXL → PNG; one pipeline per GPU, queue-balanced |
| `POST /align` | Word timestamps (audio decoded via ffmpeg, then faster-whisper) |
| `POST /shutdown` | Stop the server |

### Models
| Feature | Model |
|---|---|
| Images | `RunDiffusion/Juggernaut-XL-v9` (fallback `stabilityai/stable-diffusion-xl-base-1.0`) + `ByteDance/SDXL-Lightning` 8-step LoRA, fp16-fix VAE |
| TTS | `hexgrad/Kokoro-82M` |
| Cloning TTS | Chatterbox (`ResembleAI/chatterbox`, MIT) |
| Alignment | faster-whisper `small` |

If the Lightning LoRA fails to load it runs full-step SDXL (≈25 steps, CFG 6).

### Image model quality (honest summary)
Strong: photoreal people, landscapes, cinematic and illustration styles
(~3–6 s per image on a T4). Weak: text inside images, many specific objects
in exact positions, hands occasionally. FLUX.1-schnell (Apache-2.0) follows
prompts better but is 5–10× slower; FLUX.1-dev is non-commercial.

---

## 8. Parallel rendering

### 8.1 HTML recording (`APEX_HTML_CONCURRENCY`)
All `html-record` layers from **all scenes** go into one queue; N browsers
record at once. Layers sharing the same source/frame folder run in sequence.
A single long layer still records in one browser.

### 8.2 Final render (`APEX_RENDER_WORKERS`)
Every non-HTML layer (stickman, props, weather, particles, text, charts, captions,
avatar, transitions) is drawn live per frame. Frames depend only on the frame
number, so the range can be split:

1. Main process finishes all preparation, then writes a snapshot
   (`work/segments/snapshot.json`: resolved config, timeline, captions,
   beats, amplitude envelopes).
2. Frame range is cut into N chunks, **snapped to scene starts** when one is
   within 35 % of the ideal cut.
3. Each chunk renders in its own Node process → silent H.264 segment
   (`work/segments/seg_00N.mp4`).
4. Segments are joined with a stream copy; audio (voice, source audio,
   background music, SFX) is mixed **once** over the whole video.

**Safety:** if a worker fails, or the config contains something that can't be
serialized (functions, Maps, class instances, Buffers), the engine logs the
reason and renders the original single-process way.

Short videos (< 2 s per worker) are not split.

---

## 9. Workflow, step by step

File: `.github/workflows/generate-video.yml` (triggers: push, manual dispatch with `config` input).

| # | Step | Purpose |
|---|---|---|
| 1 | Checkout, **Setup Python 3.12** | Kokoro 0.9.x needs Python < 3.13 |
| 2 | **Start Kaggle GPU server** | Detect needed models → install Kaggle CLI + `six` → write token → **cancel stale sessions** → push notebook |
| 3 | apt / pip / Node setup | Runs while Kaggle boots |
| 4 | Pillow; **local Kokoro/WhisperX only if no Kaggle** | `scripts/install-local-ai.sh` |
| 5 | **Connect to Kaggle** | Poll ntfy for URL (≤15 min), health-check; on error/timeout → STOP signal + local fallbacks |
| 6 | **Install local AI fallbacks** | Only if Kaggle was expected but unreachable |
| 7 | **Generate video** | `node engine-ci.js` |
| 8 | **Stop Kaggle GPU server (always)** | `/shutdown` + ntfy STOP |
| 9 | **Cancel all Kaggle sessions (always)** | `scripts/kaggle-stop-all.py` |
| 10 | Upload (5-platform fallback chain), debug logs on failure | Unchanged |

---

## 10. Shutdown guarantees

Kaggle is billed in GPU quota while running, so it is stopped by **independent layers**:

| Layer | Trigger |
|---|---|
| 1. Engine early stop | Right after TTS/images/alignment finish (before rendering) |
| 2. Engine exit hooks | Success, failure, `SIGINT/SIGTERM/SIGHUP`, uncaught exception |
| 3. Workflow stop step | `always()` — success, failure **and cancel**; `/shutdown` + ntfy `STOP` |
| 4. Account-wide cancel | `scripts/kaggle-stop-all.py` cancels every running/queued session (ApexV's and others) — never deletes |
| 5. Stale-session clear | Same script runs **before** pushing a new notebook |
| 6. Kernel `STOP` listener | Polls `ntfy.sh/<topic>-ctl` every 15 s (works without the tunnel; catches a STOP sent while installing) |
| 7. Idle timeout | 10 min without requests (auto mode) |
| 8. Hard cap | 75 min total (auto mode) |
| 9. Crash report | Server crash → ntfy `ERROR…` → workflow stops waiting, uses fallbacks |
| 10. Hard exit | `os._exit(0)` kills all threads so the session really ends |

Worst case if the GitHub runner itself dies: Kaggle stops after 10 idle minutes.

**Limits:** Kaggle's public API only exposes batch/API sessions. A notebook open
in the Kaggle editor is an interactive session the API can't see — stop it at
kaggle.com → profile → *Active Events*. In manual mode, stop the session yourself.
The cancel RPC name differs between Kaggle library versions; the script tries
the CLI, then the SDK, and logs `✓ cancel requested` / `✗ could not cancel`.

---

## 11. Fallback chains

| Feature | Order |
|---|---|
| Images | Kaggle SDXL → local `generate_images.py` (Pollinations) → generated placeholder PNG |
| TTS (Kokoro scenes) | Kaggle Kokoro → local Kokoro (verified import) → espeak-ng |
| TTS (`engine:'chatterbox'`) | Kaggle Chatterbox → Kaggle Kokoro → local Kokoro → espeak-ng |
| Word timing | Kaggle aligner → local WhisperX → syllable estimator |
| Render | Parallel workers → single process |
| HTML recording | Concurrent → sequential (`APEX_HTML_CONCURRENCY=1`) |
| GPU server | 5 consecutive request failures → remote disabled for the rest of the run |

---

## 12. Caching

- **AI images** are content-addressed: `s<scene>_l<layer>_<hash>.png`, where the
  hash covers prompt, style, model, size, seed, negative, steps, guidance **and
  the backend** (remote GPU vs local). Changing any of them regenerates;
  fallback images are never reused for Kaggle. (Previously images were keyed by
  slot only and a cached fallback image was silently reused.)
- **TTS requests** are memoized in-process by (text, voice, speed) / (text, sample, options).
- **Kokoro `.ready` flag** is verified by importing `numpy, soundfile, kokoro`
  before trusting it.
- Workflow caches (apt, pip, HF weights, `work/*`) unchanged apart from a
  Python-3.12 pip cache key.
- Kaggle model files are **not** cached between runs: they download in ~30–40 s
  each, so a dataset cache would save under a minute (can be added if needed).

---

## 13. Test configs

| File | Tests |
|---|---|
| `config.kaggle-test.js` | Kaggle only: 2 AI images, Chatterbox default voice, Chatterbox cloned voice (sample downloaded + converted by the config itself), GPU word timing, Kokoro baseline |
| `config.ultra-test.js` | Whole engine, no secrets needed: stickmen, props, weather, particles, charts, chat cards, avatar, waveform, AI image, word timing, HTML recording (plain + audio-synced), beat, transitions, Chatterbox scene |
| `config.lyrics-example.js` | Template: own audio + exact lyrics + GPU word timing |
| `config.test-all.js`, `configexample.js`, `config.minimal.js` | Original ApexV3 examples |

Run: `gh workflow run "Generate Video" -f config=<file>`

**Log lines proving each feature works**

```
🧠 Kaggle will load: image,tts,align,chatterbox      (workflow)
✅ GPU server online: https://…trycloudflare.com      (workflow)
[GPU] Remote GPU server online … GPUs: 2              (engine)
[ImageGen] Generating N image(s) on remote GPU
[TTS] ✓ (Chatterbox) …    /    [TTS] ✓ (GPU) …  (Kokoro)
[SubBurn] ✓ (GPU) aligned N words
[GPU] Shutting down Kaggle GPU server (GPU work finished)
[Engine] Parallel render: 4 workers → 0-…, …
[kaggle-stop-all] ✓ no running or queued Kaggle sessions
```
Kaggle log lines are timestamped: `[  95.2s] ✓ image ready`.

---

## 14. Troubleshooting

Every problem below was hit and fixed during development.

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 1 | Kaggle: `weight_norm: v_in is on meta` (Kokoro) / `Cannot copy out of meta tensor` (Chatterbox) | Parallel loading: diffusers' meta-device context patches PyTorch globally | Downloads parallel, **construction serialized** under `BUILD_LOCK` |
| 2 | `/align` HTTP 500, `open() got an unexpected keyword argument 'metadata_errors'` | faster-whisper's PyAV call incompatible with Kaggle's `av` | Server decodes audio with ffmpeg and passes a NumPy array |
| 3 | `ImportError: incompatible version of torchao` when loading LoRA | Kaggle ships torchao 0.10, new peft needs ≥ 0.16 | `pip uninstall torchao` (not used) |
| 4 | `No matching distribution found for kokoro>=0.9.4` (GitHub **and** Kaggle) | Runner/Kaggle Python ≥ 3.13; Kokoro declares < 3.13 | GitHub: `setup-python 3.12`. Kaggle: `--ignore-requires-python --no-deps` |
| 5 | `ModuleNotFoundError: No module named 'six'` | New kaggle CLI lacks the dependency | `pip install kaggle six` |
| 6 | `Authentication required to call the Kaggle API` | New CLI wants `KAGGLE_API_TOKEN` / `access_token`, not user+key | Token written in the matching format (`KGAT_` detected) |
| 7 | Images never came from Kaggle (`All images cached — skipping Python`) | Slot-keyed image cache reused fallback images | Content-addressed filenames |
| 8 | `No module named 'numpy'` → espeak voice | `.ready` flag restored from cache while pip install skipped in GPU mode | Verify imports; reinstall if missing |
| 9 | Kaggle "connect" took ~10 min | Likely previous notebook still holding the GPU slot (idle timer) | Cancel stale sessions before push; early shutdown |
| 10 | `Could not resolve host: github.com` on push | Phone offline | Retry; commit is kept locally |
| 11 | `rejected (fetch first)` on push | Remote has a commit you lack | `git pull --rebase origin main` then push |
| 12 | Chatterbox: "unavailable for this scene — using Kokoro" | Chatterbox failed to load (see #1) or still loading past the wait limit | Fixed by #1; raise `APEX_GPU_LOAD_WAIT_MS` |
| 13 | `.aac` voice sample not used | Loader may not read AAC | Server (and the test config) convert to mono WAV |

If everything on Kaggle fails the server announces `ERROR: …`; the workflow
stops waiting, installs local Kokoro/WhisperX and continues.

---

## 15. Known limits

- Parallel render speed-up depends on cores (≈3–4× on 4, ≈2× on 2).
- A single long `html-record` layer is recorded by one browser.
- Kaggle: ~30 GPU h/week, 12 h session cap, phone verification required, T4×2
  not guaranteed (a P100 gives one GPU — handled).
- Quick tunnels time out requests at ~100 s (Chatterbox uses background jobs).
- Chatterbox is several times slower than Kokoro and favours one voice (or a clone).
- Kokoro/Chatterbox on Kaggle run with `--no-deps` on Python 3.13; a future
  Kaggle image update may need the install line adjusted (failures degrade to fallbacks).
- Voice cloning: only with permission.
- The Kaggle cancel-session API is not officially stable (see §10).

---

## 16. File map

```
.github/workflows/generate-video.yml   workflow (Kaggle lifecycle, Python 3.12, stop/cancel steps)
engine-ci.js                           parallel render (renderFrame / renderParallel / workerMain),
                                       Chatterbox options, GPU early shutdown, exit hooks
src/gpu-remote.js                      client for the Kaggle server (tts, chatterbox, image, align,
                                       progressive feature waiting, shutdown)
src/tts-kokoro.js                      remote TTS + prefetch, verified local Kokoro
src/image-gen.js                       remote image generation, content-addressed cache
src/subtitle-burn.js                   remote word alignment
src/html-record.js                     concurrent HTML recording pool
src/encoder.js                         `videoOnly` segments + `videoConcatList` final pass, preset env
kaggle/apex_gpu_server.py              the Kaggle server (single cell / script)
kaggle/README.md                       short Kaggle setup notes
scripts/install-local-ai.sh            local Kokoro (+ WhisperX) install
scripts/kaggle-stop-all.py             cancel every running Kaggle session
voices/README.md, audio/README.md      where to put samples / songs
config.kaggle-test.js, config.ultra-test.js, config.lyrics-example.js   test + template configs
documentations/Ultra_Internals.md                  this document (how it works)
documentations/Using_ApexVUltra.md                how to use the engine
config.template.js                                starter config
```

---

## 17. Changelog

| Zip | Change |
|---|---|
| Ultra1 | First push of the repo (ApexV3 + GPU client, Kaggle server, parallel HTML, `veryfast` preset, test config) |
| Ultra2 | Zip naming convention; config included |
| Ultra3 | Fix `six` missing for Kaggle CLI |
| Ultra4 | Kaggle token auth: new + legacy formats |
| Ultra5 | `KGAT_` tokens use only `KAGGLE_API_TOKEN` / `access_token` |
| Ultra6 | Fix torchao/LoRA crash and Kokoro on Kaggle Python 3.13; each model loads independently; crash → ntfy `ERROR`; Python 3.12 on GitHub; skip local installs when Kaggle is on |
| Ultra7 | Chatterbox + voice cloning; lyric-video template; `voices/`, `audio/` |
| Ultra8 | Progressive parallel loading, `uv`, load only needed models, per-feature waiting |
| Ultra9 | Multi-layer Kaggle shutdown (early stop, ntfy STOP, idle, hard cap, exit hooks) |
| Ultra10 | Account-wide cancel of all Kaggle sessions |
| Ultra11 | Server converts voice samples to WAV; `config.kaggle-test.js` |
| (config) | `config.kaggle-test.js` converts the sample itself (async config) |
| Ultra12 | Serialized model construction (meta-tensor fix), ffmpeg audio decode for `/align`, content-addressed image cache, verified local Kokoro, stale-session cancel before push |

Earlier in the project: scene-parallel **final render** (worker processes + stream-copy
join), HTML-record concurrency, `APEX_X264_PRESET`, GPU client with graceful fallback.

---

## 18. Termux cheat sheet

```bash
# Update the repo from a new zip (adjust the number)
unset GITHUB_TOKEN; cd ~ && rm -rf apex_tmp \
 && unzip -q "/storage/emulated/0/Download/ApexVUltraN.zip" -d apex_tmp \
 && cp -r apex_tmp/ApexVUltra1/. ApexVUltra1/ && rm -rf apex_tmp && cd ApexVUltra1 \
 && git add -A && git -c user.name="EdenMD" -c user.email="EdenMD@users.noreply.github.com" commit -m "update" \
 && git pull --rebase origin main && git push

# Run a config
gh workflow run "Generate Video" -f config=config.kaggle-test.js
gh run watch                       # follow the latest run
gh run list --limit 5

# Secrets
gh secret set KAGGLE_USERNAME ; gh secret set KAGGLE_KEY
gh secret list

# Push rejected (fetch first)
git pull --rebase origin main && git push
# …rebase conflict, keep my files:
git rebase --abort; git pull --rebase -X theirs origin main && git push
```
