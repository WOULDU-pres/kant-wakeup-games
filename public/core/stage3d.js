// 디자인 시스템 B의 three.js 무대. 셸 DOM 뒤에 캔버스를 두고 requestAnimationFrame으로 실제 시간에 맞춰 그린다.
// 짙은 바닥(빛 웅덩이와 광택 반사), 조마다 위에서 떨어지는 볼류메트릭 스포트라이트 원뿔, 바닥에서 피어오르는 빛 입자,
// 1위 공개 때 모든 조명이 한 조로 모이는 연출, 분위기(mood), 화면 전체 번쩍임, DOM 요소에만 거는 선택 블룸.
// 로봇은 DOM 이미지라 무대에 넣지 않는다. WebGL이 없으면 CSS 바탕(.stage의 radial-gradient)만 남고 함수는 아무 일도 하지 않는다.
//
//   const st = createStage(stageEl, { teamColor: id => '#E07A5F' });   // stageEl = #stage (1920×1080, CSS로 확대·축소된다)
//   st.spots([{ team, x, y, w }])      // 1920×1080 무대 좌표. x 조명 중심, y 빛이 떨어지는 바닥 높이, w 빛 웅덩이 너비. []이면 모두 끔
//   st.level(team, v)                  // 0~1. 잠든 로봇 0.25, 깨어나면 1
//   st.pulse(team, k)                  // 짧게 번쩍, k 0~1
//   st.particles(team, rate)           // 초당 빛 입자 수, 0이면 멈춤
//   st.focus(team | null)              // 모든 조명을 한 조로 모은다 / 원래 자리로
//   st.mood('lobby'|'intro'|'play'|'result'|'final')
//   st.flash(cssColor, k)              // 무대와 화면이 한 번 빛난다
//   st.glow(el, { color, k, shape })   // 그 DOM 요소(숫자, 막대, 칸)만 블룸으로 빛나게 한다. 요소가 DOM에서 빠지면 저절로 풀린다
//   st.unglow(el)
//   st.mode() / st.onMode(cb) / st.cycleMode()   // 화질 단계 {name, label, auto}. cycleMode: 자동 → 높음 → 보통 → 낮음 → 가벼운 모드 → 자동
// 화질: 시작 1.5초 뒤부터 프레임 시간을 재서 느리면(중간값 20ms 초과, 상위 20%가 28ms 초과) 한 단계씩 낮춘다.
//   처음 14초는 1.2초마다, 그 뒤는 3초 창 두 번 연속 느릴 때만 낮춘다. 아주 빠르면(12ms 미만 15초) 한 단계 올린다.
//   단계마다 픽셀 비율, 안개·먼지 노이즈 octave, 블룸 해상도(낮음부터 끔), 빛 입자 양, 페이지 전체 backdrop-filter 블러 세기가 바뀐다.
//   createStage(el, { lite: true })이면 가벼운 모드로 고정해서 시작한다(셸은 큰 화면 URL의 ?lite=1을 넘긴다).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const W = 1920, H = 1080, MAXS = 8, CENTER = MAXS;           // 슬롯 0~7은 조 조명, 8은 가운데 조명(라운드 소개)
const LIGHT = new THREE.Color('#FFF3E2'), GOLDL = new THREE.Color('#FFE2AE');
const MOODS = {
  // top: 화면 위에서 이 높이(px)까지는 원뿔을 지운다. 제목과 머리글 위로 빛줄기가 지나가지 않게
  lobby:  { wall: 1.0,  cone: 1.0,  center: 0, warm: 0,   top: 0 },
  intro:  { wall: 0.72, cone: 0.35, center: 1, warm: 0,   top: 0 },
  play:   { wall: 0.9,  cone: 1.0,  center: 0, warm: 0,   top: 110 },
  result: { wall: 0.7,  cone: 1.0,  center: 0, warm: 0,   top: 300 },
  final:  { wall: 0.8,  cone: 1.0,  center: 0, warm: 0.5, top: 230 },
};
// 화질 단계. pr 픽셀 비율, oct 노이즈 octave(0이면 노이즈 없음), bloom 블룸 해상도(0이면 끔), part 빛 입자 비율, blur backdrop-filter 블러 배율
const TIERS = [
  { name: 'high', label: '화질 높음',   pr: 0.6,  oct: 3, bloom: 0.5,  part: 1,   blur: 1 },
  { name: 'mid',  label: '화질 보통',   pr: 0.5,  oct: 2, bloom: 0.35, part: 1,   blur: 1 },
  { name: 'low',  label: '화질 낮음',   pr: 0.4,  oct: 1, bloom: 0,    part: 0.6, blur: 0.5 },
  { name: 'lite', label: '가벼운 모드', pr: 0.33, oct: 0, bloom: 0,    part: 0.4, blur: 0.25 },
];
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

