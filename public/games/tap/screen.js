// 연타 Hz 대결: big screen, design B (calm night stage, frosted glass; _work/DESIGN_SYSTEM_B.md).
//
// The file has two parts.
//   1. INTERPRET (top half): reads the server state on every update, remembers what it saw last, and turns
//      changes into calls on `view`. It also plays every sound and schedules the timed ones (signal light),
//      so a view never has to think about game rules, diffs or audio.
//   2. DRAW (`view`, bottom half): DOM, motion and stage lights (ctx.stage). To restyle the game, replace `view`
//      with another object that has the same functions. Colours come from CSS variables only (core tokens, --tc).
//
// view API (team = team id 1..6, hz values are numbers; calls are idempotent unless named on…):
//   mount(el, { key, teams, ctx })          build the board; key = 'practice' | 'charge' | 'signal' | 'cam30'
//   setLive(on, instant)                    play started: robots and cards come up (hidden during the 3-2-1)
//   unmount()
//   frame(t)                                every animation frame during count/play, t = server ms (idle loops)
//   setClassHz(hz)                          everyone's Hz added up
//   setMembers(team, [{ pid, name }])       the member list of a team changed
//   setMember(team, pid, { hz, on })        one member's live Hz and whether the phone is connected
//   setOnline(team, n)                      connected members of the team
//   setTeamHz(team, { hz, per, hot })       'practice'|'charge'|'signal': big number = team sum hz, per = Hz per person,
//                                           hot = team sum is at or over 30Hz
//   setFocus(team, { hz5, dev, state, note })  'cam30': hz5 = team Hz on the 5-person basis (big number),
//                                           dev = average distance from 30Hz so far (null before it starts),
//                                           state = 'in' (30±2Hz) | 'fast' | 'slow' | 'idle', note = '5명 기준' or ''
//   onInBand(team)                          'cam30': the team came back inside 30±2Hz after ≥0.5 s outside
//   setRank(team, rank | null)              live rank in this round (null = no rank yet)
//   onLeader(team)                          a different team took first place
//   setBattery(team, { bat, lvl, frac }, instant)  'charge'|'signal': bat = full charges as a float (below 0 in
//                                           'signal' after discharging), lvl = completed charges, frac = 0..1 of the next
//   onLevelUp(team, lvl)                    a charge completed; lvl = 1 is the one that wakes the robot
//   setAwake(team, awake, instant)          robot sleep/awake; instant = no animation (first state, reload)
//   onTaps(team, [{ pid, n }])              new taps since the last update (biggest first, at most 2 entries,
//                                           already rate-limited to 14 per second per team)
//   onRedTaps(team, [pid])                  'signal': taps on red (discharge), at most 2 entries
//   setSignal(c, changed)                   'signal': c = 'g' | 'r' | '' (not started); changed = a real switch
//   drawIntro(artEl, key, ctx)              explainer card on the round intro panel
//   drawResult(el, s, { title, sub, chips: [{ label, team, text }], rows: [{ team, rank, num, unit, pts }],
//                       practice, cue }, ctx)   round result; call cue('reveal') when rows start, cue('first') for 1st
//   drawFinal(el, s, { winner, standings: [{ team, rank, pts }], rows: [{ label, sub, hz, kind: 'human'|'robot'|'motor',
//                      team? }], ratio, cue }, ctx)   cue('reveal'), cue('winner'), cue('motorStart'), cue('motorEnd')
const CSS_HREF = '/games/tap/style.css';
if (!document.querySelector(`link[href="${CSS_HREF}"]`)) {
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = CSS_HREF; document.head.append(l);
}

const gsap = window.gsap;
const TARGET = 30, BAND = 2;
const TAPS_PER_SEC = 14;

// ============================================================ INTERPRET

const SUBS = {
  practice: '점수 = 팀이 누른 횟수 ÷ 인원 ÷ 8초 (1인 평균 Hz)',
  charge: '점수 = 팀이 누른 횟수 ÷ 인원 ÷ 20초 (1인 평균 Hz)',
  signal: '점수 = (초록 불 횟수 − 빨간 불 횟수) ÷ 인원, 1인 40번이 100%',
  cam30: '점수 = 30Hz와의 평균 차이, 5명이 아닌 팀은 5명 기준으로 환산',
};

let I = null;   // interpreter memory for the mounted board

function signalAt(sched, t) {
  let c = 'g';
  for (const x of sched || []) { if (x.at <= t) c = x.c; else break; }
  return c;
}

function laneMem() {
  return { seen: false, memKey: '', prevN: {}, prevR: {}, lvl: null, frac: 0, awake: null,
    inBand: false, outSince: 0, lastSync: 0, tokens: 3, tokAt: 0 };
}

// electric crackle: one short filtered noise burst per tap batch, at most 16 per second
let zapBuf = null, zapWin = 0, zapN = 0;
function zap(sfx, pitch = 1, vol = 0.08) {
  if (!sfx || sfx.muted || !sfx.ctx || !sfx.master) return;
  const ac = sfx.ctx, now = ac.currentTime;
  if (now - zapWin > 0.25) { zapWin = now; zapN = 0; }
  if (++zapN > 4) return;
  if (!zapBuf) {
    const n = Math.floor(ac.sampleRate * 0.06);
    zapBuf = ac.createBuffer(1, n, ac.sampleRate);
    const d = zapBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
  }
  const src = ac.createBufferSource(); src.buffer = zapBuf; src.playbackRate.value = pitch;
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700 * pitch; bp.Q.value = 2.2;
  const g = ac.createGain(); g.gain.value = vol;
  src.connect(bp); bp.connect(g); g.connect(sfx.master);
  src.start();
}

