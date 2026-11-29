// Phone for "반응속도로 지연·지터 재기".
// The whole screen is one button (pointerdown). Timing is done here, on the phone's performance.now() clock:
//   goP     = ctx.perfAt(goAt)        the signal time from the server schedule, mapped to this phone's clock
//   shownAt = timestamp of the first requestAnimationFrame callback with timestamp >= goP; the screen turns green
//             (or red) in that same callback, so that frame is the first one that contains the signal
//   rt      = pointerdown event.timeStamp - shownAt
// The display adds its own delay (about 1–2 frames) after shownAt on every phone alike, so rt is that much longer
// than the pure visual reaction. A press before shownAt, or with rt < 80ms, is a false start; no press within
// 1500ms is a miss. One record per trial; the server's record wins when they differ (reconnect).
// Nothing is judged before the clock is synced (a phone clock can be seconds off until the first ping returns).
const link = document.createElement('link');
link.rel = 'stylesheet'; link.href = '/games/react/style.css';
document.head.append(link);

const WIN = 1500, MIN_RT = 80, HOLD_RES = 700;
const OK = 1, EARLY = 2, MISS = 3, WRONG = 4, HELD = 5;

let P = null;

// pointer event time on the performance.now() clock
function evPerf(e) {
  let t = e.timeStamp;
  if (!t || !Number.isFinite(t)) return performance.now();
  if (t > 1e12) t -= performance.timeOrigin;   // old WebKit gave epoch ms
  return t;
}

const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); }

function reset(key) {
  P.key = key; P.loc = []; P.shown = []; P.pending = {}; P.disp = null; P.dispKey = '';
}

// which trial covers perf time tp: { j, s, goP, closeP } or null
function trialAt(S, off, tp) {
  if (!S || !S.length || tp < S[0].r + off) return null;
  let j = 0;
  while (j + 1 < S.length && tp >= S[j + 1].r + off) j++;
  const s = S[j];
  return { j, s, goP: s.g + off, closeP: s.c + off };
}

function record(j, k, rt, at, extra = {}) {
  P.loc[j] = { k, rt, at, ...extra };
  const msg = k === EARLY ? { j, early: true } : (k === OK || k === WRONG) ? { j, rt: Math.round(rt * 10) / 10 } : null;
  if (msg) P.pending[j] = msg;
  flush();
}

function flush() {
  for (const j in P.pending) if (P.ctx.act(P.pending[j]) !== false) delete P.pending[j];
}

function onDown(e) {
  if (!P) return;
  e.preventDefault();
  const tp = evPerf(e);
  const g = P.g; if (!g || !g.sched) return;
  const off = P.ctx.perfAt(0);
  const T = trialAt(g.sched, off, tp);
  if (!T || T.j < P.firstJ) return;
  const { j, s, goP, closeP } = T;
  if (P.loc[j] || tp >= closeP) return;
  if (P.disp && P.disp.kind === 'res' && P.disp.j !== j) return;   // still reading the last result
  const shownAt = P.shown[j];
  if (tp < goP || shownAt == null) {
    record(j, EARLY, 0, tp);
    P.ctx.vibrate(160);
  } else {
    const rt = tp - shownAt;
    if (rt < MIN_RT) { record(j, EARLY, rt, tp, { fast: 1 }); P.ctx.vibrate(160); }
    else if (rt > WIN) record(j, s.red ? HELD : MISS, 0, tp);
    else record(j, s.red ? WRONG : OK, rt, tp);
  }
  render(performance.now());
}

function loop(ts) {
  if (!P) return;
  P.raf = requestAnimationFrame(loop);
  const g = P.g;
  if (!g || !g.sched) { show('pre', -1, ts); return; }
  const S = g.sched, off = P.ctx.perfAt(0);
  // the first frame at or after the signal: green (or red) is drawn now
  for (let j = 0; j < S.length; j++) {
    if (P.shown[j] == null && j >= P.firstJ && ts >= S[j].g + off && ts < S[j].c + off && !P.loc[j]) { P.shown[j] = ts; }
  }
  // windows that ran out with no press
  for (let j = 0; j < S.length; j++) {
    const closeP = S[j].c + off;
    if (!P.loc[j] && ts >= closeP && j >= P.firstJ) P.loc[j] = { k: S[j].red ? HELD : MISS, rt: 0, at: closeP };
  }
  if (Object.keys(P.pending).length) flush();
  render(ts);
}

function render(ts) {
  const g = P.g; if (!g || !g.sched) return;
  const S = g.sched, off = P.ctx.perfAt(0);
  const T = trialAt(S, off, ts);
  if (!T) { show('pre', -1, ts); return; }
  const { j, goP, closeP, s } = T;
  const rec = P.loc[j], prev = j > 0 ? P.loc[j - 1] : null;
  if (j < P.firstJ && !rec) { show('skip', j, ts); return; }   // its signal passed before we were here
  if (rec && (ts < closeP || ts < rec.at + HOLD_RES)) show('res', j, ts);
  else if (rec) show('done', j, ts);
  else if (prev && ts < prev.at + HOLD_RES && ts < goP) show('res', j - 1, ts);
  else if (ts < goP) show('wait', j, ts);
  else if (ts < closeP) show(s.red ? 'stop' : 'go', j, ts);
  else show('done', j, ts);
}

