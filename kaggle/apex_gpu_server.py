# ═══════════════════════════════════════════════════════════════════════════
#  APEX GPU SERVER — Kaggle single cell
#  SDXL (Juggernaut XL + Lightning) · Kokoro TTS · Chatterbox (voice cloning)
#  · faster-whisper word timing — exposed via a Cloudflare quick tunnel.
#
#  Kaggle: Accelerator = GPU T4 x2, Internet = ON.
#  Manual mode: paste this whole file into ONE cell and run it.
#  Auto mode:   GitHub pushes this file as a kernel and fills the placeholders.
#
#  Startup is FAST + PROGRESSIVE: the API + tunnel come up first (~1 min),
#  then every model loads in parallel in the background. /health lists
#  what is ready ("features") and what is still loading ("loading"), and
#  GitHub waits per feature only when it actually needs it.
# ═══════════════════════════════════════════════════════════════════════════

# ── Settings ────────────────────────────────────────────────────────────────
API_KEY        = "__APEX_GPU_KEY__"      # = GitHub secret APEX_GPU_KEY (manual mode)
NTFY_TOPIC     = "__APEX_NTFY_TOPIC__"   # = GitHub secret APEX_NTFY_TOPIC ("" = just print URL)
NEED           = "__APEX_NEED__"         # auto mode: which models the config uses
IMAGE_MODEL    = "RunDiffusion/Juggernaut-XL-v9"
FALLBACK_MODEL = "stabilityai/stable-diffusion-xl-base-1.0"
LIGHTNING_LORA = ("ByteDance/SDXL-Lightning", "sdxl_lightning_8step_lora.safetensors")
DEFAULT_STEPS  = 8
WHISPER_MODEL  = "small"
IDLE_MINUTES   = 30          # stop after this long with no requests
MAX_RUNTIME_MIN = 120         # hard cap no matter what (auto mode sets 75)
PORT           = 8000

# Manual mode loads everything; auto mode loads only what the config needs.
if NEED.startswith("__"):
    NEED = "image,tts,align,chatterbox"
NEED = set(x.strip() for x in NEED.split(",") if x.strip())

import subprocess, sys, os, threading, time
T0 = time.time()
def log(msg): print(f"[{time.time() - T0:6.1f}s] {msg}", flush=True)
def sh(cmd):  return subprocess.run(cmd, shell=True, check=False).returncode

# ── Install (uv is ~10x faster than pip) ────────────────────────────────────
os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "1"      # multi-connection model downloads
os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

def _cloudflared():
    if not os.path.exists("/kaggle/working/cloudflared"):
        sh("wget -q -O /kaggle/working/cloudflared "
           "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 "
           "&& chmod +x /kaggle/working/cloudflared")
_cf = threading.Thread(target=_cloudflared); _cf.start()
_apt = threading.Thread(target=lambda: sh("apt-get -qq update >/dev/null 2>&1; apt-get -qq install -y espeak-ng >/dev/null 2>&1"))
if NEED & {"tts"}: _apt.start()

sh(f"{sys.executable} -m pip install -q uv")
UV = f"{sys.executable} -m uv pip install --system -q"
# Kaggle ships torchao 0.10, which new peft rejects when loading LoRAs. Not needed here.
sh(f"{sys.executable} -m pip uninstall -y -q torchao")
pkgs = "fastapi uvicorn soundfile hf_transfer"
if NEED & {"image"}:     pkgs += " diffusers transformers accelerate peft safetensors"
if NEED & {"align"}:     pkgs += " faster-whisper"
if NEED & {"tts"}:       pkgs += " loguru addict regex num2words spacy phonemizer-fork espeakng-loader"
if NEED & {"chatterbox"}: pkgs += " librosa s3tokenizer resemble-perth conformer omegaconf pykakasi"
if sh(f"{UV} {pkgs}") != 0:                       # uv unavailable → plain pip
    UV = f"{sys.executable} -m pip install -q"
    sh(f"{UV} {pkgs}")
# kokoro/misaki/chatterbox declare Python <3.13 and pin old torch — they run
# fine on Kaggle's 3.13 stack, so install without deps / version checks.
nodeps = []
if NEED & {"tts"}:        nodeps += ["'kokoro>=0.9.4'", "'misaki>=0.9.4'"]
if NEED & {"chatterbox"}: nodeps += ["chatterbox-tts"]
if nodeps:
    sh(f"{sys.executable} -m pip install -q --ignore-requires-python --no-deps {' '.join(nodeps)}")
