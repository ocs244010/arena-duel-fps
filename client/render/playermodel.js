// Remote player model: a Q3-style armoured humanoid built from primitives with canvas-generated skins, posed
// procedurally from the interpolated snapshot state (Q3 bbox: feet at -24, head at +32; the origin is at the hips).
//   skeleton   root (yaw) -> legs [pelvis, hips -> knees -> boots] (turn toward the movement direction)
//                         -> torso (lean / twist / pitch) [chest, pads, head] -> gunRig (aim pitch) [both arms, weapon]
//   dressing   dress() hangs the plain white body (a smooth mannequin, no gear, no face) on the skeleton and merges
//              each bone's parts into one mesh per material; the player paints over it (client/skinpaint.js)
//   animation  run cycle scaled by speed with strafe / backpedal variants, torso lean into the velocity, strafe roll,
//              idle breathing, jump tuck / fall reach, landing dip, crouch pose + crouch walk, torso + head pitch aim,
//              two-bone IK keeps the hands on the held weapon (the same mesh as the first-person view): both hands
//              on the big weapons, the free arm swinging with the run for the machinegun / gauntlet; recoil per FIRE
//              event, pain flinch per PAIN event, three death falls (back / forward / side) into a corpse pose; a gib
//              death hides the body (the chunks come from effects).
//   readability  team-coloured emissive stripe + visor on every skin, blob shadow under the feet.
// Skins are chosen from the player's name (bots) unless the snapshot carries a chosen one.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { WEAPONS, EV, playerColorHex } from '../../shared/constants.js';
import { makeWeaponMesh, ambientLightMap, MODEL_AMBIENT } from './weapons.js';
import { getSprite } from './particles.js';
import { runPose, bladeBlur, ease } from './anim.js';

// ---------- skins ----------
const SKINS = {
  // the only skin: a smooth white humanoid with no gear and no face - a blank canvas for the player's own drawing
  plain: { base: [0.93, 0.93, 0.92], plate: [0.93, 0.93, 0.92], suit: [0.93, 0.93, 0.92], flesh: [0.93, 0.93, 0.92], face: false, plain: true },
};
export const SKIN_NAMES = Object.keys(SKINS);
export const SKIN_PALETTE = SKINS; // read-only palette for the menu preview
export function skinFor(name, id = 0) {
  let h = id * 7; for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SKIN_NAMES[h % SKIN_NAMES.length];
}

// ---------- player paint (the player's own drawing over the skin) ----------
// Every paintable part (armour / plate / undersuit / flesh, not the glowing visor parts) gets a second UV set, `paintUv`,
// into one PAINT_SIZE x PAINT_SIZE atlas: each part's triangles are grouped by their dominant axis and projected onto
// that axis plane (a convex part never overlaps itself that way), and the charts are shelf-packed at the largest uniform
// texel density that fits. The layout depends only on the skin's geometry, so every client computes the same atlas
// and a drawing made in the editor (client/skinpaint.js) lands on the same spots for the opponent. The paint is an RGBA
// overlay: alpha 0 leaves the skin as it is.
export const PAINT_SIZE = 512;
let blankPaint = null;
const blankPaintTex = () => { if (!blankPaint) { blankPaint = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); blankPaint.needsUpdate = true; } return blankPaint; };
function makePaintable(mat, tex = null) {
  mat.userData.paintU = { value: tex || blankPaintTex() };
  mat.customProgramCacheKey = () => 'paintable';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.paintMap = mat.userData.paintU;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 paintUv;\nvarying vec2 vPaintUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvPaintUv = paintUv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D paintMap;\nvarying vec2 vPaintUv;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n{ vec4 pc = texture2D( paintMap, vPaintUv ); diffuseColor.rgb = mix( diffuseColor.rgb, pc.rgb, pc.a ); }');
  };
  return mat;
}
const PAINT_ROLES = ['armor', 'plate', 'suit', 'flesh'];
// a paint texture from an image / canvas: crisp texels (pixel-art look), no mipmaps (the atlas charts are packed tight)
export function paintTexture(src, Kind = THREE.Texture) {
  const t = new Kind(src); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; return t;
}
// Pack the paint atlas for a dressed skeleton: sets `paintUv` on every part geometry and returns the chart rects.
function layoutPaint(parts) {
  const S = PAINT_SIZE, charts = [];
  parts.forEach((g, part) => {
    const p = g.attributes.position.array, groups = [[], [], [], [], [], []];
    for (let t = 0; t < p.length / 9; t++) {
      const i = t * 9, ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx_ = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
      const n = [ay * bz - az * by, az * bx_ - ax * bz, ax * by - ay * bx_], a = [0, 1, 2].reduce((m, k) => (Math.abs(n[k]) > Math.abs(n[m]) ? k : m), 0);
      groups[a * 2 + (n[a] < 0 ? 1 : 0)].push(t);
    }
    groups.forEach((tris, k) => {
      if (!tris.length) return;
      const axis = k >> 1, ua = axis === 0 ? 1 : 0, va = axis === 2 ? 1 : 2;
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const t of tris) for (let j = 0; j < 3; j++) { const i = t * 9 + j * 3, u = p[i + ua], v = p[i + va]; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      charts.push({ g, part, tris, ua, va, u0, u1, v0, v1 });
    });
  });
  const pack = (D, commit) => {
    let x = 0, y = 0, rowH = 0;
    const order = charts.map((c, i) => i).sort((a, b) => (charts[b].v1 - charts[b].v0) - (charts[a].v1 - charts[a].v0) || a - b);
    for (const i of order) {
      const c = charts[i], w = Math.ceil((c.u1 - c.u0) * D) + 2, h = Math.ceil((c.v1 - c.v0) * D) + 2;
      if (w > S) return false;
      if (x + w > S) { x = 0; y += rowH; rowH = 0; }
      if (y + h > S) return false;
      if (commit) { c.x = x; c.y = y; c.w = w; c.h = h; }
      x += w; rowH = Math.max(rowH, h);
    }
    return true;
  };
  let lo = 0.25, hi = 8;
  for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (pack(mid, false)) lo = mid; else hi = mid; }
  pack(lo, true);
  for (const c of charts) {
    const p = c.g.attributes.position.array, uv = c.g.attributes.paintUv.array;
    for (const t of c.tris) for (let j = 0; j < 3; j++) {
      const vi = t * 3 + j, i = vi * 3;
      const X = c.x + 1 + (p[i + c.ua] - c.u0) * lo, Y = c.y + 1 + (c.v1 - p[i + c.va]) * lo;
      uv[vi * 2] = X / S; uv[vi * 2 + 1] = 1 - Y / S;
    }
  }
  return { density: lo, charts: charts.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h, part: c.part })) };
}

