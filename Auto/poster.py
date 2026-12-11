import os
import sys
import json
import time
import random
import pickle
import tempfile
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from selenium import webdriver
from selenium_stealth import stealth
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.service import Service
from webdriver_manager.chrome import ChromeDriverManager
from selenium.webdriver.support.wait import WebDriverWait
from selenium.webdriver.support import expected_conditions

# ── Paths ──────────────────────────────────────────────────────────────────
COOKIES_DIR   = Path(__file__).parent / 'cookies'
JSON_FILE     = COOKIES_DIR / 'tiktok_cookies.json'
SCHEDULE_FILE = Path(__file__).parent / 'schedule.json'
DRY_RUN       = os.environ.get('TIKTOK_DRY_RUN', '').lower() in ('1', 'true', 'yes')


# ══════════════════════════════════════════════════════════════════════════
# json_to_pkl() — converts tiktok_cookies.json → temp .pkl at runtime
# No binary file in repo, no local setup needed.
# Cookie Editor exports as JSON — this normalises field names and pickles.
# ══════════════════════════════════════════════════════════════════════════

def json_to_pkl():
    if not JSON_FILE.exists():
        print(f'[Poster] ❌ Cookie file not found: {JSON_FILE}')
        print('[Poster]    Fill in Auto/cookies/tiktok_cookies.json with your')
        print('[Poster]    cookie values from Edge DevTools → Application → Cookies')
        sys.exit(1)

    raw = json.load(open(JSON_FILE, 'r', encoding='utf-8'))

    # Validate — every cookie must have a real value
    missing = [c['name'] for c in raw if c.get('value', '') in ('', 'PASTE_VALUE_HERE')]
    if missing:
        print(f'[Poster] ❌ These cookies still have placeholder values: {missing}')
        print('[Poster]    Open Auto/cookies/tiktok_cookies.json and fill them in.')
        sys.exit(1)

    # Normalise field names — Cookie Editor uses slightly different keys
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

    # Write to a temp pkl file — deleted after the run
    tmp = tempfile.NamedTemporaryFile(suffix='.pkl', delete=False)
    pickle.dump(normalised, open(tmp.name, 'wb'))
    print(f'[Poster] Converted {len(normalised)} cookies JSON → pkl (runtime only)')
    return tmp.name


# ══════════════════════════════════════════════════════════════════════════
# upload() — copied verbatim from yel-hadd/tiktok-auto-poster
# Only addition: headless args for GitHub Actions runner
# ══════════════════════════════════════════════════════════════════════════

def upload(cookie_path, video_path, caption):
    languages = ["af","sq","ar-SA","ar-IQ","ar-EG","ar-LY","ar-DZ","ar-MA","ar-TN","ar-OM",
                 "ar-YE","ar-SY","ar-JO","ar-LB","ar-KW","ar-AE","ar-BH","ar-QA","eu","bg",
                 "be","ca","zh-TW","zh-CN","zh-HK","zh-SG","hr","cs","da","nl","nl-BE","en",
                 "en-US","en-EG","en-AU","en-GB","en-CA","en-NZ","en-IE","en-ZA","en-JM",
                 "en-BZ","en-TT","et","fo","fa","fi","fr","fr-BE","fr-CA","fr-CH","fr-LU",
                 "gd","gd-IE","de","de-CH","de-AT","de-LU","de-LI","el","he","hi","hu",
                 "is","id","it","it-CH","ja","ko","lv","lt","mk","mt","no","pl",
                 "pt-BR","pt","rm","ro","ro-MO","ru","ru-MI","sz","sr","sk","sl","sb",
                 "es","es-AR","es-GT","es-CR","es-PA","es-DO","es-MX","es-VE","es-CO",
                 "es-PE","es-EC","es-CL","es-UY","es-PY","es-BO","es-SV","es-HN","es-NI",
                 "es-PR","sx","sv","sv-FI","th","ts","tn","tr","uk","ur","ve","vi","xh","ji","zu"]
    vendors   = ["Google Inc.","Firefox","Google Chrome","Microsoft","Edge","Apple","Safari",
                 "Opera","Brave","Vivaldi","DuckDuckGo","Chromium","Epic"]
    platforms = ["ChromeOS","Windows","MAC","Linux"]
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
            languages=[f"{random.choice(languages)}", f"{random.choice(languages)}"],
            vendor=f"{random.choice(vendors)}",
            platform=f"{random.choice(platforms)}",
            webgl_vendor=f"{random.choice(webgl)}",
            renderer=f"{renderers}",
            fix_hairline=True,
            )
    driver1.get("https://www.tiktok.com/")
    cookies = pickle.load(open(cookie_path, "rb"))
    for cookie in cookies:
        driver1.add_cookie(cookie)
    driver1.get("https://www.tiktok.com/upload?lang=en")
    time.sleep(5)
    iframe = driver1.find_element(By.CSS_SELECTOR, 'iframe')
    driver1.switch_to.frame(iframe)
    file_picker = WebDriverWait(driver1, 5000).until(
        expected_conditions.presence_of_element_located((By.CSS_SELECTOR, 'input[type="file"]')))
    file_picker.send_keys(video_path)
    caption_field = driver1.find_element(By.CSS_SELECTOR, 'div[spellcheck="false"]')
    caption_field.send_keys(caption)
    send = WebDriverWait(driver1, 5000).until(
        expected_conditions.element_to_be_clickable((By.CSS_SELECTOR, '.css-y1m958')))
    send.click()
    WebDriverWait(driver1, 5000).until(
        expected_conditions.presence_of_element_located((By.CSS_SELECTOR,
            "#portal-container > div > div > div.jsx-461155393.jsx-3220008684.modal > "
            "div.jsx-461155393.jsx-3220008684.modal-btn.emphasis")))
    driver1.close()
    return 0


