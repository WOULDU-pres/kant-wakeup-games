// KANT 아침 잠깨기 게임 서버: static files + WebSocket rooms.
//   node server.mjs                 → http://localhost:8820
//   PORT=8820 PUBLIC_URL=https://… node server.mjs   (PUBLIC_URL: address phones use, shown under the QR)
//   ADMIN_PASSWORD=… turns on /admin (which games the first page shows); without it /admin is off
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import * as F from './lib/flow.mjs';
import { makeVisibility, makeAuth, SCHEDULE } from './lib/visibility.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 8820);
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const TEAMS = JSON.parse(fs.readFileSync(path.join(PUB, 'core/teams.json'), 'utf8'));
const TICK_MS = 50;
const VIS = makeVisibility(ROOT);
const AUTH = makeAuth(process.env.ADMIN_PASSWORD);

// ---------- games ----------
const GAMES = {};
for (const f of fs.readdirSync(path.join(ROOT, 'games'))) {
  if (!f.endsWith('.mjs') || f.startsWith('_')) continue;
  if (f === 'demo.mjs' && !process.env.DEMO) continue;
  const mod = (await import(pathToFileURL(path.join(ROOT, 'games', f)).href)).default;
  GAMES[mod.id] = mod;
}

// ---------- rooms ----------
const rooms = new Map();

class Room {
  constructor(code, game, nTeams) {
    this.code = code;
    this.game = game;
    this.nTeams = nTeams;
    this.players = new Map();   // pid → { pid, name, team, ws, on, joinedAt }
    this.screens = new Set();
    this.flow = F.makeFlow();
    this.g = game.create(this);
    this.touched = Date.now();
  }
  teamIds() { return TEAMS.slice(0, this.nTeams).map(t => t.id); }
  members(team) { return [...this.players.values()].filter(p => p.team === team); }
  roster() { return [...this.players.values()].map(p => ({ pid: p.pid, name: p.name, team: p.team, on: p.on })); }
  toScreens(msg) { const s = JSON.stringify(msg); for (const ws of this.screens) send(ws, s); }
  toPlayers(msg) { const s = JSON.stringify(msg); for (const p of this.players.values()) if (p.ws) send(p.ws, s); }
  toPlayer(p, msg) { if (p.ws) send(p.ws, JSON.stringify(msg)); }
  // one-shot event for animations/sounds: screens always, players optionally
  event(kind, data = {}, toPlayersToo = false) {
    const m = { t: 'ev', kind, ...data, now: Date.now() };
    this.toScreens(m);
    if (toPlayersToo) this.toPlayers(m);
  }
  pushRoster() { this.toScreens({ t: 'roster', roster: this.roster() }); }
  base() {
    const f = this.flow;
    return { phase: f.phase, round: F.roundInfo(this), startAt: f.startAt, endAt: f.endAt, now: Date.now() };
  }
  broadcast() {
    const f = this.flow;
    const base = this.base();
    const scr = { ...base, nTeams: this.nTeams, standings: F.standings(this), result: f.results[f.ri] || null, results: f.results, g: this.game.viewScreen(this) };
    this.toScreens({ t: 'state', s: scr });
    const standings = scr.standings;
    for (const p of this.players.values()) {
      if (!p.ws) continue;
      const res = f.results[f.ri];
      const st = { ...base, team: p.team, result: res ? { rows: res.rows } : null, standings, g: this.game.viewPlayer(this, p) };
      this.toPlayer(p, { t: 'state', s: st });
    }
  }
}

function send(ws, s) { if (ws.readyState === 1) ws.send(s); }

function newCode() {
  for (let i = 0; i < 1000; i++) {
    const c = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(c)) return c;
  }
  throw new Error('no room code');
}

function cleanName(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 10);
}

// ---------- http ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

