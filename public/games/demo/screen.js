export default {
  meta: { title: '시험용 게임', sub: '코어 동작 확인용' },
  mountPlay(el, ctx) {
    const box = ctx.el('div'); box.style.cssText = 'position:absolute;inset:180px 80px 80px;display:grid;gap:24px;grid-template-columns:repeat(' + ctx.teams().length + ',1fr)';
    for (const t of ctx.teams()) { const c = ctx.teamVars(ctx.el('div', 'tcol'), t); c.innerHTML = `<div class="tname">${t.name}</div><div class="num" style="font-size:120px;font-weight:900" data-t="${t.id}">0</div>`; box.append(c); }
    el.append(box);
  },
  updatePlay(s) { for (const [t, v] of Object.entries(s.g.teamTaps || {})) { const e = document.querySelector(`[data-t="${t}"]`); if (e) e.textContent = v; } },
};
