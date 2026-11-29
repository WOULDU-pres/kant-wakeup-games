// Smallest possible game, used to test the shared core. Not for class (file is loaded only with DEMO=1).
export default {
  id: 'demo',
  title: '시험용 게임',
  sub: '코어 동작 확인용',
  rounds: [
    { key: 'p', title: '연습', rules: ['버튼을 누르세요'], dur: 5000, practice: true },
    { key: 'r1', title: '많이 누르기', rules: ['많이 누른 팀이 이깁니다'], dur: 6000, unit: '번' },
  ],
  create(room) { return { taps: {} }; },
  roundStart(room) { room.g.taps = {}; },
  tick() {},
  action(room, p, m) {
    if (room.flow.phase !== 'play') return;
    room.g.taps[p.pid] = (room.g.taps[p.pid] || 0) + Math.max(0, Math.min(50, Number(m.n) || 0));
  },
  roundEnd(room) {
    return room.teamIds().map(t => {
      const v = room.members(t).reduce((s, p) => s + (room.g.taps[p.pid] || 0), 0);
      return { team: t, value: v, label: `${v}번` };
    });
  },
  viewScreen(room) {
    const o = {};
    for (const t of room.teamIds()) o[t] = room.members(t).reduce((s, p) => s + (room.g.taps[p.pid] || 0), 0);
    return { teamTaps: o };
  },
  viewPlayer(room, p) { return { mine: room.g.taps[p.pid] || 0 }; },
};