function interpret(s, ctx) {
  const key = I.key;
  const live = s.phase === 'play' && s.g && s.g.key === key;
  const G = live ? s.g : null;
  const ros = ctx.roster();
  const person = (pid) => ros.find(p => p.pid === pid);
  const pnow = performance.now();
  if (live && !I.live) { I.live = true; view.setLive(true, I.mountedInPlay); }

  for (const t of ctx.teams()) {
    const id = t.id, M = I.lanes[id], T = G ? G.teams[id] : null;
    const first = !!T && !M.seen;          // first live state, also after a screen reload mid-round
    if (T) M.seen = true;

    // members
    const pids = T ? T.m.map(m => m[0]) : ctx.members(id).map(p => p.pid);
    const mk = pids.join(',');
    if (mk !== M.memKey) {
      M.memKey = mk;
      view.setMembers(id, pids.map(pid => ({ pid, name: (person(pid) || {}).name || '?' })));
    }
    for (const pid of pids) {
      const m = T && T.m.find(x => x[0] === pid), p = person(pid);
      view.setMember(id, pid, { hz: m ? m[1] : 0, on: p ? !!p.on : false });
    }
    const on = T ? T.on : pids.filter(pid => (person(pid) || {}).on).length;
    view.setOnline(id, on);

    // Hz
    if (key === 'cam30') {
      const hz5 = T ? T.hz5 : 0, d = Math.abs(hz5 - TARGET);
      const state = !T ? 'idle' : d <= BAND ? 'in' : hz5 > TARGET ? 'fast' : 'slow';
      view.setFocus(id, { hz5, dev: T ? T.dev : null, state, note: on && on !== 5 ? '5명 기준' : '' });
      const inB = state === 'in';
      if (inB && !M.inBand && pnow - M.outSince > 500 && pnow - M.lastSync > 1200) {
        M.lastSync = pnow;
        ctx.sfx.play('sync', 0.55);
        view.onInBand(id);
      }
      if (!inB && M.inBand) M.outSince = pnow;
      M.inBand = inB;
    } else {
      const hz = T ? T.hz : 0;
      view.setTeamHz(id, { hz, per: T ? T.per : 0, hot: hz >= TARGET });
    }

    // battery and robot
    if (key === 'charge' || key === 'signal') {
      const bat = T ? T.bat : 0, pos = Math.max(0, bat), lvl = Math.floor(pos), frac = pos - lvl;
      M.frac = frac;
      if (M.lvl === null || first) {
        M.lvl = lvl;
        view.setBattery(id, { bat, lvl, frac }, true);
      } else {
        for (let k = M.lvl + 1; k <= lvl; k++) {
          view.onLevelUp(id, k);
          ctx.sfx.play('charge', 0.85, 1 + 0.09 * Math.min(6, k - 1));
        }
        M.lvl = lvl;
        view.setBattery(id, { bat, lvl, frac }, false);
      }
      const awake = bat >= 1;
      if (awake !== M.awake) {
        const instant = M.awake === null || !T || first;
        if (!instant) ctx.sfx.play(awake ? 'wake' : 'miss', awake ? 1 : 0.8);
        view.setAwake(id, awake, instant);
        M.awake = awake;
      }
    }

    // taps since the last update
    if (!T) { M.prevN = {}; M.prevR = {}; continue; }
    const src = [], red = [];
    for (const [pid, , n, r] of T.m) {
      const d = n - (M.prevN[pid] ?? n), dr = r - (M.prevR[pid] ?? r);
      M.prevN[pid] = n; M.prevR[pid] = r;
      if (d > 0) src.push({ pid, n: d });
      if (dr > 0) red.push(pid);
    }
    if (src.length) {
      M.tokens = Math.min(3, M.tokens + (pnow - (M.tokAt || pnow)) * TAPS_PER_SEC / 1000);
      M.tokAt = pnow;
      src.sort((a, b) => b.n - a.n);
      const out = [];
      for (const x of src.slice(0, 2)) { if (M.tokens < 1) break; M.tokens -= 1; out.push(x); }
      if (out.length) {
        view.onTaps(id, out);
        zap(ctx.sfx, 0.7 + 0.8 * M.frac + 0.15 * Math.min(4, M.lvl || 0));
      }
    }
    if (red.length) {
      view.onRedTaps(id, red.slice(0, 2));
      if (pnow - (I.lastMiss || 0) > 300) { I.lastMiss = pnow; ctx.sfx.play('miss', 0.6); }
    }
  }

  view.setClassHz(G ? G.classNow : 0);

  // live ranks: same quantity as the score (charge per person; cam30: average distance, lower is better)
  const score = (id) => {
    const T = G && G.teams[id];
    if (!T || !T.on) return null;
    if (key === 'cam30') return T.dev == null ? null : -T.dev;
    return T.bat > 0 ? T.bat : null;
  };
  const vals = ctx.teams().map(t => [t.id, score(t.id)]).filter(x => x[1] != null).sort((a, b) => b[1] - a[1]);
  const R = {};
  let rank = 0, prev = null;
  vals.forEach(([id, v], i) => { if (prev === null || v !== prev) rank = i + 1; prev = v; R[id] = rank; });
  for (const t of ctx.teams()) view.setRank(t.id, R[t.id] || null);
  const leader = vals.length ? vals[0][0] : null;
  if (leader && leader !== I.leader) { I.leader = leader; view.onLeader(leader); }
}

function interpretFrame(t, ctx) {
  const S = ctx.state();
  if (I.key === 'signal' && S) {
    const sched = S.g && S.g.key === 'signal' ? S.g.sched : null;
    const live = S.phase === 'play' && sched && sched.length && t >= S.startAt;
    const c = live ? signalAt(sched, t) : '';
    if (c !== I.sigC) {
      view.setSignal(c, !!I.sigC && !!c);
      I.sigC = c;
    }
    if (sched && S.phase === 'play') {
      for (const x of sched) {
        if (x.at > t && x.at <= t + 450 && x.at > S.startAt + 100 && !I.sounded.has(x.at)) {
          I.sounded.add(x.at);
          ctx.sfx.at(x.c === 'g' ? 'green' : 'false', ctx.perfAt(x.at), x.c === 'g' ? 1 : 0.75);
        }
      }
    }
  }
}

// "7.6Hz" → { num: '7.6', unit: 'Hz' }, "190%" → { num: '190', unit: '%' }, "±1.2Hz" → { num: '±1.2', unit: 'Hz' }
function splitLabel(label) {
  const m = String(label).match(/^([±+\-−]?[\d.]+)(.*)$/);
  return m ? { num: m[1], unit: m[2] } : { num: String(label), unit: '' };
}

