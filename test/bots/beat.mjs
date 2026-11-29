// 우리 팀 심장박동 봇: 사람처럼 박자에서 ±40~180ms 어긋나게 누른다. 팀마다 실력이 다르고 가끔 놓친다.
// 안내가 꺼진 박자(k >= guide)에서는 박자가 점점 밀린다(늦어진다).
// 박자 붙이기와 판정은 휴대폰과 같은 public/games/beat/judge.mjs의 assign을 쓴다.
import { assign } from '../../public/games/beat/judge.mjs';

// 팀 실력: sd(어긋남의 흩어짐, ms), miss(놓칠 확률), bias(팀이 대체로 빠르거나 늦은 정도), drift(안내가 꺼진 뒤 박자마다 밀리는 ms)
const SKILL = {
  1: { sd: 40, miss: 0.02, bias: 8, drift: 14 },
  2: { sd: 75, miss: 0.05, bias: -22, drift: 26 },
  3: { sd: 110, miss: 0.07, bias: 30, drift: 38 },
  4: { sd: 170, miss: 0.11, bias: -12, drift: 40 },
  5: { sd: 90, miss: 0.04, bias: 18, drift: 30 },
  6: { sd: 60, miss: 0.03, bias: 0, drift: 20 },
};

function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function plan(bot, s) {
  const c = s.g.c, T0 = s.startAt + c.lead, sk = SKILL[bot.team] || SKILL[3];
  for (const t of bot.timers || []) clearTimeout(t);
  bot.timers = [];
  const me = { bias: sk.bias + gauss() * 20, sd: sk.sd * (0.75 + Math.random() * 0.5), drift: sk.drift * (0.6 + Math.random() * 0.8) };
  // 사람이 실제로 누른 서버 시각들을 먼저 만들고, 휴대폰처럼 시간 순서대로 박자에 붙인다
  const taus = [];
  let pushed = 0;                           // 안내가 꺼진 뒤 쌓인 밀림
  for (let k = 0; k < c.n; k++) {
    if (k >= c.guide) pushed += me.drift * (0.6 + Math.random() * 0.8);
    if (Math.random() < sk.miss) continue;
    taus.push(T0 + k * c.P + me.bias + gauss() * me.sd + pushed);
  }
  taus.sort((a, b) => a - b);
  const done = new Set();
  let last = null;
  for (const tau of taus) {
    const r = assign(c, T0, tau, done, last);
    if (r.k == null) continue;
    done.add(r.k); last = Math.max(last ?? -1, r.k);
    const kk = r.k, d = r.d;
    const net = 20 + Math.random() * 110;                // 휴대폰 → 서버 지연
    const wait = tau - bot.serverNow() + net;
    if (wait < -2000) continue;
    bot.timers.push(setTimeout(() => {
      if (bot.s && bot.s.startAt === s.startAt && bot.s.phase === 'play') bot.act({ k: kk, d });
    }, Math.max(0, wait)));
  }
}

export default {
  state(bot, s) {
    if (s.phase !== 'count' && s.phase !== 'play') return;
    if (!s.g || !s.g.c || bot.planned === s.startAt) return;
    bot.planned = s.startAt;
    plan(bot, s);
  },
};
