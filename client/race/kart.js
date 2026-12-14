// Karts (body, wheels, driver = the FPS character sat down, glider wing), thrown items, coins, item boxes,
// and a small particle system for sparks, smoke, dust and confetti.
import * as THREE from 'three';
import { PlayerModel } from '../render/playermodel.js';
import { canvasTex } from './scenery.js';

const glowTex = canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, false);
const smokeTex = canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, false);

export function makeKart(scene, color, paint, id) {
  const g = new THREE.Group(); g.rotation.order = 'ZYX';
  const chassis = new THREE.Group(); g.add(chassis);
  const body = new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.12 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d2026, roughness: 0.6, metalness: 0.2 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xc9ced8, roughness: 0.18, metalness: 1 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.92 });
  const add = (geo, m, x, y, z, ry = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.y = ry; o.castShadow = true; o.receiveShadow = true; chassis.add(o); return o; };
  const rbox = (w, d, h) => new THREE.BoxGeometry(w, d, h, 2, 2, 1);
  add(rbox(64, 34, 7), body, 0, 0, 10);                       // floor
  add(rbox(26, 28, 10), body, 27, 0, 15, 0.38);               // nose
  add(rbox(12, 46, 5), body, 38, 0, 9);                       // front wing
  add(rbox(30, 8, 12), body, 0, 20, 14); add(rbox(30, 8, 12), body, 0, -20, 14);   // side pods
  add(new THREE.CylinderGeometry(4, 4, 20, 10), metal, 0, 25, 13).rotation.x = Math.PI / 2;
  add(rbox(18, 26, 14), dark, -25, 0, 19);                    // engine
  add(rbox(5, 48, 7), body, -35, 0, 33);                      // spoiler
  add(rbox(4, 4, 14), dark, -34, 15, 25); add(rbox(4, 4, 14), dark, -34, -15, 25);
  for (const y of [7, -7]) { const ex = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.2, 12, 10).rotateZ(Math.PI / 2), metal); ex.position.set(-36, y, 19); chassis.add(ex); }
  add(rbox(14, 20, 3), dark, -6, 0, 15); add(rbox(4, 20, 18), dark, -13, 0, 23);   // seat
  const wheelS = new THREE.Group(); wheelS.position.set(11, 0, 28); wheelS.rotation.y = -0.6; chassis.add(wheelS);
  wheelS.add(new THREE.Mesh(new THREE.TorusGeometry(6, 1.4, 8, 16).rotateY(Math.PI / 2), dark));
  const wheels = [];
  for (const [x, y, r, w] of [[23, 22, 8.5, 9], [23, -22, 8.5, 9], [-23, 23, 10, 12], [-23, -23, 10, 12]]) {
    const hub = new THREE.Group(); hub.position.set(x, y, r); g.add(hub);
    const spin = new THREE.Group(); hub.add(spin);
    const t = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 18), tyre); t.castShadow = true; spin.add(t);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.58, r * 0.58, w + 0.8, 6), metal); spin.add(rim);
    wheels.push({ hub, spin, front: x > 0, r });
  }
  // driver
  const drv = new PlayerModel(scene, color, 'plain', id);
  scene.remove(drv.root, drv.shadow); chassis.add(drv.root);
  drv.root.position.set(-7, 0, 17); drv.root.scale.setScalar(0.92);
  drv.hipL.rotation.y = drv.hipR.rotation.y = -1.5; drv.hipL.userData.knee.rotation.y = drv.hipR.userData.knee.rotation.y = 1.25;
  drv.hipL.position.y = 6; drv.hipR.position.y = -6;
  drv.torso.rotation.y = -0.08;
  drv.armL.rotation.set(0.25, -1.05, 0); drv.armR.rotation.set(-0.25, -1.05, 0); drv.armL.userData.elbow.rotation.y = drv.armR.userData.elbow.rotation.y = -0.45;
  drv.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  if (paint) { if (paint.d) drv.setPaint(paint); else if (paint.tex) drv.setPaintTexture(paint.tex, 'plain'); }
  // glider wing (folded away until the glider ramp)
  const wing = new THREE.Group(); wing.position.set(-12, 0, 62); chassis.add(wing);
  const wingTex = canvasTex(256, 128, (c, w, h) => { const cs = ['#ffffff', '#' + color.toString(16).padStart(6, '0')]; for (let i = 0; i < 8; i++) { c.fillStyle = cs[i % 2]; c.fillRect(i * w / 8, 0, w / 8, h); } }, false);
  const wingGeo = new THREE.BufferGeometry();
  wingGeo.setAttribute('position', new THREE.Float32BufferAttribute([30, 0, 6, -18, 78, -6, -18, -78, -6, -8, 0, 2], 3));
  wingGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0.5, 1, 1, 0, 0, 0, 0.5, 0.4], 2));
  wingGeo.setIndex([0, 1, 3, 0, 3, 2]); wingGeo.computeVertexNormals();
  const wingM = new THREE.Mesh(wingGeo, new THREE.MeshStandardMaterial({ map: wingTex, side: THREE.DoubleSide, roughness: 0.6 })); wingM.castShadow = true; wing.add(wingM);
  for (const y of [40, -40]) { const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 44, 4), dark); strut.position.set(-6, y * 0.5, -20); strut.rotation.x = -Math.sign(y) * 0.9; wing.add(strut); }
  wing.scale.setScalar(0.01); wing.visible = false;
  // the rocket (item): a shell around the whole kart, shown while it drives itself
  const rocket = new THREE.Group(); rocket.position.set(0, 0, 28); rocket.visible = false; chassis.add(rocket);
  const rw = new THREE.MeshPhysicalMaterial({ color: 0xeef0f4, roughness: 0.3, metalness: 0.4, clearcoat: 1 }), rrd = new THREE.MeshPhysicalMaterial({ color: 0xe8352f, roughness: 0.35, clearcoat: 1 });
  const rpart = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; rocket.add(o); return o; };
  rpart(new THREE.CylinderGeometry(36, 36, 100, 28).rotateZ(Math.PI / 2), rw, -6, 0, 0);
  rpart(new THREE.ConeGeometry(36, 52, 28).rotateZ(-Math.PI / 2), rrd, 70, 0, 0);
  rpart(new THREE.CylinderGeometry(24, 30, 12, 20).rotateZ(Math.PI / 2), dark, -62, 0, 0);
  for (const [y, z, w, h] of [[0, 44, 4, 26], [0, -44, 4, 26], [44, 0, 26, 4], [-44, 0, 26, 4]]) rpart(new THREE.BoxGeometry(34, w, h), rrd, -40, y, z);
  rpart(new THREE.SphereGeometry(11, 16, 10), new THREE.MeshPhysicalMaterial({ color: 0x3a8ad8, roughness: 0.1, clearcoat: 1 }), 26, 0, 30).scale.set(1, 1, 0.5);
  // contact shadow, boost flames
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(40, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
  shadow.scale.set(1.2, 0.8, 1); scene.add(shadow);
  const flameM = new THREE.SpriteMaterial({ map: glowTex, color: 0xff8a2a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const flames = [7, -7].map((y) => { const f = new THREE.Sprite(flameM.clone()); f.position.set(-46, y, 19); f.scale.set(24, 16, 1); f.visible = false; chassis.add(f); return f; });
  scene.add(g);
  return { g, chassis, body, wheels, wheelS, drv, shadow, flames, wing, rocket, baseColor: new THREE.Color(color), bounce: 0, bounceV: 0 };
}

export function makeObjMesh(type) {
  const g = new THREE.Group();
  if (type === 'banana') {
    const m = new THREE.Mesh(new THREE.TorusGeometry(14, 5, 8, 16, Math.PI * 1.1), new THREE.MeshStandardMaterial({ color: 0xffd83a, roughness: 0.4 }));
    m.rotation.x = Math.PI / 2; m.position.z = 6; m.castShadow = true; g.add(m);
  } else {
    const c = type === 'red' ? 0xe8352f : type === 'blue' ? 0x2f6bff : 0x2fbf4a;
    const sh = new THREE.Mesh(new THREE.SphereGeometry(15, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.25, clearcoat: 1 }));
    sh.position.z = 6; sh.castShadow = true; g.add(sh);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(15, 3.4, 8, 20), new THREE.MeshStandardMaterial({ color: 0xf6f0dc, roughness: 0.5 })); rim.position.z = 6; g.add(rim);
  }
  return g;
}

