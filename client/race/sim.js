// Kart race simulation: karts, drifting with mini-turbos, items, CPU drivers, laps and places. No three.js and no DOM:
// race.js draws it and feeds the player's input, tests/race.test.mjs runs whole races headless.
// Z up; a kart is a point on the track surface with a heading, a speed and a little vertical motion (hops, ramps).
import { ROAD_HALF, WALL, bouldersAt, trainAt, bridgeAngle } from './track.js';

export const LAPS = 3;
export const KART_R = 30;
const VMAX = 1250;              // top speed on asphalt
const BOOST_V = 1.32;           // top speed while boosting
const OFFROAD_V = 0.55;         // top speed on grass
const GRAV = 1700;
export const DRIFT_LEVELS = [1.0, 2.0, 3.0];   // charge needed for the blue / orange / purple mini-turbo
const DRIFT_BOOST = [0.6, 1.05, 1.5];          // its boost length (s)
const ROCKET_V = VMAX * 1.55;   // the rocket drives itself along the course at this speed
const ROCKET_T = 8;              // the rocket: up to 8 s (Mario Kart 8: at least 8 s, or until it has passed a third of the field)
const STAR_T = 7.5;             // star: Mario Kart 8 is 7.54 s
const COOL = { thunder: 30, blue: 30 };   // after one is used, nobody gets another for this long
const BLUE_V = 2400;            // the blue shell flies over the course towards the leader
export const ITEM_JA = { dash: 'キノコ', dash3: 'トリプルキノコ', banana: 'バナナ', green: '緑こうら', red: '赤こうら', star: 'むてき', coin: 'コイン', blue: '青こうら', thunder: 'サンダー', rocket: 'ロケット', gold: '金キノコ' };
export const MAX_COINS = 10;
const COIN_SPEED = 0.008;       // each coin held: +0.8% top speed (10 coins: +8%)
export const CPU_SKILL = { easy: 0.85, normal: 0.93, hard: 1.0 };

// tiny deterministic RNG (tests replay the same race)
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
const wrapA = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// racers: [{ name, color, player: bool }...] in grid order (first = pole). opts: { skill: 'normal', seed, laps }
export function createRace(track, racers, opts = {}) {
  const R = rng(opts.seed || 12345);
  const laps = opts.laps || LAPS;
  const skill = CPU_SKILL[opts.skill] || CPU_SKILL.normal;
  const karts = racers.map((r, i) => {
    const s = -120 - i * 115, lat = (i % 2 ? -1 : 1) * 130;
    const p = track.point(s, lat), loc = track.locate(p[0], p[1], track.idxAt(s));
    return {
      id: i, name: r.name, color: r.color, player: !!r.player,
      x: p[0], y: p[1], z: p[2], vz: 0, air: false, yaw: loc.yaw, speed: 0, steer: 0,
      idx: loc.idx, s: loc.s, lat: loc.lat, prog: s, place: i + 1,
      drift: 0, driftT: 0, driftLevel: 0, driftHeld: false, boostT: 0, spinT: 0, tumbleT: 0, starT: 0, trick: false, trickT: 0,
      item: null, itemCount: 0, rollT: 0, offroad: false, finished: false, finishT: 0, lastLap: 0,
      // CPU
      lane: (R() * 2 - 1) * 140, laneT: R() * 10, cornerT: 0, itemWait: 1 + R() * 3, startBoost: R() < 0.5, mood: R(),
      wheel: 0, visYaw: 0, coins: 0, glide: false, fallT: 0, shrinkT: 0, rocketT: 0, rLat: 0, sc: -1, scU: 0, fallSc: -1,
    };
  });
  const boxes = [];
  // (and on a route round the lake, if it has some)
  for (const sc of track.shortcuts) for (const u of sc.boxesAt || []) for (const lat of [-120, 0, 120]) { const p = track.scPoint(sc, u, lat); boxes.push({ x: p[0], y: p[1], z: p[2], s: sc.s1 + u * (sc.s2 - sc.s1), lat: 9999, downT: 0 }); }
  for (const s of track.itemRows) for (let k = -2; k <= 2; k++) { const ih = track.islandAt(s); if (ih > 0 && Math.abs(k * 110) < ih + 50) continue;   // (not on a split's island)
    const p = track.point(s, k * 110); boxes.push({ x: p[0], y: p[1], z: p[2], s, lat: k * 110, downT: 0 }); }
  const coins = track.coins.map((c) => ({ ...c, downT: 0 }));
  return { track, karts, boxes, coins, objs: [], t: -3.2, laps, skill, rng: R, events: [], over: false, overT: 0, startHeld: new Map(), nextObj: 1 };
}

const emit = (st, e) => st.events.push(e);

// input for the player kart: { throttle, brake, steer (-1..1), drift (held), item (pressed this step), trick (pressed) }
export function stepRace(st, dt, input = {}) {
  const T = st.track, L = T.length;
  const prevT = st.t; st.t += dt;
  // countdown beeps (3, 2, 1, GO)
  for (const c of [-3, -2, -1, 0]) if (prevT < c && st.t >= c) emit(st, { type: c < 0 ? 'count' : 'go', n: -c });
  for (const k of st.karts) {
    // online: a puppet (guest side) is someone else's kart, drawn from the host's updates; a remote kart (host side) is
    // driven on its guest's computer, so here it only gets its items handled
    if (k.puppet) { stepPuppet(k, dt); continue; }
    if (k.remote) { if (st.t >= 0) stepRemote(st, k, dt); continue; }
    const inp = k.player && !k.finished && input ? input : cpuInput(st, k, dt);  // after the finish line the CPU drives you
    if (st.t < 0) {
      // start boost: throttle first pressed in the last 0.7 s before GO
      if (inp.throttle && !st.startHeld.has(k.id)) st.startHeld.set(k.id, st.t);
      if (!inp.throttle) st.startHeld.delete(k.id);
      continue;
    }
    if (prevT < 0) { const t0 = st.startHeld.get(k.id); if (k.player ? (t0 !== undefined && t0 > -0.75) : k.startBoost) { k.boostT = 0.9; emit(st, { type: 'boost', id: k.id, start: true }); } }
    stepKart(st, k, inp, dt);
  }
  if (st.guest) {   // the guest only moves its own kart; items, boxes, coins, places and the end come from the host
    if (st.t >= 0) { pushOwnKart(st); for (const o of st.objs) { o.x += (o.vx || 0) * dt; o.y += (o.vy || 0) * dt; o.z += (o.vz || 0) * dt; } }
    return;
  }
  if (st.t >= 0) { collideKarts(st); stepObjects(st, dt); stepBoxes(st, dt); stepCoins(st, dt); stepBoulders(st); stepTrain(st); }
  // places by progress (finished karts keep their finishing order)
  const order = [...st.karts].sort((a, b) => (a.finished && b.finished ? a.finishT - b.finishT : a.finished ? -1 : b.finished ? 1 : b.prog - a.prog));
  order.forEach((k, i) => { k.place = i + 1; });
  // the race ends as soon as the player is in (CPUs still on the course get an estimated time); with friends, once
  // every person is in, or 30 s after the first one; a CPU-only race runs until all are in
  const humans = st.karts.filter((k) => k.player || k.remote);
  if (!st.over) {
    const firstIn = Math.min(...humans.filter((k) => k.finished).map((k) => k.finishT));
    if (humans.length ? humans.every((k) => k.finished) || st.t - firstIn > 30 : st.karts.every((k) => k.finished)) { st.over = true; st.overT = st.t; }
  }
}

