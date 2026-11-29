// WebSocket client with auto-reconnect and server clock sync.
//   const net = new Net({ onOpen, onMsg });  net.send({...});  net.serverNow()  // ms, server clock
export class Net {
  constructor({ onOpen, onMsg, onStatus } = {}) {
    this.onOpen = onOpen; this.onMsg = onMsg; this.onStatus = onStatus;
    this.samples = [];      // {rtt, off}
    this.offset = 0;        // serverTime ≈ Date.now() + offset
    this.rtt = 0;
    this.retry = 0;
    this.connect();
    setInterval(() => this.ping(), 2000);
  }
  url() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }
  connect() {
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.onStatus && this.onStatus(true);
      // quick burst of pings for an initial offset
      for (let i = 0; i < 5; i++) setTimeout(() => this.ping(), i * 120);
      this.onOpen && this.onOpen();
    };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') return this.gotPong(m);
      this.onMsg && this.onMsg(m);
    };
    ws.onclose = () => {
      this.onStatus && this.onStatus(false);
      const wait = Math.min(4000, 300 * 2 ** this.retry++);
      setTimeout(() => this.connect(), wait);
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  send(m) { if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(m)); return true; } return false; }
  ping() { this.send({ t: 'ping', c: Date.now() }); }
  gotPong(m) {
    const now = Date.now();
    const rtt = now - m.c;
    const off = m.s - (m.c + rtt / 2);
    this.samples.push({ rtt, off });
    if (this.samples.length > 12) this.samples.shift();
    // trust the lowest-RTT samples
    const best = this.samples.slice().sort((a, b) => a.rtt - b.rtt).slice(0, 4);
    this.offset = best.reduce((s, x) => s + x.off, 0) / best.length;
    this.rtt = best[0].rtt;
  }
  serverNow() { return Date.now() + this.offset; }
  // performance.now() value at which server time T happens (for precise scheduling)
  perfAt(T) { return performance.now() + (T - this.serverNow()); }
}
