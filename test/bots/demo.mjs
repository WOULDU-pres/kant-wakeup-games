export default {
  start(bot) { setInterval(() => { if (bot.s && bot.s.phase === 'play') bot.act({ n: 1 + Math.floor(Math.random() * 3) }); }, 100); },
};