const byDay = (a, b) => (SCHEDULE[a.id] || '9').localeCompare(SCHEDULE[b.id] || '9');
const gameInfo = (g) => ({ id: g.id, title: g.title, sub: g.sub || '', rounds: g.rounds.map(r => r.title) });
function json(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 10000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}
// /api/admin  GET: every game with its switch.  POST { on: { tap: true, … } }: save switches.  POST { reset: true }: back to the date table.
// The password comes in the x-admin-password header.
async function admin(req, res) {
  const ip = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const r = AUTH.check(ip, req.headers['x-admin-password']);
  if (r === 'off') return json(res, 503, { error: 'off' });
  if (r === 'locked') return json(res, 429, { error: 'locked' });
  if (r === 'bad' || r === 'none') return json(res, 401, { error: r });
  if (req.method === 'POST') {
    const b = await readBody(req);
    if (b.reset) VIS.clear();
    else if (b.on && typeof b.on === 'object') VIS.set(Object.fromEntries(Object.keys(GAMES).map(id => [id, !!b.on[id]])));
    else return json(res, 400, { error: 'body' });
  } else if (req.method !== 'GET') return json(res, 405, { error: 'method' });
  const on = VIS.state(Object.keys(GAMES));
  return json(res, 200, {
    source: VIS.source(), savedAt: VIS.savedAt(),
    games: Object.values(GAMES).sort(byDay)
      .map(g => ({ ...gameInfo(g), day: SCHEDULE[g.id] || null, on: on[g.id] })),
  });
}

function serveFile(res, file) {
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) return serveFile(res, path.join(file, 'index.html'));
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('없는 주소입니다'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let p = decodeURIComponent(u.pathname);
  if (p === '/') return serveFile(res, path.join(PUB, 'index.html'));
  if (/^\/\d{4}\/?$/.test(p)) return serveFile(res, path.join(PUB, 'play.html'));
  if (/^\/screen\/[a-z0-9-]+\/?$/.test(p)) return serveFile(res, path.join(PUB, 'screen.html'));
  if (p === '/qr.svg') {
    const d = u.searchParams.get('d') || '';
    try {
      const svg = await QRCode.toString(d, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0B1230', light: '#FFFFFF' } });
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-cache' });
      return res.end(svg);
    } catch { res.writeHead(400); return res.end(); }
  }
  if (p === '/admin' || p === '/admin/') return serveFile(res, path.join(PUB, 'admin.html'));
  if (p === '/api/games') {
    // only the games switched on for the first page (all of them with a correct admin password)
    const on = VIS.state(Object.keys(GAMES));
    return json(res, 200, Object.values(GAMES).filter(g => on[g.id]).sort(byDay).map(gameInfo));
  }
  if (p === '/api/admin') return admin(req, res);
  if (p === '/api/config') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ publicUrl: PUBLIC_URL }));
  }
  const file = path.normalize(path.join(PUB, p));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  serveFile(res, file);
});

// ---------- websocket ----------
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.meta = { role: null, room: null, pid: null };
  ws.on('message', (buf) => {
    let m; try { m = JSON.parse(buf); } catch { return; }
    try { handle(ws, m); } catch (e) { console.error('handle error', e); }
  });
  ws.on('close', () => {
    const { role, room, pid } = ws.meta;
    if (!room) return;
    if (role === 'screen') room.screens.delete(ws);
    if (role === 'player') {
      const p = room.players.get(pid);
      if (p && p.ws === ws) { p.ws = null; p.on = false; room.pushRoster(); }
    }
  });
});