// ---- online play ----
// what the driver's own computer decides (sent guest -> host) and what the host decides (sent host -> guests)
export const PHYS = ['x', 'y', 'z', 'vz', 'air', 'glide', 'hop', 'yaw', 'speed', 'steer', 'drift', 'driftT', 'driftLevel', 'idx', 's', 'lat', 'prog', 'lastLap', 'finished', 'finishT', 'fallT', 'trick', 'trickT', 'wheel', 'offroad', 'visYaw', 'spinT', 'tumbleT', 'rocketT', 'boostT'];
export const STATUS = ['item', 'itemCount', 'rollT', 'hold', 'coins', 'starT', 'shrinkT', 'place'];
// host side: a remote kart's latest state from its guest (positions are eased in, not snapped)
export function setRemotePhys(k, ph) {
  for (const f of PHYS) if (f !== 'x' && f !== 'y' && f !== 'z' && f !== 'yaw' && ph[f] !== undefined) k[f] = ph[f];
  k.net = { x: ph.x, y: ph.y, z: ph.z, yaw: ph.yaw, at: 0 };
  if (k.netX === undefined) { k.x = ph.x; k.y = ph.y; k.z = ph.z; k.yaw = ph.yaw; k.netX = 1; }
}
// guest side: another kart's state from the host's update
export function setPuppet(k, a) {
  for (const f of PHYS) if (f !== 'x' && f !== 'y' && f !== 'z' && f !== 'yaw' && a[f] !== undefined) k[f] = a[f];
  for (const f of STATUS) if (a[f] !== undefined) k[f] = a[f];
  k.net = { x: a.x, y: a.y, z: a.z, yaw: a.yaw, at: 0 };
  if (k.netX === undefined) { k.x = a.x; k.y = a.y; k.z = a.z; k.yaw = a.yaw; k.netX = 1; }
}
// ease a networked kart towards where its last update says it is now (dead reckoning along its heading)
function easeNet(k, dt) {
  const n = k.net; if (!n) return;
  n.at = Math.min(0.25, n.at + dt);
  const sp = k.speed || 0, tx = n.x + Math.cos(n.yaw) * sp * n.at, ty = n.y + Math.sin(n.yaw) * sp * n.at, f = Math.min(1, dt * 14);
  if (Math.hypot(tx - k.x, ty - k.y) > 600) { k.x = tx; k.y = ty; k.z = n.z; k.yaw = n.yaw; return; }
  k.x += (tx - k.x) * f; k.y += (ty - k.y) * f; k.z += (n.z + (k.air ? (k.vz || 0) * n.at : 0) - k.z) * f;
  k.yaw = wrapA(k.yaw + wrapA(n.yaw - k.yaw) * f);
}
function stepPuppet(k, dt) { easeNet(k, dt); k.wheel += (k.speed || 0) * dt / 8; }
// host side: items for a kart driven elsewhere (its item button presses arrive in k.netIn)
function stepRemote(st, k, dt) {
  easeNet(k, dt);
  if (k.netLockT > 0) k.netLockT -= dt;
  if (k.starT > 0) k.starT -= dt; if (k.shrinkT > 0) k.shrinkT -= dt;
  const inp = k.netIn || {}; k.netIn = { itemHeld: inp.itemHeld, itemDir: inp.itemDir };
  stepItems(st, k, inp, dt, k.spinT > 0 || k.tumbleT > 0);
}
// host side: what happened to a remote kart that its own computer has to do (a hit, a mushroom, the rocket...)
function remoteFx(k, fx) { if (k.remote) (k.fxq || (k.fxq = [])).push(fx); }
// guest side: do it
export function applyFx(st, k, fx) {
  if (fx.hit) {
    if (fx.hit === 'spin') { k.spinT = 0.9; k.speed *= 0.35; } else { k.tumbleT = fx.tumbleT || 1.3; k.vz = fx.vz || 300; k.air = true; k.hop = true; }
    k.drift = 0; k.driftT = 0; k.driftLevel = 0; k.boostT = 0;
  }
  if (fx.boost) k.boostT = Math.max(k.boostT, fx.boost);
  if (fx.rocket) { k.rocketT = ROCKET_T; k.rocketFrom = k.place; k.rLat = k.lat; k.spinT = 0; k.tumbleT = 0; k.drift = 0; k.driftT = 0; k.driftLevel = 0; }
  if (fx.speed) k.speed += fx.speed;
}
// guest side: bump off the others (the host decides any star / rocket hits)
function pushOwnKart(st) {
  const me = st.karts.find((k) => k.player); if (!me) return;
  for (const o of st.karts) {
    if (o === me) continue;
    const dx = me.x - o.x, dy = me.y - o.y, d = Math.hypot(dx, dy);
    if (d >= KART_R * 2 || d < 1e-3 || Math.abs(me.z - o.z) > 50) continue;
    const push = KART_R * 2 - d; me.x += dx / d * push * 0.5; me.y += dy / d * push * 0.5; me.speed *= 0.985;
  }
}

// put a kart that fell back on the road (like being fished out): past the gap if it fell into it, else a bit back
function respawn(st, k) {
  const T = st.track, L = T.length;
  // (fallen off a shortcut: back on the road where it began)
  const sNew = k.fallSc >= 0 && T.shortcuts[k.fallSc] ? T.shortcuts[k.fallSc].s1 - 150 : T.inGap(k.s) || (T.glider && Math.abs(k.s - T.glider.gapFrom) < 400) ? T.glider.gapTo + 220 : k.s - 300;
  k.fallSc = -1; k.sc = -1;
  const p = T.point(sNew, 0), loc = T.locate(p[0], p[1], T.idxAt(sNew));
  let ds = loc.s - k.s; if (ds < -L / 2) ds += L; if (ds > L / 2) ds -= L;
  if (!k.finished) k.prog += ds;
  Object.assign(k, { x: p[0], y: p[1], z: p[2], vz: 0, air: false, glide: false, hop: false, yaw: loc.yaw, speed: 0, idx: loc.idx, s: loc.s, lat: loc.lat, drift: 0, driftT: 0, driftLevel: 0, spinT: 0, tumbleT: 0, boostT: 0, sc: -1 });
  emit(st, { type: 'respawn', id: k.id });
}

