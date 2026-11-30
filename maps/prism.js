// Prism: a clean, mirror-symmetric duel arena (reflected left/right about x=0, not the 180-degree point symmetry the
// other maps use). Raised terraces run the full depth on both sides; a lone centre pillar splits the low floor
// between them. Stairs and a jump pad reach each terrace, mirrored pair for pair. Built from the 'clean_*' materials
// (client/render/materials.js) - the 'tech' pattern carries the least baked grime/rust of any kind in this engine,
// recoloured bright and cool instead of battle-worn, so walls and floor read as new rather than weathered.
// No items - pure movement + aim, like Corridor and The Yard.
import { pointContents } from '../shared/trace.js';
import { PM } from '../shared/constants.js';
export const meta = { title: 'Prism', author: 'builder-map' };

export function build(m) {
  m.title = meta.title; m.author = meta.author;
  m.ambient = { sky: '#081018', fog: ['#081018', 1500, 5800], hemi: ['#bfe8ff', '#161a1f', 0.42], sun: null, music: 'arena' };

  const T = 32;                 // wall/shell thickness
  const X = 704, Y = 384, Z = 304;    // outer half-extents and height
  const TX = 528;               // terraces start at |x| = TX (so each terrace is X - TX = 176 deep)
  const TZ = 80;                 // terrace walkable height (5 stairs x 16 rise)

  // ---------------- shell (outer box) ----------------
  m.box([-X, -Y, -T], [X, Y, 0], 'clean_floor');                       // floor slab under the whole footprint
  m.box([-X, -Y, Z], [X, Y, Z + T], 'clean_ceiling');                  // ceiling
  m.box([-X - T, -Y - T, 0], [-X, Y + T, Z], 'clean_wall');            // west wall
  m.box([X, -Y - T, 0], [X + T, Y + T, Z], 'clean_wall');              // east wall
  m.box([-X, -Y - T, 0], [X, -Y, Z], 'clean_wall');                    // south wall
  m.box([-X, Y, 0], [X, Y + T, Z], 'clean_wall');                      // north wall

  // ---------------- terraces (mirror pair about x=0) ----------------
  m.box([-X, -Y, 0], [-TX, Y, TZ], 'clean_wall');                      // west terrace body
  m.box([-X, -Y, TZ], [-TX, Y, TZ + 4], 'trim_cool');                  // west terrace edge glow cap
  m.box([TX, -Y, 0], [X, Y, TZ], 'clean_wall');                        // east terrace body (mirror)
  m.box([TX, -Y, TZ], [X, Y, TZ + 4], 'trim_cool');                    // east terrace edge glow cap

  // ---------------- centre pillar (already symmetric: centred on x=0) ----------------
  m.box([-80, -80, 0], [80, 80, 96], 'clean_wall');
  m.box([-80, -80, 96], [80, 80, 104], 'trim_cool');

  // ---------------- stairs up to each terrace (mirror pair) ----------------
  m.stairs(-TX, -64, 0, 'x-', 5, 16, 32, 128, 'clean_floor');          // west: TX -> TX+160, z 0 -> 80
  m.stairs(TX, -64, 0, 'x+', 5, 16, 32, 128, 'clean_floor');           // east (mirror)

  // ---------------- jump pads (mirror pair): floor -> the far end of the terrace ----------------
  // pads stand 88+ units off the terrace face so the arc clears the terrace lip instead of hitting it, and 100 units
  // short of the floor spawns so walking out of a spawn does not launch you
  m.jumppad([-440, 100, 4], [-376, 164, 40], [-620, 232, 176]);
  m.jumppad([376, 100, 4], [440, 164, 40], [620, 232, 176]);

  // ---------------- spawns (4, mirror symmetric: yaw' = 180 - yaw) ----------------
  m.spawn([-640, -280, 104], 0);
  m.spawn([640, -280, 104], 180);
  m.spawn([-460, 280, 24], -30);
  m.spawn([460, 280, 24], 210);

  // ---------------- lights (identical both sides: no lighting advantage to either spawn) ----------------
  m.light([-420, 0, 260], '#eaf6ff', 1.15, 900);
  m.light([420, 0, 260], '#eaf6ff', 1.15, 900);
  m.light([0, 0, 220], '#ffffff', 0.9, 700);
  m.light([-600, 0, 160], '#9fd8ff', 0.75, 620);
  m.light([600, 0, 160], '#9fd8ff', 0.75, 620);

  // ---------------- nav ----------------
  const world = { brushes: m.brushes };
  // low floor grid
  for (let x = -480; x <= 480; x += 128) for (let y = -352; y <= 352; y += 128) {
    if (Math.hypot(x, y) < 110) continue; // skip the pillar footprint
    if (pointContents(world, [x, y, 26], PM.mins, PM.maxs)) continue;
    m.nav([x, y, 24]);
  }
  // terrace grids (mirror pair)
  for (let y = -352; y <= 352; y += 128) { m.nav([-620, y, TZ + 24]); m.nav([620, y, TZ + 24]); }
  // stairs, jump pad landings, spawns
  m.nav([-TX - 20, 0, TZ / 2 + 24]); m.nav([TX + 20, 0, TZ / 2 + 24]);
  m.nav([-620, 232, 176]); m.nav([620, 232, 176]);
  m.nav([-640, -280, 104]); m.nav([640, -280, 104]); m.nav([-460, 280, 24]); m.nav([460, 280, 24]);
}
