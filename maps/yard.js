// The Yard: one open symmetric box with a low centre pillar for cover and a floating bridge above it, reached by a
// jump pad on each side. No items - pure movement + aim, the simplest possible duel arena.
import { pointContents } from '../shared/trace.js';
import { PM } from '../shared/constants.js';
export const meta = { title: 'The Yard', author: 'builder-map' };

export function build(m) {
  m.title = meta.title; m.author = meta.author;
  m.ambient = { sky: '#0a0e18', fog: ['#0a0e18', 1400, 5600], hemi: ['#8fa3c7', '#1c1a18', 0.32], sun: null, music: 'arena' };

  // ---------------- room shell (mirror-symmetric about x=0 and y=0) ----------------
  const X = 768, Y = 448, Z = 288, T = 32;
  m.box([-X, -Y, -T], [X, Y, 0], 'floor');
  m.box([-X, -Y, Z], [X, Y, Z + T], 'ceiling');
  m.box([-X - T, -Y - T, 0], [-X, Y + T, Z], 'wall');
  m.box([X, -Y - T, 0], [X + T, Y + T, Z], 'wall');
  m.box([-X, -Y - T, 0], [X, -Y, Z], 'wall');
  m.box([-X, Y, 0], [X, Y + T, Z], 'wall');

  // centre pillar: low cover block anyone can also jump on top of
  m.box([-64, -64, 0], [64, 64, 48], 'metal');
  m.box([-64, -64, 48], [64, 64, 56], 'trim_cool');

  // floating bridge spanning the room lengthwise above the pillar (clearance: pillar top 56, bridge bottom 128)
  m.box([-600, -32, 128], [600, 32, 152], 'floor2');
  m.box([-600, -32, 152], [600, 32, 156], 'trim_cool');
  // corner cover crates (rot180 pair)
  m.box([-352, -352, 0], [-256, -256, 40], 'tech');
  m.box([256, 256, 0], [352, 352, 40], 'tech');

  // ---------------- jump pads (rot180 pair): floor -> the near end of the bridge ----------------
  // pads sit just past the bridge ends (not under the deck, where the launch hit the underside); the arc apex is set
  // high enough that the player clears the deck edge and drops onto the near end of the bridge
  m.jumppad([-720, -32, 4], [-656, 32, 40], [-560, 0, 240]);
  m.jumppad([656, -32, 4], [720, 32, 40], [560, 0, 240]);

  // ---------------- spawns (4, rot180 symmetric) ----------------
  m.spawn([-680, -380, 24], 45);
  m.spawn([680, 380, 24], -135);
  m.spawn([680, -380, 24], 135);
  m.spawn([-680, 380, 24], -45);

  // ---------------- lights (identical both sides: no lighting advantage to either spawn) ----------------
  m.light([-420, 0, 240], '#cfe0ff', 1.3, 950);
  m.light([420, 0, 240], '#cfe0ff', 1.3, 950);
  m.light([0, 0, 200], '#ffffff', 0.9, 700);
  m.light([0, -300, 220], '#a8c8ff', 0.8, 650);
  m.light([0, 300, 220], '#a8c8ff', 0.8, 650);

  // ---------------- nav ----------------
  const world = { brushes: m.brushes };
  for (let x = -672; x <= 672; x += 128) for (let y = -352; y <= 352; y += 128) {
    if (Math.hypot(x, y) < 110) continue; // skip the pillar footprint
    if (pointContents(world, [x, y, 26], PM.mins, PM.maxs)) continue; // skip nodes inside the corner crates
    m.nav([x, y, 24]);
  }
  m.nav([-560, 0, 176]); m.nav([560, 0, 176]); m.nav([-300, 0, 176]); m.nav([300, 0, 176]); m.nav([0, 0, 176]);
  m.nav([-680, -380, 24]); m.nav([680, 380, 24]); m.nav([680, -380, 24]); m.nav([-680, 380, 24]);
}
