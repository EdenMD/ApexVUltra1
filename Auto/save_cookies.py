#!/usr/bin/env python3
"""
Auto/save_cookies.py — APEX TikTok Cookie Saver
─────────────────────────────────────────────────
Run this ONCE on your LOCAL machine (not GitHub Actions).
It opens a real Chrome window, you log in manually, then it
saves your full cookie jar as Auto/cookies/tiktok.pkl

The .pkl file is then committed to your repo and used by
both check_session.py and poster.py in GitHub Actions.

USAGE (local machine only):
    pip install selenium selenium-stealth webdriver-manager
    python3 Auto/save_cookies.py

THEN:
    git add Auto/cookies/tiktok.pkl
    git commit -m "chore: update TikTok cookies"
    git push
"""

import os
import time
import random
import pickle
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium_stealth import stealth
from webdriver_manager.chrome import ChromeDriverManager

LANGUAGES  = ["en-US", "en-GB", "en-AU"]
VENDORS    = ["Google Inc.", "Apple", "Microsoft"]
PLATFORMS  = ["Win32", "MacIntel", "Linux x86_64"]
WEBGL      = ["WebKit", "Intel Inc.", "AMD"]
RENDERERS  = ["M1", "Intel", "Nvidia", "AMD"]

COOKIE_DIR  = Path(__file__).parent / 'cookies'
COOKIE_FILE = COOKIE_DIR / 'tiktok.pkl'


def build_driver(headless=False):
    options = webdriver.ChromeOptions()
    options.add_experimental_option('excludeSwitches', ['enable-automation'])
    options.add_experimental_option('useAutomationExtension', False)
    if headless:
        options.add_argument('--headless=new')
    options.add_argument('--no-sandbox')
    options.add_argument('--disable-dev-shm-usage')
    options.add_argument('--window-size=1280,800')

    s      = Service(ChromeDriverManager().install())
    driver = webdriver.Chrome(service=s, options=options)

    stealth(
        driver,
        languages    = [random.choice(LANGUAGES), 'en-US'],
        vendor       = random.choice(VENDORS),
        platform     = random.choice(PLATFORMS),
        webgl_vendor = random.choice(WEBGL),
        renderer     = random.choice(RENDERERS),
        fix_hairline = True,
    )
    return driver


def main():
    COOKIE_DIR.mkdir(parents=True, exist_ok=True)

    print('[SaveCookies] Opening TikTok in Chrome...')
    print('[SaveCookies] Log in normally, then come back here and press Enter.')
    print('')

    # NOT headless — you need to log in manually
    driver = build_driver(headless=False)
    driver.get('https://www.tiktok.com/login?lang=en')

    input('[SaveCookies] >>> Press Enter AFTER you have fully logged in: ')

    cookies = driver.get_cookies()
    pickle.dump(cookies, open(COOKIE_FILE, 'wb'))

    print(f'[SaveCookies] ✅ Saved {len(cookies)} cookies → {COOKIE_FILE}')
    print('')
    print('[SaveCookies] Next steps:')
    print('   git add Auto/cookies/tiktok.pkl')
    print('   git commit -m "chore: update TikTok cookies"')
    print('   git push')
    print('')
    print('[SaveCookies] Then run the Session Check workflow to confirm it works.')

    driver.quit()


if __name__ == '__main__':
    main()