import os
import sys
import json
import time
import random
import pickle
import tempfile
from pathlib import Path

from selenium import webdriver
from selenium_stealth import stealth
from selenium.webdriver.chrome.service import Service
from webdriver_manager.chrome import ChromeDriverManager

# ── Paths ──────────────────────────────────────────────────────────────────
JSON_FILE = Path(__file__).parent / 'cookies' / 'tiktok_cookies.json'


# ══════════════════════════════════════════════════════════════════════════
# json_to_pkl() — same function as poster.py, converts at runtime
# ══════════════════════════════════════════════════════════════════════════

def json_to_pkl():
    if not JSON_FILE.exists():
        print(f'[SessionCheck] ❌ Cookie file not found: {JSON_FILE}')
        print('[SessionCheck]    Fill in Auto/cookies/tiktok_cookies.json')
        print('[SessionCheck]    with your values from Edge → F12 → Application → Cookies')
        sys.exit(1)

    raw = json.load(open(JSON_FILE, 'r', encoding='utf-8'))

    missing = [c['name'] for c in raw if c.get('value', '') in ('', 'PASTE_VALUE_HERE')]
    if missing:
        print(f'[SessionCheck] ❌ Placeholder values still present: {missing}')
        print('[SessionCheck]    Fill them in Auto/cookies/tiktok_cookies.json')
        sys.exit(1)

    normalised = []
    for c in raw:
        normalised.append({
            'name':     c.get('name'),
            'value':    c.get('value'),
            'domain':   c.get('domain',   '.tiktok.com'),
            'path':     c.get('path',     '/'),
            'secure':   c.get('secure',   True),
            'httpOnly': c.get('httpOnly', False),
        })

    tmp = tempfile.NamedTemporaryFile(suffix='.pkl', delete=False)
    pickle.dump(normalised, open(tmp.name, 'wb'))
    print(f'[SessionCheck] Converted {len(normalised)} cookies JSON → pkl (runtime only)')
    return tmp.name


# ══════════════════════════════════════════════════════════════════════════
# check() — same stealth driver + cookie inject as reference repo
# ══════════════════════════════════════════════════════════════════════════

def check(pkl_path):
    languages = ["en-US","en-GB","en-AU","en-CA","fr-FR","de-DE","es-ES","pt-BR","ja-JP","ko-KR"]
    vendors   = ["Google Inc.","Apple","Microsoft","Edge"]
    platforms = ["Win32","MacIntel","Linux x86_64"]
    webgl     = ["WebKit","Intel Inc.","AMD"]
    renderers = ["M1","Intel","Nvidia","AMD"]

    options = webdriver.ChromeOptions()
    options.add_experimental_option("excludeSwitches", ["enable-automation"])
    options.add_experimental_option('useAutomationExtension', False)
    options.add_argument('--headless=new')
    options.add_argument('--no-sandbox')
    options.add_argument('--disable-dev-shm-usage')
    options.add_argument('--disable-gpu')
    options.add_argument('--window-size=1280,800')

    s       = Service(ChromeDriverManager().install())
    driver1 = webdriver.Chrome(options=options, service=s)

    stealth(driver1,
            languages=[random.choice(languages), "en-US"],
            vendor=random.choice(vendors),
            platform=random.choice(platforms),
            webgl_vendor=random.choice(webgl),
            renderer=random.choice(renderers),
            fix_hairline=True,
            )

    try:
        driver1.get("https://www.tiktok.com/")
        cookies = pickle.load(open(pkl_path, "rb"))
        for cookie in cookies:
            driver1.add_cookie(cookie)

        driver1.get("https://www.tiktok.com/upload?lang=en")
        time.sleep(5)

        current_url = driver1.current_url
        print(f'[SessionCheck] Current URL: {current_url}')

        if 'login' in current_url or 'passport' in current_url:
            print('')
            print('[SessionCheck] ❌ Cookies are EXPIRED or INVALID.')
            print('[SessionCheck]    TikTok redirected to the login page.')
            print('')
            print('[SessionCheck] HOW TO FIX:')
            print('[SessionCheck]   1. Open TikTok.com in Edge and log in')
            print('[SessionCheck]   2. F12 → Application → Storage → Cookies')
            print('[SessionCheck]   3. Copy each cookie value into Auto/cookies/tiktok_cookies.json')
            print('[SessionCheck]   4. Commit and push')
            print('[SessionCheck]   5. Re-run this workflow')
            return 1

        if 'upload' in current_url:
            print('')
            print('[SessionCheck] ✅ Cookies VALID — upload page loaded.')
            print('[SessionCheck]    Poster is ready.')
            return 0

        print(f'[SessionCheck] ⚠️  Unexpected URL: {current_url}')
        return 2

    except Exception as e:
        print(f'[SessionCheck] ❌ Error: {e}')
        return 2

    finally:
        try:
            driver1.close()
        except Exception:
            pass


def main():
    print('[SessionCheck] APEX TikTok Session Health Check')
    print('')

    pkl_path = json_to_pkl()

    try:
        code = check(pkl_path)
        sys.exit(code)
    finally:
        try:
            Path(pkl_path).unlink()
        except Exception:
            pass


if __name__ == '__main__':
    main()