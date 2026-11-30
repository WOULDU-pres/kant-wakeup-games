// Big-screen shell shared by every game: stage scaling, lobby with QR, round intro, 3-2-1 countdown,
// timer, default result bars, final podium, host controls, sounds. The game adds its play board.
// Look: design system B (_work/DESIGN_SYSTEM_B.md). The three.js stage behind the DOM is public/core/stage3d.js (ctx.stage).
//
// public/games/<id>/screen.js default-exports (all optional except mountPlay):
//   meta: { title, sub, goText?, goColor? }  shown in the lobby (falls back to server title); goText/goColor = countdown GO word and color
//   intro(artEl, round, ctx)                draw something for this round over the key visual panel
//   mountPlay(el, ctx)                      build the board (called when the countdown starts)
//   updatePlay(s, ctx)                      every state message during 'count' and 'play' (~20 Hz)
//   frame(t, ctx)                           every animation frame during 'count'/'play' (t = server ms)
//   event(ev, ctx)                          one-shot server events (room.event(kind, data))
//   unmountPlay(ctx)
//   result(el, s, ctx)                      draw the round result (call ctx.defaultResult(el, s) for the bars)
//   final(el, s, ctx)                       draw the final (ctx.defaultFinal(el, s))
// ctx.stage: spots, level, pulse, particles, focus, mood, flash, glow, unglow (see stage3d.js). The shell calls mood() every phase
// and spots() in the lobby, result and final; before mountPlay it clears the spots so the board sets its own.
import { Net } from './net.js';
import { sfx } from './sfx.js';
import { createStage } from './stage3d.js';

const gsap = window.gsap, K = window.K;
if (K && K.setup) K.setup();

const TEAMS_ALL = await (await fetch('/core/teams.json')).json();
const GAME_ID = location.pathname.split('/')[2];
const params = new URLSearchParams(location.search);
const G = (await import(`/games/${GAME_ID}/screen.js`)).default || {};
const cfg = await (await fetch('/api/config')).json().catch(() => ({}));

const $ = (sel, root = document) => root.querySelector(sel);
function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function teamVars(e, t) { e.style.setProperty('--tc', t.color); e.style.setProperty('--tink', t.ink); return e; }

// ---------- stage ----------
const stage = $('#stage');
function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  stage.style.transform = `translate(${(innerWidth - 1920 * s) / 2}px, ${(innerHeight - 1080 * s) / 2}px) scale(${s})`;
}
addEventListener('resize', fit); fit();

const hdr = $('#hdr'), main = $('#main'), fx = $('#fx'), timer = $('#timer'), tleft = $('#tleft');

// ---------- state ----------
let code = null, nTeams = Number(params.get('teams')) || 4, roster = [], S = null, title = '';
let shown = { phase: null, ri: null }, playMounted = false, countFx = null;

const teams = () => TEAMS_ALL.slice(0, nTeams);
const team = (id) => TEAMS_ALL.find(t => t.id === id);
const members = (id) => roster.filter(p => p.team === id);

function robot(id, mood = 'sleep', cls = 'robot') {
  const t = team(id);
  const img = new Image();
  img.className = cls;
  img.alt = t ? t.name : '';
  img.src = `/assets/img/robot${id}-${mood}.png`;
  img.onerror = () => {
    const d = teamVars(el('div', 'rph ' + cls, String(id)), t);
    for (const k of ['width', 'height', 'maxWidth', 'maxHeight', 'margin']) if (img.style[k]) d.style[k] = img.style[k];   // keep the size the caller gave the image (not opacity/transform from a running tween)
    img.replaceWith(d);
  };
  return img;
}