export function makeCoinMesh() {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 3.5, 24), [new THREE.MeshStandardMaterial({ color: 0xffc21a, metalness: 1, roughness: 0.22, emissive: 0x6a4500, emissiveIntensity: 0.6 }), coinFace, coinFace]);
  m.castShadow = true; return m;
}
const coinFace = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#ffcc2a'; g.fillRect(0, 0, w, h); g.strokeStyle = '#c98a00'; g.lineWidth = 10; g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 12, 0, 7); g.stroke(); g.fillStyle = '#c98a00'; g.fillRect(w / 2 - 9, h / 2 - 34, 18, 68); }, false), metalness: 1, roughness: 0.25, emissive: 0x6a4500, emissiveIntensity: 0.6 });

export function makeItemBoxMesh() {
  const qTex = canvasTex(128, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#ff6ad5'); gr.addColorStop(0.35, '#ffd23a'); gr.addColorStop(0.7, '#4ab3ff'); gr.addColorStop(1, '#5cff6a'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,0.95)'; g.font = 'bold 92px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', w / 2, h / 2 + 6); g.strokeStyle = '#fff'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8); }, false);
  const mat = new THREE.MeshPhysicalMaterial({ map: qTex, emissive: 0xffffff, emissiveMap: qTex, emissiveIntensity: 0.55, transparent: true, opacity: 0.85, roughness: 0.1, clearcoat: 1 });
  return () => { const m = new THREE.Mesh(new THREE.BoxGeometry(38, 38, 38), mat); m.castShadow = true; return m; };
}

// ---------- particles: additive glow points (sparks) and soft sprites (smoke, dust) ----------
export class Particles {
  constructor(scene) {
    this.scene = scene;
    const N = 900; this.N = N; this.i = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(N * 3); this.col = new Float32Array(N * 3); this.vel = new Float32Array(N * 3); this.life = new Float32Array(N); this.max = new Float32Array(N); this.c0 = new Float32Array(N * 3); this.grav = new Float32Array(N);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 9, map: glowTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }));
    this.points.frustumCulled = false; scene.add(this.points);
    // soft smoke sprites
    this.smoke = []; this.si = 0;
    for (let k = 0; k < 140; k++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0 })); s.visible = false; scene.add(s); this.smoke.push({ s, life: 0, max: 1, vx: 0, vy: 0, vz: 0, grow: 1, a0: 0.5 }); }
    this.tmp = new THREE.Color();
  }
  spark(x, y, z, vx, vy, vz, color, life = 0.4, grav = 500) {
    const i = this.i; this.i = (this.i + 1) % this.N;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z; this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.tmp.set(color); this.c0[i * 3] = this.tmp.r; this.c0[i * 3 + 1] = this.tmp.g; this.c0[i * 3 + 2] = this.tmp.b; this.life[i] = life; this.max[i] = life; this.grav[i] = grav;
  }
  puff(x, y, z, color, size = 30, life = 0.8, vz = 40, alpha = 0.5) {
    const p = this.smoke[this.si]; this.si = (this.si + 1) % this.smoke.length;
    p.s.position.set(x, y, z); p.s.material.color.set(color); p.s.visible = true; p.life = life; p.max = life; p.vx = (Math.random() - 0.5) * 40; p.vy = (Math.random() - 0.5) * 40; p.vz = vz; p.size = size; p.a0 = alpha;
  }
  burst(x, y, z, colors, n = 16, speed = 260) { for (let k = 0; k < n; k++) { const a = Math.random() * 6.283, e = Math.random() * 1.2, sp = speed * (0.4 + Math.random() * 0.8); this.spark(x, y, z, Math.cos(a) * Math.cos(e) * sp, Math.sin(a) * Math.cos(e) * sp, Math.sin(e) * sp + 120, colors[k % colors.length], 0.5 + Math.random() * 0.4, 700); } }
  update(dt) {
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) { this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0; continue; }
      this.life[i] -= dt; const f = Math.max(0, this.life[i] / this.max[i]);
      this.vel[i * 3 + 2] -= this.grav[i] * dt;
      for (let c = 0; c < 3; c++) { this.pos[i * 3 + c] += this.vel[i * 3 + c] * dt; this.col[i * 3 + c] = this.c0[i * 3 + c] * f; }
    }
    this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.color.needsUpdate = true;
    for (const p of this.smoke) {
      if (!p.s.visible) continue;
      p.life -= dt; if (p.life <= 0) { p.s.visible = false; continue; }
      const f = p.life / p.max; p.s.position.x += p.vx * dt; p.s.position.y += p.vy * dt; p.s.position.z += p.vz * dt;
      const sz = p.size * (1.6 - f * 0.9); p.s.scale.set(sz, sz, 1); p.s.material.opacity = p.a0 * f;
    }
  }
}
