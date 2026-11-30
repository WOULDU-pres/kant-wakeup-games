// 반응속도로 지연·지터 재기 (2강: 지연 latency, 지터 jitter)
// Each round is a fixed list of trials on the server clock. Trial j:
//   readyAt  "기다리세요" starts (= previous trial's closeAt)
//   goAt     the signal (green, or red in the judgment round), same moment on the big screen and every phone
//   closeAt  goAt + WIN; no press by then is a miss (or a successful hold on red)
// Phones time the reaction on the phone clock (rt = pointerdown timeStamp - first green frame) and send
// {t:'act', j, rt} or {t:'act', j, early:true}. The server keeps one record per person per trial.

const WIN = 1500;          // response window after the signal
const LEAD = 700;          // first "기다리세요" starts after the GO overlay is gone
const TAIL = 450;          // last window closes this long before endAt
const FP = [1500, 4000];   // foreperiod: signal comes 1.5–4 s after "기다리세요"
const FP_MEAN = (FP[0] + FP[1]) / 2;
const MIN_RT = 80;         // faster than this is a guess, counted as a false start
const CLOSE_GRACE = 400;   // wait this long after closeAt for messages in flight

const durFor = (n) => LEAD + n * (WIN + FP_MEAN) + TAIL;

// Played: one round, '빠르게'. The other rounds still work; put a key back in PLAY to use it.
const PLAY = ['r1'];
const ALL_ROUNDS = [
  { key: 'p', title: '연습', practice: true, trials: 3, score: 'lat', pen: 100,
    rules: ['폰이 초록으로 바뀌면 바로 누르기', '초록 전에 누르면 부정 출발', '시도 3번, 점수 없음'] },
  { key: 'r1', title: '빠르게', trials: 6, score: 'lat', pen: 100,
    rules: ['폰이 초록으로 바뀌면 최대한 빨리 누르기', '초록 전에 누르면 부정 출발', '평균 반응 시간이 짧은 팀 승리', '부정 출발·놓침은 벌점 100ms'] },
  { key: 'r2', title: '일정하게', trials: 6, score: 'jit', pen: 50,
    rules: ['매번 같은 빠르기로 누르기', '반응 시간이 고른 팀 승리', '빨라도 들쭉날쭉하면 집니다'] },
  { key: 'r3', title: '판단 추가', trials: 8, score: 'lat', pen: 100, red: true,
    rules: ['초록이면 누르고 빨강이면 참기', '빨강에 누르면 벌점 100ms', '평균 반응 시간이 짧은 팀 승리'] },
].map(r => ({ ...r, dur: Math.round(durFor(r.trials)), lowerWins: true, unit: 'ms' }));
const ROUNDS = PLAY.map(k => ALL_ROUNDS.find(r => r.key === k));

// record codes (also sent to phones)
const OK = 1, EARLY = 2, MISS = 3, WRONG = 4, HELD = 5;

const rnd = (a, b) => a + Math.random() * (b - a);
const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
function sd(a) {
  if (a.length < 2) return null;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}

// foreperiods that fit exactly between startAt and endAt
function makeSched(round, startAt, endAt) {
  const n = round.trials;
  const t0 = startAt + LEAD;
  const budget = (endAt - TAIL) - t0 - n * WIN;
  const fp = [];
  for (let i = 0; i < n; i++) fp.push(i === 0 ? rnd(2000, 3500) : rnd(FP[0], FP[1]));
  for (let pass = 0; pass < 8; pass++) {
    const rest = budget - fp.reduce((s, x) => s + x, 0);
    if (Math.abs(rest) < 1) break;
    const free = fp.map((x, i) => (rest > 0 ? x < FP[1] : x > (i === 0 ? 2000 : FP[0])));
    const k = free.filter(Boolean).length || 1;
    for (let i = 0; i < n; i++) if (free[i]) fp[i] = Math.max(i === 0 ? 2000 : FP[0], Math.min(FP[1], fp[i] + rest / k));
  }
  const red = new Array(n).fill(false);
  if (round.red) {
    const k = Math.random() < 0.5 ? 2 : 3;
    const pool = [];
    for (let i = 1; i < n; i++) pool.push(i);
    while (red.filter(Boolean).length < k && pool.length) {
      const i = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
      if (red[i - 1] || red[i + 1]) continue;   // no two reds in a row
      red[i] = true;
    }
  }
  const out = [];
  let t = t0;
  for (let i = 0; i < n; i++) {
    const readyAt = Math.round(t), goAt = Math.round(t + fp[i]), closeAt = goAt + WIN;
    out.push({ readyAt, goAt, closeAt, red: red[i], on: null, done: false, best: null });
    t = closeAt;
  }
  return out;
}

function cur(room) {
  const R = room.g.R, f = room.flow;
  if (!R || R.startAt !== f.startAt) return null;
  if (f.phase !== 'play' && f.phase !== 'result') return null;
  return R;
}

