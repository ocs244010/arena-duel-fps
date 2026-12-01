// Weapon meshes built from primitives with canvas-generated textures, shared by the viewmodel, the player model
// (third person) and item pickups: the gun in the enemy's hands is exactly the gun in ours.
// Local frame: +X forward (barrel), +Z up, +Y left. Sizes are in Quake units (a weapon is ~45 units long).
// Detail is geometry, not paint: bevelled plates (extruded rectangles with a chamfer), recessed panel lines, bolts,
// vents and cooling holes, a loaded rocket in the RL bell, an ammo belt on the MG, ringed energy coils on the RG / LG.
// Static parts are merged into one mesh per material (5-8 draw calls a weapon); animated parts (the gauntlet's saw
// blade + its motion-blur ring, the shotgun's pump, the LG's crawling arc) stay separate children, and `live: true`
// gives the instance its own copies of the glow materials so a viewmodel can pulse its LG core / charge its rail
// coil without touching every other copy.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WEAPONS } from '../../shared/constants.js';
import { getSprite } from './particles.js';

export const WEAPON_COLORS = { [WEAPONS.ROCKET]: 0xff6a3a, [WEAPONS.RAIL]: 0x5cff9d, [WEAPONS.LIGHTNING]: 0xbfe8ff, [WEAPONS.SHOTGUN]: 0xffc86a, [WEAPONS.PLASMA]: 0xb26cff, [WEAPONS.MACHINEGUN]: 0xffe680, [WEAPONS.GAUNTLET]: 0xff9a5c };
export function weaponColor(w) { return WEAPON_COLORS[w] || 0xffffff; }

