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
  const SKY = { seaside: [[0.16, 0.42, 0.86], [0.70, 0.86, 0.98], 0.52, 0], mountain: [[0.18, 0.44, 0.84], [0.74, 0.87, 0.97], 0.5, 0], snow: [[0.30, 0.50, 0.80], [0.86, 0.91, 0.97], 0.44, 0], desert: [[0.18, 0.46, 0.86], [0.96, 0.86, 0.70], 0.68, 0], city: [[0.015, 0.02, 0.06], [0.07, 0.09, 0.20], 0.74, 1] }[theme] || null;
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
  const snow = theme === 'snow';     // スノーピーク: snow, pines, a frozen ravine, mountains all round
  const desert = theme === 'desert'; // デザートキャニオン: sand dunes, red mesas, cacti, pyramids
  const city = theme === 'city';     // ナイトシティ: flat streets, tall lit buildings, street lamps, a flyover
  const seaside = theme === 'seaside';
  const mountain = theme === 'mountain';   // マウンテンパス: green peaks all round, a lake in the valley, switchbacks
  const green = seaside || mountain;
  const N = T.N, G = T.glider;
  const inGapS = (s) => T.inGap(((s % T.length) + T.length) % T.length);
  const inTunnel = (s) => T.tunnels.some(([a, b]) => s >= a && s <= b);
  const anim = [];   // per-frame updaters (water, flags, balloons, boats)
  const shadowy = (m, cast = true, recv = true) => { m.castShadow = cast; m.receiveShadow = recv; return m; };

  // ---- ribbons along the centreline (skipping the glider gap) ----
  const ribbon = (lat0, lat1, dz0, dz1, vScale, mat, { uScale = 1, skipGap = true, vertical = false } = {}) => {
    const pos = [], uv = [], idx = []; let prevOk = false;
    for (let i = 0; i <= N; i++) {
      const s = i * T.step, ok = !(skipGap && inGapS(s));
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
  const asphalt = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#4b4e55'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 16000; i++) { const v = 60 + Math.random() * 50; g.fillStyle = `rgba(${v},${v},${v + 6},0.8)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    g.fillStyle = 'rgba(20,20,24,0.08)'; for (let i = 0; i < 6; i++) { g.fillRect(w * (0.18 + i * 0.13) + Math.random() * 8, 0, 22 + Math.random() * 18, h); } // worn racing lines
    g.fillStyle = '#ececec'; g.fillRect(10, 0, 12, h); g.fillRect(w - 22, 0, 12, h);
    g.fillStyle = 'rgba(236,236,236,0.85)'; for (let y = 0; y < h; y += 128) g.fillRect(w / 2 - 4, y, 8, 64);
  });
  const roadMat = new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.82, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  shadowy(ribbon(-ROAD_HALF, ROAD_HALF, 2, 2, 640, roadMat), false, true);
  const curbTex = canvasTex(64, 128, (g, w, h) => { g.fillStyle = snow ? '#2a6fe0' : city ? '#f2c12a' : '#e8342a'; g.fillRect(0, 0, w, h / 2); g.fillStyle = '#f6f6f6'; g.fillRect(0, h / 2, w, h / 2); g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, 0, 6, h); });
  const curbMat = new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  shadowy(ribbon(ROAD_HALF, ROAD_HALF + CURB, 2.5, 5, 110, curbMat), false, true);
  shadowy(ribbon(-ROAD_HALF - CURB, -ROAD_HALF, 5, 2.5, 110, curbMat), false, true);
  // barriers: blue/white advertising panels on a concrete foot, both faces, skipping the gap and the tunnel
  const wallTex = canvasTex(512, 64, (g, w, h) => {
    const panels = [['#1f5fd6', '#ffffff', 'ARENA'], ['#ffffff', '#e2302a', 'KART'], ['#ffcf2a', '#1a1a1a', 'GP'], ['#e2302a', '#ffffff', { snow: 'SNOW', desert: 'DESERT', city: 'CITY', mountain: 'MOUNTAIN' }[theme] || 'SEASIDE']];
    panels.forEach(([bg, fg, t], i) => { g.fillStyle = bg; g.fillRect(i * 128, 0, 128, h); g.fillStyle = fg; g.font = 'bold 34px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, i * 128 + 64, h / 2 + 2); });
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, h - 6, w, 6);
  });
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.55 });
  const footMat = new THREE.MeshStandardMaterial({ color: 0xbfc3c9, roughness: 0.9 });
  for (const side of [1, -1]) {
    // each face gets its own one-sided strip, with the texture running the other way on the back, so text reads right
    const make = (z0, z1, mat, vs) => {
      for (const face of [1, -1]) {
        const pos = [], uv = [], idx = []; let prev = false;
        for (let i = 0; i <= N; i++) {
          const s = i * T.step, ok = !inGapS(s) && !inTunnel(s) && !T.wallGap(s, side), a = T.point(s, side * (WALL + face * -0.5)), o = pos.length / 3;
          pos.push(a[0], a[1], a[2] + z0, a[0], a[1], a[2] + z1); uv.push(face * side * s / vs, 0, face * side * s / vs, 1);
          if (i > 0 && ok && prev) { if (face * side > 0) idx.push(o - 2, o, o - 1, o - 1, o, o + 1); else idx.push(o - 2, o - 1, o, o - 1, o + 1, o); }
          prev = ok;
        }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
        scene.add(shadowy(new THREE.Mesh(g, mat), true, true));
      }
    };
    make(-40, 6, footMat, 400); make(6, 44, wallMat, 1300);
  }
  // start / finish line and gate
  const checker = canvasTex(256, 32, (g) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x * 16, y * 16, 16, 16); } }, false);
  {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= 1; i++) { const a = T.point(-24 + i * 48, -ROAD_HALF), b = T.point(-24 + i * 48, ROAD_HALF); pos.push(a[0], a[1], a[2] + 3, b[0], b[1], b[2] + 3); uv.push(0, i, 1, i); }
    idx.push(0, 2, 1, 1, 2, 3);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    scene.add(shadowy(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: checker, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })), false, true));
    const banner = canvasTex(1024, 96, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#1b2f8a'); gr.addColorStop(0.5, '#2c52d8'); gr.addColorStop(1, '#1b2f8a'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#ffd23a'; g.fillRect(0, 0, w, 7); g.fillRect(0, h - 7, w, 7); g.fillStyle = '#fff'; g.font = 'bold 56px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('START   ・   GOAL', w / 2, h / 2 + 2); }, false);
    const gate = new THREE.Group(); const p0 = T.point(0, 0); gate.position.set(p0[0], p0[1], p0[2]); gate.rotation.z = T.yaw[0];
    const pil = new THREE.MeshStandardMaterial({ color: 0xe9edf3, roughness: 0.35, metalness: 0.5 });
    for (const sd of [1, -1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(30, 30, 250), pil); m.position.set(0, sd * (WALL + 16), 125); gate.add(shadowy(m)); }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(16, WALL * 2 + 64, 64), pil); beam.position.z = 240; gate.add(shadowy(beam));
    const bm = new THREE.MeshStandardMaterial({ map: banner, roughness: 0.5, emissive: 0xffffff, emissiveMap: banner, emissiveIntensity: 0.25 });
    for (const sd of [1, -1]) { const pg = new THREE.PlaneGeometry(WALL * 2 + 40, 58).rotateX(Math.PI / 2).rotateZ(sd * Math.PI / 2); const pm = new THREE.Mesh(pg, bm); pm.position.set(sd * 8.5, 0, 240); gate.add(pm); }
    scene.add(gate);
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
  for (const r of T.ramps) wedge(r.s, r.len, 34, new THREE.MeshStandardMaterial({ map: stripe('#f5c518', '#1a1a1a'), roughness: 0.5, side: THREE.DoubleSide }));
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
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe2a0 }); lampMat.color.multiplyScalar(2.2);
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
  const H = new Float32Array(NV), D = new Float32Array(NV), INF = new Uint8Array(NV), GAPV = new Uint8Array(NV);
  const pos = new Float32Array(NV * 3), col = new Float32Array(NV * 3);
  let last = 0;
  for (let gy = 0; gy <= GY; gy++) for (let gx = 0; gx <= GX; gx++) {
    const x = minX + gx * CELL, y = minY + gy * CELL, v = gy * (GX + 1) + gx;
    let best = last, bd = Infinity;
    for (const i of coarse) { const d = (T.pos[i * 3] - x) ** 2 + (T.pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
    for (let o = -3; o <= 3; o++) { const i = (best + o + N) % N; if (T.bridge[i]) continue; const d = (T.pos[i * 3] - x) ** 2 + (T.pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
    last = best;
    const d = Math.sqrt(bd), s = best * T.step, tz = T.pos[best * 3 + 2], inf = inside(x, y), gap = inGapS(s), tun = inTunnel(s);
    const nz = fbm(x / 1900, y / 1900), nz2 = fbm(x / 600 + 9, y / 600 + 3);
    // land height away from the road: rolling infield hills, a lower outer rim that falls to the sea
    let land = inf ? 60 + nz * 520 * smooth(800, 2600, d) + nz2 * 40 : 30 + nz * 220 * smooth(900, 1600, d) * (1 - smooth(1500, 2500, d)) + nz2 * 25;
    if (tun) land = Math.max(land, tz + 420 + nz2 * 160);   // the tunnel goes through a hill
    let h;
    if (gap) {
      // the inlet under the glider jump: steep cliffs falling to the water
      h = -240 + nz2 * 60;
      if (d > 900) h += (land - h) * smooth(900, 2200, d);
    } else h = tz - 6 + (land - (tz - 6)) * smooth(WALL + 40, WALL + 950, d);
    if (!inf && !gap) h += snow || mountain ? (700 + nz * 1400 - h) * smooth(1800, 4200, d) : desert ? (380 + nz * 1000 - h) * smooth(2200, 4600, d) : (-220 - h) * smooth(1700, 2900, d);
    if ((snow || mountain) && inf && !gap) h += nz * 260 * smooth(1400, 3000, d);
    // a shortcut's dirt track: the ground runs flat along it
    for (const sc of T.shortcuts) { const r = T.scLocal(sc, x, y); if (r.u > -0.3 && r.u < 1.3) { const w = (1 - smooth(sc.half, sc.half + 380, Math.abs(r.d))) * smooth(-0.3, 0, r.u) * (1 - smooth(1, 1.3, r.u)); if (w > 0) h += (r.z - 4 - h) * w; } }
    if (desert && !gap) h += Math.sin(x / 520 + nz * 4) * 40 * smooth(WALL + 200, WALL + 900, d);   // rippling dunes
    if (city) h = tun ? h : -6;   // the city stands on flat ground
    H[v] = h; D[v] = d; INF[v] = inf ? 1 : 0; GAPV[v] = gap ? 1 : 0;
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
  }[theme];
  const [cGrass, cGrass2, cDry, cSand, cWet, cRock, cRock2, cShoulder] = PAL.map((c) => new THREE.Color(c)), tmp = new THREE.Color();
  for (let v = 0; v < NV; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], h = H[v], d = D[v], slope = nrm.getZ(v);
    if (d < WALL + 60 && !GAPV[v]) tmp.copy(cShoulder);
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

  // ---- shortcuts: a dirt track with rocks along both edges ----
  for (const sc of T.shortcuts) {
    const dirt = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#9a7a52'; g.fillRect(0, 0, w, h); for (let i = 0; i < 5000; i++) { const v = Math.random(); g.fillStyle = v < 0.5 ? 'rgba(120,92,60,0.7)' : 'rgba(176,146,104,0.7)'; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 3, 2 + Math.random() * 3); } g.fillStyle = 'rgba(70,52,34,0.35)'; g.fillRect(w * 0.28, 0, 16, h); g.fillRect(w * 0.66, 0, 16, h); });
    const n = 16, ext = 60, pos2 = [], uv2 = [], idx2 = [], nx = -sc.uy, ny = sc.ux;
    for (let i = 0; i <= n; i++) {
      const u = i / n, along = -ext + (sc.len + ext * 2) * u, cx = sc.a[0] + sc.ux * along, cy = sc.a[1] + sc.uy * along, z = sc.a[2] + (sc.b[2] - sc.a[2]) * Math.min(1, Math.max(0, along / sc.len)) + 3, o = pos2.length / 3;
      pos2.push(cx - nx * sc.half, cy - ny * sc.half, z, cx + nx * sc.half, cy + ny * sc.half, z); uv2.push(0, along / 300, 1, along / 300);
      if (i) idx2.push(o - 2, o - 1, o, o - 1, o + 1, o);
    }
    const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3)); g2.setAttribute('uv', new THREE.Float32BufferAttribute(uv2, 2)); g2.setIndex(idx2); g2.computeVertexNormals();
    scene.add(shadowy(new THREE.Mesh(g2, new THREE.MeshStandardMaterial({ map: dirt, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })), false, true));
    const edgeRock = new THREE.DodecahedronGeometry(34, 0).scale(1.2, 1, 0.8), edgeM = new THREE.MeshStandardMaterial({ color: 0x8b867c, roughness: 1, flatShading: true });
    for (const sd of [1, -1]) for (let along = 40; along < sc.len - 30; along += 95) {
      const r = new THREE.Mesh(edgeRock, edgeM), z = sc.a[2] + (sc.b[2] - sc.a[2]) * along / sc.len;
      r.position.set(sc.a[0] + sc.ux * along + nx * sd * (sc.half + 30), sc.a[1] + sc.uy * along + ny * sd * (sc.half + 30), z + 8);
      r.rotation.set(along, along * 1.7, along * 0.3); r.scale.setScalar(0.8 + ((along * 7) % 5) / 10);
      scene.add(shadowy(r));
    }
  }

  // ---- bridges where the course crosses itself: a deck under the road and piers that keep clear of the road below ----
  {
    const deckM = new THREE.MeshStandardMaterial({ color: snow ? 0xc9d2dc : city ? 0x7a7e86 : 0xd6d2c8, roughness: 0.8 });
    const ranges = []; let a0 = -1;
    for (let i = 0; i <= N; i++) { const b = i < N && T.bridge[i]; if (b && a0 < 0) a0 = i; if (!b && a0 >= 0) { ranges.push([a0 - 12, i + 12]); a0 = -1; } }
    for (const [i0, i1] of ranges) {
      const pos = [], idx = [], W = WALL + 14, TH = 46;
      for (let i = i0; i <= i1; i++) {
        const s = i * T.step, l = T.point(s, W), r = T.point(s, -W), o = pos.length / 3;
        // per sample: left-top, left-bottom, right-bottom, right-top
        pos.push(l[0], l[1], l[2] - 2, l[0], l[1], l[2] - TH, r[0], r[1], r[2] - TH, r[0], r[1], r[2] - 2);
        if (i > i0) { const p = o - 4; idx.push(p + 1, o + 1, p + 2, p + 2, o + 1, o + 2, p, o, p + 1, p + 1, o, o + 1, p + 3, p + 2, o + 3, o + 3, p + 2, o + 2); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, deckM); m.material.side = THREE.DoubleSide; scene.add(shadowy(m));
      // piers down to the ground, skipping any that would stand on the road underneath
      for (let i = i0 + 20; i < i1 - 10; i += 30) for (const side of [1, -1]) {
        const s = i * T.step, p = T.point(s, side * (WALL - 90));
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
  const water = new THREE.Mesh(new THREE.PlaneGeometry(90000, 90000), wm); water.visible = seaside || snow || mountain; water.position.set((minX + maxX) / 2, (minY + maxY) / 2, -30); water.receiveShadow = true; scene.add(water);
  if (!snow) anim.push((t) => { waterN.offset.set(t * 0.006, t * 0.004); });

  // ---- vegetation and props (instanced) ----
  const offTrack = (x, y, margin) => { const l = T.locate(x, y); return Math.abs(l.lat) > WALL + margin && !(T.inGap(l.s) && Math.abs(l.lat) < WALL + 900) && !T.shortcuts.some((sc) => { const r = T.scLocal(sc, x, y); return r.u > -0.1 && r.u < 1.1 && Math.abs(r.d) < sc.half + margin; }); };
  const place = (count, test, tries = count * 30) => { const out = []; for (let i = 0; i < tries && out.length < count; i++) { const x = minX + rnd() * (maxX - minX), y = minY + rnd() * (maxY - minY), h = heightAt(x, y); if (test(x, y, h)) out.push([x, y, h, rnd()]); } return out; };
  const inst = (geo, mat, spots, scale = (r) => 1, extra) => {
    const m = new THREE.InstancedMesh(geo, mat, spots.length); const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), zA = new THREE.Vector3(0, 0, 1);
    spots.forEach(([x, y, h, r], i) => { const s = scale(r); q.setFromAxisAngle(zA, r * 6.283); sc.set(s, s, s); p.set(x, y, h - 3); mt.compose(p, q, sc); m.setMatrixAt(i, mt); if (extra) extra(m, i, r); });
    m.castShadow = true; m.receiveShadow = true; scene.add(m); return m;
  };
  // broadleaf trees: three blobs on a trunk
  const trunkG = new THREE.CylinderGeometry(6, 10, 90, 7).rotateX(Math.PI / 2).translate(0, 0, 45);
  const crownG = mergeGeometries([new THREE.IcosahedronGeometry(56, 1).translate(0, 0, 120), new THREE.IcosahedronGeometry(40, 1).translate(30, 18, 96), new THREE.IcosahedronGeometry(38, 1).translate(-26, -14, 100)]);
  const pineG = mergeGeometries([new THREE.ConeGeometry(52, 110, 8).rotateX(Math.PI / 2).translate(0, 0, 90), new THREE.ConeGeometry(40, 90, 8).rotateX(Math.PI / 2).translate(0, 0, 145), new THREE.ConeGeometry(26, 70, 8).rotateX(Math.PI / 2).translate(0, 0, 190)]);
  const barkM = new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.9 });
  const leafM = new THREE.MeshStandardMaterial({ color: 0x4f9a3c, roughness: 0.75, flatShading: true });
  const pineM = new THREE.MeshStandardMaterial({ color: 0x2f6e3e, roughness: 0.8, flatShading: true });
  const treeSpots = (desert || city) ? [] : place(lite ? 260 : 520, (x, y, h) => h > 45 && slopeAt(x, y) > 0.8 && offTrack(x, y, 230));
  const broad = snow ? [] : treeSpots.filter((s) => s[2] < 360 || s[3] < 0.3), pines = snow ? treeSpots : treeSpots.filter((s) => !(s[2] < 360 || s[3] < 0.3));
  const leafCol = new THREE.Color();
  inst(trunkG, barkM, treeSpots, (r) => 0.8 + r * 0.6);
  inst(crownG, leafM, broad, (r) => 0.8 + r * 0.6, (m, i, r) => { leafCol.setHSL(0.25 + r * 0.08, 0.5, 0.33 + r * 0.1); m.setColorAt(i, leafCol); });
  inst(pineG, pineM, pines, (r) => 0.8 + r * 0.6);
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
  // flags on poles outside the barriers
  const flagG = new THREE.PlaneGeometry(60, 36, 6, 1).translate(30, 0, 0);
  const flagCols = [0xe2302a, 0x1f5fd6, 0xffcf2a, 0x2fbf4a, 0xffffff];
  const flags = [];
  const poleM = new THREE.MeshStandardMaterial({ color: 0xdedede, metalness: 0.6, roughness: 0.3 });
  for (let s = 400, k = 0; s < T.length; s += 520, k++) {
    if (inGapS(s) || inTunnel(s) || T.bridge[T.idxAt(s)]) continue;
    const side = k % 2 ? 1 : -1, p = T.point(s, side * (WALL + 40));
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 200, 6).rotateX(Math.PI / 2), poleM); pole.position.set(p[0], p[1], p[2] + 100); scene.add(shadowy(pole));
    const f = new THREE.Mesh(flagG.clone(), new THREE.MeshStandardMaterial({ color: flagCols[k % flagCols.length], side: THREE.DoubleSide, roughness: 0.7 }));
    f.position.set(p[0], p[1], p[2] + 175); f.rotation.x = Math.PI / 2; f.rotation.y = T.yaw[T.idxAt(s)] + Math.PI; scene.add(shadowy(f, true, false)); flags.push(f);
  }
  anim.push((t) => { for (let i = 0; i < flags.length; i++) { const p = flags[i].geometry.getAttribute('position'); for (let k = 0; k < p.count; k++) { const x = p.getX(k); p.setZ(k, Math.sin(t * 6 + x * 0.12 + i) * x * 0.12); } p.needsUpdate = true; } });
  // grandstand with a crowd, beside the start straight (outside)
  {
    const crowd = canvasTex(512, 64, (g, w, h) => { g.fillStyle = '#3a4252'; g.fillRect(0, 0, w, h); const cs = ['#ff4a4a', '#ffd23a', '#4ab3ff', '#5cff6a', '#ffffff', '#ff8a2a', '#c95cff']; for (let i = 0; i < 900; i++) { g.fillStyle = cs[i % cs.length]; g.beginPath(); g.arc(Math.random() * w, 6 + Math.random() * (h - 12), 3.2, 0, 7); g.fill(); } });
    const stand = new THREE.Group(); const p0 = T.point(150, -(WALL + 340)); stand.position.set(p0[0], p0[1], p0[2] - 4); stand.rotation.z = T.yaw[T.idxAt(150)];
    const concrete = new THREE.MeshStandardMaterial({ color: 0xd2d5da, roughness: 0.85 }), seats = new THREE.MeshStandardMaterial({ map: crowd, roughness: 0.9 }), roof = new THREE.MeshStandardMaterial({ color: 0x2f6fd0, roughness: 0.4, metalness: 0.3 });
    for (let r = 0; r < 6; r++) { const m = new THREE.Mesh(new THREE.BoxGeometry(1200, 60, 30 + r * 34), [concrete, concrete, concrete, concrete, seats, concrete]); m.position.set(0, -r * 60, (30 + r * 34) / 2); stand.add(shadowy(m)); }
    const rf = new THREE.Mesh(new THREE.BoxGeometry(1240, 420, 10), roof); rf.position.set(0, -170, 330); rf.rotation.x = -0.12; stand.add(shadowy(rf));
    for (const xx of [-600, -200, 200, 600]) { const pl = new THREE.Mesh(new THREE.BoxGeometry(14, 14, 330), concrete); pl.position.set(xx, -350, 165); stand.add(shadowy(pl)); }
    scene.add(stand);
    // pit tents on the infield side
    const tentCols = [0xe2302a, 0x1f5fd6, 0xffcf2a, 0x2fbf4a];
    for (let i = 0; i < 4; i++) { const p = T.point(-900 + i * 420, WALL + 260); const tent = new THREE.Group(); tent.position.set(p[0], p[1], p[2] - 4); tent.rotation.z = T.yaw[T.idxAt(-900 + i * 420)];
      const top = new THREE.Mesh(new THREE.ConeGeometry(150, 80, 4).rotateX(Math.PI / 2).rotateZ(Math.PI / 4), new THREE.MeshStandardMaterial({ color: tentCols[i], roughness: 0.6 })); top.position.z = 150; tent.add(shadowy(top));
      for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 110, 6).rotateX(Math.PI / 2), poleM); leg.position.set(a * 100, b * 100, 55); tent.add(leg); }
      scene.add(tent); }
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
      const l = T.locate(px, py); if (Math.abs(l.lat) < WALL + sz * 0.8) continue;
      pyr.position.set(px, py, heightAt(px, py) + sz * 0.45); scene.add(shadowy(pyr));
    }
  }
  // city: blocks of tall buildings with lit windows, street lamps along the road
  if (city) {
    const winTex = (lit) => canvasTex(128, 256, (g, w, h) => { g.fillStyle = '#1c2230'; g.fillRect(0, 0, w, h); for (let y = 8; y < h; y += 16) for (let x = 6; x < w; x += 14) { const on = Math.random() < lit; g.fillStyle = on ? ['#ffe7a8', '#ffd27a', '#bfe6ff'][Math.floor(Math.random() * 3)] : '#2a3244'; g.fillRect(x, y, 8, 10); } });
    const kinds = [[300, 300, 900], [400, 260, 1400], [260, 260, 600], [500, 400, 1900], [320, 320, 1100]];
    const spots = place(lite ? 140 : 320, (x, y, h) => { const l = T.locate(x, y); return Math.abs(l.lat) > WALL + 320; }, 20000);
    kinds.forEach(([w, d2, h2], k) => {
      const tex = winTex(0.45); tex.repeat.set(Math.max(1, Math.round(w / 90)), Math.max(1, Math.round(h2 / 180)));
      const m = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.9, roughness: 0.6 });
      const roof = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.8 });
      const g = new THREE.BoxGeometry(w, d2, h2).translate(0, 0, h2 / 2);
      const mine = spots.filter((_, i) => i % kinds.length === k);
      const im = new THREE.InstancedMesh(g, [m, m, m, m, roof, roof], mine.length);
      const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), zA = new THREE.Vector3(0, 0, 1);
      // the box must stay off the road: shrink it to the free space, turn it square to the nearest road
      mine.forEach(([x, y, hh, r], i) => { const l = T.locate(x, y); const room = Math.abs(l.lat) - WALL - 120; const sc = Math.min(1, room / (Math.max(w, d2) * 0.75)); q.setFromAxisAngle(zA, l.yaw); mt.compose(new THREE.Vector3(x, y, -6), q, new THREE.Vector3(sc, sc, 0.6 + r * 0.8)); im.setMatrixAt(i, mt); });
      im.castShadow = true; im.receiveShadow = true; scene.add(im);
    });
    // street lamps: a pole and a glowing lamp every so often on both sides
    const poleG = new THREE.CylinderGeometry(3, 4, 220, 6).rotateX(Math.PI / 2).translate(0, 0, 110);
    const lampM = new THREE.MeshBasicMaterial({ color: 0xffe2a0 }); lampM.color.multiplyScalar(3);
    const lamps = [], poles = [];
    for (let sl = 200, k = 0; sl < T.length; sl += 420, k++) for (const side of [1, -1]) { const p = T.point(sl, side * (WALL + 30)); poles.push([p[0], p[1], p[2], 0]); lamps.push([p[0] - T.tan[T.idxAt(sl) * 2 + 1] * side * -40, p[1] + T.tan[T.idxAt(sl) * 2] * side * -40, p[2] + 212, 0]); }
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
  return { heightAt, update: (t) => { for (const f of anim) f(t); }, followSnow, bounds: { minX, minY, maxX, maxY, pad: M } };
}
