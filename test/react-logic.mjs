// Logic test for games/react.mjs with a fake room and a fake clock.  node test/react-logic.mjs
// Checks: one record per trial, false starts (early flag and rt < 80ms), misses (rt > 1500ms or no press, only for
// people connected at the signal and at the close), presses on red, out-of-window messages, mean/SD, penalties
// divided by the number of people present, rounding, viewPlayer/viewScreen shapes, history for round 3.
import assert from 'node:assert/strict';
import gameMod from '../games/react.mjs';
const game = { ...gameMod, rounds: gameMod.allRounds };   // test every round, also the ones not played now

let NOW = 1_000_000;
Date.now = () => NOW;

function makeRoom(roundKey) {
  const players = new Map();
  const room = {
    game, players, nTeams: 2,
    flow: { phase: 'count', ri: game.rounds.findIndex(r => r.key === roundKey), startAt: 0, endAt: 0 },
    teamIds: () => [1, 2],
    members: (t) => [...players.values()].filter(p => p.team === t),
  };
  room.g = game.create(room);
  return room;
}
function add(room, pid, team, on = true) { room.players.set(pid, { pid, name: pid, team, on, ws: on ? {} : null }); }
function start(room) {
  const r = game.rounds[room.flow.ri];
  room.flow.startAt = NOW; room.flow.endAt = NOW + r.dur; room.flow.phase = 'play';
  game.roundStart(room, r);
  return room.g.R.sched;
}
const at = (room, t) => { NOW = t; game.tick(room, NOW); };
const act = (room, pid, m) => game.action(room, room.players.get(pid), m);
const end = (room) => { room.flow.endAt = NOW; return game.roundEnd(room, game.rounds[room.flow.ri]); };
const sd = (a) => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };

// ---------- schedule ----------
{
  for (const r of game.rounds) {
    for (let k = 0; k < 50; k++) {
      const room = makeRoom(r.key);
      const S = start(room);
      assert.equal(S.length, r.trials);
      assert.ok(S[0].readyAt >= room.flow.startAt + 700, 'first wait starts after the GO overlay');
      S.forEach((s, j) => {
        const fp = s.goAt - s.readyAt;
        assert.ok(fp >= (j === 0 ? 2000 : 1500) - 1 && fp <= 4001, `foreperiod ${fp}`);
        assert.equal(s.closeAt - s.goAt, 1500);
        if (j) assert.equal(s.readyAt, S[j - 1].closeAt);
      });
      assert.ok(S.at(-1).closeAt <= room.flow.endAt - 400, 'last window closes before the round ends');
      const reds = S.map(s => s.red);
      if (r.red) {
        const n = reds.filter(Boolean).length;
        assert.ok(n >= 1 && n <= 3, `reds ${n}`);
        assert.equal(reds[0], false, 'first trial is never red');
        reds.forEach((x, j) => { if (x && j) assert.ok(!reds[j - 1], 'no two reds in a row'); });
      } else assert.ok(reds.every(x => !x));
    }
  }
  console.log('ok  schedule: lengths, foreperiods 1.5–4s, windows 1.5s, fits the round, red rules');
}

// ---------- round 1: latency, penalties, misses ----------
{
  const room = makeRoom('r1');
  add(room, 'A1', 1); add(room, 'A2', 1);
  add(room, 'B1', 2); add(room, 'B2', 2); add(room, 'B3', 2);
  add(room, 'C', 2, false);                       // disconnected the whole round
  const S = start(room);
  // trial 0
  at(room, S[0].readyAt + 300);
  act(room, 'B1', { j: 0, early: true });          // false start
  at(room, S[0].goAt + 1);
  act(room, 'A1', { j: 0, rt: 200 });              // too early to have arrived? goAt+1 is after goAt-400: accepted
  at(room, S[0].goAt + 320);
  act(room, 'A2', { j: 0, rt: 300.4 });
  act(room, 'B2', { j: 0, rt: 50 });               // under 80ms → false start
  act(room, 'B3', { j: 0, rt: 1600 });             // over 1500ms → miss
  act(room, 'A1', { j: 0, rt: 150 });              // second press: ignored
  act(room, 'A1', { j: 'x', rt: 150 });            // bad trial index: ignored
  act(room, 'A1', { j: 9, rt: 150 });              // no such trial: ignored
  at(room, S[0].closeAt + 401);                    // trial 0 closes
  // trial 1
  at(room, S[1].goAt - 900);
  act(room, 'B1', { j: 1, rt: 250 });              // claims a reaction before the signal could be seen: rejected
  at(room, S[1].goAt + 400);
  act(room, 'A1', { j: 1, rt: 220 });
  act(room, 'B1', { j: 1, rt: 250 });              // accepted now (the rejected one left no record)
  act(room, 'B2', { j: 1, rt: 260 });
  act(room, 'B3', { j: 1, rt: 270 });
  room.players.get('B3').on = false;               // B3 drops before trial 2
  at(room, S[1].closeAt + 401);                    // A2 never pressed → miss
  at(room, S[2].goAt + 10);                        // trial 2 starts; round stopped early right after
  const vp = game.viewPlayer(room, room.players.get('A2'));
  assert.deepEqual(vp.mine.slice(0, 2), [[1, 300], [3, 0]]);
  assert.equal(vp.me.miss, 1);
  const vs = game.viewScreen(room);
  assert.equal(vs.dots.length, 6);
  assert.equal(vs.fouls.length, 2);
  assert.equal(vs.sched[0].best.nm, 'A1');
  assert.equal(vs.names[vs.sched[0].best.k >> 4], 'A1');
  const rows = end(room);
  const t1 = rows.find(r => r.team === 1), t2 = rows.find(r => r.team === 2);
  // team 1: rts 200, 300, 220; 1 miss (A2, trial 1); 2 present → penalty 100*1/2 = 50
  assert.equal(t1.mean, 240); assert.equal(t1.miss, 1); assert.equal(t1.present, 2); assert.equal(t1.pen, 50);
  assert.equal(t1.value, 290); assert.equal(t1.label, '290ms');
  // team 2: rts 250, 260, 270; early 2 (B1, B2), miss 1 (B3 rt 1600); C never present; B3 dropped before trial 2 → no miss there
  assert.equal(t2.mean, 260); assert.equal(t2.early, 2); assert.equal(t2.miss, 1); assert.equal(t2.present, 3);
  assert.equal(t2.pen, 100); assert.equal(t2.value, 360);
  assert.equal(room.g.hist.r1.team[1], 240);
  console.log('ok  round 1: false starts, rt<80, rt>1500, duplicate/invalid/too-early messages, misses, penalty per person');
}

