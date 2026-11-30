// Rule and timing checks for games/tap.mjs with a fake clock (no server, no browser).
//   node test/tap-check.mjs
import game from '../games/tap.mjs';

let NOW = 1_000_000;
Date.now = () => NOW;
let fails = 0;
function ok(cond, msg) { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; }
const near = (a, b, e = 0.051) => Math.abs(a - b) <= e;

// minimal room with the parts the game module uses
function makeRoom(teamSizes, offline = {}) {
  const players = new Map();
  teamSizes.forEach((n, ti) => {
    for (let i = 0; i < n; i++) {
      const pid = `t${ti + 1}p${i}`;
      players.set(pid, { pid, name: pid, team: ti + 1, on: !(offline[ti + 1] > i) });
    }
  });
  const room = {
    players, nTeams: teamSizes.length,
    flow: { phase: 'play', startAt: 0, endAt: 0 },
    teamIds() { return teamSizes.map((_, i) => i + 1); },
    members(t) { return [...players.values()].filter(p => p.team === t); },
  };
  room.g = game.create(room);
  return room;
}
function start(room, key) {
  const r = game.allRounds.find(x => x.key === key);
  room.flow.startAt = NOW; room.flow.endAt = NOW + r.dur; room.flow.phase = 'play';
  game.roundStart(room, r);
  return r;
}
const P = (room, pid) => room.players.get(pid);
const st = (room, pid) => room.g.P[pid];

// ---------- 1. per-person cap: at most 16 taps in any 1 s ----------
{
  const room = makeRoom([1]); start(room, 'charge');
  NOW += 1000;
  game.action(room, P(room, 't1p0'), { ts: Array.from({ length: 30 }, (_, i) => NOW - 900 + i * 30) });
  ok(st(room, 't1p0').n === 16, `30 taps in 0.9 s → 16 counted (got ${st(room, 't1p0').n})`);
}

// ---------- 2. clamping: future → now, too old → now-1.5 s, before start / after end → dropped ----------
{
  const room = makeRoom([1]); start(room, 'charge');
  const S = room.flow.startAt;
  NOW = S + 3000;
  game.action(room, P(room, 't1p0'), { ts: [NOW + 5000] });
  ok(st(room, 't1p0').ts.at(-1) === NOW, 'a tap stamped 5 s in the future is moved to now');
  NOW = S + 5000;
  game.action(room, P(room, 't1p0'), { ts: [S + 100] });
  ok(st(room, 't1p0').ts.at(-1) === NOW - 1500, 'a tap stamped 4.9 s ago is moved to now − 1.5 s');
  const room2 = makeRoom([1]); start(room2, 'charge');
  NOW = room2.flow.startAt + 100;
  game.action(room2, P(room2, 't1p0'), { ts: [room2.flow.startAt - 50] });
  ok(st(room2, 't1p0').n === 0, 'a tap before the start signal is not counted');
  NOW = room2.flow.endAt + 300;
  game.action(room2, P(room2, 't1p0'), { ts: [room2.flow.endAt + 100] });
  ok(st(room2, 't1p0').n === 0, 'a tap after the end is not counted');
  game.action(room2, P(room2, 't1p0'), { ts: [room2.flow.endAt - 100] });
  ok(st(room2, 't1p0').n === 1, 'a tap just before the end that arrives 300 ms late is counted');
  room2.flow.phase = 'result';
  game.action(room2, P(room2, 't1p0'), { ts: [NOW] });
  ok(st(room2, 't1p0').n === 1, 'taps are ignored outside the play phase');
}

// ---------- 3. Hz window: taps in (now − 1.2 s, now − 0.2 s] ----------
{
  const room = makeRoom([1]); start(room, 'practice');
  NOW += 3000;
  const ts = [NOW - 1250, ...Array.from({ length: 7 }, (_, i) => NOW - 1150 + i * 130), NOW - 100];
  game.action(room, P(room, 't1p0'), { ts });
  game.tick(room, NOW);
  ok(st(room, 't1p0').hz === 7, `7 taps inside the 1 s window, 1 before and 1 after it → 7Hz (got ${st(room, 't1p0').hz})`);
}

// ---------- 4. per-person charge: disconnected members are left out ----------
{
  const room = makeRoom([4, 4], { 2: 1 });   // team 2 has 1 member offline
  start(room, 'charge');
  NOW += 2000;
  for (const t of [1, 2]) game.action(room, P(room, `t${t}p3`), { ts: Array.from({ length: 12 }, (_, i) => NOW - 1400 + i * 100) });
  ok(near(room.g.T[1].charge, 12 / 4), `team 1 (4 online): 12 taps → 3.0 taps per person (got ${room.g.T[1].charge.toFixed(2)})`);
  ok(near(room.g.T[2].charge, 12 / 3), `team 2 (3 online, 1 offline): 12 taps → 4.0 taps per person (got ${room.g.T[2].charge.toFixed(2)})`);
}

