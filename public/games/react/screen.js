// Big screen for "반응속도로 지연·지터 재기": the controller.
// It reads the server state (s.g = games/react.mjs viewScreen) and the server clock, decides what happened, and calls
// the View (./view.js). The View only draws. To restyle, replace view.js/style.css and keep these functions.
// Sounds of the play phase: only 'false' when a false start or a press on red comes in. There is no sound at the
// signal (people would react to the sound, not to the screen) and none when "기다리세요" begins (it would mark the
// start of the 1.5–4s wait and help people time the signal). Result/final sounds that follow an animation are the View's.
//
// View API (all called by this file; team = team id 1..6; ms values are whole numbers or null when no data)
//   mount(el, info, ctx)          build the play board. info = { key: 'p'|'r1'|'r2'|'r3', metric: 'lat'|'jit',
//                                 judge: bool (red trials exist), teams: [{ id, name, color, ink, robot }],
//                                 axis: { max: 600, early: 80 } }   (early = below this many ms is a false start)
//   unmount()
//   setTrials(list, cur)          list = [{ past: bool, red: bool|null }] one per trial (red is null until its signal);
//                                 cur = index of the trial in progress, or -1
//   onWait(j, live)               "기다리세요" of trial j begins
//   onSignal(j, color, live)      color 'green'|'red'. Called in the first animation frame at or after the signal
//   onDone()                      the last window closed; waiting for the result
//   onReaction(r, live)           r = { key, team, name, rt, j }      a valid press after green
//   onFalseStart(f, live)         f = { key, team, name, j }          pressed before the signal (or faster than 80ms)
//   onWrongPress(f, live)         f = { key, team, name, rt, j }      pressed on red (judgment round)
//   setTeamStats(team, st)        st = { n, mean, sd, early, miss, wrong, held, present, pen, score }
//                                 mean = 지연, sd = 지터, pen = penalty already in score, score = this round's value
//   setLeader(team)               team with the best score so far (lower is better), or null
//   setBaseline(team, ms)         judgment round only: that team's round-1 mean (지연 without judgment)
//   onBest(j, b)                  b = { key, team, name, rt }  fastest valid press of trial j, ~1s after its signal
//   onHoldSummary(j, c)           c = { held, wrong }  after a red trial closes
//   drawIntro(artEl, key, ctx)    round intro panel
//   drawResult(el, model, ctx, s) model = { key, metric, practice, kicker, title, sub, rows, teamRts, cls, r1cls }
//                                 rows = server rows { team, rank, pts, value, label, mean, sd, n, pen, early, miss,
//                                 wrong, held, r1 } sorted by rank; teamRts = { team: [rt…] }; cls = class mean this
//                                 round; r1cls = class mean of round 1. s = raw shell state, only for ctx.defaultResult
//   drawFinal(el, model, ctx, s)  model = { standings: [{ team, pts, rank }], lat, latN, judge }
//                                 lat = class mean reaction of rounds 1–2, judge = class mean of round 3
// live = false means "catching up" (screen opened or reloaded mid-round): draw the state without animation.
import View from './view.js';

const link = document.createElement('link');
link.rel = 'stylesheet'; link.href = '/games/react/style.css';
document.head.append(link);

const AXIS = { max: 600, early: 80 };   // max: how far the view's axis runs; early: below this a press is a false start
const WRONG = 4, HELD = 5;
const SUB = {
  p: '팀 지연 = 팀원 반응 시간의 평균 + 벌점 (연습이라 점수에는 넣지 않습니다)',
  r1: '팀 지연 = 팀원 반응 시간의 평균 + 벌점 (부정 출발·놓침 1번에 100ms를 팀 인원으로 나눠 더함)',
  r2: '팀 지터 = 팀 반응 시간의 표준편차 + 벌점 (부정 출발·놓침 1번에 50ms를 팀 인원으로 나눠 더함)',
  r3: '팀 지연 = 초록에서 누른 반응 시간의 평균 + 벌점 (빨강에 누르기·부정 출발·놓침 1번에 100ms를 팀 인원으로 나눠 더함)',
};
const LATE = 300;   // an event seen this long after its time is drawn without animation

let C = null;

const roundKey = (s) => { const r = s && s.round && s.round.r; return r ? r.key : 'p'; };

function trialAt(S, t) {
  if (!S || !S.length || t < S[0].r) return null;
  let j = 0;
  while (j + 1 < S.length && t >= S[j + 1].r) j++;
  return { j, s: S[j] };
}

function falseSound() {
  const now = performance.now();
  if (now - C.lastFalse > 140) { C.lastFalse = now; C.ctx.sfx.play('false', 0.7); }
}

function resetAttempt(at) {
  Object.assign(C, { at, seen: new Set(), primed: false, waited: {}, signaled: {}, best: {}, hold: {}, done: false, statKey: {}, leader: undefined, base: {}, trialsKey: '' });
}