function handle(ws, m) {
  if (m.t === 'ping') return send(ws, JSON.stringify({ t: 'pong', c: m.c, s: Date.now() }));

  if (m.t === 'hello' && m.role === 'screen') {
    const game = GAMES[m.game];
    if (!game) return send(ws, JSON.stringify({ t: 'err', msg: '없는 게임입니다: ' + m.game }));
    let room = m.code && rooms.get(String(m.code));
    if (!room || room.game.id !== game.id) {
      const n = Math.max(2, Math.min(TEAMS.length, Number(m.teams) || 4));
      room = new Room(newCode(), game, n);
      rooms.set(room.code, room);
      console.log(`room ${room.code} (${game.id}, ${n} teams)`);
    }
    ws.meta = { role: 'screen', room, pid: null };
    room.screens.add(ws);
    room.touched = Date.now();
    send(ws, JSON.stringify({ t: 'welcome', role: 'screen', code: room.code, game: game.id, title: game.title, nTeams: room.nTeams, publicUrl: PUBLIC_URL, roster: room.roster() }));
    return;
  }

  if (m.t === 'hello' && m.role === 'player') {
    const room = rooms.get(String(m.code));
    if (!room) return send(ws, JSON.stringify({ t: 'err', code: 'noroom', msg: '방을 찾지 못했습니다. 화면의 QR을 다시 찍어 주세요.' }));
    const p = m.pid && room.players.get(m.pid);
    ws.meta = { role: 'player', room, pid: p ? p.pid : null };
    if (p) {
      if (p.ws && p.ws !== ws) try { p.ws.close(); } catch {}
      p.ws = ws; p.on = true;
      room.pushRoster();
    }
    send(ws, JSON.stringify({ t: 'welcome', role: 'player', code: room.code, game: room.game.id, title: room.game.title, nTeams: room.nTeams, you: p ? { pid: p.pid, name: p.name, team: p.team } : null, phase: room.flow.phase }));
    return;
  }

  const { role, room } = ws.meta;
  if (!room) return;
  room.touched = Date.now();

  if (role === 'player') {
    if (m.t === 'join') {
      const team = Number(m.team);
      if (!room.teamIds().includes(team)) return send(ws, JSON.stringify({ t: 'err', msg: '팀을 다시 골라 주세요.' }));
      const pid = (typeof m.pid === 'string' && m.pid.length >= 8 && m.pid.length <= 40) ? m.pid : Math.random().toString(36).slice(2, 12);
      let p = room.players.get(pid);
      const name = cleanName(m.name) || `참가자${room.players.size + 1}`;
      const isNew = !p;
      if (!p) { p = { pid, joinedAt: Date.now() }; room.players.set(pid, p); }
      p.name = name; p.team = team; p.ws = ws; p.on = true;
      ws.meta.pid = pid;
      if (room.game.playerJoined) room.game.playerJoined(room, p);
      send(ws, JSON.stringify({ t: 'joined', you: { pid, name, team } }));
      room.pushRoster();
      room.event('join', { pid, name, team, isNew });
      return;
    }
    const p = room.players.get(ws.meta.pid);
    if (!p) return;
    if (m.t === 'leave') {
      room.players.delete(p.pid);
      ws.meta.pid = null;
      room.pushRoster();
      send(ws, JSON.stringify({ t: 'left' }));
      return;
    }
    if (m.t === 'act') room.game.action(room, p, m);
    return;
  }

  if (role === 'screen' && m.t === 'ctl') {
    const cmd = m.cmd;
    if (cmd === 'next') F.nextStep(room);
    else if (cmd === 'redo') F.redo(room);
    else if (cmd === 'back') F.back(room);
    else if (cmd === 'reset') F.reset(room);
    else if (cmd === 'round') F.goRound(room, Number(m.arg));
    else if (cmd === 'kick') { room.players.delete(m.arg); room.pushRoster(); }
    else if (cmd === 'teams' && room.flow.phase === 'lobby') {
      room.nTeams = Math.max(2, Math.min(TEAMS.length, Number(m.arg) || 4));
      for (const p of room.players.values()) if (p.team > room.nTeams) p.team = room.nTeams;
      room.toScreens({ t: 'teams', nTeams: room.nTeams });
      room.toPlayers({ t: 'teams', nTeams: room.nTeams });
      room.pushRoster();
    }
    else if (room.game.control) room.game.control(room, cmd, m.arg);
    room.broadcast();
    return;
  }
}

// ---------- loop ----------
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.touched > 6 * 3600e3 && room.screens.size === 0) { rooms.delete(code); continue; }
    if (room.screens.size === 0 && room.players.size === 0) continue;
    F.flowTick(room, now);
    room.broadcast();
  }
}, TICK_MS);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`잠깨기 게임 서버: http://localhost:${PORT}  (게임: ${Object.keys(GAMES).join(', ') || '없음'})`);
  if (PUBLIC_URL) console.log(`휴대폰 주소: ${PUBLIC_URL}`);
});
