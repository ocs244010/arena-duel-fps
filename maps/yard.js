// Container Yard: an open-air shipping yard for 1v1 duels, cover everywhere. Stacks of shipping containers split the
// yard into three lanes (north, middle, south) with gaps to cross between them; wooden crates give waist-high cover
// you can crouch behind or shoot over; a row of containers in the middle stops the spawns from ever seeing each
// other. Point-symmetric (maps/gridmap.js): each spawn sees exactly the same map. No items, no jump pads.
import { gridMap } from './gridmap.js';
export const meta = { title: 'コンテナヤード', author: 'grid-map' };

// one cell = 64 units; only the left half (x < 0, west spawn) is drawn, the east half is its 180-degree rotation
//   .  ground        S  spawn       R/B/G/Y  container (128 high)      D  double stack (256 high)      b  crate (40 high)
const ROWS = [
  '.....Y.........',
  '.........b...D.',
  '....BBB......D.',
  '..........b....',
  '.b.....b.......',
  '....RRRRR....b.',
  '....R..........',
  '...GG......bb..',
  '...G....Y......',
  '.S.G........GGG',
  '.S.G........GGG',
  '...G...........',
  '...GG....b.....',
  '..........BBBB.',
  '..b..........B.',
  '.....b..RRR....',
  '......Y....b...',
  '.D.....b.......',
  '.D.............',
  '.........Y.....',
];

export function build(m) {
  m.title = meta.title; m.author = meta.author;
  m.ambient = { sky: '#2a3a52', fog: ['#2a3a52', 1800, 6200], hemi: ['#b9c9e6', '#3a3226', 0.55], sun: { dir: [0.25, 0.12, 1], color: '#ffe8c8', intensity: 1.3 }, music: 'arena' };
  const C = (mat) => ({ h: 128, mat, cap: [4, 'trim'] });
  const g = gridMap(m, {
    rows: ROWS, floor: 'concrete', wall: 'container_blue', ceil: 'sky', height: 384,
    legend: { '.': {}, S: { spawn: true }, R: C('container_red'), B: C('container_blue'), G: C('container_green'), Y: C('container_yellow'), D: { h: 256, mat: 'container_red' }, b: { h: 40, mat: 'crate_wood' } },
  });
  // lights: floodlights over each lane, identical for both sides
  g.mirrorLight([-640, 400, 300], '#fff1d6', 1.1, 900);
  g.mirrorLight([-640, -400, 300], '#fff1d6', 1.1, 900);
  g.mirrorLight([-220, 0, 300], '#dfe8ff', 1.0, 800);
  g.finishNav();
}
