// Kart race: draws the course and the karts (your own drawn character drives yours), reads the keyboard, runs the
// simulation (sim.js) on a fixed 120 Hz step, and shows the race HUD, intro fly-by, pause and results. Own canvas and
// WebGL context, separate from the FPS renderer; startRace() builds everything and the returned stop() tears it down.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { paintTexture } from '../render/playermodel.js';
import { loadPaint, loadGallery } from '../skinpaint.js';
import { PLAYER_COLORS } from '../../shared/constants.js';
import { buildTrack, COURSES, bouldersAt, trainAt, bridgeAngle } from './track.js';
import { createRace, stepRace, ITEM_JA, raceTimeText } from './sim.js';
import { hostSnapshot, forGuest, applySnapshot, guestUpdate, applyGuestUpdate } from './racenet.js';
import { buildCourse, makeSky, SUN_DIR, canvasTex } from './scenery.js';
import { makeKart, makeObjMesh, makeCoinMesh, makeItemBoxMesh, Particles } from './kart.js';

const DT = 1 / 120;
const INTRO = 3.2;          // seconds of course fly-by before the countdown (any key skips it)
export const RACE_KEYS = [
  ['アクセル', 'W / ↑'], ['ブレーキ・バック', 'S / ↓'], ['ハンドル', 'A D / ← →'],
  ['ドリフト', 'SHIFT'], ['ジャンプ（ジャンプ台で飛んだときはジャンプアクション）', 'SPACE'], ['アイテムを前に投げる', '左クリック'], ['アイテムを後ろに投げる', '右クリック'], ['後ろを見る（押している間）', 'Q'],
  ['アイテムを後ろに持つ（後ろからの攻撃を1回防ぐ）', 'クリック長押し → 離すとその向き、もう片方をクリックでそちらへ投げる'], ['ポーズ', 'Esc'],
];
const hexCss = (h) => '#' + h.toString(16).padStart(6, '0');
const SPARK_COL = [0xffffff, 0x3aa0ff, 0xff9a2a, 0xd25bff];

