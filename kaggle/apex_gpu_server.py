# ═══════════════════════════════════════════════════════════════════════════
#  APEX GPU SERVER — Kaggle single cell
#  Kokoro TTS + SDXL (Juggernaut XL + Lightning 8-step) + faster-whisper
#  Exposed through a Cloudflare quick tunnel so GitHub Actions can call it.
#
#  Kaggle settings: Accelerator = GPU T4 x2, Internet = ON.
#  Manual mode: paste this whole file into ONE cell and run it.
#  Auto mode:   the GitHub workflow pushes this file as a kernel and fills
#               in the two placeholders below.
# ═══════════════════════════════════════════════════════════════════════════

# ── Settings ────────────────────────────────────────────────────────────────
API_KEY      = "__APEX_GPU_KEY__"     # must equal GitHub secret APEX_GPU_KEY
NTFY_TOPIC   = "__APEX_NTFY_TOPIC__"  # must equal GitHub secret APEX_NTFY_TOPIC ("" = just print the URL)
IMAGE_MODEL  = "RunDiffusion/Juggernaut-XL-v9"     # any SDXL model in diffusers format
FALLBACK_MODEL = "stabilityai/stable-diffusion-xl-base-1.0"
LIGHTNING_LORA = ("ByteDance/SDXL-Lightning", "sdxl_lightning_8step_lora.safetensors")
DEFAULT_STEPS = 8                    # matches the 8-step Lightning LoRA
WHISPER_MODEL = "small"              # tiny | base | small | medium
IDLE_MINUTES  = 30                   # auto-stop after this long with no requests
PORT          = 8000

# ── Install ─────────────────────────────────────────────────────────────────
import subprocess, sys, os
def sh(cmd): subprocess.run(cmd, shell=True, check=False)
sh("apt-get -qq update && apt-get -qq install -y espeak-ng > /dev/null")
sh(f"{sys.executable} -m pip install -q 'kokoro>=0.9.4' 'misaki[en]' soundfile "
   "diffusers transformers accelerate peft safetensors fastapi uvicorn faster-whisper")
if not os.path.exists("/kaggle/working/cloudflared"):
    sh("wget -q -O /kaggle/working/cloudflared "
       "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 "
       "&& chmod +x /kaggle/working/cloudflared")

import io, re, time, json, base64, queue, threading, secrets, tempfile, urllib.request
import numpy as np, soundfile as sf, torch

if API_KEY.startswith("__"):
    API_KEY = secrets.token_urlsafe(24)
    print("⚠ No API_KEY set — generated one for this session:", API_KEY)
if NTFY_TOPIC.startswith("__"):
    NTFY_TOPIC = ""

N_GPU = torch.cuda.device_count()
print(f"GPUs: {N_GPU} → {[torch.cuda.get_device_name(i) for i in range(N_GPU)]}")
assert N_GPU > 0, "No GPU — set Accelerator to GPU T4 x2"

# ── Load SDXL: one pipeline per GPU ─────────────────────────────────────────
from diffusers import StableDiffusionXLPipeline, AutoencoderKL, EulerDiscreteScheduler
from huggingface_hub import hf_hub_download

def load_sdxl(model_id, device):
    vae = AutoencoderKL.from_pretrained("madebyollin/sdxl-vae-fp16-fix", torch_dtype=torch.float16)
    try:
        pipe = StableDiffusionXLPipeline.from_pretrained(
            model_id, vae=vae, torch_dtype=torch.float16, variant="fp16", use_safetensors=True)
    except Exception:
        pipe = StableDiffusionXLPipeline.from_pretrained(
            model_id, vae=vae, torch_dtype=torch.float16, use_safetensors=True)
    pipe.load_lora_weights(hf_hub_download(*LIGHTNING_LORA))
    pipe.fuse_lora()
    pipe.scheduler = EulerDiscreteScheduler.from_config(pipe.scheduler.config, timestep_spacing="trailing")
    pipe.set_progress_bar_config(disable=True)
    return pipe.to(device)

active_model = IMAGE_MODEL
pipes = queue.Queue()
for i in range(N_GPU):
    try:
        p = load_sdxl(active_model, f"cuda:{i}")
    except Exception as e:
        print(f"⚠ {active_model} failed ({e}); using {FALLBACK_MODEL}")
        active_model = FALLBACK_MODEL
        p = load_sdxl(active_model, f"cuda:{i}")
    pipes.put((i, p))
    print(f"✓ SDXL on cuda:{i}")

# ── Load Kokoro (cuda:0) ────────────────────────────────────────────────────
from kokoro import KPipeline
_kokoro, _kokoro_lock = {}, threading.Lock()
def kokoro_for(lang):
    with _kokoro_lock:
        if lang not in _kokoro:
            try:    _kokoro[lang] = KPipeline(lang_code=lang, device="cuda:0")
            except TypeError: _kokoro[lang] = KPipeline(lang_code=lang)
        return _kokoro[lang]