log("packages installed")

import io, re, json, base64, queue, secrets, tempfile, urllib.request, traceback, hashlib
import numpy as np, soundfile as sf, torch

FEATURES, LOADING = [], set()

def announce(msg):
    if NTFY_TOPIC:
        try:
            urllib.request.urlopen(urllib.request.Request(
                f"https://ntfy.sh/{NTFY_TOPIC}", data=msg.encode(), method="POST"), timeout=15)
        except Exception as e:
            log(f"ntfy announce failed: {e}")

_hook = sys.excepthook
def _crash(t, v, tb):
    announce(f"ERROR: Kaggle server crashed: {t.__name__}: {str(v)[:200]}")
    _hook(t, v, tb)
sys.excepthook = _crash

if API_KEY.startswith("__"):
    API_KEY = secrets.token_urlsafe(24)
    print("⚠ No API_KEY set — generated one for this session:", API_KEY)
if NTFY_TOPIC.startswith("__"):
    NTFY_TOPIC = ""

N_GPU = torch.cuda.device_count()
log(f"GPUs: {N_GPU} → {[torch.cuda.get_device_name(i) for i in range(N_GPU)]}")
if N_GPU == 0:
    announce("ERROR: no GPU on Kaggle — set Accelerator to GPU T4 x2")
    raise SystemExit("No GPU")

def loader(name):
    """Run a model loader in the background; add `name` to FEATURES on success."""
    def deco(fn):
        def run():
            LOADING.add(name)
            try:
                if fn() is not False:
                    FEATURES.append(name); log(f"✓ {name} ready")
            except Exception:
                log(f"⚠ {name} failed — GitHub will use its local fallback"); traceback.print_exc()
            finally:
                LOADING.discard(name)
        return run
    return deco

# Why a lock: diffusers/transformers build models inside accelerate's
# "empty weights" (meta-device) context, which patches torch.nn.Module GLOBALLY.
# If Kokoro or Chatterbox are constructed in another thread at the same time they
# end up with meta tensors ("v_in is on meta" / "Cannot copy out of meta tensor").
# So: DOWNLOADS run in parallel, model CONSTRUCTION runs one at a time.
BUILD_LOCK = threading.Lock()

def prefetch(repo_id, **kw):
    """Download-only (no model construction) — safe to run in parallel."""
    try:
        from huggingface_hub import snapshot_download
        snapshot_download(repo_id, **kw)
    except Exception as e:
        log(f"prefetch {repo_id}: {str(e)[:120]}")

# ── SDXL: one pipeline per GPU, both GPUs load in parallel ─────────────────
pipes, LIGHTNING, IMG = queue.Queue(), {"on": True}, {"model": IMAGE_MODEL}

def load_sdxl(model_id, device):
    from diffusers import StableDiffusionXLPipeline, AutoencoderKL, EulerDiscreteScheduler
    from huggingface_hub import hf_hub_download
    vae = AutoencoderKL.from_pretrained("madebyollin/sdxl-vae-fp16-fix", torch_dtype=torch.float16)
    try:
        pipe = StableDiffusionXLPipeline.from_pretrained(model_id, vae=vae, torch_dtype=torch.float16,
                                                         variant="fp16", use_safetensors=True)
    except Exception:
        pipe = StableDiffusionXLPipeline.from_pretrained(model_id, vae=vae, torch_dtype=torch.float16,
                                                         use_safetensors=True)
    if LIGHTNING["on"]:
        try:
            pipe.load_lora_weights(hf_hub_download(*LIGHTNING_LORA))
            pipe.fuse_lora()
            pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
        except Exception as e:
            log(f"⚠ Lightning LoRA failed ({e}) — running full-step SDXL")
            LIGHTNING["on"] = False
            try: pipe.unload_lora_weights()
            except Exception: pass
    pipe.set_progress_bar_config(disable=True)
    return pipe.to(device)

