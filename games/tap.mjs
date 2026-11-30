// 연타 Hz 대결 (12/2 수요일). Phones tap a big button; the server turns taps into Hz per person and per team.
//
// Phone → server: { ts: [serverMs, ...] }   tap times stamped on the phone (ctx.serverNow at event.timeStamp),
//                                            sent in 100 ms batches. The server clamps them and drops the
//                                            share above CAP taps per person per second.
// Hz of a person = accepted taps in the 1 s window that ends LAG ms ago (LAG covers batching + network).
// Team numbers:  hz = sum of member Hz (shown big), per = hz / connected members, hz5 = per × 5 (5-person basis).
// Battery (charge, signal): every accepted tap adds ±1/n (n = connected members of the team at that moment),
//   so the battery is "taps per person"; BAT taps per person = 100%.

const CAP = 16;          // taps per person per second that count
const LAG = 200;         // ms; the Hz window ends this long ago
const WIN = 1000;        // ms; Hz window length
const BAT = 40;          // taps per person for 100%
const RED_GRACE = 200;   // ms after green→red when taps count neither way (reaction time)
const TARGET = 30;       // round 3 target on the 5-person basis
const BAND = 2;          // round 3: within ±2Hz counts as "on target"
const WARMUP = 1500;     // ms; round 3 deviation is measured after the window has filled

// Played: one round, '전력 충전'. The other rounds still work (screen, phone, bots, tests); put a key back in PLAY to use it.
const PLAY = ['charge'];
const allRounds = [
  { key: 'practice', title: '연습', dur: 8000, practice: true, unit: 'Hz',
    rules: ['버튼을 마음껏 눌러 보세요', '1초에 누른 횟수가 내 Hz입니다', '손가락은 2개까지 셉니다'] },
  { key: 'charge', title: '전력 충전', dur: 20000, unit: 'Hz',
    rules: ['많이 누를수록 배터리가 찹니다', '100%가 되면 로봇이 깨어납니다', '점수는 1인 평균 Hz(1초에 누른 횟수)', '손가락은 2개까지 셉니다'] },
  { key: 'signal', title: '신호등 충전', dur: 20000, unit: '%',
    rules: ['초록 불에 누르면 충전됩니다', '빨간 불에 누르면 방전됩니다', '점수는 1인 기준 충전량입니다'] },
  { key: 'cam30', title: '30Hz 맞추기', dur: 15000, unit: 'Hz', lowerWins: true,
    rules: ['팀 합계를 30Hz로 유지하세요', '1인 6Hz씩이면 5명이 30Hz', '30Hz와 차이가 작은 팀이 1등'] },
];
const rounds = PLAY.map(k => allRounds.find(r => r.key === k));

const r1 = (x) => Math.round(x * 10) / 10;

function onCount(room, team) { return room.members(team).filter(p => p.on).length; }

// signal schedule: [{ at, c: 'g' | 'r' }] in server ms, starts green
function makeSchedule(startAt, endAt) {
  const s = [{ at: startAt, c: 'g' }];
  let t = startAt + 2500, c = 'r';
  while (t < endAt - 600) {
    s.push({ at: t, c });
    const d = c === 'r' ? 1500 + Math.random() * 1700 : 1800 + Math.random() * 2200;
    t += Math.round(d);
    c = c === 'r' ? 'g' : 'r';
  }
  return s;
}

// 'g' charge, 'r' discharge, '' neither (first RED_GRACE ms of red)
function judge(sched, t) {
  let cur = null;
  for (const x of sched) { if (x.at <= t) cur = x; else break; }
  if (!cur) return '';
  if (cur.c === 'g') return 'g';
  return t - cur.at < RED_GRACE ? '' : 'r';
}

function freshTeam() {
  return { charge: 0, peak: 0, hz: 0, per: 0, hz5: 0, devSum: 0, devN: 0, inMs: 0, red: 0, green: 0, maxBat: 0 };
}

