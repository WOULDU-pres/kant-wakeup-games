// 연타 Hz 대결: phone, design B (dark stage, our team's spotlight, glass cards, a big round pad; CSS only).
// Input: every pointerdown on the lower area is one tap (at most two fingers at once), stamped with the phone's
// clock converted to server time and sent in 100 ms batches. Taps before the start signal are not counted.
const CSS_HREF = '/games/tap/style.css';
if (!document.querySelector(`link[href="${CSS_HREF}"]`)) {
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = CSS_HREF; document.head.append(l);
}

const gsap = window.gsap;
const RED_GRACE = 200;
let P = null;

function signalAt(sched, t) {
  let c = 'g';
  for (const x of sched || []) { if (x.at <= t) c = x.c; else break; }
  return c;
}
function judge(sched, t) {
  let cur = null;
  for (const x of sched || []) { if (x.at <= t) cur = x; else break; }
  if (!cur) return '';
  if (cur.c === 'g') return 'g';
  return t - cur.at < RED_GRACE ? '' : 'r';
}

const CELLS = '<div class="tc-cells">' + '<s><u></u></s>'.repeat(10) + '</div>';

function infoHtml(key) {
  if (key === 'charge' || key === 'signal') {
    return `<div class="row"><div class="tp-label">우리 조 배터리</div><div class="tp-pct"><small class="bm-lv"></small><b class="num bm-pct">0</b><small>%</small></div></div>${CELLS}`;
  }
  if (key === 'cam30') {
    return `<div class="row"><div class="tp-label">우리 조</div><div class="tp-pct"><b class="num g-hz">0</b><small>Hz</small></div></div>
      <div class="g30"><i class="band"></i><i class="needle"></i></div><div class="g-say"></div>`;
  }
  return `<div class="row"><div class="tp-label">이번 최고</div><div class="tp-pct"><b class="num ti-best">0</b><small>Hz</small></div></div>
    <div class="tp-hint">1초에 누른 횟수가 Hz입니다</div>`;
}

const WORD = { practice: '누르기', charge: '충전', signal: '대기', cam30: '일정하게' };

function setCells(frac) {
  const lit = frac * 10;
  P.cells.forEach((u, i) => { const w = (Math.max(0, Math.min(1, lit - i)) * 100).toFixed(1) + '%'; if (u.style.width !== w) u.style.width = w; });
}

function press() {
  gsap.timeline()
    .to(P.pad, { scale: 0.92, duration: 0.045, ease: 'power2.out', overwrite: true })
    .to(P.pad, { scale: 1, duration: 0.18, ease: 'back.out(3)' });
  gsap.fromTo(P.lit, { opacity: 0.85 }, { opacity: 0, duration: 0.22, ease: 'power2.out', overwrite: true });
  const base = P.sig ? 0.5 : 0;   // the signal keeps the cone lit in its colour
  gsap.fromTo(P.cone, { opacity: base + 0.4 }, { opacity: base, duration: 0.26, ease: 'power2.out', overwrite: true });
  const r = P.rings[P.ri++ % P.rings.length];
  gsap.fromTo(r, { scale: 1, opacity: 0.75 }, { scale: 1.26, opacity: 0, duration: 0.42, ease: 'power2.out', overwrite: true });
}

function floatText(text) {
  const f = document.createElement('div');
  f.className = 'tp-float';
  f.textContent = text;
  P.root.append(f);
  gsap.fromTo(f, { y: 0, opacity: 1 }, { y: -60, opacity: 0, duration: 0.7, ease: 'power2.out', onComplete: () => f.remove() });
}