kokoro_for("a")
print("✓ Kokoro")

# ── Load faster-whisper (GPU, CPU fallback) ─────────────────────────────────
from faster_whisper import WhisperModel
try:
    whisper = WhisperModel(WHISPER_MODEL, device="cuda", device_index=N_GPU - 1, compute_type="float16")
except Exception as e:
    print("⚠ whisper GPU failed, using CPU:", e)
    whisper = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")
whisper_lock = threading.Lock()
print("✓ Whisper")

# ── API ─────────────────────────────────────────────────────────────────────
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import Response
import uvicorn

app = FastAPI()
state = {"last": time.time(), "stop": False}
NEG = "lowres, blurry, bad anatomy, deformed, extra fingers, watermark, text, logo, jpeg artifacts"

def check(req: Request):
    state["last"] = time.time()
    if req.headers.get("x-apex-key") != API_KEY:
        raise HTTPException(401, "bad key")

def sdxl_size(w, h):
    w, h = max(int(w or 1024), 64), max(int(h or 1024), 64)
    scale = (1024 * 1024 / (w * h)) ** 0.5          # aim for ~1 megapixel
    w, h = int(w * scale) // 64 * 64, int(h * scale) // 64 * 64
    return max(512, min(w, 1536)), max(512, min(h, 1536))

@app.get("/health")
def health(req: Request):
    check(req)
    return {"ok": True, "gpus": N_GPU, "image_model": active_model,
            "features": ["tts", "image", "align"]}

@app.post("/tts")
async def tts(req: Request):
    check(req); b = await req.json()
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
    from starlette.concurrency import run_in_threadpool
    return Response(await run_in_threadpool(run), media_type="audio/wav")

@app.post("/image")
async def image(req: Request):
    check(req); b = await req.json()
    prompt = ", ".join(x.strip(" ,") for x in [b.get("stylePrefix"), b.get("prompt"), b.get("animeStyle")] if x)
    w, h = sdxl_size(b.get("width"), b.get("height"))
    steps = int(b.get("steps") or DEFAULT_STEPS)
    steps = min(steps, 12)                          # Lightning LoRA: more steps ≠ better
    seed = b.get("seed")
    def run():
        gpu, pipe = pipes.get()
        try:
            g = torch.Generator(f"cuda:{gpu}").manual_seed(int(seed)) if seed is not None else None
            img = pipe(prompt=prompt, negative_prompt=b.get("negative") or NEG,
                       width=w, height=h, num_inference_steps=steps,
                       guidance_scale=0.0, generator=g).images[0]
            buf = io.BytesIO(); img.save(buf, "PNG"); return buf.getvalue()
        finally:
            pipes.put((gpu, pipe))
    from starlette.concurrency import run_in_threadpool
    return Response(await run_in_threadpool(run), media_type="image/png")

@app.post("/align")
async def align(req: Request):
    check(req); b = await req.json()
    raw = base64.b64decode(b["audio_b64"])
    def run():
        with tempfile.NamedTemporaryFile(suffix=".wav") as f:
            f.write(raw); f.flush()
            with whisper_lock:
                segs, _ = whisper.transcribe(f.name, language="en", word_timestamps=True,
                                             initial_prompt=(b.get("text") or "")[:400])
                return [{"word": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)}
                        for s in segs for w in (s.words or []) if w.word.strip()]
    from starlette.concurrency import run_in_threadpool
    return {"words": await run_in_threadpool(run)}

@app.post("/shutdown")
def shutdown(req: Request):
    check(req); state["stop"] = True
    return {"ok": True}

# ── Start server + tunnel ───────────────────────────────────────────────────
server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=PORT, log_level="warning"))
threading.Thread(target=server.run, daemon=True).start()
time.sleep(3)

tunnel = subprocess.Popen(["/kaggle/working/cloudflared", "tunnel", "--no-autoupdate",
                           "--url", f"http://127.0.0.1:{PORT}"],
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
url = None
for line in tunnel.stdout:
    m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
    if m: url = m.group(0); break
threading.Thread(target=lambda: [None for _ in tunnel.stdout], daemon=True).start()  # drain logs

print("\n" + "═" * 60)
print("✅ APEX GPU server ready")
print("APEX_GPU_URL =", url)
print("APEX_GPU_KEY =", API_KEY)
print("═" * 60)
if NTFY_TOPIC and url:
    try:
        urllib.request.urlopen(urllib.request.Request(
            f"https://ntfy.sh/{NTFY_TOPIC}", data=url.encode(), method="POST"), timeout=15)
        print("Announced URL to ntfy topic")
    except Exception as e:
        print("ntfy announce failed:", e)

# ── Keep alive until idle / shutdown ────────────────────────────────────────
state["last"] = time.time()
try:
    while not state["stop"] and time.time() - state["last"] < IDLE_MINUTES * 60:
        time.sleep(10)
finally:
    print("Stopping (idle or /shutdown).")
    tunnel.terminate(); server.should_exit = True