function myRts() { return P.loc.filter(e => e && e.k === OK).map(e => e.rt); }

function show(kind, j, ts) {
  const rec = j >= 0 ? P.loc[j] : null;
  const key = kind + ':' + j + ':' + (rec ? rec.k : '') + ':' + P.chipKey();
  if (key === P.dispKey) return;
  P.dispKey = key;
  const was = P.disp;
  P.disp = { kind, j };
  const R = P.root, g = P.g || {}, S = g.sched || [], n = S.length;
  const red = P.isR3;
  R.dataset.st = kind;
  R.dataset.j = String(j);
  R.dataset.k = rec ? String(rec.k) : '';
  P.$tr.textContent = n ? `시도 ${Math.max(1, Math.min(n, j + 1))}/${n}` : '';
  P.$rt.textContent = P.title || '';
  const word = P.$word, sub = P.$sub;
  word.className = 'rxp-word';
  if (kind === 'pre') { word.textContent = '준비'; sub.textContent = red ? '초록이면 누르고, 빨강이면 참으세요' : '화면이 초록으로 바뀌면 누르세요'; }
  else if (kind === 'wait') { word.textContent = '기다리세요'; sub.textContent = red ? '초록이면 누르기 · 빨강이면 참기' : '초록이 되면 바로 누르기'; }
  else if (kind === 'go') { word.textContent = '지금!'; sub.textContent = ''; }
  else if (kind === 'stop') { word.textContent = '참기!'; sub.textContent = ''; }
  else if (kind === 'done') { word.textContent = '끝'; sub.textContent = '큰 화면에서 결과를 보세요'; }
  else if (kind === 'skip') { word.textContent = '다음 신호를 기다리세요'; sub.textContent = '방금 신호는 들어오기 전에 지나갔습니다'; }
  else if (kind === 'res' && rec) {
    if (rec.k === OK) {
      word.classList.add('rxp-ms');
      word.innerHTML = `${Math.round(rec.rt)}<small>ms</small>`;
      const m = mean(myRts());
      sub.textContent = P.isJit && m != null && myRts().length > 1 ? `내 평균과 차이 ${fmtSigned(rec.rt - m)}ms` : '반응 시간';
    } else if (rec.k === EARLY) { word.textContent = '부정 출발'; sub.textContent = rec.fast ? '80ms보다 빠르면 찍은 것으로 봅니다' : '초록이 뜬 다음에 누르세요'; }
    else if (rec.k === MISS) { word.textContent = '놓침'; sub.textContent = '1.5초 안에 눌러야 합니다'; }
    else if (rec.k === WRONG) { word.textContent = '실수'; sub.textContent = '빨강에서는 참아야 합니다'; }
    else if (rec.k === HELD) { word.textContent = '참기 성공'; sub.textContent = '빨강에서 잘 참았습니다'; }
  }
  drawChips(j, kind);
  // small feedback motion only on results, never on the signal itself (the signal must be instant)
  if (kind === 'res' && (!was || was.kind !== 'res' || was.j !== j) && window.gsap) {
    const ok = rec && rec.k === OK;
    gsap.fromTo(word, { scale: ok ? 1.35 : 0.7 }, { scale: 1, duration: ok ? 0.35 : 0.45, ease: ok ? 'expo.out' : 'back.out(3)' });
    if (rec && (rec.k === EARLY || rec.k === WRONG)) gsap.fromTo(word, { x: -14 }, { x: 0, duration: 0.45, ease: 'elastic.out(1.2, 0.25)' });
  }
}

function fmtSigned(v) { const r = Math.round(v); return (r > 0 ? '+' : r < 0 ? '−' : '±') + Math.abs(r); }

function drawChips(curJ, kind) {
  const S = (P.g && P.g.sched) || [];
  const box = P.$chips;
  if (box.children.length !== S.length) { box.innerHTML = ''; for (let i = 0; i < S.length; i++) box.append(P.ctx.el('div', 'rxp-chip num')); }
  [...box.children].forEach((c, i) => {
    const e = P.loc[i];
    c.className = 'rxp-chip num';
    if (i === curJ && !e && kind !== 'done') c.classList.add('cur');
    if (!e) { c.textContent = ''; return; }
    if (e.k === OK) { c.classList.add('ok'); c.textContent = Math.round(e.rt); }
    else if (e.k === EARLY) { c.classList.add('bad'); c.textContent = '✕'; }
    else if (e.k === WRONG) { c.classList.add('bad'); c.textContent = '✕'; }
    else if (e.k === MISS) { c.classList.add('miss'); c.textContent = '–'; }
    else if (e.k === HELD) { c.classList.add('held'); c.textContent = '✓'; }
  });
  const rts = myRts(), m = mean(rts), d = sd(rts);
  P.$lat.innerHTML = m != null ? `${Math.round(m)}<small>ms</small>` : '–';
  P.$jit.innerHTML = d != null ? `±${Math.round(d)}<small>ms</small>` : '–';
}

