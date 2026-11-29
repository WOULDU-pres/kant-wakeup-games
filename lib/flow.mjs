// Shared round flow for every game: lobby → intro → count → play → result → … → final.
//
// A game module (games/<id>.mjs) default-exports:
//   id, title                      game id (folder name under public/games) and Korean title
//   rounds: [{ key, title, rules: [..], dur (ms), practice?: bool, ...anything }]
//   create(room)                   → game-wide state object (room.g)
//   roundStart(room, round)        called when play begins (server time room.flow.startAt)
//   tick(room, now)                20 Hz while phase === 'play' (and 'count' if you need it)
//   action(room, player, msg)      a phone sent {t:'act', ...}; ignore unless phase === 'play' (or your own rule)
//   roundEnd(room, round)          → [{ team, value, label, ...extra }] one row per team, unsorted;
//                                     higher value wins unless round.lowerWins
//   viewScreen(room)               → extra state for the big screen (any JSON)
//   viewPlayer(room, player)       → extra state for one phone (any JSON)
//   playerJoined?(room, player)    optional
//   control?(room, cmd, arg)       optional extra screen commands
// Round points: in a scored round, rank 1 gets nTeams points, last gets 1 (ties share the higher).
// Practice rounds (practice: true) show a result but give no points.

export const COUNT_MS = 3600;   // 3, 2, 1, GO
export const GRACE_MS = 350;    // late messages after endAt still count

export function makeFlow() {
  return { phase: 'lobby', ri: -1, startAt: 0, endAt: 0, results: [], points: {}, last: null };
}

export function nextStep(room) {
  const f = room.flow, rounds = room.game.rounds;
  if (f.phase === 'lobby') return toIntro(room, 0);
  if (f.phase === 'intro') return toCount(room);
  if (f.phase === 'count' || f.phase === 'play') return endPlay(room);
  if (f.phase === 'result') {
    if (f.ri + 1 < rounds.length) return toIntro(room, f.ri + 1);
    f.phase = 'final';
    return;
  }
}

export function redo(room) {
  const f = room.flow;
  if (f.ri < 0) return;
  const r = room.game.rounds[f.ri];
  // drop this round's points if it was already scored
  const prev = f.results[f.ri];
  if (prev && !r.practice) for (const row of prev.rows) f.points[row.team] = (f.points[row.team] || 0) - row.pts;
  f.results[f.ri] = null;
  toIntro(room, f.ri);
}

export function back(room) {
  const f = room.flow;
  if (f.phase === 'final') { f.phase = 'result'; return; }
  if (f.phase === 'intro' && f.ri === 0) { f.phase = 'lobby'; f.ri = -1; return; }
  if (f.phase === 'intro') { f.ri -= 1; f.phase = 'result'; return; }
}

export function reset(room) {
  room.flow = makeFlow();
  room.g = room.game.create(room);
}

export function goRound(room, i) {
  if (i < 0 || i >= room.game.rounds.length) return;
  toIntro(room, i);
}

function toIntro(room, i) {
  const f = room.flow;
  f.ri = i; f.phase = 'intro'; f.startAt = 0; f.endAt = 0;
}

function toCount(room) {
  const f = room.flow, r = room.game.rounds[f.ri];
  const now = Date.now();
  f.phase = 'count';
  f.startAt = now + COUNT_MS;
  f.endAt = f.startAt + (r.dur || 20000);
}

function endPlay(room) {
  const f = room.flow;
  if (f.phase === 'count') { toIntro(room, f.ri); return; }
  // early stop: end now
  f.endAt = Math.min(f.endAt, Date.now());
}

export function flowTick(room, now) {
  const f = room.flow, game = room.game, r = game.rounds[f.ri];
  if (f.phase === 'count' && now >= f.startAt) {
    f.phase = 'play';
    game.roundStart(room, r);
  }
  if (f.phase === 'play') {
    game.tick(room, now);
    if (now >= f.endAt + GRACE_MS) finishRound(room);
  }
}

function finishRound(room) {
  const f = room.flow, game = room.game, r = game.rounds[f.ri];
  const raw = game.roundEnd(room, r) || [];
  const teams = room.teamIds();
  const rows = teams.map(t => raw.find(x => x.team === t) || { team: t, value: 0, label: '0' });
  const sorted = rows.slice().sort((a, b) => r.lowerWins ? a.value - b.value : b.value - a.value);
  let rank = 0, prevVal = null;
  sorted.forEach((row, i) => {
    if (prevVal === null || row.value !== prevVal) rank = i + 1;
    prevVal = row.value;
    row.rank = rank;
    row.pts = r.practice ? 0 : teams.length - rank + 1;
  });
  if (!r.practice) for (const row of sorted) f.points[row.team] = (f.points[row.team] || 0) + row.pts;
  f.results[f.ri] = { key: r.key, rows: sorted };
  f.phase = 'result';
}

export function standings(room) {
  const f = room.flow;
  const rows = room.teamIds().map(t => ({ team: t, pts: f.points[t] || 0 }));
  rows.sort((a, b) => b.pts - a.pts);
  let rank = 0, prev = null;
  rows.forEach((r, i) => { if (prev === null || r.pts !== prev) rank = i + 1; prev = r.pts; r.rank = rank; });
  return rows;
}

export function roundInfo(room) {
  const f = room.flow, rounds = room.game.rounds;
  const r = rounds[f.ri];
  return {
    i: f.ri, n: rounds.length,
    scoredN: rounds.filter(x => !x.practice).length,
    r: r ? { key: r.key, title: r.title, rules: r.rules || [], dur: r.dur, practice: !!r.practice, lowerWins: !!r.lowerWins, unit: r.unit || '' } : null,
    list: rounds.map(x => ({ key: x.key, title: x.title, practice: !!x.practice })),
  };
}
