// e2e.py --phone-js 용: 실제 폰 페이지에서 박자마다 pointerdown을 낸다(±60ms 흔들림, 안내가 꺼진 뒤 조금씩 늦게).
(() => {
  const ctx = window.__ctx, S = ctx && ctx.state();
  if (!S || !S.g || !S.g.c) return 'no state';
  if (window.__beatPlan === S.startAt) return 'planned';
  window.__beatPlan = S.startAt;
  const c = S.g.c, T0 = S.startAt + c.lead;
  let push = 0;
  for (let k = 0; k < c.n; k++) {
    if (k >= c.guide) push += 35;
    const d = (Math.random() - 0.5) * 120 + push;
    const wait = ctx.perfAt(T0 + k * c.P + d) - performance.now();
    if (wait < 0) continue;
    setTimeout(() => {
      const el = document.querySelector('.bp');
      if (el) el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch' }));
    }, wait);
  }
  return 'ok';
})();
