// The race course's scenery: road, curbs, barriers, the glider cliff and tunnel, an island terrain with beaches,
// hills and a sea inlet under the glider jump, a sky dome with clouds, a shiny sea, palms, trees, flowers, rocks,
// flags, a grandstand, the start gate, a lighthouse, boats and hot-air balloons. Z up, track units.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROAD_HALF, CURB, WALL } from './track.js';

export const SUN_DIR = new THREE.Vector3(0.45, -0.35, 0.82).normalize();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => vnoise(x, y) * 0.55 + vnoise(x * 2.1, y * 2.1) * 0.3 + vnoise(x * 4.3, y * 4.3) * 0.15;
let seedN = 1; const rnd = () => { seedN = (seedN * 16807) % 2147483647; return (seedN - 1) / 2147483646; };
export function canvasTex(w, h, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; } t.anisotropy = 8; return t;
}
function noiseNormalMap(size, scale, strength) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'), img = g.createImageData(size, size);
  const h = (x, y) => fbm((x % size) / size * scale, (y % size) / size * scale);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (h(x + 1, y) - h(x - 1 + size, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1 + size)) * strength, l = Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
    img.data[i] = (-dx / l * 0.5 + 0.5) * 255; img.data[i + 1] = (-dy / l * 0.5 + 0.5) * 255; img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