const SKIN_MATS = {};
// Materials per (skin, team colour): the same program set for every combination (map / map + emissiveMap), so a
// new skin joining mid-match never compiles a shader.
export function skinMaterials(name, color) {
  const key = name + ':' + color;
  if (SKIN_MATS[key]) return SKIN_MATS[key];
  const sk = SKINS[name] || SKINS.plain;
  // one smooth matte white for every part ("visor" role: unused by the plain body, kept for the shared role table)
  const white = () => new THREE.MeshStandardMaterial({ color: new THREE.Color(...sk.base), lightMap: ambientLightMap(), lightMapIntensity: MODEL_AMBIENT, roughness: 0.62, metalness: 0.0 });
  const m = { armor: white(), plate: white(), suit: white(), flesh: white(), visor: new THREE.MeshBasicMaterial({ color: 0x15171a }) };
  for (const r of PAINT_ROLES) makePaintable(m[r]);
  return (SKIN_MATS[key] = m);
}

// ---------- geometry (shared, z-up) ----------
const GEO = {};
const geo = (k, make) => GEO[k] || (GEO[k] = make());
const zcyl = (rt, rb, h, n = 10) => geo(`c${rt},${rb},${h},${n}`, () => new THREE.CylinderGeometry(rt, rb, h, n).rotateX(Math.PI / 2)); // axis +z, rt at the top
const zsph = (r, n = 10, m = 7) => geo(`s${r},${n},${m}`, () => new THREE.SphereGeometry(r, n, m).rotateX(Math.PI / 2));
const bx = (w, d, h) => geo(`b${w},${d},${h}`, () => new THREE.BoxGeometry(w, d, h));
// helmet: a cap over the top (down to the brow) plus a skirt around the back and sides, open at the face (+x)
const helmetCap = (r) => geo(`hc${r}`, () => new THREE.SphereGeometry(r, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.5).rotateX(Math.PI / 2));
const helmetSkirt = (r) => geo(`hs${r}`, () => new THREE.SphereGeometry(r, 14, 4, Math.PI * 4 / 3, Math.PI * 4 / 3, Math.PI * 0.5, Math.PI * 0.32).rotateX(Math.PI / 2));
// bevelled plate (armour panels): a rectangle extruded with a chamfer, like the weapon plates
const plateGeo = (w, d, h, b = 0.5) => geo(`p${w},${d},${h},${b}`, () => {
  const s = new THREE.Shape(), x = w / 2 - b, y = d / 2 - b;
  s.moveTo(-x, -y); s.lineTo(x, -y); s.lineTo(x, y); s.lineTo(-x, y); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 1, steps: 1 });
  g.center(); const uv = g.attributes.uv, k = 1 / Math.max(w, d, h); for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k);
  return g;
});

