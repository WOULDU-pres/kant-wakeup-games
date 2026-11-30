// 우리 팀 심장박동: 큰 화면 그리기, 디자인 B(차분한 야간 무대).
// screen.js(컨트롤러)가 상태를 해석해서 여기 함수들을 부른다. 함수 목록과 인자는 screen.js 맨 위 주석에 있다.
// 배치: 위 가운데에 무대 위에 떠 있는 빛 고리(메트로놈, BPM), 그 양옆에 주파수와 주기.
//       가운데 줄에 조마다 스포트라이트 아래 선 로봇, 아래 줄에 조마다 유리 카드(팀원 불빛, 싱크 칸, 팀색 빛 심전도).
// 조명(ctx.stage): 판을 만들면 spots, 잠든 조 level 0.25, 박자마다 모든 조 약한 pulse, 팀 싱크 pulse 1,
//                 첫 싱크로 로봇이 깨면 level 1, 3라운드 안내가 꺼지면 모든 조명이 꺼진다(level 0.12), 결과 1위는 focus.
// 색은 style.css 맨 위 CSS 변수만 쓴다. 팀색은 ctx.teamVars가 붙이는 --tc. 캔버스는 그 변수 값을 읽어 쓴다.

const NS = 'http://www.w3.org/2000/svg';
const RING = 170;                                                // 빛 고리 반지름(SVG 단위)
const ECG_PAST = 3000, ECG_FUTURE = 800;                         // 심전도 창: 지난 3초 + 다가오는 0.8초
const QRS = [[-60, 0], [-42, -0.1], [-24, 0], [0, 1], [22, -0.32], [44, 0]]; // 탭 하나가 만드는 파형(ms, 높이)
const LV = { sleep: 0.25, awake: 1, dark: 0.12 };               // 조명 밝기

let V = null;     // 지금 띄운 판
let X = null;     // 셸 ctx

function svg(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.append(e);
  return e;
}
function qrs(u) {
  if (u <= QRS[0][0] || u >= QRS[QRS.length - 1][0]) return 0;
  for (let i = 1; i < QRS.length; i++) {
    if (u <= QRS[i][0]) {
      const [x0, y0] = QRS[i - 1], [x1, y1] = QRS[i];
      return y0 + (y1 - y0) * (u - x0) / (x1 - x0);
    }
  }
  return 0;
}
const cssVar = (el, name) => getComputedStyle(el).getPropertyValue(name).trim();
const stage = () => (X && X.stage) || null;
// 유리 카드가 깊이에서 떠오른다(아래에서 살짝, 흐림에서 선명하게). 끝나면 filter를 지워 backdrop-filter를 방해하지 않게
function rise(g, targets, o = {}) {
  return g.fromTo(targets, { y: o.y ?? 50, opacity: 0, filter: 'blur(10px)' },
    { y: 0, opacity: 1, filter: 'blur(0px)', duration: o.duration ?? 0.55, stagger: o.stagger ?? 0, delay: o.delay ?? 0, ease: 'expo.out', clearProps: 'filter' });
}
function light(fn, ...a) { const s = stage(); if (s && s[fn]) try { s[fn](...a); } catch (e) { console.warn('stage.' + fn, e); } }

// 요소의 화면 위치를 1920×1080 무대 좌표로
function toStage(el) {
  const st = document.getElementById('stage'), r = el.getBoundingClientRect(), sr = st.getBoundingClientRect();
  const k = sr.width / 1920;
  return { x: (r.left + r.width / 2 - sr.left) / k, y: (r.bottom - sr.top) / k, w: r.width / k };
}

// 조 수에 따른 배치(1920×1080 무대 좌표)
function layout(n) {
  const M = 48, G = n >= 5 ? 16 : 22;
  let cw = (1920 - 2 * M - (n - 1) * G) / n;
  cw = Math.min(cw, 640);
  const x0 = (1920 - (n * cw + (n - 1) * G)) / 2;
  const cx = (i) => x0 + i * (cw + G) + cw / 2;
  const bot = Math.min(300, cw * 0.68);             // 로봇 그림은 정사각형 캔버스 가운데 절반쯤만 차지한다
  return { cw, G, x0, cx, cardTop: 682, cardH: 356, floor: 668, bot };
}

