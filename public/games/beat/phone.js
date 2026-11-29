// 우리 팀 심장박동: 휴대폰.
// 가운데 원이 박자마다 커져서 고리에 딱 맞는 순간이 박자다. 화면 아무 데나 누르면 휴대폰에서 바로 판정한다.
//
// 판정(아래 "판정" 부분, 규칙은 judge.mjs의 assign)
//   누른 순간의 서버 시각 tS = serverNow() − (performance.now() − e.timeStamp)  ← 이벤트가 생긴 때로 되돌린다
//   assign(c, T0, tS, 누른 박자들, 마지막 박자) → 박자 k와 어긋남 d. {t:'act', k, d}를 서버로 보낸다.
//   보낸 탭은 서버 상태의 done(서버가 받은 박자 목록)에 나타날 때까지 pending에 둔다. 0.8초 안에 안 나타나면 다시 보낸다
//   (연결이 끊겼거나 보낸 메시지가 사라진 경우. 서버는 같은 박자를 두 번 받지 않는다). 4초가 지난 탭은 버린다(서버도 4초까지 받는다).
// 그리기(아래 "그리기" 부분): 디자인 B. 짙은 무대 바탕, 위에서 떨어지는 우리 조 스포트라이트, 유리 카드, 원형 유리 패드.
//   패드 테두리가 목표 고리이고, 팀색 빛 원반이 커져서 테두리에 닿는 순간이 박자다. 색은 style.css 변수와 class만 쓴다(판정 색 .g0~.g3).
import { assign, GRADE } from './judge.mjs';

if (!document.querySelector('link[data-beat]')) {
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = '/games/beat/style.css'; l.dataset.beat = '1';
  document.head.append(l);
}

const VIB = [[12, 50, 12], 18, 25, 35];     // MISS, OK, GOOD, PERFECT 진동(Android만)
const R = 148;                               // 목표 고리 반지름(SVG 단위, 패드 가장자리는 160)
let P = null;                                // 지금 경기 상태(그리기 요소 포함)
let pending = new Map();                     // 서버가 아직 받았다고 알리지 않은 탭: k → { d, at, sent }
let pendingRound = null;                     // pending이 어느 라운드(startAt)의 것인지

// ================= 판정 =================
function tapServerTime(ctx, e) {
  let lag = performance.now() - e.timeStamp;
  if (!(lag >= 0 && lag < 1000)) lag = e.timeStamp > 1e12 ? Date.now() - e.timeStamp : 0;   // 오래된 브라우저의 epoch timeStamp
  return ctx.serverNow() - Math.max(0, Math.min(1000, lag));
}

function send(ctx, k, d) {
  const now = performance.now();
  pending.set(k, { d, at: now, sent: ctx.act({ k, d }) ? now : 0 });
}

// 받았다는 표시(done)가 없는 탭을 다시 보낸다
function resend(ctx) {
  const now = performance.now();
  for (const [k, p] of pending) {
    if (now - p.at > 3800) { pending.delete(k); continue; }
    if (now - p.sent > 800 && ctx.act({ k, d: p.d })) p.sent = now;
  }
}

function onTap(e) {
  e.preventDefault();
  if (!P || !P.c) return;
  const ctx = P.ctx, S = ctx.state();
  if (!S || S.phase !== 'play') return;
  const r = assign(P.c, P.T0, tapServerTime(ctx, e), P.done, P.last);
  if (r.k == null) {
    if (r.why === 'early') drawEarly();
    if (r.why === 'dup') drawDup();
    return;
  }
  P.done.add(r.k);
  P.last = Math.max(P.last ?? -1, r.k);
  send(ctx, r.k, r.d);
  if (r.hidden) { P.hiddenTaps++; drawHiddenTap(); ctx.vibrate(20); return; }
  drawJudge(r.g, r.d);
  ctx.vibrate(VIB[r.g]);
}

// ================= 셸 API =================
function mountPlay(el, ctx) {
  P = { ctx, startAt: null, c: null, T0: 0, done: new Set(), last: null, hidden: false, lastK: null, hiddenTaps: 0 };
  build(el, ctx);
  const S = ctx.state();
  if (S) updatePlay(S, ctx);
}

