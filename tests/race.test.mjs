// Kart race (client/race/): the course geometry and whole races run headless.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrack, COURSES, WALL } from '../client/race/track.js';
import { createRace, stepRace, LAPS } from '../client/race/sim.js';

const T = buildTrack(COURSES.seaside);
const field = (player) => Array.from({ length: 8 }, (_, i) => ({ name: 'K' + i, color: i, player: player && i === 5 }));
function run(st, input, maxT = 240) { const ev = {}; for (let i = 0; i < maxT * 120 && !st.over; i++) { stepRace(st, 1 / 120, typeof input === 'function' ? input(st) : input); for (const e of st.events) ev[e.type] = (ev[e.type] || 0) + 1; st.events.length = 0; } return ev; }

test('course: a closed loop of sensible length that only meets itself at a bridge', () => {
  assert.ok(T.length > 25000 && T.length < 45000, 'lap length ' + T.length);
  // parts of the course more than 3000 apart along the lap stay two barrier widths apart
  for (let i = 0; i < T.N; i += 8) for (let j = 0; j < T.N; j += 8) {
    const along = Math.min(Math.abs(i - j), T.N - Math.abs(i - j)) * T.step;
    if (along < 3000) continue;
    const d = Math.hypot(T.pos[i * 3] - T.pos[j * 3], T.pos[i * 3 + 1] - T.pos[j * 3 + 1]);
    // ...unless one passes over the other on a bridge, with room for a kart underneath
    if (d <= WALL * 2 + 200) assert.ok(Math.abs(T.pos[i * 3 + 2] - T.pos[j * 3 + 2]) > 300 && (T.bridge[i] || T.bridge[j]), `samples ${i} and ${j} only ${Math.round(d)} apart`);
  }
  // locate() round-trips a point at a lateral offset
  const p = T.point(5000, 200), l = T.locate(p[0], p[1]);
  assert.ok(Math.abs(l.s - 5000) < 2 && Math.abs(l.lat - 200) < 2);
});