function resultData(s, ctx) {
  const R = s.round.r, rows = (s.result && s.result.rows) || [];
  const chips = [];
  const name = (id) => ctx.team(id).name;
  const withPeople = rows.filter(r => r.n > 0);
  const top = withPeople.map(r => r.top && { ...r.top, team: r.team }).filter(Boolean).sort((a, b) => b.hz - a.hz)[0];
  if (R.key === 'practice' || R.key === 'charge') {
    const pk = withPeople.slice().sort((a, b) => b.peak - a.peak)[0];
    if (pk && pk.peak > 0) chips.push({ label: '최고 순간 팀 합계', team: pk.team, text: `${name(pk.team)} ${pk.peak}Hz` });
  } else if (R.key === 'signal') {
    const mr = withPeople.slice().sort((a, b) => a.red - b.red)[0];
    if (mr) chips.push({ label: '빨간 불 실수 최소', team: mr.team, text: `${name(mr.team)} 1인 ${mr.red}번` });
  } else if (R.key === 'cam30') {
    const ib = withPeople.slice().sort((a, b) => b.inMs - a.inMs)[0];
    if (ib && ib.inMs > 0) chips.push({ label: '30Hz 유지 최장', team: ib.team, text: `${name(ib.team)} ${(ib.inMs / 1000).toFixed(1)}초` });
  }
  if (top && R.key !== 'cam30') chips.push({ label: '개인 최고', team: top.team, text: `${top.name} ${top.hz}Hz` });
  const scored = s.round.list.slice(0, s.round.i + 1).filter(x => !x.practice).length;
  return {
    title: R.practice ? '연습 결과' : `라운드 ${scored} 결과`,
    sub: SUBS[R.key] || '',
    chips,
    rows: rows.map(r => ({ team: r.team, rank: r.rank, pts: r.pts, ...splitLabel(r.label) })),
    practice: !!R.practice,
    cue: (n) => {
      if (n === 'reveal') ctx.sfx.play('reveal', 0.8);
      if (n === 'first') ctx.sfx.play(R.practice ? 'point' : 'win', 0.9);
    },
  };
}

function finalData(s, ctx) {
  const G = s.g || {};
  const best = G.best || { hz: 0, name: '', team: 0 };
  const classBest = G.classBest || 0;
  const bt = best.team ? ctx.team(best.team) : null;
  const rows = [
    { label: '개인 최고', sub: best.name ? `${best.name}${bt ? ' · ' + bt.name : ''}` : '', hz: best.hz, kind: 'human', team: best.team || null },
    { label: '로봇 판단', sub: '1~10Hz', hz: 10, kind: 'robot' },
    { label: '카메라 인지', sub: '1초에 30장', hz: 30, kind: 'robot' },
    { label: '우리 반 전체', sub: '동시에 누른 합계', hz: classBest, kind: 'human' },
  ].sort((a, b) => a.hz - b.hz);
  rows.push({ label: '모터 제어', sub: '1초에 1000번', hz: 1000, kind: 'motor' });
  const st = s.standings || [];
  return {
    winner: st.length ? st[0].team : null,
    standings: st.map(r => ({ team: r.team, rank: r.rank, pts: r.pts })),
    rows,
    ratio: classBest > 0 ? Math.round(1000 / classBest) : 0,
    cue: (name) => {
      if (name === 'reveal') ctx.sfx.play('reveal', 0.8);
      if (name === 'winner') ctx.sfx.play('win', 0.9);
      if (name === 'motorStart') ctx.sfx.play('charge', 0.9, 1.25);
      if (name === 'motorEnd') ctx.sfx.play('point', 0.9);
    },
  };
}

// ============================================================ DRAW (design B)