function stepKart(st, k, inp, dt) {
  const T = st.track, L = T.length;
  if (k.fallT > 0) { k.fallT -= dt; k.z -= 900 * dt; if (k.fallT <= 0) respawn(st, k); return; }
  const loc = T.locate(k.x, k.y, k.idx);
  const groundZ = loc.z;
  k.offroad = Math.abs(loc.lat) > ROAD_HALF + 20;
  const stunned = k.spinT > 0 || k.tumbleT > 0;
  if (k.spinT > 0) k.spinT -= dt; if (k.tumbleT > 0) k.tumbleT -= dt; if (k.starT > 0) k.starT -= dt; if (k.boostT > 0) k.boostT -= dt; if (k.trickT > 0) k.trickT -= dt; if (k.shrinkT > 0) k.shrinkT -= dt;
  let loc2;
  if (k.rocketT > 0) loc2 = rocketMove(st, k, dt);   // the rocket drives itself
  else {
  // ---- top speed for this moment ----
  let vmax = VMAX * (k.player ? 1 : st.skill * k.rubber || st.skill);
  if (k.offroad && !k.air && k.boostT <= 0 && k.starT <= 0) vmax *= OFFROAD_V;
  vmax *= 1 + COIN_SPEED * k.coins;
  if (k.boostT > 0 || k.starT > 0) vmax = VMAX * BOOST_V * (1 + COIN_SPEED * 0.5 * k.coins);
  if (k.drift) vmax *= 0.97;
  if (k.shrinkT > 0) vmax *= 0.8;   // shrunk by the thunder: slower
  // a steep road: slower up it, faster down it (only where the course says so - a mountain pass)
  if (T.def.slopeSpeed && !k.air && k.boostT <= 0) vmax *= Math.max(0.72, Math.min(1.18, 1 - T.SLOPE[k.idx] * T.def.slopeSpeed));
  // the surface: slush and shallow water drag (not with a mushroom or a star); ice is fast but slides
  if (!k.air && k.boostT <= 0 && k.starT <= 0) { if (k.surf === 'slush' || k.surf === 'mud') vmax *= 0.7; else if (k.surf === 'water') vmax *= 0.8; else if (k.surf === 'cobble') vmax *= 0.86; else if (k.surf === 'sand' && k.offroad) vmax *= 0.85 / OFFROAD_V; }   // (firm beach sand: hardly slower than the road)
  const scNow = k.sc >= 0 ? T.shortcuts[k.sc] : null;
  if (scNow && scNow.kind && k.scU < scNow.rough[1]) { if (!k.air && k.boostT <= 0 && k.starT <= 0) vmax *= 0.3 / (k.offroad ? OFFROAD_V : 1); }   // the rough way in to a big shortcut: very slow without a mushroom
  else if (scNow && (scNow.paved || scNow.kind)) { if (k.offroad && !k.air && k.boostT <= 0 && k.starT <= 0) vmax /= OFFROAD_V; }   // a paved alley / the rest of a big one: full speed
  else if (scNow && !k.air && k.boostT <= 0 && k.starT <= 0) vmax *= 0.65;   // the dirt of a shortcut: slow without a mushroom
  // ---- throttle / brake ----
  if (stunned) k.speed -= k.speed * (k.tumbleT > 0 ? 3.2 : 2.2) * dt;
  else if (k.glide) k.speed += (Math.max(vmax, VMAX) * 0.96 - k.speed) * (k.sc >= 0 ? 0.08 : 0.5) * dt;   // gliding: the wing holds the speed (off a shortcut's boost pad and ramp, the speed it launched at)
  else if (k.boostT > 0 || k.starT > 0) k.speed = Math.min(vmax, k.speed + 2600 * dt);
  else if (inp.throttle && !inp.brake) {
    if (k.speed < vmax) k.speed = Math.min(vmax, k.speed + (vmax - k.speed) * 1.5 * dt + 120 * dt);
    else k.speed -= (k.speed - vmax) * 2.4 * dt;
  } else if (inp.brake) {
    if (k.speed > 0) k.speed = Math.max(0, k.speed - 2200 * dt); else k.speed = Math.max(-360, k.speed - 700 * dt);
  } else k.speed -= k.speed * 0.9 * dt;
  if (k.speed > vmax && !(inp.throttle)) k.speed -= (k.speed - vmax) * 2.4 * dt;
  // ---- steering and drifting ----
  const steerIn = stunned ? 0 : clamp(inp.steer || 0, -1, 1);
  k.steer += (steerIn - k.steer) * Math.min(1, dt * 10);
  const canDrift = !stunned && (!k.air || k.hop) && k.speed > 480;
  if (inp.drift && !k.driftHeld && !k.air && !stunned) { k.vz = 230; k.air = true; k.hop = true; } // the hop that starts a drift
  if (inp.jump && !k.air && !stunned) { k.vz = 230; k.air = true; k.hop = true; }   // SPACE on the ground: a small jump (in the air off a ramp it is the jump action below)
  if (inp.drift && !k.drift && canDrift && Math.abs(steerIn) > 0.3 && (k.hop || !k.air)) { k.drift = Math.sign(steerIn); k.driftT = 0; k.driftLevel = 0; }
  if (k.drift && (!inp.drift || k.speed < 380 || stunned)) {
    // release: the mini-turbo for the colour reached
    if (!stunned && k.driftLevel > 0) { k.boostT = Math.max(k.boostT, DRIFT_BOOST[k.driftLevel - 1]); emit(st, { type: 'boost', id: k.id, level: k.driftLevel }); }
    k.drift = 0; k.driftT = 0; k.driftLevel = 0;
  }
  k.driftHeld = !!inp.drift;
  let yawRate;
  if (k.drift) {
    const along = k.steer * k.drift;                   // -1 (steer out) .. 1 (steer in)
    yawRate = k.drift * (1.0 + 0.6 * along);   // gentler: 0.4 (steer out) .. 1.6 (steer in)
    k.driftT += dt * (0.75 + 0.55 * Math.max(0, along));
    const lvl = k.driftT >= DRIFT_LEVELS[2] ? 3 : k.driftT >= DRIFT_LEVELS[1] ? 2 : k.driftT >= DRIFT_LEVELS[0] ? 1 : 0;
    if (lvl !== k.driftLevel) { k.driftLevel = lvl; emit(st, { type: 'driftLevel', id: k.id, level: lvl }); }
  } else {
    const sp = Math.abs(k.speed);
    yawRate = k.steer * 2.35 * Math.min(1, sp / 320) * (1 - 0.28 * Math.min(1, sp / VMAX)) * Math.sign(k.speed || 1);
  }
  if (k.glide) yawRate = k.steer * 1.25; else if (k.air && !k.hop) yawRate *= 0.35;
  if (k.spinT > 0) k.visYaw += dt * 14; else if (k.tumbleT > 0) k.visYaw += dt * 9; else k.visYaw = 0;
  k.yaw = wrapA(k.yaw + yawRate * dt);
  // ---- move ----
  let mv = k.yaw - (k.drift ? k.drift * 0.12 : 0);   // a drifting kart slides a little to the outside
  // on ice the kart keeps going the way it was going and only slowly comes round to where it points
  if (k.surf === 'ice' && !k.air && k.mvYaw !== undefined) { k.mvYaw = wrapA(k.mvYaw + wrapA(mv - k.mvYaw) * Math.min(1, dt * 1.5)); mv = k.mvYaw; } else k.mvYaw = mv;
  const cx = Math.cos(mv), cy = Math.sin(mv);
  k.x += cx * k.speed * dt; k.y += cy * k.speed * dt;
  loc2 = T.locate(k.x, k.y, loc.idx);
  // barrier: slide along it, lose speed, cancel the drift
  const lim = T.WL[loc2.idx] - KART_R;
  // a shortcut: through a gap in the barrier onto the dirt track across the hairpin (people only; the CPUs keep to the road)
  if (k.sc < 0 && k.player && T.shortcuts.length && Math.abs(loc2.lat) > lim) k.sc = T.inShortcut(k.x, k.y, KART_R * 0.5);
  if (k.sc >= 0 && Math.abs(loc2.lat) < lim) k.sc = -1;   // back on the road
  let inFoot = false;
  if (k.sc >= 0) {
    const sc = T.shortcuts[k.sc], r = T.scLocal(sc, k.x, k.y);
    inFoot = r.u > -0.05 && r.u < 1.05; k.scU = r.u;
    // a ledge: off its side you fall (back to where the shortcut began)
    if (sc.ledge && !k.air && r.u > sc.ledge[0] && r.u < sc.ledge[1] && Math.abs(r.d) > sc.narrow + KART_R * 0.3) { k.fallT = 1.2; k.fallSc = k.sc; k.glide = false; loseCoins(st, k, 3); emit(st, { type: 'fall', id: k.id }); return; }
    if (inFoot && !(sc.ledge && r.u > sc.ledge[0] && r.u < sc.ledge[1])) {
      // keep within its width (sideways from the nearest piece of it)
      const off = Math.abs(r.d) - (sc.half - KART_R);
      if (off > 0) { const sd = Math.sign(r.d), gx = -Math.sin(r.yaw), gy = Math.cos(r.yaw); k.x -= gx * sd * off; k.y -= gy * sd * off; k.speed *= 0.985; if (k.drift) { k.drift = 0; k.driftT = 0; k.driftLevel = 0; } }
    }
    if (r.u > 0 && r.u < 1) {   // on it: progress runs along the course it skips; boost pad, ramp and gap of a jump
      const vs = sc.s1 + r.u * (sc.s2 - sc.s1), on = (rg) => rg && r.u > rg[0] && r.u < rg[1];
      loc2 = { idx: T.idxAt(vs), s: vs, lat: 9999, z: r.z, yaw: r.yaw, scDash: on(sc.dash) || (sc.pads && sc.pads.some(on)), scRamp: on(sc.ramp), scGap: on(sc.gap), scGlide: on(sc.glide) };
    }
  }
  // the trees in the open ground: bump off them like a wall
  if (T.trees.length && Math.abs(loc2.lat) > ROAD_HALF) for (const tr of T.trees) {
    const dx = k.x - tr.x, dy = k.y - tr.y, d2 = dx * dx + dy * dy, R = tr.r + KART_R; if (d2 > R * R) continue;
    const d = Math.sqrt(d2) || 1, nx = dx / d, ny = dy / d; k.x = tr.x + nx * R; k.y = tr.y + ny * R;
    const into = -(Math.cos(k.yaw) * nx + Math.sin(k.yaw) * ny);
    if (into > 0.1) { const hit = Math.abs(k.speed) * into; k.speed *= 1 - Math.min(0.6, into * 0.9); if (hit > 150) emit(st, { type: 'wall', id: k.id, power: hit }); if (k.drift) { k.drift = 0; k.driftT = 0; k.driftLevel = 0; } }
    loc2 = T.locate(k.x, k.y, loc2.idx);
  }
  if (!inFoot && Math.abs(loc2.lat) > lim) {
    const side = Math.sign(loc2.lat), over = Math.abs(loc2.lat) - lim;
    const tx = T.tan[loc2.idx * 2], ty = T.tan[loc2.idx * 2 + 1];
    const wsc = T.wsAt(loc2.s); k.x -= -ty * side * over * wsc; k.y -= tx * side * over * wsc;
    const rel = wrapA(k.yaw - loc2.yaw);
    const into = Math.sin(rel) * side;                // >0: heading into this wall
    if (into > 0.05) {
      k.yaw = wrapA(loc2.yaw + (Math.abs(rel) > Math.PI / 2 ? Math.PI : 0) - Math.sin(rel) * 0.25 * (Math.abs(rel) > Math.PI / 2 ? -1 : 1));
      const hit = Math.abs(k.speed) * into;
      k.speed *= 1 - Math.min(0.55, into * 0.9);
      if (hit > 150) emit(st, { type: 'wall', id: k.id, power: hit });
      if (k.drift) { k.drift = 0; k.driftT = 0; k.driftLevel = 0; }
    }
    loc2 = T.locate(k.x, k.y, loc2.idx);
  }
  // the island in the middle of a split: like a barrier, from whichever side the kart is on
  const isl = k.sc < 0 ? T.islandAt(loc2.s) : 0;
  if (isl > 0) {
    const wsc = T.wsAt(loc2.s), want = isl + KART_R / wsc;
    if (Math.abs(loc2.lat) < want) {
      const side = Math.sign(k.lat || loc2.lat) || 1, over = want - side * loc2.lat, tx = T.tan[loc2.idx * 2], ty = T.tan[loc2.idx * 2 + 1];
      k.x += -ty * side * over * wsc; k.y += tx * side * over * wsc;
      const rel = wrapA(k.yaw - loc2.yaw), into = -Math.sin(rel) * side;
      if (into > 0.05) {
        k.yaw = wrapA(loc2.yaw + (Math.abs(rel) > Math.PI / 2 ? Math.PI : 0) - Math.sin(rel) * 0.25 * (Math.abs(rel) > Math.PI / 2 ? -1 : 1));
        const hit = Math.abs(k.speed) * into; k.speed *= 1 - Math.min(0.55, into * 0.9);
        if (hit > 150) emit(st, { type: 'wall', id: k.id, power: hit });
        if (k.drift) { k.drift = 0; k.driftT = 0; k.driftLevel = 0; }
      }
      loc2 = T.locate(k.x, k.y, loc2.idx);
    }
  }
  // the surface under it now (a route's own, or the road's)
  k.surf = k.sc >= 0 ? T.shortcuts[k.sc].surface : T.surfaceAt(loc2.s, loc2.lat);
  // the drawbridge leaf: lifted, the road there rises like a ramp, and off its end the kart flies
  if (T.drawbridge && k.sc < 0) {
    const B = T.drawbridge, ang = bridgeAngle(T, st.t), along = loc2.s - B.s0;
    if (along > 0 && along < B.L && ang > 0.01) { loc2 = { ...loc2, z: loc2.z + along * Math.tan(ang) }; k.onLeaf = ang; }
    else if (k.onLeaf && !k.air && along >= B.L && along < B.L + 300) { k.air = true; k.hop = false; k.trick = false; k.vz = k.speed * Math.tan(k.onLeaf) * 0.9; k.z = Math.max(k.z, loc2.z); k.onLeaf = 0; emit(st, { type: 'ramp', id: k.id }); }
    else k.onLeaf = 0;
  }
  // ---- vertical: follow the road, hops and the ramp ----
  const gap = T.inGap(loc2.s) || !!loc2.scGap;
  if (!k.air && gap) { k.air = true; k.vz = 0; k.hop = false; }   // drove off the edge without the glider
  if (!k.air) {
    // over a sharp crest at speed the road drops away faster than the kart can fall: it takes off
    const vc = T.VC[loc2.idx];
    if (k.sc < 0 && !gap && k.speed > 700 && k.speed * k.speed * -vc > GRAV * 1.3) { k.air = true; k.hop = false; k.trick = false; k.vz = k.speed * T.SLOPE[loc2.idx]; k.z = loc2.z; emit(st, { type: 'crest', id: k.id }); }
    else k.z = loc2.z;
  }
  if (!k.air) {
    const G = T.glider;
    if (G) { const d = ((loc2.s - G.s) % L + L) % L; if (d < G.len && k.speed > 250) { k.air = true; k.glide = true; k.hop = false; k.trick = false; k.vz = 620; if (k.drift) { k.drift = 0; k.driftT = 0; k.driftLevel = 0; } emit(st, { type: 'glider', id: k.id }); } }
    if (!k.air && loc2.scGlide && k.speed > 200) { k.air = true; k.glide = true; k.hop = false; k.trick = false; k.vz = 560; if (k.drift) { k.drift = 0; k.driftT = 0; k.driftLevel = 0; } emit(st, { type: 'glider', id: k.id }); }
    if (!k.air && loc2.scRamp && k.speed > 200) { k.air = true; k.vz = 380 + k.speed * 0.1; k.hop = false; k.trick = false; emit(st, { type: 'ramp', id: k.id }); }
    if (!k.air) for (const r of T.ramps) { const d = ((loc2.s - r.s) % L + L) % L; if (d < r.len && k.speed > 300 && Math.abs(loc2.lat - r.lat) < r.half + KART_R * 0.5) { k.air = true; k.vz = 320 + k.speed * 0.14; k.hop = false; k.trick = false; emit(st, { type: 'ramp', id: k.id }); break; } }
  } else {
    k.z += k.vz * dt;
    if (k.glide) {
      // after the launch rises and tops out, the glider sinks towards a line a little above the course below it,
      // so it carries the kart over the gap and lands it just after
      // like Mario Kart's glider: it sinks slowly; over the gap it never sinks below a line a little above the course,
      // so it gets across
      if (k.vz > 0) k.vz -= 900 * dt;
      else {
        let sink = -280;
        if (gap) sink = Math.max(sink, Math.min(0, (loc2.z + 150 - k.z) * 1.6));
        k.vz += (sink - k.vz) * Math.min(1, dt * 3);
      }
    } else k.vz -= GRAV * dt;
    if (!k.hop && inp.trick && !k.trick && !stunned) { k.trick = true; k.trickT = 0.45; k.boostT = Math.max(k.boostT, 0.3);   /* a short burst at the moment of the jump action */ emit(st, { type: 'trick', id: k.id }); emit(st, { type: 'boost', id: k.id, trick: true }); }   /* the jump action boosts right away, mid-air */
    if (gap && k.z < loc2.z - 260) { k.fallT = 1.4; k.fallSc = k.sc; k.glide = false; loseCoins(st, k, 3); emit(st, { type: 'fall', id: k.id }); }
    else if (!gap && k.z <= loc2.z) { k.glide = false; k.z = loc2.z; k.vz = 0; k.air = false; k.trick = false; k.hop = false; }
  }
  }
  // ---- dash panels ----
  if (!k.air && loc2.scDash) { if (k.boostT < 0.9) emit(st, { type: 'boost', id: k.id, panel: true }); k.boostT = Math.max(k.boostT, 1.0); }
  if (!k.air) for (const d of T.dash) { const ds = ((loc2.s - d.s) % L + L) % L; if (ds < d.len && Math.abs(loc2.lat - d.lat) < d.half) { if (k.boostT < 0.9) emit(st, { type: 'boost', id: k.id, panel: true }); k.boostT = Math.max(k.boostT, 1.0); } }
  // ---- progress along the lap (unwrapped) ----
  let ds = loc2.s - k.s; if (ds < -L / 2) ds += L; if (ds > L / 2) ds -= L;
  if (!k.finished) k.prog += ds;
  k.idx = loc2.idx; k.s = loc2.s; k.lat = loc2.lat;
  // an open road ends in a barrier at each end
  if (T.open && (k.s < T.s0 + 60 || k.s > T.sEnd - 60)) {
    const sIn = Math.min(T.sEnd - 60, Math.max(T.s0 + 60, k.s)), p = T.point(sIn, k.lat);
    k.prog += sIn - k.s; k.x = p[0]; k.y = p[1]; k.s = sIn; k.speed *= 0.3;
  }
  // laps (an open road: its sections, a third of the way each)
  const lap = Math.floor(k.prog / (T.open ? L / st.laps : L));
  if (!k.finished && lap > k.lastLap) {
    k.lastLap = lap;
    if (lap >= st.laps) { k.finished = true; k.finishT = st.t; emit(st, { type: 'finish', id: k.id }); }
    else emit(st, { type: 'lap', id: k.id, lap: lap + 1, final: lap + 1 === st.laps });
  }
  k.wheel += k.speed * dt / 8;
  if (!st.guest) stepItems(st, k, inp, dt, stunned);
}

