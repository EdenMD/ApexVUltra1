#!/usr/bin/env python3
"""
generate_images.py — APEX Engine Image Generator v5
Backend: Pollinations.AI API (https://image.pollinations.ai)

No local model loading. No RAM issues. No GPU needed.
Each image is a simple HTTPS GET — ~15-20s per image on their servers.

Models available via Pollinations:
  flux          — Flux Schnell  — fast, high quality, great for stylized art
  flux-realism  — Flux + realism LoRA — photorealistic
  flux-anime    — Flux + anime LoRA  — dedicated anime style (best for us)
  turbo         — SDXL Turbo mirror  — very fast, lower quality

API key is read from POLLINATIONS_API_KEY env var (set as GitHub secret).
Falls back to unauthenticated (1 req/15s, may watermark) if key missing.
"""

import json, sys, os, time, urllib.request, urllib.parse, urllib.error

# ── Pollinations model map ────────────────────────────────────────────────────
# key used in config.js  →  Pollinations model name
MODEL_MAP = {
    # Anime models
    'meinamix':    'flux-anime',
    'anything-v5': 'flux-anime',
    'toonyou':     'flux-anime',
    # General models
    'dreamshaper': 'flux',
    'realistic':   'flux-realism',
    'flux':        'flux',
    'flux-anime':  'flux-anime',
    'flux-realism':'flux-realism',
    'turbo':       'turbo',
}

DEFAULT_POLLINATIONS_MODEL = 'flux-anime'
POLLINATIONS_BASE          = 'https://image.pollinations.ai/prompt'

# Anime quality prefix — Pollinations/Flux responds well to these
ANIME_QUALITY_PREFIX = 'masterpiece, best quality, highly detailed, anime style, '

ANIME_MODEL_KEYS = {'meinamix', 'anything-v5', 'toonyou', 'flux-anime'}

# Delay between requests (seconds)
# With API key (Seed tier): 5s minimum
# Without key (Anonymous):  15s minimum
DELAY_WITH_KEY    = 6
DELAY_NO_KEY      = 16


def get_api_key():
    # FIX: hardcoded key was causing 402 Payment Required on every attempt.
    # Only use the key if explicitly set as an env var. Never fall back to a hardcoded value.
    key = os.environ.get('POLLINATIONS_API_KEY', '').strip()
    return key if key else None


def build_prompt(task, model_key):
    raw    = task.get('prompt', 'scenic landscape')
    prefix = task.get('stylePrefix', '')
    anime  = task.get('animeStyle', '')

    if model_key in ANIME_MODEL_KEYS:
        parts = [ANIME_QUALITY_PREFIX.rstrip(', ')]
        if anime:
            parts.append(anime.strip(' ,'))
        parts.append(raw.strip(' ,'))
        return ', '.join(p for p in parts if p)
    else:
        return f"{prefix} {raw}".strip()


def download_image(prompt, out_path, width, height, model, api_key, seed=None):
    encoded = urllib.parse.quote(prompt)
    url     = f"{POLLINATIONS_BASE}/{encoded}"

    params = {
        'width':  str(width),
        'height': str(height),
        'model':  model,
        'nologo': 'true',
        'enhance':'false',
    }
    if seed is not None:
        params['seed'] = str(seed)
    if api_key:
        params['token'] = api_key

    query   = urllib.parse.urlencode(params)
    full_url = f"{url}?{query}"

    req = urllib.request.Request(full_url, headers={
        'User-Agent': 'ApexEngine/5.0',
    })

    os.makedirs(os.path.dirname(out_path) if os.path.dirname(out_path) else '.', exist_ok=True)

    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            data = resp.read()
    except urllib.error.HTTPError as e:
        # FIX: 402 means the token is invalid/expired. Retry anonymously (no token).
        if e.code == 402 and api_key:
            print(f"[ImageGen]   Token rejected (402) — retrying anonymously...")
            anon_params = {k: v for k, v in params.items() if k != 'token'}
            anon_url    = f"{url}?{urllib.parse.urlencode(anon_params)}"
            anon_req    = urllib.request.Request(anon_url, headers={'User-Agent': 'ApexEngine/5.0'})
            with urllib.request.urlopen(anon_req, timeout=90) as resp2:
                data = resp2.read()
        else:
            raise

    if len(data) < 1000:
        raise ValueError(f"Response too small ({len(data)} bytes) — likely an error page")

    with open(out_path, 'wb') as f:
        f.write(data)

    return len(data)


