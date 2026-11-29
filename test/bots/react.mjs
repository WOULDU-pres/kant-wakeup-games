// Bots for "반응속도로 지연·지터 재기". Each team has its own speed and spread so the rounds rank differently:
// team 1 fast but jittery, team 5 slower but steady, etc. Round 3 adds ~80 ms and mistakes on red.
const TEAM = {
  1: { mu: 215, sd: 85 },
  2: { mu: 255, sd: 35 },
  3: { mu: 300, sd: 55 },
  4: { mu: 240, sd: 70 },
  5: { mu: 285, sd: 25 },
  6: { mu: 320, sd: 50 },
};

function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function later(bot, atServer, fn) {
  const id = setTimeout(fn, Math.max(0, atServer - bot.serverNow()));
  bot.timers.push(id);
}

export default {
  start(bot) {
    const T = TEAM[bot.team] || TEAM[1];
    bot.mu = T.mu + gauss() * 12;
    bot.sd = T.sd * (0.8 + Math.random() * 0.4);
    bot.timers = [];
    bot.plan = null;
    bot.done = {};
  },
  state(bot, s) {
    if (!bot.timers) this.start(bot);
    if (s.phase !== 'play' || !s.g || !s.g.sched) return;
    if (bot.plan !== s.g.at) {
      bot.plan = s.g.at; bot.done = {};
      bot.timers.forEach(clearTimeout); bot.timers = [];
    }
    const now = bot.serverNow();
    const r3 = s.round.r && s.round.r.key === 'r3';
    s.g.sched.forEach((t, j) => {
      if (bot.done[j]) return;
      if (s.g.mine && s.g.mine[j]) { bot.done[j] = 1; return; }
      if (now > t.g - 150) { bot.done[j] = 1; return; }   // joined too late for this one
      if (t.g - now > 1400) return;                        // plan shortly before
      bot.done[j] = 1;
      const mu = bot.mu + (r3 ? 80 : 0), sd = bot.sd * (r3 ? 1.2 : 1);
      if (Math.random() < 0.04) {                          // false start
        later(bot, t.g - (60 + Math.random() * 600), () => bot.act({ j, early: true }));
        return;
      }
      if (t.red) {                                         // judgment round: sometimes presses on red
        if (Math.random() < 0.2) { const rt = Math.max(150, mu - 40 + gauss() * sd); later(bot, t.g + rt, () => bot.act({ j, rt: Math.round(rt) })); }
        return;
      }
      if (Math.random() < 0.015) return;                   // dozed off: miss
      let rt = mu + gauss() * sd;
      if (Math.random() < 0.03) rt += 250 + Math.random() * 300;   // a slow one now and then
      if (rt < 80) { later(bot, t.g + 40, () => bot.act({ j, early: true })); return; }
      later(bot, t.g + rt, () => bot.act({ j, rt: Math.round(rt) }));
    });
  },
};