// ---------- item icons (HUD + roulette) ----------
function drawItemIcon(ctx, item, S) {
  ctx.clearRect(0, 0, S, S); ctx.save(); ctx.translate(S / 2, S / 2); const k = S / 100; ctx.scale(k, k);
  const shell = (col, dark) => {
    ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(0, 4, 34, 28, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(-36, 2, 72, 12); ctx.fillStyle = '#f2e4b0'; ctx.beginPath(); ctx.ellipse(0, 14, 30, 10, 0, 0, Math.PI); ctx.fill();
    ctx.strokeStyle = dark; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-14, -20); ctx.lineTo(-6, 0); ctx.moveTo(14, -20); ctx.lineTo(6, 0); ctx.moveTo(-6, -24); ctx.lineTo(6, -24); ctx.stroke();
  };
  const flame = (x, y, s) => { ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.moveTo(-26, 18); ctx.quadraticCurveTo(-30, -16, 0, -36); ctx.quadraticCurveTo(30, -16, 26, 18); ctx.quadraticCurveTo(0, 32, -26, 18); ctx.fill(); ctx.fillStyle = '#ffd34a'; ctx.beginPath(); ctx.moveTo(-14, 16); ctx.quadraticCurveTo(-14, -6, 0, -18); ctx.quadraticCurveTo(14, -6, 14, 16); ctx.quadraticCurveTo(0, 24, -14, 16); ctx.fill(); ctx.restore(); };
  // a mushroom: red cap with white spots, cream stem
  function shroom(x, y, s, cap = '#e8352f', capLine = '#7a1410') { ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.fillStyle = '#f4e6c4'; ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-16, 28); ctx.quadraticCurveTo(0, 34, 16, 28); ctx.lineTo(14, 0); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = cap; ctx.strokeStyle = capLine; ctx.beginPath(); ctx.moveTo(-36, 4); ctx.bezierCurveTo(-38, -40, 38, -40, 36, 4); ctx.quadraticCurveTo(0, 12, -36, 4); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#fff'; for (const [cx, cy, r] of [[0, -20, 9], [-22, -6, 7], [22, -6, 7]]) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill(); } ctx.restore(); }
  if (item === 'dash') shroom(0, 0, 1.15);
  else if (item === 'gold') shroom(0, 0, 1.15, '#ffc21a', '#9a6a00');
  else if (item === 'dash3') { shroom(-22, 14, 0.62); shroom(22, 14, 0.62); shroom(0, -16, 0.62); }
  else if (item === 'banana') { ctx.fillStyle = '#ffd83a'; ctx.strokeStyle = '#8a6a10'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-34, -12); ctx.quadraticCurveTo(-10, 40, 34, -10); ctx.quadraticCurveTo(4, 18, -34, -12); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#6b4a12'; ctx.fillRect(30, -18, 8, 10); }
  else if (item === 'green') shell('#2fbf4a', '#13702a');
  else if (item === 'red') shell('#e8352f', '#8a1410');
  else if (item === 'blue') shell('#2f6bff', '#123a9a');
  else if (item === 'thunder') { ctx.fillStyle = '#ffe23a'; ctx.strokeStyle = '#a07800'; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.beginPath(); for (const [x, y] of [[8, -42], [-22, 6], [-2, 6], [-12, 42], [24, -10], [4, -10], [16, -42]]) ctx.lineTo(x, y); ctx.closePath(); ctx.fill(); ctx.stroke(); }
  else if (item === 'rocket') { ctx.rotate(-Math.PI / 4); ctx.fillStyle = '#e8352f'; for (const s of [1, -1]) { ctx.beginPath(); ctx.moveTo(-18, 14 * s); ctx.lineTo(-36, 30 * s); ctx.lineTo(-36, 10 * s); ctx.closePath(); ctx.fill(); } ctx.fillStyle = '#eef0f4'; ctx.strokeStyle = '#7a8090'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-34, -15); ctx.lineTo(14, -15); ctx.quadraticCurveTo(40, -10, 44, 0); ctx.quadraticCurveTo(40, 10, 14, 15); ctx.lineTo(-34, 15); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#e8352f'; ctx.beginPath(); ctx.moveTo(22, -13); ctx.quadraticCurveTo(40, -9, 44, 0); ctx.quadraticCurveTo(40, 9, 22, 13); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#3a8ad8'; ctx.beginPath(); ctx.arc(2, 0, 7, 0, 7); ctx.fill(); ctx.fillStyle = '#ff9a2a'; ctx.beginPath(); ctx.moveTo(-34, -9); ctx.lineTo(-48, 0); ctx.lineTo(-34, 9); ctx.fill(); }
  else if (item === 'star') { ctx.fillStyle = '#ffd400'; ctx.strokeStyle = '#a07800'; ctx.lineWidth = 3; ctx.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 16 : 38, a = -Math.PI / 2 + i * Math.PI / 5; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#222'; ctx.fillRect(-9, -8, 5, 12); ctx.fillRect(4, -8, 5, 12); }
  else if (item === 'coin') { for (const [x, y] of [[-14, 8], [14, -6]]) { ctx.fillStyle = '#ffc21a'; ctx.strokeStyle = '#a06a00'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, y, 24, 0, 7); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#a06a00'; ctx.fillRect(x - 4, y - 13, 8, 26); } }
  ctx.restore();
}
const ICON_ORDER = ['dash', 'banana', 'green', 'red', 'star', 'coin', 'blue', 'dash3', 'thunder', 'rocket', 'gold'];

// ===================================================================================================
// opts: { course, skill, name, color (PLAYER_COLORS index), skin, vol, lite, onExit() }
export function startRace(opts) {
  const T = buildTrack(COURSES[opts.course] || COURSES.seaside);
  const lite = !!opts.lite;
  // opts.net (with friends): { role: 'host' | 'guest', slot, racers, seed, guestSlots (host: guest id -> slot), paints, send, sendTo, retry(), quit() }
  const net = opts.net || null;
  const root = document.createElement('div'); root.id = 'race-root';
  root.innerHTML = `
    <canvas id="race-gl"></canvas>
    <canvas class="rc-speed"></canvas>
    <div class="rc-hud">
      <div class="rc-tl"><div class="rc-item"><canvas width="96" height="96"></canvas><span class="rc-item-name"></span></div>
        <div class="rc-lap"></div><div class="rc-time"></div><div class="rc-coins"><i></i><b>0</b></div></div>
      <div class="rc-place"><b></b><span></span></div>
      <canvas class="rc-map" width="220" height="220"></canvas>
      <div class="rc-center"></div>
      <div class="rc-flash"></div>
      <div class="rc-warn hidden"><canvas width="96" height="96"></canvas></div>
      <div class="rc-intro"><small>コース</small><b></b><span>何かキーを押すとスキップ</span></div>
      <div class="rc-help">${RACE_KEYS.map(([a, k]) => `<span><b>${k}</b> ${a}</span>`).join('')}</div>
    </div>
    <div class="rc-overlay rc-pause hidden"><div class="rc-box"><h2>ポーズ</h2><button class="primary" data-a="resume">レースに戻る</button><button data-a="retry">最初からやり直す</button><button data-a="quit">やめてメニューに戻る</button></div></div>
    <div class="rc-overlay rc-results hidden"><div class="rc-box"><h2>結果</h2><table></table><button class="primary" data-a="retry">もう一度走る</button><button data-a="quit">メニューに戻る</button></div></div>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s);
  $('.rc-intro b').textContent = T.title;
  const canvas = $('#race-gl');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !lite, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lite ? 1 : 1.5));
  const scene = new THREE.Scene();
  const theme = T.def.theme || 'seaside';
  // per course: fog, sky light, sun (the moon in the city), how much the sky reflects
  const LOOK = {
    seaside: { fog: [0xc6e2f6, 5000, 22000], hemi: [0xdcefff, 0x6a7a4a, 0.9], sun: [0xfff1d8, 2.6], env: 0.55 },
    snow: { fog: [0xdbe6f1, 3500, 16000], hemi: [0xdcefff, 0x6a7a4a, 0.9], sun: [0xfff1d8, 2.6], env: 0.55 },
    desert: { fog: [0xead8b4, 5000, 21000], hemi: [0xfff0d8, 0x9a7a4a, 0.9], sun: [0xffe6c0, 2.9], env: 0.5 },
    mountain: { fog: [0xc8e0f2, 5500, 24000], hemi: [0xdcefff, 0x5a7a3a, 0.9], sun: [0xfff1d8, 2.7], env: 0.55 },
    onsen: { fog: [0xdcdde6, 4200, 20000], hemi: [0xffeede, 0x6a6a78, 0.9], sun: [0xffdcb8, 2.4], env: 0.5 },
    iroha: { fog: [0xd8dde6, 6500, 30000], hemi: [0xfff2e0, 0x7a5a36, 0.9], sun: [0xffe6c4, 2.7], env: 0.5 },
    port: { fog: [0xc6e2f6, 5000, 22000], hemi: [0xdcefff, 0x6a7a4a, 0.9], sun: [0xfff1d8, 2.6], env: 0.55 },
    forest: { fog: [0xb8d4c0, 3000, 15000], hemi: [0xd8f0d8, 0x3a5a2a, 0.85], sun: [0xfff0c8, 2.3], env: 0.5 },
    street: { fog: [0xcfe0f0, 4500, 20000], hemi: [0xe8f0ff, 0x7a7466, 0.95], sun: [0xfff1d8, 2.6], env: 0.6 },
    ruins: { fog: [0xd8d2bc, 3800, 17000], hemi: [0xf0ecdc, 0x5a6a3a, 0.85], sun: [0xffe8c0, 2.5], env: 0.5 },
    city: { fog: [0x0c1224, 3000, 15000], hemi: [0x5a6a9a, 0x1a1c24, 0.75], sun: [0xaec4ff, 1.1], env: 0.25 },
  }[theme] || null;
  scene.fog = new THREE.Fog(...LOOK.fog);
  // sky dome + image-based light from it (reflections on karts, coins, the sea)
  const sky = makeSky(theme); scene.add(sky);
  {
    const skyScene = new THREE.Scene(); const sky2 = makeSky(theme); skyScene.add(sky2);
    const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(skyScene, 0, 1, 40000).texture; pmrem.dispose();
    scene.environmentIntensity = LOOK.env;
  }
  scene.add(new THREE.HemisphereLight(...LOOK.hemi));
  const sun = new THREE.DirectionalLight(...LOOK.sun);
  sun.castShadow = true; sun.shadow.mapSize.set(lite ? 1024 : 2048, lite ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -1100, right: 1100, top: 1100, bottom: -1100, near: 10, far: 9000 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 1.5;
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(72, 1, 4, 60000); camera.up.set(0, 0, 1);
  const course = buildCourse(scene, T, { lite });
  // the train: a few red and cream carriages
  let trainMesh = null;
  if (T.train) {
    const R = T.train; trainMesh = new THREE.Group();
    const bodyM = new THREE.MeshStandardMaterial({ color: 0xb8322a, roughness: 0.5, metalness: 0.2 }), creamM = new THREE.MeshStandardMaterial({ color: 0xf1e6cc, roughness: 0.6 }), winM = new THREE.MeshStandardMaterial({ color: 0x2a3446, roughness: 0.2, metalness: 0.4 }), roofM = new THREE.MeshStandardMaterial({ color: 0x5a5e66, roughness: 0.6 });
    for (let i = 0; i < R.cars; i++) {
      const c = new THREE.Group(); c.position.x = (i - (R.cars - 1) / 2) * R.carLen;
      const add = (geo, m, z) => { const o = new THREE.Mesh(geo, m); o.position.z = z; o.castShadow = true; c.add(o); };
      add(new THREE.BoxGeometry(R.carLen - 20, R.half * 2, 70), bodyM, 50); add(new THREE.BoxGeometry(R.carLen - 20, R.half * 2 + 2, 50), creamM, 110); add(new THREE.BoxGeometry(R.carLen - 60, R.half * 2 + 4, 26), winM, 112); add(new THREE.BoxGeometry(R.carLen - 16, R.half * 2 - 10, 14), roofM, 142);
      trainMesh.add(c);
    }
    trainMesh.rotation.z = Math.atan2(R.ay, R.ax); trainMesh.visible = false; scene.add(trainMesh);
  }
  // moving obstacles: boulders, snowballs, beach balls, cars (as the course has them)
  const hazMeshes = new Map();   // hazard -> [{ g, m }]
  for (const H of T.hazards) {
    const n = Math.ceil(H.len / H.v / H.every) + 2, pool = [];
    let make;
    if (H.kind === 'car') {
      const cols = [0xe2302a, 0x1f5fd6, 0xf2c12a, 0xf4f4f4, 0x2fbf4a, 0x2a2a30];
      const dark = new THREE.MeshStandardMaterial({ color: 0x1a1c22, roughness: 0.6 }), glass = new THREE.MeshStandardMaterial({ color: 0x9ec8ff, roughness: 0.1, metalness: 0.3 });
      const lamp = new THREE.MeshBasicMaterial({ color: 0xfff2c0 }), tail = new THREE.MeshBasicMaterial({ color: 0xff3a2a });
      make = (i) => {
        const g = new THREE.Group(), m = new THREE.Group(); g.add(m);
        const body = new THREE.MeshPhysicalMaterial({ color: cols[i % cols.length], roughness: 0.3, metalness: 0.3, clearcoat: 1 });
        const add = (geo, mat, x, y, z) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; m.add(o); return o; };
        add(new THREE.BoxGeometry(140, 72, 34), body, 0, 0, 30); add(new THREE.BoxGeometry(72, 64, 30), glass, -8, 0, 60); add(new THREE.BoxGeometry(66, 66, 6), body, -8, 0, 77);
        for (const [x, y] of [[44, 34], [44, -34], [-44, 34], [-44, -34]]) add(new THREE.CylinderGeometry(15, 15, 12, 14), dark, x, y, 15);
        for (const y of [24, -24]) { add(new THREE.BoxGeometry(4, 14, 8), lamp, 71, y, 34); add(new THREE.BoxGeometry(4, 14, 8), tail, -71, y, 34); }
        return { g, m };
      };
    } else {
      let geo, mat;
      if (H.kind === 'snowball') { geo = new THREE.IcosahedronGeometry(H.R, 2); mat = new THREE.MeshStandardMaterial({ color: 0xf6f9fd, roughness: 0.9, flatShading: true }); }
      else if (H.kind === 'ball') { geo = new THREE.SphereGeometry(H.R, 24, 16); mat = new THREE.MeshStandardMaterial({ roughness: 0.35, map: canvasTex(256, 128, (c, w, h) => { const cs = ['#e2302a', '#ffffff', '#1f5fd6', '#ffffff', '#ffcf2a', '#ffffff']; cs.forEach((col, i) => { c.fillStyle = col; c.fillRect(i * w / 6, 0, w / 6 + 1, h); }); }, false) }); }
      else { geo = new THREE.DodecahedronGeometry(H.R, 1); mat = new THREE.MeshStandardMaterial({ color: theme === 'desert' ? 0xb8683e : 0x8a7f72, roughness: 1, flatShading: true }); }
      make = () => { const g = new THREE.Group(), m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; g.add(m); return { g, m }; };
    }
    for (let i = 0; i < n; i++) { const o = make(i); o.g.visible = false; scene.add(o.g); pool.push(o); }
    hazMeshes.set(H, pool);
  }
  // post: bloom on the glowing bits (sparks, flames, item boxes, lamps)
  let composer = null;
  if (!lite) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.32, 0.5, 0.88));
    composer.addPass(new OutputPass());
  }
  const fx = new Particles(scene);

  // racers: you + 7 CPUs. The CPUs wear your saved drawings when there are some, otherwise a solid colour each.
  const gallery = loadGallery(opts.skin || 'plain').map((e) => ({ s: opts.skin || 'plain', d: e.d }));
  for (let i = gallery.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [gallery[i], gallery[j]] = [gallery[j], gallery[i]]; }
  const myColor = (PLAYER_COLORS[opts.color] || PLAYER_COLORS[5]).hex;
  const cpuColors = PLAYER_COLORS.map((c) => c.hex).filter((h) => h !== myColor);
  const racers = [];
  const playerSlot = net ? net.slot : 5; // solo: start 6th of 8
  let ci = 0;
  if (net) net.racers.forEach((r, i) => racers.push({ name: i === playerSlot ? (opts.name || 'あなた') : r.name, color: r.color, player: i === playerSlot, human: !!r.human }));
  else for (let i = 0; i < 8; i++) {
    if (i === playerSlot) racers.push({ name: opts.name || 'あなた', color: myColor, player: true });
    else { racers.push({ name: 'CPU', color: cpuColors[ci % cpuColors.length] }); ci++; }
  }
  const solidPaint = (hex) => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = hexCss(hex); g.fillRect(0, 0, 64, 64); return { tex: paintTexture(c) }; };
  let gi = 0;
  const paints = racers.map((r) => r.player ? loadPaint(opts.skin || 'plain') : net ? (r.human ? null : solidPaint(r.color)) : (gi < gallery.length ? gallery[gi++] : solidPaint(r.color)));
  const newBox = makeItemBoxMesh();
  const nameTag = (text) => { const t = canvasTex(256, 64, (g, w, h) => { g.font = 'bold 36px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 7; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.strokeText(text, w / 2, h / 2); g.fillStyle = '#fff'; g.fillText(text, w / 2, h / 2); }, false); const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true, sizeAttenuation: false })); s.scale.set(0.11, 0.0275, 1); return s; };   // same size on screen however near the kart is

  let st, views = [], objMeshes = new Map(), boxMeshes = [], coinMeshes = [], introT = 0, shake = 0, lookZ = null, finishCamT = 0, flashA = 0;
  function setup() {
    for (const v of views) { scene.remove(v.g, v.shadow, v.tag); if (v.held) scene.remove(v.held); }
    for (const m of objMeshes.values()) scene.remove(m); objMeshes.clear();
    for (const b of boxMeshes) scene.remove(b); boxMeshes = [];
    for (const c of coinMeshes) scene.remove(c); coinMeshes = [];
    st = createRace(T, racers, { skill: opts.skill, seed: net ? net.seed : (Math.random() * 1e9) | 0 });
    if (net) st.karts.forEach((k, i) => { if (net.role === 'guest') { st.guest = true; if (i !== playerSlot) k.puppet = true; } else if ([...net.guestSlots.values()].includes(i)) k.remote = true; });
    views = st.karts.map((k, i) => { const v = makeKart(scene, k.color, paints[i], i); if (!k.player) { v.tag = nameTag(k.name); scene.add(v.tag); } return v; });
    for (const b of st.boxes) { const m = newBox(); m.position.set(b.x, b.y, b.z + 36); scene.add(m); boxMeshes.push(m); }
    for (const c of st.coins) { const m = makeCoinMesh(); m.position.set(c.x, c.y, c.z + 22); scene.add(m); coinMeshes.push(m); }
    camYaw = st.karts[playerSlot].yaw; camPos = null; introT = window.__raceAuto ? INTRO : 0; finishCamT = 0;
    shownMsg = ''; msgUntil = 0; resultsShown = false;
    $('.rc-results').classList.add('hidden'); $('.rc-pause').classList.add('hidden'); paused = false;
    $('.rc-help').classList.remove('gone'); root.classList.add('intro');
    acc = 0;
    if (net) {
      for (const m of net.paints || []) setPaint(m.slot, m.paint);
      netGo = false; netAcc = 0; netEv = []; ready.clear(); waitT = 0;
      if (net.role === 'guest') net.send({ t: 'ready' });
      for (const b of root.querySelectorAll('[data-a="retry"]')) b.classList.toggle('gone', net.role === 'guest' || !!b.closest('.rc-pause'));
      $('.rc-intro span').textContent = '';
    }
  }
  // ---- with friends ----
  let netGo = false, netAcc = 0, netEv = [], waitT = 0; const ready = new Set(), netItems = { p: 0, r: 0, h: 0, d: 1 };
  function setPaint(slot, paint) { const v = views[slot]; if (!v || !paint || !paint.d) return; try { v.drv.setPaint(paint); } catch {} }
  function go() { netGo = true; introT = INTRO; acc = 0; }
  // host: start when every friend has the course loaded (or after 15 s)
  function hostWait(dt) {
    waitT += dt;
    const all = [...net.guestSlots.keys()].every((id) => ready.has(id));
    if (all || waitT > 15) { for (const id of net.guestSlots.keys()) net.sendTo(id, { t: 'go' }); go(); }
  }
  function onNet(m, gid) {
    if (!net || !st) return;
    if (net.role === 'host') {
      const slot = net.guestSlots.get(gid);
      if (m.t === 'ready') ready.add(gid);
      else if (m.t === 'in' && slot !== undefined && netGo) applyGuestUpdate(st, slot, m);
      else if (m.t === 'leave') dropGuest(gid);
    } else {
      if (m.t === 'go') go();
      else if (m.t === 'snap' && netGo) applySnapshot(st, m, playerSlot);
      else if (m.t === 'paint') setPaint(m.slot, m.paint);
    }
  }
  // a friend left: their kart goes on as a CPU
  function dropGuest(gid) {
    const slot = net && net.guestSlots.get(gid); if (slot === undefined) return;
    net.guestSlots.delete(gid);
    const k = st.karts[slot]; k.remote = false; k.net = null; k.netIn = null; k.fxq = null;
  }
  function netSend(dt) {
    netAcc += dt; if (netAcc < 1 / 30) return; netAcc = 0;
    if (net.role === 'host') { const snap = hostSnapshot(st, netEv); netEv = []; for (const [id, slot] of net.guestSlots) net.sendTo(id, forGuest(snap, st, slot)); }
    else { net.send(guestUpdate(st, playerSlot, netItems)); netItems.p = 0; netItems.r = 0; }
  }

  // ---- input ----
  const keys = new Set(); let itemPress = false, itemRelease = false, itemHeld = false, itemDir = 1, mouseBtn = -1, ignoreUp = -1, jumpPress = false;
  const DRIVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyQ']);
  const onKey = (e) => {
    if (e.type === 'keydown') {
      if (!net && introT < INTRO && !e.repeat) { introT = INTRO; }
      if (e.code === 'Escape') { e.preventDefault(); if (!resultsShown) togglePause(); return; }
      if (DRIVE_CODES.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'Space') jumpPress = true;
      keys.add(e.code);
    } else keys.delete(e.code);
  };
  // items are on the mouse only: left = forward, right = back; holding the button keeps the item out behind the kart
  const onMouse = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    if (e.type === 'mousedown') {
      if (introT < INTRO) { if (!net) introT = INTRO; return; }
      if (paused || resultsShown) return;
      const dir = e.button === 2 ? -1 : 1;
      // already holding with the other button: throw now, the way of the button just pressed
      if (mouseBtn >= 0) { if (e.button !== mouseBtn) { itemDir = dir; mouseBtn = -1; itemHeld = false; itemRelease = true; ignoreUp = e.button; } return; }
      mouseBtn = e.button; itemDir = dir; itemPress = true; itemHeld = true;
    } else if (e.button === ignoreUp) ignoreUp = -1;
    else if (e.button === mouseBtn) { mouseBtn = -1; itemHeld = false; itemRelease = true; }
  };
  const noMenu = (e) => e.preventDefault();
  const onBlur = () => { keys.clear(); if (mouseBtn >= 0) { mouseBtn = -1; itemHeld = false; itemRelease = true; } };
  window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKey); canvas.addEventListener('mousedown', onMouse); window.addEventListener('mouseup', onMouse); root.addEventListener('contextmenu', noMenu); window.addEventListener('blur', onBlur);
  const has = (...c) => c.some((x) => keys.has(x));
  const readInput = () => {
    const inp = { throttle: has('KeyW', 'ArrowUp'), brake: has('KeyS', 'ArrowDown'), steer: (has('KeyA', 'ArrowLeft') ? 1 : 0) - (has('KeyD', 'ArrowRight') ? 1 : 0), drift: has('ShiftLeft', 'ShiftRight'), jump: jumpPress, itemPress, itemRelease, itemHeld, itemDir, trick: jumpPress };
    itemPress = false; itemRelease = false; jumpPress = false; return inp;
  };

  // ---- audio: a two-voice engine, tyre squeal while drifting, and synthesized effects ----
  let ac = null, eng = null;
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    const master = ac.createGain(); master.gain.value = Math.max(0, Math.min(1, opts.vol ?? 0.8)) * 0.5; master.connect(ac.destination);
    const o = ac.createOscillator(); o.type = 'sawtooth'; const o2 = ac.createOscillator(); o2.type = 'square';
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500; lp.Q.value = 3;
    const g = ac.createGain(); g.gain.value = 0; const g2 = ac.createGain(); g2.gain.value = 0.35;
    o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(master); o.start(); o2.start();
    // squeal: looped noise through a band-pass
    const n = ac.sampleRate, buf = ac.createBuffer(1, n, n), d = buf.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf; src.loop = true; const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 6; const sg = ac.createGain(); sg.gain.value = 0;
    src.connect(bp); bp.connect(sg); sg.connect(master); src.start();
    eng = { o, o2, lp, g, master, sg, bp };
  } catch { ac = null; }
  const beep = (f, dur, type = 'square', vol = 0.18, slide = 0, delay = 0) => { if (!ac) return; const t0 = ac.currentTime + delay; const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t0); if (slide) o.frequency.linearRampToValueAtTime(f + slide, t0 + dur); g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur); o.connect(g); g.connect(eng.master); o.start(t0); o.stop(t0 + dur + 0.02); };
  const noise = (dur, vol = 0.25, hp = 400, lpf = 12000) => { if (!ac) return; const n = Math.floor(ac.sampleRate * dur), b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n); const s = ac.createBufferSource(); s.buffer = b; const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; const f2 = ac.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = lpf; const g = ac.createGain(); g.gain.value = vol; s.connect(f); f.connect(f2); f2.connect(g); g.connect(eng.master); s.start(); };

  // ---- HUD ----
  const flashEl = $('.rc-flash'), warnEl = $('.rc-warn'), wctx = $('.rc-warn canvas').getContext('2d'); let warnShown = '';
  const itemCanvas = $('.rc-item canvas'), ictx = itemCanvas.getContext('2d');
  const mapCanvas = $('.rc-map'), mctx = mapCanvas.getContext('2d');
  const speedCanvas = $('.rc-speed'), sctx = speedCanvas.getContext('2d');
  const mapPts = []; { const b = course.bounds, pad = b.pad, w = b.maxX - b.minX - pad * 2, h = b.maxY - b.minY - pad * 2, sc = 190 / Math.max(w, h); for (let i = 0; i < T.N; i += 8) mapPts.push([110 + (T.pos[i * 3] - (b.minX + pad + w / 2)) * sc, 110 - (T.pos[i * 3 + 1] - (b.minY + pad + h / 2)) * sc, T.inGap(i * T.step)]); mapPts.sc = sc; mapPts.cx = b.minX + pad + w / 2; mapPts.cy = b.minY + pad + h / 2; }
  let shownMsg = '', msgUntil = 0, resultsShown = false, paused = false, lastItemKey = '', lastCoins = -1;
  const center = (text, ms, cls = '') => { const el = $('.rc-center'); el.textContent = text; el.className = 'rc-center show ' + cls; shownMsg = text; msgUntil = performance.now() + ms; };
  function drawHud(now) {
    const me = st.karts[playerSlot];
    // (an open road is run once, in three sections)
    const lap = Math.min(st.laps, Math.max(1, Math.floor(me.prog / (T.open ? T.length / st.laps : T.length)) + 1));
    $('.rc-lap').textContent = me.finished ? 'ゴール' : `${T.open ? '区間' : 'ラップ'} ${lap} / ${st.laps}`;
    $('.rc-time').textContent = raceTimeText(me.finished ? me.finishT : Math.max(0, st.t));
    $('.rc-place b').textContent = me.place; $('.rc-place span').textContent = `位 / ${st.karts.length}`;
    $('.rc-place').dataset.p = me.place;
    if (me.coins !== lastCoins) { const el = $('.rc-coins'); el.querySelector('b').textContent = String(me.coins); if (me.coins > lastCoins && lastCoins >= 0) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); } lastCoins = me.coins; }
    let key;
    if (me.rollT > 0) key = 'roll:' + Math.floor(now / 70);
    else key = (me.item || '') + ':' + me.itemCount;
    if (key !== lastItemKey) {
      lastItemKey = key;
      if (me.rollT > 0) { drawItemIcon(ictx, ICON_ORDER[Math.floor(now / 70) % ICON_ORDER.length], 96); $('.rc-item-name').textContent = ''; }
      else if (me.item) { drawItemIcon(ictx, me.item === 'dash3' && me.itemCount < 3 ? (me.itemCount === 1 ? 'dash' : 'dash3') : me.item, 96); $('.rc-item-name').textContent = ITEM_JA[me.item] + (me.item === 'dash3' ? ` ×${me.itemCount}` : ''); }
      else { ictx.clearRect(0, 0, 96, 96); $('.rc-item-name').textContent = ''; }
    }
    // minimap (the glider jump drawn dashed)
    mctx.clearRect(0, 0, 220, 220);
    mctx.lineJoin = 'round'; mctx.lineCap = 'round';
    const path = (gapOnly) => { mctx.beginPath(); let pen = false; mapPts.forEach(([x, y, g]) => { if (g === gapOnly) { if (!pen) mctx.moveTo(x, y); else mctx.lineTo(x, y); pen = true; } else pen = false; }); };
    path(false); mctx.strokeStyle = 'rgba(0,0,0,0.55)'; mctx.lineWidth = 11; mctx.stroke(); mctx.strokeStyle = 'rgba(255,255,255,0.92)'; mctx.lineWidth = 6; mctx.stroke();
    path(true); mctx.setLineDash([4, 6]); mctx.strokeStyle = '#7fd0ff'; mctx.lineWidth = 3; mctx.stroke(); mctx.setLineDash([]);
    const mp = (x, y) => [110 + (x - mapPts.cx) * mapPts.sc, 110 - (y - mapPts.cy) * mapPts.sc];
    { const [x, y] = mp(T.pos[0], T.pos[1]); mctx.fillStyle = '#111'; mctx.fillRect(x - 5, y - 5, 10, 10); }
    for (const k of [...st.karts].sort((a, b) => (a.player ? 1 : 0) - (b.player ? 1 : 0))) {
      const [x, y] = mp(k.x, k.y); mctx.fillStyle = hexCss(k.color); mctx.strokeStyle = k.player ? '#fff' : '#000'; mctx.lineWidth = k.player ? 3 : 1.5;
      mctx.beginPath(); mctx.arc(x, y, k.player ? 7 : 5, 0, 7); mctx.fill(); mctx.stroke();
    }
    if (shownMsg && now > msgUntil) { $('.rc-center').className = 'rc-center'; shownMsg = ''; }
    if (st.t > 4) $('.rc-help').classList.add('gone');
  }
  // speed lines while boosting
  const lines = Array.from({ length: 46 }, () => ({ a: Math.random() * 6.283, r: Math.random(), l: 0.2 + Math.random() * 0.3, w: 1 + Math.random() * 2.5 }));
  function drawSpeed(amount, dt) {
    const w = speedCanvas.clientWidth, h = speedCanvas.clientHeight;
    if (speedCanvas.width !== w || speedCanvas.height !== h) { speedCanvas.width = w; speedCanvas.height = h; }
    sctx.clearRect(0, 0, w, h);
    if (amount <= 0.01) return;
    const cx = w / 2, cy = h * 0.52, R = Math.hypot(w, h) / 2;
    sctx.lineCap = 'round';
    for (const ln of lines) {
      ln.r += dt * 2.2; if (ln.r > 1) { ln.r = 0.25 + Math.random() * 0.1; ln.a = Math.random() * 6.283; }
      const r0 = R * (0.35 + ln.r * 0.6), r1 = r0 + R * ln.l * 0.5, ca = Math.cos(ln.a), sa = Math.sin(ln.a);
      sctx.strokeStyle = `rgba(255,255,255,${0.5 * amount * Math.min(1, ln.r * 3)})`; sctx.lineWidth = ln.w;
      sctx.beginPath(); sctx.moveTo(cx + ca * r0, cy + sa * r0); sctx.lineTo(cx + ca * r1, cy + sa * r1); sctx.stroke();
    }
  }
  function showResults() {
    resultsShown = true;
    const rows = [...st.karts].sort((a, b) => a.place - b.place).map((k) => {
      return `<tr class="${k.player ? 'me' : ''}"><td>${k.place}位</td><td><i style="background:${hexCss(k.color)}"></i>${k.name.replace(/[<>&]/g, '')}</td><td>${k.finished ? raceTimeText(k.finishT) : ''}</td></tr>`;
    }).join('');
    $('.rc-results table').innerHTML = rows;
    $('.rc-results').classList.remove('hidden');
  }
  function togglePause(force) {
    paused = force !== undefined ? force : !paused;
    $('.rc-pause').classList.toggle('hidden', !paused);
    if (ac && !net) { if (paused) ac.suspend(); else ac.resume(); }
  }
  root.addEventListener('click', (e) => {
    const a = e.target && e.target.dataset && e.target.dataset.a; if (!a) return;
    if (a === 'resume') togglePause(false);
    else if (a === 'retry') { if (net) { if (net.role === 'host') net.retry(); return; } setup(); if (ac) ac.resume(); }
    else if (a === 'quit') { if (net) net.quit(); stop(); }
  });

  // ---- events -> sounds / messages / particles ----
  function onEvents() {
    for (const e of st.events) {
      const mine = e.id === playerSlot, k = e.id !== undefined ? st.karts[e.id] : null;
      if (e.type === 'count') { center(String(e.n), 900, 'count'); beep(440, 0.25, 'square', 0.16); }
      else if (e.type === 'go') { center('GO!', 900, 'go'); beep(880, 0.6, 'square', 0.2); }
      else if (e.type === 'lap' && mine) { center(e.final ? (T.open ? '最終区間！' : '最終ラップ！') : `${T.open ? '区間' : 'ラップ'} ${e.lap}`, 1600, e.final ? 'final' : ''); if (e.final) { [660, 880, 990].forEach((f, i) => beep(f, 0.2, 'triangle', 0.2, 0, i * 0.12)); } else beep(520, 0.35, 'triangle', 0.2); }
      else if (e.type === 'finish' && mine) { center(`ゴール！ ${k.place}位`, 4500, 'go'); [523, 659, 784, 1046].forEach((f, i) => beep(f, i === 3 ? 0.6 : 0.18, 'triangle', 0.22, 0, i * 0.15)); fx.burst(k.x, k.y, k.z + 80, [0xff4a4a, 0xffd23a, 0x4ab3ff, 0x5cff6a, 0xffffff, 0xc86aff], 120, 520); finishCamT = 0.001; }
      else if (e.type === 'box') { fx.burst(e.x, e.y, e.z + 36, [0xff6ad5, 0xffd23a, 0x4ab3ff, 0x5cff6a], 22, 300); if (mine) beep(1200, 0.08, 'sine', 0.1); }
      else if (e.type === 'itemGot' && mine) beep(980, 0.15, 'triangle', 0.18, 400);
      else if (e.type === 'coin') { if (e.x !== undefined) fx.burst(e.x, e.y, e.z + 22, [0xffd23a, 0xfff2a0], 8, 160); if (mine) { beep(1320, 0.07, 'square', 0.1); beep(1760, 0.18, 'square', 0.1, 0, 0.07); } }
      else if (e.type === 'coinLose') { for (let i = 0; i < e.n * 3; i++) fx.spark(e.x, e.y, e.z + 30, (Math.random() - 0.5) * 300, (Math.random() - 0.5) * 300, 300 + Math.random() * 200, 0xffc21a, 0.9, 900); }
      else if (e.type === 'boost' && mine) { noise(e.level || e.panel ? 0.6 : 0.4, 0.16, 700, 5000); }
      else if (e.type === 'driftLevel' && mine && e.level) beep(500 + e.level * 220, 0.1, 'sine', 0.12);
      else if (e.type === 'hit') { fx.burst(k.x, k.y, k.z + 20, e.kind === 'spin' ? [0xffd83a, 0xffffff] : [0xffffff, 0xff6a3a, 0xffd23a], 24, 340); if (mine) { noise(0.4, 0.3, 120, 3000); shake = 1; } }
      else if (e.type === 'wall') { if (mine) { noise(0.18, Math.min(0.3, e.power / 2500), 120, 2500); } for (let i = 0; i < 10; i++) fx.spark(k.x, k.y, k.z + 12, (Math.random() - 0.5) * 400, (Math.random() - 0.5) * 400, 150 + Math.random() * 200, 0xffd080, 0.35, 800); }
      else if (e.type === 'ramp' && mine) noise(0.3, 0.12, 600);
      else if (e.type === 'glider') { if (mine) { noise(0.8, 0.18, 300, 2500); beep(523, 0.15, 'triangle', 0.16, 300); } }
      else if (e.type === 'fall' && mine) { beep(400, 0.8, 'sawtooth', 0.12, -300); }
      else if (e.type === 'trick') { if (mine) beep(700, 0.15, 'triangle', 0.14, 500); fx.burst(k.x, k.y, k.z + 30, [0xffffff, 0x9fe0ff], 14, 220); }
      else if (e.type === 'bump' && (e.a === playerSlot || e.b === playerSlot) && Math.random() < 0.15) noise(0.08, 0.1, 200, 2000);
      else if (e.type === 'block') { fx.burst(e.x, e.y, e.z + 14, [0xffffff, 0x9fe0ff, 0xffd23a], 18, 260); if (mine) beep(880, 0.12, 'square', 0.14, -200); }
      else if (e.type === 'thunder') { flashA = 0.85; noise(0.9, 0.35, 60, 2200); beep(110, 0.6, 'sawtooth', 0.12, -40); }
      else if (e.type === 'blueBoom') { fx.burst(e.x, e.y, e.z + 30, [0x2f6bff, 0x9fd0ff, 0xffffff], 60, 600); const pk = st.karts[playerSlot], near = Math.hypot(e.x - pk.x, e.y - pk.y); if (near < 2500) { noise(0.8, 0.35 * (1 - near / 2500), 50, 1800); shake = Math.max(shake, 1.2 * (1 - near / 2500)); } }
      else if (e.type === 'clash') fx.burst(e.x, e.y, e.z + 10, [0xffffff, 0xffd23a], 14);
    }
    st.events.length = 0;
    if (st.over && !resultsShown && st.t - st.overT > 1.5) showResults();
  }

  // ---- per-frame drawing ----
  let wasLookBack = false, camYaw = 0, camPos = null, acc = 0, last = performance.now(), raf = 0, stopped = false, clock = 0;
  const tmpV = new THREE.Vector3(), look = new THREE.Vector3();
  function frame(now) {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    const w = window.innerWidth, h = window.innerHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) { renderer.setSize(w, h, false); if (composer) composer.setSize(w, h); }
    camera.aspect = w / Math.max(1, h);
    let dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (paused && !net) dt = 0;   // with friends the race goes on behind the pause menu
    clock += dt;
    if (net && !netGo) { introT = Math.min(introT, INTRO - 0.001); if (net.role === 'host') hostWait(dt); }   // the course fly-by until everyone is ready
    const intro = introT < INTRO;
    if (intro) introT += dt;
    root.classList.toggle('intro', intro);
    if ((!paused || net) && !intro) {
      acc += dt;
      while (acc >= DT) {
        const inp = window.__raceAuto ? null : readInput();   // __raceAuto: a CPU drives you (tests)
        if (net && inp) { if (inp.itemPress) netItems.p = 1; if (inp.itemRelease) netItems.r = 1; netItems.h = inp.itemHeld ? 1 : 0; netItems.d = inp.itemDir || 1; }
        stepRace(st, DT, inp); acc -= DT;
      }
      if (net && net.role === 'host') for (const e of st.events) netEv.push(e);
      if (net) netSend(dt);
      onEvents();
    }
    course.update(clock); sky.material.uniforms.time.value = clock; { const ps = st.karts[playerSlot].s; course.followSnow(camera.position, clock, !intro && T.tunnels.some(([a, b]) => ps > a - 150 && ps < b)); }
    const me = st.karts[playerSlot];
    // karts
    st.karts.forEach((k, i) => {
      const v = views[i];
      const fall = k.fallT > 0;
      v.g.visible = !fall || k.fallT > 0.6;
      v.g.position.set(k.x, k.y, k.z);
      // body lean: roll into the corner, a nose-up pitch while flying, bounce on landing
      const roll = -k.steer * 0.07 - (k.drift ? k.drift * 0.1 : 0);
      if (!k.air && v.wasAir) { v.bounceV = -Math.min(160, Math.max(0, -(v.lastVz || 0) * 0.25)); for (let j = 0; j < 4; j++) fx.puff(k.x + (Math.random() - 0.5) * 50, k.y + (Math.random() - 0.5) * 50, k.z + 6, 0xd8d0c0, 40, 0.7, 30, 0.45); }
      v.wasAir = k.air; v.lastVz = k.vz;
      for (let t = dt; t > 1e-6; t -= 1 / 120) { const h = Math.min(t, 1 / 120); v.bounceV += (-v.bounce * 260 - v.bounceV * 14) * h; v.bounce += v.bounceV * h; }   // small fixed steps: stable at any frame rate
      v.bounce = Math.max(-14, Math.min(14, v.bounce || 0));
      v.chassis.position.z = v.bounce;
      const pitch = k.glide ? -0.12 : k.air ? -0.06 - k.vz * 0.0001 : 0;
      v.g.rotation.set(k.tumbleT > 0 ? Math.sin(k.tumbleT * 9) * 0.6 : roll, pitch, k.yaw + (k.drift ? k.drift * 0.42 : 0) + k.visYaw);
      for (const wh of v.wheels) { wh.hub.rotation.z = wh.front ? k.steer * 0.45 : 0; wh.spin.rotation.y = -k.wheel; }
      v.wheelS.rotation.x = -k.steer * 0.8;
      v.drv.head.rotation.z = k.steer * 0.35;
      // glider wing opens in the air after the blue ramp
      const ws = v.wing.scale.x, wt = k.glide ? 1 : 0.01; const ns = ws + (wt - ws) * Math.min(1, dt * 6); v.wing.scale.setScalar(ns); v.wing.visible = ns > 0.05;
      const gz = T.inGap(k.s) ? -200 : T.locate(k.x, k.y, k.idx).z; v.shadow.position.set(k.x, k.y, gz + 3); v.shadow.rotation.z = k.yaw; v.shadow.visible = !T.inGap(k.s); v.shadow.material.opacity = Math.max(0.05, 0.32 - (k.z - gz) / 400);
      // shrunk by the thunder; the rocket around the kart
      const sc = v.g.scale.x + ((k.shrinkT > 0 ? 0.55 : 1) - v.g.scale.x) * Math.min(1, dt * 8); v.g.scale.setScalar(sc); v.shadow.scale.set(1.2 * sc, 0.8 * sc, 1);
      const rk = k.rocketT > 0; v.rocket.visible = rk; v.drv.root.visible = !rk;
      const boosting = k.boostT > 0 || k.starT > 0 || rk;
      for (const f of v.flames) { f.visible = boosting; f.position.x = rk ? -74 : -46; if (boosting) { const s = (18 + Math.random() * 16) * (rk ? 2 : 1); f.scale.set(s * 1.6, s, 1); f.material.color.setHex(k.starT > 0 ? 0xffe066 : 0xff7a1a); } }
      const cy = Math.cos(k.yaw), sy = Math.sin(k.yaw);
      const rear = (side) => [k.x - cy * 34 - sy * 22 * side, k.y - sy * 34 + cy * 22 * side, k.z + 4];
      if (!paused && !k.air) {
        // drift sparks in the charge colour, tyre smoke while drifting, grass dust off-road
        if (k.drift) { for (const side of [1, -1]) { const [x, y, z] = rear(side); if (k.driftLevel > 0) for (let j = 0; j < 2; j++) fx.spark(x, y, z, -cy * 120 + (Math.random() - 0.5) * 200, -sy * 120 + (Math.random() - 0.5) * 200, 80 + Math.random() * 180, SPARK_COL[k.driftLevel], 0.28, 900); if (Math.random() < 0.35) fx.puff(x, y, z, 0xeeeeee, 26, 0.6, 30, 0.35); } }
        else if (k.offroad && Math.abs(k.speed) > 250 && Math.random() < 0.5) { const [x, y, z] = rear(Math.random() < 0.5 ? 1 : -1); fx.puff(x, y, z, 0x9a8a5a, 34, 0.7, 50, 0.4); }
        if (boosting && Math.random() < 0.6) { const [x, y, z] = rear(0); fx.spark(x, y, z + 14, -cy * 300 + (Math.random() - 0.5) * 80, -sy * 300 + (Math.random() - 0.5) * 80, 30 + Math.random() * 60, 0xff9a3a, 0.25, 0); }
      }
      if (k.starT > 0) { v.body.color.setHSL((now / 300 + i * 0.1) % 1, 0.9, 0.6); v.body.emissive.setHSL((now / 300) % 1, 1, 0.35); } else { v.body.color.copy(v.baseColor); v.body.emissive.setHex(0); }
      const heldType = k.hold && k.item ? k.item : null;
      if (v.heldType !== heldType) { if (v.held) { scene.remove(v.held); v.held = null; } if (heldType) { v.held = makeObjMesh(heldType); scene.add(v.held); } v.heldType = heldType; }
      if (v.held) { v.held.position.set(k.x - cy * 50, k.y - sy * 50, k.z + 4); v.held.rotation.z = heldType === 'banana' ? k.yaw : now / 120; }
      if (v.tag) { v.tag.position.set(k.x, k.y, k.z + 76); v.tag.visible = !intro && Math.hypot(k.x - me.x, k.y - me.y) < 2600; }
    });
    if (course.leaf) course.leaf.rotation.y = -bridgeAngle(T, st.t);   // the drawbridge lifts
    if (trainMesh) {
      const R = T.train, tr = trainAt(T, st.t);
      trainMesh.visible = !!(tr && tr.u !== null);
      if (trainMesh.visible) trainMesh.position.set(R.x + R.ax * tr.u, R.y + R.ay * tr.u, R.z + 6);
      // the gates come down and the lights flash while the train is near
      const closed = !!(tr && tr.closed), blink = Math.floor(clock * 2.5) % 2;
      for (const g of course.gates) { g.pivot.rotation.x += ((closed ? 0 : Math.PI / 2) - g.pivot.rotation.x) * Math.min(1, dt * 3); g.lights.forEach((l, i) => l.material.color.setHex(closed && (i === blink) ? 0xff2a1a : 0x401010)); }
    }
    if (T.hazards.length) {
      const bs = bouldersAt(T, st.t);
      for (const [H, pool] of hazMeshes) {
        const mine = bs.filter((o) => o.h === H);
        pool.forEach((b, i) => {
          const o = mine[i]; b.g.visible = !!o; if (!o) return;
          b.g.position.set(o.x, o.y, o.z + (H.kind === 'ball' ? Math.abs(Math.sin(o.roll * 0.35)) * 60 : 0));   // beach balls bounce
          b.g.rotation.z = T.yaw[T.idxAt(o.s)] + (H.kind === 'car' ? 0 : Math.PI); b.g.scale.setScalar(Math.min(1, 0.05 + o.age / 0.6));   // grows in as it appears
          if (H.kind !== 'car') b.m.rotation.y = o.roll;
        });
      }
    }
    // thrown items, item boxes, coins
    const alive = new Set();
    for (const o of st.objs) {
      alive.add(o.id);
      let m = objMeshes.get(o.id);
      if (!m) { m = makeObjMesh(o.type); scene.add(m); objMeshes.set(o.id, m); }
      m.position.set(o.x, o.y, o.z + 2); m.rotation.z = o.type === 'banana' ? o.id : now / 80;
    }
    for (const [id, m] of objMeshes) if (!alive.has(id)) { scene.remove(m); objMeshes.delete(id); }
    st.boxes.forEach((b, i) => { const m = boxMeshes[i]; const grow = b.downT > 0 && b.downT < 0.4 ? 1 - b.downT / 0.4 : 1; m.visible = b.downT <= 0 || b.downT < 0.4; m.scale.setScalar(Math.max(0.05, grow)); m.rotation.set(now / 900, now / 1300, now / 700); m.position.z = b.z + 36 + Math.sin(now / 400 + i) * 5; });
    st.coins.forEach((c, i) => { const m = coinMeshes[i]; m.visible = c.downT <= 0; m.rotation.z = now / 260 + i; });
    fx.update(dt);
    // ---- camera: course fly-by, chase cam, finish orbit ----
    if (intro) {
      const f = introT / INTRO, s = T.length * (0.04 + 0.1 * (1 - f)), p = T.point(s, 0), q = T.point(s + 900, 0);
      const hgt = 900 * (1 - f) + 220;
      camera.position.set(p[0] + 600 * (1 - f), p[1] - 500 * (1 - f), p[2] + hgt);
      camera.lookAt(q[0], q[1], q[2]);
      camera.fov = 60; camera.updateProjectionMatrix();
      if (f > 0.75) { camPos = null; lookZ = null; }
      $('.rc-intro').classList.add('show');
    } else {
      $('.rc-intro').classList.remove('show');
      let d = me.yaw - camYaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      camYaw += d * Math.min(1, dt * (me.spinT > 0 || me.tumbleT > 0 ? 1.5 : me.drift ? 3.2 : 5));
      const spd = Math.max(0, me.speed) / 1250, boosting = me.boostT > 0 || me.starT > 0;
      camera.fov += (70 + spd * 8 + (boosting ? 10 : 0) - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix();
      if (finishCamT > 0) finishCamT += dt;
      const orbit = finishCamT > 0 ? finishCamT * 0.5 : 0;
      const back = (me.glide ? 260 : 185) + spd * 25, up = me.glide ? 120 : 70;
      const cyaw = camYaw + orbit + (finishCamT > 0 ? Math.PI * 0.85 : 0);
      // Q held: look behind (the camera jumps to the front of the kart and looks back)
      const lookBack = keys.has('KeyQ') && finishCamT === 0 && !paused;
      if (lookBack !== wasLookBack) { camPos = null; wasLookBack = lookBack; }
      const dirB = lookBack ? -1 : 1;
      // the height: the road under the kart through the little drift hops (only real jumps lift the camera), eased
      // more slowly than the rest so bumps and landings do not shake the view
      const baseZ = me.hop && me.air && !me.glide ? T.locate(me.x, me.y, me.idx).z : me.z;
      const want = tmpV.set(me.x - Math.cos(cyaw) * back * dirB, me.y - Math.sin(cyaw) * back * dirB, baseZ + up);
      const ground = course.heightAt(want.x, want.y); if (want.z < ground + 30) want.z = ground + 30;
      if (!camPos) camPos = want.clone(); else { const zf = Math.min(1, dt * (finishCamT > 0 ? 3 : 6)); camPos.x += (want.x - camPos.x) * Math.min(1, dt * (finishCamT > 0 ? 3 : 10)); camPos.y += (want.y - camPos.y) * Math.min(1, dt * (finishCamT > 0 ? 3 : 10)); camPos.z += (want.z - camPos.z) * zf; }
      camera.position.copy(camPos);
      // something coming for you (like Mario Kart 8 Deluxe: a red shell aimed at you, the blue shell when you lead;
      // not green shells or bananas, which aim at nobody): its icon at the bottom of the screen, pulsing harder as it nears
      {
        const me = st.karts[playerSlot]; let warn = '', best = 3500;
        for (const o of st.objs) {
          if (o.dead || !((o.type === 'red' && o.target === playerSlot) || (o.type === 'blue' && me.place === 1))) continue;
          const d = Math.hypot(o.x - me.x, o.y - me.y); if (d < best) { best = d; warn = o.type; }
        }
        if (resultsShown || me.finished) warn = '';
        if (warn !== warnShown) { warnShown = warn; warnEl.classList.toggle('hidden', !warn); if (warn) drawItemIcon(wctx, warn, 96); }
        if (warn) { const near = 1 - best / 3500, pulse = 1 + Math.sin(clock * (8 + near * 14)) * 0.08 * (0.4 + near); warnEl.style.transform = `translateX(-50%) scale(${(0.85 + near * 0.35) * pulse})`; warnEl.style.opacity = String(0.55 + near * 0.45); }
      }
      if (flashA > 0 || flashEl.style.opacity !== '0') { flashA = Math.max(0, flashA - dt * 2.2); flashEl.style.opacity = flashA.toFixed(3); }
      if (shake > 0) { camera.position.x += (Math.random() - 0.5) * shake * 10; camera.position.y += (Math.random() - 0.5) * shake * 10; camera.position.z += (Math.random() - 0.5) * shake * 8; shake = Math.max(0, shake - dt * 2.5); }
      lookZ = lookZ === null ? baseZ : lookZ + (baseZ - lookZ) * Math.min(1, dt * 8);
      look.set(me.x + Math.cos(camYaw) * 100 * dirB, me.y + Math.sin(camYaw) * 100 * dirB, lookZ + 32);
      camera.lookAt(look);
      drawSpeed(boosting && !paused ? 1 : Math.max(0, spd - 0.9) * 3, dt);
    }
    // the sun's shadow box follows the camera's focus
    const fxp = intro ? camera.position : tmpV.set(me.x, me.y, me.z);
    sun.target.position.set(fxp.x + Math.cos(camYaw) * 500, fxp.y + Math.sin(camYaw) * 500, fxp.z);
    sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 4000);
    sky.position.copy(camera.position);
    // engine
    if (eng) {
      const sp = Math.abs(me.speed), boosting = me.boostT > 0;
      eng.o.frequency.value = 52 + sp * 0.09 + (boosting ? 30 : 0); eng.o2.frequency.value = (52 + sp * 0.09) * 0.5;
      eng.lp.frequency.value = 420 + sp * 1.1 + (boosting ? 600 : 0);
      eng.g.gain.value = paused || st.over || intro ? 0 : 0.05 + sp / 1250 * 0.09;
      eng.sg.gain.value = me.drift && !me.air && !paused ? 0.045 + me.driftLevel * 0.01 : 0; eng.bp.frequency.value = 1500 + me.driftLevel * 300;
    }
    if (!intro) drawHud(now);
    if (composer) composer.render(); else renderer.render(scene, camera);
  }
  function stop(noExit) {
    if (stopped) return; stopped = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); window.removeEventListener('blur', onBlur); window.removeEventListener('mouseup', onMouse);
    try { if (ac) ac.close(); } catch {}
    scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    if (composer) composer.dispose();
    renderer.dispose(); try { renderer.forceContextLoss(); } catch {}
    root.remove();
    if (opts.onExit && !noExit) opts.onExit();
  }
  setup();
  raf = requestAnimationFrame(frame);
  window.__race = { get st() { return st; }, skipIntro() { introT = INTRO; }, camera, heightAt: (x, y) => course.heightAt(x, y) };
  return { stop, get state() { return st; }, camera, scene, net: !!net, onNet, dropGuest: (id) => dropGuest(id) };
}