function recsOf(R, pid) {
  if (!R.rec[pid]) R.rec[pid] = new Array(R.sched.length).fill(null);
  return R.rec[pid];
}

function pidIx(R, pid) {
  if (!(pid in R.pix)) R.pix[pid] = Object.keys(R.pix).length + 1;
  return R.pix[pid];
}

function closeTrial(room, R, j, force) {
  const s = R.sched[j];
  if (s.done) return;
  const now = Date.now();
  if (now < s.goAt) return;                       // never started (round stopped early)
  const full = now >= s.closeAt + CLOSE_GRACE;    // the window really ran out
  if (!full && !force) return;
  if (full && s.on) {
    for (const [pid, team] of s.on) {
      const p = room.players.get(pid);
      if (!p || !p.on || p.team !== team) continue;   // disconnected people are left out
      const recs = recsOf(R, pid);
      if (recs[j]) continue;
      recs[j] = { k: s.red ? HELD : MISS, t: team, at: now };
    }
  }
  s.done = true;
}

// per-team numbers for one round (live or final)
function teamStats(room, R, round) {
  const out = {};
  for (const t of room.teamIds()) out[t] = { rts: [], early: 0, miss: 0, wrong: 0, held: 0, red: 0, present: 0 };
  for (const [pid, team] of R.present) if (out[team]) out[team].present++;
  for (const pid in R.rec) {
    for (const e of R.rec[pid]) {
      if (!e || !out[e.t]) continue;
      const o = out[e.t];
      if (e.k === OK) o.rts.push(e.rt);
      else if (e.k === EARLY) o.early++;
      else if (e.k === MISS) o.miss++;
      else if (e.k === WRONG) o.wrong++;
      else if (e.k === HELD) o.held++;
    }
  }
  for (const t in out) {
    const o = out[t];
    o.n = o.rts.length;
    o.mean = mean(o.rts);
    o.sd = sd(o.rts);
    o.fouls = o.early + o.miss + o.wrong;
    o.pen = o.present ? round.pen * o.fouls / o.present : 0;
  }
  return out;
}

function scoreOf(round, o) {
  if (round.score === 'jit') {
    if (o.n < 3) return { value: 9999, label: o.n ? '기록 부족' : '기록 없음' };
    const v = Math.round(o.sd + o.pen);   // whole ms, so equal labels share a rank
    return { value: v, label: `±${v}ms` };
  }
  if (!o.n) return { value: 9999, label: '기록 없음' };
  const v = Math.round(o.mean + o.pen);
  return { value: v, label: `${v}ms` };
}

const r1 = (x) => (x == null ? null : Math.round(x));

