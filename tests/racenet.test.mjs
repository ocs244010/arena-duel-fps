// Kart race with friends: a host and a guest exchanging updates in one process (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrack, COURSES } from '../client/race/track.js';
import { createRace, stepRace } from '../client/race/sim.js';
import { hostSnapshot, forGuest, applySnapshot, guestUpdate, applyGuestUpdate, makeGrid } from '../client/race/racenet.js';

function pair(courseId, seed) {
  const T = buildTrack(COURSES[courseId]);
  const { racers, slots } = makeGrid([{ name: 'H', color: 1 }, { name: 'G', color: 2 }], [3, 4, 5, 6, 7, 8]);
  const host = createRace(T, racers.map((r, i) => ({ ...r, player: i === slots[0] })), { seed });
  host.karts[slots[1]].remote = true;
  const guest = createRace(T, racers.map((r, i) => ({ ...r, player: i === slots[1] })), { seed });
  guest.guest = true; guest.karts.forEach((k, i) => { if (i !== slots[1]) k.puppet = true; });
  return { T, host, guest, hs: slots[0], gs: slots[1] };
}
function tick(P, n, hostInput = null, guestItems = {}) {
  let hev = [];
  for (let i = 0; i < n; i++) {
    stepRace(P.host, 1 / 120, typeof hostInput === 'function' ? hostInput(i) : hostInput);
    stepRace(P.guest, 1 / 120, null);
    hev.push(...P.host.events); P.host.events.length = 0;
    if (i % 4 === 3) {
      applySnapshot(P.guest, forGuest(hostSnapshot(P.host, hev), P.host, P.gs), P.gs); hev = [];
      applyGuestUpdate(P.host, P.gs, guestUpdate(P.guest, P.gs, guestItems));
    }
    P.guest.events.length = 0;
  }
}

test('online race: host and guest both finish, places and the end agree', () => {
  const P = pair('seaside', 7);
  for (let s = 0; s < 400 && !(P.host.over && P.guest.over); s++) tick(P, 120);
  assert.ok(P.host.over && P.guest.over, 'race over on both');
  const hk = P.host.karts[P.gs], gk = P.guest.karts[P.gs];
  assert.ok(gk.finished && hk.finished, 'the guest finished, and the host saw it');
  assert.ok(Math.abs(hk.finishT - gk.finishT) < 0.05);
  assert.deepEqual(P.guest.karts.map((k) => k.place), P.host.karts.map((k) => k.place));
  // the guest drew the host where the host is
  const a = P.host.karts[P.hs], b = P.guest.karts[P.hs];
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 300, 'puppet close to the real kart');
});

test('online race: the host\'s thunder reaches the guest; the guest\'s items work on the host', () => {
  const P = pair('desert', 11);
  tick(P, 12 * 120);
  const h = P.host.karts[P.hs], g = P.guest.karts[P.gs];
  h.item = 'thunder'; h.rollT = 0;
  tick(P, 8, (i) => (i === 0 ? { throttle: true, itemPress: true, itemRelease: true, itemDir: 1 } : { throttle: true }));
  assert.ok(g.shrinkT > 2 && (g.spinT > 0 || g.tumbleT > 0 || g.starT > 0), 'the guest spun and shrank on its own computer');
  tick(P, 3 * 120);
  // the guest throws a mushroom: the host uses it, and the boost comes back to the guest
  P.host.karts[P.gs].item = 'dash'; P.host.karts[P.gs].itemCount = 1; P.host.karts[P.gs].rollT = 0;
  tick(P, 4);
  tick(P, 4, null, { p: 1, r: 1, d: 1 });
  tick(P, 8);
  assert.equal(P.host.karts[P.gs].item, null);
  assert.ok(g.boostT > 0.5, 'boost on the guest');
});