@loader("image")
def _load_images():
    from diffusers import StableDiffusionXLPipeline
    # Parallel download of everything SDXL needs (no construction yet)
    for mid in dict.fromkeys([IMG["model"], FALLBACK_MODEL]):
        try:
            StableDiffusionXLPipeline.download(mid, variant="fp16"); break
        except Exception:
            try: StableDiffusionXLPipeline.download(mid); break
            except Exception as e: log(f"download {mid}: {str(e)[:120]}")
    prefetch("madebyollin/sdxl-vae-fp16-fix")
    prefetch(LIGHTNING_LORA[0], allow_patterns=[LIGHTNING_LORA[1]])

    def one(i):
        for mid in dict.fromkeys([IMG["model"], FALLBACK_MODEL]):
            try:
                with BUILD_LOCK:
                    pipe = load_sdxl(mid, f"cuda:{i}")
                pipes.put((i, pipe)); IMG["model"] = mid
                log(f"SDXL {mid} on cuda:{i} (lightning={LIGHTNING['on']})"); return
            except Exception as e:
                log(f"⚠ {mid} failed on cuda:{i}: {e}")
    one(0)
    if pipes.empty(): return False
    if N_GPU > 1:
        threading.Thread(target=one, args=(1,), daemon=True).start()   # 2nd GPU joins when ready

# ── Kokoro ──────────────────────────────────────────────────────────────────
_kokoro, _kokoro_lock = {}, threading.Lock()
def kokoro_for(lang):
    from kokoro import KPipeline
    with _kokoro_lock:
        if lang not in _kokoro:
            try:    _kokoro[lang] = KPipeline(lang_code=lang, device="cuda:0")
            except TypeError: _kokoro[lang] = KPipeline(lang_code=lang)
        return _kokoro[lang]

@loader("tts")
def _load_kokoro():
    prefetch("hexgrad/Kokoro-82M")
    _apt.join() if _apt.is_alive() else None
    with BUILD_LOCK:
        kokoro_for("a")

# ── faster-whisper ──────────────────────────────────────────────────────────
W = {"model": None}; whisper_lock = threading.Lock()
@loader("align")
def _load_whisper():
    from faster_whisper import WhisperModel
    try:
        W["model"] = WhisperModel(WHISPER_MODEL, device="cuda", device_index=N_GPU - 1, compute_type="float16")
    except Exception as e:
        log(f"⚠ whisper GPU failed, using CPU: {e}")
        W["model"] = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")

# ── Chatterbox ──────────────────────────────────────────────────────────────
CB = {"model": None, "lock": threading.Lock(), "prompts": {}}
JOBS = {}
@loader("chatterbox")
def _load_chatterbox():
    from chatterbox.tts import ChatterboxTTS
    prefetch("ResembleAI/chatterbox")
    with BUILD_LOCK:
        CB["model"] = ChatterboxTTS.from_pretrained(device=f"cuda:{N_GPU - 1}")

def _split_sentences(text, limit=280):
    parts, cur = [], ""
    for sent in re.split(r"(?<=[.!?])\s+", text.strip()):
        if len(cur) + len(sent) + 1 > limit and cur:
            parts.append(cur); cur = sent
        else:
            cur = (cur + " " + sent).strip()
    if cur: parts.append(cur)
    return parts or [text]

def _run_chatterbox(job_id, b):
    try:
        prompt_path = None
        if b.get("sample_b64"):
            raw = base64.b64decode(b["sample_b64"])
            key = hashlib.sha1(raw).hexdigest()
            if key not in CB["prompts"]:
                src = f"/kaggle/working/voice_{key}{b.get('sample_ext') or '.wav'}"
                open(src, "wb").write(raw)
                # Normalise any format (aac/mp3/m4a/ogg…) to clean mono WAV for cloning
                path = f"/kaggle/working/voice_{key}_ref.wav"
                if sh(f"ffmpeg -loglevel error -y -i '{src}' -ac 1 -ar 24000 -t 30 '{path}'") != 0:
                    path = src
                CB["prompts"][key] = path
            prompt_path = CB["prompts"][key]
        chunks = []
        with CB["lock"]:
            m = CB["model"]
            for part in _split_sentences(b["text"]):
                wav = m.generate(part, audio_prompt_path=prompt_path,
                                 exaggeration=float(b.get("exaggeration", 0.5)),
                                 cfg_weight=float(b.get("cfgWeight", 0.5)),
                                 temperature=float(b.get("temperature", 0.8)))
                chunks.append(wav.detach().cpu().numpy().squeeze().astype(np.float32))
                chunks.append(np.zeros(int(m.sr * 0.12), np.float32))
            sr = m.sr
        buf = io.BytesIO(); sf.write(buf, np.concatenate(chunks), sr, format="WAV")
        JOBS[job_id] = {"status": "done", "wav": buf.getvalue()}
    except Exception as e:
        traceback.print_exc()
        JOBS[job_id] = {"status": "error", "err": str(e)[:300]}

