// 우리 팀 심장박동: 박자 일정과 판정 규칙. 서버(games/beat.mjs), 큰 화면, 휴대폰, 봇이 모두 이 파일 하나를 쓴다.
// DOM이나 Node API를 쓰지 않는다(브라우저와 Node에서 똑같이 import).
//
// 박자 일정
//   P = 60000 / bpm (ms),  lead = LEAD × P,  T0 = flow.startAt + lead,  T_k = T0 + k × P  (k = 0 … n-1)
//   GO(startAt)가 준비 박자 첫 번째(k = -LEAD)이고, 준비 박자 k = -3, -2, -1을 더 듣고 k = 0부터 판정한다.
//   guide < n이면 k >= guide 박자는 안내(소리, 원)가 없다.
// 판정
//   누른 순간의 서버 시각 tS에서 박자 k와 어긋남 d = tS - T_k를 정한다(assign).
//   |d| <= 70 PERFECT(3), <= 150 GOOD(2), <= 250 OK(1), 그 밖은 MISS(0). OK 이상이 "맞힘"이다.

export const LEAD = 4;            // 준비 박자 수 (GO 포함)
export const WIN = [70, 150, 250];
export const HID_SPAN = 0.75;     // 안내가 꺼진 박자: 직전에 누른 박자의 다음 박자와 0.75주기 안이면 그 박자로 붙인다
export const JUDGE_AFTER = 450;   // 서버 팀 판정: 박자 뒤 이만큼 기다린다(휴대폰 왕복 지연 30~150ms를 넉넉히)
export const GRADE = ['MISS', 'OK', 'GOOD', 'PERFECT'];

export function cfgOf(r) {
  const P = 60000 / r.bpm;
  return { bpm: r.bpm, P, n: r.beats, guide: Math.min(r.guide ?? r.beats, r.beats), lead: LEAD * P, win: WIN, span: HID_SPAN };
}

export const beatAt = (c, T0, k) => T0 + k * c.P;

export function grade(d, win = WIN) {
  const a = Math.abs(d);
  return a <= win[0] ? 3 : a <= win[1] ? 2 : a <= win[2] ? 1 : 0;
}

// 이 박자에서 허용하는 가장 큰 |d| (서버 검사용)
export const maxDev = (c, k) => (k >= c.guide ? c.span : 0.5) * c.P;

// 누른 서버 시각 tS를 박자에 붙인다.
//   done: 이미 누른 박자 k의 Set, last: 지금까지 누른 가장 큰 k (없으면 null)
//   → { k, d, g, hidden }  또는  { k: null, why: 'early' | 'over' | 'dup' }
export function assign(c, T0, tS, done, last) {
  const kf = (tS - T0) / c.P;
  let k = Math.round(kf) || 0;                                   // -0 → 0
  if (c.guide < c.n && kf >= c.guide - 0.5) {
    // 안내가 꺼진 뒤: 밀림이 반 주기를 넘어도 다음 박자로 넘어가지 않게, 직전 박자의 다음 박자를 먼저 본다
    const cand = Math.max(last ?? -1, c.guide - 1) + 1;
    if (cand < c.n && !done.has(cand) && Math.abs(kf - cand) <= c.span) k = cand;
  }
  if (k < 0) return { k: null, why: 'early' };
  if (k >= c.n) return { k: null, why: 'over' };
  if (done.has(k)) return { k: null, why: 'dup' };
  const d = Math.round(tS - beatAt(c, T0, k)) || 0;
  return { k, d, g: grade(d, c.win), hidden: k >= c.guide };
}

// 어긋남 목록의 요약: 평균 |d|, 표준편차(들쭉날쭉), 부호 있는 평균
export function stat(ds) {
  if (!ds.length) return { n: 0, avg: null, jit: null, mean: null };
  const n = ds.length, mean = ds.reduce((s, x) => s + x, 0) / n;
  const avg = ds.reduce((s, x) => s + Math.abs(x), 0) / n;
  const jit = Math.sqrt(ds.reduce((s, x) => s + (x - mean) ** 2, 0) / n);
  return { n, avg: Math.round(avg), jit: Math.round(jit), mean: Math.round(mean) };
}
