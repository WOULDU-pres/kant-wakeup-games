// Phone shell shared by every game: join (team + name), waiting, round rules, synced 3-2-1, results.
//
// public/games/<id>/phone.js default-exports (all optional except mountPlay):
//   mountPlay(el, ctx)        build the controller (called when the countdown starts; el fills the screen under the top bar)
//   updatePlay(s, ctx)        every state message during 'count' and 'play' (~20 Hz). s.g = game.viewPlayer(...)
//   frame(t, ctx)             every animation frame during 'count'/'play' (t = server ms)
//   event(ev, ctx)            one-shot events sent to players (room.event(kind, data, true))
//   unmountPlay(ctx)
//   result(el, s, ctx)        draw the round result for this phone (ctx.defaultResult(el, s) for the plain one)
// ctx.act(msg) sends {t:'act', ...msg} to the server game module.
import { Net } from './net.js';

const gsap = window.gsap;
const TEAMS_ALL = await (await fetch('/core/teams.json')).json();
const code = location.pathname.replace(/\//g, '');
const $ = (s, r = document) => r.querySelector(s);
function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function teamVars(e, t) { e.style.setProperty('--tc', t.color); e.style.setProperty('--tink', t.ink); return e; }

let pid = localStorage.getItem('wk:pid');
if (!pid) { pid = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 20); localStorage.setItem('wk:pid', pid); }

let G = null, gameId = null, title = '', nTeams = 4, you = null, S = null;
let shown = { phase: null, ri: null }, playMounted = false, pickTeam = null;

const root = $('#ph'), top = $('#top'), mainEl = $('#main'), errEl = $('#err');
const team = (id) => TEAMS_ALL.find(t => t.id === id);

function robot(id, mood = 'sleep', cls = 'robot') {
  const t = team(id);
  const img = new Image(); img.className = cls; img.alt = t ? t.name : '';
  img.src = `/assets/img/robot${id}-${mood}.png`;
  img.onerror = () => { const d = teamVars(el('div', 'rph ' + cls, String(id)), t); for (const k of ['width', 'height', 'maxWidth', 'maxHeight', 'margin']) if (img.style[k]) d.style[k] = img.style[k]; img.replaceWith(d); };
  return img;
}

const net = new Net({
  onOpen: () => net.send({ t: 'hello', role: 'player', code, pid }),
  onMsg,
  onStatus: (on) => showErr(on ? '' : '연결이 끊겼습니다. 다시 연결하는 중…'),
});

const ctx = {
  gsap, net, el, teamVars, robot,
  act: (m) => net.send({ t: 'act', ...m }),
  you: () => you, team: () => you && team(you.team), teamOf: team,
  serverNow: () => net.serverNow(), perfAt: (T) => net.perfAt(T),
  state: () => S,
  vibrate: (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} },
  defaultResult,
};
window.__ctx = ctx;

function showErr(msg) { errEl.textContent = msg; errEl.classList.toggle('on', !!msg); }

async function loadGame(id) {
  if (gameId === id && G) return;
  gameId = id;
  G = (await import(`/games/${id}/phone.js`)).default || {};
}

async function onMsg(m) {
  if (m.t === 'err') { showErr(m.msg); if (m.code === 'noroom') renderNoRoom(); return; }
  if (m.t === 'welcome') {
    showErr('');
    title = m.title; nTeams = m.nTeams; you = m.you;
    document.title = title;
    await loadGame(m.game);
    shown = { phase: null, ri: null };
    if (!you) renderJoin(); else renderTop();
    return;
  }
  if (m.t === 'joined') { you = m.you; localStorage.setItem('wk:name', you.name); renderTop(); shown = { phase: null, ri: null }; if (S) render(); else renderWaiting(); return; }
  if (m.t === 'left') { you = null; renderJoin(); return; }
  if (m.t === 'teams') { nTeams = m.nTeams; if (!you) renderJoin(); return; }
  if (m.t === 'ev') { if (G && G.event) G.event(m, ctx); return; }
  if (m.t === 'state') {
    S = m.s;
    if (you && S.team && S.team !== you.team) { you.team = S.team; renderTop(); }
    if (you && G) render();
    return;
  }
}

// ---------- join ----------
function renderNoRoom() {
  top.style.display = 'none';
  mainEl.innerHTML = '';
  const c = el('div', 'ph-center');
  c.innerHTML = `<div class="big">방을 찾지 못했습니다</div><p class="m">큰 화면의 QR을 다시 찍어 주세요.</p>`;
  mainEl.append(c);
}