# ── API ─────────────────────────────────────────────────────────────────────
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool
import uvicorn

app = FastAPI()
state = {"last": time.time(), "stop": False}
NEG = "lowres, blurry, bad anatomy, deformed, extra fingers, watermark, text, logo, jpeg artifacts"

def check(req: Request, feature=None):
    state["last"] = time.time()
    if req.headers.get("x-apex-key") != API_KEY:
        raise HTTPException(401, "bad key")
    if feature and feature not in FEATURES:
        raise HTTPException(503, f"{feature} not ready")

def sdxl_size(w, h):
    w, h = max(int(w or 1024), 64), max(int(h or 1024), 64)
    s = (1024 * 1024 / (w * h)) ** 0.5
    w, h = int(w * s) // 64 * 64, int(h * s) // 64 * 64
    return max(512, min(w, 1536)), max(512, min(h, 1536))

@app.get("/health")
def health(req: Request):
    check(req)
    return {"ok": True, "gpus": N_GPU, "image_model": IMG["model"], "features": FEATURES,
            "loading": sorted(LOADING), "lightning": LIGHTNING["on"], "uptime": round(time.time() - T0)}

@app.post("/tts")
async def tts(req: Request):
    check(req, "tts"); b = await req.json()
    text, voice = b["text"], b.get("voice") or "af_heart"
    speed = float(b.get("speed") or 1.0)
    lang = voice[0] if voice[0] in "abjzefhip" else "a"
    def run():
        chunks = []
        for _, _, audio in kokoro_for(lang)(text, voice=voice, speed=speed, split_pattern=None):
            if audio is None: continue
            arr = audio.detach().cpu().numpy() if hasattr(audio, "detach") else np.asarray(audio)
            arr = np.squeeze(arr).astype(np.float32)
            if arr.size: chunks.append(arr)
        buf = io.BytesIO()
        sf.write(buf, np.concatenate(chunks) if chunks else np.zeros(12000, np.float32), 24000, format="WAV")
        return buf.getvalue()
    return Response(await run_in_threadpool(run), media_type="audio/wav")

@app.post("/image")
async def image(req: Request):
    check(req, "image"); b = await req.json()
    prompt = ", ".join(x.strip(" ,") for x in [b.get("stylePrefix"), b.get("prompt"), b.get("animeStyle")] if x)
    w, h = sdxl_size(b.get("width"), b.get("height"))
    if LIGHTNING["on"]:
        steps, cfg = min(int(b.get("steps") or DEFAULT_STEPS), 12), 0.0
    else:
        steps, cfg = max(int(b.get("steps") or 25), 20), float(b.get("guidanceScale") or 6.0)
    seed = b.get("seed")
    def run():
        gpu, pipe = pipes.get()
        try:
            g = torch.Generator(f"cuda:{gpu}").manual_seed(int(seed)) if seed is not None else None
            img = pipe(prompt=prompt, negative_prompt=b.get("negative") or NEG, width=w, height=h,
                       num_inference_steps=steps, guidance_scale=cfg, generator=g).images[0]
            buf = io.BytesIO(); img.save(buf, "PNG"); return buf.getvalue()
        finally:
            pipes.put((gpu, pipe))
    return Response(await run_in_threadpool(run), media_type="image/png")

def decode_16k(raw: bytes):
    """Bytes → mono float32 @16 kHz. Bypasses faster-whisper's PyAV decoder,
    which crashes on Kaggle's av version (unexpected kwarg 'metadata_errors')."""
    with tempfile.NamedTemporaryFile(suffix=".bin") as f:
        f.write(raw); f.flush()
        r = subprocess.run(["ffmpeg", "-loglevel", "error", "-i", f.name, "-f", "f32le",
                            "-ac", "1", "-ar", "16000", "-"], capture_output=True)
        if r.returncode == 0 and r.stdout:
            return np.frombuffer(r.stdout, dtype=np.float32)
        data, sr = sf.read(f.name, dtype="float32", always_2d=True)       # fallback
        mono = data.mean(axis=1)
        if sr != 16000:
            mono = np.interp(np.linspace(0, len(mono), int(len(mono) * 16000 / sr), endpoint=False),
                             np.arange(len(mono)), mono).astype(np.float32)
        return mono