function updatePlay(s, ctx) {
  if (!P || !s.g || !s.g.c) return;
  if (P.startAt !== s.startAt) {
    // 새 라운드(또는 같은 라운드 다시)
    Object.assign(P, { startAt: s.startAt, c: s.g.c, T0: s.g.T0, done: new Set(), last: null, hidden: false, lastK: null, hiddenTaps: 0 });
    drawRound();
  }
  if (pendingRound !== s.startAt) { pending = new Map(); pendingRound = s.startAt; }
  // 아직 서버에 닿지 않은 탭도 누른 것으로 친다(다시 연결된 뒤 같은 박자를 또 누르지 않게)
  for (const k of pending.keys()) { P.done.add(k); P.last = Math.max(P.last ?? -1, k); }
  for (const k of s.g.done || []) pending.delete(k);
  // 새로 고친 뒤에는 서버가 기억한 탭으로 이어 간다
  for (const k of s.g.done || []) { P.done.add(k); P.last = Math.max(P.last ?? -1, k); }
  let hid = 0;
  for (const k of P.done) if (k >= P.c.guide) hid++;
  if (hid > P.hiddenTaps) { P.hiddenTaps = hid; if (P.hidden) drawCount(); }
}

function frame(t) {
  if (!P || !P.c) return;
  resend(P.ctx);
  const c = P.c, kf = (t - P.T0) / c.P, k = Math.floor(kf);
  if (c.guide < c.n && !P.hidden && kf >= c.guide - 0.5) { P.hidden = true; drawHidden(kf - (c.guide - 0.5) > 1); }
  drawFrame(kf, k, (kf - k) * c.P);
  if (k !== P.lastK) { P.lastK = k; drawCount(); }
}

function event(ev, ctx) {
  if (!P || ev.kind !== 'sync' || P.hidden) return;
  const you = ctx.you();
  if (!you || ev.team !== you.team) return;
  drawSync();
}

function unmountPlay() { P = null; }

// ================= 그리기 =================
function build(el, ctx) {
  const root = ctx.el('div', 'bp');
  root.innerHTML = `
    <div class="bp-bg"></div><div class="bp-cone"></div>
    <div class="bp-info bp-gl"><div><div class="lb">박자</div><div class="tempo"></div></div><div class="cnt num"></div></div>
    <div class="bp-stage">
      <div class="bp-pad"></div>
      <svg class="bp-svg" viewBox="-160 -160 320 320">
        <circle class="bp-burst" r="${R}"/>
        <circle class="bp-disc" r="0"/>
        <circle class="bp-ring" r="${R}"/>
      </svg>
      <div class="bp-judge"><b></b><small></small></div>
    </div>
    <div class="bp-msg"></div>
    <div class="bp-hint">화면 아무 데나 누르세요</div>`;
  el.append(root);
  Object.assign(P, {
    root, disc: root.querySelector('.bp-disc'), ring: root.querySelector('.bp-ring'), burst: root.querySelector('.bp-burst'),
    judge: root.querySelector('.bp-judge'), jb: root.querySelector('.bp-judge b'), js: root.querySelector('.bp-judge small'),
    msg: root.querySelector('.bp-msg'), cnt: root.querySelector('.bp-info .cnt'), lbl: root.querySelector('.bp-info .lb'),
    bpm: root.querySelector('.bp-info .tempo'), cone: root.querySelector('.bp-cone'), hint: root.querySelector('.bp-hint'),
  });
  root.addEventListener('pointerdown', onTap, { passive: false });
  root.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
}

function drawRound() {
  const c = P.c, hz = Math.round(c.bpm / 60 * 100) / 100;
  P.root.classList.remove('hidden');
  P.bpm.textContent = `${c.bpm}BPM · ${hz}Hz · 주기 ${Math.round(c.P)}ms`;
  P.lbl.textContent = '박자';
  P.jb.textContent = ''; P.js.textContent = ''; P.msg.textContent = '';
}