function onDown(e) {
  if (!P) return;
  e.preventDefault();
  const pnow = performance.now();
  // forget fingers that were never released (lost pointerup)
  for (const [id, at] of P.active) if (pnow - at > 2500) P.active.delete(id);
  if (!P.active.has(e.pointerId) && P.active.size >= 2) return;   // third finger does not count
  P.active.set(e.pointerId, pnow);
  const st = P.ctx.state();
  let ts = e.timeStamp;
  if (!(ts > pnow - 5000 && ts <= pnow + 50)) ts = pnow;
  const sn = P.ctx.serverNow() - (pnow - ts);
  press();
  // judged by time: a tap right after the start signal counts even if this phone has not seen 'play' yet
  if (!st || !(st.phase === 'play' || st.phase === 'count') || sn < st.startAt || sn > st.endAt) return;
  P.pend.push(Math.round(sn));
  P.times.push(ts);
  P.count++;
  if (P.key === 'signal' && judge(st.g && st.g.sched, sn) === 'r') {
    floatText('−1');
    gsap.fromTo(P.pad, { x: -12 }, { x: 0, duration: 0.35, ease: 'elastic.out(1, 0.3)' });
    P.ctx.vibrate(30);
  }
}
function onUp(e) { if (P) P.active.delete(e.pointerId); }

// send the batch once this phone has seen 'play' (the server takes taps only then);
// if the socket is down keep the taps (up to 1.2 s old) and try again on the next tick
function flush() {
  if (!P || !P.pend.length) return;
  const st = P.ctx.state();
  if (!st || st.phase !== 'play') return;
  const batch = P.pend.splice(0, 40);
  if (P.ctx.act({ ts: batch })) return;
  const keep = P.ctx.serverNow() - 1200;
  P.pend = batch.filter(x => x >= keep).concat(P.pend);
}

