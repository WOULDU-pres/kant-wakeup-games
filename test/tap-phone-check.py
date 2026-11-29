#!/usr/bin/env python3
"""Phone input checks for tap in a real browser page (needs the server running).
  python3 test/tap-phone-check.py [--port 8821]
Checks: taps during the countdown are ignored, a third finger is not counted, the phone count matches the server,
a reload mid-round keeps the same person and count, no console errors except 404.
"""
import argparse, subprocess, time, os, json
from pathlib import Path
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser(); ap.add_argument('--port', type=int, default=8821); a = ap.parse_args()
ROOT = Path(__file__).resolve().parent.parent
base = f'http://localhost:{a.port}'
OUT = ROOT / '_work/shots/tap-phone-check'; OUT.mkdir(parents=True, exist_ok=True)
errors, fails = [], 0
def ok(c, m):
    global fails
    print(('ok   ' if c else 'FAIL ') + m)
    if not c: fails += 1

TAP = """(ids) => { const b = document.querySelector('.tp-btn'); const r = b.getBoundingClientRect();
  for (const [type, id] of ids) b.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch',
    clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); }"""
COUNT = "+document.querySelector('.tp-n b').textContent"

with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--autoplay-policy=no-user-gesture-required'])
    sc = b.new_page(viewport={'width': 1920, 'height': 1080})
    sc.on('console', lambda m: m.type == 'error' and errors.append(('screen', m.text)))
    sc.on('pageerror', lambda e: errors.append(('screen', str(e))))
    sc.goto(f'{base}/screen/tap?teams=4'); sc.click('#gate')
    sc.wait_for_function('window.__ctx && window.__ctx.code()')
    code = sc.evaluate('window.__ctx.code()')
    bots = subprocess.Popen(['node', str(ROOT / 'test/bots.mjs'), code, '7', 'tap'], env=dict(os.environ, TEAMS='4', PORT=str(a.port)), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    ph = ctx.new_page()
    ph.on('console', lambda m: m.type == 'error' and errors.append(('phone', m.text)))
    ph.on('pageerror', lambda e: errors.append(('phone', str(e))))
    ph.goto(f'{base}/{code}'); ph.wait_for_selector('.tpick button')
    ph.click('.tpick button'); ph.fill('#nm', '입력시험'); ph.click('.bigbtn')
    time.sleep(2.5)
    pid = ph.evaluate("localStorage.getItem('wk:pid')")
    srv = lambda: sc.evaluate("(pid) => { const s = window.__ctx.state(); for (const t of Object.values(s.g.teams)) for (const m of t.m) if (m[0] === pid) return m[2]; return -1 }", pid)

    sc.evaluate("window.__ctx.send('round', 1)"); time.sleep(0.8)
    sc.keyboard.press('Space')                       # → countdown
    ph.wait_for_selector('.tp-btn', timeout=5000); time.sleep(0.8)
    ph.evaluate(TAP, [['pointerdown', 1], ['pointerup', 1]] * 5); time.sleep(0.2)
    ok(ph.evaluate(COUNT) == 0, 'taps during the 3-2-1 countdown are not counted')
    sc.wait_for_function("window.__ctx.state().phase === 'play'", timeout=8000); time.sleep(0.3)

    ph.evaluate(TAP, [['pointerdown', 1], ['pointerdown', 2], ['pointerdown', 3]]); time.sleep(0.2)   # the count is drawn on the next frame
    ok(ph.evaluate(COUNT) == 2, f'three fingers down at once → 2 taps (got {ph.evaluate(COUNT)})')
    ph.evaluate(TAP, [['pointerup', 1], ['pointerdown', 3]]); time.sleep(0.2)
    ok(ph.evaluate(COUNT) == 3, f'after one finger lifts, the third finger counts → 3 (got {ph.evaluate(COUNT)})')
    ph.evaluate(TAP, [['pointerup', 2], ['pointerup', 3]])
    for i in range(20):
        ph.evaluate(TAP, [['pointerdown', 7], ['pointerup', 7]]); time.sleep(0.12)
    time.sleep(0.6)
    c_phone, c_srv = ph.evaluate(COUNT), srv()
    ok(c_phone == 23 and c_srv == 23, f'23 taps: phone shows {c_phone}, server counted {c_srv}')
    hz_phone = ph.evaluate("+document.querySelector('.tp-hz b').textContent")

    ph.reload(); ph.wait_for_selector('.tp-btn', timeout=8000); time.sleep(0.8)
    ok(ph.evaluate("localStorage.getItem('wk:pid')") == pid, 'reload keeps the same person (pid)')
    ok(ph.evaluate(COUNT) == 23, f'after reload the phone shows the server count 23 (got {ph.evaluate(COUNT)})')
    for i in range(10):
        ph.evaluate(TAP, [['pointerdown', 8], ['pointerup', 8]]); time.sleep(0.12)
    time.sleep(0.6)
    ok(ph.evaluate(COUNT) == 33 and srv() == 33, f'10 more taps after reload → 33 on both (phone {ph.evaluate(COUNT)}, server {srv()})')
    ph.screenshot(path=str(OUT / 'phone-after-reload.png'))
    sc.screenshot(path=str(OUT / 'screen-after-reload.png'))
    sc.keyboard.press('Space')                       # stop the round early
    sc.wait_for_function("window.__ctx.state().phase === 'result'", timeout=8000); time.sleep(2.5)
    ph.screenshot(path=str(OUT / 'phone-result.png'))
    bots.terminate(); b.close()

errs = [e for e in errors if '404' not in e[1]]
ok(not errs, 'no console errors except 404' + ('' if not errs else ': ' + json.dumps(errs[:5], ensure_ascii=False)))
print('shots:', OUT)
print(f'{fails} check(s) failed' if fails else 'all checks passed')
