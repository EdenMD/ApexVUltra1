# Remote GPU (Kaggle) — optional

Everything here is opt-in. With no GPU secrets set, the engine runs exactly as before.
If the GPU server is unreachable or a request fails, each feature falls back to its
old local path automatically (Kokoro CPU → espeak, Pollinations, local WhisperX → estimator).

## What runs on the GPU
- `/tts`   Kokoro TTS (all scenes in parallel, started at engine boot)
- `/image` SDXL (Juggernaut XL v9 + SDXL-Lightning 8-step), one pipeline per GPU
- `/align` faster-whisper word timestamps (replaces CPU WhisperX)
- `/chatterbox` Chatterbox TTS (more human, emotion control, voice cloning). Loads in the
  background a few minutes after the server is up. Per scene: `tts: { engine: 'chatterbox',
  voiceSample: './voices/me.wav', exaggeration: 0.5, cfgWeight: 0.5 }`. Falls back to Kokoro
  if unavailable. See voices/README.md.

## Setup — Manual mode (you start the cell)
1. Kaggle notebook → Accelerator **GPU T4 x2**, Internet **ON** (phone-verified account).
2. Paste `apex_gpu_server.py` into one cell. Set `API_KEY` and `NTFY_TOPIC`
   (any long random strings). Run it; wait for "APEX GPU server ready" (~5–8 min first time).
3. GitHub → Settings → Secrets: `APEX_GPU_KEY` = your API_KEY, `APEX_NTFY_TOPIC` = your topic.
4. Run the workflow. It finds the server URL via ntfy and uses it.
   The server stops itself after 30 idle minutes — stop the Kaggle session too, to save GPU quota.

## Setup — Auto mode (GitHub starts Kaggle)
1. Kaggle → Settings → API → Create token. GitHub secrets: `KAGGLE_USERNAME`, `KAGGLE_KEY`.
2. Each workflow run pushes this script as a private GPU kernel, waits for it, and shuts it down at the end.
   Note: the API may give you a P100 (1 GPU) instead of T4 x2 — the server handles both.

## Speed knobs (set in the workflow's Generate step env)
- `APEX_X264_PRESET=veryfast` — faster encode (overrides config preset; delete line to restore)
- `APEX_HTML_CONCURRENCY=auto` — record as many html-record layers at once as CPU cores and free RAM allow (a number forces it; 1 = old behaviour)
- `APEX_RENDER_WORKERS=auto` — the final render (every native layer: stickman, particles, text,
  captions, transitions…) is split into chunks snapped to scene starts, rendered in parallel Node
  processes, joined with a stream copy, and the audio is mixed once over the whole video.
  1 = old single-process render. If anything goes wrong (e.g. a config containing functions),
  it logs why and falls back to the single-process render automatically.
- `APEX_GPU_CONCURRENCY=4` — parallel requests to the GPU server

## Config tips
- `ai-image` layers keep working unchanged; `model` is ignored remotely (SDXL is used),
  `genWidth/genHeight` set the aspect ratio (scaled to ~1 MP), `steps` capped at 12.
- Optional new field: `seed` on an ai-image layer for repeatable images.