// ---------- 5. round 1 score: average Hz per person over 20 s, fair across team sizes ----------
{
  const room = makeRoom([5, 3]);
  const r = start(room, 'charge');
  const S = room.flow.startAt;
  // everyone taps 6 times a second for the whole round, sent in 100 ms batches
  for (let t = S + 100; t <= room.flow.endAt; t += 100) {
    NOW = t;
    for (const p of room.players.values()) {
      const k = Math.floor((t - S) * 6 / 1000) - Math.floor((t - 100 - S) * 6 / 1000);
      if (k > 0) game.action(room, p, { ts: Array.from({ length: k }, () => t - 50) });
    }
    if (t % 50 === 0) game.tick(room, t);
  }
  const rows = game.roundEnd(room, r);
  ok(rows[0].value === 6 && rows[1].value === 6, `5-person and 3-person teams both tapping 6Hz score 6.0Hz (got ${rows[0].label}, ${rows[1].label})`);
  ok(rows[0].peak === 30 && rows[1].peak === 18, `team sums: 30Hz and 18Hz (got ${rows[0].peak}, ${rows[1].peak})`);
}

// ---------- 6. signal: green +1, first 200 ms of red neither, later red −1 ----------
{
  const room = makeRoom([1]);
  start(room, 'signal');
  const S = room.flow.startAt;
  room.g.sched = [{ at: S, c: 'g' }, { at: S + 2500, c: 'r' }, { at: S + 5000, c: 'g' }];
  NOW = S + 2900;
  game.action(room, P(room, 't1p0'), { ts: [S + 2400, S + 2550, S + 2800] });
  const T = room.g.T[1];
  ok(T.green === 1 && T.red === 1 && near(T.charge, 0), `taps at +2.40 s (green), +2.55 s (grace), +2.80 s (red) → +1, 0, −1 (green ${T.green}, red ${T.red}, charge ${T.charge})`);
  NOW = S + 5100;
  game.action(room, P(room, 't1p0'), { ts: [S + 5000, S + 4990] });
  ok(T.green === 2 && T.red === 2, `a tap exactly at the green switch counts as green, 10 ms before it as red (green ${T.green}, red ${T.red})`);
  const sched = (() => { const r2 = makeRoom([1]); start(r2, 'signal'); return r2.g.sched.map(x => ({ ...x, at: x.at - r2.flow.startAt })); })();
  const gaps = sched.slice(1).map((x, i) => x.at - sched[i].at);
  ok(sched[0].c === 'g' && sched[1].at === 2500 && gaps.every(g => g >= 1500 && g <= 4000) && sched.every((x, i) => i === 0 || x.c !== sched[i - 1].c),
    `schedule starts green, first red at 2.5 s, then alternates every 1.5~4 s (${sched.map(x => x.c + (x.at / 1000).toFixed(1)).join(' ')})`);
}

// ---------- 7. round 3: 5-person basis, deviation from 30Hz ----------
{
  const room = makeRoom([5, 4, 4]);
  const r = start(room, 'cam30');
  const S = room.flow.startAt;
  const rate = { 1: 6, 2: 6, 3: 7.5 };   // taps per second per person
  for (let t = S + 50; t <= room.flow.endAt; t += 50) {
    NOW = t;
    for (const p of room.players.values()) {
      const k = Math.floor((t - S) * rate[p.team] / 1000) - Math.floor((t - 50 - S) * rate[p.team] / 1000);
      if (k > 0) game.action(room, p, { ts: Array.from({ length: k }, () => t - 10) });
    }
    game.tick(room, t);
  }
  const rows = game.roundEnd(room, r);
  ok(rows[0].value <= 1.0, `5 people × 6Hz = 30Hz → average distance ≤ 1Hz (got ${rows[0].label})`);
  ok(rows[1].value <= 1.0, `4 people × 6Hz → 30Hz on the 5-person basis → ≤ 1Hz (got ${rows[1].label})`);
  ok(near(rows[2].value, 7.5, 1.0), `4 people × 7.5Hz → 37.5Hz on the 5-person basis → about 7.5Hz (got ${rows[2].label})`);
  ok(rows[0].inMs > 10000, `30Hz team spends most of the round inside 30±2Hz (${rows[0].inMs} ms)`);
}

// ---------- 8. teams with nobody, and the whole-class records ----------
{
  const room = makeRoom([2, 0]);
  const r = start(room, 'cam30');
  NOW += 15000; game.tick(room, NOW);
  const rows = game.roundEnd(room, r);
  ok(rows[1].value === 30, `empty team in round 3 gets the worst value 30 (got ${rows[1].value})`);
  const room2 = makeRoom([2, 2]); start(room2, 'charge');
  NOW += 2000;
  for (const p of room2.players.values()) game.action(room2, p, { ts: Array.from({ length: 9 }, (_, i) => NOW - 1150 + i * 100) });
  game.tick(room2, NOW);
  ok(room2.g.classBest === 36 && room2.g.best.hz === 9, `class best = sum of everyone (36Hz), personal best 9Hz (got ${room2.g.classBest}, ${room2.g.best.hz})`);
}

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
process.exit(fails ? 1 : 0);
