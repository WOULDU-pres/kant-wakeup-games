// Load test against a running server (local or deployed): one fake big screen + N bot phones play one tap round.
//   node test/loadtest.mjs https://kant-wakeup-games.onrender.com [n=20] [game=tap]
// Reports: ping round trip (ms), state messages per second per client, gaps between server ticks (ms).
import WebSocket from 'ws';

const base = (process.argv[2] || 'http://localhost:8820').replace(/\/$/, '');
const N = Number(process.argv[3] || 20);
const game = process.argv[4] || 'tap';
const wsUrl = base.replace(/^http/, 'ws') + '/ws';

const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
const now = () => Date.now();

function open() {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl);
    ws.once('open', () => res(ws));
    ws.once('error', rej);
  });
}
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

const t0 = now();
const screen = await open();
console.log(`연결 ${now() - t0}ms: ${wsUrl}`);
let code = null, phase = null;
const scrStates = [];
screen.on('message', (d) => {
  const m = JSON.parse(d);
  if (m.t === 'welcome') code = m.code;
  if (m.t === 'state') { phase = m.s.phase; scrStates.push({ at: now(), srv: m.s.now }); }
});
send(screen, { t: 'hello', role: 'screen', game, teams: 4 });
while (!code) await new Promise(r => setTimeout(r, 50));
console.log('방', code);

const bots = [];
for (let i = 0; i < N; i++) {
  const ws = await open();
  const b = { ws, rtts: [], states: [], pid: 'load' + i + Math.random().toString(36).slice(2, 8) };
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.t === 'pong') b.rtts.push(now() - m.c);
    if (m.t === 'welcome' && !m.you) send(ws, { t: 'join', team: (i % 4) + 1, name: '부하' + i, pid: b.pid });
    if (m.t === 'state') b.states.push(now());
  });
  send(ws, { t: 'hello', role: 'player', code, pid: b.pid });
  bots.push(b);
}
await new Promise(r => setTimeout(r, 1500));

// pings every 500 ms, taps ~7 Hz in batches every 100 ms during play
const pingIv = setInterval(() => { for (const b of bots) send(b.ws, { t: 'ping', c: now() }); }, 500);
const tapIv = setInterval(() => {
  if (phase !== 'play') return;
  const t = now();
  for (const b of bots) send(b.ws, { t: 'act', n: 1, ts: [t - 30] });
}, 140);

send(screen, { t: 'ctl', cmd: 'next' });               // lobby → intro (practice)
await new Promise(r => setTimeout(r, 800));
send(screen, { t: 'ctl', cmd: 'next' });               // intro → count
const playStart = now();
while (phase !== 'result' && now() - playStart < 30000) await new Promise(r => setTimeout(r, 100));
const playEnd = now();
clearInterval(pingIv); clearInterval(tapIv);

const rtts = bots.flatMap(b => b.rtts);
const rate = bots.map(b => b.states.filter(t => t >= playStart && t <= playEnd).length / ((playEnd - playStart) / 1000));
const gaps = [];
for (let i = 1; i < scrStates.length; i++) if (scrStates[i].at >= playStart) gaps.push(scrStates[i].srv - scrStates[i - 1].srv);
console.log(`참가자 ${N}명, 라운드 ${(playEnd - playStart) / 1000}s, 결과 단계 도달: ${phase === 'result'}`);
console.log(`왕복 지연 ms: 중앙 ${pct(rtts, 0.5)}, 95% ${pct(rtts, 0.95)}, 최대 ${Math.max(...rtts)}`);
console.log(`상태 수신 초당: 최소 ${Math.min(...rate).toFixed(1)}, 평균 ${(rate.reduce((a, b) => a + b, 0) / rate.length).toFixed(1)} (서버 목표 20)`);
console.log(`서버 틱 간격 ms: 중앙 ${pct(gaps, 0.5)}, 95% ${pct(gaps, 0.95)}, 최대 ${Math.max(...gaps)} (목표 50)`);
for (const b of bots) b.ws.close();
screen.close();
process.exit(0);
