// Grid-drawn duel maps (Container Yard / Office / Ruins). A map is drawn as text: one character per 64-unit cell,
// only the LEFT half (x < 0) is written, and the right half is generated as its 180-degree rotation about the map
// centre, so both sides are exactly the same map seen from the other spawn (point symmetry, like a 1v1 aim map).
// Neighbouring cells of the same kind are merged into one box brush. Everything else a map needs (stairs, lights,
// extra boxes) goes through `mirror`, which adds a box together with its rotated twin.
//
//   legend entry: { h: height above the floor (Infinity = up to the ceiling), mat, cap?: [thickness, mat] (a coloured
//                   band on top), walk?: true (its top is a floor bots navigate), spawn?: true (a floor cell with a spawn) }
import { pointContents } from '../shared/trace.js';
import { PM } from '../shared/constants.js';

export const CELL = 64;

export function gridMap(m, o) {
  const { rows, legend, floor, wall, ceil, height } = o;
  const R = rows.length, HC = rows[0].length, C = HC * 2;
  for (const r of rows) if (r.length !== HC) throw new Error(`${m.name}: row "${r}" is ${r.length} wide, expected ${HC}`);
  const X = (C * CELL) / 2, Y = (R * CELL) / 2, T = 32, Z = height;
  // full grid: right half = left half rotated 180 degrees
  const at = (c, r) => (c < HC ? rows[r][c] : rows[R - 1 - r][C - 1 - c]);
  const x0 = (c) => -X + c * CELL, y1 = (r) => Y - r * CELL; // cell c spans x0(c)..x0(c+1); row r spans y1(r+1)..y1(r)

  // ---- shell ----
  m.box([-X, -Y, -T], [X, Y, 0], floor);
  m.box([-X, -Y, Z], [X, Y, Z + T], ceil);
  m.box([-X - T, -Y - T, 0], [-X, Y + T, Z], wall);
  m.box([X, -Y - T, 0], [X + T, Y + T, Z], wall);
  m.box([-X, -Y - T, 0], [X, -Y, Z], wall);
  m.box([-X, Y, 0], [X, Y + T, Z], wall);

  // ---- cells -> merged boxes (greedy: grow right along the row, then down while the whole span matches) ----
  const used = Array.from({ length: R }, () => new Array(C).fill(false));
  const walkTops = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const ch = at(c, r), L = legend[ch];
    if (used[r][c] || !L || !L.h) continue;
    let w = 1; while (c + w < C && !used[r][c + w] && at(c + w, r) === ch) w++;
    let h = 1; grow: while (r + h < R) { for (let k = 0; k < w; k++) if (used[r + h][c + k] || at(c + k, r + h) !== ch) break grow; h++; }
    for (let i = 0; i < h; i++) for (let k = 0; k < w; k++) used[r + i][c + k] = true;
    const top = Math.min(L.h, Z), mins = [x0(c), y1(r + h), 0], maxs = [x0(c + w), y1(r), top];
    if (L.cap && top < Z) { m.box(mins, [maxs[0], maxs[1], top - L.cap[0]], L.mat); m.box([mins[0], mins[1], top - L.cap[0]], maxs, L.cap[1]); }
    else m.box(mins, maxs, L.mat);
    if (L.walk) walkTops.push({ mins, maxs, z: top });
  }

  // ---- spawns: every spawn cell on the left half, facing the map centre; the right half gets the rotated twin ----
  const spawns = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < HC; c++) if (legend[rows[r][c]] && legend[rows[r][c]].spawn) {
    const p = [x0(c) + CELL / 2, y1(r) - CELL / 2, 24];
    const yaw = Math.round(Math.atan2(-p[1] * 0.35, -p[0]) * 180 / Math.PI);
    spawns.push([p, yaw]);
  }
  for (const [p, yaw] of spawns) { m.spawn(p, yaw); m.spawn([-p[0], -p[1], 24], yaw + 180); }

  const mirror = (mins, maxs, mat) => { m.box(mins, maxs, mat); m.box([-maxs[0], -maxs[1], mins[2]], [-mins[0], -mins[1], maxs[2]], mat); };
  const mirrorLight = (p, color, i, rad) => { m.light(p, color, i, rad); m.light([-p[0], -p[1], p[2]], color, i, rad); };
  // stairs + their rotated twin (MapBuilder.stairs with the direction turned around)
  const flip = { 'x+': 'x-', 'x-': 'x+', 'y+': 'y-', 'y-': 'y+' };
  const stairNodes = [];
  const mirrorStairs = (x, y, z, dir, steps, rise, run, w, mat) => {
    m.stairs(x, y, z, dir, steps, rise, run, w, mat);
    // a nav node on every other step, so bots find the way up (a walk link climbs at most 60 units at once)
    for (let i = 1; i < steps; i += 2) {
      const a = run * (i + 0.5), c = [dir === 'x+' ? x + a : dir === 'x-' ? x - a : x + w / 2, dir === 'y+' ? y + a : dir === 'y-' ? y - a : y + w / 2, z + rise * (i + 1) + 24];
      stairNodes.push(c);
    }
    const len = steps * run;
    // the twin starts at the rotated start corner: a stair of width w along the perpendicular axis
    if (dir[0] === 'x') m.stairs(-x, -y - w, z, flip[dir], steps, rise, run, w, mat);
    else m.stairs(-x - w, -y, z, flip[dir], steps, rise, run, w, mat);
    return len;
  };

  // ---- nav: a node every other cell where a standing player fits on the floor, plus every walkable top ----
  const finishNav = (extra = []) => {
    const world = { brushes: m.brushes };
    const fits = (p) => !pointContents(world, p, PM.mins, PM.maxs);
    for (let y = -Y + CELL; y < Y; y += CELL * 2) for (let x = -X + CELL; x < X; x += CELL * 2) {
      const p = [x, y, 24]; if (fits([x, y, 26])) m.nav(p);
    }
    for (const t of walkTops) {
      for (let y = t.mins[1] + 32; y < t.maxs[1]; y += 96) for (let x = t.mins[0] + 32; x < t.maxs[0]; x += 96) { const p = [x, y, t.z + 24]; if (fits([x, y, t.z + 26])) m.nav(p); }
    }
    for (const p of [...extra, ...stairNodes]) { m.nav(p); m.nav([-p[0], -p[1], p[2]]); }
    for (const s of m.spawns) m.nav(s.origin);
  };
  return { X, Y, Z, at, x0, y1, mirror, mirrorLight, mirrorStairs, finishNav, cols: C, rows: R };
}
