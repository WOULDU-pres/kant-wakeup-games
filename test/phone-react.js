// e2e helper (--phone-js): taps the real phone page like a person, ~190–350 ms after green, sometimes too early,
// and sometimes on red in the judgment round. Evaluated once per round; installs itself only once.
(() => {
  if (window.__rxTapper) return;
  window.__rxTapper = true;
  let last = '';
  const tap = () => {
    const b = document.querySelector('.rxp');
    if (b) b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true }));
  };
  const loop = () => {
    const b = document.querySelector('.rxp');
    const key = b ? b.dataset.st + ':' + b.dataset.j : '';
    if (key !== last) {
      last = key;
      const st = b && b.dataset.st;
      if (st === 'go') setTimeout(tap, 190 + Math.random() * 160);
      if (st === 'stop' && Math.random() < 0.3) setTimeout(tap, 260);
      if (st === 'wait' && Math.random() < 0.08) setTimeout(tap, 400 + Math.random() * 600);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
})();