function stepItems(st, k, inp, dt, stunned) {
  if (k.goldT > 0) { k.goldT -= dt; if (k.goldT <= 0 && k.item === 'gold') k.item = null; }
  // ---- items ----
  if (k.rollT > 0) { k.rollT -= dt; if (k.rollT <= 0) { k.item = rollItem(st, k); k.itemCount = k.item === 'dash3' ? 3 : 1; emit(st, { type: 'itemGot', id: k.id, item: k.item }); } }
  else if (k.item && !stunned && k.rocketT <= 0) {
    // pressing: a shell or banana is held out behind the kart (a shield) until the button is let go, then thrown
    // in that button's direction (left click: forward, right click: back); dashes, star and coins go at once
    const dir = inp.itemDir || 1;
    if (inp.itemPress) { if (HOLDABLE.has(k.item)) { k.hold = dir; emit(st, { type: 'hold', id: k.id }); } else useItem(st, k, dir); }
    if (k.hold && (inp.itemRelease || !inp.itemHeld)) { useItem(st, k, inp.itemRelease ? dir : k.hold); k.hold = 0; }   // the release says which way (the other button can switch it)
  }
  if (!k.item) k.hold = 0;
}

// position-weighted item table: the leader gets defence, the back of the pack gets the catch-up items
function rollItem(st, k) {
  // how far back: by place and by distance behind the leader (about 6-7 s behind counts as all the way back)
  const n = st.karts.length, fPlace = (k.place - 1) / Math.max(1, n - 1);
  const lead = st.karts.reduce((m, o) => Math.max(m, o.prog), -Infinity), fDist = Math.min(1, Math.max(0, (lead - k.prog) / 8000));
  const f = k.place === 1 ? 0 : 0.4 * fPlace + 0.6 * fDist;
  const table = f < 0.15 ? [['banana', 45], ['green', 35], ['dash', 20]]
    : f < 0.6 ? [['green', 25], ['red', 22], ['dash', 25], ['banana', 18], ['dash3', 10]]
    : f < 0.75 ? [['dash3', 28], ['star', 22], ['red', 22], ['gold', 10], ['rocket', 10], ['blue', 8], ['thunder', 5], ['dash', 5]]
    : [['dash3', 26], ['star', 26], ['rocket', 24], ['gold', 14], ['red', 12], ['blue', 8], ['thunder', 6]];   // the back of the pack: the strong ones
  if (f < 0.6) table.push(['coin', 14]);
  if (f >= 0.3 && f < 0.6) table.push(['blue', 6], ['gold', 5]);
  // one thunder / blue shell at a time: not while someone holds one (or a blue shell is flying), and not for 30 s after one was used
  const cool = st.cool || (st.cool = {});
  const out = (it) => (cool[it] > st.t) || st.karts.some((o) => o !== k && o.item === it) || (it === 'blue' && st.objs.some((o) => o.type === 'blue'));
  for (let i = table.length - 1; i >= 0; i--) if (COOL[table[i][0]] && out(table[i][0])) table.splice(i, 1);
  let r = st.rng() * table.reduce((a, b) => a + b[1], 0);
  for (const [it, w] of table) { if ((r -= w) < 0) return it; }
  return table[0][0];
}

