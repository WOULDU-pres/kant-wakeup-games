// 연타 Hz 대결 bots: tap like people, 5~9 times per second, each team with its own average.
// Round 2: react to the light after a human reaction time and sometimes keep tapping into red.
// Round 3: steer the tap rate toward the team target (team Hz on the 5-person basis → 30Hz).
const TEAM_RATE = { 1: 7.9, 2: 6.8, 3: 6.0, 4: 7.3, 5: 5.5, 6: 6.5 };   // mean taps per second per team
const TEAM_REACT = { 1: 260, 2: 320, 3: 380, 4: 300, 5: 420, 6: 340 };  // ms to notice a light change
const TEAM_MISTAKE = { 1: 0.08, 2: 0.15, 3: 0.25, 4: 0.12, 5: 0.3, 6: 0.18 }; // chance to tap on into a red light
const TEAM_GAIN = { 1: 0.05, 2: 0.03, 3: 0.08, 4: 0.02, 5: 0.04, 6: 0.06 };  // how hard they correct in round 3

function signalAt(sched, t) {
  let c = 'g', at = 0;
  for (const x of sched || []) { if (x.at <= t) { c = x.c; at = x.at; } else break; }
  return { c, at };
}

function reset(bot, s) {
  const tm = bot.team;
  const jitter = ((bot.i * 37) % 11) / 10 - 0.5;            // −0.5 … +0.5, fixed per bot
  bot.tp = {
    ri: s.round.i, base: Math.max(3.5, TEAM_RATE[tm] + jitter * 1.6),
    rate: 0, next: s.startAt + 120 + (bot.i % 7) * 40, pend: [],
    react: TEAM_REACT[tm] + (bot.i % 5) * 30, mistake: TEAM_MISTAKE[tm], gain: TEAM_GAIN[tm],
    redSeen: 0, sloppyUntil: 0, lastSteer: 0,
  };
  bot.tp.rate = bot.tp.base;
  if (s.round.r.key === 'cam30') bot.tp.rate = 6 + jitter * 3;   // start near the share, not exactly on it
}

function step(bot) {
  const s = bot.s;
  if (!s || s.phase !== 'play' || !s.round.r) return;
  if (!bot.tp || bot.tp.ri !== s.round.i || bot.tp.start !== s.startAt) { reset(bot, s); bot.tp.start = s.startAt; }
  const T = bot.tp, key = s.round.r.key, now = bot.serverNow();
  if (key === 'cam30' && now - T.lastSteer > 250 && s.g && s.g.team && now > s.startAt + 1200) {
    T.lastSteer = now;
    const err = 30 - s.g.team.hz5;
    T.rate = Math.max(3, Math.min(10, T.rate + err * T.gain * (0.6 + Math.random() * 0.8)));
  }
  while (T.next <= now && T.next <= s.endAt) {
    const t = T.next;
    const prog = (t - s.startAt) / Math.max(1, s.endAt - s.startAt);
    let rate = T.rate;
    if (key === 'charge' || key === 'practice') rate = T.base * (1.08 - 0.2 * prog);
    let tap = true;
    if (key === 'signal') {
      const seen = signalAt(s.g && s.g.sched, t - T.react);
      if (seen.c === 'r') {
        if (seen.at !== T.redSeen) { T.redSeen = seen.at; T.sloppyUntil = Math.random() < T.mistake ? t + 300 + Math.random() * 700 : 0; }
        tap = t < T.sloppyUntil;
      }
    }
    if (tap) T.pend.push(Math.round(t));
    T.next = t + (1000 / rate) * (0.75 + Math.random() * 0.5);
  }
}

export default {
  start(bot) {
    setInterval(() => step(bot), 10);
    setInterval(() => { if (bot.tp && bot.tp.pend.length) bot.act({ ts: bot.tp.pend.splice(0) }); }, 100);
  },
};