export default {
  id: 'react',
  title: '반응속도로 지연·지터 재기',
  sub: '폰이 초록으로 바뀌면 바로 누르세요',
  rounds: ROUNDS,
  allRounds: ALL_ROUNDS,

  create() { return { R: null, hist: {} }; },

  roundStart(room, round) {
    const f = room.flow;
    room.g.R = { key: round.key, startAt: f.startAt, sched: makeSched(round, f.startAt, f.endAt), rec: {}, pix: {}, present: new Map(), dots: [], fouls: [] };
  },

  tick(room, now) {
    const R = cur(room); if (!R) return;
    const teams = room.teamIds();
    R.sched.forEach((s, j) => {
      if (!s.on && now >= s.goAt) {
        s.on = new Map();
        for (const p of room.players.values()) if (p.on && teams.includes(p.team)) { s.on.set(p.pid, p.team); R.present.set(p.pid, p.team); }
      }
      if (!s.done && now >= s.closeAt + CLOSE_GRACE) closeTrial(room, R, j, false);
    });
  },

  action(room, p, m) {
    if (room.flow.phase !== 'play') return;
    const R = cur(room); if (!R) return;
    if (!room.teamIds().includes(p.team)) return;
    const j = Number(m.j);
    if (!Number.isInteger(j)) return;
    const s = R.sched[j]; if (!s) return;
    const now = Date.now();
    if (now < s.readyAt - 1000 || now > s.closeAt + 4000) return;   // not this trial's time
    const recs = recsOf(R, p.pid);
    if (recs[j]) return;                                            // one press per trial
    let e;
    if (m.early) e = { k: EARLY };
    else {
      const rt = Number(m.rt);
      if (!Number.isFinite(rt)) return;
      if (now < s.goAt - 400) return;                              // could not have seen the signal yet
      if (rt < MIN_RT) e = { k: EARLY };
      else if (rt > WIN) e = { k: s.red ? HELD : MISS };
      else e = { k: s.red ? WRONG : OK, rt: Math.round(rt) };
    }
    e.t = p.team; e.at = now;
    recs[j] = e;
    R.present.set(p.pid, p.team);
    const ix = pidIx(R, p.pid) * 16 + j;
    if (e.k === OK) {
      R.dots.push([ix, p.team, e.rt, j]);
      if (!s.best || e.rt < s.best.rt) s.best = { nm: p.name, t: p.team, rt: e.rt, k: ix };
    } else if (e.k === EARLY || e.k === WRONG) {
      R.fouls.push([ix, p.team, j, e.k, e.rt || 0, p.name]);
    }
  },

  roundEnd(room, round) {
    const R = cur(room);
    if (!R) return room.teamIds().map(t => ({ team: t, value: 9999, label: '기록 없음' }));
    R.sched.forEach((s, j) => closeTrial(room, R, j, true));
    const st = teamStats(room, R, round);
    const prev = room.g.hist.r1;
    const all = [];
    const rows = room.teamIds().map(t => {
      const o = st[t];
      all.push(...o.rts);
      const sc = scoreOf(round, o);
      return {
        team: t, ...sc,
        mean: r1(o.mean), sd: r1(o.sd), n: o.n, pen: r1(o.pen), present: o.present,
        early: o.early, miss: o.miss, wrong: o.wrong, held: o.held,
        r1: round.key === 'r3' && prev ? prev.team[t] : null,
      };
    });
    room.g.hist[round.key] = { team: Object.fromEntries(rows.map(r => [r.team, r.mean])), all, mean: r1(mean(all)), sd: r1(sd(all)), dots: R.dots.slice() };
    return rows;
  },

  viewScreen(room) {
    const f = room.flow, H = room.g.hist;
    if (f.phase === 'final') {
      const simple = [...(H.r1 ? H.r1.all : []), ...(H.r2 ? H.r2.all : [])];
      const base = simple.length ? simple : (H.p ? H.p.all : []);
      return { final: { lat: r1(mean(base)), latN: base.length, judge: H.r3 ? H.r3.mean : null, latNote: H.r1 && H.r2 ? '1·2라운드' : '' } };
    }
    const R = cur(room);
    if (!R) {
      // result shown again after "이전" (←): the round's data comes from history
      const rk = f.phase === 'result' && room.game.rounds[f.ri] ? room.game.rounds[f.ri].key : null;
      const h = rk && H[rk];
      if (!h) return { sched: null };
      return { key: rk, sched: null, dots: h.dots, cls: h.mean, r1: rk === 'r3' && H.r1 ? { team: H.r1.team, mean: H.r1.mean } : null };
    }
    const round = room.game.rounds[f.ri];
    const st = teamStats(room, R, round);
    const teams = {};
    for (const t in st) {
      const o = st[t], sc = scoreOf(round, o);
      teams[t] = { n: o.n, mean: r1(o.mean), sd: r1(o.sd), early: o.early, miss: o.miss, wrong: o.wrong, held: o.held, present: o.present, pen: r1(o.pen), score: sc.value < 9999 ? sc.value : null };
    }
    const names = {};   // dot/foul key = person index * 16 + trial
    for (const pid in R.pix) { const p = room.players.get(pid); names[R.pix[pid]] = p ? p.name : ''; }
    const allRts = Object.values(st).flatMap(o => o.rts);
    const cnt = R.sched.map(() => [0, 0, 0, 0, 0, 0]);   // by record code
    for (const pid in R.rec) R.rec[pid].forEach((e, j) => { if (e) cnt[j][e.k]++; });
    return {
      key: R.key, at: R.startAt,
      sched: R.sched.map((s, j) => ({ r: s.readyAt, g: s.goAt, c: s.closeAt, red: s.red ? 1 : 0, done: s.done ? 1 : 0, best: s.best, cnt: cnt[j] })),
      teams, names, dots: R.dots, fouls: R.fouls,
      cls: r1(mean(allRts)),
      r1: R.key === 'r3' && H.r1 ? { team: H.r1.team, mean: H.r1.mean } : null,
    };
  },

  viewPlayer(room, p) {
    const R = cur(room);
    if (!R) return {};
    const recs = R.rec[p.pid] || [];
    const rts = recs.filter(e => e && e.k === OK).map(e => e.rt);
    const count = (k) => recs.filter(e => e && e.k === k).length;
    return {
      key: R.key, at: R.startAt,
      sched: R.sched.map(s => ({ r: s.readyAt, g: s.goAt, c: s.closeAt, red: s.red ? 1 : 0 })),
      mine: R.sched.map((s, j) => (recs[j] ? [recs[j].k, recs[j].rt || 0] : 0)),
      me: { n: rts.length, mean: r1(mean(rts)), sd: r1(sd(rts)), early: count(EARLY), miss: count(MISS), wrong: count(WRONG), held: count(HELD), red: R.sched.filter(s => s.red).length },
    };
  },
};