const HOLDABLE = new Set(['banana', 'green', 'red']);
// dir: +1 forward, -1 back
function useItem(st, k, dir = 1) {
  const it = k.item, cx = Math.cos(k.yaw), cy = Math.sin(k.yaw);
  emit(st, { type: 'itemUse', id: k.id, item: it, dir });
  if (it === 'dash' || it === 'dash3') { k.boostT = Math.max(k.boostT, 1.2); remoteFx(k, { boost: 1.2 }); if (--k.itemCount <= 0) k.item = null; return; }
  if (it === 'star') { k.starT = STAR_T; k.item = null; return; }
  // golden mushroom: as many boosts as you like for 7.5 s from the first one
  if (it === 'gold') { if (!(k.goldT > 0)) k.goldT = 7.5; k.boostT = Math.max(k.boostT, 1.0); remoteFx(k, { boost: 1.0 }); return; }
  if (it === 'coin') { k.coins = Math.min(MAX_COINS, k.coins + 2); k.speed += 80; remoteFx(k, { speed: 80 }); k.item = null; emit(st, { type: 'coin', id: k.id, n: 2 }); return; }
  if (it === 'rocket') { remoteFx(k, { rocket: 1 }); k.rocketT = ROCKET_T; k.rocketFrom = k.place; k.rLat = k.lat; k.spinT = 0; k.tumbleT = 0; k.drift = 0; k.driftT = 0; k.driftLevel = 0; k.item = null; return; }
  if (it === 'thunder') {
    // everyone else: spins, drops the item and shrinks for a while (longer the further ahead they are)
    const n = st.karts.length;
    for (const o of st.karts) {
      if (o === k || o.starT > 0 || o.rocketT > 0 || o.fallT > 0 || o.finished) continue;
      o.shrinkT = 3 + 5 * (1 - (o.place - 1) / Math.max(1, n - 1));
      o.item = null; o.hold = 0; o.rollT = 0; o.itemCount = 0;
      hitKart(st, o, 'spin', k.id);
    }
    (st.cool || (st.cool = {})).thunder = st.t + COOL.thunder;
    emit(st, { type: 'thunder', id: k.id }); k.item = null; return;
  }
  if (it === 'blue') { (st.cool || (st.cool = {})).blue = st.t + COOL.blue; st.objs.push({ id: st.nextObj++, type: 'blue', s: k.s + 40, x: k.x, y: k.y, z: k.z + 40, idx: k.idx, owner: k.id, age: 0 }); k.item = null; return; }
  if (it === 'banana') {
    const b = { id: st.nextObj++, type: 'banana', x: k.x - cx * 62, y: k.y - cy * 62, z: k.z, idx: k.idx, owner: k.id, age: 0 };
    if (k.air) Object.assign(b, { vx: 0, vy: 0, vz: 0, fly: true });   // dropped in the air (a jump, the glider): it falls
    // thrown forward: it arcs ahead of the kart and lands on the road
    if (dir > 0) Object.assign(b, { x: k.x + cx * 50, y: k.y + cy * 50, vx: cx * (Math.max(0, k.speed) + 1400), vy: cy * (Math.max(0, k.speed) + 1400), vz: 620, fly: true });
    st.objs.push(b); k.item = null; return;
  }
  // shells: forward from the nose, or rolled backwards from the tail (a red shell thrown back does not home)
  const yaw = dir > 0 ? k.yaw : k.yaw + Math.PI;
  const o = { id: st.nextObj++, type: it, x: k.x + cx * 50 * dir, y: k.y + cy * 50 * dir, z: k.z, yaw, idx: k.idx, owner: k.id, age: 0, bounces: 0, speed: it === 'red' && dir > 0 ? 1900 : 2050, target: -1 };
  if (it === 'red' && dir > 0) { const ahead = st.karts.find((o2) => o2.place === k.place - 1); o.target = ahead ? ahead.id : -1; }
  st.objs.push(o); k.item = null;
}