function renderJoin() {
  top.style.display = 'none';
  root.style.removeProperty('--tc'); root.style.removeProperty('--tink');
  mainEl.innerHTML = '';
  const pad = el('div', 'ph-pad ph-join');
  pad.innerHTML = `<h1>${title}</h1><div class="ph-hero"></div><div class="ph-label">조 고르기</div>`;
  const hero = pad.querySelector('.ph-hero');
  const grid = el('div', 'tpick n' + nTeams);
  function showHero() {
    hero.innerHTML = '';
    if (!pickTeam) return;
    teamVars(root, team(pickTeam));
    const r = robot(pickTeam, 'sleep');
    hero.append(r);
    gsap.fromTo(hero.firstChild, { y: -14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4, ease: 'back.out(2)' });
  }
  for (const t of TEAMS_ALL.slice(0, nTeams)) {
    const b = teamVars(el('button'), t);
    b.type = 'button';
    b.append(robot(t.id, 'awake'));
    b.append(document.createTextNode(t.name));
    b.append(el('i'));
    b.onclick = () => { pickTeam = t.id; grid.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); showHero(); check(); };
    if (pickTeam === t.id) b.classList.add('sel');
    grid.append(b);
  }
  const f = el('div', 'field');
  f.innerHTML = `<label for="nm">이름 입력</label><input id="nm" maxlength="10" autocomplete="off" placeholder="예: 김로봇">`;
  const go = el('button', 'bigbtn', '입장');
  go.disabled = true;
  pad.append(grid, f, el('div', 'ph-gap'), go);
  mainEl.append(pad);
  showHero();
  const nm = $('#nm');
  nm.value = localStorage.getItem('wk:name') || '';
  function check() { go.disabled = !(pickTeam && nm.value.trim()); }
  nm.oninput = check; check();
  nm.onkeydown = (e) => { if (e.key === 'Enter') { nm.blur(); } };
  go.onclick = () => {
    if (go.disabled) return;
    wake();
    net.send({ t: 'join', team: pickTeam, name: nm.value.trim(), pid });
  };
}

function renderTop() {
  const t = team(you.team);
  teamVars(root, t);
  top.style.display = '';
  top.innerHTML = `<div class="me">${t.name}<span>${escapeHtml(you.name)}</span></div>`;
  const b = el('button', '', '팀 바꾸기');
  b.onclick = () => { if (S && S.phase !== 'lobby' && !confirm('게임 중입니다. 팀을 바꿀까요?')) return; pickTeam = you.team; net.send({ t: 'leave' }); };
  top.append(b);
  b.style.display = (!S || S.phase === 'lobby') ? '' : 'none';
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// keep the screen on
let lock = null;
async function wake() { try { if ('wakeLock' in navigator) lock = await navigator.wakeLock.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && you) wake(); });

// ---------- phases ----------
function render() {
  const ph = S.phase, ri = S.round.i;
  const tb = top.querySelector('button'); if (tb) tb.style.display = ph === 'lobby' ? '' : 'none';
  const playish = (p) => p === 'count' || p === 'play';
  if (!(shown.phase === ph && shown.ri === ri)) {
    const from = shown.phase;
    shown = { phase: ph, ri };
    if (!(playish(ph) && playish(from) && playMounted)) {
      if (playMounted) { G.unmountPlay && G.unmountPlay(ctx); playMounted = false; }
      mainEl.innerHTML = '';
      const L = el('div', 'layer'); L.style.cssText = 'position:absolute;inset:0';
      if (ph === 'lobby') buildWaiting(L);
      else if (ph === 'intro') buildIntro(L);
      else if (playish(ph)) { G.mountPlay && G.mountPlay(L, ctx); playMounted = true; }
      else if (ph === 'result') { if (G.result) G.result(L, S, ctx); else defaultResult(L, S); }
      else if (ph === 'final') buildFinal(L);
      mainEl.append(L);
      gsap.fromTo(L, { opacity: 0 }, { opacity: 1, duration: 0.25 });
    }
    if (ph === 'count') countdown();
  }
  if (playish(ph) && G.updatePlay) G.updatePlay(S, ctx);
}