export default {
  // countdown word: gold '시작' stays apart from the green '지금!' signal; taps before the first wait are ignored anyway
  meta: { title: '반응속도로 지연·지터 재기', sub: '폰이 초록으로 바뀌면 바로 누르세요', goText: '시작', goColor: 'var(--gold)' },

  intro(art, R, ctx) { View.drawIntro(art, R.key, ctx); },

  mountPlay(el, ctx) {
    const key = roundKey(ctx.state());
    C = { ctx, key, sched: null, lastFalse: 0 };
    resetAttempt(null);
    View.mount(el, { key, metric: key === 'r2' ? 'jit' : 'lat', judge: key === 'r3', teams: ctx.teams(), axis: AXIS }, ctx);
  },

  updatePlay(s, ctx) {
    if (!C) return;
    const g = s.g || {};
    if (!g.sched) return;
    if (g.at !== C.at) resetAttempt(g.at);
    C.sched = g.sched;
    const live = C.primed;               // the first batch after (re)mount is old news
    const names = g.names || {};
    for (const [key, team, rt, j] of g.dots || []) {
      if (C.seen.has(key)) continue;
      C.seen.add(key);
      View.onReaction({ key, team, name: names[Math.floor(key / 16)] || '', rt, j }, live);
    }
    for (const [key, team, j, k, rt, name] of g.fouls || []) {
      if (C.seen.has('f' + key)) continue;
      C.seen.add('f' + key);
      if (k === WRONG) View.onWrongPress({ key, team, name, rt, j }, live);
      else View.onFalseStart({ key, team, name, j }, live);
      if (live) falseSound();
    }
    C.primed = true;
    let leader = null, best = Infinity;
    for (const t of ctx.teams()) {
      const o = g.teams && g.teams[t.id];
      if (!o) continue;
      const sk = JSON.stringify(o);
      if (C.statKey[t.id] !== sk) { C.statKey[t.id] = sk; View.setTeamStats(t.id, o); }
      if (o.score != null && o.score < best) { best = o.score; leader = t.id; }
      const base = g.r1 && g.r1.team ? g.r1.team[t.id] : null;
      if (C.key === 'r3' && base != null && C.base[t.id] !== base) { C.base[t.id] = base; View.setBaseline(t.id, base); }
    }
    if (leader !== C.leader) { C.leader = leader; View.setLeader(leader); }
  },

  frame(t, ctx) {
    if (!C || !C.sched || !ctx.net.samples.length) return;   // no judging before the clock is synced
    const S = C.sched;
    S.forEach((x, j) => {
      if (t >= x.c) { C.waited[j] = C.waited[j] || 2; C.signaled[j] = C.signaled[j] || 2; }   // over before we saw it
      else {
        if (t >= x.r && !C.waited[j]) { C.waited[j] = 1; View.onWait(j, t - x.r < LATE); }
        if (t >= x.g && !C.signaled[j]) { C.signaled[j] = 1; View.onSignal(j, x.red ? 'red' : 'green', t - x.g < LATE); }
      }
      if (!x.red && !C.best[j] && x.best && t >= x.g + 1000) {
        C.best[j] = 1;
        if (t < x.g + 3000) View.onBest(j, { key: x.best.k, team: x.best.t, name: x.best.nm, rt: x.best.rt });
      }
      if (x.red && !C.hold[j] && x.done && t >= x.c + 450) {
        C.hold[j] = 1;
        if (t < x.c + 3000) View.onHoldSummary(j, { held: (x.cnt || [])[HELD] || 0, wrong: (x.cnt || [])[WRONG] || 0 });
      }
    });
    if (!C.done && t >= S[S.length - 1].c) { C.done = true; View.onDone(); }
    const T = trialAt(S, t);
    const cur = T && t < T.s.c ? T.j : -1;
    const list = S.map(x => ({ past: t >= x.g, red: t >= x.g ? !!x.red : null }));
    const tk = cur + ':' + list.map(x => (x.past ? (x.red ? 'r' : 'g') : '-')).join('');
    if (tk !== C.trialsKey) { C.trialsKey = tk; View.setTrials(list, cur); }
  },

  unmountPlay() { View.unmount(); C = null; },

  result(el, s, ctx) {
    if (!s.result) return;
    const key = roundKey(s), g = s.g || {}, R = s.round.r;
    const scored = s.round.list.slice(0, s.round.i + 1).filter(x => !x.practice).length;
    const teamRts = {};
    for (const d of g.dots || []) (teamRts[d[1]] = teamRts[d[1]] || []).push(d[2]);
    View.drawResult(el, {
      key, metric: key === 'r2' ? 'jit' : 'lat', practice: !!R.practice, kicker: R.practice ? '' : s.round.scoredN === 1 ? '단판 승부' : `라운드 ${scored}`,
      title: R.practice ? '연습 결과' : `${R.title} 결과`, sub: SUB[key] || '',
      rows: s.result.rows, teamRts, cls: g.cls ?? null, r1cls: g.r1 ? g.r1.mean : null,
    }, ctx, s);
  },

  final(el, s, ctx) {
    ctx.sfx.play('reveal');
    const F = (s.g && s.g.final) || {};
    View.drawFinal(el, { standings: s.standings || [], lat: F.lat ?? null, latN: F.latN || 0, judge: F.judge ?? null, latNote: F.latNote ?? '1·2라운드', single: s.round && s.round.scoredN === 1 }, ctx, s);
  },
};