function hitKart(st, k, kind, by) {
  if (k.starT > 0 || k.tumbleT > 0 || k.rocketT > 0 || k.netLockT > 0) return false;
  if (k.remote) { k.netLockT = 0.6; remoteFx(k, { hit: kind }); }
  // gliding: the glider folds and the kart drops (into the valley, if it is over it)
  if (k.glide) { k.glide = false; k.air = true; k.hop = false; k.vz = Math.min(k.vz, 0); }
  if (kind === 'spin') { k.spinT = 0.9; k.speed *= 0.35; } else { k.tumbleT = 1.3; if (k.air && !k.hop) k.vz = Math.min(k.vz, 120); else { k.vz = 300; k.air = true; k.hop = true; } }
  k.drift = 0; k.driftT = 0; k.driftLevel = 0; k.boostT = 0;
  if (k.hold) { k.item = null; k.hold = 0; }   // a held item is dropped when you are hit
  loseCoins(st, k, kind === 'spin' ? 2 : 3);
  emit(st, { type: 'hit', id: k.id, kind, by });
  return true;
}

function stepObjects(st, dt) {
  const T = st.track;
  for (const o of st.objs) {
    o.age += dt;
    if (T.open && o.idx !== undefined && (o.idx <= 2 || o.idx >= T.N - 3)) { o.dead = true; continue; }   // off the end of an open road
    if (o.type === 'blue') { stepBlue(st, o, dt); continue; }
    if (o.type === 'banana') {
      if (o.fly) { o.x += o.vx * dt; o.y += o.vy * dt; o.vz -= 1700 * dt; o.z += o.vz * dt; const l = T.locate(o.x, o.y, o.idx); o.idx = l.idx; if (Math.abs(l.lat) > T.WL[l.idx] - 20) { o.vx *= -0.3; o.vy *= -0.3; } if (T.inGap(l.s)) { if (o.z < l.z - 500) o.dead = true; } else if (o.z <= l.z) { o.z = l.z; o.fly = false; } }   // (over the glider's gap there is no ground: it falls away)
      continue;
    }
    // homing: straight at a close target, otherwise along the course towards it
    if (o.type === 'red' && o.target >= 0) {
      const tk = st.karts[o.target];
      let tx, ty;
      if (Math.hypot(tk.x - o.x, tk.y - o.y) < 900) { tx = tk.x; ty = tk.y; }
      else { const loc = T.locate(o.x, o.y, o.idx); const p = T.point(loc.s + 320, tk.lat * 0.5); tx = p[0]; ty = p[1]; }
      const want = Math.atan2(ty - o.y, tx - o.x), d = wrapA(want - o.yaw);
      o.yaw = wrapA(o.yaw + clamp(d, -5 * dt, 5 * dt));
    }
    o.x += Math.cos(o.yaw) * o.speed * dt; o.y += Math.sin(o.yaw) * o.speed * dt;
    const loc = T.locate(o.x, o.y, o.idx); o.idx = loc.idx;
    // a red shell homing in flies after its target, in the air too (off a glider, over the gap)
    if (o.type === 'red' && o.target >= 0) { const tk = st.karts[o.target]; const want = Math.max(T.inGap(loc.s) ? -Infinity : loc.z, tk.air ? tk.z : loc.z); o.z += (want - o.z) * Math.min(1, dt * 5); o.vz = 0; }
    // thrown from the air (a jump, the glider) it falls to the road; over the glider's gap it drops into it
    else if (T.inGap(loc.s) || o.z > loc.z + 1) { o.vz = (o.vz || 0) - 1700 * dt; o.z += o.vz * dt; if (T.inGap(loc.s)) { if (o.z < loc.z - 500) o.dead = true; continue; } if (o.z <= loc.z) { o.z = loc.z; o.vz = 0; } }
    else { o.z = loc.z; o.vz = 0; }
    if (T.trees.length && Math.abs(loc.lat) > ROAD_HALF && T.trees.some((tr) => (o.x - tr.x) ** 2 + (o.y - tr.y) ** 2 < (tr.r + 20) ** 2)) { o.dead = true; continue; }
    const lim = T.WL[loc.idx] - 16;
    if (Math.abs(loc.lat) > lim) {
      const side = Math.sign(loc.lat), over = Math.abs(loc.lat) - lim, tx = T.tan[loc.idx * 2], ty = T.tan[loc.idx * 2 + 1];
      const wsc = T.wsAt(loc.s); o.x -= -ty * side * over * 2 * wsc; o.y -= tx * side * over * 2 * wsc;
      o.yaw = wrapA(2 * loc.yaw - o.yaw); // mirror across the wall
      if (o.type === 'green') o.bounces++;
    }
    // the island of a split: shells bounce off it too
    const ih = T.islandAt(loc.s);
    if (ih > 0 && Math.abs(loc.lat) < ih + 8) {
      const side = Math.sign(loc.lat) || 1, over = ih + 8 - Math.abs(loc.lat), tx = T.tan[loc.idx * 2], ty = T.tan[loc.idx * 2 + 1], wsc = T.wsAt(loc.s);
      o.x += -ty * side * over * 2 * wsc; o.y += tx * side * over * 2 * wsc;
      o.yaw = wrapA(2 * loc.yaw - o.yaw);
      if (o.type === 'green') o.bounces++;
    }
    if (o.age > (o.type === 'red' ? 9 : 7) || o.bounces > 6) o.dead = true;
  }
  // hits: shells and bananas vs karts, shells vs bananas / shells
  for (const o of st.objs) {
    if (o.dead || o.type === 'blue') continue;
    for (const k of st.karts) {
      if (k.finished && !k.player) continue;
      if (o.owner === k.id && o.age < (o.type === 'banana' ? 0.6 : 0.35)) continue;
      const r = o.type === 'banana' ? 40 : 46;
      if (o.fly) continue;
      const moving = o.type !== 'banana' || o.fly;   // a shell, or a banana in the air
      if (Math.hypot(k.x - o.x, k.y - o.y) < r + (k.hold && moving ? 30 : 0) && Math.abs(k.z - o.z) < 60) {
        // an item held out behind the kart blocks a shell from behind (not a banana lying on the road: driving onto
        // it, the kart itself hits it)
        if (moving && k.hold && k.item && (o.x - k.x) * Math.cos(k.yaw) + (o.y - k.y) * Math.sin(k.yaw) < 0) { o.dead = true; k.item = null; k.hold = 0; emit(st, { type: 'block', id: k.id, x: o.x, y: o.y, z: o.z }); break; }
        if (Math.hypot(k.x - o.x, k.y - o.y) >= r) continue;
        o.dead = true; hitKart(st, k, o.type === 'banana' ? 'spin' : 'tumble', o.owner); break; }
    }
  }
  for (let i = 0; i < st.objs.length; i++) for (let j = i + 1; j < st.objs.length; j++) {
    const a = st.objs[i], b = st.objs[j];
    if (a.dead || b.dead || a.type === 'blue' || b.type === 'blue' || (a.type === 'banana' && b.type === 'banana')) continue;
    if (Math.hypot(a.x - b.x, a.y - b.y) < 40) { a.dead = b.dead = true; emit(st, { type: 'clash', x: a.x, y: a.y, z: a.z }); }
  }
  st.objs = st.objs.filter((o) => !o.dead);
}