const L1 = 10, L2 = 10; // upper arm / forearm lengths
const WEAPON_SCALE = 0.78;
// where the hands go on each weapon (weapon-local, unscaled): [grip, foregrip | null (one-handed: the other arm swings free)]
const HANDS = {
  [WEAPONS.ROCKET]: [[2, 0, -15], [15, 0, -7]], [WEAPONS.RAIL]: [[-4, 0, -10], [12, 0, -2]], [WEAPONS.LIGHTNING]: [[-2, 0, -12], [8, 0, -5]],
  [WEAPONS.SHOTGUN]: [[-6, 0, -8], null], [WEAPONS.PLASMA]: [[0, 0, -10], [12, 0, -5]], [WEAPONS.MACHINEGUN]: [[-6, 0, -9], null], [WEAPONS.GAUNTLET]: [[-12, 0, -1], null],
};
const WEAPON_POS = new THREE.Vector3(7, -4.5, -1); // gunRig space (pivot on the shoulder line)
const NEG_Z = new THREE.Vector3(0, 0, -1);
const _v = new THREE.Vector3(), _S = new THREE.Vector3(), _d = new THREE.Vector3(), _E = new THREE.Vector3(), _p = new THREE.Vector3(), _t = new THREE.Vector3(), _q = new THREE.Quaternion();
const HINT_R = new THREE.Vector3(-0.3, -1, -0.7), HINT_L = new THREE.Vector3(-0.2, 1, -0.9);
// Two-bone IK: aim `shoulder` and `elbow` (children of the same space as `target`) so the hand reaches the target,
// the elbow bending toward `hint`.
function solveArm(shoulder, elbow, target, hint) {
  _S.copy(shoulder.position); _d.subVectors(target, _S);
  let dist = _d.length(); const max = (L1 + L2) * 0.995;
  if (dist > max) dist = max; if (dist < 1) dist = 1;
  _d.normalize();
  const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  _p.copy(hint).addScaledVector(_d, -hint.dot(_d));
  if (_p.lengthSq() < 1e-6) _p.set(0, 0, -1).addScaledVector(_d, -_d.z);
  _p.normalize();
  _E.copy(_S).addScaledVector(_d, a).addScaledVector(_p, h);
  _t.copy(_S).addScaledVector(_d, dist);
  shoulder.quaternion.setFromUnitVectors(NEG_Z, _v.subVectors(_E, _S).normalize());
  _q.setFromUnitVectors(NEG_Z, _v.subVectors(_t, _E).normalize());
  elbow.quaternion.copy(shoulder.quaternion).invert().multiply(_q);
}
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

// Merge a bone's dressing (direct child meshes tagged deco) into one mesh per material; child bones are untouched.
function mergeBone(g) {
  const byMat = new Map();
  for (const m of [...g.children]) {
    if (!m.isMesh || !m.userData.deco) continue;
    let geo = m.userData.baked;
    if (!geo) { m.updateMatrix(); geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix); }
    if (!byMat.has(m.material)) byMat.set(m.material, { role: m.userData.role, geos: [] });
    byMat.get(m.material).geos.push(geo); g.remove(m);
  }
  for (const [material, { role, geos }] of byMat) {
    const merged = mergeGeometries(geos, false); for (const gg of geos) gg.dispose();
    if (merged) { const mm = new THREE.Mesh(merged, material); mm.userData.role = role; mm.userData.deco = true; g.add(mm); }
  }
}

let shadowMat = null, shadowGeo = null;

