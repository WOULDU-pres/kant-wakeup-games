// View for "반응속도로 지연·지터 재기", design B (차분한 야간 무대): DOM, motion and stage lights only.
// No game rules and no clock: it implements the View API listed at the top of screen.js, which calls it.
// Colors come only from CSS variables (style.css). Light comes from the three.js stage through ctx.stage
// (see _work/DESIGN_SYSTEM_B.md): spots after mount, flash at the signal (light only, no sound), pulse on a
// reaction, level 1 for the team in the lead and 0.4 for the rest, focus on the winner of a result.
//
// Play layout (1920×1080): a tall glass "signal light" on the left; one column per team on the right. Each column
// has the team robot standing in its spotlight and a glass card below with a vertical 0–600ms axis running down.
// A reaction is a dot of light that falls from the robot to its reaction time: the slower, the farther it falls.
// The mean (지연) is a line of light across the card, ±1 SD (지터) a soft band around it.
const gsap = window.gsap;

const AX = { max: 600, early: 80 };
const PIL = { x: 48, y: 150, w: 360, h: 890 };                       // signal light
const COL = { x0: 520, x1: 1872, gap: 20, feet: 278, top: 292, bottom: 1040 };
const CARD = { axTop: 132, axBottom: 716, pad: 22 };                  // inside a column card
const LAB = { x: 432, w: 76 };                                        // ms labels left of the columns

let V = null;
let AXIS = { max: AX.max, early: AX.early };

const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const signed = (d) => `${d >= 0 ? '+' : '−'}${Math.abs(d)}`;
const clampMs = (ms) => Math.max(0, Math.min(AXIS.max, ms));
const ay = (ms) => CARD.axTop + (clampMs(ms) / AXIS.max) * (CARD.axBottom - CARD.axTop);   // ms → y inside a card
const pct = (ms, max = AXIS.max) => (Math.max(0, Math.min(max, ms)) / max) * 100;
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const stage = () => (V && V.ctx.stage) || null;

function numTo(el, v, fmt) {
  if (v == null) { if (el._tw) el._tw.kill(); el._v = null; el.innerHTML = fmt(null); return; }
  if (el._v === v) return;
  const o = { v: el._v == null ? v : el._v };
  el._v = v;
  if (el._tw) el._tw.kill();
  el._tw = gsap.to(o, { v, duration: 0.45, ease: 'power2.out', onUpdate: () => { el.innerHTML = fmt(o.v); } });
}
const fmtMs = (v) => (v == null ? '<span class="rx-none">–</span>' : `${Math.round(v)}<small>ms</small>`);
const fmtSd = (v) => (v == null ? '<span class="rx-none">–</span>' : `±${Math.round(v)}<small>ms</small>`);

function columns(n) {
  const span = COL.x1 - COL.x0;
  const w = Math.min(520, Math.floor((span - COL.gap * (n - 1)) / n));
  const total = w * n + COL.gap * (n - 1);
  const x = COL.x0 + Math.floor((span - total) / 2);
  return Array.from({ length: n }, (_, i) => ({ x: x + i * (w + COL.gap), w }));
}

// ---------- signal light ----------
const SIGTEXT = {
  pre: (j) => ['준비', j ? '초록이면 누르고, 빨강이면 참으세요' : '폰이 초록으로 바뀌면 누르세요'],
  wait: (j) => ['기다리세요', j ? '초록이면 누르기, 빨강이면 참기' : '초록이 뜨면 바로 누르기'],
  go: () => ['지금!', '누르세요'],
  stop: () => ['참기!', '누르면 실수'],
  done: () => ['끝', '결과를 모으는 중'],
};
function setSig(kind) {
  V.pil.dataset.st = kind;
  const [w, s] = SIGTEXT[kind](V.info.judge);
  V.word.textContent = w; V.wsub.textContent = s;
}

function moveGap(c) {
  const m = c.stats && c.stats.mean, b = c.base;
  if (m == null || b == null) return;
  const y0 = ay(Math.min(b, m)), y1 = ay(Math.max(b, m));
  c.gapEl.style.display = 'block';
  c.gapEl.firstElementChild.textContent = `${signed(m - b)}ms`;
  const k = y0 + ':' + y1;
  if (c._gk !== k) { c._gk = k; gsap.to(c.gapEl, { top: y0, height: Math.max(2, y1 - y0), duration: 0.6, ease: 'power3.out', overwrite: true }); }
}

function setMood(c, lit) {
  c.card.style.setProperty('--lit', lit);
  c.rb.classList.toggle('dim', lit < 1);
}