const view = (() => {
  const FEET = 606;          // floor line under the robots (stage px)
  const CARD_TOP = 676;
  let B = null;              // mounted board
  let introTl = null;
  const NOOP = { spots() {}, level() {}, pulse() {}, particles() {}, focus() {}, mood() {}, flash() {} };
  const stageOf = (ctx) => (ctx && ctx.stage) || NOOP;
  const killIntro = () => { if (introTl) { introTl.kill(); introTl = null; } };
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function numQ(el, dec = 0) {
    const o = { v: 0 };
    const q = gsap.quickTo(o, 'v', { duration: 0.3, ease: 'power2.out', onUpdate: () => { el.textContent = o.v.toFixed(dec); } });
    return (v) => q(Number(v) || 0);
  }

  // lane positions: card width, centres and robot size for n teams (1920×1080 stage px)
  function geom(n) {
    const M = 34, G = n >= 5 ? 36 : 58;
    const cw = Math.min(520, (1920 - 2 * M - (n - 1) * G) / n);
    const total = n * cw + (n - 1) * G, x0 = (1920 - total) / 2;
    return { cw, G, cx: Array.from({ length: n }, (_, i) => x0 + cw / 2 + i * (cw + G)), S: Math.round(Math.min(330, cw + G - 30)) };
  }

  function robotBox(ctx, team, cls) {
    const b = ctx.el('div', cls);
    b.dataset.team = team;
    b.append(ctx.el('i', 'tb-shadow'));
    b.append(ctx.robot(team, 'sleep', 'robot rb-sleep'), ctx.robot(team, 'awake', 'robot rb-awake'));
    return b;
  }

  function setLevel(ln, v) {
    if (Math.abs((ln.lightLv ?? -1) - v) < 0.02) return;
    ln.lightLv = v;
    stageOf(B.ctx).level(ln.id, v);
  }
  function setParticles(ln, rate) {
    rate = Math.round(rate);
    if (rate === ln.partRate) return;
    ln.partRate = rate;
    stageOf(B.ctx).particles(ln.id, rate);
  }

  function tag(ln, text, cls = '') {
    const t = ln.tag;
    t.textContent = text;
    t.className = 'tb-tag ' + cls;
    gsap.killTweensOf(t);
    gsap.timeline()
      .fromTo(t, { y: 16, opacity: 0, filter: 'blur(8px)' }, { y: 0, opacity: 1, filter: 'blur(0px)', duration: 0.35, ease: 'expo.out' })
      .to(t, { y: -14, opacity: 0, duration: 0.4, ease: 'power2.in' }, 1.1);
  }

  function cellsHtml() { return '<s><u></u></s>'.repeat(10); }
  function setCells(cells, frac) {
    const lit = frac * 10;
    cells.forEach((u, i) => { const w = (Math.max(0, Math.min(1, lit - i)) * 100).toFixed(1) + '%'; if (u.style.width !== w) u.style.width = w; });
  }

  function buildLane(t, i, g, key, ctx) {
    const cx = g.cx[i], S = g.S;
    const bot = robotBox(ctx, t.id, 'tb-bot');
    ctx.teamVars(bot, t);
    bot.style.cssText += `;left:${cx - S / 2}px;top:${FEET - S}px;width:${S}px;height:${S}px`;
    bot.insertAdjacentHTML('beforeend', `<div class="tb-vf"><i></i><i></i><i></i><i></i><span></span></div><div class="tb-zz"><span>z</span><span>z</span><span>z</span></div>`);
    const tagEl = ctx.el('div', 'tb-tag');
    tagEl.style.cssText = `left:${cx - 200}px;top:${FEET - S - 10}px`;
    const names = ctx.teamVars(ctx.el('div', 'tb-names'), t);
    names.style.cssText = `left:${cx - (g.cw + g.G) / 2 + 6}px;width:${g.cw + g.G - 12}px;top:${FEET + 14}px`;
    const card = ctx.teamVars(ctx.el('div', 'glass tcard'), t);
    card.dataset.team = t.id;
    card.style.cssText += `;left:${cx - g.cw / 2}px;top:${CARD_TOP}px;width:${g.cw}px`;
    card.innerHTML = `<i class="tc-lit"></i><i class="tc-ring"></i>
      <div class="tc-row"><div class="tc-name"><i></i><span>${t.name}</span><em class="tc-rank"></em></div>
        <div class="tc-right"><small class="tc-stage"></small><b class="num tc-pct">0</b><small class="tc-unit">%</small></div></div>
      <div class="tc-cells">${cellsHtml()}</div>
      <div class="tc-hz"><b class="num tc-hzv">0</b><span class="u">Hz</span><span class="tc-per"></span></div>
      <div class="tc-meter"><i class="band"></i><u></u><i class="tick"></i>${i === 0 ? `<span class="tl">${key === 'cam30' ? '목표 30Hz' : '카메라 30Hz'}</span>` : ''}</div>`;
    const mfill = card.querySelector('.tc-meter u');
    gsap.set(mfill, { scaleX: 0, transformOrigin: '0% 50%' });
    const ln = {
      id: t.id, t, cx, S, bot, card, names, tag: tagEl, nameEl: {},
      cells: [...card.querySelectorAll('.tc-cells u')], mfill,
      pct: card.querySelector('.tc-pct'), unit: card.querySelector('.tc-unit'), stageLbl: card.querySelector('.tc-stage'),
      rank: card.querySelector('.tc-rank'), per: card.querySelector('.tc-per'), lit: card.querySelector('.tc-lit'), ring: card.querySelector('.tc-ring'),
      zs: [...bot.querySelectorAll('.tb-zz span')], zz: bot.querySelector('.tb-zz'), vfTag: bot.querySelector('.tb-vf span'),
      qHz: numQ(card.querySelector('.tc-hzv')), qMeter: gsap.quickTo(mfill, 'scaleX', { duration: 0.3, ease: 'power2.out' }),
      awake: key === 'cam30', lvl: 0, frac: 0, hz: 0, glow: 0, inBand: false,
      blur: { v: key === 'cam30' ? 12 : 0 }, lastBlur: -1, lightLv: null, partRate: -1,
    };
    ln.qBlur = gsap.quickTo(ln.blur, 'v', { duration: 0.4, ease: 'power2.out' });
    bot.classList.toggle('is-awake', ln.awake);
    if (key === 'cam30') { ln.stageLbl.textContent = '평균 차이'; ln.pct.textContent = '-'; ln.unit.textContent = 'Hz'; }
    return ln;
  }

  // ---------- intro cards ----------
  function drawIntro(art, key, ctx) {
    killIntro();
    stageOf(ctx).focus(null);
    if (!art) return;
    const card = ctx.el('div', 'glass tap-intro');
    art.append(card);
    const tl = gsap.timeline({ repeat: -1, repeatDelay: 0.6, delay: 0.8 });
    introTl = tl;
    if (key === 'practice') {
      card.innerHTML = `<div class="ti-label">Hz = 1초에 몇 번</div>
        <div class="ti-sec"><div class="ti-line"></div><div class="ti-head"></div>${'<i></i>'.repeat(7)}<span class="ti-l0">0초</span><span class="ti-l1">1초</span></div>
        <div class="ti-eq"><b class="num">0</b>번 ÷ 1초 = <b class="num ti-hz">?</b></div>`;
      const dots = [...card.querySelectorAll('.ti-sec i')], head = card.querySelector('.ti-head');
      const cnt = card.querySelector('.ti-eq b'), hzb = card.querySelector('.ti-hz');
      dots.forEach((d, i) => { d.style.left = `${((i + 0.5) / 7) * 100}%`; });
      tl.set(dots, { scale: 0, opacity: 0 }).set(head, { left: '0%' })
        .call(() => { cnt.textContent = '0'; hzb.textContent = '?'; })
        .to(head, { left: '100%', duration: 1.4, ease: 'none' }, 0);
      dots.forEach((d, i) => {
        const at = ((i + 0.5) / 7) * 1.4;
        tl.to(d, { scale: 1, opacity: 1, duration: 0.18, ease: 'back.out(3)' }, at)
          .call(() => { cnt.textContent = String(i + 1); }, null, at);
      });
      tl.call(() => { hzb.textContent = '7Hz'; }, null, 1.45)
        .fromTo(hzb, { scale: 1.4 }, { scale: 1, duration: 0.35, ease: 'back.out(3)', immediateRender: false }, 1.45)
        .to({}, { duration: 1.2 });
    } else if (key === 'charge') {
      card.innerHTML = `<div class="ti-label">100%가 되면 로봇 기상</div>
        <div class="ti-row"><div class="ti-bot"></div><div class="ti-bat"><div class="tc-cells">${cellsHtml()}</div><b class="num">0%</b></div></div>`;
      const tb = card.querySelector('.ti-bot');
      tb.append(ctx.robot(1, 'sleep', 'robot rb-sleep'), ctx.robot(1, 'awake', 'robot rb-awake'));
      const cells = [...card.querySelectorAll('.tc-cells u')], pct = card.querySelector('.ti-bat b');
      const o = { v: 0 };
      tl.set(o, { v: 0 }).call(() => tb.classList.remove('is-awake')).set(tb, { y: 0 })
        .to(o, { v: 100, duration: 1.6, ease: 'power1.in', onUpdate: () => { pct.textContent = `${Math.round(o.v)}%`; setCells(cells, o.v / 100); } })
        .to(tb, { y: -26, duration: 0.16, ease: 'power2.out' })
        .call(() => tb.classList.add('is-awake'))
        .to(tb, { y: 0, duration: 0.5, ease: 'bounce.out' })
        .to({}, { duration: 1.2 });
    } else if (key === 'signal') {
      card.innerHTML = `<div class="ti-label">초록은 충전, 빨강은 방전</div>
        <div class="ti-row"><div class="sg-lamps ti-sg"><i class="lamp-r"></i><i class="lamp-g"></i></div><div class="ti-sig num"></div></div>`;
      const sg = card.querySelector('.ti-sg'), w = card.querySelector('.ti-sig');
      const show = (c) => () => { sg.dataset.c = c; w.dataset.c = c; w.textContent = c === 'g' ? '누르면 +1' : '누르면 −1'; };
      tl.call(show('g'), null, 0).fromTo(w, { opacity: 0.2 }, { opacity: 1, duration: 0.3, immediateRender: false }, 0)
        .call(show('r'), null, 1.5).fromTo(w, { opacity: 0.2 }, { opacity: 1, duration: 0.3, immediateRender: false }, 1.5)
        .to({}, { duration: 1.5 });
    } else if (key === 'cam30') {
      card.innerHTML = `<div class="ti-label">카메라는 1초에 30장</div>
        <div class="ti-gauge"><i class="band"></i><i class="needle"></i><span class="g0">0</span><span class="g30">30Hz</span><span class="g60">60</span></div>
        <div class="ti-note">빨라도 느려도 흐려집니다</div>`;
      const nd = card.querySelector('.needle');
      tl.set(nd, { left: '20%' })
        .to(nd, { left: '78%', duration: 0.6, ease: 'power2.inOut' })
        .to(nd, { left: '38%', duration: 0.5, ease: 'power2.inOut' })
        .to(nd, { left: '56%', duration: 0.45, ease: 'power2.inOut' })
        .to(nd, { left: '50%', duration: 0.5, ease: 'elastic.out(1, 0.4)' })
        .to({}, { duration: 1.2 });
    }
    gsap.fromTo(card, { y: 40, opacity: 0, filter: 'blur(10px)' }, { y: 0, opacity: 1, filter: 'blur(0px)', duration: 0.6, ease: 'expo.out', delay: 0.5 });
  }

  // ---------- round result: winner under a spotlight, glass rank rows ----------
  function drawResult(el, s, data, ctx) {
    killIntro();
    const rows = data.rows;
    if (!rows.length) return;
    const n = rows.length, big = n <= 4;
    const H = big ? 172 : 124, GAP = big ? 18 : 12;
    const top0 = Math.round((1080 - (n * H + (n - 1) * GAP)) / 2) + 20;
    const wrap = ctx.el('div', `tap-res${big ? '' : ' compact'}`);
    const win = rows[0].team, wt = ctx.team(win);
    wrap.innerHTML = `<div class="tr-head"><div class="tr-label">${data.title}</div><div class="tr-win">${wt.name}</div></div>`;
    const wb = robotBox(ctx, win, 'tb-bot tr-hero is-awake');
    ctx.teamVars(wb, wt);
    wb.style.cssText += ';left:330px;top:440px;width:420px;height:420px';
    wrap.append(wb);
    const foot = ctx.el('div', 'tr-foot');
    if (data.chips.length) {
      const chips = ctx.el('div', 'tr-chips');
      for (const c of data.chips) {
        const d = ctx.el('div', 'glass tr-chip');
        if (c.team) { ctx.teamVars(d, ctx.team(c.team)); d.dataset.team = c.team; }
        d.innerHTML = `<span></span><b></b>`;
        d.querySelector('span').textContent = c.label;
        d.querySelector('b').textContent = c.text;
        chips.append(d);
      }
      foot.append(chips);
    }
    foot.append(ctx.el('div', 'tr-sub', data.sub));
    wrap.append(foot);
    const rowEls = rows.map((r, i) => {
      const t = ctx.team(r.team);
      const d = ctx.teamVars(ctx.el('div', 'glass rrow' + (r.rank === 1 ? ' first' : '')), t);
      d.dataset.team = r.team;
      d.style.cssText += `;top:${top0 + i * (H + GAP)}px;height:${H}px`;
      d.innerHTML = `<i class="tc-lit"></i><div class="rk">${r.rank}위</div><div class="rb"></div>
        <div class="rn"><div><i></i>${t.name}</div>${data.practice ? '' : `<small>+${r.pts}점</small>`}</div>
        <div class="rh"><b class="num"></b><span class="u"></span></div>${r.rank === 1 ? '<div class="shine"><i></i></div>' : ''}`;
      d.querySelector('.rb').append(ctx.robot(r.team, r.rank === 1 ? 'awake' : 'sleep', 'robot'));
      d.querySelector('.rh b').textContent = r.num;
      d.querySelector('.rh .u').textContent = r.unit;
      wrap.append(d);
      return d;
    });
    el.append(wrap);

    const st = stageOf(ctx);
    st.spots([{ team: win, x: 540, y: 860, w: 520 }]);
    st.level(win, 0.25);
    const tl = gsap.timeline({ delay: 0.25 });
    tl.from(wrap.querySelector('.tr-label'), { y: 20, opacity: 0, duration: 0.4, ease: 'expo.out' })
      .add(() => data.cue('reveal'), 0.1);
    gsap.set(rowEls, { opacity: 0 });
    gsap.set([wb, wrap.querySelector('.tr-win')], { opacity: 0 });
    const order = rowEls.map((d, i) => i).reverse();
    order.forEach((i, k) => {
      const at = 0.35 + k * 0.38;
      tl.fromTo(rowEls[i], { opacity: 0, y: 30, filter: 'blur(10px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.5, ease: 'expo.out' }, at)
        .fromTo(rowEls[i].querySelector('.tc-lit'), { opacity: 0.9 }, { opacity: 0.25, duration: 0.6 }, at);
    });
    const tf = 0.35 + (n - 1) * 0.38 + 0.15;
    tl.add(() => { data.cue('first'); st.focus(win); st.level(win, 1); st.pulse(win, 1); }, tf)
      .fromTo([wb, wrap.querySelector('.tr-win')], { opacity: 0, y: 30, filter: 'blur(12px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.7, ease: 'expo.out', stagger: 0.08 }, tf)
      .fromTo(wrap.querySelector('.rrow.first .shine i'), { x: -200 }, { x: 900, duration: 0.9, ease: 'power2.inOut' }, tf + 0.15)
      .from(foot, { y: 20, opacity: 0, duration: 0.5, ease: 'expo.out' }, tf + 0.4);
  }

  // ---------- final: winner, standings, Hz comparison ----------
  function drawFinal(el, s, data, ctx) {
    killIntro();
    const wrap = ctx.el('div', 'tap-final');
    const win = data.winner, wt = win ? ctx.team(win) : null;
    wrap.innerHTML = `<div class="tr-head"><div class="tr-label">최종 순위</div><div class="tr-win">${wt ? wt.name + ' 우승' : ''}</div></div>`;
    let wb = null;
    if (win) {
      wb = robotBox(ctx, win, 'tb-bot tr-hero is-awake');
      ctx.teamVars(wb, wt);
      wb.style.cssText += ';left:270px;top:300px;width:360px;height:360px';
      wrap.append(wb);
    }
    const n = data.standings.length, RH = n > 4 ? 78 : 96, RG = 12;
    const sEls = data.standings.map((r, i) => {
      const t = ctx.team(r.team);
      const d = ctx.teamVars(ctx.el('div', 'glass frow' + (r.rank === 1 ? ' first' : '')), t);
      d.dataset.team = r.team;
      d.style.cssText += `;top:${110 + i * (RH + RG)}px;height:${RH}px`;
      d.innerHTML = `<i class="tc-lit"></i><div class="rk">${r.rank}위</div><div class="rn"><i></i>${t.name}</div><div class="rh"><b class="num">${r.pts}</b><span class="u">점</span></div>`;
      wrap.append(d);
      return d;
    });
    const cmp = ctx.el('div', 'glass hzcmp');
    cmp.innerHTML = `<div class="hc-head"><span class="hc-label">우리 반과 로봇의 Hz</span><span class="hc-cap"></span></div>`;
    if (data.ratio >= 2) cmp.querySelector('.hc-cap').innerHTML = `모터 제어는 우리 반 전체 최고 기록의 <em>${data.ratio}배</em>`;
    for (const it of data.rows) {
      const r = ctx.el('div', `hc-row kind-${it.kind}`);
      r.innerHTML = `<div class="hc-lab"><b></b><span></span></div><div class="hc-track"><div class="hc-bar"></div><div class="hc-val num">${it.hz}Hz</div></div>`;
      r.querySelector('.hc-lab b').textContent = it.label;
      r.querySelector('.hc-lab span').textContent = it.sub;
      if (it.team) { ctx.teamVars(r, ctx.team(it.team)); r.dataset.team = it.team; }
      if (it.kind === 'motor') r.querySelector('.hc-bar').append(r.querySelector('.hc-val'));
      r.dataset.hz = it.hz;
      cmp.append(r);
    }
    wrap.append(cmp);
    el.append(wrap);

    const st = stageOf(ctx);
    if (win) { st.spots([{ team: win, x: 450, y: 660, w: 460 }]); st.level(win, 0.25); }
    const tl = gsap.timeline({ delay: 0.3 });
    tl.add(() => data.cue('reveal'), 0);
    gsap.set(sEls, { opacity: 0 });
    if (wb) gsap.set([wb, wrap.querySelector('.tr-win')], { opacity: 0 });
    sEls.slice().reverse().forEach((d, k) => {
      tl.fromTo(d, { opacity: 0, x: 40, filter: 'blur(8px)' }, { opacity: 1, x: 0, filter: 'blur(0px)', duration: 0.45, ease: 'expo.out' }, 0.2 + k * 0.3);
    });
    const tw = 0.2 + n * 0.3 + 0.1;
    if (wb) {
      tl.add(() => { data.cue('winner'); st.focus(win); st.level(win, 1); st.pulse(win, 1); }, tw)
        .fromTo([wb, wrap.querySelector('.tr-win')], { opacity: 0, y: 30, filter: 'blur(12px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.7, ease: 'expo.out', stagger: 0.08 }, tw);
    }
    // Hz comparison: the motor bar runs the whole width
    const TW = 1240;
    const tc = tw + 1.2;
    tl.fromTo(cmp, { opacity: 0, y: 50, filter: 'blur(12px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.6, ease: 'expo.out' }, tc);
    [...cmp.querySelectorAll('.hc-row')].forEach((r, i) => {
      const v = Number(r.dataset.hz), w = Math.max(6, (v / 1000) * TW);
      const bar = r.querySelector('.hc-bar'), val = r.querySelector('.hc-val');
      const motor = r.classList.contains('kind-motor');
      gsap.set(bar, { width: w });
      if (!motor) gsap.set(val, { left: w + 14 });
      const t0 = tc + 0.4 + i * 0.3;
      tl.from(r, { x: -40, opacity: 0, duration: 0.3, ease: 'power3.out' }, t0);
      if (motor) {
        const o = { v: 0 };
        tl.add(() => data.cue('motorStart'), t0 + 0.2)
          .fromTo(bar, { width: 6 }, { width: w, duration: 1.3, ease: 'expo.in' }, t0 + 0.2)
          .fromTo(o, { v: 0 }, { v: 1000, duration: 1.3, ease: 'expo.in', onUpdate: () => { val.textContent = `${Math.round(o.v)}Hz`; } }, t0 + 0.2)
          .add(() => { data.cue('motorEnd'); st.flash(token('--gold'), 0.35); }, t0 + 1.5)
          .from(cmp.querySelector('.hc-cap'), { opacity: 0, y: 10, filter: 'blur(8px)', duration: 0.5, ease: 'expo.out' }, t0 + 1.6);
      } else {
        tl.from(bar, { width: 0, duration: 0.45, ease: 'power3.out' }, t0 + 0.1)
          .from(val, { opacity: 0, duration: 0.3 }, t0 + 0.3);
      }
    });
  }

  return {
    mount(el, { key, teams, ctx }) {
      killIntro();
      const g = geom(teams.length);
      const board = ctx.el('div', `tap-board k-${key} n${teams.length}`);
      const cls = ctx.el('div', 'tap-class', '<span>우리 반 전체</span><b class="num">0</b><i>Hz</i>');
      board.append(cls);
      let sig = null;
      if (key === 'signal') {
        sig = ctx.el('div', 'glass tap-signal');
        sig.innerHTML = `<div class="sg-lamps"><i class="lamp-r"></i><i class="lamp-g"></i></div><div class="sg-word">준비</div>`;
        board.append(sig);
      }
      el.append(board);
      B = { key, ctx, board, sig, lanes: {}, live: false, qClass: numQ(cls.querySelector('b')) };
      teams.forEach((t, i) => {
        const ln = buildLane(t, i, g, key, ctx);
        B.lanes[t.id] = ln;
        board.append(ln.bot, ln.tag, ln.names, ln.card);
      });
      // hidden until the start signal so the 3-2-1 stands alone on the stage
      gsap.set(Object.values(B.lanes).flatMap(ln => [ln.bot, ln.names, ln.card]), { opacity: 0 });
      const st = stageOf(ctx);
      st.focus(null);
      st.spots(teams.map((t, i) => ({ team: t.id, x: g.cx[i], y: FEET, w: Math.round(g.S * 1.25) })));
      for (const ln of Object.values(B.lanes)) { setLevel(ln, key === 'cam30' ? 0.4 : 0.25); setParticles(ln, 0); }
    },

    setLive(on, instant) {
      if (!B || B.live === on) return;
      B.live = on;
      const lanes = Object.values(B.lanes);
      if (instant) { gsap.set(lanes.flatMap(ln => [ln.bot, ln.names, ln.card]), { opacity: 1 }); return; }
      gsap.fromTo(lanes.map(ln => ln.bot), { opacity: 0, y: 24, filter: 'blur(10px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.55, ease: 'expo.out', stagger: 0.05, clearProps: 'filter' });
      gsap.fromTo(lanes.map(ln => ln.card), { opacity: 0, y: 70, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: 0.5, ease: 'expo.out', stagger: 0.06 });
      gsap.to(lanes.map(ln => ln.names), { opacity: 1, duration: 0.4, delay: 0.2 });
      if (B.sig) gsap.fromTo(B.sig, { y: -30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'expo.out' });
    },

    unmount() {
      if (B) for (const ln of Object.values(B.lanes)) stageOf(B.ctx).particles(ln.id, 0);
      B = null;
    },

    frame(t) {
      if (!B) return;
      for (const ln of Object.values(B.lanes)) {
        if (!ln.awake) {
          ln.zs.forEach((z, i) => {
            const ph = ((t / 2200) + i / 3 + ln.id * 0.17) % 1;
            z.style.transform = `translate(${Math.sin(ph * 6.28) * 6 + i * 10}px, ${-ph * 40}px) scale(${0.7 + ph * 0.5})`;
            z.style.opacity = String(Math.sin(ph * Math.PI) * 0.7);
          });
        }
        // card light: base from the stage level, plus a short glow per tap
        ln.glow *= 0.9;
        const lit = Math.min(1, (ln.lightLv ?? 0.25) * 0.55 + ln.glow);
        if (Math.abs(lit - (ln.litShown ?? -1)) > 0.01) { ln.litShown = lit; ln.card.style.setProperty('--lit', lit.toFixed(3)); }
        if (B.key === 'cam30') {
          const v = ln.blur.v;
          if (Math.abs(v - ln.lastBlur) > 0.08) {
            ln.lastBlur = v;
            for (const r of ln.bot.querySelectorAll('.robot, .rph')) r.style.filter = v > 0.15 ? `blur(${v.toFixed(1)}px)` : 'none';
          }
          ln.bot.classList.toggle('rec-on', ln.inBand && (t % 1000) < 600);
        }
      }
    },

    setClassHz(hz) { if (B) B.qClass(hz); },

    setMembers(team, list) {
      const ln = B && B.lanes[team]; if (!ln) return;
      ln.names.innerHTML = ''; ln.nameEl = {};
      for (const m of list) {
        const c = B.ctx.el('span', 'tb-name');
        c.innerHTML = `<em></em><b class="num">0</b>`;
        c.querySelector('em').textContent = m.name;
        ln.names.append(c); ln.nameEl[m.pid] = c;
      }
    },

    setMember(team, pid, { hz, on }) {
      const c = B && B.lanes[team] && B.lanes[team].nameEl[pid]; if (!c) return;
      const b = c.querySelector('b');
      if (b.textContent !== String(hz)) b.textContent = hz;
      c.classList.toggle('off', !on);
    },

    setOnline() {},

    setTeamHz(team, { hz, per }) {
      const ln = B && B.lanes[team]; if (!ln) return;
      ln.hz = hz;
      ln.qHz(Math.round(hz));
      ln.qMeter(Math.min(1, hz / 60));
      ln.per.textContent = `1인 ${per.toFixed(1)}Hz`;
      if (B.key === 'practice') setLevel(ln, 0.25 + 0.5 * Math.min(1, hz / 40));
      setParticles(ln, B.live ? hz * 0.8 : 0);
    },

    setFocus(team, { hz5, dev, state, note }) {
      const ln = B && B.lanes[team]; if (!ln) return;
      ln.hz = hz5;
      ln.qHz(Math.round(hz5));
      ln.qMeter(Math.min(1, hz5 / 60));
      ln.mfill.dataset.state = state;
      ln.pct.textContent = dev != null ? dev.toFixed(1) : '-';
      ln.per.textContent = note;
      const d = Math.abs(hz5 - 30);
      ln.qBlur(state === 'idle' ? 12 : Math.min(16, d * 1.3));
      ln.vfTag.textContent = { idle: '대기', in: '30Hz 선명', fast: '빠름', slow: '느림' }[state];
      ln.inBand = state === 'in';
      ln.bot.classList.toggle('in-band', ln.inBand);
      ln.card.classList.toggle('in-band', ln.inBand);
      setLevel(ln, state === 'idle' ? 0.4 : ln.inBand ? 1 : 0.35 + 0.4 * (1 - Math.min(1, d / 15)));
      setParticles(ln, B.live ? hz5 * 0.6 : 0);
    },

    onInBand(team) {
      const ln = B && B.lanes[team]; if (!ln) return;
      stageOf(B.ctx).pulse(team, 0.6);
      gsap.fromTo(ln.ring, { opacity: 1 }, { opacity: 0, duration: 0.8, ease: 'power2.in', overwrite: true });
    },

    setRank(team, rank) {
      const ln = B && B.lanes[team]; if (!ln) return;
      ln.rank.textContent = rank ? `${rank}위` : '';
      ln.rank.classList.toggle('r1', rank === 1);
    },

    onLeader(team) {
      const ln = B && B.lanes[team]; if (!ln) return;
      gsap.fromTo(ln.rank, { opacity: 0.2, y: -6 }, { opacity: 1, y: 0, duration: 0.4, ease: 'expo.out' });
    },

    setBattery(team, { bat, lvl, frac }) {
      const ln = B && B.lanes[team]; if (!ln) return;
      ln.frac = frac; ln.lvl = lvl;
      ln.card.dataset.lv = Math.min(4, lvl);
      ln.stageLbl.textContent = lvl > 0 ? `${lvl + 1}단` : '';
      ln.pct.textContent = bat < 0 ? Math.round(bat * 100) : Math.floor(frac * 100);
      ln.card.classList.toggle('neg', bat < 0);
      setCells(ln.cells, bat < 0 ? 0 : frac);
    },

    onLevelUp(team, lvl) {
      const ln = B && B.lanes[team]; if (!ln) return;
      stageOf(B.ctx).pulse(team, lvl === 1 ? 1 : 0.7);
      ln.glow = 1;
      gsap.fromTo(ln.ring, { opacity: 1 }, { opacity: 0, duration: 1.1, ease: 'power2.in', overwrite: true });
      gsap.fromTo(ln.cells, { opacity: 0.2 }, { opacity: 1, duration: 0.5, stagger: 0.02, ease: 'power2.out' });
      tag(ln, lvl === 1 ? '기상!' : `${lvl}단 완료`, lvl === 1 ? 'wake' : '');
    },

    setAwake(team, awake, instant) {
      const ln = B && B.lanes[team]; if (!ln) return;
      ln.awake = awake;
      setLevel(ln, awake ? 1 : 0.25);
      const mood = (v) => () => ln.bot.classList.toggle('is-awake', v);
      if (instant) { mood(awake)(); gsap.set(ln.zz, { opacity: awake ? 0 : 1 }); return; }
      if (awake) {
        gsap.timeline()
          .to(ln.bot, { scaleY: 0.86, scaleX: 1.08, duration: 0.09, ease: 'power2.in', overwrite: 'auto', transformOrigin: '50% 100%' })
          .to(ln.bot, { y: -36, scaleY: 1.06, scaleX: 0.96, duration: 0.2, ease: 'power2.out' })
          .call(mood(true))
          .to(ln.zz, { opacity: 0, duration: 0.15 }, '<')
          .to(ln.bot, { y: 0, scaleY: 1, scaleX: 1, duration: 0.5, ease: 'bounce.out' });
      } else {
        gsap.timeline()
          .call(mood(false))
          .fromTo(ln.bot, { rotation: -6, y: 10 }, { rotation: 0, y: 0, duration: 0.7, ease: 'elastic.out(1, 0.35)', overwrite: 'auto', transformOrigin: '50% 100%' })
          .to(ln.zz, { opacity: 1, duration: 0.3 }, 0);
      }
    },

    onTaps(team, list) {
      const ln = B && B.lanes[team]; if (!ln) return;
      ln.glow = Math.min(0.45, ln.glow + 0.12);
      for (const { pid } of list) {
        const c = ln.nameEl[pid]; if (!c) continue;
        gsap.fromTo(c, { opacity: 1 }, { opacity: 0.6, duration: 0.35, ease: 'power2.out', overwrite: true });
      }
      if (B.key === 'practice') {
        gsap.fromTo(ln.bot, { y: -Math.min(10, ln.hz / 4) }, { y: 0, duration: 0.18, ease: 'power2.out', overwrite: 'auto' });
      }
    },

    onRedTaps(team, pids) {
      const ln = B && B.lanes[team]; if (!ln) return;
      ln.card.classList.add('hit');
      gsap.fromTo(ln.ring, { opacity: 1 }, { opacity: 0, duration: 0.5, ease: 'power2.in', overwrite: true, onComplete: () => ln.card.classList.remove('hit') });
      for (const pid of pids) {
        const c = ln.nameEl[pid];
        if (c) { c.classList.add('hit'); gsap.fromTo(c, { opacity: 1 }, { opacity: 0.6, duration: 0.5, overwrite: true, onComplete: () => c.classList.remove('hit') }); }
      }
    },

    setSignal(c, changed) {
      if (!B || !B.sig) return;
      const s = B.sig, word = s.querySelector('.sg-word');
      s.dataset.c = c;
      B.board.dataset.sig = c;
      word.textContent = c === 'g' ? '충전' : c === 'r' ? '멈춤' : '준비';
      if (!c) return;
      gsap.fromTo(s.querySelector(c === 'g' ? '.lamp-g' : '.lamp-r'), { scale: 1.2 }, { scale: 1, duration: 0.35, ease: 'back.out(3)' });
      gsap.fromTo(word, { opacity: 0.3, y: 8 }, { opacity: 1, y: 0, duration: 0.3, ease: 'expo.out' });
      if (changed) {
        stageOf(B.ctx).flash(token(c === 'g' ? '--ok' : '--bad'), 0.3);
        if (c === 'r') gsap.fromTo(s, { x: -10 }, { x: 0, duration: 0.45, ease: 'elastic.out(1, 0.3)' });
      }
    },

    drawIntro, drawResult, drawFinal,
  };
})();

// ============================================================ shell hooks

export default {
  meta: { title: '연타 Hz 대결', sub: '1초에 몇 번 누를 수 있을까요?<br>손가락으로 Hz를 만들어 로봇을 깨웁니다' },

  intro(art, R, ctx) { view.drawIntro(art, R.key, ctx); },

  mountPlay(el, ctx) {
    const S = ctx.state(), key = S.round.r.key, teams = ctx.teams();
    I = { key, lanes: {}, sigC: null, sounded: new Set(), leader: null, lastMiss: 0, live: false, mountedInPlay: S.phase === 'play' };
    for (const t of teams) I.lanes[t.id] = laneMem();
    view.mount(el, { key, teams, ctx });
  },

  updatePlay(s, ctx) { if (I) interpret(s, ctx); },

  frame(t, ctx) { if (!I) return; interpretFrame(t, ctx); view.frame(t); },

  unmountPlay() { I = null; view.unmount(); },

  result(el, s, ctx) { view.drawResult(el, s, resultData(s, ctx), ctx); },

  final(el, s, ctx) { view.drawFinal(el, s, finalData(s, ctx), ctx); },
};