const joinUrl = () => `${(cfg.publicUrl || location.origin).replace(/\/$/, '')}/${code}`;
const joinShort = () => joinUrl().replace(/^https?:\/\//, '');

const net = new Net({
  onOpen: () => net.send({ t: 'hello', role: 'screen', game: GAME_ID, code: sessionStorage.getItem('room:' + GAME_ID), teams: nTeams }),
  onMsg: onMsg,
  onStatus: (on) => $('#offline').classList.toggle('on', !on),
});

const ctx = {
  gsap, K, sfx, net, el, teamVars, robot, fx, stage,
  teams, team, members, roster: () => roster,
  serverNow: () => net.serverNow(), perfAt: (T) => net.perfAt(T),
  state: () => S, code: () => code, joinUrl,
  defaultResult, defaultFinal,
  send: (cmd, arg) => net.send({ t: 'ctl', cmd, arg }),
  // three.js stage: no-op defaults, replaced below by public/core/stage3d.js
  stage: { spots() {}, level() {}, pulse() {}, particles() {}, focus() {}, mood() {}, flash() {}, glow() {}, unglow() {}, mode() { return null; }, onMode() {}, cycleMode() {} },
};
// ?lite=1: 처음부터 가벼운 모드(블룸 끔, 노이즈 없음, 유리 블러 줄임)
const LITE = ['1', 'true', 'on'].includes(params.get('lite'));
// ?stage=off: 무대를 아예 만들지 않는다(비교·비상용). CSS 바탕만 남는다
if (params.get('stage') === 'off') { const info = { name: 'off', label: '무대 끔', auto: false }; Object.assign(ctx.stage, { mode: () => info, onMode: (cb) => cb(info) }); }
else try { Object.assign(ctx.stage, createStage(stage, { teamColor: (id) => (team(id) || {}).color, lite: LITE })); }
catch (e) { console.warn('stage3d failed', e); }
window.__ctx = ctx;

// stage coordinates (1920×1080) of an element, from layout (transforms ignored, so a card still flying in gives its final place)
function stagePos(e) {
  let x = 0, y = 0;
  for (let n = e; n && n !== stage; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
  return { x, y, w: e.offsetWidth, h: e.offsetHeight };
}
// a light on the floor under a robot element
function spotUnder(e, teamId, w) {
  const p = stagePos(e);
  return { team: teamId, x: p.x + p.w / 2, y: p.y + p.h, w: w || p.w * 1.5 };
}

function onMsg(m) {
  if (m.t === 'welcome') {
    code = m.code; nTeams = m.nTeams; roster = m.roster || []; title = (G.meta && G.meta.title) || m.title;
    sessionStorage.setItem('room:' + GAME_ID, code);
    document.title = `${title} · ${code}`;
    shown = { phase: null, ri: null };
    renderHeader();
    return;
  }
  if (m.t === 'roster') { roster = m.roster; if (S && S.phase === 'lobby') updateLobby(); return; }
  if (m.t === 'teams') { nTeams = m.nTeams; if (S && S.phase === 'lobby') { shown.phase = null; } return; }
  if (m.t === 'ev') {
    if (m.kind === 'join' && S && S.phase === 'lobby') { sfx.play('join'); popName(m.pid); }
    G.event && G.event(m, ctx);
    return;
  }
  if (m.t === 'state') { S = m.s; nTeams = S.nTeams || nTeams; render(); return; }
  if (m.t === 'err') console.warn(m.msg);
}

// ---------- header ----------
function renderHeader() {
  hdr.innerHTML = '';
  hdr.append(el('div', 'gtitle', title));
  const rc = el('div', 'rchip'); rc.id = 'rchip'; hdr.append(rc);
  hdr.append(el('div', 'spacer'));
  const mj = el('div', 'mini-join'); mj.id = 'minijoin';
  mj.innerHTML = `<span>입장 <b>${joinShort()}</b></span><img src="/qr.svg?d=${encodeURIComponent(joinUrl())}" alt="">`;
  hdr.append(mj);
}
function updateHeader() {
  const rc = $('#rchip'), mj = $('#minijoin');
  if (!rc) return;
  const R = S.round;
  if (S.phase === 'lobby' || !R.r) { rc.style.visibility = 'hidden'; }
  else if (S.phase === 'final') { rc.style.visibility = 'visible'; rc.innerHTML = '<b>최종 결과</b>'; }
  else {
    rc.style.visibility = 'visible';
    const scored = R.list.slice(0, R.i + 1).filter(x => !x.practice).length;
    rc.innerHTML = R.r.practice ? `<b>연습</b> · ${R.r.title}` : R.scoredN === 1 ? `<b>단판 승부</b> · ${R.r.title}` : `<b>라운드 ${scored}/${R.scoredN}</b> · ${R.r.title}`;
  }
  mj.style.visibility = S.phase === 'lobby' ? 'hidden' : 'visible';
  hdr.querySelector('.gtitle').style.visibility = S.phase === 'lobby' ? 'hidden' : 'visible';
}

// ---------- render by phase ----------
function render() {
  updateHeader();
  const ph = S.phase, ri = S.round.i;
  const same = shown.phase === ph && shown.ri === ri;
  const playish = (p) => p === 'count' || p === 'play';
  if (!same) {
    const from = shown.phase;
    shown = { phase: ph, ri };
    if (playish(ph) && playish(from) && playMounted) {
      // count → play: keep the board
    } else {
      if (playMounted) { G.unmountPlay && G.unmountPlay(ctx); playMounted = false; }
      swap(build(ph));
    }
    enterPhase(ph, from);
  }
  if (playish(ph) && G.updatePlay) G.updatePlay(S, ctx);
}

// glass layers rise from depth: a little from below and from blur to sharp
function swap(layer) {
  const old = main.firstElementChild;
  main.append(layer);
  if (old) gsap.to(old, { opacity: 0, scale: 0.985, duration: 0.24, ease: 'power2.in', onComplete: () => old.remove() });
  gsap.fromTo(layer, { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.42, ease: 'power3.out', clearProps: 'transform' });
}

const MOOD = { lobby: 'lobby', intro: 'intro', count: 'play', play: 'play', result: 'result', final: 'final' };
function build(ph) {
  const L = el('div', 'layer');
  ctx.stage.mood(MOOD[ph] || 'play');
  if (ph !== 'lobby') ctx.stage.spots([]);
  if (ph === 'lobby') buildLobby(L);
  else if (ph === 'intro') buildIntro(L);
  else if (ph === 'count' || ph === 'play') { G.mountPlay && G.mountPlay(L, ctx); playMounted = true; }
  else if (ph === 'result') { if (G.result) G.result(L, S, ctx); else defaultResult(L, S); }
  else if (ph === 'final') { if (G.final) G.final(L, S, ctx); else defaultFinal(L, S); }
  return L;
}

function enterPhase(ph, from) {
  ctx.stage.mood(MOOD[ph] || 'play');
  gsap.to([timer, tleft], { opacity: (ph === 'count' || ph === 'play') ? 1 : 0, duration: 0.3 });
  if (ph === 'count') startCountdown();
  if (ph === 'play' && from !== 'count') startCountdown();   // reconnect mid-round
  if (ph === 'result' || ph === 'final' || ph === 'intro') sfx.play('whoosh', 0.6);
}

// ---------- lobby ----------
function buildLobby(L) {
  const wrap = el('div', 'lobby');
  const sub = (G.meta && G.meta.sub) || '';
  const head = el('div', 'lhead');
  head.innerHTML = `<div class="ttl">${title}</div>${sub ? `<div class="sub">${sub}</div>` : ''}`;
  const qr = el('div', 'glass qrcard');
  qr.innerHTML = `<div class="code"><img src="/qr.svg?d=${encodeURIComponent(joinUrl())}" alt="입장 QR"></div>
    <div class="addr">${joinShort()}</div><div class="hint">휴대폰 카메라로 QR을 찍어 들어오세요</div><div class="count" id="lcount"></div>`;
  const n = teams().length;
  const row = el('div', 'lteams n' + n); row.id = 'lteams';
  row.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
  for (const t of teams()) {
    const c = teamVars(el('div', 'tcol'), t);
    c.dataset.team = t.id;
    const rb = el('div', 'rbox');
    rb.append(robot(t.id, 'sleep'), el('i', 'floorshadow'));
    const card = el('div', 'glass card');
    card.innerHTML = `<div class="thead"><div class="tname">${t.name}</div><div class="tcount num">0명</div></div><div class="names"></div>`;
    c.append(rb, card);
    row.append(c);
  }
  wrap.append(head, qr, row);
  L.append(wrap);
  requestAnimationFrame(() => {
    fitTitle(head.querySelector('.ttl'), 1300, 132, 88);
    fitTitle(qr.querySelector('.addr'), 340, 34, 20);
    updateLobby();
    ctx.stage.spots([...row.children].map(c => spotUnder(c.querySelector('.rbox > :first-child'), Number(c.dataset.team), c.offsetWidth * 0.9)));
    lobbyLevels();
  });
  const tl = gsap.timeline({ delay: 0.05 });
  tl.fromTo(head.children, { y: 34, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55, stagger: 0.1, ease: 'expo.out' }, 0)
    .fromTo(qr, { y: 50, scale: 0.94, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.6, ease: 'expo.out' }, 0.15)
    .fromTo(row.querySelectorAll('.card'), { y: 60, scale: 0.94, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.55, stagger: 0.07, ease: 'expo.out' }, 0.2)
    .fromTo(row.querySelectorAll('.rbox'), { opacity: 0 }, { opacity: 1, duration: 0.5, stagger: 0.07 }, 0.3);
}

// one line if it fits (shrinking from max to min), otherwise two balanced lines at min
function fitTitle(t, maxW, max, min) {
  if (!t) return;
  t.classList.remove('wrap');
  let fs = max; t.style.fontSize = fs + 'px';
  while (t.scrollWidth > maxW && fs > min) { fs -= 4; t.style.fontSize = fs + 'px'; }
  if (t.scrollWidth > maxW) t.classList.add('wrap');
}

function lobbyLevels() {
  for (const t of teams()) {
    const n = members(t.id).length;
    ctx.stage.level(t.id, Math.min(0.62, 0.22 + 0.06 * n));
    const card = document.querySelector(`.tcol[data-team="${t.id}"] .card`);
    if (card) card.style.setProperty('--lit', Math.min(1, 0.25 + 0.12 * n).toFixed(2));
  }
}

function updateLobby() {
  const box = $('#lteams');
  if (!box) return;
  for (const c of box.children) {
    const id = Number(c.dataset.team);
    const ms = members(id);
    c.querySelector('.tcount').textContent = `${ms.length}명`;
    const names = c.querySelector('.names');
    for (const x of [...names.children]) if (!ms.find(p => p.pid === x.dataset.pid)) x.remove();
    for (const p of ms) {
      let chip = names.querySelector(`[data-pid="${p.pid}"]`);
      if (!chip) { chip = teamVars(el('div', 'chipname'), team(id)); chip.dataset.pid = p.pid; names.append(chip); }
      chip.textContent = p.name;
      chip.classList.toggle('off', !p.on);
    }
  }
  const total = roster.length;
  const lc = $('#lcount');
  if (lc) lc.innerHTML = total ? `<b>${total}</b>명 들어왔습니다` : '기다리는 중';
  lobbyLevels();
}

function popName(pid) {
  requestAnimationFrame(() => {
    const chip = document.querySelector(`.chipname[data-pid="${pid}"]`);
    if (!chip) return;
    const col = chip.closest('.tcol');
    const id = col && Number(col.dataset.team);
    gsap.fromTo(chip, { scale: 0.4, opacity: 0, y: 12 }, { scale: 1, opacity: 1, y: 0, duration: 0.36, ease: 'back.out(2.2)' });
    gsap.fromTo(chip, { backgroundColor: team(id).color + '88' }, { backgroundColor: 'rgba(255,255,255,0.08)', duration: 0.7, ease: 'power2.out', clearProps: 'backgroundColor' });
    if (id) ctx.stage.pulse(id, 0.7);
    const rb = col && col.querySelector('.rbox .robot, .rbox .rph');
    if (rb) gsap.fromTo(rb, { y: 0 }, { y: -16, duration: 0.14, yoyo: true, repeat: 1, ease: 'power2.out' });
  });
}

// ---------- intro ----------
function buildIntro(L) {
  const R = S.round.r;
  const scored = S.round.list.slice(0, S.round.i + 1).filter(x => !x.practice).length;
  const wrap = el('div', 'intro');
  const left = el('div');
  left.innerHTML = `<div class="rlabel ${R.practice ? 'practice' : ''}">${R.practice ? '연습 라운드' : S.round.scoredN === 1 ? '단판 승부' : `라운드 ${scored}`}</div>
    <div class="rtitle">${R.title}</div>
    <ul class="rules">${(R.rules || []).map(x => `<li>${x}</li>`).join('')}</ul>`;
  const art = el('div', 'art');
  const kv = new Image(); kv.className = 'kv'; kv.src = `/assets/img/kv-${GAME_ID}.png`; kv.onerror = () => kv.remove();
  art.append(kv);
  wrap.append(left, art);
  L.append(wrap);
  if (G.intro) G.intro(art, R, ctx);
  requestAnimationFrame(() => {
    const t = left.querySelector('.rtitle');
    fitTitle(t, 840, 132, 96);
    let words = [t];
    if (window.SplitText) { try { words = SplitText.create(t, { type: 'words', mask: 'words' }).words; } catch {} }
    const tl = gsap.timeline();
    tl.fromTo(left.querySelector('.rlabel'), { opacity: 0, letterSpacing: '0.6em' }, { opacity: 1, letterSpacing: '0.32em', duration: 0.5, ease: 'power3.out' })
      .from(words, { yPercent: 110, duration: 0.55, stagger: 0.07, ease: 'expo.out' }, 0.08)
      .from(left.querySelectorAll('.rules li'), { y: 20, opacity: 0, duration: 0.4, stagger: 0.14, ease: 'power3.out' }, 0.4)
      .fromTo(art, { y: 60, scale: 0.9, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.6, ease: 'expo.out', clearProps: 'transform' }, 0.12);
  });
}

// ---------- countdown + timer ----------
// the number sits in a glass disc where no robot of the board is, over a dimmed board
function countSpot() {
  const sr = stage.getBoundingClientRect(), sc = sr.width / 1920 || 1;
  const vis = (e) => !e.checkVisibility || e.checkVisibility({ visibilityProperty: true });   // robots still fading in count too
  const boxes = [...main.querySelectorAll('.robot, .rph')].filter(vis).map(e => {
    const r = e.getBoundingClientRect();
    return { x0: (r.left - sr.left) / sc - 24, y0: (r.top - sr.top) / sc - 24, x1: (r.right - sr.left) / sc + 24, y1: (r.bottom - sr.top) / sc + 24 };
  }).filter(b => b.x1 - b.x0 > 30);
  const C = [[960, 540], [960, 360], [960, 740], [560, 540], [1360, 540], [560, 360], [1360, 360], [560, 740], [1360, 740], [300, 540], [1620, 540]];
  let best = C[0], bestA = Infinity;
  for (const [x, y] of C) {
    let a = 0;
    for (const b of boxes) a += Math.max(0, Math.min(x + 210, b.x1) - Math.max(x - 210, b.x0)) * Math.max(0, Math.min(y + 210, b.y1) - Math.max(y - 210, b.y0));
    if (a < bestA - 1) { bestA = a; best = [x, y]; }
    if (a === 0) break;
  }
  return best;
}

function startCountdown() {
  if (countFx) countFx.remove();
  const ov = el('div', 'count-ov');
  ov.innerHTML = '<div class="bg"></div><div class="disc glass"><div class="n"></div></div>';
  const goText = (G.meta && G.meta.goText) || '시작';
  if (G.meta && G.meta.goColor) ov.style.setProperty('--go', G.meta.goColor);
  stage.append(ov);
  countFx = ov;
  const n = ov.querySelector('.n'), disc = ov.querySelector('.disc');
  let last = null;
  const T0 = S.startAt;
  if (net.serverNow() < T0 - 200) {
    for (const k of [3, 2, 1]) if (net.serverNow() < T0 - k * 1000) sfx.at('count', net.perfAt(T0 - k * 1000));
    sfx.at('go', net.perfAt(T0));
  } else { ov.remove(); countFx = null; return; }
  gsap.set(disc, { opacity: 0 });
  requestAnimationFrame(() => { const [x, y] = countSpot(); disc.style.left = x + 'px'; disc.style.top = y + 'px'; });
  const loop = () => {
    if (!countFx || countFx !== ov) return;
    const left = T0 - net.serverNow();
    const label = left > 3000 ? '' : left > 2000 ? '3' : left > 1000 ? '2' : left > 0 ? '1' : goText;
    if (left < -650) {
      gsap.to(ov, { opacity: 0, duration: 0.25, onComplete: () => ov.remove() });
      countFx = null; return;
    }
    if (label !== last) {
      const first = last === null || last === '';
      last = label;
      n.textContent = label;
      n.classList.toggle('go', label === goText);
      if (label) {
        if (first) gsap.fromTo(disc, { opacity: 0, scale: 0.86 }, { opacity: 1, scale: 1, duration: 0.35, ease: 'expo.out' });
        gsap.fromTo(n, { scale: 1.4, opacity: 0, filter: 'blur(12px)' }, { scale: 1, opacity: 1, filter: 'blur(0px)', duration: 0.3, ease: 'expo.out' });
        // 빛이 켜지는 것이 사건: 숫자마다 조 조명이 한 번씩, 시작에서 한꺼번에
        const go = label === goText;
        for (const t of teams()) ctx.stage.pulse(t.id, go ? 1 : 0.45);
        if (go) {
          gsap.to(ov.querySelector('.bg'), { opacity: 0, duration: 0.4 });
          gsap.to(disc, { opacity: 0, scale: 1.08, duration: 0.45, delay: 0.25, ease: 'power2.in' });
        }
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  if (S) sfx.at('end', net.perfAt(S.endAt));
}

let lastSec = null;
function frame() {
  requestAnimationFrame(frame);
  if (!S) return;
  if (S.phase === 'count' || S.phase === 'play') {
    const now = net.serverNow();
    const dur = Math.max(1, S.endAt - S.startAt);
    const left = Math.max(0, Math.min(dur, S.endAt - now));
    timer.firstElementChild.style.transform = `scaleX(${left / dur})`;
    timer.classList.toggle('low', left < 5000 && now > S.startAt);
    const sec = Math.ceil(left / 1000);
    if (sec !== lastSec) { lastSec = sec; tleft.textContent = now < S.startAt ? '' : `${sec}초`; }
    if (G.frame) G.frame(now, ctx);
  }
}
requestAnimationFrame(frame);

// ---------- default result ----------
// glass rows, revealed from the last place up; the winner gets every light (stage.focus).
// Row height follows the team count and the space left under the title, sub line and opts.extra.
function defaultResult(L, s, opts = {}) {
  const res = s.result; if (!res) return;
  const R = s.round.r;
  const wrap = el('div', 'result');
  wrap.innerHTML = `<h2>${opts.title || (R.practice ? '연습 결과' : '라운드 결과')}</h2>${opts.sub ? `<div class="rsub">${opts.sub}</div>` : ''}`;
  const bars = el('div', 'bars');
  const n = res.rows.length;
  bars.dataset.n = n;
  bars.style.setProperty('--rh', (n <= 4 ? 130 : n === 5 ? 108 : 92) + 'px');
  const vals = res.rows.map(r => r.value);
  const max = Math.max(...vals, 1e-9), min = Math.min(...vals);
  const fracs = [];
  for (const row of res.rows) {
    const t = team(row.team);
    const b = teamVars(el('div', 'bar' + (row.rank === 1 ? ' first' : '')), t);
    b.dataset.team = row.team;
    const frac = R.lowerWins ? (row.value > 0 ? min / row.value : 0) : row.value / max;
    fracs.push(Math.max(0.04, Math.min(1, frac)));
    b.innerHTML = `<div class="rk r${row.rank}">${row.rank}</div>`;
    b.append(robot(row.team, row.rank === 1 ? 'awake' : 'sleep'));
    b.append(el('div', 'tn', t.name));
    const tr = el('div', 'track'); const f = el('div', 'fill'); f.style.width = `${fracs[fracs.length - 1] * 100}%`;
    tr.append(f);
    if (!R.practice) {
      const fr = fracs[fracs.length - 1];
      const p = el('div', 'pts' + (fr > 0.72 ? ' in' : ''), `+${row.pts}점`);
      p.style.left = fr > 0.72 ? `calc(${fr * 100}% - 16px)` : `calc(${fr * 100}% + 14px)`;
      if (fr > 0.72) p.style.transform = 'translate(-100%, -50%)';
      tr.append(p);
    }
    b.append(tr);
    b.append(el('div', 'val num', row.label));
    bars.append(b);
  }
  wrap.append(bars);
  if (opts.extra) wrap.append(opts.extra);
  L.append(wrap);
  const rowsEl = [...bars.children];
  requestAnimationFrame(() => {
    // fit the rows into what is left of 1080px
    const top = stagePos(bars).y, ex = opts.extra ? opts.extra.offsetHeight + 18 : 0;
    const avail = 1080 - 56 - top - ex;
    const rh = Math.max(76, Math.min(156, (avail - 14 * (n - 1)) / n));
    bars.style.setProperty('--rh', rh.toFixed(0) + 'px');
    requestAnimationFrame(() => {
      ctx.stage.spots(rowsEl.map(b => spotUnder(b.querySelector('.robot, .rph'), Number(b.dataset.team), rh * 1.7)));
      for (const b of rowsEl) ctx.stage.level(Number(b.dataset.team), 0.16);
    });
  });
  const rev = [...rowsEl].reverse();   // reveal from last place up
  const tl = gsap.timeline({ delay: 0.3 });
  sfx.play('reveal', 0.8);
  rev.forEach((b, i) => {
    const at = 0.25 + i * 0.34;
    const id = Number(b.dataset.team);
    tl.fromTo(b, { y: 40, scale: 0.94, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.45, ease: 'expo.out' }, at)
      .from(b.querySelector('.fill'), { scaleX: 0, duration: 0.6, ease: 'power3.out' }, at + 0.05)
      .from(b.querySelector('.val'), { scale: 0.5, opacity: 0, duration: 0.35, ease: 'back.out(2.2)' }, at + 0.3)
      .add(() => { ctx.stage.pulse(id, 0.75); ctx.stage.level(id, b.classList.contains('first') ? 1 : 0.3); }, at);
  });
  const first = bars.firstElementChild;
  tl.add(() => {
    sfx.play(R.practice ? 'point' : 'win', 0.9);
    ctx.stage.focus(res.rows[0].team);
    ctx.stage.glow(first.querySelector('.val'), { color: '#F2C77A', k: 0.42 });
  }, 0.35 + rev.length * 0.34)
    .fromTo(first, { scale: 1 }, { scale: 1.025, duration: 0.18, yoyo: true, repeat: 1 }, '<');
  return wrap;
}

// ---------- final podium ----------
function defaultFinal(L, s) {
  const st = s.standings;
  const wrap = el('div', 'final');
  wrap.append(el('h2', '', '최종 순위'));
  const pod = el('div', 'podium');
  const order = [st[1], st[0], st[2]].filter(Boolean);
  const H = { 1: 340, 2: 240, 3: 170 };
  for (const r of order) {
    const t = team(r.team);
    const c = teamVars(el('div', 'pcol'), t);
    c.append(robot(r.team, r.rank === 1 ? 'awake' : 'sleep'));
    c.append(el('div', 'tn', t.name));
    c.append(el('div', 'pt num', `${r.pts}점`));
    const b = el('div', 'block', String(r.rank)); b.style.height = (H[r.rank] || 140) + 'px';
    c.append(b);
    c.dataset.rank = r.rank; c.dataset.team = r.team;
    pod.append(c);
  }
  wrap.append(pod);
  if (st.length > 3) {
    const o = el('div', 'others');
    for (const r of st.slice(3)) o.append(el('div', '', `${r.rank}위 ${team(r.team).name} · ${r.pts}점`));
    wrap.append(o);
  }
  L.append(wrap);
  requestAnimationFrame(() => {
    ctx.stage.spots([...pod.children].map(c => { const sp = spotUnder(c.querySelector('.robot, .rph'), Number(c.dataset.team), 330); sp.y -= 24; return sp; }));
    for (const c of pod.children) ctx.stage.level(Number(c.dataset.team), 0);
  });
  const cols = [...pod.children].sort((a, b) => b.dataset.rank - a.dataset.rank);
  const tl = gsap.timeline({ delay: 0.3 });
  sfx.play('reveal');
  cols.forEach((c, i) => {
    const at = 0.2 + i * 0.6;
    const id = Number(c.dataset.team);
    tl.from(c.querySelector('.block'), { scaleY: 0, transformOrigin: '50% 100%', duration: 0.5, ease: 'power3.out' }, at)
      .from([c.querySelector('img, .rph'), c.querySelector('.tn'), c.querySelector('.pt')], { y: -60, opacity: 0, duration: 0.5, ease: 'expo.out', stagger: 0.05 }, at + 0.2)
      .add(() => { ctx.stage.level(id, c.dataset.rank === '1' ? 1 : 0.5); ctx.stage.pulse(id, 0.8); }, at + 0.15);
  });
  tl.add(() => { sfx.play('win'); ctx.stage.focus(st[0].team); }, 0.2 + cols.length * 0.6);
}

// soft sparks from an element's center (screen coords → stage coords); for a game's own celebration
function burst(target, color, n = 24) {
  if (!target) return;
  const r = target.getBoundingClientRect(), sr = stage.getBoundingClientRect();
  const s = sr.width / 1920;
  const x = (r.left + r.width / 2 - sr.left) / s, y = (r.top + r.height / 2 - sr.top) / s;
  for (let i = 0; i < n; i++) {
    const d = el('div');
    const sz = 6 + (i % 4) * 3;
    d.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${sz}px;height:${sz}px;margin:${-sz / 2}px 0 0 ${-sz / 2}px;border-radius:50%;background:${i % 3 === 0 ? '#FFF3E2' : color};box-shadow:0 0 12px ${color}`;
    fx.append(d);
    const ang = (i / n) * Math.PI * 2 + (i % 2 ? 0.2 : -0.15);
    const v = 200 + (i * 53) % 220;
    gsap.to(d, { x: Math.cos(ang) * v, y: Math.sin(ang) * v + 120, opacity: 0, duration: 1.0 + (i % 3) * 0.15, ease: 'power2.out', onComplete: () => d.remove() });
  }
}
ctx.burst = burst;

// ---------- controls ----------
const ctl = $('#ctl');
ctl.innerHTML = `<button class="primary" data-c="next">다음<span class="k">Space</span></button>
  <button data-c="redo">이 라운드 다시<span class="k">R</span></button>
  <button data-c="back">이전<span class="k">←</span></button>
  <select id="teamsel" title="팀 수">${[2, 3, 4, 5, 6].map(n => `<option value="${n}">${n}팀</option>`).join('')}</select>
  <button data-c="reset">처음부터</button>
  <button data-c="mute">소리<span class="k">M</span></button>
  <button data-c="full">전체화면<span class="k">F</span></button>
  <button data-c="home">게임 목록</button>
  <button data-c="quality" class="qmode" id="qmode" title="무대 화질: 누르면 바꿉니다"></button>`;
let hideT = null;
function showCtl() { ctl.classList.add('show'); document.body.classList.remove('hide-cursor'); clearTimeout(hideT); hideT = setTimeout(() => { ctl.classList.remove('show'); document.body.classList.add('hide-cursor'); }, 2500); }
addEventListener('mousemove', showCtl);
ctl.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  cmd(b.dataset.c);
});
ctx.stage.onMode((m) => { const b = $('#qmode'); if (b && m) b.textContent = m.label + (m.auto ? ' · 자동' : ''); });
$('#teamsel').addEventListener('change', (e) => net.send({ t: 'ctl', cmd: 'teams', arg: Number(e.target.value) }));
function cmd(c) {
  sfx.ensure();
  if (c === 'mute') { sfx.toggle(); return; }
  if (c === 'quality') { ctx.stage.cycleMode(); return; }
  if (c === 'full') { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); return; }
  if (c === 'home') { location.href = '/'; return; }
  if (c === 'reset' && !confirm('점수를 지우고 처음부터 할까요? (들어온 사람은 그대로)')) return;
  net.send({ t: 'ctl', cmd: c });
}
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  const k = e.key;
  if (k === ' ' || k === 'ArrowRight' || k === 'Enter' || k === 'PageDown') { e.preventDefault(); cmd('next'); }
  else if (k === 'r' || k === 'R') cmd('redo');
  else if (k === 'ArrowLeft' || k === 'PageUp') cmd('back');
  else if (k === 'm' || k === 'M') cmd('mute');
  else if (k === 'f' || k === 'F') cmd('full');
  else if (k === 'Escape') showCtl();
  if (G.key) G.key(e, ctx);
});

// audio needs one click
const gate = $('#gate');
if (window.__gateClicked || !gate) sfx.load();
else gate.addEventListener('click', async () => { gate.remove(); await sfx.load(); });
setInterval(() => { const sel = $('#teamsel'); if (sel && Number(sel.value) !== nTeams) sel.value = String(nTeams); }, 500);
