// Kart race: draws the course and the karts (your own drawn character drives yours), reads the keyboard, runs the
// simulation (sim.js) on a fixed 120 Hz step, and shows the race HUD, pause and results. Own canvas and WebGL context,
// separate from the FPS renderer; startRace() builds everything and the returned stop() tears it all down.
import * as THREE from 'three';
import { PlayerModel, paintTexture } from '../render/playermodel.js';
import { loadPaint, loadGallery } from '../skinpaint.js';
import { PLAYER_COLORS } from '../../shared/constants.js';
import { buildTrack, COURSES, ROAD_HALF, CURB, WALL } from './track.js';
import { createRace, stepRace, ITEM_JA, raceTimeText } from './sim.js';

const DT = 1 / 120;
const CPU_NAMES = ['ハヤテ', 'ミライ', 'ソラ', 'リク', 'ナギ', 'ヒナタ', 'カイ'];
export const RACE_KEYS = [
  ['アクセル', 'W / ↑'], ['ブレーキ・バック', 'S / ↓'], ['ハンドル', 'A D / ← →'],
  ['ドリフト（ジャンプ台ではトリック）', 'SHIFT / SPACE'], ['アイテムを使う', 'E / 左クリック'], ['ポーズ', 'Esc'],
];

// ---------- small helpers ----------
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => vnoise(x, y) * 0.55 + vnoise(x * 2.1, y * 2.1) * 0.3 + vnoise(x * 4.3, y * 4.3) * 0.15;
function canvasTex(w, h, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; } t.anisotropy = 4; return t;
}
const hexCss = (h) => '#' + h.toString(16).padStart(6, '0');

