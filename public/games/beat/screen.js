// 우리 팀 심장박동: 큰 화면 컨트롤러 (상태 → 그리기).
// 이 파일은 서버 상태와 이벤트를 해석하고, 메트로놈 소리를 예약하고, 그리기는 모두 ./view.js에 맡긴다.
// 디자인을 바꿀 때는 view.js만 같은 함수 이름으로 새로 만들어 갈아 끼운다. 소리, 박자 계산, 판정 해석은 여기 남는다.
//
// ── view.js가 내보내는 함수 (모두 필요. 할 일이 없으면 빈 함수) ─────────────────────────────
//   intro(artEl, info, ctx)          라운드 소개 화면의 오른쪽 패널에 그린다. info = RoundInfo
//   mount(el, info, ctx)             판을 만든다(3-2-1이 시작될 때, 또는 경기 중 큰 화면을 새로 고쳤을 때).
//                                    info = RoundInfo + { T0, judged, teams: [{ id, name }] } (judged = 이미 판정이 끝난 마지막 박자, 없으면 -1)
//   unmount()
//   setMembers(team, list)           팀원 목록이나 접속 상태가 바뀔 때. list = [{ pid, name, on }] (on=false면 판정에서 빠진 사람)
//   frame(t, f)                      화면 프레임마다. t = 서버 시각(ms), f = BeatFrame. 시간에 맞춰야 하는 그림은 여기서 t로 계산한다
//   onBeat(k, T, b)                  안내가 있는 박자 k가 울리는 순간(소리와 같은 시각 T, 프레임 단위 오차 ±16ms).
//                                    b = { strong, countIn }. 준비 박자 k = -4(GO) … -1도 온다. 안내가 꺼진 박자에는 오지 않는다
//   setGuide(on, instant)            안내(소리와 원) 켜기/끄기. 3라운드에서 4박자 뒤 한 번 false. instant=true면 경기 중 새로 고침이라 바로
//   onHit(team, pid, h)              팀원 탭 하나(서버가 받은 즉시). h = { k, d, tau, grade, hidden, weight }
//                                    d = 박자와 어긋난 ms(+면 늦음), tau = 누른 서버 시각, grade 0 MISS · 1 OK · 2 GOOD · 3 PERFECT,
//                                    hidden이면 판정을 보여 주지 않는다(안내가 꺼진 박자), weight = 1 / 그 팀 접속 인원
//   onSync(team, k, n)               팀 전원이 박자 k를 맞힌 순간. n = 이번 라운드 이 팀의 싱크 수(로봇 걸음 수)
//   setSyncs(team, n)                상태로 맞춘 싱크 수(새로 고침, 놓친 이벤트). 애니메이션 없이
//   onJudge(k, res)                  박자 k의 팀 판정(박자 뒤 450ms). res = { [team]: { hit, exp, sync } } (exp = 판정에 든 인원)
//   onAllSync(k)                     모든 팀(2팀 이상)이 박자 k에 싱크
//   onEnd()                          마지막 박자가 지났다
//   result(el, R, ctx)               라운드 결과. R = ResultData
//   final(el, F, ctx)                최종 화면. F = { classAvg, text: { next }, s }
//
//   RoundInfo  = { key, title, practice, bpm, hz, period, P, n, guide, hasHidden }
//                hz, period는 화면에 쓸 문자열("1.5", "667"), P는 주기(ms), n은 판정 박자 수, guide는 안내가 있는 박자 수
//   BeatFrame  = { kf, k, frac, since, lastOn, nextOn, strong, guided, ended }
//                kf = (t − T0) / P (박자 단위 시각), k = floor(kf) 직전 박자, frac = 다음 박자까지 진행(0~1), since = 직전 박자 뒤 ms
//                lastOn = 직전 박자가 안내 박자였는지(박동 그리기), nextOn = 다음 박자가 안내 박자인지(다가오는 원 그리기)
//                strong = 직전 박자가 강박(k ≥ 0, k % 4 = 0), guided = 안내가 켜져 있는지, ended = 마지막 박자 뒤
//   ResultData = { practice, rows, reveal, text: { score, legend }, s }
//                rows(순위 순) = [{ team, rank, pts, syncs, rate, avg, jit, gAvg, hAvg, hMean, label }]
//                avg = 평균 |어긋남| ms, jit = 들쭉날쭉(표준편차) ms, gAvg/hAvg = 안내 있을 때/없을 때 평균 |어긋남|(3라운드만)
//                reveal(3라운드만) = { n, guide, P, scale, pts: { [team]: [[k, d, 팀원 번호], …] } }, scale = 모든 팀 공통 세로 눈금(ms)
//                s = 셸 상태(ctx.defaultResult(el, s, opts)에 그대로 넘길 수 있다)
// 색은 style.css 맨 위 CSS 변수만 쓴다. 팀색은 ctx.teamVars가 붙이는 --tc.
// ─────────────────────────────────────────────────────────────────────────────────────
import * as View from './view.js';
import { LEAD } from './judge.mjs';

