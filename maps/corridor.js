// Office: an indoor office floor for 1v1 duels. The spawn room opens through one door onto a hallway; from there a
// meeting room, an open-plan area with desks to crouch behind, and side corridors lead to the other half. Walls
// break every long sightline, pillars and desks give cover at the corners. Point-symmetric (maps/gridmap.js).
import { gridMap } from './gridmap.js';
export const meta = { title: 'オフィス', author: 'grid-map' };

//   .  floor     S  spawn     #  wall (to the ceiling)     P  pillar (to the ceiling)     d  desk (40 high)
const ROWS = [
  '......#........',
  '......#..d.....',
  '..d...#........',
  '......###..####',
  '...............',
  '####.....P.....',
  '...#...........',
  '...#....ddd....',
  '...#.......####',
  '.S.........#...',
  '.S......P..#...',
  '...#...........',
  '...#..d.....P..',
  '...#...........',
  '####...####....',
  '.......#.......',
  '..P....#..d....',
  '.......#.......',
  '..d.......#..d.',
  '..........#....',
];

export function build(m) {
  m.title = meta.title; m.author = meta.author;
  m.ambient = { sky: '#10141c', fog: ['#10141c', 1600, 5200], hemi: ['#e8ecf4', '#2a2620', 0.5], sun: null, music: 'arena' };
  const g = gridMap(m, {
    rows: ROWS, floor: 'office_floor', wall: 'office_wall', ceil: 'ceiling', height: 192,
    legend: { '.': {}, S: { spawn: true }, '#': { h: Infinity, mat: 'office_wall' }, P: { h: Infinity, mat: 'wall2' }, d: { h: 40, mat: 'desk' } },
  });
  // ceiling light panels (a row per room), identical for both sides
  for (const [x, y] of [[-860, 0], [-560, 420], [-560, -420], [-300, 120], [-300, -260], [-120, 480], [-120, -480]]) {
    g.mirror([x - 32, y - 16, 188], [x + 32, y + 16, 192], 'glow_cool');
    g.mirrorLight([x, y, 170], '#eef4ff', 0.9, 520);
  }
  g.finishNav();
}