// ---------- procedural textures ----------
const hash = (x, y, s = 0) => { const v = Math.sin(x * 12.9898 + y * 78.233 + s * 37.719) * 43758.5453; return v - Math.floor(v); };
function vnoise(x, y, scale, seed = 0) {
  const xs = x / scale, ys = y / scale, x0 = Math.floor(xs), y0 = Math.floor(ys), fx = xs - x0, fy = ys - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, seed), b = hash(x0 + 1, y0, seed), c = hash(x0, y0 + 1, seed), d = hash(x0 + 1, y0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function paint(size, fn, linear = false) {
  const c = document.createElement('canvas'); c.width = c.height = size; const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size); const d = img.data; const px = [0, 0, 0];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { fn(px, x, y); const i = (y * size + x) * 4; d[i] = clamp01(px[0]) * 255; d[i + 1] = clamp01(px[1]) * 255; d[i + 2] = clamp01(px[2]) * 255; d[i + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const TEX = {};
export function weaponTexture(kind) {
  if (TEX[kind]) return TEX[kind];
  const s = 128;
  let t;
  if (kind === 'gunmetal') { // brushed blue-grey steel: horizontal brushing, panel seams, a rivet in each corner, scratches and grime
    t = paint(s, (px, x, y) => {
      const brush = vnoise(x, y * 9, 6, 1) * 0.16;
      const gx = x / s, gy = y / s, edge = Math.min(gx, 1 - gx, gy, 1 - gy);
      const seam = edge < 0.035 ? 0.55 : edge < 0.05 ? 0.85 : 1;
      const rx = Math.min(gx, 1 - gx) * s, ry = Math.min(gy, 1 - gy) * s, rivet = Math.hypot(rx - 9, ry - 9) < 3 ? 1.35 : 1;
      const scratch = vnoise(x * 0.3 + y, y * 0.05, 5, 4) > 0.82 ? 0.25 : 0;
      const grime = vnoise(x, y, 28, 7) * 0.22;
      const v = (0.72 + brush - grime + scratch) * seam * rivet;
      px[0] = v * 0.88; px[1] = v * 0.91; px[2] = v;
    });
  } else if (kind === 'wood') { // dark walnut: grain streaks with knots
    t = paint(s, (px, x, y) => {
      const g = vnoise(x * 0.25, y * 3 + Math.sin(x * 0.12) * 6, 4, 2), k = vnoise(x, y, 20, 3);
      const v = 0.55 + g * 0.5 - k * 0.25;
      px[0] = v * 0.95; px[1] = v * 0.62; px[2] = v * 0.36;
    });
  } else if (kind === 'blade') { // saw blade: radial brushing and a scorched ring
    t = paint(s, (px, x, y) => {
      const dx = x - s / 2, dy = y - s / 2, r = Math.hypot(dx, dy) / (s / 2), a = Math.atan2(dy, dx);
      const v = 0.7 + Math.sin(a * 40 + r * 8) * 0.06 + vnoise(a * 30, r * 60, 3, 5) * 0.15 - (r > 0.6 && r < 0.72 ? 0.25 : 0);
      px[0] = v * 0.95; px[1] = v * 0.95; px[2] = v;
    });
  } else if (kind === 'brass') { // cartridge brass: bright with a vertical brushing and a dark crimp band
    t = paint(s, (px, x, y) => {
      const v = 0.8 + vnoise(x * 6, y, 5, 8) * 0.2 - (y / s > 0.78 && y / s < 0.86 ? 0.35 : 0);
      px[0] = v; px[1] = v * 0.82; px[2] = v * 0.45;
    });
  }
  return (TEX[kind] = t);
}

// Constant white light map = the Q3 light-grid ambient for models: lifts the albedo uniformly whatever the room's
// lights do (a dark corner never swallows a player or a gun), one shared 1x1 texture, no extra draw cost.
let ambientMap = null;
export function ambientLightMap() {
  if (!ambientMap) { ambientMap = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); ambientMap.needsUpdate = true; }
  return ambientMap;
}
export const MODEL_AMBIENT = 0.7;

// ---------- shared materials (one program each; no runtime creation) ----------
const MATS = {};
function mat(key, make) { return MATS[key] || (MATS[key] = make()); }
// no environment map in the scene, so keep metalness moderate or the parts go black under hemisphere light
const body = () => mat('body', () => new THREE.MeshStandardMaterial({ map: weaponTexture('gunmetal'), color: 0xdde4ee, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.42, metalness: 0.3 }));
const dark = () => mat('dark', () => new THREE.MeshStandardMaterial({ map: weaponTexture('gunmetal'), color: 0x6a707c, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.6, metalness: 0.25 }));
const wood = () => mat('wood', () => new THREE.MeshStandardMaterial({ map: weaponTexture('wood'), color: 0xc08a5a, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.78, metalness: 0.05 }));
const steel = () => mat('steel', () => new THREE.MeshStandardMaterial({ map: weaponTexture('blade'), color: 0xe8ecf2, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.3, metalness: 0.35 }));
const brass = () => mat('brass', () => new THREE.MeshStandardMaterial({ map: weaponTexture('brass'), color: 0xf0c060, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.35, metalness: 0.5 }));
// real-firearm finishes for the four weapons in play (AK / handgun / SR / knife): no emissive parts
const blued = () => mat('blued', () => new THREE.MeshStandardMaterial({ map: weaponTexture('gunmetal'), color: 0x55595f, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.5, metalness: 0.35 }));
const polymer = () => mat('polymer', () => new THREE.MeshStandardMaterial({ color: 0x26282c, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.86, metalness: 0.05 }));
const odPolymer = () => mat('odpoly', () => new THREE.MeshStandardMaterial({ color: 0x4a5240, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.82, metalness: 0.05 }));
const akWood = () => mat('akwood', () => new THREE.MeshStandardMaterial({ map: weaponTexture('wood'), color: 0xa8825c, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.66, metalness: 0.05 }));
const bladeMetal = () => mat('blademetal', () => new THREE.MeshStandardMaterial({ map: weaponTexture('gunmetal'), color: 0xeef1f4, lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.22, metalness: 0.5 }));
const glass = () => mat('glass', () => new THREE.MeshStandardMaterial({ color: 0x14324a, roughness: 0.08, metalness: 0.2, emissive: 0x0a1a28, emissiveIntensity: 0.4 }));
const accent = (c) => mat('acc' + c, () => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.6, roughness: 0.3, metalness: 0.5 }));
const glow = (c) => mat('glow' + c, () => new THREE.MeshBasicMaterial({ color: c }));
const line = () => glow(0x0c0e12);   // recessed panel lines, vent slots, bores, cooling holes: unlit near-black
const blurMat = () => mat('blur', () => new THREE.MeshBasicMaterial({ color: 0xdfe6ee, map: getSprite('blur'), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));

// Geometry cache: identical primitives are shared across all instances.
const GEOS = {};
function geo(key, make) { return GEOS[key] || (GEOS[key] = make()); }
const cyl = (r1, r2, h, n = 12) => geo(`c${r1},${r2},${h},${n}`, () => new THREE.CylinderGeometry(r1, r2, h, n));
const box = (w, d, h) => geo(`b${w},${d},${h}`, () => new THREE.BoxGeometry(w, d, h));
const sph = (r, n = 12) => geo(`s${r},${n}`, () => new THREE.SphereGeometry(r, n, Math.max(6, n - 4)));
const tor = (r, t, n = 14) => geo(`t${r},${t},${n}`, () => new THREE.TorusGeometry(r, t, 6, n));
// Bevelled box: a rectangle inset by the chamfer, extruded with a one-segment bevel so every edge is a chamfer that
// catches the light (a plain BoxGeometry reads as a flat-shaded slab). Extrude UVs are in units: scaled so the
// texture spans the largest dimension once, like a BoxGeometry face.
const bev = (w, d, h, b = 0.6) => geo(`v${w},${d},${h},${b}`, () => {
  const s = new THREE.Shape(), x = w / 2 - b, y = d / 2 - b;
  s.moveTo(-x, -y); s.lineTo(x, -y); s.lineTo(x, y); s.lineTo(-x, y); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1, steps: 1 });
  g.center();
  const uv = g.attributes.uv, k = 1 / Math.max(w, d, h); for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k);
  return g;
});
// Saw blade: a disc with `teeth` hooked teeth around the rim (one shape, extruded thin), lying in the XZ plane
// (spin axis Y). UVs are the disc's own polar layout so the radial brushing of the 'blade' texture lines up.
const sawGeo = (r, teeth, th) => geo(`saw${r},${teeth},${th}`, () => {
  const s = new THREE.Shape(); const rt = r + 2.4, n = teeth;
  for (let i = 0; i < n; i++) {
    const a0 = i / n * Math.PI * 2, a1 = (i + 0.45) / n * Math.PI * 2, a2 = (i + 0.8) / n * Math.PI * 2;
    const p = (a, rr) => [Math.cos(a) * rr, Math.sin(a) * rr];
    if (i === 0) s.moveTo(...p(a0, r)); else s.lineTo(...p(a0, r));
    s.lineTo(...p(a1, rt)); s.lineTo(...p(a2, r * 0.97));       // hooked tooth: long leading edge, steep trailing edge
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: th, bevelEnabled: false });
  g.center();
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / (rt * 2) + 0.5, uv.getY(i) / (rt * 2) + 0.5);
  g.rotateX(Math.PI / 2); // extrude axis Z -> -Y: the blade stands in the XZ plane
  return g;
});
const knifeBladeGeo = () => geo('knifeblade', () => {
  const s = new THREE.Shape();
  s.moveTo(0, 1.05); s.lineTo(8.6, 1.05); s.lineTo(10.4, 0.75); s.lineTo(13, 0.15);   // spine, then the clip toward the tip
  s.quadraticCurveTo(10.5, -1.0, 6.5, -1.2); s.lineTo(0.6, -1.2); s.lineTo(0, -0.9); s.closePath(); // belly + edge back to the ricasso
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.36, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.12, bevelSegments: 1, steps: 1 });
  g.rotateX(Math.PI / 2); g.computeBoundingBox(); const bb = g.boundingBox; g.translate(0, -(bb.min.y + bb.max.y) / 2, 0);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 13, uv.getY(i) / 13);
  return g;
});
export const KNIFE_TILT = 0.45; // radians the knife is pitched up in its own frame (viewmodel.js places the hand to match)
const discGeo = (r) => geo(`disc${r}`, () => new THREE.CircleGeometry(r, 32).rotateX(Math.PI / 2));

