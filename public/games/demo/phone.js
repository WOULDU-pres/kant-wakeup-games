export default {
  mountPlay(el, ctx) {
    const b = ctx.el('button', 'bigbtn', '누르기'); b.style.cssText = 'position:absolute;inset:40px;width:auto;margin:0;font-size:40px';
    let n = 0; b.addEventListener('pointerdown', () => { n++; });
    this.iv = setInterval(() => { if (n) { ctx.act({ n }); n = 0; } }, 100);
    this.mine = ctx.el('div', 'big num'); this.mine.style.cssText = 'position:absolute;left:0;right:0;bottom:8px;text-align:center';
    el.append(b, this.mine);
  },
  updatePlay(s) { if (this.mine) this.mine.textContent = `내 기록 ${s.g.mine}`; },
  unmountPlay() { clearInterval(this.iv); },
};