function renderWaiting() { mainEl.innerHTML = ''; const L = el('div', 'layer'); L.style.cssText = 'position:absolute;inset:0'; buildWaiting(L); mainEl.append(L); }
function buildWaiting(L) {
  const c = el('div', 'ph-center');
  c.append(robot(you.team, 'sleep', 'robot sleep'));
  c.append(el('div', 'big', '들어왔습니다!'));
  c.append(el('p', 'm', '곧 시작합니다. 큰 화면을 봐 주세요.'));
  L.append(c);
  gsap.from(c.firstChild, { y: -30, duration: 0.6, ease: 'bounce.out' });
}

function buildIntro(L) {
  const R = S.round.r;
  const scored = S.round.list.slice(0, S.round.i + 1).filter(x => !x.practice).length;
  const pad = el('div', 'ph-pad');
  pad.innerHTML = `<div class="glass ph-card"><div class="ph-label" style="color:${R.practice ? 'var(--mute)' : 'var(--gold)'}">${R.practice ? '연습 라운드' : S.round.scoredN === 1 ? '단판 승부' : `라운드 ${scored}`}</div><h1>${R.title}</h1>
    <ul class="ph-rules">${(R.rules || []).map(x => `<li>${x}</li>`).join('')}</ul></div>
    <p class="m" style="margin-top:18px;text-align:center">시작 신호를 기다려 주세요.</p>`;
  L.append(pad);
  gsap.fromTo(pad.firstChild, { y: 30, opacity: 0, scale: 0.96 }, { y: 0, opacity: 1, scale: 1, duration: 0.45, ease: 'expo.out' });
}

function countdown() {
  const ov = el('div', 'ph-count num');
  mainEl.append(ov);
  const T0 = S.startAt;
  let last = null;
  const loop = () => {
    const left = T0 - net.serverNow();
    if (left < -500 || !ov.isConnected) { ov.remove(); return; }
    const goText = (G && G.meta && G.meta.goText) || '시작';
    const label = left > 3000 ? '' : left > 2000 ? '3' : left > 1000 ? '2' : left > 0 ? '1' : goText;
    if (label !== last) {
      last = label; ov.textContent = label;
      if (label === goText) { ov.classList.add('go'); if (G && G.meta && G.meta.goColor) ov.style.setProperty('--go', G.meta.goColor); ctx.vibrate(80); gsap.to(ov, { opacity: 0, duration: 0.45, delay: 0.1 }); }
      if (label) gsap.fromTo(ov, { scale: 1.4 }, { scale: 1, duration: 0.3, ease: 'expo.out' });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

function frame() {
  requestAnimationFrame(frame);
  if (S && (S.phase === 'count' || S.phase === 'play') && G && G.frame && playMounted) G.frame(net.serverNow(), ctx);
}
requestAnimationFrame(frame);

function defaultResult(L, s) {
  const res = s.result; if (!res) return;
  const row = res.rows.find(r => r.team === you.team);
  const c = el('div', 'ph-center');
  if (!row) { c.innerHTML = '<div class="big">결과를 기다리는 중</div>'; L.append(c); return; }
  c.append(robot(you.team, row.rank === 1 ? 'awake' : 'sleep', row.rank === 1 ? 'robot' : 'robot sleep'));
  c.append(el('div', 'ph-rank num' + (row.rank === 1 ? ' r1' : ''), `${row.rank}위`));
  c.append(el('div', 'big num', row.label));
  if (!s.round.r.practice) c.append(el('p', 'm', `+${row.pts}점`));
  L.append(c);
  gsap.from(c.querySelector('.ph-rank'), { scale: 0.3, duration: 0.5, ease: 'back.out(2.5)' });
  if (row.rank === 1) ctx.vibrate([60, 40, 60]);
}

function buildFinal(L) {
  const row = S.standings.find(r => r.team === you.team);
  const c = el('div', 'ph-center');
  c.append(robot(you.team, row && row.rank === 1 ? 'awake' : 'sleep', row && row.rank === 1 ? 'robot' : 'robot sleep'));
  c.append(el('div', 'ph-label', '최종 순위'));
  c.append(el('div', 'ph-rank num' + (row && row.rank === 1 ? ' r1' : ''), row ? `${row.rank}위` : '-'));
  if (row) c.append(el('div', 'big num', `${row.pts}점`));
  L.append(c);
  gsap.from(c.querySelector('.ph-rank'), { scale: 0.3, duration: 0.6, ease: 'back.out(2.5)' });
}

// block pinch zoom / double-tap zoom on iOS
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
