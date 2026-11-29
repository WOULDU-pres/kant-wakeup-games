#!/usr/bin/env python3
"""Phone timing test for react on the real phone page (needs the server running).

  python3 test/react-phone.py [--port 8820]

Round 1 (6 trials), one case per trial:
  0 tap 250ms after the green frame      → OK, rt 250..290
  1 tap while "기다리세요"                → false start
  2 tap 40ms after green                 → false start (under 80ms)
  3 no tap                               → miss
  4 WebSocket drops right after green    → phone remounts, shows "skip", taps ignored; server: miss, or no record
                                           when the drop came before the server saw the signal (left out of judging)
  5 tap 300ms after green                → OK, rt 300..340
Sounds on the big screen during play: none at the signal ('green') or when "기다리세요" begins ('ready'), so people
react to the screen only; 'false' must still sound for the false starts above.
Console errors other than 404 must be zero.
"""
import argparse, os, subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, default=int(os.environ.get('PORT', 8820)))
a = ap.parse_args()
ROOT = Path(__file__).resolve().parent.parent
base = f'http://localhost:{a.port}'
errors, fails = [], []

WAIT_ST = """([st, j]) => new Promise(res => { const loop = () => { const r = document.querySelector('.rxp');
  if (r && r.dataset.st === st && r.dataset.j === String(j)) res(performance.now()); else requestAnimationFrame(loop); }; loop(); })"""
TAP_AFTER = """(d) => new Promise(res => setTimeout(() => { const r = document.querySelector('.rxp'); const before = r.dataset.st;
  r.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerType: 'touch'})); res(before); }, d))"""

def check(name, cond, info=''):
    print(('ok   ' if cond else 'FAIL ') + name + (f'  ({info})' if info else ''))
    if not cond: fails.append(name)

with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--autoplay-policy=no-user-gesture-required'])
    sc = b.new_page(viewport={'width': 1920, 'height': 1080})
    keep = lambda src: (lambda m: m.type == 'error' and '404' not in m.text and errors.append((src, m.text)))
    sc.on('console', keep('screen')); sc.on('pageerror', lambda e: errors.append(('screen', str(e))))
    sc.goto(f'{base}/screen/react?teams=2'); sc.click('#gate')
    sc.wait_for_function('window.__ctx && window.__ctx.code()')
    code = sc.evaluate('window.__ctx.code()')
    bots = subprocess.Popen(['node', str(ROOT / 'test/bots.mjs'), code, '5', 'react'], env=dict(os.environ, TEAMS='2', PORT=str(a.port)), stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    ph = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True).new_page()
    ph.on('console', keep('phone')); ph.on('pageerror', lambda e: errors.append(('phone', str(e))))
    ph.goto(f'{base}/{code}'); ph.wait_for_selector('.tpick button')
    ph.click('.tpick button'); ph.fill('#nm', '측정'); ph.click('.bigbtn')
    time.sleep(1.5)
    # log every sound the big screen plays (shell and game share one sfx object)
    sc.evaluate("""() => { const s = window.__ctx.sfx; window.__sfx = [];
      for (const k of ['play', 'at']) { const f = s[k].bind(s); s[k] = (n, ...r) => { window.__sfx.push([n, window.__ctx.state().phase]); return f(n, ...r); }; } }""")
    sc.evaluate("window.__ctx.send('round', 1)"); time.sleep(0.4)
    sc.keyboard.press('Space')
    sc.wait_for_function("window.__ctx.state().phase === 'play'", timeout=8000)

    ph.evaluate(WAIT_ST, ['go', 0]); ph.evaluate(TAP_AFTER, 250)
    ph.evaluate(WAIT_ST, ['wait', 1]); st1 = ph.evaluate(TAP_AFTER, 200)
    check('trial 1 tapped while waiting', st1 == 'wait', st1)
    ph.evaluate(WAIT_ST, ['go', 2]); ph.evaluate(TAP_AFTER, 40)
    ph.evaluate(WAIT_ST, ['go', 4])
    ph.evaluate('window.__ctx.net.ws.close()')
    time.sleep(0.9)
    st4 = ph.evaluate("document.querySelector('.rxp') && document.querySelector('.rxp').dataset.st")
    check('trial 4 after reconnect shows skip', st4 == 'skip', st4)
    ph.evaluate(TAP_AFTER, 0)
    ph.evaluate(WAIT_ST, ['go', 5]); ph.evaluate(TAP_AFTER, 300)
    sc.wait_for_function("window.__ctx.state().phase === 'result'", timeout=30000)
    time.sleep(0.3)
    sounds = sc.evaluate('window.__sfx')
    play = [n for n, ph_ in sounds if ph_ == 'play']
    print('sounds during play:', sorted(set(play)))
    check('no sound at the signal or the wait start', not any(n in ('green', 'ready') for n in play), play)
    check("false-start sound still plays", 'false' in play, play)
    mine = ph.evaluate('window.__ctx.state().g.mine')
    print('server records [code, rt]:', mine, '(1 ok, 2 false start, 3 miss)')
    check('trial 0 ok 250..290ms', mine[0] and mine[0][0] == 1 and 250 <= mine[0][1] <= 290, mine[0])
    check('trial 1 false start', mine[1] and mine[1][0] == 2, mine[1])
    check('trial 2 false start (<80ms)', mine[2] and mine[2][0] == 2, mine[2])
    check('trial 3 miss', mine[3] and mine[3][0] == 3, mine[3])
    check('trial 4 tap ignored after reconnect (miss or no record)', not mine[4] or mine[4][0] == 3, mine[4])
    check('trial 5 ok 300..340ms', mine[5] and mine[5][0] == 1 and 300 <= mine[5][1] <= 340, mine[5])
    bots.terminate(); b.close()

check('no console errors (404 excluded)', not errors, errors[:5])
sys.exit(1 if fails else 0)
