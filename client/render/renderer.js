// Three.js renderer for the arena: merged world geometry with baked vertex lighting, a constant light set
// (map lights + item lights + the effect LightPool: nothing is ever added/removed at runtime, so no shader
// recompiles mid-match), items, players, projectiles, effects, the viewmodel pass, camera (bob / kicks / death cam)
// and post (MSAA -> bloom -> ACES). Shaders are precompiled and warmed at load.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { WEAPONS, ACTIVE_WEAPONS, EV } from '../../shared/constants.js';
import { angleVectors } from '../../shared/vec3.js';
import { traceBox } from '../../shared/trace.js';
import { buildWorld, prewarmBake, MAP_LIGHT_DECAY } from './world.js';
import { updateMaterials } from './materials.js';
import { ItemView } from './items.js';
import { Effects } from './effects.js';
import { setParticleViewport } from './particles.js';
import { ViewModel } from './viewmodel.js';
import { PlayerModel, SKIN_NAMES } from './playermodel.js';
export { weaponColor } from './weapons.js';

const ENEMY_COLOR = 0xff3b3b, OWN_COLOR = 0x4ab3ff;
const TONE_EXPOSURE = 1.05, TONE_GAMMA = 1.28; // slightly less overbright than stock Q3 look: more grounded, less neon-arcade
const _dir = new THREE.Vector3();

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = false; // shadows are baked per vertex (bake.worker.js); players use blob shadows
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = TONE_EXPOSURE;
    this.renderer.info.autoReset = false; // reset once per frame so the stats cover every composer pass
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05070c);
    this.camera = new THREE.PerspectiveCamera(100, 1, 4, 12000);
    this.camera.up.set(0, 0, 1);
    this.fov = 100; this.baseFov = 100; this.zoomWant = false; // ADS: fov eases toward baseFov*ZOOM_FOV_MULT while zoomWant is held
    this.viewmodel = new ViewModel(this.camera);
    // post: HDR target -> world pass -> viewmodel pass (depth cleared) -> bloom (quarter res) -> ACES/output -> FXAA.
    // Measured on the RTX 5090 laptop at 1080p: 4x MSAA cost ~1.4 ms and full-res bloom ~1.1 ms of GPU time per
    // frame; FXAA + quarter-res bloom deliver the same look for ~0.3 ms, which is what keeps the frame under 2 ms.
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.vmPass = new RenderPass(this.viewmodel.scene, this.viewmodel.camera); this.vmPass.clear = false; this.vmPass.clearDepth = true;
    this.composer.addPass(this.vmPass);
    // bloom threshold just under 1.0: emissive trims/panels (kept at ~1.0-1.2 so ACES preserves their hue) get a
    // soft coloured halo, while the strength stays low enough that no effect can wash the frame out
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.24, 0.55, 0.95);
    this.composer.addPass(this.bloom);
    // Tone curve: ACES at a generous exposure (the baked pools clip to white like an overbright lightmap) followed
    // by a gamma that crushes the blacks (Q3's r_overbrightbits / r_gamma look): more tonal range and more saturated
    // shadows than plain ACES, which flattened both atria of arena_duel into one mid tone. The OutputPass only knows
    // the built-in curves (CustomToneMapping would silently become a linear clip), so the gamma is patched into it.
    const output = new OutputPass();
    output.material.uniforms.toneGamma = { value: TONE_GAMMA };
    output.material.fragmentShader = output.material.fragmentShader
      .replace('#include <tonemapping_pars_fragment>', '#include <tonemapping_pars_fragment>\nuniform float toneGamma;')
      .replace('gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );', 'gl_FragColor.rgb = pow( ACESFilmicToneMapping( gl_FragColor.rgb ), vec3( toneGamma ) );');
    this.output = output;
    this.composer.addPass(output);
    // FXAA's -100 LOD bias is meaningless on a mip-less render target and makes ANGLE/D3D print a warning: drop it
    this.fxaa = new ShaderPass({ ...FXAAShader, fragmentShader: FXAAShader.fragmentShader.replace(/, -100\.0\)/g, ')') });
    this.composer.addPass(this.fxaa);
    // Vignette: a light constant darkening for a grittier, less flat-arcade frame, deepened further while aiming
    // (BUTTONS.ZOOM / ADS) for the tunnel-vision read tactical shooters use to sell "focused aim".
    this.vignette = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, amount: { value: 0.28 }, aim: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float amount; uniform float aim;
        void main(){ vec4 c = texture2D(tDiffuse, vUv); vec2 d = vUv - 0.5; float r = length(d) * 1.4142;
          float base = smoothstep(0.35, 1.05, r) * amount; float ads = smoothstep(0.18, 0.85, r) * aim * 0.55;
          c.rgb *= 1.0 - clamp(base + ads, 0.0, 0.92); gl_FragColor = c; }`,
    });
    this.composer.addPass(this.vignette);
    // Sniper scope: SR-only full-screen mask + reticle, drawn last so it wins over the generic ADS vignette. `t`
    // (0 hip -> 1 scoped) fades in a hard black ring with a glass circle in the centre and a cross/mil reticle;
    // other weapons never set `t` above 0, so this pass is a no-op for them.
    this.scope = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, t: { value: 0 }, aspect: { value: 1 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float t; uniform float aspect;
        void main(){
          vec4 c = texture2D(tDiffuse, vUv);
          if (t > 0.001) {
            vec2 d = vUv - 0.5; d.x *= aspect;
            float r = length(d);
            float radius = 0.315;
            float inside = 1.0 - smoothstep(radius - 0.012, radius, r); // 1 inside the lens, 0 outside
            vec3 masked = mix(vec3(0.0), c.rgb, mix(1.0, inside, t));
            // lens glass: faint cool tint + a light edge darkening near the rim, only inside the circle
            float rim = smoothstep(radius * 0.7, radius, r) * inside;
            masked = mix(masked, masked * vec3(0.88, 0.97, 0.94), rim * t * 0.25);
            // reticle: cross with a centre gap, plus four mil-dash ticks, thin black lines inside the lens
            float lw = 0.0016, gap = 0.018, dash = 0.0;
            if (inside > 0.5) {
              if (abs(d.x) < lw && abs(d.y) > gap && r < radius - 0.02) dash = 1.0;
              if (abs(d.y) < lw && abs(d.x) > gap && r < radius - 0.02) dash = 1.0;
              for (int i = 1; i <= 3; i++) {
                float rr = float(i) * 0.07;
                if (abs(d.y) < lw * 1.6 && abs(abs(d.x) - rr) < 0.004 && r < radius - 0.02) dash = 1.0;
              }
              if (r < 0.0035) dash = 1.0;
            }
            masked = mix(masked, vec3(0.02), dash * t);
            c.rgb = masked;
          }
          gl_FragColor = c;
        }`,
    });
    this.composer.addPass(this.scope);
    this.items = []; this.players = new Map(); this.projectiles = new Map();
    this.effects = new Effects(this.scene);
    this.effects.localMuzzle = () => this.viewmodel.muzzleWorld();
    this.effects.remoteMuzzle = (id) => { const pm = this.players.get(id); return pm ? pm.muzzleWorld() : null; };
    this.localId = 0;
    this.kick = [0, 0]; this.bobTime = 0; this.landBob = 0; this.landAt = 0;
    this.death = null; // death camera state
    // Automation hooks (tools/screenshots.mjs): `freeCamera = { origin, angles: [pitch, yaw] }` overrides the view
    // (no bob / kicks, viewmodel hidden) for deterministic vantage shots; `afterRender(gl)` runs right after the
    // frame's last composer pass, while the drawing buffer still holds this frame (frame-exact readPixels captures).
    this.freeCamera = null; this.afterRender = null;
    this.hideId = null;       // a player whose body is hidden (the one a spectator watches through)
    this.overviewClip = null; // 神視点: cut everything above this height (the ceiling) and drop the fog while looking down
    this.frameStats = { draws: 0, tris: 0, programs: 0, particles: 0, bake: 0, worldVerts: 0, worldTris: 0, gpuMs: 0 };
    // GPU frame time (EXT_disjoint_timer_query_webgl2) so CPU stalls and real GPU cost can be told apart
    const gl = this.renderer.getContext();
    this.timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.gpuQueries = [];
    this.resize();
    window.addEventListener('resize', () => this.resize());
    prewarmBake(); // the lighting bake worker loads its script now, while nothing else is running
  }
  // Lightweight mode (on by default). Measured with every effect toggled one at a time: the frame's largest costs on a
  // modest GPU are the real-time point lights (each lit pixel evaluates every one: ~26 on a duel map), then the pixel
  // count, then the post effects; game logic alone runs at a full 60 fps. Lite therefore hides every point light (map,
  // item, effect pool, muzzle flash), renders at no more than 1 pixel per CSS pixel and skips bloom / FXAA / vignette.
  // The walls keep their baked lighting, so the visible change is mostly lost highlights and flashes; players and
  // items, which the map lights used to light, get a brighter hemisphere light instead. The SR scope pass stays.
  setLite(on) {
    this.lite = !!on;
    const pr = Math.min(window.devicePixelRatio || 1, this.lite ? 1 : 1.5) * (this.renderScale || 1);
    this.renderer.setPixelRatio(pr); this.composer.setPixelRatio(pr);
    this.bloom.enabled = this.fxaa.enabled = this.vignette.enabled = !this.lite;
    this.applyLite();
    this.resize();
  }
  // Render resolution (0.5-1 of the window): the canvas is drawn smaller and stretched to fit, for PCs that are still
  // short of frames in lightweight mode. Pixel count is the second-largest frame cost after the point lights.
  setRenderScale(s) { this.renderScale = Math.min(1, Math.max(0.5, +s || 1)); this.setLite(this.lite); }
  applyLite() {
    const lite = !!this.lite;
    for (const sc of [this.scene, this.viewmodel.scene]) sc.traverse((o) => {
      if (o.isPointLight) o.visible = !lite;
      if (o.isHemisphereLight && sc === this.scene) { if (o.userData.baseIntensity == null) o.userData.baseIntensity = o.intensity; o.intensity = o.userData.baseIntensity * (lite ? 1.8 : 1); }
    });
  }
  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    if (!(w > 0 && h > 0)) return; // hidden/minimized: keep the last valid size (a 0x0 resize would poison the projection with NaN)
    this.renderer.setSize(w, h, false); this.composer.setSize(w, h);
    const pr = this.renderer.getPixelRatio();
    this.bloom.setSize(Math.round(w * pr / 2), Math.round(h * pr / 2)); // quarter-res mips: soft glow, 1/4 the fill
    this.fxaa.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr));
    setParticleViewport(h * pr); // particle screen-size caps are in render-target pixels
    this.camera.aspect = w / h; this.camera.fov = fovY(this.fov, this.camera.aspect); this.camera.updateProjectionMatrix();
    this.viewmodel.resize(w / h);
    this.scope.uniforms.aspect.value = w / h;
  }
  setTone(exposure, gamma) { this.renderer.toneMappingExposure = exposure; this.output.material.uniforms.toneGamma.value = gamma; }
  setFov(f) { this.baseFov = f; if (!this.zoomWant) { this.fov = f; this.camera.fov = fovY(f, this.camera.aspect); this.camera.updateProjectionMatrix(); } }
  setZoom(active) { this.zoomWant = active; } // ADS: held right mouse (BUTTONS.ZOOM) - ease the fov, not a snap

  loadMap(map) {
    this.map = map;
    // (re)load: drop everything from the previous map, including persistent effects and in-flight projectiles
    this.effects.reset();
    for (const m of this.projectiles.values()) m.dispose(); this.projectiles.clear();
    for (const o of [...this.scene.children]) if (o.userData.world) this.scene.remove(o);
    for (const it of this.items) this.scene.remove(it.group);
    for (const pm of this.players.values()) pm.dispose(); this.players.clear();
    this.death = null;
    // --- world geometry + bake ---
    this.effects.map = map; // decals are clipped to the map's brush faces
    const world = buildWorld(this.scene, map, { onProgress: (k) => { this.frameStats.bake = k; } });
    for (const m of world.meshes) m.frustumCulled = false; // a handful of big meshes: culling would only ever hide the one behind us
    this.frameStats.worldVerts = world.stats.vertices; this.frameStats.worldTris = world.stats.triangles;
    this.bakePromise = world.bake;
    this.rebake = (params) => { this.frameStats.bake = 0; return world.rebake(params); }; // tuning hook (tools/screenshots.mjs --sweep)
    // --- lights (constant set) ---
    const amb = map.ambient || {};
    // hemisphere fill for players / items / projectiles only: the world shader ignores it (its bake carries an
    // AO-occluded copy), so it cannot flatten the baked contact shadows
    const hemi = new THREE.HemisphereLight(new THREE.Color(amb.hemi ? amb.hemi[0] : '#8fa3c7'), new THREE.Color(amb.hemi ? amb.hemi[1] : '#20160f'), (amb.hemi ? amb.hemi[2] : 0.35) * 0.9);
    hemi.userData.world = true; this.scene.add(hemi);
    this.scene.background = new THREE.Color(amb.sky || 0x05070c);
    this.scene.fog = amb.fog ? new THREE.Fog(new THREE.Color(amb.fog[0]), amb.fog[1], amb.fog[2]) : null;
    for (const l of map.lights) {
      // real-time copy of each map light (no shadows). It lights players and items fully; on the world it only adds
      // specular / normal-map response (+10% diffuse) - MAP_LIGHT_DECAY is how the world shader tells it apart from
      // effect lights - because the bake carries the diffuse pools, shadows and AO.
      const pl = new THREE.PointLight(new THREE.Color(l.color), l.intensity * 1400, l.radius, MAP_LIGHT_DECAY);
      pl.position.set(l.origin[0], l.origin[1], l.origin[2]); pl.userData.world = true; this.scene.add(pl);
    }
    if (amb.sun) {
      const sun = new THREE.DirectionalLight(new THREE.Color(amb.sun.color || '#fff2dd'), (amb.sun.intensity || 1.5) * 0.5);
      sun.position.set(...(amb.sun.dir || [0.3, 0.2, 1])); sun.userData.world = true; this.scene.add(sun); this.scene.add(sun.target); sun.target.userData.world = true;
    }
    // --- items ---
    this.items = map.items.map((it, i) => new ItemView(this.scene, it, i));
    // --- decor (teleporter portals) ---
    for (const d of map.decor || []) {
      if (d.kind === 'teleporter') {
        const c = [(d.mins[0] + d.maxs[0]) / 2, (d.mins[1] + d.maxs[1]) / 2, (d.mins[2] + d.maxs[2]) / 2];
        this.effects.makePortal(c, d.maxs[0] - d.mins[0], d.maxs[2] - d.mins[2], this.scene);
        const l = new THREE.PointLight(0x9d5cff, 9000, 420, 1.8); l.position.set(c[0], c[1], c[2]); l.userData.world = true; this.scene.add(l);
      }
    }
    // royale safe zone: a translucent cylinder wall at the current zone radius (scaled per frame in update()). Created
    // once and kept across maps; visible during precompile so its shader is built at load, not mid-match.
    if (!this.zoneMesh) {
      const geo = new THREE.CylinderGeometry(1, 1, 640, 128, 1, true); geo.rotateX(Math.PI / 2); geo.translate(0, 0, 288);
      const mat = new THREE.MeshBasicMaterial({ color: 0x3cf2ff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
      this.zoneMesh = new THREE.Mesh(geo, mat); this.zoneMesh.frustumCulled = false; this.zoneMesh.renderOrder = 5;
      this.scene.add(this.zoneMesh);
    }
    this.zoneMesh.visible = true; this.zoneMesh.scale.set(2000, 2000, 1);
    this.applyLite(); // the map's new lights follow the lightweight setting before any shader is compiled
    this.precompile(map);
    this.zoneMesh.visible = false;
  }
  // Compile every program the match can need (world, items, player, all weapons, every effect) and run one warm
  // frame so texture uploads and bloom targets exist before the first real frame: no hitches when the fight starts.
  precompile(map) {
    // camera at the first spawn; every warm-up object sits 120 units in front of it so it is actually drawn
    const spawn = map.spawns[0] || { origin: [0, 0, 0], yaw: 0 };
    const yaw = (spawn.yaw || 0) * Math.PI / 180, fwd = [Math.cos(yaw), Math.sin(yaw), 0];
    const eye = [spawn.origin[0], spawn.origin[1], spawn.origin[2] + 26];
    const o = [eye[0] + fwd[0] * 120, eye[1] + fwd[1] * 120, eye[2]];
    this.camera.position.set(eye[0], eye[1], eye[2]); this.camera.lookAt(o[0], o[1], o[2]); this.camera.updateMatrixWorld();
    this.viewmodel.camera.position.copy(this.camera.position); this.viewmodel.camera.quaternion.copy(this.camera.quaternion);
    // one warm model per skin (every skin texture uploaded, both player programs compiled), each holding a different weapon
    if (!this.warmPlayers) this.warmPlayers = SKIN_NAMES.map((skin, i) => new PlayerModel(this.scene, i ? ENEMY_COLOR : OWN_COLOR, skin, i));
    this.warmPlayers.forEach((wp, i) => { wp.group.visible = true; wp.shadow.visible = true; wp.update([o[0], o[1] + (i - 1) * 40, o[2]], [0, 0], { v: [100, 0, 0], g: 1, w: ACTIVE_WEAPONS[i % ACTIVE_WEAPONS.length], pf: 0, ah: 1 }, performance.now(), 0.016, o[2] - 24); });
    this.effects.warmup(o, this.camera);
    const vmHolders = ACTIVE_WEAPONS.map((w) => this.viewmodel.ensure(w));
    for (const h of vmHolders) h.visible = true;
    this.viewmodel.flashSprite.material.opacity = 0.5;
    this.renderer.compile(this.scene, this.camera);
    this.renderer.compile(this.viewmodel.scene, this.viewmodel.camera);
    this.composer.render(); // real draws: buffer/texture uploads + program readiness happen here, not mid-fight
    this.composer.render();
    for (const h of vmHolders) h.visible = false;
    this.viewmodel.flashSprite.material.opacity = 0;
    this.effects.purge();
    for (const wp of this.warmPlayers) { wp.group.visible = false; wp.shadow.visible = false; }
  }

  ensurePlayer(id, r) {
    let pm = this.players.get(id);
    if (!pm) { pm = new PlayerModel(this.scene, id === this.localId ? OWN_COLOR : ENEMY_COLOR, r && r.n, id); this.players.set(id, pm); }
    return pm;
  }

  event(e, cg) {
    this.effects.event(e, cg, this);
    if (e.id && e.id !== this.localId) { const pm = this.players.get(e.id); if (pm) pm.event(e, performance.now()); } // recoil / flinch / landing dip on the remote model
    if (e.type === EV.FIRE && e.id === this.localId) this.viewmodel.fire(e.weapon);
    if (e.type === EV.PAIN && e.id === this.localId) { this.kick[0] += (Math.random() - 0.5) * 3; this.kick[1] += Math.min(6, e.damage / 12); }
    if (e.type === EV.LAND && e.id === this.localId) { this.landBob = e.hard ? 8 : 4; this.landAt = performance.now(); }
    if (e.type === EV.WEAPON_CHANGE && e.id === this.localId) this.viewmodel.setWeapon(e.weapon);
    if (e.type === EV.DEATH && e.id === this.localId) this.death = { at: performance.now(), attacker: e.attacker, yaw: null, pitch: 0 };
    if (e.type === EV.RESPAWN && e.id === this.localId) this.death = null;
  }

  update(cg, view, now, dt) {
    const p = view && view.player;
    if (!p) return;
    this.localId = cg.localId;
    // --- camera ---
    const eye = [view.origin[0], view.origin[1], view.origin[2] + view.viewHeight];
    let pitch = view.angles[0], yaw = view.angles[1], roll = 0;
    // view bob (Q3 cg_bobup/bobpitch/bobroll), scaled by speed on the ground
    const speed = Math.hypot(view.velocity[0], view.velocity[1]);
    if (view.ground && speed > 40) this.bobTime += dt * speed * 0.02; else this.bobTime += dt * 0.5;
    const bobAmt = view.ground ? Math.min(1, speed / 320) : 0;
    const bobUp = Math.abs(Math.sin(this.bobTime)) * 1.6 * bobAmt;
    const bobRoll = Math.sin(this.bobTime) * 0.35 * bobAmt;
    let landDip = 0;
    if (this.landBob) { const t = (now - this.landAt) / 220; if (t >= 1) this.landBob = 0; else { landDip = this.landBob * Math.sin(t * Math.PI); eye[2] -= landDip; } }
    view.landDip = landDip;
    eye[2] += bobUp;
    // damage kicks decay
    pitch += this.kick[1]; yaw += this.kick[0];
    this.kick[0] *= Math.pow(0.001, dt); this.kick[1] *= Math.pow(0.001, dt);
    if (view.dead) {
      // death camera: drop to the body, pull back and up, and turn toward the killer
      const d = this.death || (this.death = { at: now, attacker: 0, yaw: null, pitch: 0 });
      const t = Math.min(1, (now - d.at) / 700), ease = t * t * (3 - 2 * t);
      const body = [view.origin[0], view.origin[1], view.origin[2] - 16];
      const killer = d.attacker && d.attacker !== this.localId ? cg.remote.get(d.attacker) : null;
      let targetYaw = yaw;
      if (killer) targetYaw = Math.atan2(killer.origin[1] - body[1], killer.origin[0] - body[0]) * 180 / Math.PI;
      if (d.yaw === null) d.yaw = yaw;
      let dy = targetYaw - d.yaw; dy = ((dy + 540) % 360) - 180; d.yaw += dy * Math.min(1, dt * 3);
      yaw = d.yaw; pitch = 12 * ease; roll = 6 * ease;
      const av = angleVectors([pitch, yaw, 0]);
      const want = [body[0] - av.forward[0] * 90 * ease, body[1] - av.forward[1] * 90 * ease, body[2] + 8 + 44 * ease];
      const tr = traceBox(cg.game.world, [body[0], body[1], body[2] + 8], want, [-6, -6, -6], [6, 6, 6], null, { skipFlags: 4 });
      eye[0] = tr.endpos[0]; eye[1] = tr.endpos[1]; eye[2] = tr.endpos[2];
    }
    let camRoll = bobRoll + roll;
    if (this.freeCamera) { // vantage override (screenshots): fixed eye, no bob / kick / roll
      const fc = this.freeCamera; eye[0] = fc.origin[0]; eye[1] = fc.origin[1]; eye[2] = fc.origin[2]; pitch = fc.angles[0]; yaw = fc.angles[1]; camRoll = 0;
    }
    this.viewmodel.hidden = !!this.freeCamera;
    // 神視点: the camera looks straight down from above the map; the near plane is pushed down to the overviewClip
    // height, so the ceiling (and anything else above it) is simply not drawn - this works for every material
    const wantNear = this.overviewClip != null ? Math.max(4, eye[2] - this.overviewClip) : 4;
    if (this.camera.near !== wantNear) { this.camera.near = wantNear; this.camera.updateProjectionMatrix(); }
    const av = angleVectors([pitch, yaw, 0]);
    this.camera.position.set(eye[0], eye[1], eye[2]);
    this.camera.lookAt(eye[0] + av.forward[0], eye[1] + av.forward[1], eye[2] + av.forward[2]);
    this.camera.rotateZ(camRoll * Math.PI / 180);
    // ADS: ease this.fov toward baseFov (hip) or a tighter zoom fov (aiming) - Valorant/COD-style smooth zoom-in,
    // not an instant snap. ~90 ms time constant either direction. The SR gets a real sniper scope instead: a much
    // tighter zoom plus the circular lens mask/reticle below (this.scope), and the viewmodel hides once it's in.
    const isSniper = p.weapon === WEAPONS.RAIL;
    const zoomFov = isSniper ? Math.max(8, this.baseFov * 0.14) : Math.max(35, this.baseFov * 0.68);
    const fovTarget = this.zoomWant ? zoomFov : this.baseFov;
    this.fov += (fovTarget - this.fov) * Math.min(1, dt * 11);
    this.adsT = this.baseFov > zoomFov ? 1 - (this.fov - zoomFov) / (this.baseFov - zoomFov) : (this.zoomWant ? 1 : 0); // 0 (hip) -> 1 (aiming), for the vignette
    this.scopeT = isSniper ? this.adsT : 0;
    if (isSniper && this.scopeT > 0.7) this.viewmodel.hidden = true; // rifle body is out of frame once scoped in
    const targetFov = fovY(this.fov, this.camera.aspect);
    if (!(Math.abs(this.camera.fov - targetFov) <= 0.01) && Number.isFinite(targetFov)) { this.camera.fov = targetFov; this.camera.updateProjectionMatrix(); }
    this.camera.updateMatrixWorld();
    // --- royale safe zone wall ---
    if (this.zoneMesh) {
      const mm = cg.game.match;
      const show = cg.game.mode === 'royale' && mm && mm.state === 'playing' && Number.isFinite(mm.zoneRadius);
      this.zoneMesh.visible = show;
      if (show) this.zoneMesh.scale.set(mm.zoneRadius, mm.zoneRadius, 1);
    }
    // --- items ---
    const t = now / 1000;
    for (const it of this.items) {
      const gi = cg.game.items[it.index];
      it.update(gi ? gi.available : true, t, now);
    }
    // --- remote players ---
    const seen = new Set();
    for (const [id, r] of cg.remote) {
      seen.add(id);
      const pm = this.ensurePlayer(id, r);
      if (cg.paints) pm.setPaint(cg.paints.get(id) || null);
      const down = traceBox(cg.game.world, r.origin, [r.origin[0], r.origin[1], r.origin[2] - 1024], [-8, -8, -24], [8, 8, 0], null, { skipFlags: 4 });
      pm.update(r.origin, r.angles, r, now, dt, down.fraction < 1 ? down.endpos[2] - 24 : undefined);
      // watching through someone's eyes (神視点 -> a player): their own body would fill the screen
      if (this.hideId === id) { pm.root.visible = false; pm.shadow.visible = false; }
    }
    for (const [id, pm] of this.players) if (!seen.has(id)) { pm.dispose(); this.players.delete(id); }
    // --- projectiles ---
    const seenPr = new Set();
    for (const pr of cg.remoteProjectiles || []) {
      seenPr.add(pr.id);
      let m = this.projectiles.get(pr.id);
      if (!m) { m = this.effects.makeProjectile(pr.t, pr.ow === this.localId, pr); this.projectiles.set(pr.id, m); }
      m.update(pr.origin, pr.v, now, dt);
    }
    // predicted local rockets (fired but not yet in a snapshot) are handled by effects.fakeProjectiles
    this.effects.updateFakeProjectiles(cg, seenPr, this.projectiles, now, dt);
    for (const [id, m] of this.projectiles) if (!seenPr.has(id)) { m.dispose(); this.projectiles.delete(id); }
    // --- viewmodel first (beams start at its muzzle), then effects ---
    this.viewmodel.ads = this.adsT || 0;
    this.viewmodel.update(p, view, now, dt, this.bobTime, bobAmt);
    this.effects.update(now, dt, this.camera, view.dead ? null : av.forward);
    // --- render ---
    // the sniper scope draws its own lens darkening (this.scope below); stacking the generic ADS vignette on top
    // of it double-darkened the lens interior to near-black, so it's suppressed while scoped in.
    this.vignette.uniforms.aim.value = this.scopeT > 0 ? 0 : (this.adsT || 0);
    this.scope.uniforms.t.value = this.scopeT || 0;
    updateMaterials(now); // animated world emissives (lava, pads, lamps) and the sky's drift
    this.renderer.info.reset();
    const gl = this.renderer.getContext(), ext = this.timerExt;
    let q = null;
    if (ext && this.gpuQueries.length < 4) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
    this.composer.render();
    if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); this.gpuQueries.push(q); }
    if (this.afterRender) this.afterRender(gl);
    if (ext && this.gpuQueries.length && gl.getQueryParameter(this.gpuQueries[0], gl.QUERY_RESULT_AVAILABLE)) {
      const done = this.gpuQueries.shift();
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) this.frameStats.gpuMs = gl.getQueryParameter(done, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(done);
    }
    const info = this.renderer.info;
    this.frameStats.draws = info.render.calls; this.frameStats.tris = info.render.triangles; this.frameStats.programs = info.programs.length; this.frameStats.particles = this.effects.particleCount;
  }
}

function fovY(fovX, aspect) { return 2 * Math.atan(Math.tan(fovX * Math.PI / 360) / aspect) * 180 / Math.PI; }
