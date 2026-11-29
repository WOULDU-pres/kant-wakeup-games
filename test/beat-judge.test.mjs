// 우리 팀 심장박동 판정 규칙 시험: node test/beat-judge.test.mjs
import assert from 'node:assert/strict';
import { cfgOf, beatAt, grade, assign, stat, maxDev } from '../public/games/beat/judge.mjs';

const c60 = cfgOf({ bpm: 60, beats: 16 });
const c72 = cfgOf({ bpm: 72, beats: 16, guide: 4 });
const T0 = 1_000_000;
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };

ok('주기와 준비 박자', () => {
  assert.equal(c60.P, 1000); assert.equal(c60.lead, 4000);
  assert.equal(Math.round(c72.P), 833); assert.equal(c72.guide, 4);
  assert.equal(beatAt(c60, T0, 5), T0 + 5000);
});

ok('판정 경계', () => {
  for (const [d, g] of [[0, 3], [70, 3], [-70, 3], [71, 2], [150, 2], [-151, 1], [250, 1], [251, 0], [-400, 0]]) assert.equal(grade(d), g, `d=${d}`);
});

ok('박자에 딱 맞음', () => {
  const r = assign(c60, T0, T0 + 3000, new Set(), null);
  assert.deepEqual([r.k, r.d, r.g, r.hidden], [3, 0, 3, false]);
});

ok('가장 가까운 박자(안내가 있을 때)', () => {
  assert.equal(assign(c60, T0, T0 + 3000 + 499, new Set(), null).k, 3);
  assert.equal(assign(c60, T0, T0 + 3000 + 501, new Set(), null).k, 4);
  assert.equal(assign(c60, T0, T0 + 3000 + 501, new Set(), null).d, -499);
});

ok('준비 박자와 끝난 뒤', () => {
  assert.equal(assign(c60, T0, T0 - 600, new Set(), null).why, 'early');
  assert.equal(assign(c60, T0, T0 - 400, new Set(), null).k, 0);         // 박자 0보다 400ms 이르면 박자 0의 MISS
  assert.equal(assign(c60, T0, T0 + 15000 + 600, new Set(), 15).why, 'over');
});

ok('박자 하나에 한 번', () => {
  assert.equal(assign(c60, T0, T0 + 2010, new Set([2]), 2).why, 'dup');
});

ok('안내가 꺼진 뒤 밀림이 반 주기를 넘어도 차례대로 붙는다', () => {
  const done = new Set([0, 1, 2, 3]); let last = 3;
  const got = [];
  for (let k = 4; k < 16; k++) {
    const drift = (k - 3) * 48;                                           // 박자마다 48ms씩 늦어짐 → 마지막 576ms
    const r = assign(c72, T0, beatAt(c72, T0, k) + drift, done, last);
    done.add(r.k); last = Math.max(last, r.k); got.push([r.k, r.d]);
  }
  assert.deepEqual(got.map(x => x[0]), [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.deepEqual(got.map(x => x[1]), got.map((_, i) => (i + 1) * 48));
  assert.ok(got[11][1] > c72.P / 2, '반 주기를 넘은 밀림도 늦음으로 남는다');
  assert.ok(Math.abs(got[11][1]) <= maxDev(c72, 15));
});

ok('안내가 꺼진 뒤 한 박자를 건너뛰면 그다음 박자로', () => {
  const r = assign(c72, T0, beatAt(c72, T0, 8) + 80, new Set([0, 1, 2, 3, 4, 5, 6]), 6);
  assert.deepEqual([r.k, r.d], [8, 80]);
});

ok('안내가 꺼진 뒤 빠르게 밀려도 차례대로', () => {
  const r = assign(c72, T0, beatAt(c72, T0, 7) - 520, new Set([0, 1, 2, 3, 4, 5, 6]), 6);
  assert.deepEqual([r.k, r.d], [7, -520]);
});

ok('요약 통계', () => {
  assert.deepEqual(stat([]), { n: 0, avg: null, jit: null, mean: null });
  const s = stat([-100, 100, -100, 100]);
  assert.deepEqual([s.avg, s.jit, s.mean], [100, 100, 0]);
  assert.deepEqual([stat([50, 50]).avg, stat([50, 50]).jit], [50, 0]);
});

console.log(`\n${n}개 모두 통과`);
