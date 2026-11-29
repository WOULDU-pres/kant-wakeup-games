// Simulated phones. node test/bots.mjs <room> [n=20] [game] [--port 8820]
// Behaviour per game: test/bots/<game>.mjs default-exports { start(bot), state(bot, s), event(bot, ev) } (all optional).
import WebSocket from 'ws';
import fs from 'node:fs';
const args = process.argv.slice(2);
const room = args[0];
const N = Number(args[1] || 20);
const game = args[2] || 'demo';
const port = (args.includes('--port') && args[args.indexOf('--port') + 1]) || process.env.PORT || 8820;
const host = process.env.HOST || `ws://localhost:${port}/ws`;
const NAMES = ['민준', '서연', '도윤', '하은', '시우', '지유', '주원', '서윤', '하준', '지민', '은우', '수아', '유준', '채원', '정우', '지아', '건우', '다은', '우진', '예린', '선우', '소율', '현우', '윤서'];
let B = {};
const bf = new URL(`./bots/${game}.mjs`, import.meta.url);
if (fs.existsSync(bf)) B = (await import(bf.href)).default;
const nTeams = Number(process.env.TEAMS || 4);
const bots = [];
for (let i = 0; i < N; i++) {
  const bot = { i, pid: 'bot' + String(i).padStart(6, '0') + Math.random().toString(36).slice(2, 6), name: NAMES[i % NAMES.length], team: (i % nTeams) + 1, offset: 0 };
  bot.send = (m) => { if (bot.ws.readyState === 1) bot.ws.send(JSON.stringify(m)); };
  bot.act = (m) => bot.send({ t: 'act', ...m });
  bot.serverNow = () => Date.now() + bot.offset;
  setTimeout(() => connect(bot), i * 120);
  bots.push(bot);
}
function connect(bot) {
  const ws = new WebSocket(host);
  bot.ws = ws;
  ws.on('open', () => { bot.send({ t: 'hello', role: 'player', code: room, pid: bot.pid }); for (let k = 0; k < 4; k++) setTimeout(() => bot.send({ t: 'ping', c: Date.now() }), k * 100); });
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.t === 'pong') { const rtt = Date.now() - m.c; bot.offset = m.s - (m.c + rtt / 2); return; }
    if (m.t === 'welcome' && !m.you) bot.send({ t: 'join', team: bot.team, name: bot.name, pid: bot.pid });
    if (m.t === 'joined' && B.start) B.start(bot);
    if (m.t === 'state') { bot.s = m.s; B.state && B.state(bot, m.s); }
    if (m.t === 'ev') B.event && B.event(bot, m);
    if (m.t === 'err') console.log('bot', bot.i, 'err', m.msg);
  });
  ws.on('close', () => setTimeout(() => connect(bot), 800));
}
console.log(`${N} bots → room ${room} (${game})`);
