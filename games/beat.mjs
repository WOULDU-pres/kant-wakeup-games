// 우리 팀 심장박동: 팀 전원이 같은 박자에 맞춰 누른다. 주기(period)와 Hz, 동기화, 지터를 직접 겪어 보는 게임.
//
// 박자 일정과 판정 규칙은 public/games/beat/judge.mjs 하나에 있고 서버, 큰 화면, 휴대폰, 봇이 같이 쓴다.
//   T_k = flow.startAt + LEAD × P + k × P,  P = 60000 / bpm
// 판정은 휴대폰에서 한다: 누른 순간의 서버 시각으로 박자 k와 어긋남 d(ms)를 정해 {t:'act', k, d}로 보낸다.
// 서버는 박자마다 T_k + JUDGE_AFTER에 팀 판정을 한다. 접속한 팀원(그 박자를 누른 사람 포함) 전원이 맞히면 팀 싱크.
// guide가 있는 라운드는 k >= guide부터 안내(소리, 원)가 꺼지고, 판정 결과도 라운드가 끝날 때까지 숨긴다.

import { LEAD, JUDGE_AFTER, cfgOf, beatAt, grade, maxDev, stat } from '../public/games/beat/judge.mjs';

// Played: one round, '1Hz 심장박동'. The other rounds still work; put a key back in PLAY to use it.
const PLAY = ['r1'];
const ALL_ROUNDS = [
  { key: 'p', title: '박자 익히기', practice: true, bpm: 60, beats: 10,
    rules: ['원이 고리에 닿는 순간 누르세요', '화면 아무 데나 눌러도 됩니다', '전원이 맞히면 팀 싱크'] },
  { key: 'r1', title: '1Hz 심장박동', bpm: 60, beats: 16,
    rules: ['원이 고리에 닿는 순간 누르세요', '60BPM은 1초에 한 번, 1Hz', '전원이 맞히면 팀 싱크, 한 번에 10점'] },
  { key: 'r2', title: '빨라진 심장', bpm: 90, beats: 20,
    rules: ['90BPM은 1초에 1.5번, 1.5Hz', '주기가 667ms로 짧아집니다', '끝까지 팀 박자를 지키세요'] },
  { key: 'r3', title: '보이지 않는 박자', bpm: 72, beats: 16, guide: 4,
    rules: ['72BPM, 주기 833ms', '처음 4박자만 소리와 원이 나옵니다', '그다음은 팀이 박자를 지키세요'] },
].map(r => ({ ...r, dur: Math.round((LEAD + r.beats) * 60000 / r.bpm) }));
const ROUNDS = PLAY.map(k => ALL_ROUNDS.find(r => r.key === k));

// ---------- helpers ----------
const Tk = (g, k) => beatAt(g.c, g.T0, k);

function rec(g, k, tid) {
  const b = g.beats[k];
  return b[tid] || (b[tid] = { tapped: new Set(), hit: new Set(), pool: null, sync: false });
}

// who counts for this beat: frozen at judgement (plus late tappers), live before it
function poolOf(room, r, tid) {
  if (r.pool) return r.pool;
  const s = new Set(room.members(tid).filter(p => p.on).map(p => p.pid));
  for (const pid of r.tapped) s.add(pid);
  return s;
}

function checkSync(room, k, tid) {
  const g = room.g, r = rec(g, k, tid);
  if (r.sync) return;
  const pool = poolOf(room, r, tid);
  if (!pool.size) return;
  for (const pid of pool) if (!r.hit.has(pid)) return;
  r.sync = true;
  if (k < g.c.guide) {
    g.shown[tid] = (g.shown[tid] || 0) + 1;
    room.event('sync', { team: tid, k }, true);
  }
}

function judge(room, k) {
  const g = room.g, hidden = k >= g.c.guide, out = {};
  for (const tid of room.teamIds()) {
    const r = rec(g, k, tid);
    r.pool = poolOf(room, { ...r, pool: null }, tid);
    checkSync(room, k, tid);
    out[tid] = [r.hit.size, r.pool.size, r.sync ? 1 : 0];
  }
  g.judged = k;
  if (!hidden) room.event('beat', { k, r: out });
}

function live(room) { return room.g.c && room.g.startAt === room.flow.startAt; }