export class PlayerModel {
  // color: the default colour for this model (the renderer's own / enemy colour); name -> default skin. A chosen
  // skin / colour arriving in the snapshot (sk / col) replaces both, see setSkin().
  constructor(scene, color, name = '', id = 0) {
    this.scene = scene; this.color = color; this.id = id;
    this.defaultSkin = this.skin = SKINS[name] ? name : skinFor(name, id); // a player named after a skin gets it
    this.defaultColor = color;
    this.paintTex = null; this.paintSkin = null; this.paintMats = null; this.paintSrc = null;
    this.mats = skinMaterials(this.skin, color);
    this.root = new THREE.Group();
    // ---- skeleton: legs + pelvis (turn toward the movement direction) ----
    this.legs = new THREE.Group(); this.root.add(this.legs);
    const leg = (side) => { const hip = new THREE.Group(); hip.position.set(0, side * 5, 1); this.legs.add(hip); const knee = new THREE.Group(); knee.position.z = -11; hip.add(knee); hip.userData.knee = knee; return hip; };
    this.hipL = leg(1); this.hipR = leg(-1);
    // ---- torso (pivot at the waist), head, gun rig (both arms + the weapon, pitched together about the shoulder line) ----
    this.torso = new THREE.Group(); this.torso.position.z = 6; this.root.add(this.torso);
    this.head = new THREE.Group(); this.head.position.z = 23.5; this.torso.add(this.head);
    this.gunRig = new THREE.Group(); this.gunRig.position.z = 16; this.torso.add(this.gunRig);
    const arm = (side) => { const sh = new THREE.Group(); sh.position.set(0, side * 8.2, 0); this.gunRig.add(sh); const el = new THREE.Group(); el.position.z = -10; sh.add(el); sh.userData.elbow = el; return sh; };
    this.armR = arm(-1); this.armL = arm(1);
    this.weaponHolder = new THREE.Group(); this.weaponHolder.position.copy(WEAPON_POS); this.gunRig.add(this.weaponHolder);
    this.weaponMeshes = {}; this.weaponId = -1;
    this.bones = [this.legs, this.hipL, this.hipR, this.hipL.userData.knee, this.hipR.userData.knee, this.torso, this.head, this.armR, this.armL, this.armR.userData.elbow, this.armL.userData.elbow];
    this.dress(this.skin);
    // blob shadow (Q3 cg_shadows 1)
    if (!shadowMat) { shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, map: getSprite('soft'), transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }); shadowGeo = new THREE.CircleGeometry(20, 20); }
    this.shadow = new THREE.Mesh(shadowGeo, shadowMat.clone()); this.shadow.renderOrder = 2;
    scene.add(this.root, this.shadow);
    this.group = this.root; // renderer hook (precompile)
    // animation state
    this.cycle = 0; this.runAmt = 0; this.legsYaw = 0; this.lean = [0, 0]; this.airAmt = 0; this.duckAmt = 0;
    this.dead = false; this.deadAt = 0; this.deathKind = 0; this.deaths = 0; this.gibbed = false;
    this.fireAt = -1e9; this.fireWeapon = 0; this.painAt = -1e9; this.painSide = 1; this.landAt = -1e9; this.landHard = false; this.jumpAt = -1e9;
    this.bladeAngle = 0; this.bladeSpin = 0; this.arcPhase = 0;
    this.gripR = new THREE.Vector3(); this.gripL = new THREE.Vector3(); this.restL = new THREE.Vector3(3, 7, -15); this.twoHanded = true;
  }
  // Hang a skin's parts on the skeleton (replacing the previous dressing) and merge each bone into one mesh per
  // material. Every part carries its material role so setSkin() can recolour without rebuilding.
  dress(skin) {
    for (const b of this.bones) for (const m of [...b.children]) if (m.isMesh && m.userData.deco) { b.remove(m); m.geometry.dispose(); }
    const M = this.mats, sk = SKINS[skin];
    const ROLE = new Map([[M.armor, 'armor'], [M.plate, 'plate'], [M.suit, 'suit'], [M.flesh, 'flesh'], [M.visor, 'visor']]);
    const mesh = (parent, g, m, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.rotation.set(rx, ry, rz); o.userData.role = ROLE.get(m); o.userData.deco = true; parent.add(o); return o; };
    const kneeL = this.hipL.userData.knee, kneeR = this.hipR.userData.knee, elR = this.armR.userData.elbow, elL = this.armL.userData.elbow;
    this.dressPlain(mesh, M, kneeL, kneeR, elL, elR);
    // paint atlas: every part baked into its bone's space with a `paintUv` set, then merged as before
    const parts = [];
    for (const b of this.bones) for (const m of b.children) if (m.isMesh && m.userData.deco) {
      m.updateMatrix();
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
      g.setAttribute('paintUv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      m.userData.baked = g;
      if (m.userData.role !== 'visor') parts.push(g);
    }
    this.paintLayout = layoutPaint(parts);
    for (const b of this.bones) mergeBone(b);
  }
  // Plain body: the めっちゃカメレオン figure - a smooth white gingerbread-like silhouette, big round head, thick
  // tube arms and legs with rounded ends (no hands, no feet, no face). Every surface is paintable (client/skinpaint.js).
  dressPlain(mesh, M, kneeL, kneeR, elL, elR) {
    const smooth = (a, b, t) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
    // Finish a surface of revolution: optional per-vertex reshaping (front/back asymmetry: chest, buttocks, calves,
    // the back of the skull), then smooth normals across the lathe seam, and an empty uv set (merged parts need one).
    const finish = (g, shape) => {
      if (shape) { const P = g.attributes.position, v = new THREE.Vector3(); for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); shape(v); P.setXYZ(i, v.x, v.y, v.z); } }
      g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g); g.computeVertexNormals();
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      return g;
    };
    // A limb segment hanging from its pivot: a ball of radius r1 on the pivot, a ball of radius r2 at z = -L, and the
    // muscle profile `mids` ([radius, z] pairs) between them, all through one smooth spline. Each joint is the end ball
    // of one segment sitting exactly on the start ball of the next (same centre, same radius): bent knees and elbows
    // stay one rounded surface.
    const limb = (key, r1, mids, r2, L, shape) => geo('limb3:' + key, () => {
      // radius as a function of height: the two end balls exactly, and between them a monotone cubic (Fritsch-Carlson)
      // through the muscle knots - smooth slopes, no bulge at the knots, never folding back; flat (vertical side) where it
      // meets each ball's equator, so the joint is seamless
      const K = [[-L, r2], ...[...mids].map(([r, z]) => [z, r]).sort((p, q) => p[0] - q[0]), [0, r1]];
      const n0 = K.length, d = [], m = new Array(n0).fill(0);
      for (let i = 0; i < n0 - 1; i++) d.push((K[i + 1][1] - K[i][1]) / (K[i + 1][0] - K[i][0]));
      for (let i = 1; i < n0 - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
      const rAt = (z) => {
        let i = 0; while (i < n0 - 2 && z > K[i + 1][0]) i++;
        const [za, ra] = K[i], [zb, rb] = K[i + 1], h = zb - za, t = Math.min(1, Math.max(0, (z - za) / h));
        const h00 = 2 * t ** 3 - 3 * t ** 2 + 1, h10 = t ** 3 - 2 * t ** 2 + t, h01 = -2 * t ** 3 + 3 * t ** 2, h11 = t ** 3 - t ** 2;
        return h00 * ra + h10 * h * m[i] + h01 * rb + h11 * h * m[i + 1];
      };
      const pts = [];
      for (let i = 0; i <= 8; i++) { const t = -Math.PI / 2 + (Math.PI / 2) * (i / 8); pts.push(new THREE.Vector2(r2 * Math.cos(t), -L + r2 * Math.sin(t))); } // bottom ball
      const n = Math.max(6, Math.round(L * 2.5));
      for (let i = 1; i < n; i++) { const z = -L + L * (i / n); pts.push(new THREE.Vector2(rAt(z), z)); }
      for (let i = 0; i <= 8; i++) { const t = (Math.PI / 2) * (i / 8); pts.push(new THREE.Vector2(r1 * Math.cos(t), r1 * Math.sin(t))); }              // top ball
      pts[0].x = 0.001; pts[pts.length - 1].x = 0.001;
      return finish(new THREE.LatheGeometry(pts, 24).rotateX(Math.PI / 2), shape);
    });
    // ---- trunk: one soft block from the crotch to the neck (the めっちゃカメレオン silhouette): nearly straight sides,
    // a little wider at the hips, rounded shoulders, a short neck that pinches in under the head; flat front-to-back ----
    const trunk = geo('trunk4', () => {
      const prof = [[0.01, -6.6], [3.6, -6.4], [6.4, -5.4], [7.7, -3.6], [7.9, -1], [7.5, 3], [7.2, 8], [7.4, 12], [7.4, 14.6], [6.6, 16.6], [4.8, 17.9], [3.7, 18.8], [3.5, 20.5], [0.01, 21]];
      const pts = new THREE.SplineCurve(prof.map(([r, z]) => new THREE.Vector2(r, z))).getPoints(64); pts[0].x = 0.001; pts[pts.length - 1].x = 0.001;
      return finish(new THREE.LatheGeometry(pts, 32).rotateX(Math.PI / 2), (v) => {
        const neck = smooth(16.5, 18.8, v.z);
        v.x *= 0.7 + (0.92 - 0.7) * neck; // flat body, round neck
      });
    });
    // ---- head: a big round ball (about a fifth of the height), slightly wider than tall, no face ----
    const head = geo('head3', () => {
      const prof = [[0.01, -9.0], [3.4, -8.8], [3.2, -7.2]]; // the neck, then a round ball of radius 6
      for (let i = 0; i <= 12; i++) { const a = 0.62 + (Math.PI - 0.62) * (i / 12); prof.push([Math.max(0.01, 6 * Math.sin(a)), 0.1 - 6 * Math.cos(a)]); }
      const pts = new THREE.SplineCurve(prof.map(([r, z]) => new THREE.Vector2(r, z))).getPoints(48); pts[0].x = 0.001; pts[pts.length - 1].x = 0.001;
      return finish(new THREE.LatheGeometry(pts, 32).rotateX(Math.PI / 2), (v) => { v.x *= 0.92; });
    });
    mesh(this.torso, trunk, M.armor);
    // shoulder line: its end balls sit exactly on the shoulder pivots (y = +-8.2, z = 16) with the arms' top radius
    mesh(this.torso, limb('shoulders4', 2.7, [[2.9, -5], [2.9, -11.4]], 2.7, 16.4), M.armor, 0, -8.2, 16, 0.75, 1, 1, Math.PI / 2, 0, 0);
    mesh(this.head, head, M.flesh, 0, 0, 0.9); this.headMesh = null;
    // legs: thick, nearly straight tubes ending in a rounded stump (no feet), almost touching each other
    for (const [hip, knee] of [[this.hipL, kneeL], [this.hipR, kneeR]]) {
      mesh(hip, limb('thigh4', 3.6, [[3.55, -5]], 3.35, 11), M.suit);
      mesh(knee, limb('shin4', 3.35, [[3.25, -5]], 3.05, 10.4), M.suit);
    }
    // arms: thick tubes, no hands or fingers, a rounded end
    for (const [sh, el] of [[this.armR, elR], [this.armL, elL]]) {
      mesh(sh, limb('upperarm4', 2.7, [[2.6, -5]], 2.45, 10), M.suit);
      mesh(el, limb('forearm4', 2.45, [[2.4, -5.5]], 2.35, 11), M.suit);
    }
  }
  // ---- paint ----
  // The materials for (skin, colour): the shared cached set, or this model's own clones carrying its paint texture
  // (same programs: the paint patch has one cache key, only the paintMap uniform differs).
  matsFor(skin, color) {
    const base = skinMaterials(skin, color);
    if (!this.paintTex || this.paintSkin !== skin) return base;
    const key = skin + ':' + color;
    if (this.paintMats && this.paintMats.key === key) return this.paintMats.m;
    this.disposePaintMats();
    const m = { ...base };
    for (const r of PAINT_ROLES) m[r] = makePaintable(base[r].clone(), this.paintTex);
    this.paintMats = { key, m };
    return m;
  }
  disposePaintMats() { if (this.paintMats) { for (const r of PAINT_ROLES) this.paintMats.m[r].dispose(); this.paintMats = null; } }
  applyMats() { const M = this.mats = this.matsFor(this.skin, this.color); this.root.traverse((o) => { const r = o.userData && o.userData.role; if (r && M[r] && o.isMesh) o.material = M[r]; }); }
  // Use a texture as this model's paint (null: none). `skin` is the skin it was drawn for (the atlas differs per skin).
  setPaintTexture(tex, skin) {
    if (this.paintTex && this.paintTex !== tex && this.ownPaintTex) this.paintTex.dispose();
    this.paintTex = tex; this.paintSkin = skin; this.ownPaintTex = false;
    this.disposePaintMats(); this.applyMats();
  }
  // A remote player's paint ({ s: skin, d: image data URL } from MSG.PAINT, or null). Cheap to call every frame.
  setPaint(src) {
    if (src === this.paintSrc) return;
    this.paintSrc = src;
    if (!src || !src.d) { this.setPaintTexture(null, null); return; }
    const img = new Image();
    img.onload = () => { if (this.paintSrc !== src || this.disposed) return; this.setPaintTexture(paintTexture(img), src.s); this.ownPaintTex = true; };
    img.src = src.d;
  }
  // Swap to another (skin, colour): a new skin re-dresses the skeleton, a new colour only swaps every part's
  // material for the one of its role from the cached set for that combination (same shader programs, no compile).
  setSkin(skin, color) {
    if (!SKINS[skin]) skin = this.defaultSkin;
    if (skin === this.skin && color === this.color) return;
    const redress = skin !== this.skin;
    this.skin = skin; this.color = color;
    this.mats = this.matsFor(skin, color);
    if (redress) this.dress(skin);
    else this.applyMats();
  }
  // events for this player (renderer.event forwards FIRE / PAIN / LAND / JUMP / DEATH by id)
  event(e, now) {
    if (e.type === EV.FIRE) { this.fireAt = now; this.fireWeapon = e.weapon; }
    else if (e.type === EV.PAIN) { this.painAt = now; this.painSide = Math.random() < 0.5 ? -1 : 1; }
    else if (e.type === EV.LAND) { this.landAt = now; this.landHard = !!e.hard; }
    else if (e.type === EV.JUMP) this.jumpAt = now;
    else if (e.type === EV.DEATH && e.gib) this.gibbed = true; // the body is blown apart: the chunks come from effects
  }
  setWeapon(w) {
    if (w === this.weaponId) return;
    this.weaponId = w;
    for (const k in this.weaponMeshes) this.weaponMeshes[k].visible = false;
    if (!this.weaponMeshes[w]) { const m = makeWeaponMesh(w, WEAPON_SCALE); this.weaponHolder.add(m); this.weaponMeshes[w] = m; }
    this.weaponMeshes[w].visible = true;
    const hands = HANDS[w] || HANDS[WEAPONS.MACHINEGUN];
    this.gripR.set(...hands[0]).multiplyScalar(WEAPON_SCALE).add(WEAPON_POS);
    this.twoHanded = !!hands[1];
    if (hands[1]) this.gripL.set(...hands[1]).multiplyScalar(WEAPON_SCALE).add(WEAPON_POS); else this.gripL.copy(this.restL);
  }
  // world-space muzzle of the held weapon (for beams / muzzle flashes)
  muzzleWorld() {
    const m = this.weaponMeshes[this.weaponId]; if (!m) return null;
    this.root.updateMatrixWorld();
    _v.set(...m.userData.muzzle).applyMatrix4(m.matrixWorld);
    return [_v.x, _v.y, _v.z];
  }
  update(origin, angles, r, now, dt, floorZ) {
    const yaw = angles[1] * Math.PI / 180, pitch = angles[0] * Math.PI / 180;
    const dead = !!r.d;
    if (dead && !this.dead) { this.deadAt = now; this.deathKind = (this.id + this.deaths++) % 3; }
    if (!dead) this.gibbed = false;
    this.dead = dead;
    this.setSkin(r.sk || this.defaultSkin, playerColorHex(r.col, this.defaultColor)); // the player's chosen identity (snapshot sk / col)
    this.setWeapon(r.w);
    // a gibbed body is gone until the respawn
    this.root.visible = !this.gibbed;
    // blob shadow follows the floor, fades with height
    if (floorZ !== undefined) { const h = origin[2] - 24 - floorZ; this.shadow.position.set(origin[0], origin[1], floorZ + 0.4); this.shadow.material.opacity = Math.max(0, 0.55 - h / 300); this.shadow.visible = !this.gibbed && (!dead || now - this.deadAt < 600); }
    this.root.position.set(origin[0], origin[1], origin[2]);
    if (dead) { this.deathPose(origin, yaw, now); return; }
    const v = r.v || [0, 0, 0];
    const speed = Math.hypot(v[0], v[1]), ground = !!r.g, ducked = (r.pf & 1) !== 0;
    const k = Math.min(1, dt * 12);
    // ---- movement direction relative to the facing: legs turn up to ~45 degrees toward it, and reverse for a backpedal ----
    let rel = speed > 30 ? wrap(Math.atan2(v[1], v[0]) - yaw) : 0;
    const back = Math.abs(rel) > Math.PI / 2;
    if (back) rel = wrap(rel + Math.PI);
    const legsTarget = speed > 30 ? Math.max(-0.8, Math.min(0.8, rel)) : 0;
    this.legsYaw += (legsTarget - this.legsYaw) * k;
    // ---- run cycle / blend amounts ----
    const runTarget = ground && speed > 30 ? Math.min(1, speed / 320) : 0;
    this.runAmt += (runTarget - this.runAmt) * k;
    if (ground && speed > 30) this.cycle += dt * speed * (ducked ? 0.02 : 0.03) * (back ? -1 : 1);
    this.airAmt += ((ground ? 0 : 1) - this.airAmt) * Math.min(1, dt * 14);
    this.duckAmt += ((ducked ? 1 : 0) - this.duckAmt) * Math.min(1, dt * 14);
    const run = this.runAmt, air = this.airAmt, duck = this.duckAmt;
    // ---- lean into the velocity (forward when running forward, back when backpedalling, roll into strafes) ----
    const leanF = run * 0.16 * Math.cos(rel) * (back ? -0.6 : 1), leanS = -run * 0.14 * Math.sin(rel);
    this.lean[0] += (leanF - this.lean[0]) * k; this.lean[1] += (leanS - this.lean[1]) * k;
    // ---- body ----
    this.root.rotation.set(0, 0, yaw);
    this.legs.rotation.set(0, 0, this.legsYaw);
    this.legs.position.z = -12 * duck;
    const breathe = Math.sin(now * 0.0024) * 0.35 * (1 - run);
    let dip = 0; { const t = (now - this.landAt) / 240; if (t >= 0 && t < 1) dip = Math.sin(t * Math.PI) * (this.landHard ? 5 : 3); }
    const fall = Math.min(1, Math.max(0, -v[2] / 400));
    const pose = runPose(this.cycle, run, air, duck, fall, dip);
    this.torso.position.z = 6 + pose.bob + breathe - 12 * duck - dip;
    this.torso.rotation.set(this.lean[1], this.lean[0] + pitch * 0.25 + duck * 0.35 + air * 0.08, -this.legsYaw * 0.25 + Math.sin(this.cycle) * 0.05 * run, 'ZYX');
    // pain flinch: a twist away from the hit plus a head snap, 260 ms
    { const t = (now - this.painAt) / 260; if (t >= 0 && t < 1) { const s = Math.sin(t * Math.PI); this.torso.rotation.z += s * 0.35 * this.painSide; this.torso.rotation.y -= s * 0.18; this.torso.rotation.x += s * 0.2 * this.painSide; } }
    // ---- legs ----
    this.hipL.rotation.set(0, pose.hipL, 0); this.hipR.rotation.set(0, pose.hipR, 0);
    this.hipL.userData.knee.rotation.set(0, pose.kneeL, 0); this.hipR.userData.knee.rotation.set(0, pose.kneeR, 0);
    // ---- head: follows the aim pitch, glances into turns ----
    this.head.rotation.set(0, pitch * 0.45 - duck * 0.3, -this.legsYaw * 0.2);
    // ---- gun rig: aim pitch + recoil, arms solved onto the weapon (or swinging free with the run) ----
    let kick = 0; { const t = (now - this.fireAt); if (t >= 0 && t < 260) kick = Math.exp(-t / 70) * (this.fireWeapon === WEAPONS.RAIL || this.fireWeapon === WEAPONS.ROCKET || this.fireWeapon === WEAPONS.SHOTGUN ? 1 : 0.4); }
    this.gunRig.rotation.set(0, pitch * 0.75 - kick * 0.16 + air * 0.05, 0);
    this.gunRig.position.set(-kick * 2.2, Math.sin(this.cycle) * 0.6 * run, 16 - Math.abs(Math.sin(this.cycle)) * 0.5 * run);
    const idle = (1 - run) * 0.3;
    _t.copy(this.gripR); _t.z += Math.sin(now * 0.0019) * idle; solveArm(this.armR, this.armR.userData.elbow, _t, HINT_R);
    if (this.twoHanded) { _t.copy(this.gripL); _t.z += Math.sin(now * 0.0019 + 0.4) * idle; _t.x += Math.sin(now * 0.0013) * idle; }
    else { _t.copy(this.restL); _t.x += pose.armL + Math.sin(now * 0.0013) * idle; _t.z += Math.abs(pose.armL) * 0.25 + Math.sin(now * 0.0019 + 0.4) * idle - air * 6; _t.y += air * 4; }
    solveArm(this.armL, this.armL.userData.elbow, _t, HINT_L);
    // gauntlet: the saw spins while the trigger is held (blur ring with it); lightning: the arc crawls along the rods
    const wm = this.weaponMeshes[this.weaponId];
    if (wm && wm.userData.blade) {
      this.bladeSpin += ((r.ah ? 16 : 0) - this.bladeSpin) * Math.min(1, dt * (r.ah ? 6 : 1.5)); this.bladeAngle += this.bladeSpin * dt; wm.userData.blade.rotation.y = this.bladeAngle;
      const blur = wm.userData.blur; blur.material.opacity = bladeBlur(this.bladeSpin) * 0.62; blur.rotation.y = this.bladeAngle * 0.31; blur.visible = blur.material.opacity > 0.01;
    }
    if (wm && wm.userData.arc) {
      const on = !!r.ah && now - this.fireAt < 120; wm.userData.arc.visible = on;
      if (on) { this.arcPhase = (this.arcPhase + dt * 5.5) % 1; wm.userData.arc.position.set(-2 + this.arcPhase * 24, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2); }
    }
  }
  // Death: a 480 ms fall (back / forward / side) into a corpse pose, then the body sinks away after 1.6 s.
  deathPose(origin, yaw, now) {
    const t = Math.min(1, (now - this.deadAt) / 480), e = ease(t), settle = t > 0.8 ? Math.sin((t - 0.8) / 0.2 * Math.PI) * 0.06 : 0;
    const sink = Math.max(0, (now - this.deadAt - 1600) / 700) * 40;
    const kind = this.deathKind;
    const tilt = (Math.PI / 2 - 0.05 + settle) * e;
    // root: tilt about the body's lateral (y) or forward (x) axis under the yaw ('ZYX': local tilt, then yaw)
    if (kind === 0) this.root.rotation.set(0, -tilt, yaw, 'ZYX');            // backward
    else if (kind === 1) this.root.rotation.set(0, tilt, yaw, 'ZYX');        // forward
    else this.root.rotation.set(tilt * 0.95, 0.25 * e, yaw, 'ZYX');           // side
    // the hips drop to the floor as the body goes over (the origin stays 24 above the floor)
    const lie = kind === 1 ? 6 : 7;
    this.root.position.z = origin[2] - (24 - lie) * e - sink;
    this.legs.rotation.set(0, 0, 0); this.legs.position.z = 0;
    this.torso.position.z = 6;
    // limbs: a flail in the first half, then the corpse pose
    const fl = Math.sin(Math.min(1, t * 2) * Math.PI);
    if (kind === 0) { // arms up and out, one knee drawn up, head back
      this.torso.rotation.set(0, -0.35 * e, 0.15 * e); this.head.rotation.set(0, -0.5 * e, 0.3 * e);
      this.hipL.rotation.set(0, -0.9 * e, 0.15 * e); this.hipL.userData.knee.rotation.set(0, 1.4 * e, 0); this.hipR.rotation.set(0, -0.2 * e, -0.2 * e); this.hipR.userData.knee.rotation.set(0, 0.3 * e, 0);
      _t.set(-4 + fl * 6, -16, 4 + fl * 8); solveArm(this.armR, this.armR.userData.elbow, _t, HINT_R); _t.set(2 + fl * 4, 15, -2 + fl * 10); solveArm(this.armL, this.armL.userData.elbow, _t, HINT_L);
    } else if (kind === 1) { // face down, curled: arms under the body, legs straight
      this.torso.rotation.set(0, 0.55 * e, -0.1 * e); this.head.rotation.set(0, 0.4 * e, 0);
      this.hipL.rotation.set(0, 0.2 * e, 0.1 * e); this.hipL.userData.knee.rotation.set(0, 0.5 * e, 0); this.hipR.rotation.set(0, -0.1 * e, -0.15 * e); this.hipR.userData.knee.rotation.set(0, 0.2 * e, 0);
      _t.set(8 - fl * 4, -12, -12 + fl * 10); solveArm(this.armR, this.armR.userData.elbow, _t, HINT_R); _t.set(10, 10, -12 + fl * 8); solveArm(this.armL, this.armL.userData.elbow, _t, HINT_L);
    } else { // side: crumpled, knees bent, arms down
      this.torso.rotation.set(0.2 * e, 0.3 * e, 0.4 * e); this.head.rotation.set(0.3 * e, 0.2 * e, 0);
      this.hipL.rotation.set(0.1 * e, -0.7 * e, 0); this.hipL.userData.knee.rotation.set(0, 1.5 * e, 0); this.hipR.rotation.set(0, -1.0 * e, 0); this.hipR.userData.knee.rotation.set(0, 1.9 * e, 0);
      _t.set(6 + fl * 4, -8, -14 + fl * 12); solveArm(this.armR, this.armR.userData.elbow, _t, HINT_R); _t.set(4, 12 + fl * 4, -10 + fl * 8); solveArm(this.armL, this.armL.userData.elbow, _t, HINT_L);
    }
    this.gunRig.rotation.set(0, 0.3 * e, 0); this.gunRig.position.set(0, 0, 16);
    const wm = this.weaponMeshes[this.weaponId];
    if (wm && wm.userData.blur) { this.bladeSpin = 0; wm.userData.blur.visible = false; }
    if (wm && wm.userData.arc) wm.userData.arc.visible = false;
  }
  dispose() { this.disposed = true; this.disposePaintMats(); if (this.paintTex && this.ownPaintTex) this.paintTex.dispose(); this.scene.remove(this.root); this.scene.remove(this.shadow); this.shadow.material.dispose(); for (const b of this.bones) for (const m of b.children) if (m.isMesh && m.userData.deco) m.geometry.dispose(); }
}