test('race: 8 CPU karts all finish 3 laps, places 1..8, items, glider jumps and coins happen', () => {
  const st = createRace(T, field(false), { skill: 'normal', seed: 99 });
  const ev = run(st, null);
  assert.ok(st.over, 'race over');
  assert.ok(st.karts.every((k) => k.finished), 'everyone finished');
  assert.deepEqual([...st.karts.map((k) => k.place)].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  const times = st.karts.map((k) => k.finishT).sort((a, b) => a - b);
  assert.ok(times[0] > LAPS * 22 && times[7] < LAPS * 60, 'finish times ' + times.map((t) => t.toFixed(1)));
  assert.ok(ev.itemUse > 10 && ev.box > 10 && ev.boost > 10 && ev.ramp >= 8, JSON.stringify(ev));
  // every kart flies the glider jump each lap (unless knocked off it), and coins get picked up
  assert.ok(ev.glider >= 20 && (ev.fall || 0) <= 4, 'glider ' + ev.glider + ' falls ' + ev.fall);
  assert.ok(ev.coin > 40 && st.karts.some((k) => k.coins === 10), 'coins ' + ev.coin);
  for (const k of st.karts) assert.ok(Number.isFinite(k.x) && Number.isFinite(k.y) && Number.isFinite(k.z));
});

test('player: a held drift through a bend charges a mini-turbo; no throttle means no progress', () => {
  const st = createRace(T, field(true), { seed: 3 });
  run(st, { throttle: false }, 8);
  assert.ok(st.karts[5].prog < 0, 'stays behind the line without throttle');
  // full throttle for a while, then hold a left drift until the blue spark, and let go
  const st2 = createRace(T, field(true), { seed: 3 });
  run(st2, { throttle: true }, 3.2);   // up to speed, still on the start straight
  const levels = []; let boosts = 0;
  for (let i = 0; i < 400 && st2.karts[5].driftLevel < 1; i++) { stepRace(st2, 1 / 120, { throttle: true, steer: 0.6, drift: true }); for (const e of st2.events) if (e.type === 'driftLevel' && e.id === 5) levels.push(e.level); st2.events.length = 0; }
  stepRace(st2, 1 / 120, { throttle: true, steer: 0, drift: false });
  for (const e of st2.events) if (e.type === 'boost' && e.id === 5) boosts++;
  assert.ok(levels.includes(1), 'drift reached the blue spark: ' + levels);
  assert.equal(boosts, 1, 'releasing the drift fires the mini-turbo');
  assert.ok(st2.karts[5].boostT > 0.5);
});

test('glider gap: a kart that drives off the cliff slowly falls and is put back past the gap', () => {
  const st = createRace(T, field(true), { seed: 5 });
  const k = st.karts[5], G = T.glider;
  const p = T.point(G.gapFrom - 40, 0), l = T.locate(p[0], p[1]);
  Object.assign(k, { x: p[0], y: p[1], z: l.z, idx: l.idx, s: l.s, yaw: l.yaw, speed: 200, prog: l.s });
  st.t = 1;
  const seen = [];
  for (let i = 0; i < 120 * 4; i++) { stepRace(st, 1 / 120, { throttle: false }); for (const e of st.events) if (e.id === 5) seen.push(e.type); st.events.length = 0; }
  assert.ok(seen.includes('fall') && seen.includes('respawn'), seen.join(','));
  assert.ok(k.s > G.gapTo && !T.inGap(k.s), 'back on the road after the gap');
});

test('items: left click throws forward, right click backward, holding keeps the item behind as a shield', () => {
  const st = createRace(T, [{ name: 'P', color: 0, player: true }], { seed: 11 });
  st.t = 1; const k = st.karts[0];
  const step = (inp) => { stepRace(st, 1 / 120, { throttle: true, ...inp }); };
  // green shell, right click: it rolls backwards
  k.item = 'green'; k.itemCount = 1;
  step({ itemPress: true, itemHeld: true, itemDir: -1 }); step({ itemHeld: true, itemDir: -1 });
  assert.equal(k.hold, -1, 'held out behind while the button is down'); assert.equal(st.objs.length, 0);
  step({ itemRelease: true, itemDir: -1 });
  const sh = st.objs.find((o) => o.owner === 0 && o.type === 'green');
  assert.ok(sh, 'thrown on release');
  assert.ok(Math.cos(sh.yaw - k.yaw) < -0.9, 'heading backwards');
  // banana, left click: lobbed forward, lands ahead of the kart
  st.objs.length = 0; k.item = 'banana';
  step({ itemPress: true, itemRelease: true, itemDir: 1 });
  for (let i = 0; i < 120; i++) step({ throttle: false, brake: true });
  const b = st.objs.find((o) => o.type === 'banana');
  assert.ok(b && !b.fly, 'banana landed');
  assert.ok((b.x - k.x) * Math.cos(k.yaw) + (b.y - k.y) * Math.sin(k.yaw) > 150, 'in front of the kart');
  // a held banana blocks a shell coming from behind
  st.objs.length = 0; k.item = 'banana'; k.hold = 0;
  step({ itemPress: true, itemHeld: true, itemDir: 1 });
  const cx = Math.cos(k.yaw), cy = Math.sin(k.yaw);
  st.objs.push({ id: 999, type: 'green', x: k.x - cx * 140, y: k.y - cy * 140, z: k.z, yaw: k.yaw, idx: k.idx, owner: 0, age: 1, bounces: 0, speed: 2050, target: -1 });
  const seen = [];
  for (let i = 0; i < 30; i++) { step({ itemHeld: true, itemDir: 1 }); for (const e of st.events) if (e.id === 0) seen.push(e.type); st.events.length = 0; }
  assert.ok(seen.includes('block') && !seen.includes('hit'), seen.join(','));
  assert.equal(k.item, null);
});

test('items: holding behind with right click, a left click throws it forward instead', () => {
  const st = createRace(T, [{ name: 'P', color: 0, player: true }], { seed: 12 });
  st.t = 1; const k = st.karts[0];
  k.item = 'green'; k.itemCount = 1;
  stepRace(st, 1 / 120, { throttle: true, itemPress: true, itemHeld: true, itemDir: -1 });
  assert.equal(k.hold, -1);
  stepRace(st, 1 / 120, { throttle: true, itemRelease: true, itemDir: 1 });   // what race.js sends for a left click while holding with right
  const sh = st.objs.find((o) => o.owner === 0);
  assert.ok(sh && Math.cos(sh.yaw - k.yaw) > 0.9, 'thrown forward');
});

test('every course: a clean loop, and 8 CPUs finish it with the glider jump working', () => {
  for (const id of Object.keys(COURSES)) {
    const C = buildTrack(COURSES[id]);
    for (let i = 0; i < C.N; i += 8) for (let j = 0; j < C.N; j += 8) {
      const along = Math.min(Math.abs(i - j), C.N - Math.abs(i - j)) * C.step;
      if (along < 3000) continue;
      if (Math.hypot(C.pos[i * 3] - C.pos[j * 3], C.pos[i * 3 + 1] - C.pos[j * 3 + 1]) <= WALL * 2 + 200) assert.ok(Math.abs(C.pos[i * 3 + 2] - C.pos[j * 3 + 2]) > 300 && (C.bridge[i] || C.bridge[j]), id + ': parts too close');
    }
    let minR = Infinity; for (let i = 0; i < C.N; i++) minR = Math.min(minR, 1 / Math.max(1e-9, Math.abs(C.curv[i])));
    assert.ok(minR > WALL, `${id}: a bend tighter than the barrier (${Math.round(minR)})`);
    const st = createRace(C, field(false), { seed: 21 });
    const ev = run(st, null);
    assert.ok(st.over && st.karts.every((k) => k.finished), id + ': everyone finished');
    if (C.glider) assert.ok(ev.glider >= 20 && (ev.fall || 0) <= 4, `${id}: glider ${ev.glider} falls ${ev.fall}`);
    else assert.ok(!ev.fall, `${id}: nobody falls`);
  }
});

test('controls: SHIFT drifts, SPACE jumps on the ground and does the jump action off a ramp', () => {
  const st = createRace(T, [{ name: 'P', color: 0, player: true }], { seed: 4 });
  st.t = 1; const k = st.karts[0];
  for (let i = 0; i < 240; i++) stepRace(st, 1 / 120, { throttle: true });
  stepRace(st, 1 / 120, { throttle: true, jump: true });
  assert.ok(k.air && k.hop && !k.drift, 'a small jump, no drift');
  for (let i = 0; i < 60; i++) stepRace(st, 1 / 120, { throttle: true });
  // off a ramp: SPACE in the air is the jump action, and it boosts right away, still mid-air
  k.air = true; k.hop = false; k.vz = 500; k.z += 2; st.events.length = 0;
  stepRace(st, 1 / 120, { throttle: true, jump: true, trick: true });
  assert.ok(k.air && k.boostT > 0.2, 'boosting while still in the air');
  assert.ok(st.events.some(e => e.type === 'boost' && e.trick));
});

test('items: rocket drives itself (even over the glider gap), thunder shrinks everyone else, the blue shell hits the leader', () => {
  const use = { throttle: true, itemPress: true, itemRelease: true, itemDir: 1 };
  // rocket on every course: it carries the kart a long way and never drops it
  for (const name of Object.keys(COURSES)) {
    const C = buildTrack(COURSES[name]);
    const st = createRace(C, [{ name: 'P', color: 0, player: true }], { seed: 3 }); st.t = 0.5;
    const k = st.karts[0]; let falls = 0;
    for (let lap = 0; lap < 6; lap++) {
      k.item = 'rocket'; k.itemCount = 1; k.rollT = 0;
      const p0 = k.prog; stepRace(st, 1 / 120, use);
      assert.ok(k.rocketT > 0, name);
      for (let i = 0; i < 6.5 * 120; i++) { stepRace(st, 1 / 120, { throttle: true }); for (const e of st.events) if (e.type === 'fall') falls++; st.events.length = 0; }
      assert.ok(k.rocketT === 0 && k.prog - p0 > 9000, `${name}: rocket moved ${Math.round(k.prog - p0)}`);
    }
    assert.equal(falls, 0, name + ': no falls on the rocket');
  }
  // thunder
  const st = createRace(T, field(true), { seed: 8 });
  run(st, { throttle: true }, 12);
  const me = st.karts[5]; me.item = 'thunder'; me.rollT = 0; st.karts[0].item = 'green';
  stepRace(st, 1 / 120, use);
  for (const o of st.karts) if (o !== me && o.starT <= 0) { assert.ok(o.shrinkT > 2.5 && !o.item, 'shrunk ' + o.id); }
  assert.ok(me.shrinkT <= 0);
  // blue shell: thrown from the back, it reaches whoever leads and blows them up
  const st2 = createRace(T, field(true), { seed: 9 });
  run(st2, { throttle: true }, 15);
  const last = st2.karts.find((q) => q.place === 8); last.item = 'blue'; last.rollT = 0; last.itemWait = 0;
  if (last.player) stepRace(st2, 1 / 120, use);
  let boom = null;
  for (let i = 0; i < 40 * 120 && !boom; i++) { const leader = st2.karts.find((q) => q.place === 1); stepRace(st2, 1 / 120, { throttle: true }); for (const e of st2.events) if (e.type === 'blueBoom') boom = { e, leader }; st2.events.length = 0; }
  assert.ok(boom, 'the blue shell exploded');
  assert.ok(Math.hypot(boom.e.x - boom.leader.x, boom.e.y - boom.leader.y) < 300);
});

test('race: it ends as soon as the player finishes, without waiting for the CPUs', () => {
  const st = createRace(T, field(true), { seed: 5 });
  const me = st.karts[5];
  for (let i = 0; i < 400 * 120 && !st.over; i++) { stepRace(st, 1 / 120, null); st.events.length = 0; }
  assert.ok(st.over && me.finished && st.overT === me.finishT);
});

test('items: only one thunder at a time; the back of the pack gets strong items', () => {
  const st = createRace(T, field(false), { seed: 13 });
  run(st, null, 10);
  const last = st.karts.find((k) => k.place === 8), other = st.karts.find((k) => k.place === 1);
  const roll = (k) => { k.item = null; k.rollT = 1 / 240; stepRace(st, 1 / 120, null); const it = k.item; st.events.length = 0; return it; };
  const got = {};
  other.item = 'thunder';
  for (let i = 0; i < 400; i++) { const it = roll(last); got[it] = (got[it] || 0) + 1; other.item = 'thunder'; }
  assert.ok(!got.thunder, 'no thunder while someone holds one');
  const strong = (got.star || 0) + (got.rocket || 0) + (got.dash3 || 0) + (got.blue || 0);
  assert.ok(strong > 400 * 0.6, JSON.stringify(got));
  assert.ok(!got.green && !got.banana, JSON.stringify(got));
});

test('mountain: the shortcut across the hairpin works for a person and skips course; boulders roll down the climb', async () => {
  const { bouldersAt } = await import('../client/race/track.js');
  const C = buildTrack(COURSES.mountain), sc = C.shortcuts[0];
  const st = createRace(C, [{ name: 'P', color: 0, player: true }], { seed: 2 }); st.t = 1;
  const k = st.karts[0];
  // on the first stretch, just before the gap, pointing into the shortcut
  const p = C.point(sc.s1, sc.side1 * 200), l = C.locate(p[0], p[1]);
  Object.assign(k, { x: p[0], y: p[1], z: p[2], idx: l.idx, s: l.s, lat: l.lat, yaw: sc.yaw, speed: 700, prog: l.s });
  const p0 = k.prog; let wasIn = false;
  for (let i = 0; i < 6 * 120; i++) {
    // steer along the shortcut, then onto the second stretch
    const tgt = k.sc >= 0 || !wasIn ? [sc.b[0] + sc.ux * 400, sc.b[1] + sc.uy * 400] : C.point(k.s + 600, 0);
    const d = Math.atan2(tgt[1] - k.y, tgt[0] - k.x) - k.yaw, steer = Math.max(-1, Math.min(1, Math.atan2(Math.sin(d), Math.cos(d)) * 3));
    stepRace(st, 1 / 120, { throttle: true, steer }); st.events.length = 0;
    if (k.sc >= 0) wasIn = true;
    if (wasIn && k.sc < 0 && Math.abs(k.s - sc.s2) < 800) break;
  }
  assert.ok(wasIn, 'went into the shortcut');
  assert.ok(k.sc < 0 && Math.abs(k.s - sc.s2) < 800, 'came out on the second stretch: s ' + Math.round(k.s) + ' vs ' + Math.round(sc.s2));
  assert.ok(k.prog - p0 > (sc.s2 - sc.s1) * 0.8, 'progress counted');
  // CPUs never go in
  const st2 = createRace(C, field(false), { seed: 4 });
  let cpuIn = false; for (let i = 0; i < 120 * 120; i++) { stepRace(st2, 1 / 120, null); st2.events.length = 0; if (st2.karts.some((q) => q.sc >= 0)) cpuIn = true; }
  assert.ok(!cpuIn);
  // boulders: a few at a time on the climb
  const n = bouldersAt(C, 5).length; assert.ok(n >= 2 && n <= 5, 'boulders ' + n);
});