// ---------- module ----------
export default {
  id: 'beat',
  title: '우리 팀 심장박동',
  sub: '팀 전원이 같은 박자에 맞춰 누르기',
  rounds: ROUNDS,
  allRounds: ALL_ROUNDS,

  create() {
    return { c: null, startAt: 0, T0: 0, ri: -1, taps: {}, beats: [], judged: -1, shown: {}, upto: 0, reveal: null, revealRi: -1, me: {}, hist: {} };
  },

  roundStart(room, round) {
    const g = room.g, f = room.flow;
    g.c = cfgOf(round); g.ri = f.ri; g.startAt = f.startAt; g.T0 = f.startAt + g.c.lead;
    g.taps = {};                         // pid → { team, d: { k: ms } }
    g.beats = Array.from({ length: g.c.n }, () => ({}));
    g.judged = -1; g.shown = {}; g.upto = g.c.n; g.me = {};
    if (g.revealRi === f.ri) { g.reveal = null; g.revealRi = -1; }
  },

  tick(room, now) {
    const g = room.g;
    if (!live(room)) return;
    while (g.judged + 1 < g.c.n && now >= Tk(g, g.judged + 1) + JUDGE_AFTER) judge(room, g.judged + 1);
  },

  action(room, p, m) {
    const g = room.g;
    if (room.flow.phase !== 'play' || !live(room)) return;
    const k = Number(m.k), d = Number(m.d);
    // 안내가 꺼진 박자는 휴대폰이 차례대로 박자를 붙이므로 어긋남이 0.75주기까지 올 수 있다(judge.mjs maxDev)
    if (!Number.isInteger(k) || k < 0 || k >= g.c.n || !Number.isFinite(d) || Math.abs(d) > maxDev(g.c, k) + 40) return;
    const at = Tk(g, k) + d, now = Date.now();
    if (at > now + 300 || at < now - 4000) return;      // 미래에서 온 탭, 너무 오래된 탭은 버린다(시계 맞춤 오차 300ms까지 허용)
    const mine = g.taps[p.pid] || (g.taps[p.pid] = { team: p.team, d: {} });
    if (k in mine.d) return;                            // 박자 하나에 한 번
    mine.d[k] = Math.round(d);
    const gr = grade(d), r = rec(g, k, p.team);
    r.tapped.add(p.pid);
    if (gr > 0) r.hit.add(p.pid);
    if (r.pool) r.pool.add(p.pid);                      // 판정 뒤에 늦게 온 탭
    room.event('tap', { team: p.team, pid: p.pid, k, d: Math.round(d), g: gr, h: k >= g.c.guide ? 1 : 0 });
    checkSync(room, k, p.team);
  },

  roundEnd(room, round) {
    const g = room.g, f = room.flow;
    if (!live(room)) return room.teamIds().map(t => ({ team: t, value: 0, label: '-' }));
    // 일찍 끝냈으면 그때까지 울린 박자만 센다
    let upto = 0;
    while (upto < g.c.n && Tk(g, upto) <= f.endAt) upto++;
    g.upto = upto;
    for (let k = g.judged + 1; k < upto; k++) judge(room, k);
    const guide = Math.min(g.c.guide, upto), hiddenRound = g.c.guide < g.c.n;
    const reveal = {};
    let allAbs = 0, allN = 0;
    const rows = room.teamIds().map(tid => {
      let syncs = 0, exp = 0, hit = 0;
      for (let k = 0; k < upto; k++) {
        const r = rec(g, k, tid);
        const pool = r.pool || new Set();
        exp += pool.size; hit += [...pool].filter(pid => r.hit.has(pid)).length;
        if (r.sync) syncs++;
      }
      const ds = [], gds = [], hds = [], pts = [];
      let m = 0;
      for (const t of Object.values(g.taps)) {
        if (t.team !== tid) continue;
        for (const [ks, d] of Object.entries(t.d)) {
          const k = Number(ks);
          if (k >= upto) continue;
          ds.push(d); (k < guide ? gds : hds).push(d); pts.push([k, d, m]);
        }
        m++;
      }
      reveal[tid] = pts;
      for (const d of ds) { allAbs += Math.abs(d); allN++; }
      const rate = exp ? Math.round(100 * hit / exp) : 0;
      const st = stat(ds), gs = stat(gds), hs = stat(hds);
      return {
        team: tid, value: syncs * 10 + rate, label: `싱크 ${syncs} · ${rate}%`,
        syncs, rate, avg: st.avg, jit: st.jit, taps: st.n,
        gAvg: hiddenRound ? gs.avg : null, hAvg: hiddenRound ? hs.avg : null, hMean: hiddenRound ? hs.mean : null, hJit: hiddenRound ? hs.jit : null,
      };
    });
    if (hiddenRound) { g.reveal = { n: upto, guide, P: g.c.P, pts: reveal }; g.revealRi = f.ri; }
    if (!round.practice) g.hist[f.ri] = { abs: allAbs, n: allN };
    // 휴대폰 결과 화면에 줄 개인 기록
    g.me = {};
    for (const [pid, t] of Object.entries(g.taps)) {
      const ds = [], gds = [], hds = [], gc = [0, 0, 0, 0];
      for (const [ks, d] of Object.entries(t.d)) {
        const k = Number(ks);
        if (k >= upto) continue;
        ds.push(d); (k < guide ? gds : hds).push(d); gc[grade(d)]++;
      }
      gc[0] += Math.max(0, upto - ds.length);            // 안 누른 박자도 MISS
      const st = stat(ds);
      g.me[pid] = { avg: st.avg, jit: st.jit, gc, n: upto, gAvg: hiddenRound ? stat(gds).avg : null, hMean: hiddenRound ? stat(hds).mean : null, hAvg: hiddenRound ? stat(hds).avg : null };
    }
    return rows;
  },

  viewScreen(room) {
    const g = room.g, f = room.flow, r = room.game.rounds[f.ri];
    const out = {};
    if (r) out.c = cfgOf(r);
    if (f.phase === 'count' || f.phase === 'play') {
      const on = live(room);
      out.T0 = f.startAt + out.c.lead;
      out.judged = on ? g.judged : -1;
      out.syncs = on ? g.shown : {};
    }
    if (f.phase === 'result' && g.revealRi === f.ri && g.reveal) out.reveal = g.reveal;
    if (f.phase === 'final') {
      let a = 0, n = 0;
      for (const h of Object.values(g.hist)) { a += h.abs; n += h.n; }
      out.classAvg = n ? Math.round(a / n) : null;
    }
    return out;
  },

  viewPlayer(room, p) {
    const g = room.g, f = room.flow, r = room.game.rounds[f.ri];
    const out = {};
    if (r) out.c = cfgOf(r);
    if (f.phase === 'count' || f.phase === 'play') {
      out.T0 = f.startAt + out.c.lead;
      const mine = live(room) && g.taps[p.pid];
      out.done = mine ? Object.keys(mine.d).map(Number) : [];
      out.hits = mine ? Object.entries(mine.d).filter(([k, d]) => Number(k) < g.c.guide && grade(d) > 0).length : 0;
    }
    if (f.phase === 'result' && g.ri === f.ri) out.me = g.me[p.pid] || null;
    return out;
  },
};