# ══════════════════════════════════════════════════════════════════════════
# Schedule helpers
# ══════════════════════════════════════════════════════════════════════════

def load_schedule():
    if not SCHEDULE_FILE.exists():
        print(f'[Poster] schedule.json not found: {SCHEDULE_FILE}')
        sys.exit(1)
    with open(SCHEDULE_FILE, 'r', encoding='utf-8') as f:
        return json.load(f)

def save_schedule(data):
    with open(SCHEDULE_FILE, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

def is_due(entry):
    if entry.get('posted', False):
        return False
    pt = entry.get('postTime', '')
    if not pt:
        return False
    try:
        post_time = datetime.fromisoformat(pt.replace('Z', '+00:00'))
        return datetime.now(timezone.utc) >= post_time
    except ValueError:
        print(f'[Poster] Invalid postTime on "{entry.get("id")}" — skipping')
        return False

def build_caption(entry):
    caption = entry.get('caption', '')
    tags    = ' '.join(entry.get('tags', []))
    return ' '.join(p for p in [caption, tags] if p)

def download_video(url, dest):
    if not url.startswith('http'):
        p = Path(url)
        if not p.exists():
            raise FileNotFoundError(f'Local file not found: {url}')
        return str(p.resolve())
    print(f'[Poster] Downloading: {url[:70]}...')
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=120) as r:
        with open(dest, 'wb') as f:
            while chunk := r.read(1024 * 1024):
                f.write(chunk)
    print(f'[Poster] Downloaded: {Path(dest).stat().st_size / 1e6:.1f}MB')
    return dest


# ══════════════════════════════════════════════════════════════════════════
# Main
# ══════════════════════════════════════════════════════════════════════════

def main():
    print('[Poster] APEX TikTok Auto-Poster')
    print(f'[Poster] Dry run : {DRY_RUN}')
    print(f'[Poster] Time    : {datetime.now(timezone.utc).isoformat()}')
    print('')

    # Convert JSON → temp pkl before anything else runs
    pkl_path = json_to_pkl()

    try:
        schedule = load_schedule()
        due      = [e for e in schedule if is_due(e)]

        print(f'[Poster] Total   : {len(schedule)}')
        print(f'[Poster] Due now : {len(due)}')
        print(f'[Poster] Posted  : {sum(1 for e in schedule if e.get("posted"))}')
        print('')

        if not due:
            print('[Poster] Nothing due — exiting.')
            return

        posted = 0
        failed = 0

        for entry in due:
            entry_id  = entry.get('id', 'unknown')
            caption   = build_caption(entry)
            video_url = entry.get('videoUrl', '')

            print(f'[Poster] ── {entry_id} ──')
            print(f'[Poster] Caption : {caption[:80]}')

            if DRY_RUN:
                print(f'[Poster] DRY RUN — would upload: {video_url[:60]}')
                entry['posted']   = True
                entry['postedAt'] = datetime.now(timezone.utc).isoformat()
                posted += 1
                save_schedule(schedule)
                continue

            with tempfile.TemporaryDirectory(prefix='apex-poster-') as tmp:
                dest = os.path.join(tmp, f'{entry_id}.mp4')
                try:
                    video_path = download_video(video_url, dest)
                except Exception as e:
                    print(f'[Poster] Download failed: {e}')
                    failed += 1
                    continue

                try:
                    result = upload(pkl_path, video_path, caption)
                except Exception as e:
                    print(f'[Poster] Upload error: {e}')
                    result = 1

            if result == 0:
                entry['posted']   = True
                entry['postedAt'] = datetime.now(timezone.utc).isoformat()
                print(f'[Poster] ✅ Posted: {entry_id}')
                posted += 1
            else:
                print(f'[Poster] ❌ Failed: {entry_id}')
                failed += 1

            save_schedule(schedule)

        print('')
        print(f'[Poster] Posted : {posted}')
        print(f'[Poster] Failed : {failed}')
        if failed:
            sys.exit(1)

    finally:
        # Always delete the temp pkl — never persists on disk
        try:
            Path(pkl_path).unlink()
            print('[Poster] Temp pkl cleaned up.')
        except Exception:
            pass


if __name__ == '__main__':
    main()