export default {
  meta: { goText: '시작', goColor: 'var(--gold)' },   // countdown word on the phone: not green, so it is not taken for the signal
  mountPlay(el, ctx) {
    const root = ctx.el('div', 'rxp');
    root.dataset.st = 'pre';
    root.innerHTML = `<div class="rxp-stage"><div class="rxp-cone"></div></div>
      <div class="rxp-top"><span class="rxp-label rxp-tr num"></span><span class="rxp-label rxp-rt"></span></div>
      <div class="rxp-mid"><div class="rxp-lamp"><div class="rxp-word"></div></div><div class="rxp-sub"></div></div>
      <div class="rxp-bot">
        <div class="rxp-stats"><div class="rxp-glass rxp-stat"><div class="rxp-label">내 지연</div><div class="v rxp-lat">–</div></div>
          <div class="rxp-glass rxp-stat"><div class="rxp-label">내 지터</div><div class="v rxp-jit">–</div></div></div>
        <div class="rxp-glass rxp-chipcard"><div class="rxp-label">시도</div><div class="rxp-chips"></div></div>
      </div>`;
    el.append(root);
    P = {
      ctx, root, g: null, title: '', isR3: false, isJit: false, firstJ: 0, mountTs: performance.now(),
      $tr: root.querySelector('.rxp-tr'), $rt: root.querySelector('.rxp-rt'), $word: root.querySelector('.rxp-word'),
      $sub: root.querySelector('.rxp-sub'), $chips: root.querySelector('.rxp-chips'), $lat: root.querySelector('.rxp-lat'), $jit: root.querySelector('.rxp-jit'),
      chipKey: () => P.loc.map(e => (e ? e.k : 0)).join(''),
    };
    reset(null);
    root.addEventListener('pointerdown', onDown, { passive: false });
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    P.raf = requestAnimationFrame(loop);
  },
  updatePlay(s, ctx) {
    if (!P) return;
    const r = s.round && s.round.r;
    P.title = r ? r.title : '';
    P.isR3 = !!(r && r.key === 'r3');
    P.isJit = !!(r && r.key === 'r2');
    const g = s.g || {};
    if (!g.sched) { P.g = null; return; }
    if (g.at !== P.key && !ctx.net.samples.length) { P.g = null; return; }   // wait for the first clock sample
    if (g.at !== P.key) {
      reset(g.at);
      // came in (or back) mid-round: trials whose signal already passed are not ours to judge locally
      const off = ctx.perfAt(0), now = performance.now();
      let fj = 0;
      while (fj < g.sched.length && g.sched[fj].g + off <= now) fj++;
      P.firstJ = fj;
    }
    P.g = g;
    // the server's records win (reconnect, or a judgment the server made)
    (g.mine || []).forEach((m, j) => {
      if (!m) return;
      const [k, rt] = m;
      if (!P.loc[j]) P.loc[j] = { k, rt, at: -1e9, srv: 1 };
      else if (P.loc[j].k !== k && !P.pending[j]) P.loc[j].k = k;
    });
  },
  unmountPlay() {
    if (!P) return;
    cancelAnimationFrame(P.raf);
    P = null;
  },
  result(el, s, ctx) {
    ctx.defaultResult(el, s);
    const g = s.g || {}, me = g.me;
    const c = el.querySelector('.ph-center');
    if (!c || !me) return;
    const card = ctx.el('div', 'rxp-glass rxp-card');
    const chips = (g.mine || []).map(m => {
      if (!m) return '<span class="rxp-chip miss">–</span>';
      const [k, rt] = m;
      if (k === OK) return `<span class="rxp-chip ok num">${rt}</span>`;
      if (k === HELD) return '<span class="rxp-chip held">✓</span>';
      if (k === MISS) return '<span class="rxp-chip miss">–</span>';
      return '<span class="rxp-chip bad">✕</span>';
    }).join('');
    const parts = [];
    if (me.mean != null) parts.push(`지연 <b>${me.mean}ms</b>`);
    if (me.sd != null) parts.push(`지터 <b>±${me.sd}ms</b>`);
    const fouls = [];
    if (me.early) fouls.push(`부정 출발 ${me.early}`);
    if (me.miss) fouls.push(`놓침 ${me.miss}`);
    if (me.red) fouls.push(`빨강 참기 ${me.held}/${me.red}`);
    card.innerHTML = `<div class="rxp-label">내 기록</div><div class="rxp-chips">${chips}</div>
      <div class="rxp-me num">${parts.join(' · ') || '기록 없음'}</div>${fouls.length ? `<div class="rxp-fouls">${fouls.join(' · ')}</div>` : ''}`;
    c.append(card);
  },
};