function drawFrame(kf, k, since) {
  if (P.hidden) return;
  const c = P.c, audible = (j) => j >= -4 && j < Math.min(c.n, c.guide);
  const next = audible(k + 1) && kf < c.n - 0.5, frac = kf - k;
  P.disc.setAttribute('r', next ? (R * frac).toFixed(1) : '0');
  P.disc.style.opacity = next ? String(0.25 + 0.75 * frac) : '0';
  const pulse = audible(k) ? Math.exp(-since / 110) : 0;
  P.ring.style.strokeWidth = String(4 + 7 * pulse);
  const b = audible(k) ? Math.min(1, since / 380) : 1;
  P.burst.setAttribute('r', (R + 24 * b).toFixed(1));
  P.burst.style.opacity = String(audible(k) ? (1 - b) * 0.6 : 0);
  P.cone.style.opacity = String(0.42 + 0.3 * pulse);
}

function drawCount() {
  const c = P.c, k = P.lastK;
  if (P.hidden) { P.lbl.textContent = '누른 횟수'; P.cnt.innerHTML = `${P.hiddenTaps}`; return; }
  if (k < 0) { P.cnt.innerHTML = `0<small>/${c.n}</small>`; P.msg.textContent = '듣고 준비'; }
  else if (k < c.n) { P.cnt.innerHTML = `${k + 1}<small>/${c.n}</small>`; if (P.msg.textContent === '듣고 준비') P.msg.textContent = ''; }
  else P.msg.textContent = '끝';
}

function setGrade(el, g) {
  el.classList.remove('g0', 'g1', 'g2', 'g3', 'gm');
  if (g != null) el.classList.add(g);
}

function drawJudge(g, d) {
  const gs = P.ctx.gsap;
  P.jb.textContent = GRADE[g]; setGrade(P.jb, 'g' + g);
  P.js.textContent = d === 0 ? '딱 맞음' : `${Math.abs(d)}ms ${d < 0 ? '빠름' : '늦음'}`;
  gs.killTweensOf(P.judge);
  gs.fromTo(P.judge, { scale: 1.5 }, { scale: 1, duration: 0.25, ease: 'back.out(3)' });
  setGrade(P.ring, 'g' + g);
  gs.delayedCall(0.3, () => P && setGrade(P.ring, null));
}

function drawEarly() {
  P.jb.textContent = '준비'; setGrade(P.jb, 'gm');
  P.js.textContent = '박자가 시작되면 누르세요';
}

function drawDup() {
  const g = P.ctx.gsap;
  P.hint.textContent = '한 박자에 한 번만 셉니다';
  g.killTweensOf(P.hint);
  g.fromTo(P.hint, { x: -8 }, { x: 0, duration: 0.4, ease: 'elastic.out(1, 0.3)' });
}

function drawHidden(instant) {
  const g = P.ctx.gsap;
  g.killTweensOf([P.msg, P.ring, P.judge]);
  P.root.classList.add('hidden');
  P.msg.style.opacity = ''; setGrade(P.ring, null);
  P.disc.setAttribute('r', '0'); P.disc.style.opacity = '0';
  P.burst.style.opacity = '0'; P.ring.style.strokeWidth = ''; P.cone.style.opacity = '';
  P.jb.textContent = ''; P.js.textContent = '';
  P.msg.textContent = '안내 끝 · 팀 박자를 이어 가세요';
  drawCount();
  if (!instant) {
    g.fromTo(P.msg, { scale: 1.4, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.4, ease: 'back.out(2.4)' });
    P.ctx.vibrate([40, 60, 40]);
  }
}

function drawHiddenTap() {
  drawCount();
  P.ctx.gsap.fromTo(P.ring, { scale: 1.12, transformOrigin: '50% 50%' }, { scale: 1, transformOrigin: '50% 50%', duration: 0.3, ease: 'power3.out' });
}