// 페이지의 모든 backdrop-filter 블러를 배율만큼 줄인다(코어와 게임 CSS 모두). 원래 값은 기억해 두었다가 1이면 되돌린다
const blurOrig = new Map();
let blurFactor = 1, blurWatch = false;
function eachBlurRule(list, fn) {
  for (const r of list) {
    if (r.cssRules && !(r instanceof CSSStyleRule)) { eachBlurRule(r.cssRules, fn); continue; }
    if (!(r instanceof CSSStyleRule)) continue;
    const v = r.style.getPropertyValue('backdrop-filter') || r.style.getPropertyValue('-webkit-backdrop-filter');
    if (blurOrig.has(r) || (v && v.includes('blur('))) fn(r, v);
  }
}
function applyBlur() {
  for (const sh of document.styleSheets) {
    let rules; try { rules = sh.cssRules; } catch { continue; }
    eachBlurRule(rules, (r, v) => {
      if (!blurOrig.has(r)) blurOrig.set(r, v);
      const o = blurOrig.get(r);
      const nv = blurFactor === 1 ? o : o.replace(/blur\(([\d.]+)px\)/g, (m, n) => `blur(${Math.max(2, Math.round(n * blurFactor))}px)`).replace(/saturate\([^)]*\)/g, blurFactor < 0.5 ? '' : '$&').trim() || 'none';
      r.style.setProperty('backdrop-filter', nv); r.style.setProperty('-webkit-backdrop-filter', nv);
    });
  }
}
export function setGlassBlur(f) {
  blurFactor = f;
  applyBlur();
  if (!blurWatch) {   // 나중에 붙는 게임 CSS에도 적용한다
    blurWatch = true;
    const hook = (n) => { if (n.tagName === 'LINK') n.addEventListener('load', applyBlur); else if (n.tagName === 'STYLE') applyBlur(); };
    document.querySelectorAll('link[rel="stylesheet"]').forEach(hook);
    new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(hook))).observe(document.head, { childList: true });
  }
}
const io3 = x => x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;

const NOISE = /* glsl */`
uniform int uOct;
float hash(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vnoise(vec3 x){ vec3 i=floor(x); vec3 f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ if(uOct<=0) return 0.5; float a=.5,s=0.,n=0.; for(int i=0;i<4;i++){ if(i>=uOct) break; s+=a*vnoise(p); n+=a; p=p*2.03+vec3(1.7,9.2,3.1); a*=.5; } return s/max(n,1e-3)*0.94; }
`;

