#!/usr/bin/env python3
"""End-to-end run of one game: big screen + one real phone page + N bot phones, screenshots of every phase.

  python3 test/e2e.py <game> [--bots 19] [--teams 4] [--out _work/shots/<game>] [--port 8820] [--base https://…] [--phone-js FILE]

Needs the server running (node server.mjs). Prints console errors from both pages.
--phone-js: a JS file evaluated in the phone page once play starts (to simulate the real phone's taps).
"""
import argparse, subprocess, time, sys, os
from pathlib import Path
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument('game')
ap.add_argument('--bots', type=int, default=19)
ap.add_argument('--teams', type=int, default=4)
ap.add_argument('--port', type=int, default=int(os.environ.get('PORT', 8820)))
ap.add_argument('--out')
ap.add_argument('--base', help='deployed server, e.g. https://kant-wakeup-games.onrender.com (default: localhost:PORT)')
ap.add_argument('--phone-js')
a = ap.parse_args()
ROOT = Path(__file__).resolve().parent.parent
out = Path(a.out or ROOT / '_work' / 'shots' / a.game)
out.mkdir(parents=True, exist_ok=True)
base = (a.base or f'http://localhost:{a.port}').rstrip('/')
errors = []

def snap(page, name):
    page.screenshot(path=str(out / f'{name}.png'))

with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--autoplay-policy=no-user-gesture-required'])
    sc = b.new_page(viewport={'width': 1920, 'height': 1080})
    sc.on('console', lambda m: m.type == 'error' and 'status of 404' not in m.text and errors.append(('screen', m.text)))
    sc.on('pageerror', lambda e: errors.append(('screen', str(e))))
    sc.goto(f'{base}/screen/{a.game}?teams={a.teams}')
    sc.click('#gate')
    sc.wait_for_function('window.__ctx && window.__ctx.code()')
    code = sc.evaluate('window.__ctx.code()')
    print('room', code)
    env = dict(os.environ, TEAMS=str(a.teams), PORT=str(a.port))
    if a.base: env['HOST'] = base.replace('http', 'ws', 1) + '/ws'
    bots = subprocess.Popen(['node', str(ROOT / 'test' / 'bots.mjs'), code, str(a.bots), a.game], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    ph = ctx.new_page()
    ph.on('console', lambda m: m.type == 'error' and 'status of 404' not in m.text and errors.append(('phone', m.text)))
    ph.on('pageerror', lambda e: errors.append(('phone', str(e))))
    ph.goto(f'{base}/{code}')
    ph.wait_for_selector('.tpick button')
    snap(ph, '00-phone-join')
    ph.click('.tpick button')
    ph.fill('#nm', '테스트')
    ph.click('.bigbtn')
    time.sleep(a.bots * 0.12 + 1.2)
    snap(sc, '01-lobby'); snap(ph, '01-phone-lobby')

    def phase():
        return sc.evaluate('window.__ctx.state() && window.__ctx.state().phase')

    step = 2
    phone_js = Path(a.phone_js).read_text() if a.phone_js else None
    for _ in range(40):
        ph_now = phase()
        if ph_now == 'final':
            time.sleep(3.5); snap(sc, f'{step:02d}-final'); snap(ph, f'{step:02d}-phone-final'); break
        sc.keyboard.press('Space')
        time.sleep(0.25)
        cur = phase()
        if cur == 'intro':
            time.sleep(1.4)
            ri = sc.evaluate('window.__ctx.state().round.i')
            snap(sc, f'{step:02d}-r{ri}-intro'); snap(ph, f'{step:02d}-r{ri}-phone-intro'); step += 1
        elif cur == 'count':
            ri = sc.evaluate('window.__ctx.state().round.i')
            time.sleep(1.6); snap(sc, f'{step:02d}-r{ri}-count'); step += 1
            sc.wait_for_function("window.__ctx.state().phase === 'play'", timeout=8000)
            if phone_js:
                ph.evaluate(phone_js)
            S = sc.evaluate('window.__ctx.state()')
            dur = (S['endAt'] - S['startAt']) / 1000
            time.sleep(min(2.5, dur * 0.3)); snap(sc, f'{step:02d}-r{ri}-play-a'); snap(ph, f'{step:02d}-r{ri}-phone-play-a'); step += 1
            time.sleep(max(0.5, dur * 0.5)); snap(sc, f'{step:02d}-r{ri}-play-b'); snap(ph, f'{step:02d}-r{ri}-phone-play-b'); step += 1
            sc.wait_for_function("window.__ctx.state().phase === 'result'", timeout=int(dur * 1000) + 8000)
            time.sleep(3.2); snap(sc, f'{step:02d}-r{ri}-result'); snap(ph, f'{step:02d}-r{ri}-phone-result'); step += 1
    bots.terminate()
    log = bots.stdout.read().decode(errors='replace') if bots.stdout else ''
    b.close()

print('shots:', out)
print('bot log:', log.strip()[-800:])
if errors:
    print('ERRORS:')
    for w, e in errors[:60]:
        print(' ', w, e[:300])
else:
    print('no console errors')