// ---------- item icons (HUD + roulette) ----------
function drawItemIcon(ctx, item, S) {
  ctx.clearRect(0, 0, S, S); ctx.save(); ctx.translate(S / 2, S / 2); const k = S / 100; ctx.scale(k, k);
  const shell = (col, dark) => {
    ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(0, 4, 34, 28, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(-36, 2, 72, 12); ctx.fillStyle = '#f2e4b0'; ctx.beginPath(); ctx.ellipse(0, 14, 30, 10, 0, 0, Math.PI); ctx.fill();
    ctx.strokeStyle = dark; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-14, -20); ctx.lineTo(-6, 0); ctx.moveTo(14, -20); ctx.lineTo(6, 0); ctx.moveTo(-6, -24); ctx.lineTo(6, -24); ctx.stroke();
  };
  const flame = (x, y, s) => { ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.moveTo(-26, 18); ctx.quadraticCurveTo(-30, -16, 0, -36); ctx.quadraticCurveTo(30, -16, 26, 18); ctx.quadraticCurveTo(0, 32, -26, 18); ctx.fill(); ctx.fillStyle = '#ffd34a'; ctx.beginPath(); ctx.moveTo(-14, 16); ctx.quadraticCurveTo(-14, -6, 0, -18); ctx.quadraticCurveTo(14, -6, 14, 16); ctx.quadraticCurveTo(0, 24, -14, 16); ctx.fill(); ctx.restore(); };
  if (item === 'dash') flame(0, 2, 1.15);
  else if (item === 'dash3') { flame(-22, 10, 0.62); flame(22, 10, 0.62); flame(0, -14, 0.62); }
  else if (item === 'banana') { ctx.fillStyle = '#ffd83a'; ctx.strokeStyle = '#8a6a10'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-34, -12); ctx.quadraticCurveTo(-10, 40, 34, -10); ctx.quadraticCurveTo(4, 18, -34, -12); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#6b4a12'; ctx.fillRect(30, -18, 8, 10); }
  else if (item === 'green') shell('#2fbf4a', '#13702a');
  else if (item === 'red') shell('#e8352f', '#8a1410');
  else if (item === 'star') { ctx.fillStyle = '#ffd400'; ctx.strokeStyle = '#a07800'; ctx.lineWidth = 3; ctx.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 16 : 38, a = -Math.PI / 2 + i * Math.PI / 5; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#222'; ctx.fillRect(-9, -8, 5, 12); ctx.fillRect(4, -8, 5, 12); }
  ctx.restore();
}
const ICON_ORDER = ['dash', 'banana', 'green', 'red', 'star', 'dash3'];

// ---------- the course scene ----------
function buildCourse(scene, T) {
  const N = T.N, L = T.length;
  const mats = [];
  // asphalt with edge lines, the curbs, and the barriers: three ribbons along the centreline
  const asphalt = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#55585e'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { const v = 70 + Math.random() * 40; g.fillStyle = `rgb(${v},${v},${v + 4})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    g.fillStyle = '#e8e8e8'; g.fillRect(6, 0, 7, h); g.fillRect(w - 13, 0, 7, h);
  });
  const curbTex = canvasTex(64, 128, (g, w, h) => { g.fillStyle = '#e23a2e'; g.fillRect(0, 0, w, h / 2); g.fillStyle = '#f4f4f4'; g.fillRect(0, h / 2, w, h / 2); });
  const wallTex = canvasTex(128, 64, (g, w, h) => { g.fillStyle = '#e8e8e8'; g.fillRect(0, 0, w, h); g.fillStyle = '#d0302a'; g.fillRect(0, 0, w / 2, h); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, h - 8, w, 8); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(0, 0, w, 5); });
  const ribbon = (lat0, lat1, dz0, dz1, vScale, tex, opts = {}) => {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const ii = i % N, s = i * T.step;
      const a = T.point(s, lat0), b = T.point(s, lat1);
      pos.push(a[0], a[1], a[2] + dz0, b[0], b[1], b[2] + dz1);
      uv.push(0, s / vScale, 1, s / vScale);
      if (i < N) { const o = i * 2; idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }
      void ii;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ map: tex, roughness: opts.rough ?? 0.9, side: opts.side ?? THREE.FrontSide, polygonOffset: !!opts.offset, polygonOffsetFactor: opts.offset || 0, polygonOffsetUnits: opts.offset || 0 });
    mats.push(m); const mesh = new THREE.Mesh(g, m); scene.add(mesh); return mesh;
  };
  ribbon(-ROAD_HALF, ROAD_HALF, 2, 2, 512, asphalt, { offset: -2 });
  ribbon(ROAD_HALF, ROAD_HALF + CURB, 2.5, 2.5, 96, curbTex, { offset: -3 });
  ribbon(-ROAD_HALF - CURB, -ROAD_HALF, 2.5, 2.5, 96, curbTex, { offset: -3 });
  // barriers: a vertical band at each side (outer face + inner face), with a top strip
  for (const side of [1, -1]) {
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const s = i * T.step, a = T.point(s, side * WALL);
      pos.push(a[0], a[1], a[2] - 30, a[0], a[1], a[2] + 36);
      uv.push(s / 160, 0, s / 160, 1);
      if (i < N) { const o = i * 2; idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.7, side: THREE.DoubleSide }); mats.push(m); scene.add(new THREE.Mesh(g, m));
  }
  // start / finish: a chequered strip and a gate
  const checker = canvasTex(256, 32, (g, w, h) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x * 16, y * 16, 16, 16); } }, false);
  {
    const a = T.point(-20, -ROAD_HALF), b = T.point(-20, ROAD_HALF), c = T.point(20, -ROAD_HALF), d = T.point(20, ROAD_HALF);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...d].map((v, i) => (i % 3 === 2 ? v + 3 : v)), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2)); g.setIndex([0, 2, 1, 1, 2, 3]); g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ map: checker, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }); mats.push(m); scene.add(new THREE.Mesh(g, m));
    const banner = canvasTex(512, 96, (g, w, h) => { g.fillStyle = '#1b2f8a'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffd23a'; g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8); g.fillStyle = '#fff'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('スタート ・ ゴール', w / 2, h / 2 + 2); }, false);
    const gate = new THREE.Group(); const p0 = T.point(0, 0); gate.position.set(p0[0], p0[1], p0[2]); gate.rotation.z = T.yaw[0];
    const pil = new THREE.MeshStandardMaterial({ color: 0xdfe3ea, roughness: 0.5, metalness: 0.3 }); mats.push(pil);
    for (const sd of [1, -1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(26, 26, 230), pil); m.position.set(0, sd * (WALL + 14), 115); gate.add(m); }
    const bm = new THREE.MeshStandardMaterial({ map: banner, roughness: 0.6 }); mats.push(bm);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(14, WALL * 2 + 60, 60), pil); beam.position.z = 220; gate.add(beam);
    // the banner on both faces of the beam (towards the karts coming in, and away)
    for (const sd of [1, -1]) { const pg = new THREE.PlaneGeometry(WALL * 2 + 40, 56).rotateX(Math.PI / 2).rotateZ(sd * Math.PI / 2); const pm = new THREE.Mesh(pg, bm); pm.position.set(sd * 7.5, 0, 220); gate.add(pm); }
    scene.add(gate);
  }
  // dash panels (scrolling chevrons) and the jump ramp
  const chevron = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#ff8a12'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe14a'; for (const y of [10, 74]) { g.beginPath(); g.moveTo(14, y + 44); g.lineTo(64, y); g.lineTo(114, y + 44); g.lineTo(92, y + 44); g.lineTo(64, y + 22); g.lineTo(36, y + 44); g.closePath(); g.fill(); } });
  const dashMat = new THREE.MeshBasicMaterial({ map: chevron, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }); mats.push(dashMat);
  for (const d of T.dash) {
    const pos = [], uv = [], idx = [], n = 6;
    for (let i = 0; i <= n; i++) { const s = d.s + d.len * i / n, a = T.point(s, d.lat - d.half), b = T.point(s, d.lat + d.half); pos.push(a[0], a[1], a[2] + 4, b[0], b[1], b[2] + 4); uv.push(1, i / n * 2, 0, i / n * 2); if (i < n) { const o = i * 2; idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    scene.add(new THREE.Mesh(g, dashMat));
  }
  const rampTex = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#f5c518'; g.fillRect(0, 0, w, h); g.fillStyle = '#1a1a1a'; for (let i = -2; i < 6; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32 + 16, 0); g.lineTo(i * 32 + 16 + h, h); g.lineTo(i * 32 + h, h); g.closePath(); g.fill(); } });
  const rampMat = new THREE.MeshStandardMaterial({ map: rampTex, roughness: 0.6 }); mats.push(rampMat);
  for (const r of T.ramps) {
    const pos = [], uv = [], idx = [], n = 8, W2 = ROAD_HALF * 0.9, H = 34;
    for (let i = 0; i <= n; i++) { const s = r.s + r.len * i / n, a = T.point(s, -W2), b = T.point(s, W2), h = H * i / n; pos.push(a[0], a[1], a[2] + 2 + h, b[0], b[1], b[2] + 2 + h); uv.push(0, i / n, 3, i / n); if (i < n) { const o = i * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); } }
    // the ramp's back face
    const e1 = T.point(r.s + r.len, -W2), e2 = T.point(r.s + r.len, W2), o = pos.length / 3;
    pos.push(e1[0], e1[1], e1[2], e2[0], e2[1], e2[2]); uv.push(0, 0, 3, 0); idx.push(o - 2, o, o - 1, o - 1, o, o + 1);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, rampMat); m.material.side = THREE.DoubleSide; scene.add(m);
  }
  // ---- terrain: an island following the road, hills in the infield, beaches and the sea around ----
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < N; i++) { minX = Math.min(minX, T.pos[i * 3]); maxX = Math.max(maxX, T.pos[i * 3]); minY = Math.min(minY, T.pos[i * 3 + 1]); maxY = Math.max(maxY, T.pos[i * 3 + 1]); }
  const M = 4200; minX -= M; minY -= M; maxX += M; maxY += M;
  const CELL = 110, GX = Math.ceil((maxX - minX) / CELL), GY = Math.ceil((maxY - minY) / CELL);
  const coarse = []; for (let i = 0; i < N; i += 3) coarse.push(i);
  const poly = []; for (let i = 0; i < N; i += 6) poly.push([T.pos[i * 3], T.pos[i * 3 + 1]]);
  const inside = (x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const H = new Float32Array((GX + 1) * (GY + 1)), D = new Float32Array((GX + 1) * (GY + 1));
  const pos = new Float32Array((GX + 1) * (GY + 1) * 3), col = new Float32Array((GX + 1) * (GY + 1) * 3);
  const cGrass = new THREE.Color('#5fae46'), cGrass2 = new THREE.Color('#7cc152'), cSand = new THREE.Color('#e8d49a'), cWet = new THREE.Color('#bfa66a'), cRock = new THREE.Color('#8d8a80'), cShoulder = new THREE.Color('#6fb44c'), tmp = new THREE.Color();
  let last = 0;
  for (let gy = 0; gy <= GY; gy++) for (let gx = 0; gx <= GX; gx++) {
    const x = minX + gx * CELL, y = minY + gy * CELL, v = gy * (GX + 1) + gx;
    // nearest road sample (coarse scan, then refine around it)
    let best = last, bd = Infinity;
    for (const i of coarse) { const d = (T.pos[i * 3] - x) ** 2 + (T.pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
    for (let o = -3; o <= 3; o++) { const i = (best + o + N) % N; const d = (T.pos[i * 3] - x) ** 2 + (T.pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
    last = best;
    const d = Math.sqrt(bd), tz = T.pos[best * 3 + 2], inf = inside(x, y);
    const n = fbm(x / 1700, y / 1700);
    let land = inf ? 40 + n * 420 * smooth(700, 2400, d) : 26 + n * 160 * smooth(800, 1500, d) * (1 - smooth(1300, 2300, d));
    let h = tz - 6 + (land - (tz - 6)) * smooth(WALL + 30, WALL + 900, d);
    if (!inf) h += (-170 - h) * smooth(1500, 2700, d);
    H[v] = h; D[v] = inf ? -1 : d;
    pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = h;
    if (d < WALL + 60) tmp.copy(cShoulder);
    else if (!inf && h < 8) tmp.copy(h < -20 ? cWet : cSand);
    else if (!inf && h < 34 && d > 1200) tmp.copy(cSand).lerp(cGrass, smooth(16, 34, h));
    else { tmp.copy(cGrass).lerp(cGrass2, vnoise(x / 400, y / 400)); if (h > 300) tmp.lerp(cRock, smooth(300, 460, h) * 0.6); }
    col[v * 3] = tmp.r; col[v * 3 + 1] = tmp.g; col[v * 3 + 2] = tmp.b;
  }
  const idx = [];
  for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) { const a = gy * (GX + 1) + gx, b = a + 1, c = a + GX + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); tg.setAttribute('color', new THREE.BufferAttribute(col, 3)); tg.setIndex(idx); tg.computeVertexNormals();
  const tm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }); mats.push(tm);
  scene.add(new THREE.Mesh(tg, tm));
  const heightAt = (x, y) => { const fx = Math.min(GX - 1e-3, Math.max(0, (x - minX) / CELL)), fy = Math.min(GY - 1e-3, Math.max(0, (y - minY) / CELL)), ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, w = fy - iy, a = iy * (GX + 1) + ix; return H[a] * (1 - u) * (1 - w) + H[a + 1] * u * (1 - w) + H[a + GX + 1] * (1 - u) * w + H[a + GX + 2] * u * w; };
  const distAt = (x, y) => { const ix = Math.round((x - minX) / CELL), iy = Math.round((y - minY) / CELL); if (ix < 0 || iy < 0 || ix > GX || iy > GY) return 1e9; return D[iy * (GX + 1) + ix]; };
  // sea
  const wm = new THREE.MeshStandardMaterial({ color: 0x2f8fd0, roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.86 }); mats.push(wm);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(80000, 80000), wm); water.position.set((minX + maxX) / 2, (minY + maxY) / 2, -30); scene.add(water);
  // trees (round broadleaf + a few pines), keeping off the road and the sea
  const trunkG = new THREE.CylinderGeometry(6, 9, 70, 6).rotateX(Math.PI / 2).translate(0, 0, 35);
  const crownG = new THREE.IcosahedronGeometry(52, 0).translate(0, 0, 100);
  const pineG = new THREE.ConeGeometry(48, 150, 7).rotateX(Math.PI / 2).translate(0, 0, 120);
  const trunkM = new THREE.MeshStandardMaterial({ color: 0x7a5232, roughness: 0.9 }), crownM = new THREE.MeshStandardMaterial({ color: 0x3f8f3a, roughness: 0.8, flatShading: true }), pineM = new THREE.MeshStandardMaterial({ color: 0x2f6e3a, roughness: 0.8, flatShading: true });
  mats.push(trunkM, crownM, pineM);
  const spots = [];
  for (let tries = 0; tries < 9000 && spots.length < 420; tries++) {
    const x = minX + Math.random() * (maxX - minX), y = minY + Math.random() * (maxY - minY), d = distAt(x, y);
    if (d >= 0 && d < WALL + 260) continue;
    const loc = T.locate(x, y); if (Math.abs(loc.lat) < WALL + 220) continue;
    const h = heightAt(x, y); if (h < 30) continue;
    spots.push([x, y, h, Math.random()]);
  }
  const trunks = new THREE.InstancedMesh(trunkG, trunkM, spots.length), crowns = new THREE.InstancedMesh(crownG, crownM, spots.length), pines = new THREE.InstancedMesh(pineG, pineM, spots.length);
  let nc = 0, np = 0; const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  spots.forEach(([x, y, h, r], i) => {
    const s = 0.75 + r * 0.7; q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), r * 6.28); sc.set(s, s, s); p.set(x, y, h - 4); mtx.compose(p, q, sc);
    trunks.setMatrixAt(i, mtx); if (h > 220 && r < 0.6) pines.setMatrixAt(np++, mtx); else crowns.setMatrixAt(nc++, mtx);
  });
  crowns.count = nc; pines.count = np;
  scene.add(trunks, crowns, pines);
  // grandstand beside the start straight (outside, facing the road) and a lighthouse on the east cape
  {
    const crowd = canvasTex(256, 64, (g, w, h) => { g.fillStyle = '#3a4252'; g.fillRect(0, 0, w, h); const cs = ['#ff4a4a', '#ffd23a', '#4ab3ff', '#5cff6a', '#ffffff', '#ff8a2a', '#c95cff']; for (let i = 0; i < 420; i++) { g.fillStyle = cs[i % cs.length]; g.beginPath(); g.arc(Math.random() * w, 6 + Math.random() * (h - 12), 3.2, 0, 7); g.fill(); } });
    const stand = new THREE.Group(); const p0 = T.point(150, -(WALL + 330)); stand.position.set(p0[0], p0[1], p0[2] - 4); stand.rotation.z = T.yaw[T.idxAt(150)];
    const concrete = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.85 }), seats = new THREE.MeshStandardMaterial({ map: crowd, roughness: 0.9 }), roof = new THREE.MeshStandardMaterial({ color: 0x2f6fd0, roughness: 0.5 });
    mats.push(concrete, seats, roof);
    for (let r = 0; r < 5; r++) { const m = new THREE.Mesh(new THREE.BoxGeometry(900, 60, 30 + r * 34), [concrete, concrete, concrete, concrete, seats, concrete]); m.position.set(0, -r * 60, (30 + r * 34) / 2); stand.add(m); }
    const rf = new THREE.Mesh(new THREE.BoxGeometry(940, 360, 10), roof); rf.position.set(0, -150, 300); rf.rotation.x = -0.12; stand.add(rf);
    for (const xx of [-440, 0, 440]) { const pl = new THREE.Mesh(new THREE.BoxGeometry(12, 12, 300), concrete); pl.position.set(xx, -300, 150); stand.add(pl); }
    scene.add(stand);
    const lx = maxX - M + 1700, ly = (minY + maxY) / 2 - 200, lh = Math.max(0, heightAt(lx, ly));
    const lt = new THREE.Group(); lt.position.set(lx, ly, lh);
    const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 }), red = new THREE.MeshStandardMaterial({ color: 0xd8342c, roughness: 0.6 }), lamp = new THREE.MeshBasicMaterial({ color: 0xfff2b0 }), rock = new THREE.MeshStandardMaterial({ color: 0x7d7a72, roughness: 1, flatShading: true });
    mats.push(white, red, lamp, rock);
    const base = new THREE.Mesh(new THREE.DodecahedronGeometry(260, 0), rock); base.scale.set(1.3, 1.1, 0.5); base.position.z = -40; lt.add(base);
    for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(58 - i * 4, 62 - i * 4, 80, 16).rotateX(Math.PI / 2), i % 2 ? red : white); m.position.z = 60 + i * 80; lt.add(m); }
    const lm = new THREE.Mesh(new THREE.CylinderGeometry(36, 36, 50, 12).rotateX(Math.PI / 2), lamp); lm.position.z = 565; lt.add(lm);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(50, 60, 12).rotateX(Math.PI / 2), red); cap.position.z = 620; lt.add(cap);
    scene.add(lt);
  }
  return { mats, heightAt, bounds: { minX, minY, maxX, maxY } };
}