if (!document.querySelector('link[data-beat]')) {
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = '/games/beat/style.css'; l.dataset.beat = '1';
  document.head.append(l);
}

const LOOKAHEAD = 700;        // 메트로놈을 이만큼 앞서 예약한다(ms)
const TEXT = {
  score: '점수 = 팀 싱크 × 10 + 맞힌 비율(%) · 맞힌 비율은 접속한 팀원 수로 나눈 값입니다',
  legend: '평균 어긋남 = 실제 박자와 누른 때의 평균 차이 · 들쭉날쭉 = 그 차이가 얼마나 고르지 않은지(표준편차)',
  legendHidden: '가운데 선은 실제 박자, 점은 팀원이 누른 때(위로 갈수록 늦게) · 흰 선은 팀 평균 · 노란 칸까지만 소리와 원이 있었습니다',
  next: '내일은 반응속도로 지연과 지터를 재 봅니다',
};

let M = null;                 // 지금 경기의 모델
const onsetCache = {};        // 효과음 앞쪽 무음 길이(ms)

function roundInfo(r, c) {
  return {
    key: r && r.key, title: r && r.title, practice: !!(r && r.practice),
    bpm: c.bpm, hz: String(Math.round(c.bpm / 60 * 100) / 100), period: String(Math.round(c.P)),
    P: c.P, n: c.n, guide: c.guide, hasHidden: c.guide < c.n,
  };
}

// ---------- 메트로놈 예약 ----------
// 효과음 파일 앞쪽 무음(mp3 인코더 지연 포함)을 재서, 소리가 실제로 들리기 시작하는 때가 박자에 오도록 앞당긴다
function onsetMs(sfx, name) {
  if (onsetCache[name] != null) return onsetCache[name];
  const b = sfx.buf && sfx.buf[name];
  if (!b) return 0;
  const x = b.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  let i0 = 0;
  while (i0 < x.length && Math.abs(x[i0]) < peak * 0.1) i0++;
  return (onsetCache[name] = Math.min(80, (i0 / b.sampleRate) * 1000));
}

// 서버 시각 T에 소리가 "들리도록" sfx.at에 넘길 performance.now() 값.
// getOutputTimestamp()는 "contextTime의 소리가 스피커로 나가는 performance 시각"을 알려 주므로 출력 지연까지 맞출 수 있다.
// 지원하지 않으면 outputLatency + baseLatency만 뺀다.
function perfForHeard(ctx, T, name) {
  const sfx = ctx.sfx, a = sfx.ctx;
  const target = ctx.perfAt(T) - onsetMs(sfx, name);
  if (!a) return target;
  const ts = a.getOutputTimestamp ? a.getOutputTimestamp() : null;
  if (ts && ts.performanceTime > 0 && a.state === 'running') {
    const ctxTime = ts.contextTime + (target - ts.performanceTime) / 1000;
    return performance.now() + (ctxTime - a.currentTime) * 1000;   // sfx.at은 currentTime + (perf − now)로 바꾼다
  }
  return target - ((a.outputLatency || 0) + (a.baseLatency || 0)) * 1000;
}

function schedule(t, ctx) {
  const c = M.c;
  for (let k = Math.max(-LEAD + 1, Math.floor((t - M.T0) / c.P)); k < c.n; k++) {
    const T = M.T0 + k * c.P;
    if (T - t > LOOKAHEAD) break;
    if (T < t - 15 || M.sched.has(k)) continue;
    M.sched.add(k);
    if (k >= c.guide) continue;                       // 안내가 꺼진 박자는 소리 없음
    const name = k >= 0 && k % 4 === 0 ? 'beat-strong' : 'beat-weak';
    ctx.sfx.at(name, perfForHeard(ctx, T, name), k < 0 ? 0.7 : 1);
  }
}

// ---------- 셸 API ----------
function intro(art, R, ctx) {
  const S = ctx.state(), c = S && S.g && S.g.c;
  if (c) View.intro(art, roundInfo(R, c), ctx);
}

function mountPlay(el, ctx) {
  const S = ctx.state(), c = S.g.c;
  M = { c, startAt: S.startAt, T0: S.startAt + c.lead, sched: new Set(), lastK: null, guide: true, ended: false, syncs: {}, syncK: new Set(), memKey: {} };
  View.mount(el, { ...roundInfo(S.round.r, c), T0: M.T0, judged: S.g.judged ?? -1, teams: ctx.teams().map(t => ({ id: t.id, name: t.name })) }, ctx);
  syncMembers(ctx);
  syncCounts(S);
}