// ---------- 소개 화면 오른쪽 패널: BPM, Hz, 주기와 박자 눈금 ----------
export function intro(art, info, ctx) {
  const box = ctx.el('div', 'bs-iart bs-gl glass');
  box.innerHTML = `
    <div class="bs-ifacts">
      <div><span class="lb">BPM</span><b class="num">${info.bpm}</b><small>1분에 ${info.bpm}번</small></div>
      <div><span class="lb">주파수</span><b class="num">${info.hz}<i>Hz</i></b><small>1초에 ${info.hz}번</small></div>
      <div><span class="lb">주기</span><b class="num">${info.period}<i>ms</i></b><small>박자 사이 시간</small></div>
    </div>`;
  const W = 680, X0 = 40, SPAN = 4200;
  const pxms = (W - 2 * X0) / SPAN;
  const s = svg('svg', { viewBox: `0 0 ${W} 200`, class: 'bs-iline' });
  svg('line', { x1: X0 - 20, y1: 110, x2: W - 10, y2: 110, class: 'ax' }, s);
  const ticks = [];
  for (let k = 0; k * info.P <= SPAN; k++) {
    const x = X0 + k * info.P * pxms, hid = k >= info.guide;
    ticks.push([x, svg('line', { x1: x, y1: 78, x2: x, y2: 142, class: 'tk' + (hid ? ' hid' : '') }, s)]);
    if (hid) svg('text', { x, y: 62, class: 'q' }, s).textContent = '?';
  }
  const xa = ticks[0][0], xb = ticks[1][0];
  svg('path', { d: `M${xa},172 L${xb},172 M${xa},164 L${xa},180 M${xb},164 L${xb},180`, class: 'dim' }, s);
  svg('text', { x: (xa + xb) / 2, y: 30, class: 'dimt' }, s).textContent = `주기 ${info.period}ms`;
  const head = svg('circle', { cx: X0, cy: 110, r: 11, class: 'hd' }, s);
  box.append(s);
  if (info.hasHidden) box.append(ctx.el('div', 'bs-inote', `${info.guide}박자 뒤부터 소리와 빛이 꺼집니다`));
  art.append(box);
  const t0 = performance.now();
  const loop = () => {
    if (!box.isConnected) return;
    const x = X0 + ((performance.now() - t0) % SPAN) * pxms;
    head.setAttribute('cx', x.toFixed(1));
    for (const [tx, tk] of ticks) tk.classList.toggle('near', Math.abs(x - tx) < 14);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  rise(ctx.gsap, box, { y: 40, duration: 0.6, delay: 0.3 });
}

// ---------- 판 ----------
export function mount(el, info, ctx) {
  X = ctx;
  const teams = info.teams, n = teams.length, L = layout(n);
  V = { info, L, cards: {}, guide: true };
  const root = ctx.el('div', 'bs' + (n >= 5 ? ' many' : ''));

  // 위 가운데: 빛 고리
  const ringBox = ctx.el('div', 'bs-ring');
  const rs = svg('svg', { viewBox: '-240 -240 480 480' });
  V.burst = svg('circle', { r: RING, class: 'burst' }, rs);
  V.disc = svg('circle', { r: 0, class: 'disc' }, rs);
  V.halo = svg('circle', { r: RING, class: 'halo' }, rs);
  V.ring = svg('circle', { r: RING, class: 'line' }, rs);
  ringBox.append(rs);
  const core = ctx.el('div', 'core');
  core.innerHTML = `<div class="lb bpml">BPM</div><div class="bpm num">${info.bpm}</div><div class="cnt num">박자 <b>0</b>/${info.n}</div><div class="st"></div>`;
  ringBox.append(core);
  V.ringBox = ringBox; V.bpmEl = core.querySelector('.bpm'); V.pnum = core.querySelector('.cnt b'); V.state = core.querySelector('.st');
  if (info.judged >= 0) V.pnum.textContent = String(Math.min(info.judged + 1, info.n));
  root.append(ringBox);
  const facts = [['주파수', info.hz, 'Hz', 'l'], ['주기', info.period, 'ms', 'r']];
  for (const [lb, v, u, side] of facts) {
    const f = ctx.el('div', `bs-fact ${side}`);
    f.innerHTML = `<div class="lb">${lb}</div><div class="v num">${v}<i>${u}</i></div>`;
    root.append(f);
  }

  // 조마다: 로봇(스포트라이트 아래)과 유리 카드
  const spots = [];
  teams.forEach((t, i) => {
    const tc = ctx.team(t.id), cx = L.cx(i);
    const bot = ctx.teamVars(ctx.el('div', 'bs-bot sleep'), tc);
    bot.style.left = `${cx - L.bot / 2}px`; bot.style.top = `${L.floor - L.bot}px`;
    bot.style.width = bot.style.height = `${L.bot}px`;
    const bod = ctx.el('div', 'bod');                 // 뛰는 몸(바닥 그림자는 .bs-bot에 남는다)
    bod.append(ctx.robot(t.id, 'sleep', 'img'));
    bot.append(ctx.el('div', 'floorshadow'), bod);
    root.append(bot);

    const card = ctx.teamVars(ctx.el('div', 'bs-card bs-gl glass'), tc);
    card.style.left = `${cx - L.cw / 2}px`; card.style.top = `${L.cardTop}px`;
    card.style.width = `${L.cw}px`; card.style.height = `${L.cardH}px`;
    card.style.setProperty('--lit', String(LV.sleep));
    card.innerHTML = `
      <div class="hd"><div class="tn"><i></i>${t.name}</div><div class="sc"><b class="num">0</b><span class="lb">싱크</span></div></div>
      <div class="lamps"></div>
      <div class="cells${info.n > 16 ? ' many' : ''}"></div>
      <div class="ecg"><canvas></canvas></div>`;
    const cells = card.querySelector('.cells');
    for (let k = 0; k < info.n; k++) cells.append(ctx.el('s'));
    root.append(card);
    V.cards[t.id] = {
      id: t.id, el: card, bot, bod, cv: card.querySelector('canvas'), lamps: card.querySelector('.lamps'), sc: card.querySelector('.sc b'),
      ecg: card.querySelector('.ecg'), cells: [...cells.children], step: 0, awake: false, taps: [], w: 0, h: 0,
      lit: { v: LV.sleep },
    };
    spots.push({ team: t.id, x: cx, y: L.floor, w: Math.min(L.cw * 0.9, 460) });
  });
  el.append(root);
  V.root = root;
  light('spots', spots);
  for (const t of teams) light('level', t.id, LV.sleep);
  rise(ctx.gsap, root.querySelectorAll('.bs-card'), { y: 60, stagger: 0.06 });
  ctx.gsap.from(ringBox, { scale: 0.85, opacity: 0, duration: 0.6, ease: 'expo.out' });
}

export function unmount() { V = null; }

export function setMembers(team, list) {
  const C = V && V.cards[team]; if (!C) return;
  const have = new Map([...C.lamps.children].map(x => [x.dataset.pid, x]));
  C.lamps.replaceChildren();
  for (const p of list) {
    const l = have.get(p.pid) || X.el('i');
    l.dataset.pid = p.pid;
    l.classList.toggle('off', !p.on);
    C.lamps.append(l);
  }
}

// ---------- 매 프레임 ----------
export function frame(t, f) {
  if (!V) return;
  if (V.guide) {
    // 빛 원반이 커져서 고리에 닿는 순간이 다음 박자
    V.disc.setAttribute('r', f.nextOn ? (RING * f.frac).toFixed(1) : '0');
    V.disc.style.opacity = f.nextOn ? String(0.25 + 0.75 * f.frac) : '0';
    const pulse = f.lastOn ? Math.exp(-f.since / 120) : 0;
    V.ring.style.strokeWidth = String(6 + 8 * pulse);
    V.halo.style.opacity = String(0.14 + 0.5 * pulse);
    V.ringBox.classList.toggle('strong', pulse > 0.2 && f.strong);
    const b = f.lastOn ? Math.min(1, f.since / 450) : 1;
    V.burst.setAttribute('r', (RING + 60 * b).toFixed(1));
    V.burst.style.opacity = String(f.lastOn ? (1 - b) * 0.55 : 0);
    V.bpmEl.style.transform = `scale(${(1 + 0.04 * pulse).toFixed(4)})`;
  }
  for (const C of Object.values(V.cards)) drawEcg(C, t);
}

// 안내가 있는 박자 k가 울렸다: 박자 수를 올리고 모든 조명이 약하게 숨 쉰다
export function onBeat(k, T, b) {
  if (!V) return;
  if (k >= 0) V.pnum.textContent = String(k + 1);
  V.state.textContent = b.countIn ? '듣고 준비' : '';
  for (const id of Object.keys(V.cards)) light('pulse', Number(id), b.strong ? 0.35 : 0.2);
}

// 3라운드: 안내가 꺼진다 = 빛 고리가 깜박이다 꺼지고 모든 조명이 어두워진다
export function setGuide(on, instant) {
  if (!V || on === V.guide) return;
  V.guide = on;
  if (on) return;
  const g = X.gsap;
  V.disc.setAttribute('r', '0'); V.disc.style.opacity = '0';
  V.burst.style.opacity = '0';
  V.ring.style.strokeWidth = '';
  V.ringBox.classList.remove('strong');
  V.pnum.textContent = '?';
  V.state.textContent = '메트로놈 꺼짐';
  for (const id of Object.keys(V.cards)) light('level', Number(id), LV.dark);
  if (instant) { V.ringBox.classList.add('off'); return; }
  // 전등이 나가듯 두어 번 깜박이고 꺼진다
  g.timeline()
    .set(V.ringBox, { '--on': 1 })
    .to(V.ringBox, { '--on': 0.15, duration: 0.06 }, 0.0)
    .to(V.ringBox, { '--on': 0.9, duration: 0.05 }, 0.12)
    .to(V.ringBox, { '--on': 0.05, duration: 0.05 }, 0.24)
    .to(V.ringBox, { '--on': 0.6, duration: 0.04 }, 0.34)
    .to(V.ringBox, { '--on': 0, duration: 0.25, ease: 'power2.in' }, 0.42)
    .add(() => V && V.ringBox.classList.add('off'), 0.7)
    .fromTo(V.state, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power3.out' }, 0.55);
  for (const C of Object.values(V.cards)) g.to(C.lit, { v: LV.dark, duration: 0.5, ease: 'power2.in', delay: 0.42, onUpdate: () => C.el.style.setProperty('--lit', C.lit.v.toFixed(3)) });
}

// 팀원 탭: 그 사람 불빛이 판정 색으로 켜지고, 팀 심전도에 빛 파형이 더해진다
export function onHit(team, pid, h) {
  const C = V && V.cards[team]; if (!C) return;
  C.taps.push({ tau: h.tau, a: h.weight });
  const lamp = C.lamps.querySelector(`[data-pid="${pid}"]`);
  if (lamp) lightLamp(lamp, h.hidden ? 'hid' : 'g' + h.grade, V.info.P * 0.55);
}

function lightLamp(lamp, cls, holdMs) {
  const g = X.gsap;
  lamp.classList.remove('g0', 'g1', 'g2', 'g3', 'hid', 'sync');
  void lamp.offsetWidth;
  lamp.classList.add(cls);
  g.killTweensOf(lamp);
  g.fromTo(lamp, { scale: 1.35 }, { scale: 1, duration: 0.25, ease: 'back.out(3)' });
  g.delayedCall(Math.max(0.3, holdMs / 1000), () => lamp.classList.remove(cls));
}

// 팀 전원이 박자 k를 맞혔다: 그 조 조명이 번쩍, 카드 윗변이 밝아지고, 로봇이 뛰고, 싱크 칸이 하나 찬다
export function onSync(team, k, n) {
  const C = V && V.cards[team]; if (!C) return;
  const g = X.gsap;
  light('pulse', team, 1);
  for (const l of C.lamps.children) if (!l.classList.contains('off')) lightLamp(l, 'sync', V.info.P * 0.5);
  const base = V.guide ? LV.awake : LV.dark;
  g.killTweensOf(C.lit);
  g.fromTo(C.lit, { v: 1.8 }, { v: base, duration: 0.6, ease: 'power2.out', onUpdate: () => C.el.style.setProperty('--lit', C.lit.v.toFixed(3)) });
  setCount(C, n, false);
}

export function setSyncs(team, n) {
  const C = V && V.cards[team]; if (!C) return;
  setCount(C, n, true);
}

function setCount(C, n, instant) {
  const g = X.gsap, prev = C.step;
  C.step = n;
  C.sc.textContent = String(n);
  C.cells.forEach((s, i) => s.classList.toggle('on', i < n));
  if (n > 0 && !C.awake) wake(C, instant);
  if (instant || n <= prev) return;
  const cell = C.cells[n - 1];
  if (cell) g.fromTo(cell, { scaleY: 1.8 }, { scaleY: 1, duration: 0.35, ease: 'back.out(3)' });
  g.fromTo(C.sc, { y: -10, opacity: 0.4 }, { y: 0, opacity: 1, duration: 0.3, ease: 'power3.out' });
  // 몸(.bod)이 뛴다. 깨어나는 효과는 안쪽 그림(.img)에 걸려 있어 서로 끊지 않는다
  g.killTweensOf(C.bod);
  g.timeline()
    .to(C.bod, { y: -26, duration: 0.14, ease: 'power2.out' })
    .to(C.bod, { y: 0, duration: 0.16, ease: 'power2.in' })
    .fromTo(C.bod, { scaleY: 0.86, transformOrigin: '50% 100%' }, { scaleY: 1, transformOrigin: '50% 100%', duration: 0.3, ease: 'back.out(3)' });
}

// 첫 싱크: 잠든 로봇이 깨고 그 조 조명이 켜진다
function wake(C, instant) {
  C.awake = true;
  C.bot.classList.remove('sleep');
  const img = X.robot(C.id, 'awake', 'img');
  C.bod.replaceChildren(img);
  if (V.guide) {
    light('level', C.id, LV.awake);
    if (instant) { C.lit.v = LV.awake; C.el.style.setProperty('--lit', String(LV.awake)); }
  }
  if (!instant) X.gsap.fromTo(img, { scale: 0.8, filter: 'brightness(2)' }, { scale: 1, filter: 'brightness(1)', duration: 0.5, ease: 'back.out(2.4)', clearProps: 'filter' });
}

// 박자 k 팀 판정: 싱크 못 한 조는 카드에 "4/5명"을 잠깐 띄운다
export function onJudge(k, res) {
  if (!V) return;
  const g = X.gsap;
  for (const [tid, r] of Object.entries(res)) {
    if (r.sync || !r.exp) continue;
    const C = V.cards[tid]; if (!C) continue;
    const tag = X.el('div', 'bs-part num', `${r.hit}/${r.exp}명`);
    C.ecg.append(tag);
    g.timeline({ onComplete: () => tag.remove() })
      .fromTo(tag, { y: 8, opacity: 0 }, { y: 0, opacity: 1, duration: 0.18, ease: 'power2.out' })
      .to(tag, { y: -10, opacity: 0, duration: 0.3, ease: 'power2.in' }, Math.max(0.25, V.info.P * 0.4 / 1000));
  }
}

// 모든 조가 같은 박자에 싱크: 고리 안 상태 줄에 잠깐 띄운다
export function onAllSync() {
  if (!V || !V.guide) return;
  const st = V.state, g = X.gsap;
  st.textContent = '전체 싱크';
  g.killTweensOf(st);
  g.fromTo(st, { scale: 1.3, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.25, ease: 'back.out(2.5)' });
  g.delayedCall(Math.max(0.4, V.info.P * 0.7 / 1000), () => { if (V && V.state === st && st.textContent === '전체 싱크') st.textContent = ''; });
}

export function onEnd() { if (V && V.guide) V.state.textContent = '끝'; }

// ---------- 팀 심전도: 팀색 빛 선 ----------
function sizeCanvas(C) {
  const w = C.cv.clientWidth, h = C.cv.clientHeight;
  if (!w || !h) return false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  C.cv.width = Math.round(w * dpr); C.cv.height = Math.round(h * dpr);
  C.w = w; C.h = h; C.g2 = C.cv.getContext('2d');
  C.g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  C.buf = new Float32Array(Math.ceil(w) + 2);
  C.col = { line: cssVar(C.el, '--tc'), light: cssVar(C.el, '--beat-light') };
  return true;
}

function drawEcg(C, t) {
  if (!C.w && !sizeCanvas(C)) return;
  const { w: W, h: H, g2: g, col } = C, I = V.info;
  const nowX = W * ECG_PAST / (ECG_PAST + ECG_FUTURE), pxms = nowX / ECG_PAST;
  const xOf = (tau) => nowX + (tau - t) * pxms;
  const base = H * 0.64, amp = H * 0.54;
  g.clearRect(0, 0, W, H);
  g.strokeStyle = col.light;
  // 박자 눈금(안내가 있는 박자만): 다가오는 박자는 밝게
  const kA = Math.ceil((t - ECG_PAST - I.T0) / I.P), kB = Math.floor((t + ECG_FUTURE - I.T0) / I.P);
  for (let k = Math.max(0, kA); k <= Math.min(I.n - 1, kB, I.guide - 1); k++) {
    const x = xOf(I.T0 + k * I.P), ahead = x > nowX;
    g.globalAlpha = ahead ? 0.32 : 0.09; g.lineWidth = ahead ? 2 : 1.5;
    g.beginPath(); g.moveTo(x, 4); g.lineTo(x, H - 4); g.stroke();
  }
  g.globalAlpha = 0.16; g.lineWidth = 1.5; g.setLineDash([3, 6]);
  g.beginPath(); g.moveTo(nowX, 0); g.lineTo(nowX, H); g.stroke(); g.setLineDash([]);
  // 탭마다 파형을 더한다. 높이는 1/접속 인원이라 전원이 같이 누르면 큰 빛 뾰족 하나, 흩어지면 낮은 뾰족 여러 개
  const buf = C.buf; buf.fill(0);
  const keep = [];
  for (const tp of C.taps) {
    if (tp.tau < t - ECG_PAST - 400) continue;
    keep.push(tp);
    const x = xOf(tp.tau);
    const x0 = Math.max(0, Math.floor(x + QRS[0][0] * pxms)), x1 = Math.min(Math.floor(nowX), Math.ceil(x + QRS[QRS.length - 1][0] * pxms));
    for (let i = x0; i <= x1; i++) buf[i] += tp.a * qrs((i - x) / pxms);
  }
  C.taps = keep;
  const end = Math.floor(nowX), yAt = (i) => base - Math.max(-0.45, Math.min(1.12, buf[i] || 0)) * amp;
  const path = () => { g.beginPath(); for (let i = 0; i <= end; i++) { if (i === 0) g.moveTo(i, yAt(i)); else g.lineTo(i, yAt(i)); } };
  // 넓고 흐린 빛 + 가는 심선 두 번 그려 빛 선처럼
  g.globalAlpha = 0.35; g.strokeStyle = col.line; g.lineWidth = 7; g.lineJoin = 'round'; g.shadowColor = col.line; g.shadowBlur = 18;
  path(); g.stroke();
  g.globalAlpha = 1; g.shadowBlur = 6; g.lineWidth = 2.5;
  path(); g.stroke();
  g.shadowBlur = 0;
  g.fillStyle = col.light; g.beginPath(); g.arc(end, yAt(end), 4, 0, Math.PI * 2); g.fill();
}

// ---------- 결과: 왼쪽 1위 로봇(조명 모음), 오른쪽 유리 줄 ----------
export function result(el, R, ctx) {
  X = ctx;
  const n = R.rows.length, rv = R.reveal, g = ctx.gsap;
  const wrap = ctx.el('div', 'bs-res' + (n >= 5 ? ' many' : '') + (rv ? ' r3' : ''));
  wrap.innerHTML = `<div class="lb">${R.practice ? '연습 결과' : R.single ? '결과' : '라운드 결과'}</div><div class="sub">${R.text.score}</div>`;
  const first = R.rows[0];
  const hero = ctx.teamVars(ctx.el('div', 'bs-hero'), ctx.team(first.team));
  hero.append(ctx.robot(first.team, 'awake', 'img'));
  hero.append(ctx.el('div', 'hn', `<i></i>${ctx.team(first.team).name}`));
  wrap.append(hero);
  const list = ctx.el('div', 'rows');
  const ms = (v) => v == null ? '-' : String(v);
  R.rows.forEach((row, i) => {
    const t = ctx.team(row.team);
    const r = ctx.teamVars(ctx.el('div', 'row bs-gl glass' + (row.rank === 1 ? ' first' : '')), t);
    r.style.setProperty('--lit', row.rank === 1 ? '1' : '0.3');
    const stats = rv
      ? `<div class="st"><div><b class="num">${ms(row.gAvg)}</b><i>ms</i><span class="lb">안내 있을 때</span></div><svg class="arr" viewBox="0 0 40 24"><path d="M2 12 H32 M24 4 L34 12 L24 20"/></svg><div class="hot"><b class="num">${ms(row.hAvg)}</b><i>ms</i><span class="lb">안내 없을 때</span></div></div>`
      : `<div class="st"><div><b class="num">${ms(row.avg)}</b><i>ms</i><span class="lb">평균 어긋남</span></div><div><b class="num">${ms(row.jit)}</b><i>ms</i><span class="lb">들쭉날쭉</span></div></div>`;
    r.innerHTML = `<div class="rk num">${row.rank}위</div><div class="th"></div><div class="nm"><i></i>${t.name}</div>
      ${rv ? '<div class="drift"></div>' : ''}
      <div class="sv"><div><b class="num">${row.syncs}</b><span class="lb">싱크</span></div><div><b class="num">${row.rate}</b><span class="lb">맞힌 %</span></div></div>
      ${stats}<div class="pt num">${R.practice ? '' : `+${row.pts}<small>점</small>`}</div>`;
    r.querySelector('.th').append(ctx.robot(row.team, row.syncs > 0 ? 'awake' : 'sleep', 'img'));   // 판에서처럼 한 번이라도 싱크하면 깬 그림
    if (rv) driftStrip(r.querySelector('.drift'), rv, row.team, ctx, 0.5 + (n - 1 - i) * 0.22 + 0.3);
    list.append(r);
  });
  wrap.append(list);
  wrap.append(ctx.el('div', 'legend', R.text.legend));
  el.append(wrap);
  // 꼴찌부터 아래에서 떠오르고, 마지막에 1위 조로 조명이 모인다
  const rows = [...list.children].reverse();
  rise(g, rows, { duration: 0.5, stagger: 0.22, delay: 0.5 });
  const tFirst = 0.5 + n * 0.22 + 0.2;
  g.from(hero, { opacity: 0, y: 30, duration: 0.7, ease: 'expo.out', delay: tFirst });
  g.from(wrap.querySelector('.legend'), { opacity: 0, duration: 0.4, delay: tFirst + 0.3 });
  // 1위 자리(3라운드는 1위 줄의 로봇 칸, 그 밖은 왼쪽 큰 로봇)에 조명을 두고, 1위가 나올 때 모든 조명을 그리로 모은다
  g.delayedCall(0.05, () => {
    if (!wrap.isConnected) return;
    const p = toStage(rv ? list.firstElementChild.querySelector('.th') : hero.querySelector('.img'));
    light('spots', [{ team: first.team, x: p.x, y: p.y, w: Math.max(260, p.w * 1.3) }]);
  });
  g.delayedCall(tFirst, () => { light('focus', first.team); light('level', first.team, 1); light('pulse', first.team, 1); });
}

// 3라운드: 가운데 선이 실제 박자, 점이 팀원이 누른 때(위로 갈수록 늦게). 점이 선에서 출발해 어긋난 만큼 튀어 나가고 팀 평균선이 그려진다
function driftStrip(box, rv, tid, ctx, delay) {
  const N = Math.max(1, rv.n), L = 3, Rr = 87;
  const gx = (k) => L + (k / Math.max(1, N - 1)) * (Rr - L);
  const gy = (d) => 50 - Math.max(-1, Math.min(1, d / rv.scale)) * 40;
  if (rv.guide > 0 && rv.guide < N) {
    const gz = ctx.el('div', 'gz', '<span>안내</span>');
    gz.style.width = `${gx(rv.guide - 0.5)}%`;
    box.append(gz);
  }
  box.append(ctx.el('div', 'zl'), ctx.el('span', 'lt', '늦게'), ctx.el('span', 'er', '빠르게'));
  const pts = (rv.pts && rv.pts[tid]) || [];
  const rows = Math.max(1, ...pts.map(p => (p[2] || 0) + 1));
  const tl = ctx.gsap.timeline({ delay });
  const byK = {};
  for (const [k, d, m] of pts) {
    (byK[k] = byK[k] || []).push(d);
    const dot = ctx.el('b', 'pt' + (k >= rv.guide ? ' h' : ''));
    dot.style.left = `calc(${gx(k)}% + ${((m || 0) - (rows - 1) / 2) * 3}px)`;
    dot.style.top = '50%';
    box.append(dot);
    tl.to(dot, { top: `${gy(d)}%`, duration: 0.5, ease: 'back.out(1.6)' }, k * 0.04);
  }
  const ks = Object.keys(byK).map(Number).sort((a, b) => a - b);
  if (ks.length > 1) {
    const line = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', class: 'ml' });
    const pl = svg('polyline', {
      points: ks.map(k => `${gx(k).toFixed(2)},${gy(byK[k].reduce((a, b) => a + b, 0) / byK[k].length).toFixed(2)}`).join(' '),
      'vector-effect': 'non-scaling-stroke',
    }, line);
    box.append(line);
    tl.fromTo(pl, { drawSVG: '0%' }, { drawSVG: '100%', duration: 0.9, ease: 'power2.inOut', immediateRender: true }, 0.25);
  }
}

// ---------- 최종 ----------
export function final(el, F, ctx) {
  ctx.defaultFinal(el, F.s);
  const host = el.querySelector('.final') || el;
  // 셸 시상대를 가리지 않게 왼쪽 위 빈자리에 유리 카드로 둔다
  const card = ctx.el('div', 'bs-tease bs-gl glass');
  card.innerHTML = `${F.classAvg != null ? `<div class="lb">오늘 우리 반 평균 어긋남</div><div class="v num">${F.classAvg}<i>ms</i></div>` : ''}<div class="nx">${F.text.next}</div>`;
  host.append(card);
  rise(ctx.gsap, card, { y: 30, duration: 0.6, delay: 2.4 });
}