// ---------- round 2: jitter ----------
{
  const room = makeRoom('r2');
  add(room, 'A1', 1); add(room, 'A2', 1); add(room, 'B1', 2);
  const S = start(room);
  const rtsA = [[200, 240], [260, 300], [220, 280]], rtsB = [250, 250, 251];
  for (let j = 0; j < 3; j++) {
    at(room, S[j].goAt + 500);
    act(room, 'A1', { j, rt: rtsA[j][0] }); act(room, 'A2', { j, rt: rtsA[j][1] }); act(room, 'B1', { j, rt: rtsB[j] });
    at(room, S[j].closeAt + 401);
  }
  at(room, S[3].readyAt + 10);
  const rows = end(room);
  const t1 = rows.find(r => r.team === 1), t2 = rows.find(r => r.team === 2);
  assert.equal(t1.value, Math.round(sd(rtsA.flat()))); assert.equal(t1.label, `±${t1.value}ms`);
  assert.equal(t2.value, Math.round(sd(rtsB)));
  assert.ok(t2.value < t1.value, 'steady team wins round 2');
  const room2 = makeRoom('r2'); add(room2, 'A1', 1);
  const S2 = start(room2); at(room2, S2[0].goAt + 300); act(room2, 'A1', { j: 0, rt: 300 }); at(room2, S2[0].closeAt + 401);
  assert.equal(end(room2).find(r => r.team === 1).label, '기록 부족', 'needs 3 reactions for a jitter');
  console.log('ok  round 2: team jitter = sample SD of the team list, minimum 3 reactions');
}

// ---------- round 3: red trials ----------
{
  const room = makeRoom('r3');
  room.g.hist.r1 = { team: { 1: 240, 2: 260 }, all: [240, 260], mean: 250, sd: 14, dots: [] };
  add(room, 'A1', 1); add(room, 'B1', 2);
  const S = start(room);
  const red = S.findIndex(s => s.red);
  assert.ok(red > 0);
  for (let j = 0; j <= red; j++) {
    at(room, S[j].goAt + 330);
    if (j === red) act(room, 'A1', { j, rt: 330 });   // A1 presses on red; B1 holds
    else { act(room, 'A1', { j, rt: 330 }); act(room, 'B1', { j, rt: 300 }); }
    at(room, S[j].closeAt + 401);
  }
  const vs = game.viewScreen(room);
  assert.equal(vs.sched[red].cnt[4], 1, 'one wrong press'); assert.equal(vs.sched[red].cnt[5], 1, 'one hold');
  assert.equal(vs.fouls.filter(f => f[3] === 4).length, 1);
  assert.equal(vs.r1.mean, 250);
  const rows = end(room);
  const a = rows.find(r => r.team === 1), b = rows.find(r => r.team === 2);
  assert.equal(a.wrong, 1); assert.equal(a.mean, 330); assert.equal(a.value, 430); assert.equal(a.r1, 240);
  assert.equal(b.held, 1); assert.equal(b.mean, 300); assert.equal(b.value, 300);
  console.log('ok  round 3: press on red = wrong (+penalty, not in mean), no press on red = hold, round-1 means kept');
}

// ---------- result shown again after "이전" ----------
{
  const room = makeRoom('r1'); add(room, 'A1', 1);
  const S = start(room); at(room, S[0].goAt + 250); act(room, 'A1', { j: 0, rt: 250 }); at(room, S[0].closeAt + 401);
  end(room);
  room.flow.phase = 'result'; room.flow.startAt = 0;   // as after back()
  const vs = game.viewScreen(room);
  assert.equal(vs.dots.length, 1); assert.equal(vs.cls, 250);
  console.log('ok  history: a result shown again still has its dots');
}
console.log('all react logic tests passed');
