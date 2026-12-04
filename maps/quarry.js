// Warehouse (倉庫): a two-storey indoor duel map, like Crossfire's ground floor + balcony level.
//   1F (z 0): each side's store room (spawn) under its upper deck, opening by three doors onto the warehouse floor
//            with pallets, a container and the pillars that carry the upper level.
//   2F (z 192): each side's upper deck over its store room, a balcony along one long wall, and a bridge across the
//            middle joining the two decks. Between the bridge and the balconies the floor is open to 1F (an atrium),
//            so the two floors see and shoot at each other.
//   Stairs: a long stair along the outer wall up to the deck, and a stair in the atrium up to the balcony.
// Point-symmetric (maps/gridmap.js): each spawn sees exactly the same map.
import { gridMap, CELL } from './gridmap.js';
import { pointContents } from '../shared/trace.js';
import { PM } from '../shared/constants.js';
export const meta = { title: '倉庫', author: 'grid-map' };

const L1 = 192, SLAB = 16;     // upper floor level and slab thickness (headroom under it: 176)

//   .  floor     S  spawn     w  store-room wall (up to the deck)     P  pillar under the upper floor
//   b  pallet / crate (40 high)     B  container (96 high)
const ROWS = [
  '....w..........',
  '....w..........',
  '....w..P...P...',
  '....w.......b..',
  '..S..b.........',
  '..b............',
  '....w......B...',
  '....w..........',
  '....w..........',
  '.......P.......',
  '............P..',
  '....w..........',
  '.b..w.....b....',
  '....w..........',
  '..S......B.....',
  '...b...........',
  '....w.....P....',
  '....w..........',
  '....w..........',
  '....w..........',
];

export function build(m) {
  m.title = meta.title; m.author = meta.author;
  m.ambient = { sky: '#20262e', fog: ['#252b33', 1600, 5200], hemi: ['#dfe6f2', '#4a443c', 0.75], sun: { dir: [0.3, 0.2, 1], color: '#fff0dc', intensity: 0.6 }, music: 'arena' };
  const g = gridMap(m, {
    rows: ROWS, floor: 'concrete', wall: 'wall', ceil: 'ceiling', height: 448,
    legend: {
      '.': {}, S: { spawn: true },
      w: { h: L1 - SLAB, mat: 'clean_wall' },
      P: { h: L1 - SLAB, mat: 'metal' },
      b: { h: 40, mat: 'crate_wood' },
      B: { h: 96, mat: 'container_blue', cap: [4, 'trim'] },
    },
  });
  const { x0, y1, mirror } = g;
  const slab = (xa, ya, xb, yb) => { mirror([xa, ya, L1 - SLAB], [xb, yb, L1 - 4], 'metal'); mirror([xa, ya, L1 - 4], [xb, yb, L1], 'trim_steel'); };
  // ---- 2F ----
  slab(x0(0), y1(20), x0(5), y1(0));      // upper deck over the store room (the whole west end)
  slab(x0(5), y1(3), x0(14), y1(0));      // north balcony
  slab(x0(5), y1(11), x0(15), y1(9));     // bridge (its twin continues it to the east deck)
  // low parapets along the atrium edges (waist-high cover up on 2F), with gaps where the stairs arrive
  mirror([x0(5), y1(3), L1], [x0(7), y1(3) + 6, L1 + 36], 'trim_steel');
  mirror([x0(10), y1(3), L1], [x0(14), y1(3) + 6, L1 + 36], 'trim_steel');
  mirror([x0(6), y1(9) - 6, L1], [x0(12), y1(9), L1 + 36], 'trim_steel');
  mirror([x0(5) - 6, y1(16), L1], [x0(5), y1(11), L1 + 36], 'trim_steel');
  // cover crates up on the deck and the balcony
  mirror([x0(2), y1(6), L1], [x0(3), y1(5), L1 + 40], 'crate_wood');
  mirror([x0(12), y1(1), L1], [x0(13), y1(0) - 8, L1 + 40], 'crate_wood');
  // a column in the middle of the bridge (cover, and it stops the two decks from seeing each other diagonally)
  mirror([-40, -24, L1], [0, 24, 448], 'metal');
  // ---- stairs (16 rise x 32 run per step) ----
  g.mirrorStairs(x0(11), y1(20), 0, 'x-', 12, 16, 32, CELL * 2, 'metal');  // 1F -> deck, along the south wall (rows 18-19)
  g.mirrorStairs(x0(8), y1(9), 0, 'y+', 12, 16, 32, CELL * 2, 'metal');    // atrium -> north balcony (cols 8-9)
  // ---- spawns up on the deck too (behind its wall) ----
  m.spawn([x0(1) + 32, y1(1) - 32, L1 + 24], -70); m.spawn([-(x0(1) + 32), -(y1(1) - 32), L1 + 24], 110);
  // ---- lights ----
  g.mirrorLight([-800, 300, 150], '#ffe6c4', 0.9, 600);   // store room
  g.mirrorLight([-800, -300, 150], '#ffe6c4', 0.9, 600);
  g.mirrorLight([-300, 300, 400], '#e8f0ff', 1.1, 900);   // atrium, over 2F
  g.mirrorLight([-300, -350, 150], '#e8f0ff', 0.9, 700);  // under the balcony side
  g.mirrorLight([-800, 0, 400], '#ffe6c4', 0.9, 700);     // deck
  // ---- nav on 2F: a node every 96 units over the slabs, plus the stair nodes (finishNav adds the twins) ----
  const up = [];
  const grid = (xa, ya, xb, yb) => { for (let y = ya + 48; y < yb; y += 96) for (let x = xa + 48; x < xb; x += 96) if (!pointContents({ brushes: m.brushes }, [x, y, L1 + 26], PM.mins, PM.maxs)) up.push([x, y, L1 + 24]); };
  grid(x0(0), y1(20), x0(5), y1(0)); grid(x0(5), y1(3), x0(14), y1(0)); grid(x0(5), y1(11), x0(15), y1(9));
  g.finishNav(up);
}
