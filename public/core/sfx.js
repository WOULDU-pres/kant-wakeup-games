// Big-screen sounds through Web Audio. Files: /assets/sfx/<name>.mp3 (list in sfx.json if present).
//   await sfx.load();  sfx.play('go');  sfx.at('beat-strong', perfTimeMs)  // heard at that performance.now() time
// sfx.at subtracts the speaker output latency (AudioContext.getOutputTimestamp, else outputLatency + baseLatency)
// and the silent lead-in of the file (first sample over 10% of the peak), so the sound is HEARD at perfMs.
// sfx.atRaw(name, perfMs) starts the buffer at perfMs without those corrections.
const NAMES = ['join', 'count', 'go', 'end', 'reveal', 'win', 'point', 'whoosh', 'charge', 'wake',
  'beat-strong', 'beat-weak', 'heart', 'sync', 'miss', 'ready', 'green', 'false'];

class Sfx {
  constructor() { this.buf = {}; this.gain = {}; this.onset = {}; this.ctx = null; this.muted = false; this.vol = 0.9; }
  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.vol;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }
  async load() {
    this.ensure();
    let meta = {};
    try { meta = await (await fetch('/assets/sfx/sfx.json', { cache: 'no-cache' })).json(); } catch {}
    const names = new Set([...NAMES, ...Object.keys(meta)]);
    await Promise.all([...names].map(async (n) => {
      const file = (meta[n] && meta[n].file) || `${n}.mp3`;
      this.gain[n] = (meta[n] && meta[n].gain) || 1;
      try {
        const r = await fetch('/assets/sfx/' + file, { cache: 'no-cache' });
        if (!r.ok) return;
        this.buf[n] = await this.ctx.decodeAudioData(await r.arrayBuffer());
      } catch {}
    }));
  }
  has(n) { return !!this.buf[n]; }
  // silent lead-in of a file in ms (first sample reaching 10% of the peak), at most 80 ms
  onsetMs(n) {
    if (this.onset[n] != null) return this.onset[n];
    const b = this.buf[n];
    if (!b) return 0;
    const x = b.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
    let i0 = 0;
    while (i0 < x.length && Math.abs(x[i0]) < peak * 0.1) i0++;
    return (this.onset[n] = Math.min(80, (i0 / b.sampleRate) * 1000));
  }
  // AudioContext time (s) at which a buffer must start so that it comes out of the speaker at perfMs
  _heardWhen(perfMs) {
    const a = this.ensure();
    const ts = a.getOutputTimestamp ? a.getOutputTimestamp() : null;
    if (ts && ts.performanceTime > 0 && a.state === 'running') return ts.contextTime + (perfMs - ts.performanceTime) / 1000;
    return a.currentTime + (perfMs - performance.now()) / 1000 - ((a.outputLatency || 0) + (a.baseLatency || 0));
  }
  // when: AudioContext time (s); 0 = now
  _start(n, when = 0, vol = 1, rate = 1) {
    if (this.muted || !this.buf[n]) return;
    const ctx = this.ensure();
    const src = ctx.createBufferSource();
    src.buffer = this.buf[n];
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = vol * (this.gain[n] || 1);
    src.connect(g).connect(this.master);
    src.start(Math.max(when || 0, 0));
  }
  play(n, vol = 1, rate = 1) { this._start(n, 0, vol, rate); }
  // heard at a performance.now() timestamp (ms)
  at(n, perfMs, vol = 1, rate = 1) {
    const a = this.ensure();
    const when = this._heardWhen(perfMs - this.onsetMs(n) / rate);
    this._start(n, Math.max(a.currentTime, when), vol, rate);
  }
  // starts at a performance.now() timestamp without output-latency or lead-in correction
  atRaw(n, perfMs, vol = 1, rate = 1) {
    const ctx = this.ensure();
    const when = ctx.currentTime + Math.max(0, (perfMs - performance.now()) / 1000);
    this._start(n, when, vol, rate);
  }
  setVolume(v) { this.vol = v; if (this.master) this.master.gain.value = v; }
  toggle() { this.muted = !this.muted; return this.muted; }
}

export const sfx = new Sfx();