def fallback_png(out_path, width, height):
    try:
        from PIL import Image as PILImage
        os.makedirs(os.path.dirname(out_path) if os.path.dirname(out_path) else '.', exist_ok=True)
        PILImage.new('RGB', (width, height), color=(10, 10, 10)).save(out_path)
        print(f"[ImageGen]  → Fallback PNG saved.")
    except Exception as e:
        print(f"[ImageGen]  → Fallback failed: {e}")


def main():
    if len(sys.argv) < 2:
        print("[ImageGen] Usage: python3 generate_images.py <manifest.json>")
        sys.exit(1)

    with open(sys.argv[1], 'r') as f:
        tasks = json.load(f)

    if not tasks:
        print("[ImageGen] No tasks. Exiting.")
        return

    api_key   = get_api_key()
    delay     = DELAY_WITH_KEY if api_key else DELAY_NO_KEY
    auth_mode = 'Authenticated (Seed tier)' if api_key else 'Anonymous (no key — watermark possible)'

    # Map config model key → Pollinations model name
    # All tasks share same model key (first task wins)
    model_key        = tasks[0].get('model', 'meinamix')
    pollinations_mdl = MODEL_MAP.get(model_key, DEFAULT_POLLINATIONS_MODEL)

    print(f"[ImageGen] Backend : Pollinations.AI")
    print(f"[ImageGen] Auth    : {auth_mode}")
    print(f"[ImageGen] Model   : {model_key} → {pollinations_mdl}")
    print(f"[ImageGen] Tasks   : {len(tasks)}")
    print(f"[ImageGen] Delay   : {delay}s between requests")
    est = len(tasks) * (20 + delay)
    print(f"[ImageGen] ETA     : ~{est}s (~{est//60}m)")
    print("")

    success = 0
    for i, task in enumerate(tasks):
        prompt   = build_prompt(task, model_key)
        width    = task.get('width',  768)
        height   = task.get('height', 768)
        out_path = task['outPath']
        seed     = task.get('seed', 42 + i)  # deterministic but varied per image

        preview = prompt[:70]
        print(f"[ImageGen] [{i+1}/{len(tasks)}] {preview}...")
        print(f"[ImageGen]   Size: {width}×{height}  Seed: {seed}")

        retries = 3
        ok      = False
        for attempt in range(retries):
            try:
                size = download_image(prompt, out_path, width, height,
                                      pollinations_mdl, api_key, seed)
                print(f"[ImageGen]  ✓ {out_path}  ({size//1024} KB)")
                success += 1
                ok = True
                break
            except Exception as e:
                wait = delay * (attempt + 1)
                print(f"[ImageGen]  ✗ Attempt {attempt+1}/{retries} failed: {e}")
                if attempt < retries - 1:
                    print(f"[ImageGen]    Retrying in {wait}s...")
                    time.sleep(wait)

        if not ok:
            print(f"[ImageGen]  ✗ All retries failed — writing fallback")
            fallback_png(out_path, width, height)

        # Rate limit delay between images (skip after last)
        if i < len(tasks) - 1:
            print(f"[ImageGen]   Waiting {delay}s (rate limit)...")
            time.sleep(delay)
        print("")

    print(f"[ImageGen] Complete: {success}/{len(tasks)} succeeded.")


if __name__ == '__main__':
    main()