export default {
  mountPlay(el, ctx) {
    const s = ctx.state();
    const key = s.round.r.key;
    const root = ctx.el('div', `tp k-${key}`);
    root.innerHTML = `<i class="tp-cone"></i>
      <div class="glass tp-card tp-info"><i class="tp-flash"></i>${infoHtml(key)}</div>
      <div class="tp-stats">
        <div class="glass tp-card"><div class="tp-label">내 Hz</div><div class="tp-v tp-hz"><b class="num">0</b><small>Hz</small></div></div>
        <div class="glass tp-card"><div class="tp-label">누른 횟수</div><div class="tp-v tp-n"><b class="num">0</b></div></div>
      </div>
      <div class="tp-btn" role="button" aria-label="충전 버튼">
        <i class="tp-ring"></i><i class="tp-ring"></i><i class="tp-ring"></i>
        <div class="tp-pad"><i class="tp-lit"></i><span class="tp-word">${WORD[key] || ''}</span></div>
      </div>`;
    el.append(root);
    const live = s.phase === 'play' && s.g && s.g.key === key;
    P = {
      ctx, key, root,
      btn: root.querySelector('.tp-btn'), pad: root.querySelector('.tp-pad'), lit: root.querySelector('.tp-lit'),
      cone: root.querySelector('.tp-cone'), rings: [...root.querySelectorAll('.tp-ring')], ri: 0,
      hzEl: root.querySelector('.tp-hz b'), nEl: root.querySelector('.tp-n b'), word: root.querySelector('.tp-word'),
      info: root.querySelector('.tp-info'), cells: [...root.querySelectorAll('.tp-info .tc-cells u')],
      pend: [], times: [], count: live ? s.g.me.n : 0, srv: 0, synced: live,
      active: new Map(), sig: null, lastHz: -1, lastN: -1, lvl: null,
    };
    P.btn.addEventListener('pointerdown', onDown, { passive: false });
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
    P.iv = setInterval(flush, 100);
    gsap.fromTo(root.querySelectorAll('.tp-card'), { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, stagger: 0.06, ease: 'expo.out' });
    gsap.fromTo(P.pad, { scale: 0.85, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'back.out(1.6)' });
  },

  updatePlay(s, ctx) {
    if (!P) return;
    const live = s.phase === 'play' && s.g && s.g.key === P.key;
    const g = live ? s.g : null;
    P.srv = g ? g.me.n : 0;
    if (g && !P.synced) { P.count = Math.max(P.count, g.me.n); P.synced = true; }
    if (P.key === 'charge' || P.key === 'signal') {
      const bat = g ? g.team.bat : 0, pos = Math.max(0, bat), lvl = Math.floor(pos), frac = pos - lvl;
      P.info.querySelector('.bm-lv').textContent = lvl > 0 ? `${lvl + 1}단` : '';
      P.info.querySelector('.bm-pct').textContent = bat < 0 ? Math.round(bat * 100) : Math.floor(frac * 100);
      P.info.classList.toggle('neg', bat < 0);
      P.info.dataset.lv = Math.min(4, lvl);
      setCells(bat < 0 ? 0 : frac);
      if (P.lvl !== null && lvl > P.lvl) {
        ctx.vibrate([40, 30, 60]);
        gsap.fromTo(P.info.querySelector('.tp-flash'), { opacity: 1 }, { opacity: 0, duration: 0.8, overwrite: true });
        floatText(lvl === 1 ? '로봇 기상!' : `${lvl}단 완료!`);
      }
      P.lvl = lvl;
    } else if (P.key === 'cam30') {
      const hz5 = g ? g.team.hz5 : 0;
      const d = hz5 - 30, inB = g && Math.abs(d) <= 2;
      P.info.querySelector('.g-hz').textContent = Math.round(hz5);
      const say = P.info.querySelector('.g-say');
      say.textContent = !g ? '내 몫은 6Hz입니다' : inB ? '좋아요, 이대로 유지' : d < 0 ? '조금 더 빠르게' : '조금 더 천천히';
      say.className = 'g-say ' + (!g ? '' : inB ? 'ok' : d < 0 ? 'slow' : 'fast');
      gsap.to(P.info.querySelector('.needle'), { left: `${Math.min(100, Math.max(0, hz5 / 60 * 100))}%`, duration: 0.25, overwrite: 'auto' });
      P.info.classList.toggle('in-band', !!inB);
    } else {
      const b = P.info.querySelector('.ti-best');
      if (b) b.textContent = g ? g.me.rbest : 0;
    }
  },

  frame(t, ctx) {
    if (!P) return;
    const now = performance.now();
    while (P.times.length && P.times[0] < now - 1000) P.times.shift();
    const hz = P.times.length;
    if (hz !== P.lastHz) {
      P.lastHz = hz;
      P.hzEl.textContent = hz;
      if (P.key === 'cam30') P.root.classList.toggle('my-ok', hz >= 5 && hz <= 7);
    }
    const n = Math.max(P.count, P.srv);
    if (n !== P.lastN) { P.lastN = n; P.nEl.textContent = n; }
    if (P.key === 'signal') {
      const st = ctx.state();
      const sched = st && st.g && st.g.key === 'signal' ? st.g.sched : null;
      const c = st && st.phase === 'play' && sched && t >= st.startAt ? signalAt(sched, t) : '';
      if (c !== P.sig) {
        const was = P.sig;
        P.sig = c;
        P.root.dataset.sig = c;
        gsap.set(P.cone, { clearProps: 'opacity' });
        P.word.textContent = c === 'g' ? '충전' : c === 'r' ? '멈춤' : WORD.signal;
        if (c) gsap.fromTo(P.word, { scale: 1.3, opacity: 0.4 }, { scale: 1, opacity: 1, duration: 0.3, ease: 'expo.out' });
        if (c === 'r' && was) ctx.vibrate(90);
      }
    }
  },

  unmountPlay() {
    if (!P) return;
    flush();
    clearInterval(P.iv);
    removeEventListener('pointerup', onUp);
    removeEventListener('pointercancel', onUp);
    P = null;
  },

  result(el, s, ctx) {
    ctx.defaultResult(el, s);
    const me = s.g && s.g.me;
    const c = el.querySelector('.ph-center');
    if (!me || !c) return;
    const line = ctx.el('div', 'tp-mine');
    const parts = [`내 기록 ${me.n}번`, `최고 ${me.rbest}Hz`];
    if (s.round.r.key === 'signal') parts.push(`빨간 불 ${me.r}번`);
    line.textContent = parts.join(' · ');
    c.append(line);
  },
};