// makeWeaponMesh(weapon, scale, { live }) -> Group with userData { muzzle:[x,y,z], blade, blur, pump, arc, live:{...} }
export function makeWeaponMesh(w, scale = 1, opts = {}) {
  const g = new THREE.Group();
  const c = weaponColor(w);
  // instance-owned glow materials (viewmodel animation) or the shared ones
  const live = opts.live ? { core: glow(c).clone(), coil: accent(c).clone() } : null;
  const coreMat = live ? live.core : glow(c), coilMat = live ? live.coil : accent(c);
  const add = (gm, m, x, y, z, rx = 0, ry = 0, rz = 0) => { const mesh = new THREE.Mesh(gm, m); mesh.position.set(x, y, z); mesh.rotation.set(rx, ry, rz); g.add(mesh); return mesh; };
  const tube = (r, len, x, y, z, m = body(), n = 12) => add(cyl(r, r, len, n), m, x, y, z, 0, 0, Math.PI / 2); // along +X
  const cone = (r1, r2, len, x, y, z, m = body(), n = 12) => add(cyl(r2, r1, len, n), m, x, y, z, 0, 0, Math.PI / 2); // r1 at the back, r2 at the front
  const ring = (r, t, x, y = 0, z = 0, m = accent(c), n = 14) => add(tor(r, t, n), m, x, y, z, 0, Math.PI / 2, 0);
  const disc = (r, x, y = 0, z = 0, m = line()) => add(cyl(r, r, 0.4, 16), m, x, y, z, 0, 0, Math.PI / 2); // a bore / cap facing +X
  // pistol grip (bevelled, raked back) + trigger guard + trigger
  const grip = (x, z, m = dark()) => { add(bev(4.6, 3.8, 9.5, 0.5), m, x, 0, z, 0, -0.28, 0); add(box(6, 1.1, 1.1), dark(), x + 3.6, 0, z + 4.4); add(box(0.7, 1.4, 2.4), line(), x + 2.6, 0, z + 5.2, 0, 0.3, 0); };
  // recessed panel line along an axis ('x' | 'z') on a surface; sits 0.15 proud of the surface so it never z-fights
  const seam = (len, x, y, z, axis = 'x') => add(axis === 'x' ? box(len, 0.5, 0.5) : axis === 'y' ? box(0.5, len, 0.5) : box(0.5, 0.5, len), line(), x, y, z);
  // hex bolt head
  const bolt = (x, y, z, r = 0.7, rx = 0, rz = Math.PI / 2) => add(cyl(r, r, 0.6, 6), dark(), x, y, z, rx, 0, rz);
  let muzzle = [30, 0, 0], anim = null;
  switch (w) {
    case WEAPONS.ROCKET: { // fat tube with panel rings, flared bell with a red rim and a loaded rocket showing its nose, rear exhaust with vents
      tube(6, 40, 8, 0, 0); for (const x of [-7, 5, 17]) ring(6.05, 0.35, x, 0, 0, line(), 18);   // tube + recessed panel rings
      cone(6, 8, 7, 31.5, 0, 0, dark()); ring(8.1, 0.9, 35, 0, 0, accent(0xff3020));           // bell + red rim
      disc(6.6, 34.6); tube(3.2, 8, 31, 0, 0, dark(), 10); cone(3.2, 0.4, 5, 37.5, 0, 0, accent(0xff3020), 10); // dark bore, rocket body, red nose
      cone(6, 4.2, 6, -15, 0, 0, dark()); disc(3.6, -18.2); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; add(box(3, 0.6, 1.4), line(), -13.5, Math.cos(a) * 5.4, Math.sin(a) * 5.4, a, 0, 0); } // exhaust cone, bore, vents
      for (let i = 0; i < 4; i++) add(box(2.2, 13.6, 1), line(), 11 + i * 3.2, 0, 6.2);        // top vents
      add(bev(24, 1.6, 1.8, 0.4), dark(), 6, 6.9, 0); add(bev(24, 1.6, 1.8, 0.4), dark(), 6, -6.9, 0);   // side rails
      for (const x of [-4, 6, 16]) { bolt(x, 7.9, 0, 0.6, 0, 0); bolt(x, -7.9, 0, 0.6, 0, 0); }
      add(bev(18, 9, 9.5, 0.9), body(), -2, 0, -8); seam(14, -2, 4.65, -8); seam(14, -2, -4.65, -8); add(bev(8, 6, 3.5, 0.5), dark(), -12, 0, -14.4); // receiver + panel lines + magazine
      add(bev(14, 2.6, 2.4, 0.5), dark(), -4, 0, 10.4); add(box(2, 2.6, 4), dark(), -10, 0, 8); add(box(2, 2.6, 4), dark(), 2, 0, 8); // carry handle
      add(box(1.2, 1.2, 3), dark(), 24, 0, 7.2); add(box(0.6, 3, 0.8), dark(), 24, 0, 8.8);                  // front sight
      add(box(4, 1, 2.2), glow(c), 4, -4.7, -10); grip(2, -17.5);
      muzzle = [38, 0, 0]; break;
    }
    case WEAPONS.RAIL: { // SR: bolt-action sniper rifle - long tapered barrel + brake, round action with the bolt handle, OD polymer stock, scope on two rings
      cone(1.35, 1.0, 34, 27, 0, 1.2, blued(), 12); tube(1.7, 4.5, 45.5, 0, 1.2, blued(), 10); disc(0.6, 47.8, 0, 1.2);   // barrel, muzzle brake, bore
      for (const x of [44.2, 45.6, 46.9]) add(box(0.6, 3.6, 0.9), line(), x, 0, 1.2);                                    // brake ports
      tube(2.3, 17, -1.5, 0, 1.4, blued(), 14); add(box(4, 0.6, 1.6), line(), 1.5, -2.3, 2.3);                              // round action + ejection port
      add(cyl(0.45, 0.45, 4.2, 6), blued(), -7.5, -3.6, 0.8, Math.PI / 2 - 0.35, 0, 0); add(sph(1.0, 8), blued(), -7.6, -5.5, 0.1); // bolt handle + knob
      add(bev(24, 4.6, 4.2, 0.8), odPolymer(), 13.5, 0, -1.6); for (let i = 0; i < 4; i++) { seam(2.6, 8 + i * 3.4, 2.35, -1.6, 'z'); seam(2.6, 8 + i * 3.4, -2.35, -1.6, 'z'); } // forend + grip ribs
      add(bev(15, 5.0, 5.4, 0.8), odPolymer(), -3, 0, -1.8); add(bev(5, 2.8, 3.6, 0.4), polymer(), 0, 0, -5.6);             // stock body around the action, box magazine
      add(bev(3.8, 3.4, 8.6, 0.6), odPolymer(), -5, 0, -7.6, 0, -0.25, 0);                                                  // pistol grip
      add(box(6, 0.9, 0.9), blued(), -1.4, 0, -5.4); add(box(0.9, 0.9, 2.2), blued(), 1.4, 0, -4.6); add(box(0.5, 1.0, 2.0), blued(), -0.8, 0, -4.4, 0, 0.3, 0); // trigger guard + trigger
      add(bev(20, 3.8, 6.2, 0.8), odPolymer(), -19.5, 0, -2.6); add(bev(11, 3.4, 2.2, 0.6), odPolymer(), -19, 0, 1.6);      // butt stock + cheek riser
      add(bev(1.6, 4.0, 6.8, 0.4), polymer(), -30.2, 0, -2.6);                                                             // rubber butt pad
      tube(1.55, 19, 1, 0, 7.4, polymer(), 14); cone(1.55, 2.6, 5, 13, 0, 7.4, polymer(), 14); cone(2.3, 1.55, 4, -10.5, 0, 7.4, polymer(), 14); // scope tube, objective + ocular bells
      add(cyl(2.4, 2.4, 0.3, 16), glass(), 15.6, 0, 7.4, 0, 0, Math.PI / 2); add(cyl(2.1, 2.1, 0.3, 16), glass(), -12.6, 0, 7.4, 0, 0, Math.PI / 2); // lenses
      add(cyl(0.95, 0.95, 1.8, 10), polymer(), 1, 0, 9.4); add(cyl(0.95, 0.95, 1.8, 10), polymer(), 1, -2.1, 7.4, Math.PI / 2, 0, 0); // elevation + windage turrets
      for (const x of [-4, 5.5]) { add(box(1.6, 3.4, 4.2), blued(), x, 0, 4.6); add(tor(1.75, 0.35, 12), blued(), x, 0, 7.4, 0, Math.PI / 2, 0); } // scope mounts + rings
      for (const y of [1.2, -1.2]) add(cyl(0.35, 0.35, 11, 6), blued(), 19.5, y, -4.3, 0, 0, Math.PI / 2);                // folded bipod legs
      muzzle = [48, 0, 1.2]; break;
    }
    case WEAPONS.LIGHTNING: { // barrel wrapped by three coil rods, a crawling arc ring, front emitter ring with a pulsing core, coil pack behind
      tube(3.4, 30, 8, 0, 0); for (let i = 0; i < 3; i++) { const a = i * 2.094 + 0.5; add(bev(28, 1.5, 1.5, 0.35), coilMat, 9, Math.cos(a) * 5.3, Math.sin(a) * 5.3); add(sph(1.1, 8), coreMat, 24.5, Math.cos(a) * 5.3, Math.sin(a) * 5.3); }
      for (const x of [-2, 6, 14]) ring(5.4, 0.6, x, 0, 0, dark(), 12);                           // rod clamps
      ring(5.8, 1, 22); ring(5.8, 1, -4); add(sph(2.9, 12), coreMat, 25, 0, 0);                     // emitter rings + core
      tube(5, 10, -13, 0, 0, dark()); for (let i = 0; i < 3; i++) ring(5.2, 0.6, -16 + i * 3, 0, 0, coilMat);  // coil pack
      add(bev(14, 8, 9, 0.9), body(), -6, 0, -5); seam(10, -6, 4.15, -3); seam(10, -6, -4.15, -3); add(bev(12, 2.6, 2.4, 0.5), dark(), -4, 0, 8.2); add(box(2, 2.6, 3), dark(), -9, 0, 6); add(box(2, 2.6, 3), dark(), 1, 0, 6);
      add(cyl(0.8, 0.8, 12, 6), dark(), -10, 4.5, -2, 0, 0, Math.PI / 2); add(cyl(0.8, 0.8, 8, 6), dark(), -14, 3.5, -6, 0.6, 0, Math.PI / 2); add(box(3, 1, 1.6), glow(c), -2, -4.3, -6); grip(-2, -14.5); // cables, lamp
      // crawling arc: a thin bright ring around the rods that spins and slides while the beam is on (viewmodel + model)
      const arc = new THREE.Mesh(tor(5.3, 0.3, 10), coreMat); arc.rotation.y = Math.PI / 2; arc.position.set(10, 0, 0); arc.visible = false;
      anim = { arc };
      muzzle = [28, 0, 0]; break;
    }
    case WEAPONS.SHOTGUN: { // Handgun: modern striker-fired pistol - blued slide with rear serrations and an ejection port, polymer frame + grip, three-dot sights
      add(bev(20, 3.1, 3.7, 0.45), blued(), 6, 0, 2.4); add(box(4.2, 0.4, 0.7), line(), 9.5, -1.4, 4.1);                 // slide + ejection port
      for (let i = 0; i < 6; i++) { add(box(0.4, 0.35, 2.8), line(), -2.6 + i * 0.85, 1.58, 2.3); add(box(0.4, 0.35, 2.8), line(), -2.6 + i * 0.85, -1.58, 2.3); } // rear serrations
      disc(0.75, 16.05, 0, 2.5); add(box(0.4, 2.0, 1.9), blued(), 16.1, 0, 2.5);                                            // bore + barrel crown face
      add(box(0.9, 0.8, 0.8), polymer(), 15, 0, 4.55); add(sph(0.22, 6), glow(0xf2f2e6), 15, 0, 4.95);                     // front sight + dot
      add(box(1.4, 2.6, 0.9), polymer(), -3, 0, 4.6); for (const y of [0.85, -0.85]) add(sph(0.2, 6), glow(0xf2f2e6), -3, y, 5.0); // rear sight + dots
      add(bev(15.5, 2.9, 2.6, 0.45), polymer(), 5.2, 0, -0.7); for (let i = 0; i < 3; i++) add(box(1.3, 3.0, 0.3), line(), 9.5 + i * 1.7, 0, -2.05); // frame + accessory rail
      add(bev(4.6, 3.0, 9.6, 0.6), polymer(), -5.6, 0, -6.4, 0, -0.26, 0);                                                 // grip, raked back
      for (let i = 0; i < 4; i++) { add(box(3.2, 0.3, 0.6), line(), -5.5 + i * 0.45, 1.55, -4.2 - i * 1.7, 0, -0.26, 0); add(box(3.2, 0.3, 0.6), line(), -5.5 + i * 0.45, -1.55, -4.2 - i * 1.7, 0, -0.26, 0); } // grip texture
      add(bev(5, 3.2, 1.0, 0.3), polymer(), -7.2, 0, -11.3, 0, -0.26, 0);                                                   // magazine base plate
      add(box(5.6, 1.6, 0.8), polymer(), 0.6, 0, -3.6); add(box(0.8, 1.6, 2.4), polymer(), 3.2, 0, -2.6); add(box(0.6, 0.9, 1.9), blued(), 0.4, 0, -2.4, 0, 0.25, 0); // trigger guard + trigger
      muzzle = [16.5, 0, 2.5]; break;
    }
    case WEAPONS.PLASMA: { // bulbous emitter behind three coil rings, finned bevelled body with panel lines, rear tank
      add(bev(26, 8, 9, 1), body(), 2, 0, 0); seam(18, 2, 4.15, 2); seam(18, 2, -4.15, 2); seam(18, 2, 4.15, -2); seam(18, 2, -4.15, -2);
      tube(3, 14, 18, 0, 0, dark()); for (let i = 0; i < 3; i++) ring(5, 1.2, 12 + i * 5, 0, 0, coilMat, 16);
      add(sph(6, 16), accent(c), 26, 0, 0); add(sph(3.7, 12), coreMat, 29.6, 0, 0);
      for (let i = 0; i < 4; i++) add(bev(1.4, 9, 3.6, 0.3), dark(), -4 + i * 4, 0, 6.2);           // cooling fins
      tube(3.5, 10, -16, 0, 3, dark()); add(cyl(3.7, 3.7, 1.2, 12), accent(c), -21.5, 0, 3, 0, 0, Math.PI / 2); ring(3.6, 0.3, -12, 0, 3, line(), 12); // tank + cap + seam
      add(bev(12, 2, 1.6, 0.3), dark(), -4, 0, 5.6); add(box(3, 1, 1.6), glow(c), -4, -4.3, -2); for (const x of [-8, 0, 8]) { bolt(x, 4.3, -3.4, 0.5, 0, 0); bolt(x, -4.3, -3.4, 0.5, 0, 0); } grip(0, -12.5);
      muzzle = [33, 0, 0]; break;
    }
    case WEAPONS.MACHINEGUN: { // AK: stamped-steel receiver with a ribbed dust cover, wooden handguards / grip / stock, gas tube, curved 30-round magazine, slant brake
      add(bev(22, 4.4, 5.6, 0.45), blued(), -3, 0, 0); tube(2.15, 20, -3.5, 0, 2.1, blued(), 14);                          // receiver + rounded dust cover
      for (const x of [-11, -7, -3, 1, 5]) add(box(0.5, 4.5, 0.5), line(), x, 0, 4.0);                                     // dust cover ribs
      add(box(3.6, 0.6, 1.2), line(), 3, -2.25, 1.4); add(box(1.4, 1.6, 1.0), blued(), 6.5, -2.6, 1.6);                     // ejection port + charging handle
      add(box(9, 0.4, 1.2), blued(), -5, -2.35, -0.6, 0.12, 0, 0);                                                          // selector lever
      tube(1.0, 26, 21, 0, 0.6, blued(), 10); cone(1.25, 1.1, 3.6, 34.8, 0, 0.6, blued(), 10); disc(0.55, 36.7, 0, 0.6);    // barrel, slant brake, bore
      tube(1.1, 12, 15, 0, 3.0, blued(), 8);                                                                                // gas tube
      add(bev(11, 3.6, 2.4, 0.6), akWood(), 14.5, 0, 3.2); add(bev(12.5, 4.6, 4.4, 0.9), akWood(), 14, 0, -0.6);           // upper + lower handguards
      add(box(2.2, 2.6, 3.6), blued(), 22, 0, 1.9); add(box(1.6, 2.4, 1.8), blued(), 31, 0, 1.7); add(box(0.5, 0.5, 2.6), blued(), 31, 0, 3.6); // gas block, front sight base + post
      for (const y of [1.1, -1.1]) add(box(1.4, 0.4, 2.6), blued(), 31, y, 3.4);                                         // front sight ears
      add(bev(3.6, 2.6, 1.8, 0.3), blued(), 8.5, 0, 3.6); add(box(0.4, 2.0, 0.9), line(), 8.8, 0, 4.6);                     // rear sight leaf + notch
      for (let i = 0; i < 4; i++) add(bev(4.6, 2.6, 4.2, 0.45), polymer(), 4.2 + i * 1.7 + i * i * 0.35, 0, -4.8 - i * 3.6, 0, -(0.18 + i * 0.16), 0); // curved magazine
      add(bev(3.6, 3.0, 8.4, 0.6), akWood(), -5.6, 0, -7.2, 0, -0.3, 0);                                                    // pistol grip
      add(box(6, 0.9, 0.8), blued(), -0.2, 0, -3.6); add(box(0.5, 0.9, 1.8), blued(), -0.6, 0, -2.9, 0, 0.3, 0);             // trigger guard + trigger
      add(bev(17, 3.4, 5.2, 0.8), akWood(), -21.5, 0, -2.8, 0, 0.08, 0); add(bev(1.2, 3.6, 6.4, 0.3), blued(), -30.3, 0, -3.5, 0, 0.08, 0); // stock (dropped a little) + butt plate
      muzzle = [37, 0, 0.6]; break;
    }
    default: { // Knife: clip-point combat blade, steel guard, ridged polymer handle and a steel pommel (handle centred on x = -5)
      add(knifeBladeGeo(), bladeMetal(), 0.2, 0, 0); add(box(9, 0.5, 0.35), line(), 4.6, 0, 0.72);                         // blade + fuller line
      add(box(0.9, 2.8, 3.8), blued(), -0.3, 0, -0.1);                                                                      // guard
      cone(1.15, 1.3, 8.4, -5, 0, 0, polymer(), 12); for (let i = 0; i < 4; i++) ring(1.3, 0.18, -8 + i * 2, 0, 0, polymer(), 12); // handle + grip rings
      cone(1.3, 0.9, 1.4, -9.9, 0, 0, blued(), 10);                                                                         // pommel
      muzzle = [13, 0, 0]; anim = { knifeTilt: KNIFE_TILT }; break;
    }
  }
  mergeByMaterial(g);
  if (anim && anim.knifeTilt) { // knife: the whole blade tilts up so it reads from the first-person view (handle stays in the fist)
    for (const m of g.children) m.geometry.rotateY(-anim.knifeTilt);
    const c = Math.cos(anim.knifeTilt), sn = Math.sin(anim.knifeTilt); muzzle = [muzzle[0] * c, muzzle[1], muzzle[0] * sn]; anim = null;
  }
  if (anim) { if (anim.mount) g.add(anim.mount); else for (const k in anim) g.add(anim[k]); }
  g.scale.setScalar(scale);
  g.userData.muzzle = muzzle.map((v) => v * scale);
  g.userData.blade = anim && anim.blade || null; g.userData.blur = anim && anim.blur || null; g.userData.pump = anim && anim.pump || null; g.userData.arc = anim && anim.arc || null; g.userData.live = live;
  return g;
}

// Collapse the ~40-80 primitive parts of a weapon into one mesh per material (5-8 draw calls instead of dozens):
// with dozens of pickups plus the enemy's and our own weapon in view, this is most of the item draw-call budget.
function mergeByMaterial(g) {
  const byMat = new Map();
  for (const m of [...g.children]) {
    if (!m.isMesh) continue; // child groups (blade mount, pump) are merged on their own
    m.updateMatrix();
    // extruded (bevelled) parts are non-indexed while the primitives are indexed: merge everything non-indexed
    const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
    if (!byMat.has(m.material)) byMat.set(m.material, []);
    byMat.get(m.material).push(geo);
    g.remove(m);
  }
  for (const [material, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    for (const gg of geos) gg.dispose();
    if (merged) g.add(new THREE.Mesh(merged, material));
  }
}