function drawSync() {
  const g = P.ctx.gsap;
  P.msg.textContent = '팀 싱크!';
  g.killTweensOf(P.msg);
  g.fromTo(P.cone, { opacity: 1 }, { opacity: 0.45, duration: 0.6, ease: 'power2.out' });   // 우리 조 조명이 번쩍
  g.fromTo(P.msg, { scale: 1.4, opacity: 1 }, { scale: 1, duration: 0.3, ease: 'back.out(3)' });
  g.to(P.msg, { opacity: 0, duration: 0.25, delay: Math.max(0.3, P.c.P * 0.6 / 1000), onComplete: () => { if (P && P.msg.textContent === '팀 싱크!') { P.msg.textContent = ''; P.msg.style.opacity = ''; } } });
  P.ctx.vibrate([20, 30, 20]);
}

// ---------- 결과 ----------
function result(el, s, ctx) {
  const res = s.result, you = ctx.you();
  if (!res || !you) return ctx.defaultResult(el, s);
  const row = res.rows.find(r => r.team === you.team);
  const me = s.g && s.g.me;
  const practice = s.round.r.practice;
  const box = ctx.el('div', 'bp-res');
  box.innerHTML = '<div class="bp-bg"></div><div class="bp-cone"></div>';
  if (!row) { box.append(ctx.el('div', 'big', '결과를 기다리는 중')); el.append(box); return; }
  const top = ctx.el('div', 'bp-rtop bp-gl');
  top.append(ctx.robot(you.team, row.rank === 1 ? 'awake' : 'sleep', 'bp-rb'));
  const rk = ctx.el('div', 'bp-rk');
  rk.innerHTML = `<div class="lb">${practice ? '연습 결과' : '우리 조'}</div><div class="ph-rank num">${row.rank}위</div><div class="bp-rl">싱크 ${row.syncs ?? 0} · 맞힌 비율 ${row.rate ?? 0}%${practice ? '' : ` · +${row.pts}점`}</div>`;
  top.append(rk);
  box.append(top);
  if (me) {
    const ms = (v) => v == null ? '-' : String(v);
    const st = ctx.el('div', 'bp-st');
    if (me.hAvg != null || me.gAvg != null) {
      const drift = me.hMean == null ? '' : me.hMean > 0 ? `${me.hMean}ms 늦게` : me.hMean < 0 ? `${-me.hMean}ms 빠르게` : '딱 맞게';
      st.innerHTML = `<div class="bp-gl"><b class="num">${ms(me.gAvg)}<i>ms</i></b><span class="lb">안내 있을 때</span></div>
        <div class="bp-gl hot"><b class="num">${ms(me.hAvg)}<i>ms</i></b><span class="lb">안내 없을 때</span></div>
        ${drift ? `<p class="bp-drift">안내가 꺼진 뒤 평균 <b>${drift}</b> 눌렀습니다</p>` : ''}`;
    } else {
      st.innerHTML = `<div class="bp-gl"><b class="num">${ms(me.avg)}<i>ms</i></b><span class="lb">평균 어긋남</span></div>
        <div class="bp-gl"><b class="num">${ms(me.jit)}<i>ms</i></b><span class="lb">들쭉날쭉</span></div>`;
    }
    box.append(st);
    const gc = me.gc || [0, 0, 0, 0];
    const grades = ctx.el('div', 'bp-gc');
    grades.innerHTML = [3, 2, 1, 0].map(i => `<span class="bp-gl g${i}"><b class="num">${gc[i]}</b>${GRADE[i]}</span>`).join('');
    box.append(grades);
  } else {
    box.append(ctx.el('p', 'bp-drift', '이번 라운드에 누른 기록이 없습니다'));
  }
  el.append(box);
  ctx.gsap.from(box.querySelector('.ph-rank'), { scale: 0.3, duration: 0.5, ease: 'back.out(2.5)' });
  ctx.gsap.from(box.querySelectorAll('.bp-rtop, .bp-st > *, .bp-gc span'), { y: 24, opacity: 0, duration: 0.4, stagger: 0.06, delay: 0.15, ease: 'expo.out' });
  if (row.rank === 1) ctx.vibrate([60, 40, 60]);
}

export default { mountPlay, updatePlay, frame, event, unmountPlay, result };
