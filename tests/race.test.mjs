// Kart race (client/race/): the course geometry and whole races run headless.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrack, COURSES, WALL } from '../client/race/track.js';
import { createRace, stepRace, LAPS } from '../client/race/sim.js';

const T = buildTrack(COURSES.seaside);
const field = (player) => Array.from({ length: 8 }, (_, i) => ({ name: 'K' + i, color: i, player: player && i === 5 }));
function run(st, input, maxT = 240) { const ev = {}; for (let i = 0; i < maxT * 120 && !st.over; i++) { stepRace(st, 1 / 120, typeof input === 'function' ? input(st) : input); for (const e of st.events) ev[e.type] = (ev[e.type] || 0) + 1; st.events.length = 0; } return ev; }

test('course: a closed loop of sensible length that never comes near itself', () => {
  assert.ok(T.length > 25000 && T.length < 45000, 'lap length ' + T.length);
  // parts of the course more than 3000 apart along the lap stay two barrier widths apart
  for (let i = 0; i < T.N; i += 8) for (let j = 0; j < T.N; j += 8) {
    const along = Math.min(Math.abs(i - j), T.N - Math.abs(i - j)) * T.step;
    if (along < 3000) continue;
    const d = Math.hypot(T.pos[i * 3] - T.pos[j * 3], T.pos[i * 3 + 1] - T.pos[j * 3 + 1]);
    assert.ok(d > WALL * 2 + 200, `samples ${i} and ${j} only ${Math.round(d)} apart`);
  }
  // locate() round-trips a point at a lateral offset
  const p = T.point(5000, 200), l = T.locate(p[0], p[1]);
  assert.ok(Math.abs(l.s - 5000) < 2 && Math.abs(l.lat - 200) < 2);
});

test('race: 8 CPU karts all finish 3 laps, places 1..8, items and drifts happen', () => {
  const st = createRace(T, field(false), { skill: 'normal', seed: 99 });
  const ev = run(st, null);
  assert.ok(st.over, 'race over');
  assert.ok(st.karts.every((k) => k.finished), 'everyone finished');
  assert.deepEqual([...st.karts.map((k) => k.place)].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  const times = st.karts.map((k) => k.finishT).sort((a, b) => a - b);
  assert.ok(times[0] > LAPS * 22 && times[7] < LAPS * 60, 'finish times ' + times.map((t) => t.toFixed(1)));
  assert.ok(ev.itemUse > 10 && ev.box > 10 && ev.boost > 10 && ev.ramp >= 8, JSON.stringify(ev));
  for (const k of st.karts) assert.ok(Number.isFinite(k.x) && Number.isFinite(k.y) && Number.isFinite(k.z));
});

test('player: a held drift through a bend charges a mini-turbo; no throttle means no progress', () => {
  const st = createRace(T, field(true), { seed: 3 });
  run(st, { throttle: false }, 8);
  assert.ok(st.karts[5].prog < 0, 'stays behind the line without throttle');
  // full throttle for a while, then hold a left drift until the blue spark, and let go
  const st2 = createRace(T, field(true), { seed: 3 });
  run(st2, { throttle: true }, 6);
  const levels = []; let boosts = 0;
  for (let i = 0; i < 400 && st2.karts[5].driftLevel < 1; i++) { stepRace(st2, 1 / 120, { throttle: true, steer: 0.6, drift: true }); for (const e of st2.events) if (e.type === 'driftLevel' && e.id === 5) levels.push(e.level); st2.events.length = 0; }
  stepRace(st2, 1 / 120, { throttle: true, steer: 0, drift: false });
  for (const e of st2.events) if (e.type === 'boost' && e.id === 5) boosts++;
  assert.ok(levels.includes(1), 'drift reached the blue spark: ' + levels);
  assert.equal(boosts, 1, 'releasing the drift fires the mini-turbo');
  assert.ok(st2.karts[5].boostT > 0.5);
});
