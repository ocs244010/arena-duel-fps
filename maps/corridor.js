// Corridor: a west room and an east room joined by one narrow corridor with a mid cover pillar. A jump pad in
// each room lifts to a small ledge overlooking the corridor mouth. No items - pure movement + aim, symmetric duel.
import { Shell, rot180 } from './shell.js';
import { pointContents } from '../shared/trace.js';
import { PM } from '../shared/constants.js';

export const meta = { title: 'Corridor', author: 'builder-map' };

export function build(m) {
  m.title = meta.title; m.author = meta.author;
  m.ambient = { sky: '#120c18', fog: ['#120c18', 1200, 4800], hemi: ['#c7a3ff', '#1a1418', 0.3], sun: null, music: 'arena' };

  const shell = new Shell(m, 32);
  shell.room('west', [-1024, -320, 0], [-576, 320, 256], { floor: 'floor', wall: 'wall', ceil: 'ceiling' });
  shell.room('mid', [-576, -96, 0], [576, 96, 192], { floor: 'floor2', wall: 'wall', ceil: 'ceiling' });
  shell.room('east', [576, -320, 0], [1024, 320, 256], { floor: 'floor', wall: 'wall', ceil: 'ceiling' });
  shell.build();

  // mid-corridor cover pillar (point symmetric about the origin - identical from both approach directions)
  m.box([-32, -32, 0], [32, 32, 88], 'metal');
  m.box([-32, -32, 88], [32, 32, 96], 'trim_cool');

  // ledges overlooking the corridor mouth from each end room (rot180 pair)
  m.box([-704, -256, 0], [-576, -128, 64], 'floor2');
  m.box([-704, -256, 64], [-576, -128, 68], 'trim_cool');
  {
    const [mn, mx] = rot180([-704, -256, 0], [-576, -128, 64]);
    m.box(mn, mx, 'floor2');
    const [mn2, mx2] = rot180([-704, -256, 64], [-576, -128, 68]);
    m.box(mn2, mx2, 'trim_cool');
  }

  // corner cover crates in each end room (rot180 pair)
  m.box([-960, 192, 0], [-896, 256, 40], 'tech');
  {
    const [mn, mx] = rot180([-960, 192, 0], [-896, 256, 40]);
    m.box(mn, mx, 'tech');
  }

  // ---------------- jump pads (rot180 pair): room floor -> the ledge above the corridor mouth ----------------
  m.jumppad([-928, -288, 4], [-864, -224, 40], [-640, -192, 96]);
  {
    const src = rot180([-928, -288, 4], [-864, -224, 40]);
    m.jumppad(src[0], src[1], [640, 192, 96]);
  }

  // ---------------- spawns (4, rot180 symmetric) ----------------
  m.spawn([-800, 256, 24], -20); // clear of the corner crate at x -960..-896, y 192..256
  m.spawn([800, -256, 24], 160);
  m.spawn([-928, -256, 24], 20);
  m.spawn([928, 256, 24], -160);

  // ---------------- lights (identical both sides: no lighting advantage to either spawn) ----------------
  m.light([-800, 0, 220], '#e0c7ff', 1.2, 900);
  m.light([800, 0, 220], '#e0c7ff', 1.2, 900);
  m.light([0, 0, 150], '#ffffff', 0.9, 620);
  m.light([-300, 0, 150], '#c7a3ff', 0.6, 500);
  m.light([300, 0, 150], '#c7a3ff', 0.6, 500);

  // ---------------- nav ----------------
  const world = { brushes: m.brushes };
  for (let x = -960; x <= -640; x += 128) for (let y = -256; y <= 256; y += 128) {
    if (pointContents(world, [x, y, 26], PM.mins, PM.maxs)) continue;
    m.nav([x, y, 24]);
  }
  for (let x = 640; x <= 960; x += 128) for (let y = -256; y <= 256; y += 128) {
    if (pointContents(world, [x, y, 26], PM.mins, PM.maxs)) continue;
    m.nav([x, y, 24]);
  }
  for (let x = -512; x <= 512; x += 128) {
    if (Math.abs(x) < 64) continue; // skip the pillar footprint
    m.nav([x, 0, 24]);
  }
  m.nav([-640, -192, 96]); m.nav([640, 192, 96]);
  m.nav([-800, 256, 24]); m.nav([800, -256, 24]); m.nav([-928, -256, 24]); m.nav([928, 256, 24]);
}