function noop() {}
function domFlash(flashEl, color, k) {
  if (!flashEl) return;
  flashEl.style.background = `radial-gradient(120% 90% at 50% 45%, ${color} 0%, transparent 72%)`;
  flashEl.animate([{ opacity: clamp(k) * 0.42 }, { opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.2,.7,.3,1)' });
}

export function createStage(stageEl, opts = {}) {
  const fxEl = stageEl.querySelector('.fx');
  const flashEl = document.createElement('div'); flashEl.className = 'stage-flash';
  stageEl.insertBefore(flashEl, fxEl || null);

  // ---------- WebGL 무대 ----------
  const canvas = document.createElement('canvas'); canvas.className = 'stage3d';
  let renderer;
  try {
    // WebGL을 못 쓰는 브라우저에서 three.js가 콘솔 오류를 남기지 않게 먼저 확인한다
    const probe = document.createElement('canvas');
    if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) throw new Error('no webgl');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!renderer.getContext()) throw new Error('no webgl');
  } catch (e) {
    console.warn('stage3d: WebGL 없음, CSS 바탕으로 동작', e && e.message);
    if (opts.lite) setGlassBlur(0.25);
    const info = { name: 'nogl', label: opts.lite ? '무대 없음 · 가벼운 모드' : '무대 없음 · WebGL 없음', auto: false };
    return { spots: noop, level: noop, pulse: noop, particles: noop, focus: noop, mood: noop, flash: (c, k = 1) => domFlash(flashEl, c, k), glow: noop, unglow: noop, gl: false,
      mode: () => info, onMode: (cb) => cb(info), cycleMode: noop };
  }
  stageEl.insertBefore(canvas, stageEl.firstChild);
  stageEl.classList.add('gl');
  let tierI = opts.lite ? TIERS.length - 1 : 0, manual = !!opts.lite, quality = TIERS[tierI].pr;
  renderer.setPixelRatio(quality);
  renderer.setSize(W, H, false);
  renderer.setClearColor(0x15171c, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, W / H, 0.1, 200);
  camera.position.set(0, 4.2, 18); camera.lookAt(0, 2.2, 0); camera.updateMatrixWorld();
  const U = { uTime: { value: 0 }, uOct: { value: TIERS[tierI].oct }, uTop: { value: 0 }, uResY: { value: H * quality } };

  // 뒷벽: 가장자리 #15171C에서 무대 쪽 #22283B
  const wallMat = new THREE.ShaderMaterial({
    uniforms: { ...U, uLift: { value: 1 }, uFlash: { value: new THREE.Color(0, 0, 0) }, uWarm: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: NOISE + /* glsl */`
      uniform float uLift, uWarm, uTime; uniform vec3 uFlash; varying vec2 vUv;
      void main(){ vec2 p = vec2((vUv.x-0.5)*160.0, vUv.y*60.0);
        float g = exp(-p.x*p.x/(2.0*17.0*17.0)) * smoothstep(0.0, 6.0, p.y) * exp(-pow(p.y-9.0,2.0)/(2.0*12.0*12.0));
        vec3 edge = vec3(0.0075,0.0085,0.0116), st = mix(vec3(0.0160,0.0212,0.0440), vec3(0.040,0.030,0.020), uWarm);
        float n = fbm(vec3(p.x*0.05, p.y*0.04 - uTime*0.02, uTime*0.03));
        vec3 c = mix(edge, st, g*uLift*(0.85+0.3*n)) + uFlash*(0.25+0.75*g);
        gl_FragColor = vec4(c,1.0);
        #include <colorspace_fragment>
      }`,
  });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(160, 60), wallMat);
  wall.position.set(0, 30, -14); scene.add(wall);

  // 바닥: 짙은 면 + 빛 웅덩이 + 광택 반사 줄기 + 먼 쪽 안개
  const spotU = Array.from({ length: MAXS + 1 }, () => new THREE.Vector4(0, 0, 1, 0));
  const spotC = Array.from({ length: MAXS + 1 }, () => new THREE.Color());
  const floorMat = new THREE.ShaderMaterial({
    uniforms: { ...U, uSpot: { value: spotU }, uCol: { value: spotC }, uFlash: { value: new THREE.Color(0, 0, 0) }, uLift: { value: 1 } },
    vertexShader: `varying vec3 vW; void main(){ vec4 wp=modelMatrix*vec4(position,1.); vW=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: NOISE + /* glsl */`
      uniform vec4 uSpot[${MAXS + 1}]; uniform vec3 uCol[${MAXS + 1}]; uniform vec3 uFlash; uniform float uLift, uTime; varying vec3 vW;
      void main(){
        vec3 base = vec3(0.0105,0.0118,0.0160);
        vec3 c = base;
        for (int i=0;i<${MAXS + 1};i++){
          vec4 s = uSpot[i]; if (s.w <= 0.001) continue;
          vec2 d = vW.xz - s.xy; float r = s.z;
          float pool = exp(-(d.x*d.x/(r*r*0.42) + d.y*d.y/(r*r*0.30)));
          float dz = d.y; float streak = exp(-d.x*d.x/(2.0*(0.38*r)*(0.38*r))) * exp(-max(dz,0.0)/(2.2*r)) * step(0.0, dz);
          c += uCol[i] * s.w * (pool*0.30 + streak*0.035);
        }
        float n = fbm(vec3(vW.x*0.35+uTime*0.05, vW.z*0.5, uTime*0.04));
        c *= 0.9 + 0.2*n;
        c += uFlash * 0.35;
        float far = smoothstep(2.0, -13.0, vW.z);
        vec3 horizon = vec3(0.0075,0.0085,0.0116);   // 뒷벽 아래쪽 색과 같게 해서 바닥과 벽의 경계가 보이지 않게
        c = mix(c, horizon, far*0.85);
        gl_FragColor = vec4(c,1.0);
        #include <colorspace_fragment>
      }`,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(120, 60), floorMat);
  floor.rotation.x = -Math.PI / 2; floor.position.z = -10; scene.add(floor);

  // 원뿔(볼류메트릭 느낌): 열린 원기둥, 가장자리는 부드럽게, 속에는 먼지가 흐른다
  const coneGeo = new THREE.CylinderGeometry(0.05, 1, 1, 48, 16, true); coneGeo.translate(0, -0.5, 0);
  const coneVS = `varying float vH; varying vec3 vN; varying vec3 vV; varying vec3 vW;
    void main(){ vH = -position.y; vec4 wp = modelMatrix*vec4(position,1.); vW = wp.xyz; vec4 mv = viewMatrix*wp;
      vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`;
  const coneFS = NOISE + /* glsl */`
    uniform vec3 uColor; uniform float uLevel, uTime, uTop, uResY; varying float vH; varying vec3 vN; varying vec3 vV; varying vec3 vW;
    void main(){
      float sy = (1.0 - gl_FragCoord.y / uResY) * 1080.0;
      float topFade = smoothstep(uTop, uTop + 170.0, sy);
      float e = pow(abs(dot(normalize(vN), normalize(vV))), 1.7);
      float att = mix(1.0, 0.16, pow(vH, 0.7)) * smoothstep(0.0, 0.05, vH) * (1.0 - smoothstep(0.88, 1.0, vH));
      float n = fbm(vW*0.5 + vec3(0.0, -uTime*0.22, uTime*0.09));
      float a = uLevel * e * att * (0.45 + 0.75*n) * 0.40 * topFade;
      gl_FragColor = vec4(uColor*a, 1.0);
    }`;
  // 공중에 떨어진 빛(바닥이 아닌 높이를 겨눈 조명)
  const glowGeo = new THREE.PlaneGeometry(1, 1);
  const glowMatOf = () => new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color() }, uLevel: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uLevel; varying vec2 vUv; void main(){ float d=length(vUv-0.5)*2.0; float a=pow(1.0-smoothstep(0.0,1.0,d),1.8)*uLevel*0.22; gl_FragColor=vec4(uColor*a,1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });

  // 빛 입자: 바닥에서 피어올라 위로 흩어진다. 태어난 시각과 자리만 넘기고 위치는 셰이더가 계산한다
  const NP = 140;
  const partVS = /* glsl */`
    attribute vec4 aSeed; attribute float aBirth; attribute vec3 aStart; uniform float uTime, uRise, uScale; varying float vA;
    void main(){
      float age = uTime - aBirth; float life = 1.35 + aSeed.y*0.6; float u = age / life;
      vec3 p = aStart;
      float e = 1.0 - pow(1.0 - clamp(u,0.0,1.0), 1.6);
      float ang = aSeed.w*6.2831 + u*2.6;
      p += vec3(cos(ang)*0.25*aSeed.z, uRise*(0.6+0.6*aSeed.x)*e, sin(ang)*0.18*aSeed.z);
      vA = (u >= 0.0 && u < 1.0) ? smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.6, 1.0, u)) * (0.5 + 0.5*aSeed.z) : 0.0;
      vec4 mv = modelViewMatrix*vec4(p,1.);
      gl_PointSize = (7.0 + 10.0*aSeed.z) * (15.0 / -mv.z) * uScale;
      gl_Position = projectionMatrix*mv;
    }`;
  const partFS = `uniform vec3 uColor; varying float vA; void main(){ float d=length(gl_PointCoord-0.5); float a=smoothstep(0.5,0.05,d); a=a*a*(3.0-2.0*a); gl_FragColor=vec4(uColor*a*vA*1.1,1.0); }`;

  const slots = [];
  for (let i = 0; i <= MAXS; i++) {
    const cm = new THREE.ShaderMaterial({ uniforms: { ...U, uColor: { value: new THREE.Color() }, uLevel: { value: 0 } }, vertexShader: coneVS, fragmentShader: coneFS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const cone = new THREE.Mesh(coneGeo, cm); cone.visible = false; cone.frustumCulled = false; scene.add(cone);
    const glow = new THREE.Mesh(glowGeo, glowMatOf()); glow.visible = false; scene.add(glow);
    const pg = new THREE.BufferGeometry();
    const seeds = new Float32Array(NP * 4); let sd = 7 + i * 131;
    for (let j = 0; j < NP * 4; j++) { sd = (sd * 16807) % 2147483647; seeds[j] = sd / 2147483647; }
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NP * 3), 3));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    pg.setAttribute('aBirth', new THREE.BufferAttribute(new Float32Array(NP).fill(-99), 1));
    pg.setAttribute('aStart', new THREE.BufferAttribute(new Float32Array(NP * 3), 3));
    const pm = new THREE.ShaderMaterial({ uniforms: { uTime: U.uTime, uRise: { value: 2 }, uScale: { value: 1 }, uColor: { value: new THREE.Color() } },
      vertexShader: partVS, fragmentShader: partFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const pts = new THREE.Points(pg, pm); pts.frustumCulled = false; scene.add(pts);
    slots.push({ i, team: null, active: false, base: new THREE.Vector3(), floating: false, r: 1, level: 0, levelT: 0, pulse: 0,
      color: LIGHT.clone(), rate: 0, acc: 0, pi: 0, cone, glow, pts, seedRng: sd });
  }

  // ---------- 화면 좌표 → 무대 ----------
  const ray = new THREE.Raycaster();
  function worldOf(x, y) {
    ray.setFromCamera(new THREE.Vector2(x / W * 2 - 1, -(y / H * 2 - 1)), camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    let p = null, floating = false;
    if (d.y < -1e-4) { p = o.clone().addScaledVector(d, -o.y / d.y); }
    if (!p || p.z < -6) { p = o.clone().addScaledVector(d, (-4 - o.z) / d.z); floating = true; }
    return { p, floating };
  }
  function unitsPerPx(p) {
    const a = p.clone().project(camera), b = p.clone().add(new THREE.Vector3(1, 0, 0)).project(camera);
    return 1 / Math.max(1e-6, (b.x - a.x) / 2 * W);
  }
  const teamColor = (team) => {
    const tc = (opts.teamColor && opts.teamColor(team)) || '#FFF3E2';
    return LIGHT.clone().lerp(new THREE.Color(tc), 0.42);
  };

  // ---------- 상태 ----------
  let focusTeam = null, focusConv = 0, focusDir = 0, focusTarget = new THREE.Vector3(), focusR = 1, focusFloat = false;
  const moodCur = { ...MOODS.lobby }, moodT = { ...MOODS.lobby };
  let flashK = 0; const flashCol = new THREE.Color();
  setCenter();

  function setCenter() {   // 가운데 조명: 라운드 소개의 그림 패널 뒤
    const s = slots[CENTER], w = worldOf(1366, 960);
    s.base.copy(w.p); s.floating = w.floating; s.r = 300 / 2 * unitsPerPx(w.p); s.color = LIGHT.clone(); s.team = '__center';
  }

  const api = {
    gl: true,
    spots(list) {
      list = (list || []).slice(0, MAXS);
      const keep = new Map(slots.slice(0, MAXS).filter(s => s.active).map(s => [s.team, { level: s.level, levelT: s.levelT, rate: s.rate }]));
      for (let i = 0; i < MAXS; i++) {
        const s = slots[i], it = list[i];
        if (!it) { s.active = false; s.levelT = 0; s.rate = 0; continue; }
        const w = worldOf(it.x, it.y);
        const prev = keep.get(it.team);
        s.team = it.team; s.active = true; s.base.copy(w.p); s.floating = w.floating;
        s.r = Math.max(40, (it.w || 220)) / 2 * unitsPerPx(w.p);
        s.color = teamColor(it.team);
        if (prev) { s.level = prev.level; s.levelT = prev.levelT; s.rate = prev.rate; } else { s.level = 0; s.levelT = it.level != null ? it.level : 0.25; s.rate = 0; }
      }
      if (focusTeam != null && !slots.some(s => s.active && s.team === focusTeam)) { focusTeam = null; focusDir = -1; }
    },
    level(team, v) { for (const s of slots) if (s.active && s.team === team) s.levelT = clamp(+v || 0, 0, 1.2); },
    pulse(team, k = 1) { for (const s of slots) if (s.active && s.team === team) s.pulse = Math.max(s.pulse, clamp(+k || 0, 0, 1.5)); },
    particles(team, rate) { for (const s of slots) if (s.active && s.team === team) s.rate = Math.max(0, +rate || 0); },
    focus(team) {
      if (team == null) { if (focusTeam != null) { focusTeam = null; focusDir = -1; } return; }
      const s = slots.find(x => x.active && x.team === team);
      if (!s) return;
      focusTeam = team; focusTarget.copy(s.base); focusR = s.r; focusFloat = s.floating; focusDir = 1;
      s.pulse = Math.max(s.pulse, 0.8);
    },
    mood(name) { Object.assign(moodT, MOODS[name] || MOODS.play); if (name !== 'result' && name !== 'final') api.focus(null); },
    flash(color, k = 1) { try { flashCol.set(color); } catch { flashCol.set('#ffffff'); } flashK = Math.max(flashK, clamp(k, 0, 1.5)); domFlash(flashEl, color, k); },
    glow, unglow,
    mode: modeInfo,
    onMode(cb) { modeCbs.add(cb); cb(modeInfo()); },
    cycleMode() {   // 자동 → 높음 → 보통 → 낮음 → 가벼운 모드 → 자동
      if (!manual) { manual = true; applyTier(0); return; }
      if (tierI === TIERS.length - 1) { manual = false; resetMeasure(); applyTier(0); return; }
      applyTier(tierI + 1);
    },
  };

  // ---------- 화질 단계 ----------
  const modeCbs = new Set();
  function modeInfo() { const T = TIERS[tierI]; return { name: T.name, label: T.label, auto: !manual }; }
  function applyTier(i) {
    tierI = Math.max(0, Math.min(TIERS.length - 1, i));
    const T = TIERS[tierI];
    quality = T.pr; renderer.setPixelRatio(quality); U.uOct.value = T.oct;
    if (gr) {
      if (T.bloom) { gr.setPixelRatio(T.bloom); composer.setPixelRatio(T.bloom); composer.setSize(W, H); }
      glowCanvas.style.display = T.bloom ? '' : 'none';
    }
    setGlassBlur(T.blur);
    document.body.dataset.stageMode = T.name;
    modeCbs.forEach(cb => cb(modeInfo()));
  }
  // 프레임 시간 재기: 처음 14초는 1.2초 창마다, 그 뒤는 3초 창 두 번 연속 느릴 때 한 단계 낮춘다
  const T0 = performance.now();
  let win = [], winStart = T0 + 1500, slowWins = 0, fastWins = 0;
  function resetMeasure() { win = []; winStart = performance.now() + 800; slowWins = 0; fastWins = 0; }
  function measure(nowMs, dms) {
    if (manual) return;
    if (dms > 0 && dms < 150 && nowMs > winStart) win.push(dms);
    const early = nowMs - T0 < 14000;
    if (nowMs - winStart < (early ? 1200 : 3000) || win.length < 20) return;
    win.sort((a, b) => a - b);
    const med = win[win.length >> 1], p80 = win[Math.floor(win.length * 0.8)];
    win = []; winStart = nowMs;
    const slow = med > 20 || p80 > 28;
    if (slow) { slowWins++; fastWins = 0; } else if (med < 12) { fastWins++; slowWins = 0; } else { slowWins = 0; fastWins = 0; }
    if (slow && (early || slowWins >= 2) && tierI < TIERS.length - 1) { applyTier(tierI + 1); slowWins = 0; winStart = nowMs + 500; }
    else if (fastWins >= 5 && tierI > 0) { applyTier(tierI - 1); fastWins = 0; }
  }

  // ---------- 그리기 ----------
  const up = new THREE.Vector3(0, -1, 0), tmp = new THREE.Vector3();
  let last = performance.now();
  function frame(nowMs) {
    requestAnimationFrame(frame);
    const dms = nowMs - last;
    const dt = Math.min(0.1, Math.max(0.001, dms / 1000)); last = nowMs;
    const t = nowMs / 1000; U.uTime.value = t;
    measure(nowMs, dms);
    const k = 1 - Math.exp(-dt * 6);
    for (const key in moodCur) moodCur[key] += (moodT[key] - moodCur[key]) * k;
    // 조명 모으기
    if (focusDir > 0) focusConv = Math.min(1, focusConv + dt / 0.7);
    else if (focusDir < 0) { focusConv = Math.max(0, focusConv - dt / 0.6); if (focusConv === 0) focusDir = 0; }
    const conv = io3(focusConv);
    flashK *= Math.exp(-dt * 5);
    wallMat.uniforms.uLift.value = moodCur.wall * (1 - 0.45 * conv);
    wallMat.uniforms.uWarm.value = moodCur.warm;
    wallMat.uniforms.uFlash.value.copy(flashCol).multiplyScalar(flashK * 0.5);
    floorMat.uniforms.uFlash.value.copy(flashCol).multiplyScalar(flashK * 0.5);
    floorMat.uniforms.uLift.value = moodCur.wall;
    slots[CENTER].levelT = moodCur.center; slots[CENTER].active = moodCur.center > 0.01 || slots[CENTER].level > 0.01;

    for (const s of slots) {
      s.level += (s.levelT - s.level) * (1 - Math.exp(-dt * 9));
      s.pulse *= Math.exp(-dt * 6.5);
      const isC = s.i === CENTER;
      let L = s.active || s.level > 0.005 ? s.level + s.pulse * 0.9 : 0;
      if (!isC) L *= moodCur.cone;
      // 모이는 중이면 모든 조 조명이 1위 자리를 겨누고 금빛이 된다
      const tgt = tmp.copy(s.base);
      let r = s.r, col = s.color;
      if (!isC && conv > 0 && s.active) {
        tgt.lerp(focusTarget, conv); r = r + (focusR * 0.85 - r) * conv;
        col = s.color.clone().lerp(GOLDL, conv);
        L = L + (Math.max(L, 0.95) - L) * conv;
      }
      const visible = L > 0.004 && (s.active || s.level > 0.005);
      const apex = new THREE.Vector3(s.base.x, 12.5, s.base.z + 1.6);
      // 공중 목표(위쪽 줄의 로봇)로 모일 때는 조명기도 그 위로 옮겨 빛줄기가 화면을 비스듬히 가로지르지 않게 한다
      if (!isC && conv > 0 && s.active && focusFloat) apex.lerp(new THREE.Vector3(focusTarget.x, 12.5, focusTarget.z + 1.6), conv);
      if (visible) {
        const dir = tgt.clone().sub(apex), len = dir.length(); dir.normalize();
        s.cone.position.copy(apex); s.cone.quaternion.setFromUnitVectors(up, dir); s.cone.scale.set(r * 0.85, len, r * 0.85);
        s.cone.material.uniforms.uColor.value.copy(col); s.cone.material.uniforms.uLevel.value = L;
      }
      s.cone.visible = visible;
      const onFloor = !s.floating && visible;
      spotU[s.i].set(tgt.x, tgt.z, r, onFloor ? L : 0); spotC[s.i].copy(col);
      s.glow.visible = visible && s.floating;
      if (s.glow.visible) { s.glow.position.copy(tgt); s.glow.quaternion.copy(camera.quaternion); s.glow.scale.set(r * 2.6, r * 1.3, 1); s.glow.material.uniforms.uColor.value.copy(col); s.glow.material.uniforms.uLevel.value = L; }
      // 입자
      const pm = s.pts.material.uniforms;
      pm.uColor.value.copy(s.color).lerp(LIGHT, 0.35); pm.uRise.value = r * 2.4; pm.uScale.value = quality / 0.6;
      if (s.active && s.rate > 0) {
        s.acc += s.rate * TIERS[tierI].part * dt;
        const pg = s.pts.geometry, B = pg.attributes.aBirth, S0 = pg.attributes.aStart;
        let n = 0;
        while (s.acc >= 1 && n < 30) {
          s.acc -= 1; n++;
          s.seedRng = (s.seedRng * 16807) % 2147483647; const ra = s.seedRng / 2147483647;
          s.seedRng = (s.seedRng * 16807) % 2147483647; const rb = s.seedRng / 2147483647;
          const ang = ra * Math.PI * 2, rad = Math.sqrt(rb) * s.r * 0.75;
          const j = s.pi; s.pi = (s.pi + 1) % NP;
          B.array[j] = t; S0.array[j * 3] = s.base.x + Math.cos(ang) * rad; S0.array[j * 3 + 1] = s.base.y + 0.04; S0.array[j * 3 + 2] = s.base.z + Math.sin(ang) * rad * 0.6;
        }
        if (n) { B.needsUpdate = true; S0.needsUpdate = true; }
      } else s.acc = 0;
    }
    U.uTop.value = moodCur.top; U.uResY.value = H * quality;
    renderer.render(scene, camera);
    drawGlow();
  }

  // ---------- 선택 블룸: 등록한 DOM 요소만 빛난다 ----------
  const glows = new Map();
  let gr = null, composer = null, srcCanvas, srcCtx, srcTex, glowCanvas, glowDirty = false;
  function initGlow() {
    glowCanvas = document.createElement('canvas'); glowCanvas.className = 'stage-glow';
    stageEl.insertBefore(glowCanvas, fxEl || null);
    gr = new THREE.WebGLRenderer({ canvas: glowCanvas, antialias: false, alpha: false });
    const bl = TIERS[tierI].bloom || 0.35;
    gr.setPixelRatio(bl); gr.setSize(W, H, false); gr.setClearColor(0x000000, 1); gr.outputColorSpace = THREE.SRGBColorSpace;
    srcCanvas = document.createElement('canvas'); srcCanvas.width = W / 2; srcCanvas.height = H / 2; srcCtx = srcCanvas.getContext('2d');
    srcTex = new THREE.CanvasTexture(srcCanvas); srcTex.colorSpace = THREE.SRGBColorSpace;
    const gs = new THREE.Scene(), gc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    gs.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: srcTex, toneMapped: false })));
    composer = new EffectComposer(gr); composer.setPixelRatio(bl); composer.setSize(W, H);
    glowCanvas.style.display = TIERS[tierI].bloom ? '' : 'none';
    composer.addPass(new RenderPass(gs, gc));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(W / 2, H / 2), 0.7, 0.5, 0.0));
    composer.addPass(new OutputPass());
  }
  function glow(el, o = {}) {
    if (!el) return;
    if (!gr) initGlow();
    glows.set(el, { color: o.color || getComputedStyle(el).color, k: o.k != null ? o.k : 0.35, shape: !!o.shape, cache: null });
  }
  function unglow(el) { glows.delete(el); }
  function opacityOf(el) {
    let o = 1;
    for (let e = el, d = 0; e && e !== stageEl && d < 10; e = e.parentElement, d++) { const v = parseFloat(getComputedStyle(e).opacity); if (!isNaN(v)) o *= v; if (o < 0.01) break; }
    return o;
  }
  function drawGlow() {
    if (!gr) return;
    if (!glows.size || !TIERS[tierI].bloom) { if (glowDirty) { gr.clear(); glowDirty = false; } return; }
    const sr = stageEl.getBoundingClientRect(), sc = sr.width / W || 1, h = 0.5;   // 원본 캔버스는 절반 크기
    srcCtx.setTransform(1, 0, 0, 1, 0, 0); srcCtx.fillStyle = '#000'; srcCtx.fillRect(0, 0, srcCanvas.width, srcCanvas.height);
    for (const [el, g] of glows) {
      if (!el.isConnected) { glows.delete(el); continue; }
      const op = opacityOf(el) * g.k; if (op < 0.01) continue;
      const r = el.getBoundingClientRect();
      const x = (r.left - sr.left) / sc, y = (r.top - sr.top) / sc, w = r.width / sc, hh = r.height / sc;
      if (w < 1 || hh < 1) continue;
      srcCtx.globalAlpha = Math.min(1, op);
      srcCtx.fillStyle = g.color;
      const text = !g.shape && el.textContent.trim();
      if (!text) {
        const br = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
        srcCtx.beginPath(); srcCtx.roundRect(x * h, y * h, w * h, hh * h, Math.min(br, hh / 2) * h); srcCtx.fill();
        continue;
      }
      // 글자: 글자마다 실제 자리(Range)에 같은 글꼴로 다시 그린다. 글자와 자리가 같으면 캐시를 쓴다
      const key = el.textContent + '|' + Math.round(x) + ',' + Math.round(y) + ',' + Math.round(w) + ',' + sc.toFixed(3);
      if (!g.cache || g.cache.key !== key) {
        const cs = getComputedStyle(el), chars = [];
        const fsz = parseFloat(cs.fontSize) || 16, font = `${cs.fontWeight} ${fsz}px ${cs.fontFamily}`;
        srcCtx.font = font; const m = srcCtx.measureText('0');
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const rg = document.createRange();
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const pcs = getComputedStyle(n.parentElement), pf = `${pcs.fontWeight} ${parseFloat(pcs.fontSize)}px ${pcs.fontFamily}`;
          for (let i = 0; i < n.length; i++) {
            const ch = n.data[i]; if (!ch.trim()) continue;
            rg.setStart(n, i); rg.setEnd(n, i + 1);
            const cr = rg.getBoundingClientRect(); if (!cr.width) continue;
            srcCtx.font = pf; const mm = srcCtx.measureText(ch);
            chars.push({ ch, font: pf, x: (cr.left - sr.left) / sc + (cr.width / sc - mm.width) / 2, y: (cr.top - sr.top) / sc + mm.fontBoundingBoxAscent * ((cr.height / sc) / (mm.fontBoundingBoxAscent + mm.fontBoundingBoxDescent || 1)) });
          }
        }
        g.cache = { key, chars, m };
      }
      for (const c of g.cache.chars) {
        srcCtx.setTransform(h, 0, 0, h, 0, 0);
        srcCtx.font = c.font; srcCtx.textBaseline = 'alphabetic'; srcCtx.textAlign = 'left';
        srcCtx.fillText(c.ch, c.x, c.y);
      }
      srcCtx.setTransform(1, 0, 0, 1, 0, 0);
    }
    srcCtx.globalAlpha = 1;
    srcTex.needsUpdate = true;
    composer.render();
    glowDirty = true;
  }

  applyTier(tierI);
  requestAnimationFrame(frame);
  window.__stage3d = { api, slots, get quality() { return quality; }, get mode() { return modeInfo(); }, renderer };
  return api;
}
