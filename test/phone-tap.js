// e2e --phone-js for tap: the real phone page taps the button about 7 times a second, alternating two fingers.
(() => {
  if (window.__tapSim) clearInterval(window.__tapSim);
  let k = 0;
  window.__tapSim = setInterval(() => {
    const s = window.__ctx && window.__ctx.state();
    if (!s || s.phase !== 'play') { if (s && (s.phase === 'result' || s.phase === 'final')) clearInterval(window.__tapSim); return; }
    const b = document.querySelector('.tp-btn');
    if (!b) return;
    const r = b.getBoundingClientRect();
    const id = 10 + (k % 2);
    const opt = { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: id === 10,
      clientX: r.left + r.width * (0.3 + 0.4 * Math.random()), clientY: r.top + r.height * (0.3 + 0.4 * Math.random()) };
    b.dispatchEvent(new PointerEvent('pointerdown', opt));
    b.dispatchEvent(new PointerEvent('pointerup', opt));
    k++;
  }, 140);
})();