function updatePlay(s, ctx) {
  if (!M || s.startAt !== M.startAt) return;
  syncMembers(ctx);
  syncCounts(s);
}

function syncMembers(ctx) {
  for (const t of ctx.teams()) {
    const list = ctx.members(t.id).map(p => ({ pid: p.pid, name: p.name, on: !!p.on }));
    const key = list.map(p => p.pid + (p.on ? '1' : '0')).join(',');
    if (M.memKey[t.id] === key) continue;
    M.memKey[t.id] = key;
    View.setMembers(t.id, list);
  }
}

function syncCounts(s) {
  const got = (s.g && s.g.syncs) || {};
  for (const tid of Object.keys(M.memKey)) {
    const n = got[tid] || 0;
    if (n !== (M.syncs[tid] || 0)) { M.syncs[tid] = n; View.setSyncs(Number(tid), n); }
  }
}

function frame(t, ctx) {
  if (!M) return;
  const c = M.c, P = c.P;
  schedule(t, ctx);
  const kf = (t - M.T0) / P, k = Math.floor(kf);
  const audible = (j) => j >= -LEAD && j < Math.min(c.n, c.guide);
  if (c.guide < c.n && M.guide && kf >= c.guide - 0.5) {
    M.guide = false;
    View.setGuide(false, kf - (c.guide - 0.5) > 1);
  }
  if (M.lastK === null) M.lastK = k;
  while (M.lastK < k) {
    M.lastK++;
    const j = M.lastK;
    if (audible(j)) View.onBeat(j, M.T0 + j * P, { strong: j >= 0 && j % 4 === 0, countIn: j < 0 });
  }
  if (!M.ended && kf > c.n - 0.5) { M.ended = true; View.onEnd(); }
  View.frame(t, {
    kf, k, frac: kf - k, since: (kf - k) * P,
    lastOn: audible(k), nextOn: audible(k + 1) && kf < c.n - 0.5,
    strong: k >= 0 && k % 4 === 0, guided: M.guide, ended: M.ended,
  });
}

function event(ev, ctx) {
  if (!M) return;
  if (ev.kind === 'tap') {
    const on = ctx.members(ev.team).filter(p => p.on).length;
    View.onHit(ev.team, ev.pid, { k: ev.k, d: ev.d, tau: M.T0 + ev.k * M.c.P + ev.d, grade: ev.g, hidden: !!ev.h, weight: 1 / Math.max(1, on) });
    return;
  }
  if (ev.kind === 'sync') {
    M.syncs[ev.team] = (M.syncs[ev.team] || 0) + 1;
    View.onSync(ev.team, ev.k, M.syncs[ev.team]);
    if (!M.syncK.has(ev.k)) { M.syncK.add(ev.k); ctx.sfx.play('sync', 0.55); }
    return;
  }
  if (ev.kind === 'beat') {
    const res = {};
    for (const [tid, [hit, exp, sync]] of Object.entries(ev.r)) res[tid] = { hit, exp, sync: !!sync };
    View.onJudge(ev.k, res);
    const all = Object.values(res);
    if (all.length > 1 && all.every(x => x.sync)) View.onAllSync(ev.k);
  }
}

function unmountPlay() { View.unmount(); M = null; }

function result(el, s, ctx) {
  const res = s.result; if (!res) return;
  let rv = s.g && s.g.reveal;
  if (rv) {
    // 모든 팀이 같은 세로 눈금을 쓴다: 가장 크게 어긋난 값에 맞추되 200ms ~ 0.75주기
    let mx = 0;
    for (const pts of Object.values(rv.pts || {})) for (const p of pts) mx = Math.max(mx, Math.abs(p[1]));
    rv = { ...rv, scale: Math.max(200, Math.min(rv.P * 0.75, Math.ceil(mx / 50) * 50)) };
  }
  const rows = res.rows.map(r => ({
    team: r.team, rank: r.rank, pts: r.pts, label: r.label, syncs: r.syncs ?? 0, rate: r.rate ?? 0,
    avg: r.avg ?? null, jit: r.jit ?? null, gAvg: r.gAvg ?? null, hAvg: r.hAvg ?? null, hMean: r.hMean ?? null,
  }));
  View.result(el, { practice: !!s.round.r.practice, rows, reveal: rv || null, text: { score: TEXT.score, legend: rv ? TEXT.legendHidden : TEXT.legend }, s }, ctx);
}

function final(el, s, ctx) {
  View.final(el, { classAvg: (s.g && s.g.classAvg) ?? null, text: { next: TEXT.next }, s }, ctx);
}

export default {
  meta: { title: '우리 팀 심장박동', sub: '팀 전원이 같은 박자에 맞춰 누르기' },
  intro, mountPlay, updatePlay, frame, event, unmountPlay, result, final,
};