// the blue shell: flies along the course above the road, then dives onto whoever is 1st and blows up
function stepBlue(st, o, dt) {
  const T = st.track, L = T.length;
  const tk = st.karts.find((q) => q.place === 1);
  if (!tk || o.age > 40) { o.dead = true; return; }
  const ahead = ((tk.s - o.s) % L + L) % L;
  if (o.homing || (ahead < 500 && o.age > 0.4)) {
    o.homing = true;
    const dx = tk.x - o.x, dy = tk.y - o.y, dz = tk.z + 12 - o.z, d = Math.hypot(dx, dy, dz), step = BLUE_V * 1.1 * dt;
    if (d > step + 24) { o.x += dx / d * step; o.y += dy / d * step; o.z += dz / d * step; o.s = tk.s; return; }
    o.dead = true;
    emit(st, { type: 'blueBoom', x: tk.x, y: tk.y, z: tk.z, owner: o.owner });
    for (const q of st.karts) {
      if (Math.hypot(q.x - tk.x, q.y - tk.y) > 230 || Math.abs(q.z - tk.z) > 160) continue;
      if (hitKart(st, q, 'tumble', o.owner) && q === tk) { q.tumbleT = 1.9; q.vz = 520; if (q.fxq) Object.assign(q.fxq[q.fxq.length - 1], { tumbleT: 1.9, vz: 520 }); }
    }
    return;
  }
  o.s += BLUE_V * dt;
  const p = T.point(o.s, 0); o.x = p[0]; o.y = p[1]; o.z += (p[2] + 110 - o.z) * Math.min(1, dt * 4); o.idx = T.idxAt(o.s);
}

// a kart on the rocket: follows the course on its own, drifting back to the middle of the road
function rocketMove(st, k, dt) {
  const T = st.track;
  k.rocketT -= dt;
  k.speed = ROCKET_V; k.air = false; k.glide = false; k.hop = false; k.vz = 0; k.trick = false;
  k.drift = 0; k.driftT = 0; k.driftLevel = 0; k.spinT = 0; k.tumbleT = 0; k.steer *= 0.9;
  // (round a split's island, on the side it is already on)
  const isl = Math.max(T.islandAt(k.s), T.islandAt(k.s + 600), T.islandAt(k.s + 1200)), rWant = isl > 0 ? (Math.sign(k.rLat || k.lat) || 1) * (isl + 140) : 0;
  k.rLat += (rWant - k.rLat) * Math.min(1, dt * (isl > 0 ? 4 : 1.5));
  let loc2;
  if (k.sc >= 0) {
    // on a shortcut: on along it (over its gaps too) and out onto the road at its far end
    const sc = T.shortcuts[k.sc], r = T.scLocal(sc, k.x, k.y), u = Math.min(1, Math.max(0, r.u) + ROCKET_V * dt / sc.len), q = T.scPoint(sc, u);
    k.x = q[0]; k.y = q[1]; k.z = q[2];
    const vs = sc.s1 + u * (sc.s2 - sc.s1);
    loc2 = { idx: T.idxAt(vs), s: vs, lat: 9999, z: q[2], yaw: q[3] };
    if (u >= 1) { k.sc = -1; loc2 = T.locate(k.x, k.y, T.idxAt(sc.s2)); k.rLat = loc2.lat; }
  } else {
    const p = T.point(k.s + ROCKET_V * dt, k.rLat);
    k.x = p[0]; k.y = p[1]; k.z = p[2];
    loc2 = T.locate(k.x, k.y, k.idx);
  }
  k.yaw = wrapA(k.yaw + wrapA(loc2.yaw - k.yaw) * Math.min(1, dt * 8));
  const n = st.karts.length;
  if (ROCKET_T - k.rocketT > 1.5 && (k.place === 1 || (k.rocketFrom || k.place) - k.place >= Math.ceil(n / 3))) k.rocketT = Math.min(k.rocketT, 0);   // passed a third of the field, or in front: done
  if (k.rocketT <= 0 && ((T.glider && loc2.s > T.glider.s - 200 && loc2.s < T.glider.gapTo + 150) || k.sc >= 0)) k.rocketT = 0.02;   // never let go over the gap, or part way along a shortcut
  if (k.rocketT <= 0) { k.rocketT = 0; k.speed = VMAX; k.boostT = Math.max(k.boostT, 0.5); }
  return loc2;
}

// a boulder rolling down the climb flattens whoever it meets (stars and rockets are fine)
function stepBoulders(st) {
  const T = st.track; if (!T.hazards.length) return;
  for (const b of bouldersAt(T, st.t)) for (const k of st.karts) {
    if (k.fallT > 0 || k.puppet || b.age < 0.6) continue;   // (it appears first: no hit as it comes in)
    if (Math.hypot(k.x - b.x, k.y - b.y) < b.h.R + KART_R - 8 && Math.abs(k.z + 20 - b.z) < 110 + (b.h.kind === 'car' ? 40 : 0)) hitKart(st, k, b.h.hit, -1);
  }
}

// the train knocks over whoever is on the crossing as it goes through
function stepTrain(st) {
  const T = st.track, R = T.train; if (!R) return;
  const tr = trainAt(T, st.t); if (!tr || tr.u === null) return;
  for (const k of st.karts) {
    if (k.fallT > 0 || k.puppet) continue;
    const along = (k.x - R.x) * R.tx + (k.y - R.y) * R.ty, across = (k.x - R.x) * R.ax + (k.y - R.y) * R.ay;
    if (Math.abs(along) < R.half + KART_R && Math.abs(across - tr.u) < R.len / 2 + KART_R && k.z < R.z + 200) hitKart(st, k, 'tumble', -1);
  }
}