// ---------- sky dome: gradient, sun glow and drifting clouds ----------
export function makeSky(theme = 'seaside') {
  const SKY = { seaside: [[0.16, 0.42, 0.86], [0.70, 0.86, 0.98], 0.52, 0], port: [[0.14, 0.40, 0.84], [0.72, 0.86, 0.97], 0.55, 0], forest: [[0.22, 0.46, 0.80], [0.78, 0.88, 0.94], 0.48, 0], street: [[0.20, 0.46, 0.88], [0.76, 0.88, 0.98], 0.58, 0], ruins: [[0.30, 0.46, 0.70], [0.86, 0.84, 0.78], 0.46, 0], mountain: [[0.18, 0.44, 0.84], [0.74, 0.87, 0.97], 0.5, 0], onsen: [[0.30, 0.44, 0.74], [0.96, 0.84, 0.76], 0.5, 0], iroha: [[0.16, 0.40, 0.84], [0.82, 0.87, 0.94], 0.42, 0], snow: [[0.30, 0.50, 0.80], [0.86, 0.91, 0.97], 0.44, 0], desert: [[0.18, 0.46, 0.86], [0.96, 0.86, 0.70], 0.68, 0], city: [[0.015, 0.02, 0.06], [0.07, 0.09, 0.20], 0.74, 1] }[theme] || null;
  const [zc, hc, cv, night] = SKY;
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sunDir: { value: SUN_DIR.clone() }, time: { value: 0 }, zenC: { value: new THREE.Vector3(...zc) }, horC: { value: new THREE.Vector3(...hc) }, cover: { value: cv }, night: { value: night } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.99999; }',
    fragmentShader: `
      varying vec3 vDir; uniform vec3 sunDir; uniform float time; uniform vec3 zenC; uniform vec3 horC; uniform float cover; uniform float night;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * n(p); p *= 2.03; a *= 0.5; } return v; }
      void main(){
        vec3 d = normalize(vDir); float up = clamp(d.z, -1.0, 1.0);
        vec3 zen = zenC, hor = horC, low = vec3(0.80, 0.90, 0.97);
        vec3 col = up > 0.0 ? mix(hor, zen, pow(up, 0.55)) : mix(low, hor, night);
        float s = max(dot(d, sunDir), 0.0);
        col += (vec3(1.0, 0.85, 0.6) * pow(s, 8.0) * 0.35 + vec3(1.0, 0.95, 0.85) * pow(s, 600.0) * 3.0) * (1.0 - night);
        if (night > 0.5) {
          // the moon and the stars
          col += vec3(0.85, 0.9, 1.0) * smoothstep(0.9993, 0.9996, s) * 1.6 + vec3(0.3, 0.4, 0.7) * pow(s, 40.0) * 0.25;
          vec2 sp = floor(d.xy / (abs(d.z) + 0.3) * 220.0);
          float st = step(0.9965, h(sp)) * smoothstep(0.05, 0.3, up);
          col += vec3(st) * (0.6 + 0.4 * sin(time * 2.0 + h(sp + 7.0) * 30.0));
        }
        if (up > 0.02) {
          vec2 uv = d.xy / (up + 0.12) * 1.6 + vec2(time * 0.004, time * 0.0015);
          float c = smoothstep(cover, cover + 0.26, fbm(uv));
          float shade = 0.82 + 0.18 * fbm(uv * 2.0 + 3.0);
          col = mix(col, mix(vec3(1.0), vec3(0.10, 0.12, 0.22), night) * shade, c * smoothstep(0.02, 0.18, up) * 0.92);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(30000, 48, 24), mat); m.renderOrder = -10; m.frustumCulled = false;
  return m;
}

// ---------- the course ----------
export function buildCourse(scene, T, { lite = false } = {}) {
  seedN = 7;
  const theme = T.def.theme || 'seaside';
  // the new places, each built on one of the land families below
  const port = theme === 'port';       // 港町: a harbour town by the sea - cobbles, houses, quays, boats
  const forest = theme === 'forest';   // 森: a dirt road under big trees, wooden fences, a hollow-log tunnel
  const street = theme === 'street';   // 商店街: a shopping street by day - shops with awnings, a covered arcade
  const ruins = theme === 'ruins';     // 遺跡: old stone ruins in green hills, a cave
  const iroha = theme === 'iroha';     // いろは坂: an autumn mountain road down the hairpins, a lake and a peak at the top
  const onsen = theme === 'onsen';   // 温泉街: a snowy hot-spring town - wooden inns, lanterns, a frozen lake, a railway
  const snow = theme === 'snow' || onsen;
  const tKey = onsen ? 'snow' : theme;   // (the hot-spring town looks up the snow course's colours and edges)     // スノーピーク: snow, pines, a frozen ravine, mountains all round
  const desert = theme === 'desert'; // デザートキャニオン: sand dunes, red mesas, cacti, pyramids
  const city = theme === 'city' || street;   // flat streets (ナイトシティ by night, the shopping street by day)
  const seaside = theme === 'seaside' || port;
  const mountain = theme === 'mountain' || forest || ruins || iroha;   // green peaks all round, a lake in the valley
  const green = seaside || mountain;
  const N = T.N, G = T.glider;
  const inGapS = (s) => T.inGap(((s % T.length) + T.length) % T.length);
  const inTunnel = (s) => T.tunnels.some(([a, b]) => s >= a && s <= b);
  const anim = [];   // per-frame updaters (water, flags, balloons, boats)
  const shadowy = (m, cast = true, recv = true) => { m.castShadow = cast; m.receiveShadow = recv; return m; };

  // ---- ribbons along the centreline (skipping the glider gap) ----
  const ribbon = (lat0, lat1, dz0, dz1, vScale, mat, { uScale = 1, skipGap = true, vertical = false } = {}) => {
    const pos = [], uv = [], idx = []; let prevOk = false;
    for (let i = 0; i <= T.nRib; i++) {
      const s = T.s0 + i * T.step, ok = !(skipGap && inGapS(s)) && !T.inLeaf(s);   // (nor the drawbridge leaf: it is a mesh of its own)
      const a = T.point(s, lat0), b = T.point(s, lat1);
      const o = pos.length / 3;
      if (vertical) pos.push(a[0], a[1], a[2] + dz0, a[0], a[1], a[2] + dz1); else pos.push(a[0], a[1], a[2] + dz0, b[0], b[1], b[2] + dz1);
      uv.push(0, s / vScale, uScale, s / vScale);
      if (i > 0 && ok && prevOk) { if (vertical) idx.push(o - 2, o, o - 1, o - 1, o, o + 1); else idx.push(o - 2, o, o - 1, o - 1, o, o + 1); }
      prevOk = ok;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); scene.add(m); return m;
  };
  // the road surface: an ordinary road (not a race track) - asphalt with its lines; cobbles in the port town, a dirt
  // road in the forest, worn stone slabs in the ruins; dusted with snow or sand at the edges where it fits
  const asphalt = canvasTex(512, 512, (g, w, h) => {
    const speck = (n, f) => { for (let i = 0; i < n; i++) { g.fillStyle = f(); g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 2, 2 + Math.random() * 2); } };
    if (port) {   // cobblestones
      g.fillStyle = '#6b6258'; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 28) for (let x = (y / 28) % 2 ? -14 : 0; x < w; x += 28) { const v = 120 + Math.random() * 50; g.fillStyle = `rgb(${v},${v - 8},${v - 18})`; g.beginPath(); g.ellipse(x + 14, y + 14, 12, 11, 0, 0, 7); g.fill(); }
      g.fillStyle = '#9a9184'; g.fillRect(0, 0, 18, h); g.fillRect(w - 18, 0, 18, h);
      return;
    }
    if (forest) {   // a dirt road with wheel ruts and grass creeping in at the edges
      g.fillStyle = '#8a6a44'; g.fillRect(0, 0, w, h);
      speck(9000, () => (Math.random() < 0.5 ? 'rgba(110,82,52,0.8)' : 'rgba(160,128,88,0.8)'));
      g.fillStyle = 'rgba(70,52,32,0.35)'; g.fillRect(w * 0.27, 0, 34, h); g.fillRect(w * 0.66, 0, 34, h);
      for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(80,${130 + Math.random() * 50},60,0.9)`; const x = Math.random() < 0.5 ? Math.random() * 26 : w - Math.random() * 26; g.fillRect(x, Math.random() * h, 3, 6); }
      return;
    }
    if (ruins) {   // big worn stone slabs
      g.fillStyle = '#8f8a7e'; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 64) for (let x = (y / 64) % 2 ? -48 : 0; x < w; x += 96) { const v = 130 + Math.random() * 40; g.fillStyle = `rgb(${v},${v - 4},${v - 14})`; g.fillRect(x + 2, y + 2, 92, 60); }
      speck(3000, () => 'rgba(90,86,76,0.5)');
      return;
    }
    g.fillStyle = '#4b4e55'; g.fillRect(0, 0, w, h);
    speck(16000, () => { const v = 60 + Math.random() * 50; return `rgba(${v},${v},${v + 6},0.8)`; });
    g.fillStyle = '#ececec'; g.fillRect(10, 0, 10, h); g.fillRect(w - 20, 0, 10, h);
    g.fillStyle = street ? 'rgba(240,200,40,0.9)' : 'rgba(236,236,236,0.85)'; for (let y = 0; y < h; y += 128) g.fillRect(w / 2 - 4, y, 8, street ? 128 : 64);
    if (snow || desert) { const c = snow ? '255,255,255' : '226,196,140'; for (let i = 0; i < 3000; i++) { const x = Math.random() < 0.5 ? Math.random() * 60 : w - Math.random() * 60; g.fillStyle = `rgba(${c},${0.5 + Math.random() * 0.4})`; g.fillRect(x, Math.random() * h, 4, 4); } }
  });
  const roadMat = new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.82, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  shadowy(ribbon(-ROAD_HALF, ROAD_HALF, 2, 2, 640, roadMat), false, true);
  const curbTex = canvasTex(64, 128, (g, w, h) => { g.fillStyle = snow ? '#2a6fe0' : city ? '#f2c12a' : '#e8342a'; g.fillRect(0, 0, w, h / 2); g.fillStyle = '#f6f6f6'; g.fillRect(0, h / 2, w, h / 2); g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, 0, 6, h); });
  const curbMat = new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  // kerbs where it is a town (grey stone); out in the country the road just meets the verge
  const kerbed = city || port || ruins;
  if (kerbed) {
    curbMat.map = canvasTex(64, 128, (g, w, h) => { g.fillStyle = ruins ? '#a39c8c' : '#b9bcc2'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, 0, w, 3); g.fillRect(0, h / 2, w, 3); });
    shadowy(ribbon(ROAD_HALF, ROAD_HALF + CURB, 2.5, 9, 110, curbMat), false, true);
    shadowy(ribbon(-ROAD_HALF - CURB, -ROAD_HALF, 9, 2.5, 110, curbMat), false, true);
  }
  // the edge of the road, as the place has it (no advertising): crash barriers on the coast and mountain roads,
  // snow banks, sandstone walls in the canyon, concrete barriers in the city, railings in the town, wooden fences in
  // the forest, old stone walls in the ruins. Rails, posts and fences are drawn into a see-through texture.
  const EDGE = { seaside: 'guard', mountain: 'guard', snow: 'snowbank', desert: 'rock', city: 'jersey', port: 'railing', forest: 'fence', street: 'railing', ruins: 'stone' }[tKey] || 'guard';
  const edgeTex = canvasTex(512, 64, (g, w, h) => {
    const posts = (col, pw) => { g.fillStyle = col; for (let x = 0; x < w; x += 128) g.fillRect(x + 4, 0, pw, h); };
    if (EDGE === 'guard') { posts('#5b6068', 10); for (const y of [10, 34]) { const gr = g.createLinearGradient(0, y, 0, y + 18); gr.addColorStop(0, '#e9ecf0'); gr.addColorStop(0.5, '#a9aeb6'); gr.addColorStop(1, '#d4d8de'); g.fillStyle = gr; g.fillRect(0, y, w, 18); } }
    else if (EDGE === 'fence') { posts('#6e4a2a', 16); g.fillStyle = '#9a6c40'; g.fillRect(0, 12, w, 12); g.fillRect(0, 36, w, 12); g.fillStyle = 'rgba(60,40,20,0.35)'; g.fillRect(0, 22, w, 2); g.fillRect(0, 46, w, 2); }
    else if (EDGE === 'railing') { const c = street ? '#e6e9ee' : '#2b2f36'; g.fillStyle = c; g.fillRect(0, 4, w, 7); g.fillRect(0, 52, w, 5); for (let x = 0; x < w; x += 16) g.fillRect(x, 4, 3, 56); posts(c, 8); if (street) { g.fillStyle = '#2f9a5a'; g.fillRect(0, 4, w, 4); } }
    else if (EDGE === 'rock') { g.fillStyle = '#c98a56'; g.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) { const v = Math.random(); g.fillStyle = v < 0.5 ? 'rgba(170,104,62,0.7)' : 'rgba(226,168,112,0.7)'; g.fillRect(Math.random() * w, Math.random() * h, 6 + Math.random() * 14, 3 + Math.random() * 5); } g.fillStyle = 'rgba(120,70,40,0.35)'; for (let y = 12; y < h; y += 16) g.fillRect(0, y, w, 2); }
    else if (EDGE === 'stone') { g.fillStyle = '#6f6a5e'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 21) for (let x = (y / 21) % 2 ? -24 : 0; x < w; x += 48) { const v = 120 + Math.random() * 40; g.fillStyle = `rgb(${v},${v - 4},${v - 16})`; g.fillRect(x + 2, y + 2, 44, 18); } g.fillStyle = 'rgba(70,120,60,0.5)'; for (let i = 0; i < 160; i++) g.fillRect(Math.random() * w, Math.random() * h, 5, 3); }
    else if (EDGE === 'jersey') { g.fillStyle = '#c9ccd2'; g.fillRect(0, 0, w, h); g.fillStyle = '#a9adb4'; g.fillRect(0, h - 18, w, 18); for (let x = 0; x < w; x += 128) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, 0, 2, h); } }
    else if (EDGE === 'snowbank') { for (let x = 0; x < w; x += 4) { const top = 10 + Math.sin(x / 23) * 6 + Math.sin(x / 7.3) * 3; const gr = g.createLinearGradient(0, top, 0, h); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#cfdcec'); g.fillStyle = gr; g.fillRect(x, top, 4, h - top); } for (let x = 64; x < w; x += 256) { g.fillStyle = '#e23a2a'; for (let y = 0; y < h; y += 12) { g.fillStyle = (y / 12) % 2 ? '#ffffff' : '#e23a2a'; g.fillRect(x, y, 5, 12); } } }
  }, true);
  const seeThrough = EDGE === 'guard' || EDGE === 'fence' || EDGE === 'railing' || EDGE === 'snowbank';
  const wallMat = new THREE.MeshStandardMaterial({ map: edgeTex, roughness: EDGE === 'guard' ? 0.4 : 0.9, metalness: EDGE === 'guard' ? 0.5 : 0, alphaTest: seeThrough ? 0.5 : 0, transparent: false });
  const footMat = new THREE.MeshStandardMaterial({ color: EDGE === 'rock' ? 0xb8794a : EDGE === 'stone' ? 0x6a655a : 0xbfc3c9, roughness: 0.9 });
  const EDGEH = { guard: [0, 40], fence: [0, 48], railing: [0, 52], snowbank: [-14, 34], rock: [-10, 58], stone: [-10, 54], jersey: [-4, 44] }[EDGE];
  for (const side of [1, -1]) {
    // each face gets its own one-sided strip, with the texture running the other way on the back, so text reads right
    const make = (z0, z1, mat, vs) => {
      for (const face of [1, -1]) {
        const pos = [], uv = [], idx = []; let prev = false;
        for (let i = 0; i <= T.nRib; i++) {
          const s = T.s0 + i * T.step, ok = !inGapS(s) && !inTunnel(s) && !T.wallGap(s, side) && !T.inLeaf(s), a = T.point(s, side * (T.WL[Math.min(i, N - 1) % N] + face * -0.5)), o = pos.length / 3;
          pos.push(a[0], a[1], a[2] + z0, a[0], a[1], a[2] + z1); uv.push(face * side * s / vs, 0, face * side * s / vs, 1);
          if (i > 0 && ok && prev) { if (face * side > 0) idx.push(o - 2, o, o - 1, o - 1, o, o + 1); else idx.push(o - 2, o - 1, o, o - 1, o + 1, o); }
          prev = ok;
        }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
        scene.add(shadowy(new THREE.Mesh(g, mat), true, true));
      }
    };
    if (!seeThrough) make(-40, EDGEH[0], footMat, 400);
    make(EDGEH[0], EDGEH[1], wallMat, EDGE === 'rock' || EDGE === 'stone' ? 600 : 1300);
  }
  // splits: the island down the middle - a raised verge with barrier panels round it and something growing on top
  {
    const ranges = []; let a0 = -1;
    for (let i = 0; i <= N; i++) { const on = i < N && T.ISL[i] > 0.5; if (on && a0 < 0) a0 = i; if (!on && a0 >= 0) { ranges.push([a0, i - 1]); a0 = -1; } }
    const topCol = { seaside: 0x62ad45, mountain: 0x5aa040, snow: 0xf2f6fb, desert: 0xdcb874, city: 0x6a6d74 }[tKey] || 0x62ad45;
    const topM = new THREE.MeshStandardMaterial({ color: topCol, roughness: 0.95 });
    for (const [i0, i1] of ranges) {
      // top
      const tp = [], ti = [];
      for (let i = i0; i <= i1; i++) { const sx = T.s0 + i * T.step, ih = T.ISL[i], a = T.point(sx, -ih), b = T.point(sx, ih), o = tp.length / 3; tp.push(a[0], a[1], a[2] + 22, b[0], b[1], b[2] + 22); if (i > i0) ti.push(o - 2, o - 1, o, o - 1, o + 1, o); }
      const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3)); tg.setIndex(ti); tg.computeVertexNormals();
      scene.add(shadowy(new THREE.Mesh(tg, topM), false, true));
      // panels round the edge, facing the lanes, reading the right way
      for (const sd of [1, -1]) for (const [z0, z1, mat, vs] of [[-10, 8, footMat, 400], [8, 40, wallMat, 1300]]) {
        const pp = [], uu = [], ii = [];
        for (let i = i0; i <= i1; i++) { const sx = T.s0 + i * T.step, a = T.point(sx, sd * (T.ISL[i] + 0.5)), o = pp.length / 3; pp.push(a[0], a[1], a[2] + z0, a[0], a[1], a[2] + z1); uu.push(-sd * sx / vs, 0, -sd * sx / vs, 1); if (i > i0) { if (sd < 0) ii.push(o - 2, o, o - 1, o - 1, o, o + 1); else ii.push(o - 2, o - 1, o, o - 1, o + 1, o); } }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uu, 2)); g.setIndex(ii); g.computeVertexNormals();
        scene.add(shadowy(new THREE.Mesh(g, mat)));
      }
      // a row of the course's plants (or lamps in the city) along the middle
      for (let i = i0; i <= i1; i += Math.round(260 / T.step)) {
        if (T.ISL[i] < 55) continue;
        const p = T.point(T.s0 + i * T.step, 0), grp = new THREE.Group(); grp.position.set(p[0], p[1], p[2] + 22);
        if (city) { const pole = new THREE.Mesh(new THREE.CylinderGeometry(3, 4, 200, 6).rotateX(Math.PI / 2).translate(0, 0, 100), new THREE.MeshStandardMaterial({ color: 0x3a3f48, metalness: 0.6, roughness: 0.4 })); const lm = new THREE.MeshBasicMaterial({ color: 0xffe2a0 }); lm.color.multiplyScalar(3); const lamp = new THREE.Mesh(new THREE.SphereGeometry(12, 10, 8), lm); lamp.position.z = 205; grp.add(pole, lamp); }
        else if (desert) { const c = new THREE.Mesh(new THREE.CylinderGeometry(12, 14, 110, 8).rotateX(Math.PI / 2).translate(0, 0, 55), new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: 0.7 })); grp.add(c); }
        else if (snow) { const t = new THREE.Mesh(new THREE.ConeGeometry(44, 150, 8).rotateX(Math.PI / 2).translate(0, 0, 80), new THREE.MeshStandardMaterial({ color: 0x2f6e3e, roughness: 0.8, flatShading: true })); grp.add(t); }
        else { const tr = new THREE.Mesh(new THREE.CylinderGeometry(6, 9, 80, 7).rotateX(Math.PI / 2).translate(0, 0, 40), new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.9 })); const cr = new THREE.Mesh(new THREE.IcosahedronGeometry(48, 1).translate(0, 0, 110), new THREE.MeshStandardMaterial({ color: 0x4f9a3c, roughness: 0.75, flatShading: true })); grp.add(tr, cr); }
        grp.traverse((o) => { if (o.isMesh) o.castShadow = true; }); scene.add(grp);
      }
    }
  }
  // start / finish line and gate
  const checker = canvasTex(256, 32, (g) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x * 16, y * 16, 16, 16); } }, false);
  {
    // (an open road: a start gate at the top and a goal gate at the foot)
    for (const [sL, word] of T.open ? [[0, 'START'], [T.length, 'GOAL']] : [[0, 'START   ・   GOAL']]) {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= 1; i++) { const a = T.point(sL - 24 + i * 48, -ROAD_HALF), b = T.point(sL - 24 + i * 48, ROAD_HALF); pos.push(a[0], a[1], a[2] + 3, b[0], b[1], b[2] + 3); uv.push(0, i, 1, i); }
    idx.push(0, 2, 1, 1, 2, 3);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    scene.add(shadowy(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: checker, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })), false, true));
    const banner = canvasTex(1024, 96, (g, w, h) => { g.fillStyle = forest || ruins ? '#6e4a2a' : '#2a2d33'; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 16) for (const y of [0, h - 14]) { g.fillStyle = ((x / 16) + (y ? 1 : 0)) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x, y, 16, 14); } g.fillStyle = '#fff'; g.font = 'bold 56px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(word, w / 2, h / 2 + 2); }, false);
    const gate = new THREE.Group(); const p0 = T.point(sL, 0); gate.position.set(p0[0], p0[1], p0[2]); gate.rotation.z = T.yaw[T.idxAt(sL)];
    const pil = forest ? new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.9 }) : ruins ? new THREE.MeshStandardMaterial({ color: 0x8f8a7e, roughness: 0.95 }) : new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.4, metalness: 0.5 });
    for (const sd of [1, -1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(30, 30, 250), pil); m.position.set(0, sd * (WALL + 16), 125); gate.add(shadowy(m)); }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(16, WALL * 2 + 64, 64), pil); beam.position.z = 240; gate.add(shadowy(beam));
    const bm = new THREE.MeshStandardMaterial({ map: banner, roughness: 0.5, emissive: 0xffffff, emissiveMap: banner, emissiveIntensity: 0.25 });
    for (const sd of [1, -1]) { const pg = new THREE.PlaneGeometry(WALL * 2 + 40, 58).rotateX(Math.PI / 2).rotateZ(sd * Math.PI / 2); const pm = new THREE.Mesh(pg, bm); pm.position.set(sd * 8.5, 0, 240); gate.add(pm); }
    scene.add(gate);
    }
  }
  // the ends of an open road: a barrier across it
  if (T.open) for (const sE of [T.s0 + 40, T.sEnd - 40]) {
    const c = T.point(sE, 0), m = new THREE.Mesh(new THREE.BoxGeometry(30, WALL * 2, 60).translate(0, 0, 30), new THREE.MeshStandardMaterial({ color: 0xd8dce2, roughness: 0.5, metalness: 0.4 }));
    m.position.set(c[0], c[1], c[2]); m.rotation.z = T.yaw[T.idxAt(sE)]; scene.add(shadowy(m));
  }
  // dash panels: scrolling chevrons (glow)
  const chevron = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#ff7a00'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff24a'; for (const y of [8, 72]) { g.beginPath(); g.moveTo(12, y + 46); g.lineTo(64, y); g.lineTo(116, y + 46); g.lineTo(92, y + 46); g.lineTo(64, y + 22); g.lineTo(36, y + 46); g.closePath(); g.fill(); } });
  const dashMat = new THREE.MeshBasicMaterial({ map: chevron, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
  dashMat.color.setScalar(1.6);
  for (const d of T.dash) {
    const pos = [], uv = [], idx = [], n = 6;
    for (let i = 0; i <= n; i++) { const s = d.s + d.len * i / n, a = T.point(s, d.lat - d.half), b = T.point(s, d.lat + d.half), o = pos.length / 3; pos.push(a[0], a[1], a[2] + 4, b[0], b[1], b[2] + 4); uv.push(1, i / n * 2, 0, i / n * 2); if (i) idx.push(o - 2, o, o - 1, o - 1, o, o + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    scene.add(new THREE.Mesh(g, dashMat));
  }
  anim.push((t) => { chevron.offset.y = -t * 1.6; });
  // ramps: the yellow jump and the blue glider launch
  const stripe = (c1, c2) => canvasTex(128, 128, (g, w, h) => { g.fillStyle = c1; g.fillRect(0, 0, w, h); g.fillStyle = c2; for (let i = -2; i < 6; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32 + 16, 0); g.lineTo(i * 32 + 16 + h, h); g.lineTo(i * 32 + h, h); g.closePath(); g.fill(); } });
  const wedge = (s0, len, H, mat, W2 = ROAD_HALF * 0.95) => {
    const pos = [], uv = [], idx = [], n = 10;
    for (let i = 0; i <= n; i++) { const s = s0 + len * i / n, a = T.point(s, -W2), b = T.point(s, W2), h = H * Math.pow(i / n, 1.4), o = pos.length / 3; pos.push(a[0], a[1], a[2] + 2 + h, b[0], b[1], b[2] + 2 + h); uv.push(0, i / n, 3, i / n); if (i) idx.push(o - 2, o, o - 1, o - 1, o, o + 1); }
    const e1 = T.point(s0 + len, -W2), e2 = T.point(s0 + len, W2), o = pos.length / 3;
    pos.push(e1[0], e1[1], e1[2] - 20, e2[0], e2[1], e2[2] - 20); uv.push(0, 0, 3, 0); idx.push(o - 2, o - 1, o, o - 1, o + 1, o);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    scene.add(shadowy(new THREE.Mesh(g, mat)));
  };
  // the yellow jumps: a ramp on part of the road (not right across it), with closed sides
  const rampM = new THREE.MeshStandardMaterial({ map: stripe('#f5c518', '#1a1a1a'), roughness: 0.5, side: THREE.DoubleSide }), rampSideM = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.8, side: THREE.DoubleSide });
  for (const r of T.ramps) {
    const n = 10, top = [], H = 34;
    for (let i = 0; i <= n; i++) { const s = r.s + r.len * i / n, a = T.point(s, r.lat - r.half), b = T.point(s, r.lat + r.half), h = H * Math.pow(i / n, 1.4); top.push(a[0], a[1], a[2] + 2 + h, b[0], b[1], b[2] + 2 + h); }
    const ix = []; for (let i = 1; i <= n; i++) { const o = i * 2; ix.push(o - 2, o, o - 1, o - 1, o, o + 1); }
    const uv = []; for (let i = 0; i <= n; i++) uv.push(0, i / n, r.half / 110, i / n);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(top, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); g.computeVertexNormals();
    scene.add(shadowy(new THREE.Mesh(g, rampM)));
    // the two sides and the back
    const sp = [], si = [];
    for (const k of [0, 1]) { for (let i = 0; i <= n; i++) { const j = (i * 2 + k) * 3; const o = sp.length / 3; sp.push(top[j], top[j + 1], top[j + 2], top[j], top[j + 1], top[j + 2] - 2 - H * Math.pow(i / n, 1.4) - 4); if (i) si.push(o - 2, o, o - 1, o - 1, o, o + 1); } }
    { const j0 = n * 2 * 3, j1 = (n * 2 + 1) * 3, o = sp.length / 3; sp.push(top[j0], top[j0 + 1], top[j0 + 2], top[j0], top[j0 + 1], top[j0 + 2] - H - 8, top[j1], top[j1 + 1], top[j1 + 2], top[j1], top[j1 + 1], top[j1 + 2] - H - 8); si.push(o, o + 1, o + 2, o + 2, o + 1, o + 3); }
    const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); g2.setIndex(si); g2.computeVertexNormals();
    scene.add(shadowy(new THREE.Mesh(g2, rampSideM)));
  }
  if (G) {
    const gm = new THREE.MeshStandardMaterial({ map: stripe('#1aa0ff', '#e8f6ff'), roughness: 0.4, emissive: 0x1a6fff, emissiveIntensity: 0.25, side: THREE.DoubleSide });
    wedge(G.s, G.len, 60, gm, ROAD_HALF + CURB);
    // launch pylons with streamers either side of the glider ramp
    for (const side of [1, -1]) for (const k of [0, 1]) {
      const p = T.point(G.s + k * G.len, side * (ROAD_HALF + 90));
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(6, 8, 260, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.5, roughness: 0.3 }));
      pole.position.set(p[0], p[1], p[2] + 130); scene.add(shadowy(pole));
      const ball = new THREE.Mesh(new THREE.SphereGeometry(16, 16, 10), new THREE.MeshStandardMaterial({ color: 0x2aa8ff, emissive: 0x2aa8ff, emissiveIntensity: 0.9 }));
      ball.position.set(p[0], p[1], p[2] + 268); scene.add(ball);
    }
  }
  // tunnel: a rock tube over the road with light strips
  const rockTex = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#7c776e'; g.fillRect(0, 0, w, h); for (let i = 0; i < 2600; i++) { const v = 90 + Math.random() * 60; g.fillStyle = `rgba(${v},${v - 6},${v - 14},0.6)`; g.fillRect(Math.random() * w, Math.random() * h, 3 + Math.random() * 6, 2 + Math.random() * 4); } });
  const rockMat = new THREE.MeshStandardMaterial({ map: rockTex, roughness: 0.95, side: THREE.DoubleSide });
  if (snow) rockMat.color.set(0xcfe2f4);   // an ice cave
  if (desert) rockMat.color.set(0xe0a46a); // sandstone ruins
  if (forest) { rockMat.map = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#6e4a2a'; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 6) { g.fillStyle = `rgba(${60 + Math.random() * 40},${36 + Math.random() * 24},${18 + Math.random() * 12},0.8)`; g.fillRect(x, 0, 3 + Math.random() * 3, h); } }); }   // a hollow log
  if (ruins) rockMat.color.set(0x6a6660);   // a dark cave
  if (street) { rockMat.map = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#e8e2d6'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(160,190,220,0.8)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 24, h); }); }   // a glass-roofed shopping arcade
  for (const [a, b] of T.tunnels) {
    const segs = 14, pos = [], uv = [], idx = [];
    const n = Math.ceil((b - a) / T.step);
    for (let i = 0; i <= n; i++) {
      const s = a + i * T.step, c = T.point(s, 0), tx = T.tan[T.idxAt(s) * 2], ty = T.tan[T.idxAt(s) * 2 + 1];
      for (let j = 0; j <= segs; j++) { const ang = Math.PI * j / segs, R = WALL + 30; pos.push(c[0] - ty * Math.cos(ang) * R, c[1] + tx * Math.cos(ang) * R, c[2] - 30 + Math.sin(ang) * (R * 0.62) + 30 * Math.sin(ang)); uv.push(j / segs * 4, s / 300); }
      if (i) for (let j = 0; j < segs; j++) { const p0 = (i - 1) * (segs + 1) + j, p1 = p0 + segs + 1; idx.push(p0, p1, p0 + 1, p0 + 1, p1, p1 + 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    scene.add(shadowy(new THREE.Mesh(g, rockMat)));
    // glowing strips along both upper sides, and portal frames
    const lampMat = new THREE.MeshBasicMaterial({ color: ruins ? 0x9a7aff : forest ? 0xc8ff9a : 0xffe2a0 }); lampMat.color.multiplyScalar(2.2);   // (glowing crystals in the cave, glow-moss in the log)
    for (const side of [1, -1]) for (let s = a + 60; s < b; s += 140) { const p = T.point(s, side * (WALL - 40)); const l = new THREE.Mesh(new THREE.BoxGeometry(70, 10, 6), lampMat); l.position.set(p[0], p[1], p[2] + 250); l.rotation.z = T.yaw[T.idxAt(s)]; scene.add(l); }
    for (const s of [a, b]) { const c = T.point(s, 0); const fr = new THREE.Mesh(new THREE.TorusGeometry(WALL + 34, 26, 8, 20, Math.PI).rotateX(Math.PI / 2).scale(1, 1, 0.62), new THREE.MeshStandardMaterial({ color: 0x5a554d, roughness: 0.9 })); fr.position.set(c[0], c[1], c[2] + 0); fr.rotation.z = T.yaw[T.idxAt(s)] + Math.PI / 2; scene.add(shadowy(fr)); }
  }

  // ---- terrain ----
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < N; i++) { minX = Math.min(minX, T.pos[i * 3]); maxX = Math.max(maxX, T.pos[i * 3]); minY = Math.min(minY, T.pos[i * 3 + 1]); maxY = Math.max(maxY, T.pos[i * 3 + 1]); }
  const M = 4800; minX -= M; minY -= M; maxX += M; maxY += M;
  const CELL = lite ? 120 : 90, GX = Math.ceil((maxX - minX) / CELL), GY = Math.ceil((maxY - minY) / CELL);
  const coarse = []; for (let i = 0; i < N; i += 3) if (!T.bridge[i]) coarse.push(i);   // the ground follows the road under a bridge, not the bridge
  const poly = []; for (let i = 0; i < N; i += 6) poly.push([T.pos[i * 3], T.pos[i * 3 + 1]]);
  const inside = (x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const NV = (GX + 1) * (GY + 1);
  const lakeZ = T.def.lake ? (T.def.lake.z ?? T.pos[2] - 60) : 0;
  const pierPts = []; for (const [a, b] of T.piers) for (let s2 = a; s2 <= b; s2 += 120) pierPts.push(T.point(s2, 0));
  const H = new Float32Array(NV), D = new Float32Array(NV), INF = new Uint8Array(NV), GAPV = new Uint8Array(NV), CUTV = new Uint8Array(NV);
  const pos = new Float32Array(NV * 3), col = new Float32Array(NV * 3);
  let last = 0;
  for (let gy = 0; gy <= GY; gy++) for (let gx = 0; gx <= GX; gx++) {
    const x = minX + gx * CELL, y = minY + gy * CELL, v = gy * (GX + 1) + gx;
    let best = last, bd = Infinity;
    if (T.open) { best = T.nearestSample(x, y); bd = (T.pos[best * 3] - x) ** 2 + (T.pos[best * 3 + 1] - y) ** 2; }   // (a long open road: by the grid)
    else for (const i of coarse) { const d = (T.pos[i * 3] - x) ** 2 + (T.pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
    for (let o = -3; o <= 3; o++) { const i = T.open ? Math.min(N - 1, Math.max(0, best + o)) : (best + o + N) % N; if (T.bridge[i]) continue; const d = (T.pos[i * 3] - x) ** 2 + (T.pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
    last = best;
    const d = Math.sqrt(bd) / T.W[best], s = T.s0 + best * T.step;   // (distance in normal-width units: wide stretches push the ground back)
    let tz = T.pos[best * 3 + 2];
    const inf = !T.open && inside(x, y), gap = inGapS(s), tun = inTunnel(s), WLb = T.WL[best];
    // (a banked road tilts its field too: the ground beside it at the height the road would have there)
    if (T.BANK[best]) { const sd = Math.sign(-(x - T.pos[best * 3]) * T.tan[best * 2 + 1] + (y - T.pos[best * 3 + 1]) * T.tan[best * 2]); tz += sd * Math.min(d, WLb) * T.W[best] * T.BANK[best]; }
    if (T.open) {
      // a mountainside: between the stretches of a zigzag the ground slopes from one to the next, not a step half way
      const far = Math.round(2600 / T.step), j2 = T.nearestSample(x, y, (i) => Math.abs(i - best) < far), b2 = j2 < 0 ? Infinity : (T.pos[j2 * 3] - x) ** 2 + (T.pos[j2 * 3 + 1] - y) ** 2;
      if (j2 >= 0) { const d1 = Math.sqrt(bd), d2 = Math.sqrt(b2); if (d2 < d1 + 2600) { const w2 = smooth(WLb + 40, WLb + 300, d1) * (d1 / (d1 + d2)); tz += (T.pos[j2 * 3 + 2] - tz) * w2 * smooth(d1 + 2600, d1 + 900, d2); } }
    }
    const nz = fbm(x / 1900, y / 1900), nz2 = fbm(x / 600 + 9, y / 600 + 3);
    // land height away from the road: rolling infield hills, a lower outer rim that falls to the sea
    let land = T.open ? tz + nz * 180 * smooth(900, 1600, d) + nz2 * 25 : inf ? 60 + nz * 520 * smooth(800, 2600, d) + nz2 * 40 : 30 + nz * 220 * smooth(900, 1600, d) * (1 - smooth(1500, 2500, d)) + nz2 * 25;
    if (tun && !forest) land = Math.max(land, tz + 420 + nz2 * 160);   // the tunnel goes through a hill (the forest's hollow log just lies there)
    let h;
    if (gap) {
      // the inlet under the glider jump: steep cliffs falling to the water
      h = -240 + nz2 * 60;
      if (d > 900) h += (land - h) * smooth(900, 2200, d);
    } else h = tz - 6 + (land - (tz - 6)) * smooth(WLb + 40, WLb + 950, d);
    if (T.open) h += (tz + 500 + nz * 1500 - h) * smooth(1800, 4200, d);   // (a mountain road: the land rises and falls with it)
    else if (!inf && !gap) h += snow || mountain ? (700 + nz * 1400 - h) * smooth(1800, 4200, d) : desert ? (380 + nz * 1000 - h) * smooth(2200, 4600, d) : (-220 - h) * smooth(1700, 2900, d);
    if ((snow || mountain) && inf && !gap) h += nz * 260 * smooth(1400, 3000, d);
    if (desert && !gap) h += Math.sin(x / 520 + nz * 4) * 40 * smooth(WLb + 200, WLb + 900, d);   // rippling dunes
    if (city) h = tun ? h : -6;   // the city stands on flat ground
    // a shortcut's dirt track: the ground runs flat along it
    for (const sc of T.shortcuts) { const r = T.scLocal(sc, x, y); if (r.u > -0.3 && r.u < 1.3) { const w = (1 - smooth(sc.half + 110, sc.half + 420, Math.abs(r.d))) * smooth(-0.3, 0, r.u) * (1 - smooth(1, 1.3, r.u)); if (w > 0) h += (r.z - 14 - h) * w;
      if (sc.gap && r.u > sc.gap[0] - 0.01 && r.u < sc.gap[1] + 0.01 && Math.abs(r.d) < sc.half + 260) h = Math.min(h, r.z - 460 + smooth(sc.half, sc.half + 260, Math.abs(r.d)) * 300);   // (with the pit a jump flies over)
      if (sc.ledge && r.u > sc.ledge[0] + 0.01 && r.u < sc.ledge[1] - 0.01) h = Math.min(h, r.z - 520 + smooth(sc.narrow + 60, sc.narrow + 700, Math.abs(r.d)) * 420); } }   // (and the drop either side of a ledge)
    // the canal under the drawbridge, square across the road
    if (T.drawbridge) { const B = T.drawbridge, al = s - (B.s0 + B.L / 2); if (Math.abs(al) < B.L / 2 + 160) h = Math.min(h, -70 + smooth(B.L / 2 - 40, B.L / 2 + 160, Math.abs(al)) * (h + 70)); }
    // the railway: a level bank square across the road
    if (T.train) { const R = T.train, al = Math.abs((x - R.x) * R.tx + (y - R.y) * R.ty), ac = Math.abs((x - R.x) * R.ax + (y - R.y) * R.ay); if (ac < R.span / 2 + 800 && al < 700) h += (R.z - 8 - h) * (1 - smooth(160, 700, al)); }
    // the lake by the start, and the big peak over it
    const LK = T.def.lake, PK = T.def.peak;
    if (PK) { const pd = Math.hypot(x - PK.x, y - PK.y); h += PK.h * Math.exp(-((pd / PK.r) ** 2)) * smooth(WLb + 300, WLb + 2500, d); }
    if (LK) { const e = Math.hypot((x - LK.x) / LK.rx, (y - LK.y) / LK.ry); if (e < 1.25) h = Math.min(h, lakeZ - 140 + (h - lakeZ + 140) * smooth(0.85, 1.25, e)); }
    if (pierPts.length) { let pd = Infinity; for (const q of pierPts) { const dd = (q[0] - x) ** 2 + (q[1] - y) ** 2; if (dd < pd) pd = dd; } pd = Math.sqrt(pd); if (pd < 1900) h = Math.min(h, -90 + (h + 90) * smooth(WALL + 200, 1900, pd)); }   // water under a pier
    // never above the road itself (a shortcut's flat ground, dunes or hills reaching in over its edge)
    if (!tun && !gap && d < ROAD_HALF + CURB + 130 && !(T.ISL[best] > 0 && d < T.ISL[best] + 30)) h = Math.min(h, T.pos[best * 3 + 2] - 8 - Math.abs(T.BANK[best]) * d * T.W[best]);
    H[v] = h; D[v] = d; INF[v] = inf ? 1 : 0; GAPV[v] = gap ? 1 : 0;
    CUTV[v] = T.shortcuts.some((sc) => { if (sc.shape !== 'cut') return false; const r = T.scLocal(sc, x, y); return r.u > -0.05 && r.u < 1.05 && Math.abs(r.d) < sc.half + 40; }) ? 1 : 0;
    pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = h;
  }
  const idx = [];
  for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) { const a = gy * (GX + 1) + gx, b = a + 1, c = a + GX + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); tg.setIndex(idx); tg.computeVertexNormals();
  const nrm = tg.getAttribute('normal');
  const PAL = {
    seaside: ['#58a83c', '#86c450', '#a8b85a', '#ecd9a0', '#c2a66a', '#8a8478', '#6f6a60', '#62ad45'],
    mountain: ['#4f9a38', '#78b84a', '#9aae56', '#d8c896', '#b49a62', '#8a8478', '#6a655c', '#5aa040'],
    snow: ['#f3f7fc', '#dfe9f5', '#e9eef6', '#e8eef6', '#b9cadc', '#7d8592', '#5f6772', '#e4ecf6'],
    desert: ['#e6c47e', '#d8ae66', '#eed39a', '#e6c47e', '#c9a060', '#b86e44', '#97553a', '#dcb874'],
    city: ['#55585f', '#4a4d54', '#5d6068', '#55585f', '#55585f', '#55585f', '#55585f', '#6a6d74'],
    street: ['#7d8088', '#73767e', '#868991', '#7d8088', '#7d8088', '#7d8088', '#7d8088', '#a7a29a'],
    port: ['#5ea842', '#86c450', '#a8b85a', '#e6d2a0', '#c2a66a', '#8a8478', '#6f6a60', '#a39a8c'],
    forest: ['#3f8a32', '#5aa03c', '#6e8a3a', '#c8b88a', '#8a7a52', '#7a7468', '#5f5a50', '#4a8a36'],
    iroha: ['#8a8a3a', '#a07a34', '#b0703a', '#d8c896', '#8a6a44', '#8a8478', '#6a655c', '#7a8a40'],
    ruins: ['#5a9a44', '#7aac50', '#9aa05a', '#d8c896', '#b49a62', '#8f8a7e', '#6f6a60', '#9a9486'],
  }[tKey];
  const [cGrass, cGrass2, cDry, cSand, cWet, cRock, cRock2, cShoulder] = PAL.map((c) => new THREE.Color(c)), tmp = new THREE.Color();
  for (let v = 0; v < NV; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], h = H[v], d = D[v], slope = nrm.getZ(v);
    if (CUTV[v] && d > ROAD_HALF + CURB) tmp.copy(desert ? cSand : city ? cShoulder : cGrass).lerp(desert ? cDry : cGrass2, vnoise(x / 300, y / 300) * 0.6);   // the rough ground of a cut
    else if (d < ROAD_HALF + CURB + 60 && !GAPV[v]) tmp.copy(cShoulder);
    else if (h < 14) tmp.copy(h < -30 ? cWet : cSand);
    else if (h < 40 && !INF[v]) tmp.copy(cSand).lerp(cGrass, smooth(14, 40, h));
    else { tmp.copy(cGrass).lerp(cGrass2, vnoise(x / 500, y / 500)).lerp(cDry, smooth(0.55, 0.8, vnoise(x / 1300 + 5, y / 1300)) * 0.5); }
    if (slope < 0.78 && h > 0) tmp.lerp(vnoise(x / 200, y / 200) > 0.5 ? cRock : cRock2, smooth(0.78, 0.55, slope));
    col[v * 3] = tmp.r; col[v * 3 + 1] = tmp.g; col[v * 3 + 2] = tmp.b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const detail = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, w, h); for (let i = 0; i < 9000; i++) { const v = 170 + Math.random() * 85; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 2 + Math.random() * 3); } });
  detail.repeat.set(1, 1);
  // terrain UVs: world-space tiling of the detail texture
  const tuv = new Float32Array(NV * 2); for (let v = 0; v < NV; v++) { tuv[v * 2] = pos[v * 3] / 260; tuv[v * 2 + 1] = pos[v * 3 + 1] / 260; }
  tg.setAttribute('uv', new THREE.BufferAttribute(tuv, 2));
  const tm = new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: 0.95 });
  scene.add(shadowy(new THREE.Mesh(tg, tm), false, true));
  const heightAt = (x, y) => { const fx = Math.min(GX - 1e-3, Math.max(0, (x - minX) / CELL)), fy = Math.min(GY - 1e-3, Math.max(0, (y - minY) / CELL)), ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, w = fy - iy, a = iy * (GX + 1) + ix; return H[a] * (1 - u) * (1 - w) + H[a + 1] * u * (1 - w) + H[a + GX + 1] * (1 - u) * w + H[a + GX + 2] * u * w; };
  const cellAt = (x, y) => { const ix = Math.round((x - minX) / CELL), iy = Math.round((y - minY) / CELL); if (ix < 0 || iy < 0 || ix > GX || iy > GY) return -1; return iy * (GX + 1) + ix; };
  const slopeAt = (x, y) => { const v = cellAt(x, y); return v < 0 ? 1 : nrm.getZ(v); };

  // stone paving for the village lanes of the hot-spring town
  let cobbleT = null;
  const cobbleTexOnsen = () => cobbleT || (cobbleT = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#7a7670'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 32) for (let x = (y / 32) % 2 ? -16 : 0; x < w; x += 32) { const v = 110 + Math.random() * 40 | 0; g.fillStyle = `rgb(${v},${v - 4},${v - 10})`; g.fillRect(x + 2, y + 2, 28, 28); } g.fillStyle = 'rgba(255,255,255,0.35)'; for (let i = 0; i < 300; i++) g.fillRect(Math.random() * w, Math.random() * h, 3, 2); }));
  // ---- shortcuts: a dirt track with rocks along both edges ----
  for (const sc of T.shortcuts) {
    // each course its own kind of back way: a sandy beach track, a packed-snow trail, a desert wash, a concrete alley, a dirt track
    const LOOKSC = {
      seaside: { base: '#d8c08a', a: 'rgba(190,160,110,0.7)', b: 'rgba(236,220,180,0.7)', track: 'rgba(150,120,80,0.35)' },
      snow: { base: '#e6edf6', a: 'rgba(200,214,232,0.8)', b: 'rgba(255,255,255,0.8)', track: 'rgba(150,170,200,0.45)' },
      desert: { base: '#c48a52', a: 'rgba(160,104,60,0.7)', b: 'rgba(214,160,104,0.7)', track: 'rgba(120,70,40,0.35)' },
      city: { base: '#5b5e66', a: 'rgba(70,72,80,0.8)', b: 'rgba(110,112,120,0.6)', track: 'rgba(40,42,48,0.4)' },
      mountain: { base: '#9a7a52', a: 'rgba(120,92,60,0.7)', b: 'rgba(176,146,104,0.7)', track: 'rgba(70,52,34,0.35)' },
    }[tKey] || { base: '#9a7a52', a: 'rgba(120,92,60,0.7)', b: 'rgba(176,146,104,0.7)', track: 'rgba(70,52,34,0.35)' };
    const dirt = canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = LOOKSC.base; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 5000; i++) { g.fillStyle = Math.random() < 0.5 ? LOOKSC.a : LOOKSC.b; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 3, 2 + Math.random() * 3); }
      if (city) {   // an alley: cracked concrete slabs, a puddle, yellow edge lines
        g.strokeStyle = 'rgba(30,32,36,0.6)'; g.lineWidth = 2; for (let y = 0; y < h; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y + 6); g.stroke(); }
        g.fillStyle = 'rgba(60,80,110,0.55)'; g.beginPath(); g.ellipse(w * 0.4, h * 0.6, 30, 14, 0.3, 0, 7); g.fill();
        g.fillStyle = '#e8c02a'; g.fillRect(4, 0, 8, h); g.fillRect(w - 12, 0, 8, h);
      } else { g.fillStyle = LOOKSC.track; g.fillRect(w * 0.28, 0, 16, h); g.fillRect(w * 0.66, 0, 16, h); }   // wheel ruts
    });
    // the track itself, along its (possibly bent) line; a jump has no ground over its gap
    const inGapU = (u) => sc.gap && u > sc.gap[0] && u < sc.gap[1];
    const pos2 = [], uv2 = [], idx2 = [], ext = 60 / sc.len, n = Math.max(12, Math.ceil(sc.len / 30));
    let prevU = null;
    for (let i = 0; i <= n; i++) {
      const u = -ext + (1 + ext * 2) * i / n, L0 = sc.scP ? 0 : 0;
      const hw = T.scHalf(sc, u), p = T.scPoint(sc, u, -hw), q = T.scPoint(sc, u, hw), z = T.scPoint(sc, u)[2] + 3, o = pos2.length / 3;
      pos2.push(p[0], p[1], z, q[0], q[1], z); uv2.push(0, u * sc.len / 300, 1, u * sc.len / 300);
      const paveU = (uu) => (sc.kind && sc.kind !== 'jump' && sc.kind !== 'glide' && sc.kind !== 'route' && uu > sc.rough[1]) || (sc.ledge && uu > sc.ledge[0] && uu < sc.ledge[1]);
      if (i && !inGapU(u) && !inGapU(prevU) && !paveU(u) && !paveU(prevU)) idx2.push(o - 2, o - 1, o, o - 1, o + 1, o);
      prevU = u;
    }
    const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3)); g2.setAttribute('uv', new THREE.Float32BufferAttribute(uv2, 2)); g2.setIndex(idx2); g2.computeVertexNormals();
    if (sc.route) scene.add(shadowy(new THREE.Mesh(g2, sc.surface === 'ice' ? new THREE.MeshStandardMaterial({ color: 0x9fd2ee, roughness: 0.05, metalness: 0.15, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }) : new THREE.MeshStandardMaterial({ map: cobbleTexOnsen(), roughness: 0.9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })), false, true));
    else if (sc.shape !== 'cut') scene.add(shadowy(new THREE.Mesh(g2, new THREE.MeshStandardMaterial({ map: dirt, roughness: city ? 0.8 : 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })), false, true));
    // past the rough start of a big shortcut: a paved lane (with walls), or a narrow deck over a drop - planks out over the
    // water in the port, a steel girder over a building site in the city, a rock ledge on the mountain
    if (sc.kind === 'pads' || sc.kind === 'ledge' || sc.ledge) {
      const deckTex = canvasTex(128, 256, (g, w, h) => {
        const onLedge = !!sc.ledge;
        if (onLedge && (port || forest)) { g.fillStyle = '#8a6a44'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 32) { g.fillStyle = 'rgba(40,24,10,0.55)'; g.fillRect(0, y, w, 3); g.fillStyle = 'rgba(255,230,190,0.12)'; g.fillRect(0, y + 4, w, 6); } }
        else if (onLedge && city) { g.fillStyle = '#6c7078'; g.fillRect(0, 0, w, h); g.fillStyle = '#e8c02a'; g.fillRect(0, 0, 12, h); g.fillRect(w - 12, 0, 12, h); for (let y = 0; y < h; y += 24) { g.fillStyle = 'rgba(30,32,36,0.5)'; g.fillRect(16, y, w - 32, 2); } }
        else if (onLedge) { g.fillStyle = desert ? '#b87a4a' : ruins ? '#9a9486' : seaside ? '#9a8a6e' : '#8b867c'; g.fillRect(0, 0, w, h); for (let i = 0; i < 1500; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(60,56,50,0.5)' : 'rgba(190,186,176,0.5)'; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); } }
        else { g.fillStyle = '#4a4c52'; g.fillRect(0, 0, w, h); for (let i = 0; i < 1500; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(30,30,34,0.5)' : 'rgba(110,112,120,0.4)'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); } g.fillStyle = '#e8e8e8'; g.fillRect(4, 0, 6, h); g.fillRect(w - 10, 0, 6, h); }
      });
      // (the paved part of an easy one; the deck over the drop wherever it is narrow - not over a jump's gap)
      const walled = sc.kind === 'pads' || (sc.kind === 'ledge' && !sc.ledge);
      const u0 = walled ? sc.rough[1] : sc.ledge[0], u1 = walled ? 1 + ext : sc.ledge[1];
      const dp = [], du = [], di = [], nn = Math.max(8, Math.ceil(sc.len * (u1 - u0) / 30)), th = sc.ledge ? 70 : 0;
      let prevOk = false;
      for (let i = 0; i <= nn; i++) {
        const u = u0 + (u1 - u0) * i / nn, hw = sc.ledge && u >= sc.ledge[0] && u <= sc.ledge[1] ? sc.narrow : sc.half, p = T.scPoint(sc, u, -hw), q = T.scPoint(sc, u, hw), z = T.scPoint(sc, u)[2] + 4, o = dp.length / 3;
        dp.push(p[0], p[1], z, q[0], q[1], z, p[0], p[1], z - th, q[0], q[1], z - th); du.push(0, u * sc.len / 300, 1, u * sc.len / 300, 0, u * sc.len / 300, 1, u * sc.len / 300);
        const ok = !inGapU(u);
        if (i && ok && prevOk) { di.push(o - 4, o - 3, o, o - 3, o + 1, o); if (th) di.push(o - 4, o, o - 2, o - 2, o, o + 2, o - 3, o - 1, o + 1, o - 1, o + 3, o + 1); }
        prevOk = ok;
      }
      const gd = new THREE.BufferGeometry(); gd.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3)); gd.setAttribute('uv', new THREE.Float32BufferAttribute(du, 2)); gd.setIndex(di); gd.computeVertexNormals();
      scene.add(shadowy(new THREE.Mesh(gd, new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))));
      // a pier stands on posts in the water, a girder on columns
      if (sc.ledge && (port || city)) for (let along = sc.ledge[0] * sc.len + 200; along < sc.ledge[1] * sc.len - 100; along += 420) {
        if (inGapU(along / sc.len)) continue;
        const pp = T.scPoint(sc, along / sc.len), col = new THREE.Mesh(new THREE.CylinderGeometry(port ? 14 : 22, port ? 16 : 22, 600, 8).rotateX(Math.PI / 2).translate(0, 0, -300 - 70), new THREE.MeshStandardMaterial({ color: port ? 0x5a4630 : 0x8a8e96, roughness: 0.8 }));
        col.position.set(pp[0], pp[1], pp[2]); scene.add(shadowy(col));
      }
    }
    // what lines the edges: wooden posts with a rope (beach), snow banks with ice blocks (snow), sandstone rocks
    // (desert), traffic cones and concrete barriers (city), grey rocks (mountain)
    const edge = (() => {
      if (forest) {   // a path between trees
        const t = mergeGeometries([new THREE.CylinderGeometry(7, 10, 90, 7).rotateX(Math.PI / 2).translate(0, 0, 45).toNonIndexed(), new THREE.IcosahedronGeometry(52, 1).translate(0, 0, 120)]);
        return () => new THREE.Mesh(t, new THREE.MeshStandardMaterial({ color: 0x3f8a32, roughness: 0.8, flatShading: true }));
      }
      if ((sc.shape === 'cut' && green) || street) {   // a cut across the grass, or a park path in town: bushes and hedges
        const bush = new THREE.IcosahedronGeometry(34, 1).scale(1.2, 1, 0.8).translate(0, 0, 18), bushM = new THREE.MeshStandardMaterial({ color: 0x4f9a3c, roughness: 0.8, flatShading: true });
        return () => new THREE.Mesh(bush, bushM);
      }
      if (city) {
        const cone = mergeGeometries([new THREE.ConeGeometry(14, 46, 12).rotateX(Math.PI / 2).translate(0, 0, 25), new THREE.BoxGeometry(34, 34, 4).translate(0, 0, 2)]);
        const coneM = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.5 }), barM = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.85 });
        const bar = new THREE.BoxGeometry(80, 22, 38).translate(0, 0, 19);
        return (i) => i % 3 === 0 ? new THREE.Mesh(bar, barM) : new THREE.Mesh(cone, coneM);
      }
      if (snow) {
        const bank = new THREE.IcosahedronGeometry(36, 1).scale(1.4, 1, 0.55), ice = new THREE.BoxGeometry(34, 34, 34);
        const bankM = new THREE.MeshStandardMaterial({ color: 0xf4f8fd, roughness: 0.9, flatShading: true }), iceM = new THREE.MeshStandardMaterial({ color: 0xbfe4f8, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85 });
        return (i) => i % 4 === 2 ? new THREE.Mesh(ice, iceM) : new THREE.Mesh(bank, bankM);
      }
      if (seaside) {
        const post = new THREE.CylinderGeometry(5, 6, 60, 8).rotateX(Math.PI / 2).translate(0, 0, 26), postM = new THREE.MeshStandardMaterial({ color: 0x8a6438, roughness: 0.9 });
        return () => new THREE.Mesh(post, postM);
      }
      const rock = new THREE.DodecahedronGeometry(34, 0).scale(1.2, 1, 0.8), rockM = new THREE.MeshStandardMaterial({ color: desert ? 0xb8683e : 0x8b867c, roughness: 1, flatShading: true });
      return () => new THREE.Mesh(rock, rockM);
    })();
    const step = seaside ? 80 : city ? 110 : 95, tiltable = !(city || seaside);
    for (const sd of (sc.roof ? [] : sc.shape === 'cut' ? [sc.away] : [1, -1])) { let i = 0; for (let along = 40; along < sc.len - 30; along += step, i++) {
      const u = along / sc.len; if (inGapU(u) || (sc.ledge && u > sc.rough[1] - 0.02)) continue;
      const pp = T.scPoint(sc, u, sd * (T.scHalf(sc, u) + 30)), r = edge(i);
      r.position.set(pp[0], pp[1], pp[2] + (tiltable ? 8 : 0));
      if (tiltable) { r.rotation.set(along, along * 1.7, along * 0.3); r.scale.setScalar(0.8 + ((along * 7) % 5) / 10); } else r.rotation.z = pp[3];
      scene.add(shadowy(r));
    } }
    // a covered shortcut: walls along both sides and a roof - a warehouse in the port, a hidden stone passage in the ruins
    if (sc.roof) {
      const wm = new THREE.MeshStandardMaterial({ color: sc.roof === 'stone' ? 0x8f8a7e : 0xa0553a, roughness: 0.9, side: THREE.DoubleSide, flatShading: true });
      const rm = new THREE.MeshStandardMaterial({ color: sc.roof === 'stone' ? 0x7a756a : 0x5a6068, roughness: 0.8, side: THREE.DoubleSide });
      const strip = (latA, latB, zA, zB, mat) => { const ps = [], ix = []; const n2 = Math.max(6, Math.ceil(sc.len / 60)); for (let i = 0; i <= n2; i++) { const u = 0.08 + 0.84 * i / n2, a = T.scPoint(sc, u, latA), b = T.scPoint(sc, u, latB), o = ps.length / 3; ps.push(a[0], a[1], a[2] + zA, b[0], b[1], b[2] + zB); if (i) ix.push(o - 2, o - 1, o, o - 1, o + 1, o); } const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3)); gg.setIndex(ix); gg.computeVertexNormals(); scene.add(shadowy(new THREE.Mesh(gg, mat))); };
      strip(-sc.half - 20, -sc.half - 20, 0, 230, wm); strip(sc.half + 20, sc.half + 20, 0, 230, wm); strip(-sc.half - 40, sc.half + 40, 230, 230, rm);
      const lampM2 = new THREE.MeshBasicMaterial({ color: 0xffe2a0 }); lampM2.color.multiplyScalar(2);
      for (let u = 0.15; u < 0.9; u += 0.18) { const p = T.scPoint(sc, u); const l = new THREE.Mesh(new THREE.BoxGeometry(60, 12, 6), lampM2); l.position.set(p[0], p[1], p[2] + 222); l.rotation.z = p[3]; scene.add(l); }
    }
    // a jump: a boost pad, then a ramp, then the gap
    const strip = (u0, u1, w, lift, mat, nn = 8) => {
      const ps = [], us = [], ix = [];
      for (let i = 0; i <= nn; i++) { const u = u0 + (u1 - u0) * i / nn, h = lift(i / nn), p = T.scPoint(sc, u, -w), q = T.scPoint(sc, u, w), z = T.scPoint(sc, u)[2] + 4, o = ps.length / 3; ps.push(p[0], p[1], z + h, q[0], q[1], z + h); us.push(1, i / nn * 2, 0, i / nn * 2); if (i) ix.push(o - 2, o - 1, o, o - 1, o + 1, o); }
      const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3)); gg.setAttribute('uv', new THREE.Float32BufferAttribute(us, 2)); gg.setIndex(ix); gg.computeVertexNormals();
      const m = new THREE.Mesh(gg, mat); scene.add(m); return m;
    };
    if (sc.dash) strip(sc.dash[0], sc.dash[1], 80, () => 1, dashMat);
    for (const pd of sc.pads || []) strip(pd[0], pd[1], Math.min(80, T.scHalf(sc, pd[0]) - 20), () => 1, dashMat);
    if (sc.glide) {
      strip(sc.glide[0], sc.glide[1], sc.half * 0.85, (t) => 30 * Math.pow(t, 1.4), new THREE.MeshStandardMaterial({ map: stripe('#1e7be0', '#e8f4ff'), roughness: 0.5, side: THREE.DoubleSide }), 10);
      const e = T.scPoint(sc, sc.gap[1]), lip = new THREE.Mesh(new THREE.BoxGeometry(30, T.scHalf(sc, sc.gap[1] + 0.001) * 2, 30), new THREE.MeshStandardMaterial({ color: 0x1e7be0, roughness: 0.6 })); lip.position.set(e[0], e[1], e[2] - 12); lip.rotation.z = e[3]; scene.add(shadowy(lip));
    }
    if (sc.ramp) {
      strip(sc.ramp[0], sc.ramp[1], T.scHalf(sc, sc.ramp[0]) * 0.85, (t) => 44 * Math.pow(t, 1.4), new THREE.MeshStandardMaterial({ map: stripe('#f5c518', '#1a1a1a'), roughness: 0.5, side: THREE.DoubleSide }), 10);
      // the far side of the gap: a lip so the landing is clear
      const e = T.scPoint(sc, sc.gap[1]), lip = new THREE.Mesh(new THREE.BoxGeometry(30, T.scHalf(sc, sc.gap[1] + 0.001) * 2, 30), new THREE.MeshStandardMaterial({ color: 0xf5c518, roughness: 0.6 })); lip.position.set(e[0], e[1], e[2] - 12); lip.rotation.z = e[3]; scene.add(shadowy(lip));
    }
  }

  // ---- bridges where the course crosses itself: a deck under the road and piers that keep clear of the road below ----
  {
    const deckM = new THREE.MeshStandardMaterial({ color: snow ? 0xc9d2dc : (port || forest) ? 0x8a6a44 : city ? 0x7a7e86 : 0xd6d2c8, roughness: 0.8 });
    const ranges = []; let a0 = -1;
    for (let i = 0; i <= N; i++) { const b = i < N && T.bridge[i]; if (b && a0 < 0) a0 = i; if (!b && a0 >= 0) { ranges.push([a0 - 12, i + 12]); a0 = -1; } }
    for (const [i0, i1] of ranges) {
      const pos = [], idx = [], W = WALL + 14, TH = 46;
      for (let i = i0; i <= i1; i++) {
        const s = T.s0 + i * T.step, l = T.point(s, W), r = T.point(s, -W), o = pos.length / 3;
        // per sample: left-top, left-bottom, right-bottom, right-top
        pos.push(l[0], l[1], l[2] - 2, l[0], l[1], l[2] - TH, r[0], r[1], r[2] - TH, r[0], r[1], r[2] - 2);
        if (i > i0) { const p = o - 4; idx.push(p + 1, o + 1, p + 2, p + 2, o + 1, o + 2, p, o, p + 1, p + 1, o, o + 1, p + 3, p + 2, o + 3, o + 3, p + 2, o + 2); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, deckM); m.material.side = THREE.DoubleSide; scene.add(shadowy(m));
      // piers down to the ground, skipping any that would stand on the road underneath
      for (let i = i0 + 20; i < i1 - 10; i += 30) for (const side of [1, -1]) {
        const s = T.s0 + i * T.step, p = T.point(s, side * (WALL - 90));
        let clear = true;
        for (let j = 0; j < N; j += 2) { if (T.bridge[j]) continue; const d = Math.hypot(T.pos[j * 3] - p[0], T.pos[j * 3 + 1] - p[1]); if (d < WALL + 90 && T.pos[j * 3 + 2] < p[2] - 150) { clear = false; break; } }
        if (!clear) continue;
        const gz = heightAt(p[0], p[1]), top = p[2] - TH;
        if (top - gz < 30) continue;
        const pier = new THREE.Mesh(new THREE.BoxGeometry(70, 70, top - gz + 40), deckM); pier.position.set(p[0], p[1], (top + gz - 40) / 2); pier.rotation.z = T.yaw[i % N]; scene.add(shadowy(pier));
      }
    }
  }

  // ---- sea: shiny, with moving ripples ----
  const waterN = noiseNormalMap(256, 8, 2.2); waterN.repeat.set(60, 60);
  // (the snow course has a frozen lake in the ravine instead: pale, glassy ice that does not ripple)
  const wm = snow ? new THREE.MeshStandardMaterial({ color: 0xbfe2f4, roughness: 0.12, metalness: 0.05, normalMap: waterN, normalScale: new THREE.Vector2(0.08, 0.08) })
    : new THREE.MeshStandardMaterial({ color: 0x1b78b8, roughness: 0.06, metalness: 0.1, normalMap: waterN, normalScale: new THREE.Vector2(0.35, 0.35), transparent: true, opacity: 0.9 });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(90000, 90000), wm); water.visible = (seaside || snow || mountain) && !T.open; water.position.set((minX + maxX) / 2, (minY + maxY) / 2, -30); water.receiveShadow = true; scene.add(water);
  if (!snow) anim.push((t) => { waterN.offset.set(t * 0.006, t * 0.004); });
  if (T.def.lake) { const LK = T.def.lake, lk = new THREE.Mesh(new THREE.CircleGeometry(1, 64), LK.frozen ? new THREE.MeshStandardMaterial({ color: 0xa9d6f0, roughness: 0.06, metalness: 0.12 }) : wm); lk.scale.set(LK.rx * 1.3, LK.ry * 1.3, 1); lk.position.set(LK.x, LK.y, lakeZ); lk.receiveShadow = true; scene.add(lk); }

  // ---- vegetation and props (instanced) ----
  const offTrack = (x, y, margin) => { const l = T.locate(x, y); return Math.abs(l.lat) > T.WL[l.idx] + margin && T.railClear(x, y, 140) && !(T.inGap(l.s) && Math.abs(l.lat) < T.WL[l.idx] + 900) && !T.shortcuts.some((sc) => { const r = T.scLocal(sc, x, y); return r.u > -0.1 && r.u < 1.1 && Math.abs(r.d) < sc.half + margin; }); };
  const place = (count, test, tries = count * 30) => { const out = []; for (let i = 0; i < tries && out.length < count; i++) { const x = minX + rnd() * (maxX - minX), y = minY + rnd() * (maxY - minY), h = heightAt(x, y); if (test(x, y, h)) out.push([x, y, h, rnd()]); } return out; };
  const inst = (geo, mat, spots, scale = (r) => 1, extra) => {
    const m = new THREE.InstancedMesh(geo, mat, spots.length); const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), zA = new THREE.Vector3(0, 0, 1);
    spots.forEach(([x, y, h, r], i) => { const s = scale(r); q.setFromAxisAngle(zA, r * 6.283); sc.set(s, s, s); p.set(x, y, h - 3); mt.compose(p, q, sc); m.setMatrixAt(i, mt); if (extra) extra(m, i, r); });
    m.castShadow = true; m.receiveShadow = true; scene.add(m); return m;
  };
  // the port town: colourful houses with pitched roofs on the land beside the road
  if (port) {
    const cols = [0xf2d58a, 0xe8b4a0, 0xa8d0e6, 0xf6f2ea, 0xc8e0a8, 0xf0c0d0];
    const spots = place(lite ? 120 : 260, (x, y, h) => { const l = T.locate(x, y); return h > 8 && Math.abs(l.lat) > T.WL[l.idx] + 180 && Math.abs(l.lat) < T.WL[l.idx] + 1500 && T.scClear(x, y, 300) && slopeAt(x, y) > 0.8; }, 30000);
    const win = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(60,80,110,0.85)'; for (const [x, y] of [[20, 20], [76, 20], [20, 76], [76, 76]]) g.fillRect(x, y, 32, 34); g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, h - 6, w, 6); });
    const roofM = new THREE.MeshStandardMaterial({ color: 0xb8503a, roughness: 0.8 });
    const body = new THREE.BoxGeometry(220, 180, 220).translate(0, 0, 110), roofG = new THREE.CylinderGeometry(150, 150, 190, 3).rotateX(Math.PI / 2).rotateY(Math.PI / 2).scale(0.85, 1, 0.5).translate(0, 0, 250);
    cols.forEach((c, k) => {
      const mine = spots.filter((_, i) => i % cols.length === k);
      const m = new THREE.MeshStandardMaterial({ color: c, map: win, roughness: 0.85 });
      const a = new THREE.InstancedMesh(body, m, mine.length), b = new THREE.InstancedMesh(roofG, roofM, mine.length);
      const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), zA = new THREE.Vector3(0, 0, 1);
      mine.forEach(([x, y, hh, r], i) => { const l = T.locate(x, y); q.setFromAxisAngle(zA, l.yaw); const sc = 0.8 + r * 0.5; mt.compose(new THREE.Vector3(x, y, hh - 4), q, new THREE.Vector3(sc, sc, sc * (1 + (i % 3) * 0.35))); a.setMatrixAt(i, mt); b.setMatrixAt(i, mt); });
      for (const o of [a, b]) { o.castShadow = true; o.receiveShadow = true; scene.add(o); }
    });
  }
  // the ruins: stone arches over the road here and there, broken columns among the trees
  if (ruins) {
    const stoneM = new THREE.MeshStandardMaterial({ color: 0x9a9486, roughness: 0.95, flatShading: true });
    for (let s = 900; s < T.length - 600; s += 2600) {
      if (inGapS(s) || inTunnel(s) || T.bridge[T.idxAt(s)]) continue;
      const c = T.point(s, 0), w = (WALL + 60) * T.wsAt(s), arch = new THREE.Group(); arch.position.set(c[0], c[1], c[2]); arch.rotation.z = T.yaw[T.idxAt(s)];
      for (const sd of [1, -1]) { const col = new THREE.Mesh(new THREE.BoxGeometry(80, 80, 420).translate(0, 0, 210), stoneM); col.position.y = sd * w; arch.add(shadowy(col)); }
      const top = new THREE.Mesh(new THREE.BoxGeometry(100, w * 2 + 80, 70).translate(0, 0, 455), stoneM); arch.add(shadowy(top));
      scene.add(arch);
    }
    const colSpots = place(lite ? 40 : 90, (x, y, h) => offTrack(x, y, 120) && ((l) => Math.abs(l.lat) < T.WL[l.idx] + 1400)(T.locate(x, y)) && slopeAt(x, y) > 0.85);
    inst(new THREE.CylinderGeometry(30, 34, 260, 10).rotateX(Math.PI / 2).translate(0, 0, 120), stoneM, colSpots, (r) => 0.5 + r * 0.9);
    inst(new THREE.BoxGeometry(120, 60, 50).translate(0, 0, 20), stoneM, place(lite ? 40 : 80, (x, y, h) => offTrack(x, y, 120) && slopeAt(x, y) > 0.85), (r) => 0.6 + r);
  }
  // broadleaf trees: three blobs on a trunk
  const trunkG = new THREE.CylinderGeometry(6, 10, 90, 7).rotateX(Math.PI / 2).translate(0, 0, 45);
  const crownG = mergeGeometries([new THREE.IcosahedronGeometry(56, 1).translate(0, 0, 120), new THREE.IcosahedronGeometry(40, 1).translate(30, 18, 96), new THREE.IcosahedronGeometry(38, 1).translate(-26, -14, 100)]);
  const pineG = mergeGeometries([new THREE.ConeGeometry(52, 110, 8).rotateX(Math.PI / 2).translate(0, 0, 90), new THREE.ConeGeometry(40, 90, 8).rotateX(Math.PI / 2).translate(0, 0, 145), new THREE.ConeGeometry(26, 70, 8).rotateX(Math.PI / 2).translate(0, 0, 190)]);
  const barkM = new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.9 });
  const leafM = new THREE.MeshStandardMaterial({ color: 0x4f9a3c, roughness: 0.75, flatShading: true });
  const pineM = new THREE.MeshStandardMaterial({ color: 0x2f6e3e, roughness: 0.8, flatShading: true });
  // (いろは坂: woods all down the mountainside, close to the road)
  const treeSpots = (desert || city) ? [] : iroha ? place(lite ? 1200 : 3200, (x, y, h) => slopeAt(x, y) > 0.7 && offTrack(x, y, 150) && ((l) => Math.abs(l.lat) < T.WL[l.idx] + 3200)(T.locate(x, y)) && !(T.def.lake && Math.hypot((x - T.def.lake.x) / T.def.lake.rx, (y - T.def.lake.y) / T.def.lake.ry) < 1.1), 120000)
    : place(forest ? (lite ? 700 : 1500) : onsen ? (lite ? 500 : 1200) : (lite ? 260 : 520), (x, y, h) => (onsen || h > 45) && slopeAt(x, y) > 0.8 && offTrack(x, y, forest ? 110 : onsen ? 160 : 230) && !(onsen && ((l) => (l.s < 4600 || l.s > T.length - 2800) && Math.abs(l.lat) < 1500)(T.locate(x, y))));   // the forest: big trees close to the road
  for (const tr of T.trees) treeSpots.push([tr.x, tr.y, heightAt(tr.x, tr.y), tr.r + tr.k * 0.9, tr.r]);   // (r over 5 marks one: its trunk as thick as it is solid)   // (the solid ones beside the road, always broad trees)
  const broadT = (s) => (s[4] ? true : iroha ? s[3] > 0.22 : s[2] < 360 || s[3] < 0.3);
  const broad = snow ? [] : treeSpots.filter(broadT), pines = snow ? treeSpots : treeSpots.filter((s) => !broadT(s));
  const leafCol = new THREE.Color();
  inst(trunkG, barkM, treeSpots, (r) => (r > 5 ? Math.floor(r) / 10 : (forest ? 1.6 : iroha ? 1.1 : 0.8) + r * 0.6));
  // autumn leaves on いろは坂: maple red, orange, yellow, with some still green
  const AUTUMN = ['#d8341c', '#e8561a', '#f08a1a', '#f4b42a', '#e6d03a', '#c42a1c', '#78a03a'];
  if (iroha) leafM.color.set(0xffffff);   // (the instance colours are the leaf colours)
  inst(crownG, leafM, broad, (r) => (r > 5 ? Math.floor(r) / 14 : (forest ? 1.6 : iroha ? 1.1 : 0.8) + r * 0.6), (m, i, r) => { if (r > 5) r = r % 1; if (iroha) leafCol.set(AUTUMN[Math.floor(r * 997) % AUTUMN.length]); else leafCol.setHSL(0.25 + r * 0.08, 0.5, 0.33 + r * 0.1); m.setColorAt(i, leafCol); });
  inst(pineG, pineM, pines, (r) => (forest ? 1.6 : 0.8) + r * 0.6);
  if (snow) {
    // snow lying on each tier of the pines
    const capG = mergeGeometries([new THREE.ConeGeometry(42, 40, 8).rotateX(Math.PI / 2).translate(0, 0, 128), new THREE.ConeGeometry(32, 34, 8).rotateX(Math.PI / 2).translate(0, 0, 175), new THREE.ConeGeometry(21, 32, 8).rotateX(Math.PI / 2).translate(0, 0, 214)]);
    inst(capG, new THREE.MeshStandardMaterial({ color: 0xf6f9fd, roughness: 0.85, flatShading: true }), pines, (r) => 0.8 + r * 0.6);
  }
  // palms on the beaches
  const palmTrunk = (() => { const parts = []; for (let i = 0; i < 6; i++) parts.push(new THREE.CylinderGeometry(6 - i * 0.5, 7 - i * 0.5, 30, 7).rotateX(Math.PI / 2).translate(i * i * 0.9, 0, 15 + i * 28)); return mergeGeometries(parts); })();
  const palmLeaves = (() => { const parts = []; for (let i = 0; i < 7; i++) { const g = new THREE.PlaneGeometry(110, 26, 4, 1); const p = g.getAttribute('position'); for (let k = 0; k < p.count; k++) { const x = p.getX(k) + 55; p.setXYZ(k, x, p.getY(k) * (1 - x / 140), -0.004 * x * x); } g.rotateZ(i / 7 * Math.PI * 2).translate(30, 0, 182); parts.push(g); } const m = mergeGeometries(parts); m.computeVertexNormals(); return m; })();
  const palmLeafM = new THREE.MeshStandardMaterial({ color: 0x3f9a3a, roughness: 0.7, side: THREE.DoubleSide });
  const palmSpots = !seaside ? [] : place(lite ? 50 : 110, (x, y, h) => h > 2 && h < 46 && offTrack(x, y, 200) && slopeAt(x, y) > 0.85);
  inst(palmTrunk, barkM, palmSpots, (r) => 0.85 + r * 0.4); inst(palmLeaves, palmLeafM, palmSpots, (r) => 0.85 + r * 0.4);
  // flowers and bushes near the road
  const flowerG = new THREE.SphereGeometry(7, 6, 4).translate(0, 0, 6);
  const flowerSpots = !green ? [] : place(lite ? 600 : 1800, (x, y, h) => h > 30 && slopeAt(x, y) > 0.85 && offTrack(x, y, 60) && T.locate(x, y).lat ** 2 < (WALL + 1400) ** 2);
  const fCols = ['#ffd23a', '#ff6a8a', '#ffffff', '#ff8a2a', '#c86aff'];
  const flowers = inst(flowerG, new THREE.MeshStandardMaterial({ roughness: 0.6 }), flowerSpots, (r) => 0.7 + r * 0.8, (m, i, r) => { leafCol.set(fCols[Math.floor(r * 997) % fCols.length]); m.setColorAt(i, leafCol); });
  flowers.castShadow = false;
  const bushG = new THREE.IcosahedronGeometry(30, 1).scale(1, 1, 0.7).translate(0, 0, 14);
  inst(bushG, leafM, !green ? [] : place(lite ? 120 : 300, (x, y, h) => h > 30 && offTrack(x, y, 120)), (r) => 0.6 + r * 0.9, (m, i, r) => { leafCol.setHSL(0.27 + r * 0.06, 0.55, 0.3 + r * 0.08); m.setColorAt(i, leafCol); });
  // rocks: on cliffs and slopes and along the shore
  const rockG = new THREE.DodecahedronGeometry(40, 0).scale(1.3, 1, 0.75);
  inst(rockG, new THREE.MeshStandardMaterial({ color: desert ? 0xb8754a : 0x8b867c, roughness: 1, flatShading: true }), city ? [] : place(lite ? 120 : 260, (x, y, h) => (slopeAt(x, y) < 0.8 || (h > -40 && h < 10)) && offTrack(x, y, 120)), (r) => 0.5 + r * 1.6);

  // ---- track-side dressing ----
  // what stands beside the road, as the place has it (no circuit flags, grandstand or pit tents): street lamps in
  // the towns, red-and-white marker poles in the snow, torches in the ruins; the forest and the open roads need none
  {
    const spots = [];
    for (let s = 300, k = 0; s < T.length; s += 460, k++) {
      if (inGapS(s) || inTunnel(s) || T.bridge[T.idxAt(s)]) continue;
      const side = k % 2 ? 1 : -1, p = T.point(s, side * (WALL + 40));
      if (!T.scClear(p[0], p[1], 60)) continue;
      spots.push([p, s, side]);
    }
    if ((port || street) && !lite) {
      const poleM2 = new THREE.MeshStandardMaterial({ color: port ? 0x2b2f36 : 0x5a6068, metalness: 0.5, roughness: 0.4 }), lampM = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
      for (const [p] of spots) { const g = new THREE.Group(); g.position.set(p[0], p[1], p[2]); const pole = new THREE.Mesh(new THREE.CylinderGeometry(3, 4, 190, 6).rotateX(Math.PI / 2).translate(0, 0, 95), poleM2); const lamp = new THREE.Mesh(new THREE.SphereGeometry(12, 10, 8), lampM); lamp.position.z = 196; g.add(shadowy(pole), lamp); scene.add(g); }
    }
    if (snow) {
      const mk = canvasTex(8, 64, (g, w, h) => { for (let y = 0; y < h; y += 8) { g.fillStyle = (y / 8) % 2 ? '#ffffff' : '#e23a2a'; g.fillRect(0, y, w, 8); } }, false), mkM = new THREE.MeshStandardMaterial({ map: mk, roughness: 0.6 });
      for (const [p] of spots) { const m = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 150, 6).rotateX(Math.PI / 2), mkM); m.position.set(p[0], p[1], p[2] + 70); scene.add(shadowy(m)); }
    }
    if (ruins) {
      const stoneM = new THREE.MeshStandardMaterial({ color: 0x8f8a7e, roughness: 0.95 }), fireM = new THREE.MeshBasicMaterial({ color: 0xffa040 }); fireM.color.multiplyScalar(2.5);
      const fires = [];
      for (const [p] of spots) { const g = new THREE.Group(); g.position.set(p[0], p[1], p[2]); const post = new THREE.Mesh(new THREE.BoxGeometry(26, 26, 110).translate(0, 0, 55), stoneM); const bowl = new THREE.Mesh(new THREE.CylinderGeometry(18, 10, 16, 8).rotateX(Math.PI / 2).translate(0, 0, 118), stoneM); const fire = new THREE.Mesh(new THREE.ConeGeometry(12, 34, 7).rotateX(Math.PI / 2).translate(0, 0, 140), fireM); g.add(shadowy(post), shadowy(bowl), fire); fires.push(fire); scene.add(g); }
      anim.push((t) => { fires.forEach((f, i) => { const k = 0.85 + Math.sin(t * 11 + i * 2.1) * 0.12 + Math.sin(t * 23 + i) * 0.06; f.scale.set(1, 1, k); }); });
    }
  }
  // いろは坂: a sign before each hairpin with its letter of the iroha (い, ろ, は, ...), on the outside of the bend
  if (iroha && T.def.hairpins) {
    const KANA = 'いろはにほへとちりぬるをわかよたれそつねならむうゐのおくやまけふこえてあさきゆめみしゑひもせす';
    const postM = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.5, roughness: 0.4 });
    T.def.hairpins.forEach((hp, k) => {
      const tex = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1f5fd6'; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12); g.fillStyle = '#1a1a1a'; g.font = 'bold 84px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(KANA[k], w / 2, h / 2 + 4); }, false);
      const l = T.locate(hp.from[0], hp.from[1]), sS = l.s - 500, side = -Math.sign(T.curvAhead(l.s, 1200)) || 1;   // the outside of the coming bend
      const p = T.point(sS, side * (WALL + 70)), grp = new THREE.Group(); grp.position.set(p[0], p[1], p[2]); grp.rotation.z = T.yaw[T.idxAt(sS)];
      const post = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 160, 8).rotateX(Math.PI / 2).translate(0, 0, 80), postM);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(90, 90).rotateX(Math.PI / 2).rotateZ(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide }));
      board.position.z = 190; grp.add(shadowy(post), shadowy(board)); scene.add(grp);
    });
  }
  // ---- the hot-spring town: wooden inns along the main street and the village lanes, lanterns, the railway ----
  const gates = [];
  if (onsen) {
    const parts = { wall: [], wood: [], roof: [], snowT: [], paper: [] };
    const tf = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 0, 1);
    const put = (key, geo, x, y, z, yaw) => { tf.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, yaw), new THREE.Vector3(1, 1, 1)); parts[key].push(geo.clone().applyMatrix4(tf)); };
    // an inn: plaster walls on a dark wooden frame, a dark gabled roof with snow on it, two floors now and then
    const inn = (x, y, yaw, r) => {
      const w = 340 + r * 160, dd = 260, fl = r > 0.5 ? 2 : 1, H = 150 * fl, gz = heightAt(x, y);
      put('wall', new THREE.BoxGeometry(w - 20, dd - 20, H + 200).translate(0, 0, (H - 200) / 2), x, y, gz, yaw);   // (down into the ground on a slope)
      for (const sx of [-1, 1]) put('wood', new THREE.BoxGeometry(14, dd, H).translate(sx * (w / 2 - 7), 0, H / 2), x, y, gz, yaw);
      for (let f = 1; f <= fl; f++) put('wood', new THREE.BoxGeometry(w, dd + 6, 12).translate(0, 0, f * 150 - 6), x, y, gz, yaw);
      const half = dd / 2 + 30, rise = 90, slope = Math.hypot(half, rise), ang = Math.atan2(rise, half);
      for (const sd of [-1, 1]) {
        const roofG = new THREE.BoxGeometry(w + 60, slope, 12).rotateX(-sd * ang).translate(0, sd * half / 2, H + rise / 2);
        put('roof', roofG, x, y, gz, yaw);
        put('snowT', new THREE.BoxGeometry(w + 40, slope * 0.9, 8).rotateX(-sd * ang).translate(0, sd * half / 2, H + rise / 2 + 9), x, y, gz, yaw);
      }
      // a paper lantern by the door
      const fx = x + Math.cos(yaw - Math.PI / 2) * (dd / 2 + 6), fy = y + Math.sin(yaw - Math.PI / 2) * (dd / 2 + 6);
      put('paper', new THREE.CylinderGeometry(16, 16, 34, 10).rotateX(Math.PI / 2), fx, fy, gz + 110, yaw);
    };
    const R = (k) => ((Math.sin(k * 12.9898) * 43758.5453) % 1 + 1) % 1;
    // the main street (round the start) and the village lanes, houses facing the way
    let k = 0;
    for (let sx = -2600; sx < 4400; sx += 560) for (const sd of [1, -1]) { const p = T.point(sx, sd * (WALL + 230)); if (!T.scClear(p[0], p[1], 120)) continue; inn(p[0], p[1], T.yaw[T.idxAt(sx)] + (sd > 0 ? 0 : Math.PI), R(k++)); }
    for (const sc of T.shortcuts) if (sc.route && sc.surface !== 'ice') for (let along = 300; along < sc.len - 300; along += 560) for (const sd of [1, -1]) {
      const p = T.scPoint(sc, along / sc.len, sd * (sc.half + 240)); if (Math.abs(T.locate(p[0], p[1]).lat) < WALL + 200) continue;
      inn(p[0], p[1], p[3] + (sd > 0 ? 0 : Math.PI), R(k++));
    }
    const mats = { wall: new THREE.MeshStandardMaterial({ color: 0xe9e2d2, roughness: 0.9 }), wood: new THREE.MeshStandardMaterial({ color: 0x4a3020, roughness: 0.8 }), roof: new THREE.MeshStandardMaterial({ color: 0x3a3e46, roughness: 0.7 }), snowT: new THREE.MeshStandardMaterial({ color: 0xf6f9fd, roughness: 0.9 }), paper: new THREE.MeshStandardMaterial({ color: 0xffb060, emissive: 0xff8a2a, emissiveIntensity: 0.9, roughness: 0.6 }) };
    for (const key in parts) if (parts[key].length) scene.add(shadowy(new THREE.Mesh(mergeGeometries(parts[key].map((g) => g.index ? g.toNonIndexed() : g)), mats[key])));
    // lanterns on posts along the main street
    const lantG = [], postG = [];
    for (let sx = -2400; sx < 4400; sx += 320) for (const sd of [1, -1]) { const p = T.point(sx, sd * (WALL + 50)); const z = p[2]; postG.push(new THREE.CylinderGeometry(5, 6, 170, 6).rotateX(Math.PI / 2).translate(p[0], p[1], z + 85).toNonIndexed()); lantG.push(new THREE.CylinderGeometry(18, 18, 40, 10).rotateX(Math.PI / 2).translate(p[0], p[1], z + 180).toNonIndexed()); }
    scene.add(shadowy(new THREE.Mesh(mergeGeometries(postG), mats.wood))); scene.add(new THREE.Mesh(mergeGeometries(lantG), mats.paper));
    // strings of paper lanterns across the main street
    const wireG = [], lanG = [], poleG = [];
    for (let sx = -2300; sx < 4300; sx += 420) {
      const a = T.point(sx, WALL + 30), b = T.point(sx, -WALL - 30), z = Math.max(a[2], b[2]) + 300, dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
      for (const p of [a, b]) poleG.push(new THREE.CylinderGeometry(6, 7, z - p[2] + 20, 6).rotateX(Math.PI / 2).translate(p[0], p[1], (z + p[2]) / 2).toNonIndexed());
      wireG.push(new THREE.BoxGeometry(len, 2, 2).rotateZ(ang).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z).toNonIndexed());
      for (let t = 0.08; t < 0.95; t += 0.12) { const sag = Math.sin(Math.PI * t) * 34; lanG.push(new THREE.CylinderGeometry(13, 13, 30, 8).rotateX(Math.PI / 2).translate(a[0] + dx * t, a[1] + dy * t, z - sag - 22).toNonIndexed()); }
    }
    scene.add(shadowy(new THREE.Mesh(mergeGeometries(poleG), mats.wood))); scene.add(new THREE.Mesh(mergeGeometries(wireG), mats.wood));
    scene.add(new THREE.Mesh(mergeGeometries(lanG), new THREE.MeshStandardMaterial({ color: 0xff7040, emissive: 0xff4a1a, emissiveIntensity: 0.8, roughness: 0.6 })));
    // a big red torii over the road where it starts to climb into the hills
    {
      const sT = 0.335 * T.length, c = T.point(sT, 0), yw = T.yaw[T.idxAt(sT)], half = T.wallAt(sT) * T.wsAt(sT) + 40, gp = new THREE.Group(); gp.position.set(c[0], c[1], c[2]); gp.rotation.z = yw; scene.add(gp);
      const red = new THREE.MeshStandardMaterial({ color: 0xc8321e, roughness: 0.6 }), blk = new THREE.MeshStandardMaterial({ color: 0x1e1e22, roughness: 0.6 });
      for (const sd of [1, -1]) { const pl = new THREE.Mesh(new THREE.CylinderGeometry(26, 30, 560, 12).rotateX(Math.PI / 2).translate(0, sd * half, 280), red); gp.add(shadowy(pl)); }
      gp.add(shadowy(new THREE.Mesh(new THREE.BoxGeometry(46, half * 2 + 70, 30).translate(0, 0, 470), red)));
      gp.add(shadowy(new THREE.Mesh(new THREE.BoxGeometry(60, half * 2 + 200, 36).translate(0, 0, 545), blk)));
      gp.add(shadowy(new THREE.Mesh(new THREE.BoxGeometry(56, half * 2 + 170, 22).translate(0, 0, 518), red)));
    }
    // steam (ゆけむり) rising from the hot springs beside the street: soft puffs that drift up and fade
    {
      const puffT = canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, false);
      const vents = []; for (let sx = -2000; sx < 4200; sx += 900) for (const sd of [1, -1]) { const p = T.point(sx + (sd > 0 ? 0 : 450), sd * (WALL + 120)); vents.push(p); }
      const puffs = [];
      for (const v of vents) {
        const pool = new THREE.Mesh(new THREE.CircleGeometry(70, 20), new THREE.MeshStandardMaterial({ color: 0x8fd0d8, roughness: 0.1 })); pool.position.set(v[0], v[1], heightAt(v[0], v[1]) + 4); scene.add(pool);
        for (let i = 0; i < (lite ? 3 : 6); i++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffT, transparent: true, depthWrite: false, opacity: 0.6 })); sp.userData = { v, ph: i / 6 }; scene.add(sp); puffs.push(sp); }
      }
      anim.push((t) => { for (const sp of puffs) { const f = (t * 0.22 + sp.userData.ph) % 1, v = sp.userData.v; sp.position.set(v[0] + Math.sin(t * 0.7 + sp.userData.ph * 9) * 30 * f, v[1], heightAt(v[0], v[1]) + 30 + f * 420); sp.scale.setScalar(80 + f * 260); sp.material.opacity = 0.55 * Math.sin(Math.PI * f); } });
    }
  }
  // patches of slush or mud over the road (the inside of the bends, mostly)
  // shallow sea water over the beach
  for (const q of T.surfaces) if (q.kind === 'water') {
    const ps = [], ix = [], n = Math.ceil((q.s1 - q.s0) / 60);
    for (let i = 0; i <= n; i++) { const sx = q.s0 + (q.s1 - q.s0) * i / n, a = T.point(sx, q.lo), b = T.point(sx, q.hi), o = ps.length / 3; ps.push(a[0], a[1], T.point(sx, 0)[2] + 2, b[0], b[1], T.point(sx, 0)[2] + 2); if (i) ix.push(o - 2, o - 1, o, o - 1, o + 1, o); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3)); g.setIndex(ix); g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x4fb8d8, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.7, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })));
  }
  for (const q of T.surfaces) if (q.kind === 'slush' || q.kind === 'mud') {
    const mud = q.kind === 'mud', tex = canvasTex(128, 128, (g, w, h) => { g.fillStyle = mud ? '#5a4128' : '#d8dde4'; g.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) { g.fillStyle = mud ? (Math.random() < 0.5 ? 'rgba(40,28,16,0.6)' : 'rgba(120,96,64,0.5)') : (Math.random() < 0.5 ? 'rgba(150,160,175,0.6)' : 'rgba(255,255,255,0.7)'); g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 0, 7); g.fill(); } });
    const lo = Math.max(-ROAD_HALF, q.lo), hi = Math.min(ROAD_HALF, q.hi), ps = [], us = [], ix = [], n = Math.ceil((q.s1 - q.s0) / 40);
    for (let i = 0; i <= n; i++) { const sx = q.s0 + (q.s1 - q.s0) * i / n, a = T.point(sx, lo), b = T.point(sx, hi), o = ps.length / 3; ps.push(a[0], a[1], a[2] + 5, b[0], b[1], b[2] + 5); us.push(0, sx / 300, (hi - lo) / 300, sx / 300); if (i) ix.push(o - 2, o - 1, o, o - 1, o + 1, o); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(ps, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(us, 2)); g.setIndex(ix); g.computeVertexNormals();
    scene.add(shadowy(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: mud ? 0.5 : 0.95, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })), false, true));
  }
  // the drawbridge: a leaf of road (planks and rails) hinged on the near side of the canal, lifted from the race
  let leaf = null;
  if (T.drawbridge) {
    const B = T.drawbridge, h0 = T.point(B.s0, 0), yw = T.yaw[T.idxAt(B.s0)], wd = T.wallAt(B.s0) * T.wsAt(B.s0);
    leaf = new THREE.Group(); leaf.position.set(h0[0], h0[1], h0[2]); leaf.rotation.order = 'ZYX'; leaf.rotation.z = yw; scene.add(leaf);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(B.L, wd * 2, 24).translate(B.L / 2, 0, -12), new THREE.MeshStandardMaterial({ map: canvasTex(128, 256, (g, w, h) => { g.fillStyle = '#6a5038'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) { g.fillStyle = 'rgba(30,20,10,0.5)'; g.fillRect(0, y, w, 2); } }), roughness: 0.85 }));
    leaf.add(shadowy(deck));
    const railM = new THREE.MeshStandardMaterial({ color: 0x2a3040, metalness: 0.5, roughness: 0.4 });
    for (const sd of [1, -1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(B.L, 10, 50).translate(B.L / 2, sd * (wd - 5), 25), railM); leaf.add(shadowy(r)); }
    // a counterweight tower at the hinge, each side
    for (const sd of [1, -1]) { const p = T.point(B.s0 - 40, sd * (T.wallAt(B.s0) + 60)); const tw = new THREE.Mesh(new THREE.BoxGeometry(90, 90, 380).translate(0, 0, 190), new THREE.MeshStandardMaterial({ color: 0x7a3a2a, roughness: 0.8 })); tw.position.set(p[0], p[1], p[2]); tw.rotation.z = yw; scene.add(shadowy(tw)); }
  }
  // the railway: rails and sleepers across the road, and a crossing gate on each side with red lights
  if (T.train) {
    const R = T.train, ang = Math.atan2(R.ay, R.ax), railG = [], slG = [];
    for (const o of [-38, 38]) railG.push(new THREE.BoxGeometry(R.span + 1600, 8, 10).translate(0, o, 5).toNonIndexed());
    for (let u = -R.span / 2 - 800; u < R.span / 2 + 800; u += 110) slG.push(new THREE.BoxGeometry(26, 110, 8).translate(u, 0, 0).toNonIndexed());
    const railM = new THREE.MeshStandardMaterial({ color: 0x6a6e76, metalness: 0.6, roughness: 0.4 }), slM = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.9 });
    for (const [geos, m] of [[railG, railM], [slG, slM]]) { const mm = new THREE.Mesh(mergeGeometries(geos), m); mm.position.set(R.x, R.y, R.z + 2); mm.rotation.z = ang; scene.add(shadowy(mm, false, true)); }
    const postM = new THREE.MeshStandardMaterial({ color: 0x222226, roughness: 0.5 }), armM = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 }), stripeM = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6 });
    for (const sd of [1, -1]) {   // before and after the rails, on the right of each way in
      const along = sd * 260, lat = -sd * (ROAD_HALF + 70), p = T.point(R.s + along, lat), gp = new THREE.Group(); gp.position.set(p[0], p[1], p[2]); gp.rotation.z = T.yaw[T.idxAt(R.s + along)] + (sd > 0 ? Math.PI : 0); scene.add(gp);
      gp.add(shadowy(new THREE.Mesh(new THREE.CylinderGeometry(8, 9, 260, 8).rotateX(Math.PI / 2).translate(0, 0, 130), postM)));
      const lights = []; for (const lx of [-26, 26]) { const l = new THREE.Mesh(new THREE.SphereGeometry(12, 10, 8), new THREE.MeshBasicMaterial({ color: 0x401010 })); l.position.set(-14, lx, 230); gp.add(l); lights.push(l); }
      // the arm: pivots at the post, across the lane
      const pivot = new THREE.Group(); pivot.position.set(0, 0, 120); gp.add(pivot);
      const arm = new THREE.Group(); pivot.add(arm);
      for (let i = 0; i < 6; i++) { const seg = new THREE.Mesh(new THREE.BoxGeometry(10, 60, 10), i % 2 ? stripeM : armM); seg.position.set(0, 30 + i * 60 * 0 + i * 60, 0); arm.add(seg); }
      arm.rotation.z = 0; gates.push({ pivot, lights, sd });
    }
  }
  // lighthouse on the east cape
  if (seaside) {
    const lx = maxX - M + 1900, ly = (minY + maxY) / 2 - 600, lh = Math.max(0, heightAt(lx, ly));
    const lt = new THREE.Group(); lt.position.set(lx, ly, lh);
    const white = new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.5 }), red = new THREE.MeshStandardMaterial({ color: 0xd8342c, roughness: 0.5 }), lamp = new THREE.MeshBasicMaterial({ color: 0xfff2b0 }), rock = new THREE.MeshStandardMaterial({ color: 0x7d7a72, roughness: 1, flatShading: true });
    lamp.color.multiplyScalar(2);
    const base = new THREE.Mesh(new THREE.DodecahedronGeometry(300, 0), rock); base.scale.set(1.3, 1.1, 0.5); base.position.z = -50; lt.add(shadowy(base));
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(58 - i * 4, 62 - i * 4, 80, 20).rotateX(Math.PI / 2), i % 2 ? red : white); m.position.z = 60 + i * 80; lt.add(shadowy(m)); }
    const lm = new THREE.Mesh(new THREE.CylinderGeometry(36, 36, 50, 16).rotateX(Math.PI / 2), lamp); lm.position.z = 565; lt.add(lm);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(50, 60, 16).rotateX(Math.PI / 2), red); cap.position.z = 620; lt.add(shadowy(cap));
    scene.add(lt);
  }
  // sailing boats on the sea and hot-air balloons in the sky
  if (seaside) {
    const boats = [];
    for (let i = 0; i < 6; i++) {
      const b = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(140, 46, 26), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xffffff : 0x2a5fb0, roughness: 0.5 })); hull.position.z = 6; b.add(shadowy(hull));
      const sail = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 20), new THREE.Vector3(0, 0, 200), new THREE.Vector3(-70, 0, 20)]), new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 0.6 }));
      sail.geometry.computeVertexNormals(); b.add(shadowy(sail));
      const a = rnd() * 6.28, r = Math.max(maxX - minX, maxY - minY) / 2 - 800 + rnd() * 1500;
      b.position.set((minX + maxX) / 2 + Math.cos(a) * r, (minY + maxY) / 2 + Math.sin(a) * r * 0.75, -30); b.rotation.z = rnd() * 6.28;
      scene.add(b); boats.push(b);
    }
    anim.push((t) => boats.forEach((b, i) => { b.position.z = -30 + Math.sin(t * 1.3 + i) * 4; b.rotation.x = Math.sin(t * 1.1 + i * 2) * 0.05; }));
    const balloons = [];
    const stripes = (c1, c2) => canvasTex(256, 64, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? c1 : c2; g.fillRect(i * w / 8, 0, w / 8, h); } }, true);
    const bcols = [['#e2302a', '#ffd23a'], ['#1f5fd6', '#ffffff'], ['#2fbf4a', '#ffcf2a'], ['#c86aff', '#ff8ac8']];
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Group();
      const env = new THREE.Mesh(new THREE.SphereGeometry(110, 24, 16).scale(1, 1, 1.2).translate(0, 0, 160), new THREE.MeshStandardMaterial({ map: stripes(...bcols[i]), roughness: 0.6 })); b.add(shadowy(env));
      const basket = new THREE.Mesh(new THREE.BoxGeometry(40, 40, 30), new THREE.MeshStandardMaterial({ color: 0x8a5a2a, roughness: 0.9 })); b.add(basket);
      b.position.set(minX + M + rnd() * (maxX - minX - 2 * M), minY + M + rnd() * (maxY - minY - 2 * M), 1500 + rnd() * 900);
      scene.add(b); balloons.push([b, b.position.z, rnd() * 6]);
    }
    anim.push((t) => balloons.forEach(([b, z, ph]) => { b.position.z = z + Math.sin(t * 0.3 + ph) * 60; b.rotation.z = t * 0.05 + ph; }));
  }
  // desert: cacti beside the road, pyramids and red mesas on the horizon
  if (desert) {
    const cactus = mergeGeometries([
      new THREE.CylinderGeometry(9, 11, 120, 8).rotateX(Math.PI / 2).translate(0, 0, 60),
      new THREE.CylinderGeometry(6, 6, 34, 8).rotateZ(Math.PI / 2).translate(16, 0, 62), new THREE.CylinderGeometry(6, 6, 40, 8).rotateX(Math.PI / 2).translate(30, 0, 82),
      new THREE.CylinderGeometry(6, 6, 26, 8).rotateZ(Math.PI / 2).translate(-13, 0, 48), new THREE.CylinderGeometry(6, 6, 34, 8).rotateX(Math.PI / 2).translate(-24, 0, 64),
    ]);
    inst(cactus, new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: 0.7 }), place(lite ? 120 : 260, (x, y, h) => h > -20 && slopeAt(x, y) > 0.85 && offTrack(x, y, 150)), (r) => 0.7 + r * 0.8);
    const stone = new THREE.MeshStandardMaterial({ color: 0xe3c58a, roughness: 0.9, flatShading: true });
    const bx = (minX + maxX) / 2, by = (minY + maxY) / 2;
    for (const [px, py, sz] of [[bx - 1200, by + 2600, 1400], [bx + 900, by + 3400, 900], [bx - 3000, by + 3800, 700]]) {
      const pyr = new THREE.Mesh(new THREE.ConeGeometry(sz, sz * 0.95, 4).rotateX(Math.PI / 2).rotateZ(Math.PI / 4), stone);
      // keep the pyramids clear of the road
      const l = T.locate(px, py); if (Math.abs(l.lat) < T.WL[l.idx] + sz * 0.8 || !T.scClear(px, py, sz * 0.8)) continue;
      pyr.position.set(px, py, heightAt(px, py) + sz * 0.45); scene.add(shadowy(pyr));
    }
  }
  // city: blocks of tall buildings with lit windows, street lamps along the road
  if (street) {
    // a shopping street by day: two- to four-storey shops close to the pavement, each with an awning and a sign
    const words = ['CAFE', 'BAKERY', 'BOOKS', 'FLOWERS', 'RAMEN', 'SHOES', 'TOYS', 'FRUIT', 'SUSHI', 'MUSIC', 'TEA', 'PIZZA'];
    const cols = ['#e8b4a0', '#f2d58a', '#a8d0e6', '#c8e0a8', '#f0c0d0', '#e6e0d0', '#d8c0a0', '#b8c8f0'];
    const spots = place(lite ? 160 : 360, (x, y, h) => { const l = T.locate(x, y); return Math.abs(l.lat) > T.WL[l.idx] + 200 && Math.abs(l.lat) < T.WL[l.idx] + 1100 && T.scClear(x, y, 300); }, 30000);
    for (let k = 0; k < 6; k++) {
      const tex = canvasTex(256, 256, (g, w, h) => {
        g.fillStyle = cols[k]; g.fillRect(0, 0, w, h);
        g.fillStyle = 'rgba(70,90,120,0.85)'; for (let y = 20; y < h - 100; y += 52) for (let x = 20; x < w; x += 60) g.fillRect(x, y, 34, 32);
        g.fillStyle = '#3a3f48'; g.fillRect(0, h - 80, w, 80); g.fillStyle = 'rgba(200,230,255,0.8)'; g.fillRect(16, h - 70, w - 32, 56);
        for (let x = 0; x < w; x += 32) { g.fillStyle = (x / 32) % 2 ? '#ffffff' : ['#e2302a', '#1f8a4a', '#1f5fd6', '#f2a20a', '#8a3ac8', '#e25a8a'][k]; g.fillRect(x, h - 108, 32, 26); }
        g.fillStyle = '#ffffff'; g.fillRect(40, h - 142, w - 80, 30); g.fillStyle = '#2a2d33'; g.font = 'bold 24px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(words[k * 2 % words.length], w / 2, h - 126);
      }, false);
      const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }), roof = new THREE.MeshStandardMaterial({ color: 0x6a5a50, roughness: 0.85 });
      const g = new THREE.BoxGeometry(300, 360, 260).rotateX(Math.PI / 2).translate(0, 0, 180);   // (built Y-up, then stood up so the signs read upright)
      const mine = spots.filter((_, i) => i % 6 === k);
      const im = new THREE.InstancedMesh(g, [m, m, roof, roof, m, m], mine.length);
      const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), zA = new THREE.Vector3(0, 0, 1);
      mine.forEach(([x, y, hh, r], i) => { const l = T.locate(x, y); const room = Math.abs(l.lat) - T.WL[l.idx] - 60; const sc = Math.min(1, room / 220); q.setFromAxisAngle(zA, l.yaw + (l.lat > 0 ? -Math.PI / 2 : Math.PI / 2)); mt.compose(new THREE.Vector3(x, y, -6), q, new THREE.Vector3(sc, sc, 0.7 + r * 0.8)); im.setMatrixAt(i, mt); });
      im.castShadow = true; im.receiveShadow = true; scene.add(im);
    }
  }
  if (city && !street) {
    const winTex = (lit) => canvasTex(128, 256, (g, w, h) => { g.fillStyle = '#1c2230'; g.fillRect(0, 0, w, h); for (let y = 8; y < h; y += 16) for (let x = 6; x < w; x += 14) { const on = Math.random() < lit; g.fillStyle = on ? ['#ffe7a8', '#ffd27a', '#bfe6ff'][Math.floor(Math.random() * 3)] : '#2a3244'; g.fillRect(x, y, 8, 10); } });
    const kinds = [[300, 300, 900], [400, 260, 1400], [260, 260, 600], [500, 400, 1900], [320, 320, 1100]];
    const spots = place(lite ? 140 : 320, (x, y, h) => { const l = T.locate(x, y); return Math.abs(l.lat) > T.WL[l.idx] + 320 && T.scClear(x, y, 420); }, 20000);
    kinds.forEach(([w, d2, h2], k) => {
      const tex = winTex(0.45); tex.repeat.set(Math.max(1, Math.round(w / 90)), Math.max(1, Math.round(h2 / 180)));
      const m = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.9, roughness: 0.6 });
      const roof = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.8 });
      const g = new THREE.BoxGeometry(w, d2, h2).translate(0, 0, h2 / 2);
      const mine = spots.filter((_, i) => i % kinds.length === k);
      const im = new THREE.InstancedMesh(g, [m, m, m, m, roof, roof], mine.length);
      const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), zA = new THREE.Vector3(0, 0, 1);
      // the box must stay off the road: shrink it to the free space, turn it square to the nearest road
      mine.forEach(([x, y, hh, r], i) => { const l = T.locate(x, y); const room = Math.abs(l.lat) - T.WL[l.idx] - 120; const sc = Math.min(1, room / (Math.max(w, d2) * 0.75)); q.setFromAxisAngle(zA, l.yaw); mt.compose(new THREE.Vector3(x, y, -6), q, new THREE.Vector3(sc, sc, 0.6 + r * 0.8)); im.setMatrixAt(i, mt); });
      im.castShadow = true; im.receiveShadow = true; scene.add(im);
    });
    // street lamps: a pole and a glowing lamp every so often on both sides
    const poleG = new THREE.CylinderGeometry(3, 4, 220, 6).rotateX(Math.PI / 2).translate(0, 0, 110);
    const lampM = new THREE.MeshBasicMaterial({ color: 0xffe2a0 }); lampM.color.multiplyScalar(3);
    const lamps = [], poles = [];
    for (let sl = 200, k = 0; sl < T.length; sl += 420, k++) for (const side of [1, -1]) { const p = T.point(sl, side * (T.wallAt(sl) + 30)); if (!T.scClear(p[0], p[1], 40)) continue; poles.push([p[0], p[1], p[2], 0]); lamps.push([p[0] - T.tan[T.idxAt(sl) * 2 + 1] * side * -40, p[1] + T.tan[T.idxAt(sl) * 2] * side * -40, p[2] + 212, 0]); }
    inst(poleG, new THREE.MeshStandardMaterial({ color: 0x3a3f48, metalness: 0.6, roughness: 0.4 }), poles);
    const lm = inst(new THREE.SphereGeometry(12, 10, 8), lampM, lamps); lm.castShadow = false;
  }

  // falling snow: a box of flakes that travels with the camera
  let snowfall = null;
  if (snow) {
    const n = lite ? 1500 : 4000, B = 1600, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { p[i * 3] = (rnd() - 0.5) * B * 2; p[i * 3 + 1] = (rnd() - 0.5) * B * 2; p[i * 3 + 2] = rnd() * B; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const flake = canvasTex(32, 32, (c, w, h) => { const gr = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = gr; c.fillRect(0, 0, w, h); }, false);
    snowfall = new THREE.Points(g, new THREE.PointsMaterial({ size: 7, map: flake, transparent: true, depthWrite: false, opacity: 0.9 }));
    snowfall.frustumCulled = false; scene.add(snowfall);
    snowfall.userData = { B, t0: 0 };
  }
  // each flake has a fixed spot in a 2B-wide box tiled over the world; it falls and sways, and is drawn at the copy
  // of its box nearest to the camera, so the snow surrounds the camera without moving with it
  const base = snowfall ? Float32Array.from(snowfall.geometry.attributes.position.array) : null;
  const wrap = (v, B) => ((v % (2 * B)) + 2 * B) % (2 * B) - B;
  const followSnow = (cam, t, sheltered = false) => {
    if (!snowfall) return;
    snowfall.visible = !sheltered;   // no snow inside the ice cave
    if (sheltered) return;
    const { B } = snowfall.userData, arr = snowfall.geometry.attributes.position.array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i] = wrap(base[i] + Math.sin(t * 0.6 + i) * 40 - cam.x, B);
      arr[i + 1] = wrap(base[i + 1] + Math.cos(t * 0.5 + i) * 40 - cam.y, B);
      arr[i + 2] = wrap(base[i + 2] - t * 140 - cam.z, B * 0.5);
    }
    snowfall.position.set(cam.x, cam.y, cam.z);
    snowfall.geometry.attributes.position.needsUpdate = true;
  };
  return { heightAt, update: (t) => { for (const f of anim) f(t); }, followSnow, gates, leaf, bounds: { minX, minY, maxX, maxY, pad: M } };
}