@app.post("/align")
async def align(req: Request):
    check(req, "align"); b = await req.json()
    raw = base64.b64decode(b["audio_b64"])
    def run():
        audio = decode_16k(raw)
        with whisper_lock:
            segs, _ = W["model"].transcribe(audio, language="en", word_timestamps=True,
                                            initial_prompt=(b.get("text") or "")[:400])
            return [{"word": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)}
                    for s in segs for w in (s.words or []) if w.word.strip()]
    return {"words": await run_in_threadpool(run)}

@app.post("/chatterbox")
async def chatterbox(req: Request):
    check(req, "chatterbox"); b = await req.json()
    job_id = secrets.token_hex(8)
    JOBS[job_id] = {"status": "pending"}
    threading.Thread(target=_run_chatterbox, args=(job_id, b), daemon=True).start()
    return {"id": job_id}

@app.get("/job/{job_id}")
def job(job_id: str, req: Request):
    check(req)
    j = JOBS.get(job_id)
    if not j: raise HTTPException(404, "no such job")
    if j["status"] == "pending": return Response(status_code=202)
    if j["status"] == "error":   raise HTTPException(500, j["err"])
    JOBS.pop(job_id, None)
    return Response(j["wav"], media_type="audio/wav")

@app.post("/shutdown")
def shutdown(req: Request):
    check(req); state["stop"] = True
    return {"ok": True}

# ── Start loaders, server and tunnel all at once ───────────────────────────
for name, fn in [("image", _load_images), ("tts", _load_kokoro),
                 ("align", _load_whisper), ("chatterbox", _load_chatterbox)]:
    if name in NEED:
        LOADING.add(name)
        threading.Thread(target=fn, daemon=True).start()

server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning"))
threading.Thread(target=server.run, daemon=True).start()
_cf.join()

import re as _re
tunnel = subprocess.Popen(["/kaggle/working/cloudflared", "tunnel", "--no-autoupdate",
                           "--url", f"http://127.0.0.1:{PORT}"],
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
url = None
for line in tunnel.stdout:
    m = _re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
    if m: url = m.group(0); break
threading.Thread(target=lambda: [None for _ in tunnel.stdout], daemon=True).start()

print("\n" + "═" * 60)
log("✅ APEX GPU server online (models keep loading in the background)")
print("APEX_GPU_URL =", url)
print("APEX_GPU_KEY =", API_KEY)
print("═" * 60, flush=True)
announce(url if url else "ERROR: cloudflared tunnel did not start")

# ── Stop signal from GitHub via ntfy (works even if the tunnel is broken) ──
def _watch_stop():
    if not NTFY_TOPIC: return
    since = int(T0) - 5          # also catches a STOP sent while we were still installing
    while not state["stop"]:
        try:
            with urllib.request.urlopen(f"https://ntfy.sh/{NTFY_TOPIC}-ctl/json?poll=1&since={since}", timeout=20) as r:
                for line in r.read().decode().splitlines():
                    if '"STOP"' in line:
                        log("STOP received from GitHub"); state["stop"] = True
        except Exception:
            pass
        time.sleep(15)
threading.Thread(target=_watch_stop, daemon=True).start()

# ── Keep alive until: /shutdown · STOP signal · idle · hard runtime cap ────
state["last"] = time.time()
reported = False
try:
    while not state["stop"]:
        if not reported and not LOADING:
            reported = True
            log(f"All loaders finished. Ready: {FEATURES}")
            if not FEATURES:
                announce("ERROR: nothing loaded on Kaggle — see notebook log"); break
        if time.time() - state["last"] > IDLE_MINUTES * 60:
            log("Idle timeout"); break
        if time.time() - T0 > MAX_RUNTIME_MIN * 60:
            log("Max runtime reached"); break
        time.sleep(5)
finally:
    log("Stopping — releasing GPU.")
    try: tunnel.terminate()
    except Exception: pass
    server.should_exit = True
    sys.stdout.flush()
    # Hard exit: kills every background thread so the Kaggle session ends now
    # (in an interactive notebook, also stop the session to free the GPU).
    os._exit(0)