function loseCoins(st, k, n) { const lost = Math.min(n, k.coins); if (lost) { k.coins -= lost; emit(st, { type: 'coinLose', id: k.id, n: lost, x: k.x, y: k.y, z: k.z }); } }

// coins on the road: +1 each (up to 10), a little push, back after 6 s
function stepCoins(st, dt) {
  for (const c of st.coins) {
    if (c.downT > 0) { c.downT -= dt; continue; }
    for (const k of st.karts) {
      if (k.fallT > 0 || Math.hypot(k.x - c.x, k.y - c.y) > 42 || Math.abs(k.z - c.z) > 70) continue;
      c.downT = 6;
      if (k.coins < MAX_COINS) k.coins++;
      k.speed += 45;
      emit(st, { type: 'coin', id: k.id, n: 1, x: c.x, y: c.y, z: c.z });
      break;
    }
  }
}

function stepBoxes(st, dt) {
  for (const b of st.boxes) {
    if (b.downT > 0) { b.downT -= dt; continue; }
    for (const k of st.karts) {
      if (Math.hypot(k.x - b.x, k.y - b.y) < 52 && k.z - b.z < 150 && b.z - k.z < 80) {   // (a hop over a bump still takes it)
        b.downT = 1.0; emit(st, { type: 'box', id: k.id, x: b.x, y: b.y, z: b.z });
        if (!k.item && k.rollT <= 0 && !k.finished) { k.rollT = 1.0; emit(st, { type: 'roll', id: k.id }); }
        break;
      }
    }
  }
}

function collideKarts(st) {
  const K = st.karts;
  for (let i = 0; i < K.length; i++) for (let j = i + 1; j < K.length; j++) {
    const a = K[i], b = K[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d >= KART_R * 2 || d < 1e-3 || Math.abs(a.z - b.z) > 50) continue;
    const push = (KART_R * 2 - d) / 2, nx = dx / d, ny = dy / d;
    a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
    const ia = a.starT > 0 || a.rocketT > 0, ib = b.starT > 0 || b.rocketT > 0;
    if (ia && !ib) hitKart(st, b, 'tumble', a.id);
    else if (ib && !ia) hitKart(st, a, 'tumble', b.id);
    else if (a.shrinkT > 0 && b.shrinkT <= 0) hitKart(st, a, 'spin', b.id);   // a shrunk kart gets run over
    else if (b.shrinkT > 0 && a.shrinkT <= 0) hitKart(st, b, 'spin', a.id);
    else { a.speed *= 0.985; b.speed *= 0.985; st.events.push({ type: 'bump', a: a.id, b: b.id }); }
  }
}

// ---- CPU drivers ----
function cpuInput(st, k, dt) {
  const T = st.track, L = T.length;
  const me = st.karts.find((o) => o.player);
  // gentle rubber band towards the player
  k.rubber = 1;
  if (me) { const gap = k.prog - me.prog; k.rubber = gap > 1800 ? 0.95 : gap < -1800 ? 1.07 : 1; }
  if (k.finished) k.rubber = 0.8;
  k.laneT += dt; if (k.laneT > 6) { k.laneT = 0; k.lane = (st.rng() * 2 - 1) * 150; }
  const look = 260 + Math.max(0, k.speed) * 0.42;
  const kAhead = T.curvAhead(k.s + 80, look + 200);
  // racing line: hug the inside of the next corner, keep the personal lane on straights
  let line = clamp(k.lane * (1 - Math.min(1, Math.abs(kAhead) * 500)) + clamp(kAhead * 70000, -230, 230), -270, 270);
  // dodge bananas lying on the line ahead
  for (const o of st.objs) if (o.type === 'banana') {
    const lo = T.locate(o.x, o.y, o.idx); let ahead = lo.s - k.s; if (ahead < 0) ahead += L;
    if (ahead > 40 && ahead < 650 && Math.abs(lo.lat - line) < 90) line = lo.lat + (lo.lat > 0 ? -150 : 150);
  }
  // and the boulders coming down the climb
  if (T.hazards.length) for (const b of bouldersAt(T, st.t)) { let ahead = b.s - k.s; if (ahead < 0) ahead += L; if (ahead > 0 && ahead < (b.h.down ? 2400 : 1500) && Math.abs(b.lat - line) < 190) line = b.lat + (b.lat > 0 ? -250 : 250); }
  // a split: keep to one side of the island (the side it is on, or its own lane's side before it)
  const ihA = Math.max(T.islandAt(k.s + look), T.islandAt(k.s + look * 0.5), T.islandAt(k.s));
  if (ihA > 0) { const sd = T.islandAt(k.s) > 0 ? (Math.sign(k.lat) || 1) : (Math.sign(k.lane) || 1); line = sd * Math.max(ihA + 80, Math.min(260, line * sd)); }
  const p = T.point(k.s + look, line);
  const want = Math.atan2(p[1] - k.y, p[0] - k.x), d = wrapA(want - k.yaw);
  const steer = clamp(d * 2.6, -1, 1);
  // corner speed: slow for hairpins only
  const kMax = Math.abs(T.curvAhead(k.s, 900));
  const vCorner = kMax > 1e-4 ? Math.sqrt(2500 / kMax) : 1e9;
  let brake = k.speed > vCorner + 60;
  // wait at the railway crossing while it is closed
  if (T.train) { const tr = trainAt(T, st.t + 0.6); let ahead = T.train.s - k.s; if (!T.open && ahead < -L / 2) ahead += L; if (tr && tr.closed && ahead > 120 && ahead < 120 + k.speed * 0.75) brake = true; }
  // a "drift" through long bends: a mini-turbo on the exit
  if (Math.abs(T.curv[k.idx]) > 1 / 1100 && k.speed > 500) k.cornerT += dt; else { if (k.cornerT > 1.2 && k.mood > 0.25) k.boostT = Math.max(k.boostT, k.cornerT > 2.2 ? 0.9 : 0.55); k.cornerT = 0; }
  // items
  let item = false, dir = 1;
  if (k.item && k.rollT <= 0) {
    k.itemWait -= dt;
    if (k.itemWait <= 0) {
      const it = k.item;
      if (it === 'dash' || it === 'dash3' || it === 'gold') item = Math.abs(kAhead) < 1 / 2500;
      else if (it === 'star' || it === 'red' || it === 'coin' || it === 'blue' || it === 'thunder' || it === 'rocket') item = true;
      else if (it === 'banana') { item = st.karts.some((o) => o !== k && o.prog < k.prog && k.prog - o.prog < 500) || k.itemWait < -6; dir = -1; }
      else if (it === 'green') {
        item = st.karts.some((o) => { if (o === k || o.prog <= k.prog || o.prog - k.prog > 1300) return false; const a = Math.atan2(o.y - k.y, o.x - k.x); return Math.abs(wrapA(a - k.yaw)) < 0.12; });
        if (!item && st.karts.some((o) => o !== k && o.prog < k.prog && k.prog - o.prog < 450)) { item = true; dir = -1; }
        if (!item && k.itemWait < -8) item = true;
      }
      if (item) k.itemWait = 0.8 + st.rng() * 2.5;
    }
  }
  return { throttle: !brake, brake, steer, drift: false, itemPress: item, itemRelease: item, itemHeld: false, itemDir: dir, trick: k.air && !k.hop && st.rng() < 0.05 };
}

export function raceTimeText(t) { if (!(t >= 0)) return '-:--.---'; const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}`; }