const View = {
  // ---------- play board ----------
  mount(el, info, ctx) {
    AXIS = { max: (info.axis && info.axis.max) || AX.max, early: (info.axis && info.axis.early) || AX.early };
    const teams = info.teams, cols = columns(teams.length), n = teams.length;
    const size = n <= 4 ? 'l' : n === 5 ? 'm' : 's';
    const root = ctx.el('div', `rx-board rx-${size}` + (info.judge ? ' judge' : ''));
    // signal light
    const pil = ctx.el('div', 'rx-glass rx-pil');
    pil.style.cssText = `left:${PIL.x}px;top:${PIL.y}px;width:${PIL.w}px;height:${PIL.h}px`;
    pil.innerHTML = `<div class="rx-label">신호</div><div class="rx-lamp"><i></i></div>
      <div class="rx-word"></div><div class="rx-wsub"></div>
      <div class="rx-sep"></div>
      <div class="rx-label">시도</div><div class="rx-tcap num"></div><div class="rx-pills"></div>
      <div class="rx-glass rx-best"></div>`;
    root.append(pil);
    // ms labels
    const lab = ctx.el('div', 'rx-axlab');
    lab.style.cssText = `left:${LAB.x}px;top:${COL.top}px;width:${LAB.w}px;height:${COL.bottom - COL.top}px`;
    let h = `<span class="cap" style="top:${CARD.axTop - 46}px">반응<br>시간</span>`;
    h += `<span class="ez" style="top:${ay(AXIS.early / 2)}px">부정<br>출발</span>`;
    for (let v = 100; v <= AXIS.max; v += 100) h += `<span class="num" style="top:${ay(v)}px">${v}${v === AXIS.max ? '<small>ms</small>' : ''}</span>`;
    lab.innerHTML = h;
    root.append(lab);
    // team columns
    const cmap = {}, spots = [];
    teams.forEach((t, i) => {
      const g = cols[i];
      const rs = size === 'l' ? 124 : size === 'm' ? 108 : 96;
      const rb = ctx.teamVars(ctx.el('div', 'rx-rbox dim'), t);
      rb.style.cssText += `;left:${g.x + g.w / 2 - rs / 2}px;top:${COL.feet - rs}px;width:${rs}px;height:${rs}px`;
      rb.append(ctx.robot(t.id, 'sleep', 'rx-rb'));
      const card = ctx.teamVars(ctx.el('div', 'rx-glass rx-col'), t);
      card.style.cssText += `;left:${g.x}px;top:${COL.top}px;width:${g.w}px;height:${COL.bottom - COL.top}px;--lit:.4`;
      card.innerHTML = `<div class="rx-head"><span class="rx-tn"><i></i>${t.name}</span><span class="rx-foul num"></span></div>
        <div class="rx-nums"><span class="rx-big num"><span class="rx-none">–</span></span><span class="rx-small num"></span></div>
        <div class="rx-ax" style="top:${CARD.axTop}px;height:${CARD.axBottom - CARD.axTop}px">
          <div class="rx-early" style="height:${ay(AXIS.early) - CARD.axTop}px"></div><div class="rx-grid"></div>
        </div>
        <div class="rx-band"><span class="num"></span></div><div class="rx-ghost"><span class="num"></span></div>
        <div class="rx-gap"><span class="num"></span></div><div class="rx-mean"><span class="rx-pill num"></span></div>
        <div class="rx-dots"></div>`;
      root.append(rb, card);
      const grid = card.querySelector('.rx-grid');
      for (let v = 100; v < AXIS.max; v += 100) { const ln = ctx.el('i'); ln.style.top = (ay(v) - CARD.axTop) + 'px'; grid.append(ln); }
      const band = card.querySelector('.rx-band'), mean = card.querySelector('.rx-mean');
      cmap[t.id] = {
        g, card, rb, rs, inner: g.w - CARD.pad * 2, stats: null, base: null, mood: 'sleep',
        big: card.querySelector('.rx-big'), small: card.querySelector('.rx-small'), foul: card.querySelector('.rx-foul'),
        band, mean, pill: mean.querySelector('.rx-pill'), dots: card.querySelector('.rx-dots'),
        ghost: card.querySelector('.rx-ghost'), gapEl: card.querySelector('.rx-gap'),
        bandY: gsap.quickTo(band, 'top', { duration: 0.6, ease: 'power3.out' }),
        bandH: gsap.quickTo(band, 'height', { duration: 0.6, ease: 'power3.out' }),
        meanY: gsap.quickTo(mean, 'top', { duration: 0.6, ease: 'power3.out' }),
        rows: new Map(), nx: 0, shownMean: false, shownBand: false,
      };
      spots.push({ team: t.id, x: g.x + g.w / 2, y: COL.feet, w: Math.round(g.w * 0.9) });
    });
    el.append(root);
    V = {
      ctx, info, root, pil, cols: cmap, dotEls: new Map(), D: size === 'l' ? 16 : size === 'm' ? 14 : 13,
      lamp: pil.querySelector('.rx-lamp'), word: pil.querySelector('.rx-word'), wsub: pil.querySelector('.rx-wsub'),
      tcap: pil.querySelector('.rx-tcap'), pills: pil.querySelector('.rx-pills'), best: pil.querySelector('.rx-best'),
    };
    setSig('pre');
    const st = stage();
    if (st) { st.focus(null); st.spots(spots); for (const t of teams) st.level(t.id, 0.4); }
    gsap.from([pil, ...root.querySelectorAll('.rx-col')], { y: 40, opacity: 0, filter: 'blur(8px)', duration: 0.6, ease: 'power3.out', stagger: 0.06, clearProps: 'filter' });
  },

  unmount() { V = null; },

  setTrials(list, cur) {
    if (!V) return;
    if (V.pills.children.length !== list.length) { V.pills.innerHTML = ''; list.forEach(() => V.pills.append(V.ctx.el('i'))); }
    [...V.pills.children].forEach((p, i) => {
      const x = list[i];
      p.className = (i === cur ? 'cur ' : '') + (x.past ? (x.red ? 'red' : 'grn') : '');
    });
    const done = cur >= 0 ? cur + 1 : list.filter(x => x.past).length;
    V.tcap.innerHTML = list.length ? `${done}<small> / ${list.length}</small>` : '';
  },

  onWait(j, live) {
    if (!V) return;
    setSig('wait');
    if (live) gsap.fromTo(V.word, { opacity: 0.3 }, { opacity: 1, duration: 0.25 });
  },

  onSignal(j, color, live) {
    if (!V) return;
    setSig(color === 'red' ? 'stop' : 'go');
    if (gsap.getProperty(V.best, 'opacity') > 0) gsap.to(V.best, { opacity: 0, duration: 0.15 });
    if (!live) return;
    const st = stage();
    if (st) st.flash(cssVar(color === 'red' ? '--bad' : '--ok'), 0.8);
    gsap.fromTo(V.lamp, { scale: 1.18 }, { scale: 1, duration: 0.4, ease: 'expo.out' });
    gsap.fromTo(V.word, { scale: 1.2 }, { scale: 1, duration: 0.35, ease: 'expo.out' });
  },

  onDone() { if (V) setSig('done'); },

  onReaction(r, live) {
    const c = V && V.cols[r.team]; if (!c) return;
    const D = V.D;
    // beeswarm: rows of D px along the axis, dots fill outward from the center line
    const y = ay(r.rt), row = Math.round((y - CARD.axTop) / D);
    const k = c.rows.get(row) || 0;
    c.rows.set(row, k + 1);
    const cap = Math.max(1, Math.floor(c.inner / D));
    const kk = k % cap, side = kk === 0 ? 0 : (kk % 2 ? 1 : -1) * Math.ceil(kk / 2);
    const cx = CARD.pad + c.inner / 2 + side * D + (k >= cap ? D / 2 : 0);
    const e = V.ctx.el('div', 'rx-dot' + (r.rt > AXIS.max ? ' over' : ''));
    e.style.cssText = `width:${D}px;height:${D}px;left:${cx - D / 2}px;top:${CARD.axTop + row * D - D / 2}px`;
    c.dots.append(e);
    V.dotEls.set(r.key, e);
    if (!live) return;
    const fall = (COL.top + CARD.axTop + row * D) - (COL.feet - c.rs * 0.35);   // from the robot down to its time
    gsap.timeline()
      .fromTo(e, { y: -fall, scaleY: 1.5, scaleX: 0.7, opacity: 0.4 }, { y: 0, opacity: 1, duration: 0.22 + fall / 1600, ease: 'power2.in' })
      .to(e, { scaleX: 1.5, scaleY: 0.6, duration: 0.07, ease: 'power1.out' })
      .to(e, { scaleX: 1, scaleY: 1, duration: 0.4, ease: 'elastic.out(1.1, 0.4)' });
    const st = stage();
    if (st) st.pulse(r.team, Math.max(0.3, Math.min(1, (500 - r.rt) / 300)));
  },

  onFalseStart(f, live) { popFoul(f, false, live); },
  onWrongPress(f, live) { popFoul(f, true, live); },

  setTeamStats(team, st) {
    const c = V && V.cols[team]; if (!c) return;
    c.stats = st;
    const jit = V.info.metric === 'jit';
    numTo(c.big, jit ? st.sd : st.mean, jit ? fmtSd : fmtMs);
    const narrow = V.info.teams.length > 4;
    if (V.info.judge && narrow && c.base != null && st.mean != null) c.small.textContent = `1R보다 ${signed(st.mean - c.base)}ms`;   // the gap label has no room
    else c.small.textContent = jit ? (st.mean != null ? `지연 ${st.mean}ms` : '') : (st.sd != null ? `지터 ±${st.sd}ms` : '');
    const fouls = st.early + st.miss + st.wrong;
    c.foul.textContent = fouls ? `✕ ${fouls}` : '';
    c.foul.classList.toggle('on', fouls > 0);
    if (st.mean != null) {
      if (!c.shownMean) { c.shownMean = true; gsap.set(c.mean, { top: ay(st.mean) }); gsap.fromTo(c.mean, { opacity: 0, scaleX: 0 }, { opacity: 1, scaleX: 1, duration: 0.45, ease: 'power3.out' }); }
      c.meanY(ay(st.mean));
      c.pill.textContent = `${st.mean}`;
    }
    if (st.sd != null && st.mean != null) {
      const y0 = ay(st.mean - st.sd), y1 = ay(st.mean + st.sd);
      if (!c.shownBand) { c.shownBand = true; gsap.set(c.band, { top: ay(st.mean), height: 0 }); gsap.to(c.band, { opacity: 1, duration: 0.4 }); }
      c.bandY(y0); c.bandH(Math.max(2, y1 - y0));
      c.band.firstElementChild.textContent = `±${st.sd}`;
    }
    moveGap(c);
  },

  setLeader(team) {
    if (!V) return;
    const st = stage();
    for (const id in V.cols) {
      const c = V.cols[id], lead = Number(id) === team, mood = lead ? 'awake' : 'sleep';
      setMood(c, lead ? 1 : 0.4);
      if (st) st.level(Number(id), lead ? 1 : 0.4);
      if (c.mood === mood) continue;
      c.mood = mood;
      c.rb.innerHTML = '';
      c.rb.append(V.ctx.robot(Number(id), mood, 'rx-rb'));
      if (lead) gsap.fromTo(c.rb, { y: 0 }, { y: -14, duration: 0.16, yoyo: true, repeat: 1, ease: 'power2.out' });
    }
  },

  setBaseline(team, ms) {
    const c = V && V.cols[team]; if (!c) return;
    c.base = ms;
    c.ghost.style.display = 'block';
    c.ghost.style.top = ay(ms) + 'px';
    c.ghost.firstElementChild.textContent = `1R ${ms}`;
    moveGap(c);
  },

  onBest(j, b) {
    if (!V) return;
    const t = V.ctx.team(b.team);
    const el = V.best;
    el.innerHTML = `<div class="rx-label">이번 1등</div><div class="rx-bname"><i></i>${t ? t.name : ''} <b>${esc(b.name)}</b></div><div class="rx-brt num">${b.rt}<small>ms</small></div>`;
    if (t) V.ctx.teamVars(el, t);
    const d = V.dotEls.get(b.key), c = V.cols[b.team];
    if (d && c) {
      const ring = V.ctx.el('div', 'rx-ring');
      ring.style.cssText = `left:${d.style.left};top:${d.style.top};width:${d.style.width};height:${d.style.height}`;
      c.dots.append(ring);
      gsap.fromTo(ring, { scale: 1, opacity: 1 }, { scale: 3.4, opacity: 0, duration: 0.9, ease: 'power2.out', onComplete: () => ring.remove() });
      d.classList.add('best');
    }
    gsap.fromTo(el, { opacity: 0, y: 24, filter: 'blur(6px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.45, ease: 'power3.out' });
  },

  onHoldSummary(j, c) {
    if (!V) return;
    V.best.style.removeProperty('--tc');
    V.best.innerHTML = `<div class="rx-label">빨강 신호</div><div class="rx-hold">참기 성공 <b class="num">${c.held}명</b></div><div class="rx-hold bad">실수 <b class="num">${c.wrong}명</b></div>`;
    gsap.fromTo(V.best, { opacity: 0, y: 24, filter: 'blur(6px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration: 0.45, ease: 'power3.out' });
  },

  // ---------- static screens ----------
  drawIntro(art, key, ctx) {
    const card = ctx.el('div', 'rx-icard');
    card.append(introSvg(key, ctx));
    art.append(card);
    const kv = art.querySelector('img.kv');
    if (kv) kv.addEventListener('error', () => art.classList.add('rx-nokv'));
    else art.classList.add('rx-nokv');
  },

  drawResult(el, m, ctx) {
    const rows = m.rows, n = rows.length, jit = m.metric === 'jit';
    const root = ctx.el('div', 'rx-res');   // 'dense' is added below when rows get short
    const kicker = m.kicker || '';
    root.innerHTML = `<div class="rx-rhead"><div class="rx-label gold">${kicker}</div><h2>${esc(m.title)}</h2><div class="rx-rsub">${esc(m.sub)}</div></div>`;
    const extraH = m.key === 'r3' ? 84 : 0;
    const top = 330, bottom = 1080 - 44 - 40 - extraH;
    const gap = n > 4 ? 12 : 16;
    const H = Math.max(86, Math.min(150, Math.floor((bottom - top - gap * (n - 1)) / n)));
    if (H < 120) root.classList.add('dense');
    const X0 = 96, X1 = 1824, padL = 28, rankW = 104, tile = H - 26, nameW = n > 4 ? 150 : 170, valW = 300;
    const sx0 = X0 + padL + rankW + 18 + tile + 22 + nameW + 18, sx1 = X1 - 28 - valW - 24;   // strip x range
    const teamRts = m.teamRts || {}, spots = [];
    rows.forEach((row, i) => {
      const t = ctx.team(row.team);
      const r = ctx.teamVars(ctx.el('div', 'rx-glass rx-rrow' + (row.rank === 1 ? ' first' : '')), t);
      const y = top + i * (H + gap);
      r.style.cssText += `;left:${X0}px;top:${y}px;width:${X1 - X0}px;height:${H}px;--lit:${row.rank === 1 ? 1 : 0.35}`;
      const rk = ctx.el('div', 'rx-rk num', `${row.rank}<small>위</small>${m.practice ? '' : `<span class="rx-pts">+${row.pts}점</span>`}`);
      rk.style.cssText = `left:${padL}px;width:${rankW}px`;
      const tl = ctx.el('div', 'rx-tile');
      tl.style.cssText = `left:${padL + rankW + 18}px;top:13px;width:${tile}px;height:${tile}px`;
      tl.append(ctx.robot(row.team, row.rank === 1 ? 'awake' : 'sleep', 'rx-trb'));
      const nm = ctx.el('div', 'rx-rn', `<i></i>${t.name}`);
      nm.style.cssText = `left:${padL + rankW + 18 + tile + 22}px;width:${nameW}px`;
      // distribution strip on the same ms axis
      const sw = sx1 - sx0, sh = Math.round(H * 0.52);
      const strip = ctx.el('div', 'rx-strip');
      strip.style.cssText = `left:${sx0 - X0}px;top:${Math.round((H - sh) / 2)}px;width:${sw}px;height:${sh}px`;
      strip.innerHTML = '<div class="rx-sgrid"></div>';
      if (row.mean != null && row.value < 9999) {
        if (row.sd != null) {
          const b = ctx.el('div', 'rx-sband');
          b.style.cssText = `left:${pct(row.mean - row.sd)}%;width:${Math.max(0.5, pct(row.mean + row.sd) - pct(row.mean - row.sd))}%`;
          strip.append(b);
        }
        if (!jit && row.pen > 0) {
          const pz = ctx.el('div', 'rx-penz');
          pz.style.cssText = `left:${pct(row.mean)}%;width:${Math.max(0.3, pct(row.value) - pct(row.mean))}%`;
          strip.append(pz);
        }
        const mk = ctx.el('div', 'rx-smean');
        mk.style.left = pct(row.mean) + '%';
        strip.append(mk);
      }
      if (m.key === 'r3' && row.r1 != null) {
        const gh = ctx.el('div', 'rx-sghost', `<span class="num">1R ${row.r1}</span>`);
        gh.style.left = pct(row.r1) + '%';
        strip.append(gh);
      }
      const dots = ctx.el('div', 'rx-sdots');
      const D = H >= 120 ? 13 : 11, step = D - 2, cap = Math.max(1, Math.floor((sh - 4 - D) / step) + 1);
      const stacks = {};
      for (const rt of (teamRts[row.team] || []).slice().sort((a, b) => a - b)) {
        const bin = Math.round(Math.min(AXIS.max, rt) / 8);
        const k = stacks[bin] = (stacks[bin] || 0) + 1;
        const e = ctx.el('div', 'rx-sdot');
        e.style.cssText = `left:calc(${pct(bin * 8)}% - ${D / 2}px);bottom:${2 + Math.min(k - 1, cap - 1) * step}px;width:${D}px;height:${D}px`;
        dots.append(e);
      }
      strip.append(dots);
      // value
      const parts = [];
      if (row.mean != null && !jit && row.pen > 0) parts.push(`평균 ${row.mean} + 벌점 ${row.pen}`);
      if (jit && row.mean != null) parts.push(row.pen > 0 ? `표준편차 ${row.sd} + 벌점 ${row.pen}` : `평균 ${row.mean}ms`);
      if (m.key === 'r3' && row.r1 != null && row.mean != null) parts.push(`1라운드보다 ${signed(row.mean - row.r1)}ms`);
      if (!parts.length) {
        const f = [];
        if (row.early) f.push(`부정 출발 ${row.early}`);
        if (row.miss) f.push(`놓침 ${row.miss}`);
        if (row.wrong) f.push(`실수 ${row.wrong}`);
        if (f.length) parts.push(f.join(' · '));
      }
      const lines = H < 120 ? parts.slice(-1) : parts;
      const val = ctx.el('div', 'rx-rv');
      val.style.cssText = `right:28px;width:${valW}px`;
      const big = row.value >= 9999 ? `<span class="rx-rbig small">${esc(row.label)}</span>`
        : jit ? `<span class="rx-rbig num">±${row.value}<small>ms</small></span>` : `<span class="rx-rbig num">${row.value}<small>ms</small></span>`;
      val.innerHTML = `${big}<div class="rx-rsubv">${lines.map(esc).join('<br>')}</div>`;
      r.append(rk, tl, nm, strip, val);
      root.append(r);
      spots.push({ team: row.team, x: X0 + padL + rankW + 18 + tile / 2, y: y + H - 10, w: tile * 1.6 });
    });
    // axis ruler under the strips
    const axr = ctx.el('div', 'rx-sax');
    const axTop = top + n * (H + gap) - gap + 8;
    axr.style.cssText = `left:${sx0}px;top:${axTop}px;width:${sx1 - sx0}px`;
    let h = `<span class="cap">반응 시간</span>`;
    for (let v = 0; v <= AXIS.max; v += 100) h += `<span class="num" style="left:${pct(v)}%">${v}${v === AXIS.max ? '<small>ms</small>' : ''}</span>`;
    axr.innerHTML = h;
    root.append(axr);
    if (m.key === 'r3') {
      const cmp = ctx.el('div', 'rx-glass rx-cmp');
      cmp.style.cssText = `left:${X0}px;top:${axTop + 44}px;width:${X1 - X0}px`;
      cmp.innerHTML = m.r1cls != null && m.cls != null
        ? `<span class="rx-label">반 평균 지연</span><span>1라운드 <b class="num">${m.r1cls}ms</b></span><span class="arrow"></span><span>3라운드 <b class="num">${m.cls}ms</b></span><span class="delta num">${signed(m.cls - m.r1cls)}ms</span><span class="why">인지 → 판단 → 제어, 단계가 늘면 지연이 늘어납니다</span>`
        : `<span class="rx-label">반 평균 지연</span><span>3라운드 <b class="num">${m.cls ?? '–'}ms</b></span><span class="why">판단 단계가 끼면 지연이 늘어납니다</span>`;
      root.append(cmp);
    }
    el.append(root);
    // reveal from last place up; the winner gets the light
    const st = ctx.stage;
    if (st) { st.focus(null); st.spots(spots); for (const r of rows) st.level(r.team, 0.35); }
    ctx.sfx.play('reveal', 0.8);
    const rowEls = [...root.querySelectorAll('.rx-rrow')];
    const tl = gsap.timeline({ delay: 0.25 });
    tl.from(root.querySelector('.rx-rhead'), { y: 20, opacity: 0, duration: 0.45, ease: 'power3.out' }, 0);
    rowEls.slice().reverse().forEach((r, i) => {
      const at = 0.3 + i * 0.3;
      tl.from(r, { y: 40, opacity: 0, filter: 'blur(8px)', duration: 0.5, ease: 'power3.out', clearProps: 'filter' }, at)
        .from(r.querySelectorAll('.rx-sdot'), { y: -24, opacity: 0, duration: 0.3, ease: 'power2.in', stagger: { each: 0.01, from: 'random' } }, at + 0.2)
        .from(r.querySelector('.rx-rbig'), { scale: 0.6, opacity: 0, duration: 0.35, ease: 'back.out(2.2)' }, at + 0.3);
    });
    const winAt = 0.3 + n * 0.3 + 0.1;
    tl.add(() => {
      ctx.sfx.play(m.practice ? 'point' : 'win', 0.9);
      if (st) {
        st.level(rows[0].team, 1); st.focus(rows[0].team);
        const v = rowEls[0] && rowEls[0].querySelector('.rx-rbig');
        if (v && st.glow) st.glow(v, { color: cssVar('--gold'), k: 0.42 });
      }
    }, winAt);
    const ax = root.querySelector('.rx-sax'), cmp = root.querySelector('.rx-cmp');
    tl.from([ax, cmp].filter(Boolean), { opacity: 0, y: 12, duration: 0.4 }, 0.4);
  },

  drawFinal(el, m, ctx) {
    const st = m.standings || [];
    const root = ctx.el('div', 'rx-final');
    root.innerHTML = `<div class="rx-rhead"><div class="rx-label gold">${m.single ? '단판 승부' : '세 라운드 점수 합계'}</div><h2>최종 순위</h2></div>`;
    if (st.length > 3) root.querySelector('.rx-rhead').append(ctx.el('div', 'rx-others', st.slice(3).map(r => `<span class="rx-glass">${r.rank}위 ${ctx.team(r.team).name} <b class="num">${r.pts}점</b></span>`).join('')));
    // podium: robots on the floor in their spotlights, glass cards below
    const POD = [{ i: 1, x: 250 }, { i: 0, x: 540 }, { i: 2, x: 830 }];
    const spots = [], pairs = [];
    for (const p of POD) {
      const r = st[p.i]; if (!r) continue;
      const t = ctx.team(r.team), first = r.rank === 1, rs = first ? 250 : 190, feet = 760;
      const rb = ctx.teamVars(ctx.el('div', 'rx-prb' + (first ? ' first' : '')), t);
      rb.style.cssText += `;left:${p.x - rs / 2}px;top:${feet - rs}px;width:${rs}px;height:${rs}px`;
      rb.append(ctx.robot(r.team, first ? 'awake' : 'sleep', 'rx-rb'));
      const card = ctx.teamVars(ctx.el('div', 'rx-glass rx-pcard' + (first ? ' first' : '')), t);
      card.style.cssText += `;left:${p.x - 125}px;top:${feet + 30}px;width:250px;--lit:${first ? 1 : 0.4}`;
      card.innerHTML = `<div class="rk num">${r.rank}<small>위</small></div><div class="tn"><i></i>${t.name}</div><div class="pt num">${r.pts}<small>점</small></div>`;
      pairs.push({ rank: r.rank, card, rb });
      root.append(rb, card);
      spots.push({ team: r.team, x: p.x, y: feet, w: rs * 1.3 });
    }
    // human vs robot on one axis
    const { lat, judge } = m;
    const top = Math.max(lat || 0, judge || 0);
    const axMax = top + 20 <= 400 ? 400 : Math.ceil((top + 20) / 100) * 100;   // 800px track: 400ms → 2px per ms
    const P = (ms) => pct(ms, axMax);
    const rowsC = [
      { k: 'robot', cap: '로봇 제어 주기', val: '1', note: '1000Hz', ms: 1 },
      { k: 'human', cap: '우리 반 평균 지연', val: lat != null ? `${lat}` : '–', note: m.latNote ?? '1·2라운드', ms: lat || 0 },
    ];
    if (judge != null) rowsC.push({ k: 'judge', cap: '판단까지 하면', val: `${judge}`, note: '3라운드', ms: judge });
    let ticks = '';
    for (let v = 0; v <= axMax; v += 100) ticks += `<span class="num" style="left:${P(v)}%">${v}${v === axMax ? 'ms' : ''}</span>`;
    const right = ctx.el('div', 'rx-glass rx-fr');
    right.innerHTML = `<div class="rx-label">반응 한 번에 걸리는 시간</div>
      <div class="rx-frows">${rowsC.map(r => `<div class="rx-frow ${r.k}"><div class="rx-fhd"><span class="c">${r.cap}</span><span class="n">${r.note}</span><span class="v num">${r.val}<small>ms</small></span></div>
        <div class="rx-ftrack"><div class="rx-fbar" style="width:${Math.max(0.25, P(r.ms))}%"></div>${r.k === 'robot' ? '<div class="rx-fping"></div>' : ''}${r.k === 'human' && lat ? `<div class="rx-fticks" style="width:${P(lat)}%;background-size:${800 / axMax}px 100%"></div>` : ''}</div></div>`).join('')}</div>
      <div class="rx-fax">${ticks}</div>
      <div class="rx-fmsg">${lat ? '사람이 한 번 반응하는 동안<br>로봇은 <b class="num">0</b>번 제어합니다' : '로봇은 1초에 1000번 제어합니다'}</div>`;
    root.append(right);
    el.append(root);
    const stg = ctx.stage;
    if (stg) { stg.focus(null); stg.spots(spots); for (const r of st.slice(0, 3)) stg.level(r.team, 0.4); }
    const tl = gsap.timeline({ delay: 0.3 });
    tl.from(root.querySelector('.rx-rhead'), { y: 20, opacity: 0, duration: 0.45, ease: 'power3.out' }, 0);
    const order = pairs.slice().sort((a, b) => b.rank - a.rank);   // ties keep their own robot
    order.forEach(({ card, rb }, i) => {
      const at = 0.2 + i * 0.45;
      tl.from(card, { y: 40, opacity: 0, filter: 'blur(8px)', duration: 0.5, ease: 'power3.out', clearProps: 'filter' }, at)
        .from(rb, { y: -60, opacity: 0, duration: 0.6, ease: 'bounce.out' }, at + 0.1);
    });
    const winner = st[0];
    tl.add(() => {
      ctx.sfx.play('win');
      if (stg && winner) {
        stg.level(winner.team, 1); stg.focus(winner.team);
        const pt = root.querySelector('.rx-pcard.first .pt');
        if (pt && stg.glow) stg.glow(pt, { color: cssVar('--gold'), k: 0.42 });
      }
    }, 0.2 + order.length * 0.45);
    const R0 = 1.0;
    tl.from(right, { y: 40, opacity: 0, filter: 'blur(8px)', duration: 0.5, ease: 'power3.out', clearProps: 'filter' }, R0)
      .from(right.querySelectorAll('.rx-frow'), { y: 20, opacity: 0, duration: 0.35, stagger: 0.12, ease: 'power3.out' }, R0 + 0.2)
      .from(right.querySelectorAll('.rx-fbar'), { scaleX: 0, transformOrigin: '0 50%', duration: 0.7, stagger: 0.12, ease: 'power3.out' }, R0 + 0.35);
    const ping = right.querySelector('.rx-fping');
    if (ping) tl.fromTo(ping, { scale: 0.4, opacity: 1 }, { scale: 3, opacity: 0, duration: 0.6, repeat: 2, ease: 'power2.out' }, R0 + 0.9);
    const tk = right.querySelector('.rx-fticks'), cnt = right.querySelector('.rx-fmsg b');
    if (tk && cnt && lat) {
      const o = { v: 0 };
      tl.from(tk, { clipPath: 'inset(0 100% 0 0)', duration: 1.3, ease: 'none' }, R0 + 1.1)
        .to(o, { v: lat, duration: 1.3, ease: 'none', onUpdate: () => { cnt.textContent = Math.round(o.v); } }, R0 + 1.1)
        .from(right.querySelector('.rx-fmsg'), { opacity: 0, y: 16, duration: 0.3 }, R0 + 1.0);
    }
  },
};

function popFoul(f, wrong, live) {
  const c = V && V.cols[f.team]; if (!c) return;
  const sz = wrong ? V.D + 8 : (V.info.teams.length > 4 ? 22 : 26);
  let x, y;
  if (wrong) {                        // pressed on red: a mark in the swarm at its time
    const D = V.D, row = Math.round((ay(f.rt) - CARD.axTop) / D);
    const k = c.rows.get(row) || 0;
    c.rows.set(row, k + 1);
    const cap = Math.max(1, Math.floor(c.inner / D)), kk = k % cap;
    const side = kk === 0 ? 0 : (kk % 2 ? 1 : -1) * Math.ceil(kk / 2);
    x = CARD.pad + c.inner / 2 + side * D - sz / 2;
    y = CARD.axTop + row * D - sz / 2;
  } else {                            // too early: fill the false-start zone cell by cell
    const zh = ay(AXIS.early) - CARD.axTop - 4;
    const cols = Math.max(1, Math.floor(c.inner / (sz + 8))), rows = Math.max(1, Math.floor(zh / (sz + 4)));
    const i = c.nx++;
    const cw = c.inner / cols, rh = zh / rows;
    x = CARD.pad + (i % cols) * cw + (cw - sz) / 2 + Math.floor(i / (cols * rows)) * 6;
    y = CARD.axTop + 2 + (Math.floor(i / cols) % rows) * rh + (rh - sz) / 2;
  }
  const e = V.ctx.el('div', 'rx-x' + (wrong ? ' wrong' : ''));
  e.style.cssText = `width:${sz}px;height:${sz}px;left:${x}px;top:${y}px`;
  c.dots.append(e);
  if (!live) return;
  gsap.fromTo(e, { scale: 0, rotation: -120 }, { scale: 1, rotation: 0, duration: 0.5, ease: 'back.out(3)' });
  gsap.to(c.card, { x: '+=6', duration: 0.5, ease: 'deckShake' });
  if (f.name) {
    const tag = V.ctx.el('div', 'rx-xtag' + (wrong ? ' wrong' : ''), `${esc(f.name)} ${wrong ? '실수' : '부정 출발'}`);
    tag.style.cssText = `left:${CARD.pad}px;width:${c.inner}px;top:${(wrong ? y + sz + 6 : ay(AXIS.early) + 6)}px`;
    c.dots.append(tag);
    gsap.timeline({ onComplete: () => tag.remove() })
      .fromTo(tag, { opacity: 0, y: -6 }, { opacity: 1, y: 0, duration: 0.2 })
      .to(tag, { opacity: 0, duration: 0.3 }, 1.4);
  }
}

// ---------- intro diagrams (card over the key visual) ----------
function introSvg(key, ctx) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 712 290');
  svg.setAttribute('class', 'rx-isvg');
  const add = (parent, tag, a, txt) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; parent.append(e); return e; };
  const group = (teamId) => { const g = add(svg, 'g', {}); if (teamId) ctx.teamVars(g, ctx.team(teamId)); return g; };
  const tl = gsap.timeline({ delay: 0.25 });
  if (key === 'p') {
    add(svg, 'line', { x1: 40, y1: 150, x2: 672, y2: 150, class: 'rx-iax' });
    const sig = add(svg, 'circle', { cx: 120, cy: 150, r: 26, class: 'rx-i-go' });
    add(svg, 'text', { x: 120, y: 215, class: 'rx-it', 'text-anchor': 'middle' }, '신호');
    const bar = add(svg, 'rect', { x: 120, y: 92, width: 330, height: 22, rx: 11, class: 'rx-i-gold' });
    const tap = add(svg, 'circle', { cx: 450, cy: 150, r: 26, class: 'rx-i-ink' });
    add(svg, 'text', { x: 450, y: 215, class: 'rx-it', 'text-anchor': 'middle' }, '누름');
    const lab = add(svg, 'text', { x: 285, y: 70, class: 'rx-ib', 'text-anchor': 'middle' }, '반응 시간 = 지연');
    tl.from(sig, { attr: { r: 0 }, duration: 0.35, ease: 'back.out(3)' })
      .from(bar, { attr: { width: 0 }, duration: 0.6, ease: 'none' }, '+=0.1')
      .from(tap, { attr: { r: 0 }, duration: 0.3, ease: 'back.out(3)' })
      .from(lab, { opacity: 0, y: 12, duration: 0.35 }, '-=0.1');
  } else if (key === 'r1') {
    add(svg, 'line', { x1: 40, y1: 200, x2: 672, y2: 200, class: 'rx-iax' });
    for (const [x, t] of [[40, '0'], [240, '200'], [440, '400'], [640, '600ms']]) add(svg, 'text', { x, y: 240, class: 'rx-is', 'text-anchor': 'middle' }, t);
    const g = group(2), stack = {};
    const ds = [262, 286, 286, 310, 310, 310, 334, 334, 358, 382, 430].map((x) => { const k = stack[x] = (stack[x] || 0) + 1; return add(g, 'circle', { cx: x, cy: 200 - 13 - (k - 1) * 22, r: 10, class: 'rx-i-team' }); });
    const mk = add(svg, 'line', { x1: 324, y1: 70, x2: 324, y2: 200, class: 'rx-imean' });
    const lab = add(svg, 'text', { x: 336, y: 62, class: 'rx-ib' }, '지연: 평균 반응 시간');
    tl.from(ds, { attr: { cy: -20 }, duration: 0.4, ease: 'power3.in', stagger: 0.07 })
      .from(mk, { attr: { y1: 200 }, duration: 0.4, ease: 'power3.out' })
      .from(lab, { opacity: 0, x: -14, duration: 0.35 }, '-=0.15');
  } else if (key === 'r2') {
    const lab = add(svg, 'text', { x: 356, y: 34, class: 'rx-ib', 'text-anchor': 'middle' }, '지터: 들쭉날쭉한 정도');
    [[150, '고른 팀', [396, 420, 420, 420, 444, 444], 3], [262, '들쭉날쭉한 팀', [250, 330, 400, 470, 540, 640], 1]].forEach(([y, name, xs, teamId], i) => {
      add(svg, 'line', { x1: 210, y1: y, x2: 690, y2: y, class: 'rx-iax' });
      add(svg, 'text', { x: 196, y: y - 4, class: 'rx-it', 'text-anchor': 'end' }, name);
      const g = group(teamId);
      const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
      const sdv = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1));
      const band = add(g, 'rect', { x: mean - sdv, y: y - 78, width: sdv * 2, height: 78, rx: 12, class: 'rx-i-band' });
      const st = {};
      const ds = xs.map((x) => { const k = st[x] = (st[x] || 0) + 1; return add(g, 'circle', { cx: x, cy: y - 12 - (k - 1) * 22, r: 10, class: 'rx-i-team' }); });
      tl.from(ds, { attr: { cy: y - 120 }, opacity: 0, duration: 0.28, ease: 'power3.in', stagger: 0.05 }, i * 0.45)
        .from(band, { attr: { x: mean, width: 0 }, duration: 0.4, ease: 'power3.out' }, i * 0.45 + 0.4);
    });
    tl.from(lab, { opacity: 0, y: 10, duration: 0.3 }, 0.9);
  } else if (key === 'r3') {
    const boxes = [['인지', 60], ['판단', 270], ['제어', 480]].map(([t, x]) => {
      const g = add(svg, 'g', {});
      add(g, 'rect', { x, y: 40, width: 172, height: 76, rx: 18, class: 'rx-ibox' });
      add(g, 'text', { x: x + 86, y: 89, class: 'rx-ib', 'text-anchor': 'middle' }, t);
      return g;
    });
    const arrows = [232, 442].map((x) => add(svg, 'path', { d: `M${x + 6},78 h26 m-10,-10 l10,10 l-10,10`, class: 'rx-iarr' }));
    const b1 = add(group(2), 'rect', { x: 60, y: 168, width: 310, height: 30, rx: 10, class: 'rx-i-team' });
    const b2 = add(svg, 'rect', { x: 370, y: 168, width: 110, height: 30, rx: 10, class: 'rx-i-bad' });
    add(svg, 'text', { x: 60, y: 236, class: 'rx-is' }, '누르기만');
    const lab2 = add(svg, 'text', { x: 486, y: 192, class: 'rx-is' }, '+판단');
    const lab = add(svg, 'text', { x: 60, y: 276, class: 'rx-ib' }, '단계가 늘면 지연이 늘어납니다');
    tl.from(boxes, { opacity: 0, scale: 0.6, transformOrigin: '50% 50%', duration: 0.35, ease: 'back.out(2.4)', stagger: 0.18 })
      .from(arrows, { opacity: 0, duration: 0.2, stagger: 0.18 }, 0.2)
      .from(b1, { attr: { width: 0 }, duration: 0.5, ease: 'power2.out' })
      .from(b2, { attr: { width: 0 }, duration: 0.4, ease: 'power2.out' })
      .from(lab2, { opacity: 0, duration: 0.2 }, '-=0.1')
      .from(lab, { opacity: 0, y: 10, duration: 0.35 });
  }
  return svg;
}

export default View;