// ---------- a kart with its driver ----------
function makeKart(scene, color, paint, id) {
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.7 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xb9bec8, roughness: 0.3, metalness: 0.8 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
  const box = (w, d, h, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), m); o.position.set(x, y, z); g.add(o); return o; };
  box(62, 34, 8, body, 0, 0, 10);           // floor pan
  box(22, 30, 10, body, 26, 0, 15).rotation.y = 0.35;  // nose
  box(10, 44, 5, body, 36, 0, 9);           // front bumper
  box(12, 8, 12, body, 2, 19, 13); box(12, 8, 12, body, 2, -19, 13);  // side pods
  box(16, 26, 14, dark, -24, 0, 19);        // engine
  box(4, 44, 6, body, -34, 0, 30);          // spoiler
  box(4, 4, 12, dark, -33, 14, 24); box(4, 4, 12, dark, -33, -14, 24);
  for (const y of [7, -7]) { const ex = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 10, 8).rotateZ(Math.PI / 2), metal); ex.position.set(-34, y, 18); g.add(ex); }
  box(14, 20, 3, dark, -6, 0, 15); box(4, 20, 16, dark, -13, 0, 22); // seat
  const col = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 16, 6), dark); col.position.set(14, 0, 22); col.rotation.z = Math.PI / 2; col.rotation.y = 0.9; g.add(col);
  const wheelS = new THREE.Group(); wheelS.position.set(10, 0, 27); wheelS.rotation.y = -0.6; g.add(wheelS);
  const sw = new THREE.Mesh(new THREE.TorusGeometry(6, 1.3, 6, 14).rotateY(Math.PI / 2), dark); wheelS.add(sw);
  const wheels = [];
  for (const [x, y, r, w] of [[22, 21, 8, 8], [22, -21, 8, 8], [-22, 22, 9.5, 11], [-22, -22, 9.5, 11]]) {
    const hub = new THREE.Group(); hub.position.set(x, y, r); g.add(hub);
    const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 14), tyre); hub.add(t);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.6, 8), metal); hub.add(rim);
    wheels.push({ hub, front: x > 0 });
  }
  // driver: the same figure as in the FPS, sat down
  const drv = new PlayerModel(scene, color, 'plain', id);
  scene.remove(drv.root, drv.shadow); g.add(drv.root);
  drv.root.position.set(-7, 0, 17); drv.root.scale.setScalar(0.92);
  drv.hipL.rotation.y = drv.hipR.rotation.y = -1.5; drv.hipL.userData.knee.rotation.y = drv.hipR.userData.knee.rotation.y = 1.25;
  drv.hipL.position.y = 6; drv.hipR.position.y = -6;
  drv.torso.rotation.y = -0.08;
  drv.armL.rotation.set(0.25, -1.05, 0); drv.armR.rotation.set(-0.25, -1.05, 0); drv.armL.userData.elbow.rotation.y = drv.armR.userData.elbow.rotation.y = -0.45;
  if (paint) {
    if (paint.d) drv.setPaint(paint); else if (paint.tex) drv.setPaintTexture(paint.tex, 'plain');
  }
  // blob shadow, boost flame, drift sparks
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(40, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
  shadow.scale.set(1.15, 0.75, 1); scene.add(shadow);
  const flame = new THREE.Mesh(new THREE.ConeGeometry(5, 26, 8).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  const flame2 = flame.clone(); flame.position.set(-46, 7, 18); flame2.position.set(-46, -7, 18); g.add(flame, flame2);
  const sparkM = new THREE.MeshBasicMaterial({ color: 0x4aa8ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  const sparkG = new THREE.OctahedronGeometry(5, 0);
  const sparks = [];
  for (const y of [22, -22]) for (let i = 0; i < 3; i++) { const sp = new THREE.Mesh(sparkG, sparkM); sp.position.set(-34, y, 4); sp.visible = false; g.add(sp); sparks.push(sp); }
  scene.add(g);
  return { g, body, wheels, wheelS, drv, shadow, flame: [flame, flame2], sparks, sparkM, baseColor: new THREE.Color(color) };
}

// ---------- shells, bananas, item boxes ----------
function makeObjMesh(type) {
  const g = new THREE.Group();
  if (type === 'banana') {
    const m = new THREE.Mesh(new THREE.TorusGeometry(14, 5, 8, 14, Math.PI * 1.1), new THREE.MeshStandardMaterial({ color: 0xffd83a, roughness: 0.5 }));
    m.rotation.x = Math.PI / 2; m.position.z = 6; g.add(m);
  } else {
    const c = type === 'red' ? 0xe8352f : 0x2fbf4a;
    const sh = new THREE.Mesh(new THREE.SphereGeometry(15, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: c, roughness: 0.35 }));
    sh.position.z = 6; g.add(sh);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(15, 3.4, 6, 18), new THREE.MeshStandardMaterial({ color: 0xf6f0dc, roughness: 0.5 })); rim.position.z = 6; g.add(rim);
  }
  return g;
}

// ===================================================================================================
// opts: { course, skill, name, color (PLAYER_COLORS index), skin, vol, lite, onExit() }
export function startRace(opts) {
  const T = buildTrack(COURSES[opts.course] || COURSES.seaside);
  const root = document.createElement('div'); root.id = 'race-root';
  root.innerHTML = `
    <canvas id="race-gl"></canvas>
    <div class="rc-hud">
      <div class="rc-tl"><div class="rc-item"><canvas width="96" height="96"></canvas><span class="rc-item-name"></span></div>
        <div class="rc-lap"></div><div class="rc-time"></div></div>
      <div class="rc-place"><b></b><span></span></div>
      <canvas class="rc-map" width="220" height="220"></canvas>
      <div class="rc-center"></div>
      <div class="rc-help">${RACE_KEYS.map(([a, k]) => `<span><b>${k}</b> ${a}</span>`).join('')}</div>
      <div class="rc-drift"></div>
    </div>
    <div class="rc-overlay rc-pause hidden"><div class="rc-box"><h2>ポーズ</h2><button class="primary" data-a="resume">レースに戻る</button><button data-a="retry">最初からやり直す</button><button data-a="quit">やめてメニューに戻る</button></div></div>
    <div class="rc-overlay rc-results hidden"><div class="rc-box"><h2>結果</h2><table></table><button class="primary" data-a="retry">もう一度走る</button><button data-a="quit">メニューに戻る</button></div></div>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const canvas = $('#race-gl');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !opts.lite, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.lite ? 1 : 1.75));
  const scene = new THREE.Scene();
  scene.background = canvasTex(4, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#3d8ee8'); gr.addColorStop(0.55, '#8cc6f4'); gr.addColorStop(1, '#d8eefc'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, false);
  scene.fog = new THREE.Fog(0xbfe0f8, 3500, 15000);
  scene.add(new THREE.HemisphereLight(0xd8ecff, 0x5a7a3a, 1.25));
  const sun = new THREE.DirectionalLight(0xfff3dc, 2.0); sun.position.set(0.5, -0.4, 1).normalize(); scene.add(sun);
  const camera = new THREE.PerspectiveCamera(70, 1, 4, 40000); camera.up.set(0, 0, 1);
  const course = buildCourse(scene, T);

  // racers: you + 7 CPUs. The CPUs wear your saved drawings when there are some, otherwise a solid colour each.
  const gallery = loadGallery(opts.skin || 'plain').map((e) => ({ s: opts.skin || 'plain', d: e.d }));
  for (let i = gallery.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [gallery[i], gallery[j]] = [gallery[j], gallery[i]]; }
  const myColor = (PLAYER_COLORS[opts.color] || PLAYER_COLORS[5]).hex;
  const cpuColors = PLAYER_COLORS.map((c) => c.hex).filter((h) => h !== myColor);
  const racers = [];
  const playerSlot = 5; // start 6th of 8
  let ci = 0;
  for (let i = 0; i < 8; i++) {
    if (i === playerSlot) racers.push({ name: opts.name || 'あなた', color: myColor, player: true });
    else { racers.push({ name: CPU_NAMES[ci], color: cpuColors[ci % cpuColors.length] }); ci++; }
  }
  const solidPaint = (hex) => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = hexCss(hex); g.fillRect(0, 0, 64, 64); return { tex: paintTexture(c) }; };
  let gi = 0;
  const paints = racers.map((r) => r.player ? loadPaint(opts.skin || 'plain') : (gi < gallery.length ? gallery[gi++] : solidPaint(r.color)));

  let st, views = [], objMeshes = new Map(), boxMeshes = [], parts = [];
  // item boxes
  const qTex = canvasTex(128, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#ff6ad5'); gr.addColorStop(0.35, '#ffd23a'); gr.addColorStop(0.7, '#4ab3ff'); gr.addColorStop(1, '#5cff6a'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,0.85)'; g.font = 'bold 92px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', w / 2, h / 2 + 6); g.strokeStyle = '#fff'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8); }, false);
  const boxMat = new THREE.MeshStandardMaterial({ map: qTex, emissive: 0xffffff, emissiveMap: qTex, emissiveIntensity: 0.45, transparent: true, opacity: 0.88, roughness: 0.3 });
  const boxGeo = new THREE.BoxGeometry(36, 36, 36);
  const nameTag = (text) => { const t = canvasTex(256, 64, (g, w, h) => { g.font = 'bold 36px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 7; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.strokeText(text, w / 2, h / 2); g.fillStyle = '#fff'; g.fillText(text, w / 2, h / 2); }, false); const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true })); s.scale.set(90, 22, 1); return s; };

  function setup() {
    for (const v of views) { scene.remove(v.g, v.shadow, v.tag); }
    for (const m of objMeshes.values()) scene.remove(m); objMeshes.clear();
    for (const b of boxMeshes) scene.remove(b); boxMeshes = [];
    st = createRace(T, racers, { skill: opts.skill, seed: (Math.random() * 1e9) | 0 });
    views = st.karts.map((k, i) => { const v = makeKart(scene, k.color, paints[i], i); if (!k.player) { v.tag = nameTag(k.name); scene.add(v.tag); } return v; });
    for (const b of st.boxes) { const m = new THREE.Mesh(boxGeo, boxMat); m.position.set(b.x, b.y, b.z + 34); scene.add(m); boxMeshes.push(m); }
    camYaw = st.karts[playerSlot].yaw; camPos = null;
    shownMsg = ''; msgUntil = 0; resultsShown = false;
    $('.rc-results').classList.add('hidden'); $('.rc-pause').classList.add('hidden'); paused = false;
    $('.rc-help').classList.remove('gone');
    acc = 0;
  }

  // ---- input ----
  const keys = new Set(); let itemPress = false, driftPress = false;
  const DRIVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyE']);
  const onKey = (e) => {
    if (e.type === 'keydown') {
      if (e.code === 'Escape') { e.preventDefault(); if (!resultsShown) togglePause(); return; }
      if (DRIVE_CODES.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'KeyE') itemPress = true;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Space') driftPress = true;
      keys.add(e.code);
    } else keys.delete(e.code);
  };
  const onMouse = (e) => { if (e.button === 0 && !paused && !resultsShown) itemPress = true; };
  const onBlur = () => keys.clear();
  window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKey); canvas.addEventListener('mousedown', onMouse); window.addEventListener('blur', onBlur);
  const has = (...c) => c.some((x) => keys.has(x));
  const readInput = () => {
    const inp = { throttle: has('KeyW', 'ArrowUp'), brake: has('KeyS', 'ArrowDown'), steer: (has('KeyA', 'ArrowLeft') ? 1 : 0) - (has('KeyD', 'ArrowRight') ? 1 : 0), drift: has('ShiftLeft', 'ShiftRight', 'Space'), item: itemPress, trick: driftPress };
    itemPress = false; driftPress = false; return inp;
  };

  // ---- audio: engine hum + a few synthesized effects ----
  let ac = null, eng = null;
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    const master = ac.createGain(); master.gain.value = Math.max(0, Math.min(1, opts.vol ?? 0.8)) * 0.5; master.connect(ac.destination);
    const o = ac.createOscillator(); o.type = 'sawtooth'; const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500; const g = ac.createGain(); g.gain.value = 0.0;
    o.connect(lp); lp.connect(g); g.connect(master); o.start();
    eng = { o, lp, g, master };
  } catch { ac = null; }
  const beep = (f, dur, type = 'square', vol = 0.18, slide = 0) => { if (!ac) return; const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.value = f; if (slide) o.frequency.linearRampToValueAtTime(f + slide, ac.currentTime + dur); g.gain.value = vol; g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur); o.connect(g); g.connect(eng.master); o.start(); o.stop(ac.currentTime + dur + 0.02); };
  const noise = (dur, vol = 0.25, hp = 400) => { if (!ac) return; const n = Math.floor(ac.sampleRate * dur), b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n); const s = ac.createBufferSource(); s.buffer = b; const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; const g = ac.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(eng.master); s.start(); };

  // ---- HUD ----
  const itemCanvas = $('.rc-item canvas'), ictx = itemCanvas.getContext('2d');
  const mapCanvas = $('.rc-map'), mctx = mapCanvas.getContext('2d');
  const mapPts = []; { const b = course.bounds, pad = 4200, w = b.maxX - b.minX - pad * 2, h = b.maxY - b.minY - pad * 2, sc = 190 / Math.max(w, h); for (let i = 0; i < T.N; i += 8) mapPts.push([110 + (T.pos[i * 3] - (b.minX + pad + w / 2)) * sc, 110 - (T.pos[i * 3 + 1] - (b.minY + pad + h / 2)) * sc]); mapPts.sc = sc; mapPts.cx = b.minX + pad + w / 2; mapPts.cy = b.minY + pad + h / 2; }
  let shownMsg = '', msgUntil = 0, resultsShown = false, paused = false, lastItemKey = '';
  const center = (text, ms, cls = '') => { const el = $('.rc-center'); el.textContent = text; el.className = 'rc-center show ' + cls; shownMsg = text; msgUntil = performance.now() + ms; };
  function drawHud(now) {
    const me = st.karts[playerSlot];
    const lap = Math.min(st.laps, Math.max(1, Math.floor(me.prog / T.length) + 1));
    $('.rc-lap').textContent = me.finished ? 'ゴール' : `ラップ ${lap} / ${st.laps}`;
    $('.rc-time').textContent = raceTimeText(me.finished ? me.finishT : Math.max(0, st.t));
    $('.rc-place b').textContent = me.place; $('.rc-place span').textContent = `位 / ${st.karts.length}`;
    $('.rc-place').dataset.p = me.place;
    // item slot (roulette while rolling)
    let key;
    if (me.rollT > 0) key = 'roll:' + Math.floor(now / 70);
    else key = (me.item || '') + ':' + me.itemCount;
    if (key !== lastItemKey) {
      lastItemKey = key;
      if (me.rollT > 0) { drawItemIcon(ictx, ICON_ORDER[Math.floor(now / 70) % ICON_ORDER.length], 96); $('.rc-item-name').textContent = ''; }
      else if (me.item) { drawItemIcon(ictx, me.item === 'dash3' && me.itemCount < 3 ? (me.itemCount === 1 ? 'dash' : 'dash3') : me.item, 96); $('.rc-item-name').textContent = ITEM_JA[me.item] + (me.item === 'dash3' ? ` ×${me.itemCount}` : ''); }
      else { ictx.clearRect(0, 0, 96, 96); $('.rc-item-name').textContent = ''; }
    }
    // drift charge
    const dr = $('.rc-drift'); dr.className = 'rc-drift' + (me.drift ? ' on lv' + me.driftLevel : '');
    // minimap
    mctx.clearRect(0, 0, 220, 220);
    mctx.lineJoin = 'round'; mctx.lineCap = 'round';
    mctx.strokeStyle = 'rgba(0,0,0,0.55)'; mctx.lineWidth = 11; mctx.beginPath(); mapPts.forEach(([x, y], i) => (i ? mctx.lineTo(x, y) : mctx.moveTo(x, y))); mctx.closePath(); mctx.stroke();
    mctx.strokeStyle = 'rgba(255,255,255,0.9)'; mctx.lineWidth = 6; mctx.stroke();
    const mp = (x, y) => [110 + (x - mapPts.cx) * mapPts.sc, 110 - (y - mapPts.cy) * mapPts.sc];
    { const [x, y] = mp(T.pos[0], T.pos[1]); mctx.fillStyle = '#111'; mctx.fillRect(x - 5, y - 5, 10, 10); }
    for (const k of [...st.karts].sort((a, b) => (a.player ? 1 : 0) - (b.player ? 1 : 0))) {
      const [x, y] = mp(k.x, k.y); mctx.fillStyle = hexCss(k.color); mctx.strokeStyle = k.player ? '#fff' : '#000'; mctx.lineWidth = k.player ? 3 : 1.5;
      mctx.beginPath(); mctx.arc(x, y, k.player ? 7 : 5, 0, 7); mctx.fill(); mctx.stroke();
    }
    if (shownMsg && now > msgUntil) { $('.rc-center').className = 'rc-center'; shownMsg = ''; }
    if (st.t > 4) $('.rc-help').classList.add('gone');
  }
  function showResults() {
    resultsShown = true;
    const rows = [...st.karts].sort((a, b) => a.place - b.place).map((k) => {
      const est = k.finished ? k.finishT : st.t + (st.laps * T.length - k.prog) / 1000;
      return `<tr class="${k.player ? 'me' : ''}"><td>${k.place}位</td><td><i style="background:${hexCss(k.color)}"></i>${k.name.replace(/[<>&]/g, '')}</td><td>${k.finished ? raceTimeText(est) : raceTimeText(est) + '（予想）'}</td></tr>`;
    }).join('');
    $('.rc-results table').innerHTML = rows;
    $('.rc-results').classList.remove('hidden');
  }
  function togglePause(force) {
    paused = force !== undefined ? force : !paused;
    $('.rc-pause').classList.toggle('hidden', !paused);
    if (ac) { if (paused) ac.suspend(); else ac.resume(); }
  }
  root.addEventListener('click', (e) => {
    const a = e.target && e.target.dataset && e.target.dataset.a; if (!a) return;
    if (a === 'resume') togglePause(false);
    else if (a === 'retry') { setup(); if (ac) ac.resume(); }
    else if (a === 'quit') stop();
  });

  // ---- events -> sounds / messages / particles ----
  const burst = (x, y, z, colors, n = 14) => { for (let i = 0; i < n; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 6), new THREE.MeshBasicMaterial({ color: colors[i % colors.length], transparent: true })); m.position.set(x, y, z); scene.add(m); const a = Math.random() * 6.28, sp = 120 + Math.random() * 220; parts.push({ m, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 150 + Math.random() * 250, life: 0.7 }); } };
  function onEvents(now) {
    for (const e of st.events) {
      const mine = e.id === playerSlot;
      if (e.type === 'count') { center(String(e.n), 900, 'count'); beep(440, 0.25, 'square', 0.16); }
      else if (e.type === 'go') { center('GO!', 900, 'go'); beep(880, 0.5, 'square', 0.2); }
      else if (e.type === 'lap' && mine) { center(e.final ? '最終ラップ！' : `ラップ ${e.lap}`, 1600, e.final ? 'final' : ''); beep(e.final ? 660 : 520, 0.35, 'triangle', 0.2, e.final ? 300 : 0); }
      else if (e.type === 'finish' && mine) { const me = st.karts[playerSlot]; center(`ゴール！ ${me.place}位`, 4000, 'go'); beep(523, 0.18, 'triangle', 0.2); setTimeout(() => beep(659, 0.18, 'triangle', 0.2), 160); setTimeout(() => beep(784, 0.4, 'triangle', 0.22), 320); }
      else if (e.type === 'box') { burst(e.x, e.y, e.z + 34, [0xff6ad5, 0xffd23a, 0x4ab3ff, 0x5cff6a]); if (mine) beep(1200, 0.08, 'sine', 0.1); }
      else if (e.type === 'itemGot' && mine) beep(980, 0.15, 'triangle', 0.18, 400);
      else if (e.type === 'boost' && mine) noise(e.level || e.panel ? 0.5 : 0.35, 0.16, 900);
      else if (e.type === 'driftLevel' && mine && e.level) beep(500 + e.level * 220, 0.1, 'sine', 0.12);
      else if (e.type === 'hit') { const k = st.karts[e.id]; burst(k.x, k.y, k.z + 20, e.kind === 'spin' ? [0xffd83a] : [0xffffff, 0xff6a3a], 10); if (mine) { noise(0.4, 0.3, 200); center(e.kind === 'spin' ? 'スリップ！' : 'ぶつけられた！', 900, 'bad'); } else if (e.by === playerSlot) center(`${k.name} に当てた！`, 1100, 'good'); }
      else if (e.type === 'wall' && mine) noise(0.15, Math.min(0.3, e.power / 2500), 150);
      else if (e.type === 'ramp' && mine) noise(0.3, 0.12, 600);
      else if (e.type === 'trick' && mine) beep(700, 0.15, 'triangle', 0.14, 500);
      else if (e.type === 'clash') burst(e.x, e.y, e.z + 10, [0xffffff, 0xffd23a], 8);
    }
    st.events.length = 0;
    if (st.over && !resultsShown && st.t - st.overT > 1.5) showResults();
  }

  // ---- per-frame drawing ----
  let camYaw = 0, camPos = null, acc = 0, last = performance.now(), raf = 0, stopped = false;
  const tmpV = new THREE.Vector3();
  function frame(now) {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    const w = window.innerWidth, h = window.innerHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) { renderer.setSize(w, h, false); }
    camera.aspect = w / Math.max(1, h);
    let dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!paused) {
      acc += dt;
      while (acc >= DT) { stepRace(st, DT, window.__raceAuto ? null : readInput()); acc -= DT; }  // __raceAuto: a CPU drives you (tests)
      onEvents(now);
    } else dt = 0;
    // karts
    st.karts.forEach((k, i) => {
      const v = views[i];
      v.g.position.set(k.x, k.y, k.z);
      v.g.rotation.set(0, 0, k.yaw + (k.drift ? k.drift * 0.38 : 0) + k.visYaw);
      if (k.tumbleT > 0) v.g.rotation.x = Math.sin(k.tumbleT * 9) * 0.6;
      for (const wh of v.wheels) { wh.hub.rotation.z = wh.front ? k.steer * 0.45 : 0; wh.hub.children[0].rotation.y = wh.hub.children[1].rotation.y = -k.wheel; }
      v.wheelS.rotation.x = -k.steer * 0.8;
      v.drv.head.rotation.z = k.steer * 0.35;
      const gz = T.locate(k.x, k.y, k.idx).z; v.shadow.position.set(k.x, k.y, gz + 3); v.shadow.rotation.z = k.yaw; v.shadow.material.opacity = Math.max(0.1, 0.42 - (k.z - gz) / 400);
      const boosting = k.boostT > 0 || k.starT > 0;
      for (const f of v.flame) { f.visible = boosting; if (boosting) f.scale.set(1 + Math.random() * 0.6, 1, 1); }
      // drift sparks by charge colour
      const lv = k.drift ? k.driftLevel : 0;
      v.sparkM.color.setHex(lv === 3 ? 0xd25bff : lv === 2 ? 0xff9a2a : 0x4aa8ff);
      v.sparks.forEach((sp, j) => { sp.visible = lv > 0 && !k.air; if (sp.visible) { sp.position.set(-34 - Math.random() * 18, (j < 3 ? 22 : -22) + (Math.random() - 0.5) * 10, 3 + Math.random() * 10); sp.scale.setScalar(0.5 + Math.random() * (0.4 + lv * 0.25)); } });
      // star: rainbow body
      if (k.starT > 0) { v.body.color.setHSL((now / 300 + i * 0.1) % 1, 0.9, 0.6); v.body.emissive.setHSL((now / 300) % 1, 1, 0.3); } else { v.body.color.copy(v.baseColor); v.body.emissive.setHex(0); }
      if (v.tag) { v.tag.position.set(k.x, k.y, k.z + 72); v.tag.visible = Math.hypot(k.x - st.karts[playerSlot].x, k.y - st.karts[playerSlot].y) < 2600; }
    });
    // objects
    const alive = new Set();
    for (const o of st.objs) {
      alive.add(o.id);
      let m = objMeshes.get(o.id);
      if (!m) { m = makeObjMesh(o.type); scene.add(m); objMeshes.set(o.id, m); }
      m.position.set(o.x, o.y, o.z + 2); m.rotation.z = o.type === 'banana' ? o.id : now / 80;
    }
    for (const [id, m] of objMeshes) if (!alive.has(id)) { scene.remove(m); objMeshes.delete(id); }
    st.boxes.forEach((b, i) => { const m = boxMeshes[i]; m.visible = b.downT <= 0 || b.downT < 0.4; const s = b.downT > 0 ? Math.max(0.05, 1 - b.downT / 0.4) : 1; m.scale.setScalar(b.downT > 0 && b.downT < 0.4 ? 1 - b.downT / 0.4 : s); m.rotation.set(now / 900, now / 1300, now / 700); m.position.z = b.z + 34 + Math.sin(now / 400 + i) * 5; });
    for (const p of parts) { p.life -= dt; p.m.position.x += p.vx * dt; p.m.position.y += p.vy * dt; p.m.position.z += p.vz * dt; p.vz -= 900 * dt; p.m.material.opacity = Math.max(0, p.life / 0.7); if (p.life <= 0) { scene.remove(p.m); p.m.geometry.dispose(); p.m.material.dispose(); } }
    parts = parts.filter((p) => p.life > 0);
    // chase camera
    const me = st.karts[playerSlot];
    let d = me.yaw - camYaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    camYaw += d * Math.min(1, dt * (me.spinT > 0 || me.tumbleT > 0 ? 1.5 : 5));
    const boostFov = (me.boostT > 0 || me.starT > 0) ? 10 : 0;
    camera.fov += (68 + boostFov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix();
    const back = 205, up = 88;
    const want = tmpV.set(me.x - Math.cos(camYaw) * back, me.y - Math.sin(camYaw) * back, me.z + up);
    const ground = course.heightAt(want.x, want.y); if (want.z < ground + 30) want.z = ground + 30;
    if (!camPos) camPos = want.clone(); else camPos.lerp(want, Math.min(1, dt * 9));
    camera.position.copy(camPos);
    camera.lookAt(me.x + Math.cos(camYaw) * 90, me.y + Math.sin(camYaw) * 90, me.z + 34);
    // engine
    if (eng) { const sp = Math.abs(me.speed); eng.o.frequency.value = 48 + sp * 0.085 + (me.boostT > 0 ? 25 : 0); eng.lp.frequency.value = 380 + sp * 0.9; eng.g.gain.value = paused || st.over ? 0 : 0.05 + sp / 1150 * 0.08; }
    drawHud(now);
    renderer.render(scene, camera);
  }
  function stop() {
    if (stopped) return; stopped = true;
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); window.removeEventListener('blur', onBlur);
    try { if (ac) ac.close(); } catch {}
    scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    renderer.dispose(); try { renderer.forceContextLoss(); } catch {}
    root.remove();
    if (opts.onExit) opts.onExit();
  }
  setup();
  raf = requestAnimationFrame(frame);
  window.__race = { get st() { return st; } };
  return { stop, get state() { return st; }, camera, scene };
}
