// Ruins: a sunlit sandstone courtyard for 1v1 duels. Broken pillars and low walls scatter cover across the yard, and
// two raised terraces (reached by stairs) give a height advantage that can be contested from below. The spawns sit
// behind low walls with a pillar between them. Point-symmetric (maps/gridmap.js).
import { gridMap, CELL } from './gridmap.js';
export const meta = { title: 'ルインズ', author: 'grid-map' };

//   .  sand     S  spawn     C  pillar (160 high)     b  low wall (40 high)     p  terrace (64 high, walkable)
const ROWS = [
  '.......C.......',
  '..b.....C......',
  '..b...........b',
  '......pppp.....',
  '......pppp..b..',
  '..C...pppp.....',
  '..........bbb..',
  '.....C.........',
  'bbb.....C......',
  '.S............C',
  '.S............C',
  'bbb............',
  '........b...C..',
  '..C............',
  '.......bb..C...',
  '.b.............',
  '.....C.....pppp',
  '...........pppp',
  '..bC.......pppp',
  '.....b.........',
];

export function build(m) {
  m.title = meta.title; m.author = meta.author;
  m.ambient = { sky: '#6f8fb8', fog: ['#8aa0bc', 2000, 7000], hemi: ['#ffe9c8', '#5a4630', 0.6], sun: { dir: [0.3, -0.2, 1], color: '#fff0d0', intensity: 1.5 }, music: 'arena' };
  const g = gridMap(m, {
    rows: ROWS, floor: 'sand_floor', wall: 'sandstone', ceil: 'sky', height: 400,
    legend: { '.': {}, S: { spawn: true }, C: { h: 160, mat: 'sandstone' }, b: { h: 40, mat: 'sandstone' }, p: { h: 64, mat: 'sandstone', walk: true, cap: [4, 'trim'] } },
  });
  // stairs: 4 steps x 16 = 64, each 32 deep, onto the side of each terrace
  const tx = g.x0(10), ty = g.y1(5);                       // west terrace (cols 6-9, rows 3-5): stairs on its east side
  g.mirrorStairs(tx + 4 * 32, ty, 0, 'x-', 4, 16, 32, CELL * 2, 'sandstone');
  // south terrace (cols 11-14, rows 16-18): stairs on its west side, over rows 17-18
  g.mirrorStairs(g.x0(11) - 4 * 32, g.y1(19), 0, 'x+', 4, 16, 32, CELL * 2, 'sandstone');
  g.mirrorLight([-600, 300, 320], '#fff0d8', 1.0, 900);
  g.mirrorLight([-600, -300, 320], '#fff0d8', 1.0, 900);
  g.mirrorLight([-150, 0, 320], '#ffe9c8', 0.9, 800);
  g.finishNav();
}
