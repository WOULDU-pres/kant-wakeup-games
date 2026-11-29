/* Motion kit shared by every slide part: K.ripple, K.comet, K.fly ... (see each function's comment). */
(function () {
  var NS = 'http://www.w3.org/2000/svg';
  var HUMAN = '#ff385c', HUMAN_S = '#fff0f3', AGENT = '#2a78d6', AGENT_S = '#e6f0fb', LINE = '#dddddd', OK = '#2b8a3e', BAD = '#e03131';
  var KO = '가나다라마바사아자차카타파하';
  var P = [[220, 75], [345, 200], [220, 325], [95, 200]];

  function el(parent, tag, attrs) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    parent.appendChild(e);
    return e;
  }
  // expanding ring that fades out
  function ripple(tl, fx, x, y, color, t, o) {
    o = o || {};
    var c = el(fx, 'circle', { cx: x, cy: y, r: o.r0 || 12, fill: 'none', stroke: color, 'stroke-width': o.w || 3, opacity: 0 });
    tl.set(c, { opacity: o.a || 0.9, attr: { r: o.r0 || 12 } }, t)
      .to(c, { attr: { r: o.r1 || 48 }, opacity: 0, duration: o.d || 0.75, ease: 'power2.out' }, t);
  }
  // small chip that flies between points
  function chip(fx, label, fill, stroke, color, w) {
    var g = el(fx, 'g', { opacity: 0 });
    el(g, 'rect', { x: -(w || 40) / 2, y: -13, width: w || 40, height: 26, rx: 8, fill: fill, stroke: stroke, 'stroke-width': 1.6 });
    var t = el(g, 'text', { 'text-anchor': 'middle', y: 5, 'font-size': 13, 'font-weight': 800, fill: color });
    t.textContent = label;
    return g;
  }
  function fly(tl, g, pts, t, d, o) {
    o = o || {};
    tl.set(g, { opacity: 1, x: pts[0][0], y: pts[0][1], scale: o.s0 || 0.6, transformOrigin: '50% 50%' }, t)
      .to(g, { scale: 1, duration: 0.2, ease: 'back.out(3)' }, t)
      .to(g, { motionPath: { path: pts.slice(1).map(function (p) { return { x: p[0], y: p[1] }; }), curviness: o.curv || 1.25 }, duration: d, ease: o.ease || 'power2.inOut' }, t + 0.05);
    if (!o.keep) tl.to(g, { opacity: 0, scale: 0.5, duration: 0.2 }, t + 0.05 + d);
  }
  function bump(tl, target, t, s) {
    tl.to(target, { scale: s || 1.12, duration: 0.12, yoyo: true, repeat: 1, transformOrigin: '50% 50%', ease: 'power2.out' }, t);
  }
  // shake that settles back (CustomWiggle)
  function shake(tl, target, t, amp, d) {
    tl.to(target, { x: '+=' + (amp || 5), duration: d || 0.5, ease: 'deckShake' }, t);
  }
  // spark burst (Physics2D)
  function sparks(tl, fx, x, y, color, t, n) {
    for (var i = 0; i < (n || 12); i++) {
      var c = el(fx, 'circle', { cx: x, cy: y, r: 2 + (i % 3), fill: color, opacity: 0 });
      tl.set(c, { opacity: 1, x: 0, y: 0 }, t)
        .to(c, { physics2D: { velocity: 140 + (i * 37) % 160, angle: (i * 360 / (n || 12)) + (i % 2 ? 12 : -8), gravity: 420 }, opacity: 0, duration: 0.9, ease: 'none' }, t);
    }
  }
  function circleD(cx, cy, r) {
    return 'M' + cx + ',' + (cy - r) + ' A' + r + ',' + r + ' 0 1 1 ' + cx + ',' + (cy + r) + ' A' + r + ',' + r + ' 0 1 1 ' + cx + ',' + (cy - r) + ' Z';
  }
  function rrectD(cx, cy, w, h, r) {
    var x = cx - w / 2, y = cy - h / 2;
    return 'M' + (x + r) + ',' + y + ' H' + (x + w - r) + ' A' + r + ',' + r + ' 0 0 1 ' + (x + w) + ',' + (y + r) + ' V' + (y + h - r) + ' A' + r + ',' + r + ' 0 0 1 ' + (x + w - r) + ',' + (y + h) +
      ' H' + (x + r) + ' A' + r + ',' + r + ' 0 0 1 ' + x + ',' + (y + h - r) + ' V' + (y + r) + ' A' + r + ',' + r + ' 0 0 1 ' + (x + r) + ',' + y + ' Z';
  }
  function flash(tl, box, t, fill, stroke) {
    tl.to(box, { fill: fill, stroke: stroke, strokeWidth: 3, duration: 0.12, ease: 'none' }, t)
      .to(box, { fill: '#ffffff', stroke: LINE, strokeWidth: 1.5, duration: 0.55 }, t + 0.3);
  }
  // spoke "beam": shoots out from the hub, glows, settles
  function beam(tl, spoke, t, glow) {
    tl.fromTo(spoke, { drawSVG: '0%' }, { drawSVG: '100%', duration: 0.22, ease: 'power2.out', immediateRender: false }, t)
      .set(spoke, { attr: { filter: glow }, strokeWidth: 6 }, t)
      .to(spoke, { strokeWidth: 3, duration: 0.45 }, t + 0.22)
      .set(spoke, { attr: { filter: 'none' } }, t + 0.7);
  }
  // comet: glowing head + tail running along a path, driven by one progress value (percent; 100 per lap)
  function comet(fx, path, color, glow) {
    var raw = MotionPathPlugin.getRawPath(path);
    MotionPathPlugin.cacheRawPathMeasurements(raw);
    var tail = el(fx, 'path', { d: path.getAttribute('d'), fill: 'none', stroke: color, 'stroke-width': 7, 'stroke-linecap': 'round', opacity: 0, filter: glow });
    var head = el(fx, 'circle', { r: 8, fill: color, opacity: 0, filter: glow });
    var pr = { p: 0 };
    function draw(L) {
      var pp = ((pr.p % 100) + 100) % 100;
      if (pr.p > 0 && pp === 0) pp = 100;
      var pt = MotionPathPlugin.getPositionOnPath(raw, pp / 100);
      head.setAttribute('cx', pt.x); head.setAttribute('cy', pt.y);
      gsap.set(tail, { drawSVG: Math.max(0, pp - L) + '% ' + pp + '%' });
    }
    return {
      show: function (tl, t, p) { tl.set(pr, { p: p || 0 }, t).call(function () { draw(1); }, null, t).set([tail, head], { opacity: 1 }, t); },
      move: function (tl, a, b, d, t, L) {
        tl.fromTo(pr, { p: a }, { p: b, duration: d, ease: 'sine.inOut', immediateRender: false, onUpdate: function () { draw(L); } }, t);
      },
      hide: function (tl, t) { tl.to([tail, head], { opacity: 0, duration: 0.35 }, t); }
    };
  }
  function tailFor(d) { return Math.min(34, 7 + 4.5 / d); }
  window.K = { NS: NS, HUMAN: HUMAN, HUMAN_S: HUMAN_S, AGENT: AGENT, AGENT_S: AGENT_S, LINE: LINE, OK: OK, BAD: BAD, KO: KO, P: P, el: el, ripple: ripple, chip: chip, fly: fly, bump: bump, shake: shake, sparks: sparks, circleD: circleD, rrectD: rrectD, flash: flash, beam: beam, comet: comet, tailFor: tailFor };
  // Register the plugins and the two named eases the kit uses. Safe to call more than once; a host that already
  // registered them (the html-hwjoo deck's motion.js) does not need to call it.
  window.K.setup = function () {
    var names = ['DrawSVGPlugin', 'MotionPathPlugin', 'MorphSVGPlugin', 'SplitText', 'ScrambleTextPlugin', 'CustomEase', 'CustomWiggle', 'CustomBounce', 'Physics2DPlugin', 'Flip'];
    var have = names.map(function (n) { return window[n]; }).filter(Boolean);
    gsap.registerPlugin.apply(gsap, have);
    if (window.CustomWiggle) CustomWiggle.create('deckShake', { wiggles: 7, type: 'easeOut' });
    if (window.CustomBounce) CustomBounce.create('deckBounce', { strength: 0.55, squash: 2, squashID: 'deckBounce-squash' });
  };
})();