export default {
  id: 'tap',
  title: '연타 Hz 대결',
  sub: '1초에 몇 번 누를 수 있을까요? 손가락으로 Hz를 만들어 로봇을 깨웁니다',
  rounds,
  allRounds,

  create(room) {
    return {
      key: null, P: {}, T: {}, sched: [],
      best: { hz: 0, name: '', team: 0 },     // best single person 1-s Hz over the whole game
      classBest: 0,                            // best sum of everyone's Hz at one moment
      classNow: 0, lastTick: 0,
    };
  },

  playerJoined(room, p) { this._p(room, p); },

  _p(room, p) {
    const g = room.g;
    if (!g.P[p.pid]) g.P[p.pid] = { ts: [], n: 0, g: 0, r: 0, hz: 0, rbest: 0, best: 0 };
    return g.P[p.pid];
  },

  roundStart(room, round) {
    const g = room.g, f = room.flow;
    g.key = round.key;
    g.T = {};
    for (const t of room.teamIds()) g.T[t] = freshTeam();
    for (const p of room.players.values()) {
      const P = this._p(room, p);
      P.ts = []; P.n = 0; P.g = 0; P.r = 0; P.hz = 0; P.rbest = 0;
    }
    g.sched = round.key === 'signal' ? makeSchedule(f.startAt, f.endAt) : [];
    g.lastTick = Date.now();
  },

  action(room, p, m) {
    const f = room.flow, g = room.g;
    if (f.phase !== 'play' || !Array.isArray(m.ts)) return;
    const P = this._p(room, p);
    const T = g.T[p.team] || (g.T[p.team] = freshTeam());
    const now = Date.now();
    const n = Math.max(1, onCount(room, p.team));
    let last = P.ts.length ? P.ts[P.ts.length - 1] : -Infinity;
    const list = m.ts.slice(0, 40).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
    for (let t of list) {
      t = Math.round(Math.min(now, Math.max(now - 1500, t)));
      if (t < last) t = last;
      if (t < f.startAt || t > f.endAt) continue;
      // per-person cap: at most CAP taps inside any 1 s
      let k = 0;
      for (let i = P.ts.length - 1; i >= 0 && P.ts[i] > t - 1000; i--) k++;
      if (k >= CAP) continue;
      P.ts.push(t); last = t; P.n++;
      if (g.key === 'signal') {
        const j = judge(g.sched, t);
        if (j === 'g') { T.charge += 1 / n; T.green += 1 / n; P.g++; }
        else if (j === 'r') { T.charge -= 1 / n; T.red += 1 / n; P.r++; }
      } else if (g.key !== 'cam30') {
        T.charge += 1 / n;
      }
    }
    T.maxBat = Math.max(T.maxBat, T.charge / BAT);
  },

  tick(room, now) {
    const g = room.g, f = room.flow;
    const dt = Math.min(200, now - (g.lastTick || now));
    g.lastTick = now;
    const hi = now - LAG, lo = hi - WIN;
    let classNow = 0;
    for (const t of room.teamIds()) {
      const T = g.T[t] || (g.T[t] = freshTeam());
      let sum = 0;
      for (const p of room.members(t)) {
        const P = this._p(room, p);
        while (P.ts.length && P.ts[0] < now - 2500) P.ts.shift();
        let c = 0;
        for (const x of P.ts) if (x > lo && x <= hi) c++;
        P.hz = c;
        sum += c;
        if (c > P.rbest) P.rbest = c;
        if (c > P.best) P.best = c;
        if (c > g.best.hz) g.best = { hz: c, name: p.name, team: t };
      }
      const n = onCount(room, t);
      T.hz = sum;
      T.per = n ? sum / n : 0;
      T.hz5 = T.per * 5;
      if (sum > T.peak) T.peak = sum;
      classNow += sum;
      if (g.key === 'cam30' && now >= f.startAt + WARMUP && now <= f.endAt) {
        const dev = Math.abs(T.hz5 - TARGET);
        T.devSum += dev; T.devN += 1;
        if (dev <= BAND) T.inMs += dt;
      }
    }
    g.classNow = classNow;
    if (classNow > g.classBest) g.classBest = classNow;
  },

  roundEnd(room, round) {
    const g = room.g;
    const dur = (round.dur || 20000) / 1000;
    return room.teamIds().map(t => {
      const T = g.T[t] || freshTeam();
      const has = room.members(t).length > 0;
      let top = null;
      for (const p of room.members(t)) { const P = g.P[p.pid]; if (P && P.rbest > 0 && (!top || P.rbest > top.hz)) top = { name: p.name, hz: P.rbest }; }
      const extra = { peak: T.peak, inMs: Math.round(T.inMs), red: r1(T.red), n: room.members(t).length, top };
      if (round.key === 'cam30') {
        const v = has && T.devN ? r1(T.devSum / T.devN) : TARGET;
        return { team: t, value: v, label: `±${v.toFixed(1)}Hz`, ...extra };
      }
      if (round.key === 'signal') {
        const v = Math.round(T.charge / BAT * 100);
        return { team: t, value: v, label: `${v}%`, ...extra };
      }
      const v = r1(T.charge / dur);
      return { team: t, value: v, label: `${v.toFixed(1)}Hz`, ...extra };
    });
  },

  viewScreen(room) {
    const g = room.g;
    const teams = {};
    for (const t of room.teamIds()) {
      const T = g.T[t] || freshTeam();
      teams[t] = {
        hz: T.hz, per: r1(T.per), hz5: r1(T.hz5), bat: Math.round(T.charge / BAT * 1000) / 1000,
        dev: T.devN ? r1(T.devSum / T.devN) : null, inMs: Math.round(T.inMs), on: onCount(room, t),
        m: room.members(t).map(p => { const P = g.P[p.pid] || {}; return [p.pid, P.hz || 0, P.n || 0, P.r || 0]; }),
      };
    }
    return {
      key: g.key, teams, sched: g.sched, best: g.best, classBest: g.classBest, classNow: g.classNow,
      cfg: { BAT, TARGET, BAND, RED_GRACE },
    };
  },

  viewPlayer(room, p) {
    const g = room.g;
    const P = g.P[p.pid] || {};
    const T = g.T[p.team] || freshTeam();
    return {
      key: g.key,
      me: { n: P.n || 0, hz: P.hz || 0, best: P.best || 0, rbest: P.rbest || 0, r: P.r || 0 },
      team: { hz: T.hz, hz5: r1(T.hz5), bat: Math.round(T.charge / BAT * 1000) / 1000, on: onCount(room, p.team) },
      sched: g.key === 'signal' ? g.sched : undefined,
      cfg: { BAT, TARGET, BAND, RED_GRACE },
    };
  },
};
