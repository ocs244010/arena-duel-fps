// Kart race course: a closed Catmull-Rom centreline sampled every STEP units, with the road's width, walls, item box
// rows, dash panels and a jump ramp placed by distance along the lap. Z up, Quake-sized units (a kart is ~64 long).
// Pure data + lookups (no three.js): the simulation (sim.js), the renderer (race.js) and the tests share it.

export const STEP = 16;            // spacing of the centreline samples
export const ROAD_HALF = 330;      // asphalt: |lateral| below this
export const CURB = 46;            // red/white curb just outside the asphalt
export const WALL = 540;           // barrier: karts are kept inside |lateral| < WALL - KART_R

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [0, 1, 2].map((i) => 0.5 * (2 * p1[i] + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3));
}

// def: { title, points: [[x,y,z]...] (closed loop, start line at points[0] heading to points[1]),
//        itemRows: [fraction of the lap...], dash: [[fraction, lateral]...], ramps: [fraction or [fraction, lateral]...], theme }
export function buildTrack(def) {
  // an open course (def.open: from the top of a mountain road to the bottom, like Mario Kart 8's Mount Wario) is run
  // once, in sections instead of laps. Its road starts def.runIn before the start line (room for the grid) and goes on
  // def.runOut past the finish; s (distance along the race) is 0 at the start line and T.length at the finish.
  const open = !!def.open;
  // (def.zScale: the hills made steeper - the climbs and drops of a mountain road)
  const P = def.zScale ? def.points.map(([x, y, z]) => [x, y, z * def.zScale]) : def.points, n = P.length;
  const Pc = open ? (i) => (i < 0 ? P[0].map((v, c) => 2 * v - P[1][c]) : i >= n ? P[n - 1].map((v, c) => 2 * v - P[n - 2][c]) : P[i]) : (i) => P[(i + n) % n];
  // dense polyline first, then resample at an even STEP
  const dense = [];
  for (let i = 0; i < (open ? n - 1 : n); i++) for (let k = 0; k < 40; k++) dense.push(catmull(Pc(i - 1), Pc(i), Pc(i + 1), Pc(i + 2), k / 40));
  if (open) dense.push(P[n - 1].slice());
  const DL = open ? dense.length - 1 : dense.length;
  const cum = [0];
  for (let i = 1; i <= DL; i++) { const a = dense[i - 1], b = dense[i % dense.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const total = cum[DL];
  const N = open ? Math.round(total / STEP) + 1 : Math.round(total / STEP), step = open ? total / (N - 1) : total / N;
  const off = open ? def.runIn || 1500 : 0, LEN = open ? total - off - (def.runOut || 1500) : total;
  const pos = new Float64Array(N * 3);
  let j = 0;
  for (let i = 0; i < N; i++) {
    const s = Math.min(i * step, total - 1e-6);
    while (j < DL - 1 && cum[j + 1] < s) j++;
    const a = dense[j], b = dense[(j + 1) % dense.length], f = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    for (let c = 0; c < 3; c++) pos[i * 3 + c] = a[c] + (b[c] - a[c]) * f;
    if (pos[i * 3 + 2] < 0) pos[i * 3 + 2] = 0;   // the spline dips a little between flat points: keep the road above the sea
  }
  // humps in the road (def.bumps: [at, length, height]): taken fast, the kart takes off over the top
  for (const [f, bl, bh] of def.bumps || []) { const c = f * (open ? total - (def.runIn || 1500) - (def.runOut || 1500) : total) + (open ? def.runIn || 1500 : 0); for (let i = 0; i < N; i++) { const x = i * step - (c - bl / 2); if (x > 0 && x < bl) pos[i * 3 + 2] += bh * Math.sin(Math.PI * x / bl) ** 2; } }
  // sample index helpers: a loop wraps round, an open road stops at its ends
  const wrapI = open ? (i) => Math.min(N - 1, Math.max(0, i)) : (i) => ((i % N) + N) % N;
  // fractional sample position of race distance s
  const fAt = open ? (s) => Math.min(N - 1 - 1e-9, Math.max(0, (s + off) / step)) : (s) => ((s % total) + total) % total / step;
  // tangent (2D), left normal, signed curvature (+ = turning left)
  const tan = new Float64Array(N * 2), curv = new Float64Array(N), yaw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = wrapI(i - 1), b = wrapI(i + 1);
    const dx = pos[b * 3] - pos[a * 3], dy = pos[b * 3 + 1] - pos[a * 3 + 1], l = Math.hypot(dx, dy) || 1;
    tan[i * 2] = dx / l; tan[i * 2 + 1] = dy / l; yaw[i] = Math.atan2(dy, dx);
  }
  for (let i = 0; i < N; i++) {
    const a = wrapI(i - 4), b = wrapI(i + 4);
    let d = yaw[b] - yaw[a]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    curv[i] = d / (Math.max(1, b - a + (b < a ? N : 0)) * step);
  }
  // road width: a scale per sample (1 = normal). Wider and narrower stretches, and splits: a stretch twice as wide
  // with an island down the middle, so the road divides into two lanes and joins again (like Mario Kart's forks).
  // Lateral offsets (point / locate) are in "normal-width units": everything laid out across the road scales with it.
  // (def.baseWidth: the course's own road width, as a scale of the normal one - a narrow town street, say)
  const base = def.baseWidth || 1, W = new Float32Array(N).fill(base), ISL = new Float32Array(N);
  const ramp = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)));
  const spans = [...(def.widths || []).map(([f0, f1, k]) => [f0, f1, k, false]), ...(def.splits || []).map(([f0, f1]) => [f0, f1, 2.0, true])];
  for (const [f0, f1, k, split] of spans) {
    const s0 = f0 * LEN, s1 = f1 * LEN, ease = Math.min(700, (s1 - s0) * 0.25);
    for (let i = 0; i < N; i++) {
      const sx = i * step - off; if (sx < s0 || sx > s1) continue;
      const t = Math.min(ramp(sx, s0, s0 + ease), 1 - ramp(sx, s1 - ease, s1)), sm = t * t * (3 - 2 * t);
      W[i] = base * (1 + (k - 1) * sm);
      // the island grows in once the road is wide enough, a pointed nose at each end
      if (split) { const u = (sx - s0) / (s1 - s0), nose = Math.min(ramp(u, 0.18, 0.32), 1 - ramp(u, 0.68, 0.82)); ISL[i] = 85 * Math.sin(nose * Math.PI / 2); }
    }
  }
  // banked bends (def.banks: [from, to, amount]): the road tilts in towards the inside of the bend - BANK is the
  // height change per unit across the road (+ = the left side higher)
  const BANK = new Float32Array(N);
  for (const [f0, f1, amt] of def.banks || []) {
    const s0 = f0 * LEN, s1 = f1 * LEN, ease = Math.min(500, (s1 - s0) * 0.3); let cs = 0;
    for (let i = 0; i < N; i++) { const sx = i * step - off; if (sx >= s0 && sx <= s1) cs += curv[i]; }
    const sg = cs > 0 ? -1 : 1;   // turning left: the inside (left) lower
    for (let i = 0; i < N; i++) { const sx = i * step - off; if (sx < s0 || sx > s1) continue; const t = Math.min(ramp(sx, s0, s0 + ease), 1 - ramp(sx, s1 - ease, s1)); BANK[i] = sg * amt * t * t * (3 - 2 * t); }
  }
  // the road's rise (SLOPE, dz per unit along it) and how sharply that changes (VC: < 0 over a crest)
  const SLOPE = new Float32Array(N), VC = new Float32Array(N);
  for (let i = 0; i < N; i++) { const a = wrapI(i - 4), b = wrapI(i + 4), za = pos[a * 3 + 2], zb = pos[b * 3 + 2], z0 = pos[i * 3 + 2], h = 4 * step; if (a === i || b === i) continue; SLOPE[i] = (zb - za) / (2 * h); VC[i] = (zb - 2 * z0 + za) / (h * h); }
  // where the barrier stands (WL, normal-width units): WALL, unless the course opens out (def.field: snow fields or
  // grass beside the road you can drive over - slowly - out to that distance; def.walls: [from, to, distance] to keep
  // it close in places, a town street). Never so far that it reaches another stretch of the course.
  const WL = new Float32Array(N).fill(WALL);
  if (def.field) {
    for (let i = 0; i < N; i++) WL[i] = def.field;
    for (const [f0, f1, dw] of def.walls || []) { const s0 = f0 * LEN, s1 = f1 * LEN, ease = 400; for (let i = 0; i < N; i++) { const sx = i * step - off; if (sx < s0 - ease || sx > s1 + ease) continue; const t = Math.min(ramp(sx, s0 - ease, s0), 1 - ramp(sx, s1, s1 + ease)); WL[i] = WL[i] + (dw - WL[i]) * t; } }
    // not past half way to the nearest other part of the course, nor past the middle of a tight bend
    const far = Math.ceil(3200 / step);
    for (let i = 0; i < N; i += 2) {
      let bd = Infinity; for (let j = 0; j < N; j += 3) { const along = open ? Math.abs(i - j) : Math.min(Math.abs(i - j), N - Math.abs(i - j)); if (along < far) continue; const d = (pos[i * 3] - pos[j * 3]) ** 2 + (pos[i * 3 + 1] - pos[j * 3 + 1]) ** 2; if (d < bd) bd = d; }
      const lim = Math.min((Math.sqrt(bd) / 2 - 140), Math.abs(curv[i]) > 1e-6 ? 0.8 / Math.abs(curv[i]) : Infinity) / W[i];
      WL[i] = Math.max(WALL, Math.min(WL[i], lim));
      if (i + 1 < N) WL[i + 1] = WL[i];
    }
    // smooth it along the road
    for (let pass = 0; pass < 3; pass++) { const c = WL.slice(); for (let i = 0; i < N; i++) { let m = Infinity; for (let o = -12; o <= 12; o++) m = Math.min(m, c[wrapI(i + o)]); WL[i] = m; } }
  }
  // a grid of the samples for finding the nearest one quickly (rings of cells outwards until nothing nearer can be left)
  const GC = 1200, cells = new Map(), key = (ix, iy) => ix * 100003 + iy;
  for (let i = 0; i < N; i += 2) { const k = key(Math.floor(pos[i * 3] / GC), Math.floor(pos[i * 3 + 1] / GC)); let a = cells.get(k); if (!a) cells.set(k, a = []); a.push(i); }
  const nearestSample = (x, y, skip = null) => {
    const cx = Math.floor(x / GC), cy = Math.floor(y / GC); let best = 0, bd = Infinity;
    for (let r = 0; r < 200; r++) {
      for (let ix = cx - r; ix <= cx + r; ix++) for (let iy = cy - r; iy <= cy + r; iy++) {
        if (Math.max(Math.abs(ix - cx), Math.abs(iy - cy)) !== r) continue;
        const a = cells.get(key(ix, iy)); if (!a) continue;
        for (const i of a) { if (skip && skip(i)) continue; const d = (pos[i * 3] - x) ** 2 + (pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
      }
      if (bd < Infinity && (r * GC) ** 2 > bd) break;
    }
    return bd < Infinity ? best : -1;
  };
  const T = {
    def, title: def.title, nearestSample, N, step, length: LEN, pos, tan, curv, yaw, W, ISL, BANK, SLOPE, VC, WL, open,
    // the road's own ends in race distance (a loop: one lap from 0), and how many samples the ribbons along it take
    s0: -off, sEnd: open ? total - off : total, nRib: open ? N - 1 : N,
    // road width scale and island half-width (normal-width units) at lap distance s
    wsAt(s) { const f = fAt(s), i = Math.floor(f) % N, k = f - Math.floor(f); return W[i] + (W[wrapI(i + 1)] - W[i]) * k; },
    wallAt(s) { const f = fAt(s), i = Math.floor(f) % N, k = f - Math.floor(f); return WL[i] + (WL[wrapI(i + 1)] - WL[i]) * k; },
    islandAt(s) { const f = fAt(s), i = Math.floor(f) % N, k = f - Math.floor(f); return ISL[i] + (ISL[wrapI(i + 1)] - ISL[i]) * k; },
    at(i) { i = wrapI(i); return [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]; },
    idxAt(s) { return Math.floor(fAt(s)) % N; },
    // world point at lap distance s and lateral offset lat (+ = left), with the road height (an open road carries
    // straight on past its ends)
    point(s, lat = 0) {
      const f = fAt(s), i = Math.floor(f) % N, k = f - Math.floor(f), i2 = wrapI(i + 1);
      const ex = open ? s + off - f * step : 0;
      const x = pos[i * 3] + (pos[i2 * 3] - pos[i * 3]) * k + tan[i * 2] * ex, y = pos[i * 3 + 1] + (pos[i2 * 3 + 1] - pos[i * 3 + 1]) * k + tan[i * 2 + 1] * ex, z = pos[i * 3 + 2] + (pos[i2 * 3 + 2] - pos[i * 3 + 2]) * k;
      const w = W[i] + (W[i2] - W[i]) * k, L = lat * w, b = BANK[i] + (BANK[i2] - BANK[i]) * k;
      return [x - tan[i * 2 + 1] * L, y + tan[i * 2] * L, z + L * b];
    },
    // nearest centreline spot to (x, y), searching around a hint index: { idx, s, lat, z, yaw }
    locate(x, y, hint = -1, win = 48) {
      let best = -1, bd = Infinity;
      if (hint < 0) { best = Math.max(0, nearestSample(x, y)); win = 4; hint = best; }
      for (let o = -win; o <= win; o++) { const i = wrapI(hint + o); const d = (pos[i * 3] - x) ** 2 + (pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
      const i = best, tx = tan[i * 2], ty = tan[i * 2 + 1];
      const rx = x - pos[i * 3], ry = y - pos[i * 3 + 1];
      const along = rx * tx + ry * ty, lat = (-rx * ty + ry * tx) / W[i];
      const i2 = wrapI(along >= 0 ? i + 1 : i - 1), k = i2 === i ? 0 : Math.min(1, Math.abs(along) / step);
      const z = pos[i * 3 + 2] + (pos[i2 * 3 + 2] - pos[i * 3 + 2]) * k + lat * W[i] * (BANK[i] + (BANK[i2] - BANK[i]) * k);
      let s = i * step + along - off; if (!open) { if (s < 0) s += total; if (s >= total) s -= total; }
      return { idx: i, s, lat, z, yaw: yaw[i] };
    },
    // the sharpest curvature over the next `dist` units after lap distance s (signed value of the max |k|)
    curvAhead(s, dist) { let m = 0; const i0 = T.idxAt(s), n2 = Math.ceil(dist / step); for (let o = 0; o < n2; o += 3) { const c = curv[wrapI(i0 + o)]; if (Math.abs(c) > Math.abs(m)) m = c; } return m; },
  };
  // placed features (by lap fraction)
  T.itemRows = (def.itemRows || []).map((f) => f * LEN);
  T.dash = (def.dash || []).map(([f, lat]) => ({ s: f * LEN, lat, len: 150, half: 70 }));
  // jump ramps: [fraction, lateral] (or just the fraction: the middle), on part of the road only
  T.ramps = (def.ramps || []).map((r) => { const [f, lat = 0] = Array.isArray(r) ? r : [r]; return { s: f * LEN, len: 120, lat, half: 150 }; });
  // crossings: where the course passes over itself, the upper road is a bridge (flagged per sample) - the terrain
  // follows the lower road there and the bridge gets a deck and piers
  T.bridge = new Uint8Array(N);
  {
    const near = (WALL * 2 + 300) ** 2, far = Math.ceil(3000 / step);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j += 2) {
      const along = open ? Math.abs(i - j) : Math.min(Math.abs(i - j), N - Math.abs(i - j)); if (along < far) continue;
      if ((pos[i * 3] - pos[j * 3]) ** 2 + (pos[i * 3 + 1] - pos[j * 3 + 1]) ** 2 < near && pos[i * 3 + 2] > pos[j * 3 + 2] + 200) { T.bridge[i] = 1; break; }
    }
  }
  // an elevated road (the city's flyover) is all bridge: flat ground below, a deck and piers under it
  if (def.elevated) for (let i = 0; i < N; i++) if (pos[i * 3 + 2] > 40) T.bridge[i] = 1;
  // piers: the road runs on a deck over water (a harbour pier, a river bridge)
  T.piers = (def.piers || []).map(([f0, f1]) => [f0 * LEN, f1 * LEN]);
  for (const [a, b] of T.piers) for (let i = Math.floor((a + off) / step); i <= Math.ceil((b + off) / step); i++) T.bridge[wrapI(i)] = 1;
  T.onBridge = (s) => !!T.bridge[T.idxAt(s)];
  // glider: a blue ramp launches the kart off the summit, the road is missing until gapTo (a valley under it)
  T.glider = def.glider ? { s: def.glider.ramp * LEN, len: 170, gapFrom: def.glider.ramp * LEN + 170, gapTo: def.glider.gapTo * LEN } : null;
  T.inGap = (s) => !!T.glider && s > T.glider.gapFrom && s < T.glider.gapTo;
  T.tunnels = (def.tunnels || []).map(([a, b]) => [a * LEN, b * LEN]);
  // coin lines: [fraction, lateral, count, lateral drift per coin]
  T.coins = [];
  // (each line is laid in three lanes across the road, a little staggered, so the kart in front cannot take them all)
  for (const [f, lat, n, dl = 0] of def.coins || []) for (const [lo, ds] of [[0, 0], [-210, 120], [210, 240]]) {
    const base = Math.max(-ROAD_HALF + 60, Math.min(ROAD_HALF - 60, lat + lo)), m = lo ? Math.max(3, n - 2) : n;
    if (lo && Math.abs(base - lat) < 150) continue;   // (squeezed against the edge: no room for that lane)
    for (let i = 0; i < m; i++) { const sc = f * LEN + ds + i * 70, la = Math.max(-ROAD_HALF + 50, Math.min(ROAD_HALF - 50, base + dl * i)); if (Math.abs(la) < T.islandAt(sc) + 40) continue; const p = T.point(sc, la); T.coins.push({ x: p[0], y: p[1], z: p[2], s: sc }); }
  }
  // shortcuts: a dirt track straight across the inside of a hairpin, from a gap in the barrier on one stretch to a gap
  // on the other (slow going without a mushroom). Given by two points on the course; the corridor runs between the
  // barriers on the facing sides.
  // Shapes (like Mario Kart 8's mix of cuts): 'straight', 'curve' (a bend away from the road), 'S' (a wiggle),
  // 'L' (straight out of the road, then a right angle - an alley), 'jump' (a boost pad, a ramp and a gap to fly over).
  T.shortcuts = (def.shortcuts || []).map((d) => {
    const l1 = T.locate(d.from[0], d.from[1]), l2 = T.locate(d.to[0], d.to[1]);
    const sideOf = (l, tx, ty) => { const i = l.idx; return Math.sign(-(tx - pos[i * 3]) * tan[i * 2 + 1] + (ty - pos[i * 3 + 1]) * tan[i * 2]) || 1; };
    const side1 = sideOf(l1, d.to[0], d.to[1]), side2 = sideOf(l2, d.from[0], d.from[1]);
    const a = T.point(l1.s, side1 * WL[l1.idx]), b = T.point(l2.s, side2 * WL[l2.idx]);
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]), cx = (b[0] - a[0]) / chord, cy = (b[1] - a[1]) / chord;
    const clear = (x, y) => { const l = T.locate(x, y); return Math.abs(l.lat) > WL[l.idx] + 120; };
    // which way is away from the road (for bends)
    const mid = (o) => [a[0] + (b[0] - a[0]) / 2 - cy * o, a[1] + (b[1] - a[1]) / 2 + cx * o];
    const away = Math.abs(T.locate(...mid(150)).lat) > Math.abs(T.locate(...mid(-150)).lat) ? 1 : -1;
    const shape = d.shape || (d.kind ? 'lead' : 'straight'), amt = d.amt || 260;
    let pts;
    const offPts = (f) => { const out = []; for (let i = 0; i <= 16; i++) { const t = i / 16, o = f(t) * away; out.push([a[0] + (b[0] - a[0]) * t - cy * o, a[1] + (b[1] - a[1]) * t + cx * o, a[2] + (b[2] - a[2]) * t]); } return out; };
    if (shape === 'curve') pts = offPts((t) => amt * Math.sin(Math.PI * t));
    else if (shape === 'cut') pts = offPts((t) => (d.amt || 120) * Math.sin(Math.PI * t));   // open rough ground inside the bend (Mario Kart's usual mushroom cut)
    else if (shape === 'S') pts = offPts((t) => amt * (Math.sin(Math.PI * t) + 0.75 * Math.sin(2 * Math.PI * t)));
    else if (shape === 'L') {
      // straight out of the first stretch (square to it), then turn onto the second
      const i1 = l1.idx, nx = -tan[i1 * 2 + 1] * side1, ny = tan[i1 * 2] * side1, out = (b[0] - a[0]) * nx + (b[1] - a[1]) * ny;
      const c = [a[0] + nx * out, a[1] + ny * out, (a[2] + b[2]) / 2];
      pts = [a, c, b];
    } else if (d.via) {
      // a route of its own: through the given points (the ground drops / rises evenly along it)
      const raw = [a, ...d.via.map((v) => [v[0], v[1], 0]), b]; let tot = 0; const cum = [0];
      for (let i = 1; i < raw.length; i++) { tot += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]); cum.push(tot); }
      pts = raw.map((p, i) => [p[0], p[1], a[2] + (b[2] - a[2]) * (cum[i] / tot)]);
    } else if (shape === 'lead') {
      // leave the road at a slant and join the other stretch at a slant (no hard turn in or out at speed)
      const D = d.lead || 750, i1 = l1.idx, i2 = l2.idx;
      const t1x = tan[i1 * 2], t1y = tan[i1 * 2 + 1], t2x = tan[i2 * 2], t2y = tan[i2 * 2 + 1];
      const o1x = -t1y * side1, o1y = t1x * side1, o2x = -t2y * side2, o2y = t2x * side2;   // outwards from each stretch
      // the slant: turned most of the way towards the straight middle already, so each bend onto / off it is gentle
      // (about 20 degrees); worked out a few times over, as the middle moves with the slants
      let ang1 = 35 * Math.PI / 180, ang2 = ang1, p1, p2;
      const place = () => {
        p1 = [a[0] + (t1x * Math.cos(ang1) + o1x * Math.sin(ang1)) * D, a[1] + (t1y * Math.cos(ang1) + o1y * Math.sin(ang1)) * D, 0];
        p2 = [b[0] + (-t2x * Math.cos(ang2) + o2x * Math.sin(ang2)) * D, b[1] + (-t2y * Math.cos(ang2) + o2y * Math.sin(ang2)) * D, 0];
      };
      place();
      if (!d.leadAngle) for (let it = 0; it < 4; it++) {
        const mx = p2[0] - p1[0], my = p2[1] - p1[1], lim = (v) => Math.min(110, Math.max(25, v)) * Math.PI / 180;
        ang1 = lim(Math.atan2(mx * o1x + my * o1y, mx * t1x + my * t1y) * 180 / Math.PI - 20);
        ang2 = lim(Math.atan2(-(mx * o2x + my * o2y), mx * t2x + my * t2y) * 180 / Math.PI - 20);
        place();
      } else { ang1 = ang2 = d.leadAngle * Math.PI / 180; place(); }
      const tot = Math.hypot(p1[0] - a[0], p1[1] - a[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(b[0] - p2[0], b[1] - p2[1]);
      p1[2] = a[2] + (b[2] - a[2]) * (D / tot); p2[2] = a[2] + (b[2] - a[2]) * (1 - D / tot);
      pts = [a, p1, p2, b];
    } else pts = [a, b];
    // fall back to a straight cut if a shape would touch the road
    const bad = d.via ? false : shape === 'lead' ? !clear((pts[1][0] + pts[2][0]) / 2, (pts[1][1] + pts[2][1]) / 2) : pts.some((p, i) => { const t = i / (pts.length - 1); return t > 0.2 && t < 0.8 && !clear(p[0], p[1]); }) || (pts.length === 3 && !clear(pts[1][0], pts[1][1]));
    if (bad) pts = [a, b];
    const segs = []; let len = 0;
    for (let i = 0; i < pts.length - 1; i++) { const p = pts[i], q = pts[i + 1], l = Math.hypot(q[0] - p[0], q[1] - p[1]); segs.push({ p, q, l, at: len, ux: (q[0] - p[0]) / l, uy: (q[1] - p[1]) / l, yaw: Math.atan2(q[1] - p[1], q[0] - p[0]) }); len += l; }
    const jump = shape === 'jump';
    const sc = { s1: l1.s, s2: l2.s, side1, side2, a, b, pts, segs, len, half: d.half || (shape === 'cut' ? 300 : 190), away, roof: d.roof || null, shape: bad && shape !== 'cut' ? 'straight' : shape, paved: !!d.paved, yaw: segs[0].yaw,
      ux: segs[0].ux, uy: segs[0].uy, dash: jump ? [0.12, 0.3] : null, ramp: jump ? [0.32, 0.4] : null, gap: jump ? [0.45, 0.8] : null };
    // the big shortcuts (kind): rough ground first (slow without a mushroom), then the thing that makes it quick -
    //   'jump'  a boost pad, a ramp and a gap to fly over
    //   'glide' a blue ramp that opens the glider, over a gap (water, a valley) to the far side
    //   'ledge' a narrow deck with boost pads in a row, over a drop (off the side: you fall)
    //   'pads'  a paved lane with boost pads in a row, walled
    if (d.kind) {
      // how hard it is (diff): 'easy' - walled, but the way in is rough ground, so it pays only with a mushroom;
      // 'medium' - a shorter rough start, then narrow and unfenced (off the side you fall);
      // 'hard' - no rough ground at all (anyone can take it), but very narrow and unfenced all the way, round its bends
      const U = (units) => units / len, midA = segs.length === 3 ? segs[1].at / len : 0, midB = segs.length === 3 ? segs[2].at / len : 1;
      const diff = d.diff || 'easy', baseRough = d.roughLen ?? 1900;
      const roughLen = diff === 'hard' ? 120 : diff === 'medium' ? baseRough * 0.4 : baseRough;
      // (an easy ledge is the straight middle of the way: the rough ground takes the slanted turn off the road)
      const r = Math.max(d.kind === 'ledge' && diff === 'easy' ? midA + U(450) : 0, d.rough ?? Math.min(0.6, roughLen / len));
      sc.kind = d.kind; sc.diff = diff; sc.rough = [0, r]; sc.dash = null; sc.ramp = null; sc.gap = null; sc.pads = [];
      // the jump / the glider launch sit on the straight middle, past the rough ground; boost pads after that: in a
      // row (always boosting) on the harder ones, every other one on an easy one
      const base = Math.max(r, midA + U(diff === 'easy' ? 40 : 750)), every = d.padEvery || (diff === 'easy' ? 2000 : 520);
      if (d.kind === 'jump') { sc.pads = [[base + U(20), base + U(150)]]; sc.ramp = [base + U(170), base + U(290)]; sc.gap = [base + U(300), base + U(300 + (d.gapLen || 620))]; for (let x = sc.gap[1] * len + 200; x < len - 260; x += every) sc.pads.push([U(x), U(x + 130)]); }
      else if (d.kind === 'glide') { sc.pads = [[base + U(20), base + U(150)]]; sc.glide = [base + U(170), base + U(330)]; sc.gap = [base + U(340), 1 - U(d.landLen || 420)]; }
      else { for (let x = (diff === 'easy' ? r : Math.max(r, midA + U(300))) * len + 60; x < len - 260; x += every) sc.pads.push([U(x), U(x + 130)]); }   // (not before the bend onto the middle)
      if (d.kind === 'ledge' && diff === 'easy') sc.ledge = [r, Math.max(r + U(400), midB - U(60))];
      // narrow and unfenced along the straight middle (the slanted turns off and on the road stay wide); a jump's gap
      // and a glide are flown over it
      if (diff !== 'easy') sc.ledge = [Math.max(r, midA + U(650)), d.kind === 'glide' ? sc.glide[0] : midB - U(250)];
      sc.narrow = d.half || (diff === 'hard' ? 95 : diff === 'medium' ? 125 : 160);   // the width of its narrow, unfenced part
      sc.paved = d.kind !== 'jump' && d.kind !== 'glide' ? true : !!d.paved;
    }
    // a route: another way round, as wide as a lane or two, walled, nothing to slow you on the way in - its own
    // surface (an icy lake, a village lane) is what makes it different
    if (d.route) { sc.route = true; sc.kind = 'route'; sc.rough = [0, 0]; sc.pads = []; sc.half = d.half || 230; sc.paved = true; sc.diff = 'easy'; }
    sc.surface = d.surface || null; sc.boxesAt = d.boxesAt || null;
    return sc;
  });
  // where a kart is relative to a shortcut: u along it (0 at the first gap, 1 at the second), d sideways from the
  // nearest piece, z of its ground, and the direction of that piece
  T.scLocal = (sc, x, y) => {
    let best = null;
    for (let i = 0; i < sc.segs.length; i++) {
      const g = sc.segs[i], rx = x - g.p[0], ry = y - g.p[1];
      let along = rx * g.ux + ry * g.uy;
      const first = i === 0, last = i === sc.segs.length - 1;
      const cl = Math.min(Math.max(along, first ? -Infinity : 0), last ? Infinity : g.l);
      const px = g.p[0] + g.ux * cl, py = g.p[1] + g.uy * cl, dist = Math.hypot(x - px, y - py);
      if (!best || dist < best.dist) best = { dist, u: (g.at + along) / sc.len, d: -rx * g.uy + ry * g.ux, yaw: g.yaw };
    }
    // ground: along the polyline
    const uu = Math.min(1, Math.max(0, best.u)), tl = uu * sc.len; let z = sc.b[2];
    for (const g of sc.segs) if (tl <= g.at + g.l) { const f = (tl - g.at) / g.l; z = g.p[2] + (g.q[2] - g.p[2]) * f; break; }
    best.z = z;
    return best;
  };
  // a point on a shortcut's centre line at u (and sideways d)
  T.scPoint = (sc, u, d = 0) => {
    const tl = Math.min(1, Math.max(0, u)) * sc.len;
    for (const g of sc.segs) if (tl <= g.at + g.l + 1e-6) { const f = (tl - g.at) / g.l; return [g.p[0] + (g.q[0] - g.p[0]) * f - g.uy * d, g.p[1] + (g.q[1] - g.p[1]) * f + g.ux * d, g.p[2] + (g.q[2] - g.p[2]) * f, g.yaw]; }
    const g = sc.segs[sc.segs.length - 1]; return [g.q[0] - g.uy * d, g.q[1] + g.ux * d, g.q[2], g.yaw];
  };
  // the barrier is open where a shortcut leaves the course
  // its half-width at u (narrow along a ledge)
  T.scHalf = (sc, u) => (sc.ledge && u > sc.ledge[0] && u < sc.ledge[1] ? sc.narrow : sc.half);
  T.inShortcut = (x, y, m = 0) => T.shortcuts.findIndex((sc) => { const r = T.scLocal(sc, x, y); return r.u > -0.05 && r.u < 1.05 && Math.abs(r.d) < T.scHalf(sc, r.u) - m; });
  T.wallGap = (s, side) => { if (!T.shortcuts.length) return false; const p = T.point(s, side * T.wallAt(s)); return T.inShortcut(p[0], p[1], -10) >= 0; };
  // clear of every shortcut by margin (for placing trees, buildings...)
  T.scClear = (x, y, m) => !T.shortcuts.some((sc) => { const r = T.scLocal(sc, x, y); return r.u > -0.2 && r.u < 1.2 && Math.abs(r.d) < sc.half + m; });
  // moving obstacles (one kind per course, like Mario Kart 8's): things rolling down a climb towards the karts
  // (boulders, snowballs, beach balls), or cars driving along with the traffic. Given by two points or two lap fractions.
  const KIND = { rock: { R: 80, v: 820, every: 1.6, down: true, hit: 'tumble' }, snowball: { R: 75, v: 760, every: 1.5, down: true, hit: 'tumble' },
    ball: { R: 70, v: 700, every: 2.4, down: true, hit: 'spin' }, car: { R: 62, v: 640, every: 2.0, down: false, hit: 'spin' } };
  T.hazards = (def.hazards || (def.boulders ? [{ kind: 'rock', ...def.boulders }] : [])).map((h) => {
    const sAt = (v) => (Array.isArray(v) ? T.locate(v[0], v[1]).s : v * LEN);
    const lo = sAt(h.from ?? h.lo), hi = sAt(h.to ?? h.hi), k = KIND[h.kind || 'rock'];
    return { kind: h.kind || 'rock', lo, hi, len: hi - lo, ...k, lanes: h.kind === 'car' ? [-170, 150, -60, 200, -200, 40] : [-200, 60, 230, -90, 150, -240, 10, 200, -150] };
  });
  T.boulders = T.hazards[0] || null;
  // patches of a different surface on the road: [{ from, to (lap fractions), kind: 'slush'|'ice'|'water', lat: [lo, hi] }]
  T.surfaces = (def.surfaces || []).map((q) => ({ s0: q.from * LEN, s1: q.to * LEN, kind: q.kind, lo: q.lat ? q.lat[0] : -9999, hi: q.lat ? q.lat[1] : 9999 }));
  T.surfaceAt = (s, lat) => { for (const q of T.surfaces) if (s > q.s0 && s < q.s1 && lat > q.lo && lat < q.hi) return q.kind; return null; };
  // a drawbridge (def.drawbridge: { at, len, every, up }): a leaf of the road over a canal that lifts now and then -
  // up, it is a ramp to fly off
  if (def.drawbridge) { const D = def.drawbridge; T.drawbridge = { s0: D.at * LEN, L: D.len || 520, every: D.every || 11, up: D.up || 5, max: (D.angle || 15) * Math.PI / 180 }; }
  T.inLeaf = (s) => !!T.drawbridge && s > T.drawbridge.s0 && s < T.drawbridge.s0 + T.drawbridge.L;
  // a railway crossing: a train runs across the road now and then (rails square to the road at that point)
  if (def.train) {
    const D = def.train, sx = D.at * LEN, p = T.point(sx, 0), i = T.idxAt(sx);
    T.train = { s: sx, x: p[0], y: p[1], z: p[2], tx: tan[i * 2], ty: tan[i * 2 + 1], ax: -tan[i * 2 + 1], ay: tan[i * 2], every: D.every || 12, v: D.v || 2300, cars: D.cars || 5, carLen: 300, span: D.span || 12000, half: 62, side: D.side || 1, lead: D.lead || 2.2 };
    T.train.len = T.train.cars * T.train.carLen;
  }
  // trees standing in the open ground beside the road (def.trees: how many per 1000 of road), solid: the kart bumps
  // off them. Laid out the same for everyone (a fixed pattern), clear of the shortcuts and the road itself
  T.trees = [];
  if (def.trees) {
    let seed = 1234567; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const n = Math.round(LEN / 1000 * def.trees);
    for (let t = 0; t < n * 4 && T.trees.length < n; t++) {
      const sx = rnd() * LEN, side = rnd() < 0.5 ? 1 : -1, i = T.idxAt(sx), inner = ROAD_HALF + CURB + 90, outer = WL[i] - 70; if (outer - inner < 60) continue;
      const lat = side * (inner + rnd() * (outer - inner)), p = T.point(sx, lat), r = 38 + rnd() * 22;
      if (!T.scClear(p[0], p[1], r + 60)) continue;
      if (T.trees.some((q) => (q.x - p[0]) ** 2 + (q.y - p[1]) ** 2 < (q.r + r + 120) ** 2)) continue;
      if (T.inGap(sx) || T.onBridge(sx) || T.tunnels.some(([a, b]) => sx > a - 300 && sx < b + 300)) continue;
      T.trees.push({ x: p[0], y: p[1], z: p[2], r, k: rnd() });
    }
  }
  T.railClear = (x, y, m) => !T.train || Math.abs((x - T.train.x) * T.train.tx + (y - T.train.y) * T.train.ty) > T.train.half + m;
  return T;
}

// how far the drawbridge leaf is lifted at time t (radians; 0 = down, flat with the road)
export function bridgeAngle(T, t) {
  const B = T.drawbridge; if (!B) return 0;
  const tt = (t + 60) % B.every, rise = 1.2;   // it rises, stays up, comes down
  const f = tt < rise ? tt / rise : tt < rise + B.up ? 1 : tt < 2 * rise + B.up ? 1 - (tt - rise - B.up) / rise : 0;
  return B.max * f * f * (3 - 2 * f);
}

// the train at time t: where its middle is along the rails (from the crossing; null between trains), and whether the
// crossing is closed (the train is near or on it)
export function trainAt(T, t) {
  const R = T.train; if (!R) return null;
  // (each cycle starts a few seconds before the train comes into sight, so the gates are down well before it arrives)
  const tt = ((t + 60) % R.every) - R.lead, uv = -R.span / 2 + tt * R.v, u = R.side * uv;
  const on = tt >= 0 && uv < R.span / 2;
  const toArrive = (-R.len / 2 - 80 - uv) / R.v;
  return { u: on ? u : null, closed: toArrive < R.lead + 0.4 && uv < R.len / 2 + 150 };
}

// the moving obstacles at time t: [{ x, y, z (centre), s, lat, n, roll, h (its kind) }]
export function bouldersAt(T, t) {
  const out = [];
  for (const B of T.hazards || []) {
    const tt = t + 60, n1 = Math.floor(tt / B.every), n0 = Math.floor((tt - B.len / B.v) / B.every);
    for (let n = n0; n <= n1; n++) {
      const age = tt - n * B.every; if (age < 0 || age * B.v > B.len) continue;
      const s = B.down ? B.hi - age * B.v : B.lo + age * B.v, lat = B.lanes[((n % B.lanes.length) + B.lanes.length) % B.lanes.length], p = T.point(s, lat);
      out.push({ x: p[0], y: p[1], z: p[2] + (B.kind === 'car' ? 0 : B.R), s, lat, n, age, roll: age * B.v / B.R, h: B });
    }
  }
  return out;
}

// ---- the courses ----
export const COURSES = {
  seaside: {
    title: 'シーサイドサーキット',
    blurb: '8の字のコース。スタートの前後は砂浜を自由に走れるが、波打ち際の浅瀬は遅い。真ん中の橋で自分の走った道の上を渡る。岬のトンネル、丘の上からグライダーで入り江を越える',
    points: [[-3000, -1500, 0], [0, 0, 0], [2600, 1600, 60], [5200, 2400, 200], [6800, 600, 300], [6000, -1800, 360], [3600, -2600, 400], [1200, -1200, 420], [-1200, 1200, 440], [-3600, 2600, 560], [-6000, 2700, 700], [-7200, 800, 520], [-6600, -1400, 250], [-5200, -2400, 80]],
    itemRows: [0.06, 0.28, 0.52, 0.90],
    dash: [[0.12, 0], [0.42, -140], [0.66, 140], [0.96, 0]],
    ramps: [0.44],
    glider: { ramp: 0.765, gapTo: 0.86 },
    tunnels: [[0.30, 0.345]],
    // its thing: the beach - by the sea the barrier stands far back: firm sand you can run fast on, and shallow water at
    // the edge of the sea that drags (the sea is on the right going round)
    field: 1500,
    walls: [[0.06, 0.93, 540], [0.985, 1.0, 540], [0.0, 0.012, 540]],
    surfaces: [{ from: 0.93, to: 1.0, kind: 'sand', lat: [-950, -340] }, { from: 0.0, to: 0.06, kind: 'sand', lat: [-950, -340] }, { from: 0.93, to: 1.0, kind: 'water', lat: [-1600, -950] }, { from: 0.0, to: 0.06, kind: 'water', lat: [-1600, -950] }],
    // and the glider over the cove
    shortcuts: [{ from: [3098, 1835], to: [4733, -2489], kind: 'glide', roughLen: 1300, diff: 'hard' }, { from: [-3235, 2468], to: [-6429, -1648], kind: 'glide', roughLen: 1200 }],
    coins: [[0.02, 0, 6], [0.15, -170, 5, 30], [0.21, 160, 5], [0.37, 0, 5], [0.47, -160, 5, 40], [0.58, 0, 6], [0.69, 170, 5], [0.88, -150, 5, 40], [0.94, 160, 5]],
    theme: 'seaside',
  },
  snow: {
    title: 'スノーピーク',
    blurb: '雪山のコース。山頂からグライダーで凍った谷を越え、ふもとでは道が雪の島で左右に分かれる。スタート地点の橋の下をくぐって登り返す',
    points: [[-1800, 0, 400], [1500, 0, 430], [4500, 800, 480], [6200, 3000, 620], [4800, 5200, 800], [2000, 5600, 900], [-1000, 5000, 520], [-3600, 4500, 300], [-5600, 3800, 200], [-5800, 2400, 140], [-4000, 1600, 90], [-1200, 1600, 60], [1400, 1600, 40], [3000, 600, 20], [3500, -1800, 0], [1000, -3300, 60], [-2600, -3300, 200], [-5200, -2000, 330], [-4600, -300, 380]],
    itemRows: [0.05, 0.22, 0.52, 0.82],
    dash: [[0.12, 0], [0.25, -140], [0.58, 210], [0.88, 0]],
    ramps: [0.615],
    glider: { ramp: 0.30, gapTo: 0.40 },
    tunnels: [[0.75, 0.80]],
    // its thing: the road splits round a snowy island; boost pads and ramps to jump across the ice
    splits: [[0.51, 0.605]],
    shortcuts: [{ from: [5912, 2216], to: [5893, 4033], shape: 'jump' }, { from: [-4869, 4169], to: [-4973, 1866], shape: 'jump' }],
    coins: [[0.03, 0, 6], [0.10, 170, 5, -30], [0.17, -160, 5], [0.27, 0, 5], [0.44, 150, 5, -40], [0.55, -170, 6], [0.63, 0, 5], [0.70, 160, 5], [0.85, -150, 5, 40], [0.93, 0, 6]],
    theme: 'snow',
  },
  desert: {
    title: 'デザートキャニオン',
    blurb: '砂漠のコース。M字の形で、砂丘のこぶを次々に飛び越え、谷をグライダーで越え、細い谷の道を抜け、遺跡の岩山をくぐる',
    points: [[-4000, 0, 0], [3000, 0, 0], [5800, 1200, 20], [6400, 4300, 60], [5700, 7400, 120], [3900, 8300, 180], [2400, 7000, 240], [1500, 4800, 300], [0, 3900, 320], [-1500, 4800, 300], [-2400, 7000, 240], [-3900, 8300, 180], [-5700, 7400, 120], [-6400, 4300, 60], [-5800, 1200, 20]],
    itemRows: [0.08, 0.40, 0.66, 0.86],
    dash: [[0.12, 0], [0.28, -140], [0.52, 0], [0.82, 140]],
    ramps: [[0.20, -150], [0.72, 150]],
    tunnels: [[0.57, 0.615]],
    // its thing: gliding over the canyon, and narrow canyon passes; dry washes to cut through
    glider: { ramp: 0.30, gapTo: 0.37 },
    // and the dunes: runs of humps across the open desert - taken fast you fly from one to the next
    bumps: [[0.145, 700, 70], [0.165, 700, 85], [0.45, 800, 80], [0.47, 800, 95], [0.49, 800, 75], [0.935, 700, 60], [0.955, 700, 75]],
    widths: [[0.625, 0.69, 0.75], [0.85, 0.92, 0.75]],
    shortcuts: [{ from: [5576, 7574], to: [1512, 4817], kind: 'jump', roughLen: 800 }, { from: [-1771, 5328], to: [-6385, 4662], kind: 'jump', roughLen: 2100, diff: 'hard' }],
    coins: [[0.03, 0, 6], [0.105, -170, 5, 30], [0.25, 160, 5], [0.39, 0, 5], [0.42, -150, 5, 40], [0.535, 160, 5], [0.63, 0, 6], [0.76, -160, 5], [0.90, 150, 5, -30], [0.96, 0, 5]],
    theme: 'desert',
  },
  city: {
    title: 'ナイトシティ',
    blurb: '夜の街のコース。ビルの間の狭い直角カーブを細かく曲がり、車の走る大通りを抜け、傾いた高架の高速カーブを全開で駆け抜ける',
    points: [[100, 0, 0], [2275, 0, 0], [4450, 0, 0], [5200, 750, 0], [5200, 2850, 0], [4450, 3600, 0], [2350, 3600, 0], [1600, 4350, 0], [1600, 5500, 150], [1600, 6650, 300], [850, 7400, 300], [-850, 7400, 300], [-2550, 7400, 300], [-4250, 7400, 300], [-5000, 6650, 300], [-5000, 5500, 210], [-5000, 4350, 120], [-5000, 2850, 120], [-5000, 750, 0], [-4250, 0, 0], [-2075, 0, 0]],
    itemRows: [0.07, 0.30, 0.55, 0.88],
    dash: [[0.10, 0], [0.28, 140], [0.50, 0], [0.95, -140]],
    ramps: [0.59],
    // its thing: the elevated road's fast banked bends, against tight narrow corners down among the blocks
    banks: [[0.405, 0.475, 0.2], [0.59, 0.675, 0.2]],
    // (and traffic on a wide avenue)
    hazards: [{ kind: 'car', lo: 0.20, hi: 0.30 }],
    widths: [[0.19, 0.305, 1.4], [0.105, 0.17, 0.68], [0.31, 0.375, 0.68], [0.815, 0.875, 0.68]],
    shortcuts: [{ from: [2500, -3], to: [2047, 3727], kind: 'pads', roughLen: 1900, diff: 'hard' }, { from: [-5000, 3921], to: [-1036, 0], kind: 'pads', roughLen: 1600 }],
    coins: [[0.03, 0, 6], [0.19, -160, 5], [0.31, 0, 5], [0.42, 150, 5], [0.53, -150, 6, 40], [0.66, 0, 5], [0.75, 160, 5], [0.85, 0, 5], [0.93, -160, 6]],
    elevated: true,
    theme: 'city',
  },
};
COURSES.mountain = {
  title: 'マウンテンパス',
  blurb: '急な坂を登って一気に下る山道。上りは遅く、下りは速い。崖の細い道を加速板で抜ける近道、山頂の手前は転がってくる岩をよけながら登り、急な下り坂のジャンプ台で一気に下る',
  points: [[-3600,  0,  0], [-1000,  0,  0], [1800,  0,  30], [4000,  300,  90], [5100,  1300,  240], [5200,  2500,  420], [4600,  3400,  570], [3400,  3600,  660], [1500,  3600,  840], [700,  3600,  915], [0,  3600,  960], [-500,  3734,  980], [-866,  4100,  1000], [-1000,  4600,  1020], [-866,  5100,  1040], [-500,  5466,  1060], [0,  5600,  1080], [700,  5600,  1155], [1800,  5600,  1275], [3100,  5600,  1410], [3800,  5600,  1470], [4300,  5734,  1490], [4666,  6100,  1510], [4800,  6600,  1530], [4666,  7100,  1550], [4300,  7466,  1570], [3800,  7600,  1590], [3100,  7600,  1635], [1500,  7600,  1725], [-1000,  7600,  1875], [-3200,  7600,  1950], [-4900,  7100,  1950], [-5700,  5600,  1725], [-5700,  3700,  1125], [-5400,  2000,  450], [-4800,  700,  60]],
  itemRows: [0.10, 0.33, 0.49, 0.79],
  dash: [[0.16, 0], [0.30, -140], [0.52, 140], [0.94, 0]],
  ramps: [[0.865, -130], [0.915, 130]],
  // its thing: big climbs and drops - the hills steeper, and the slope slows you going up and speeds you coming down
  zScale: 1.45,
  slopeSpeed: 1.6,
  // and cutting across the hairpins, and the boulders rolling down the climb
  shortcuts: [{ from: [3176, 108], to: [3060, 3613], kind: 'ledge', roughLen: 1550, diff: 'medium' }, { from: [-1883, 7622], to: [-5685, 3538], kind: 'pads', roughLen: 1200 }],
  boulders: { from: [3000, 7600], to: [-1500, 7600] },
  coins: [[0.03, 0, 6], [0.13, -160, 5, 30], [0.24, 160, 5], [0.36, 0, 5], [0.47, -150, 5, 40], [0.55, 160, 5], [0.74, 0, 5], [0.80, -150, 5, 30], [0.89, 0, 5], [0.97, 150, 5]],
  theme: 'mountain',
};
// ---- the places (カップ2): ordinary roads through real-looking places ----
COURSES.port = {
  title: 'ハーバータウン',
  blurb: '海辺の港町。運河の跳ね橋はときどき上がり、上がっているときはジャンプ台になる。石だたみの道で町を回り、海に突き出た桟橋の上を走る',
  points: [[0,  2435,  152], [-528,  2666,  169], [-1250,  3077,  184], [-2210,  3469,  196], [-3309,  3644,  205], [-4358,  3487,  210], [-5169,  3005,  211], [-5643,  2300,  208], [-5804,  1509,  202], [-5763,  730,  192], [-5644,  0,  180], [-5510,  -698,  166], [-5337,  -1387,  151], [-5041,  -2055,  136], [-4545,  -2642,  122], [-3838,  -3071,  109], [-2993,  -3295,  97], [-2124,  -3335,  87], [-1330,  -3275,  79], [-639,  -3227,  73], [0,  -3267,  68], [673,  -3398,  64], [1439,  -3542,  61], [2283,  -3585,  58], [3120,  -3436,  55], [3840,  -3072,  52], [4389,  -2551,  49], [4845,  -1975,  46], [5419,  -1408,  43], [6184,  -784,  41], [6788,  0,  40], [6865,  870,  41], [6552,  1703,  44], [6072,  2475,  50], [5364,  3118,  58], [4360,  3488,  69], [3182,  3504,  83], [2050,  3219,  99], [1141,  2810,  116], [494,  2494,  134]],
  itemRows: [0.08, 0.33, 0.55, 0.88],
  dash: [[0.20, 0], [0.62, 140]],
  ramps: [[0.45, 150]],
  piers: [[0.70, 0.785]],
  // its thing: the drawbridge over the canal by the harbour - every so often it lifts, and then it is a ramp to fly off
  drawbridge: { at: 0.652, len: 520, every: 11, up: 5, angle: 15 },
  // through the warehouses on the quay
  shortcuts: [{ from: [5301, -1515], to: [2603, 3389], kind: 'ledge', roughLen: 1700, diff: 'hard' }, { from: [-1022, 2957], to: [-5599, -254], kind: 'pads', roughLen: 1200, roof: 'shed' }],
  coins: [[0.03, 0, 6], [0.14, -160, 5, 30], [0.26, 160, 5], [0.40, 0, 5], [0.50, -150, 5, 40], [0.66, 0, 5], [0.74, 150, 6], [0.84, -150, 5], [0.94, 0, 5]],
  theme: 'port',
};
COURSES.forest = {
  title: 'フォレストロード',
  blurb: '大きな木の森を抜ける土の道。道の外にも出られ、木の間を抜けて近道できるが、ぬかるみは遅い。川を丸太の橋でわたり、倒れた大木の中をくぐる',
  points: [[0,  4605,  50], [-895,  4521,  51], [-1678,  4132,  74], [-2333,  3662,  111], [-2994,  3297,  153], [-3816,  3053,  188], [-4791,  2785,  208], [-5700,  2323,  206], [-6230,  1620,  182], [-6199,  785,  141], [-5692,  0,  90], [-5016,  -636,  41], [-4490,  -1167,  4], [-4228,  -1724,  -11], [-4092,  -2378,  -1], [-3821,  -3057,  33], [-3248,  -3576,  85], [-2415,  -3791,  145], [-1513,  -3726,  203], [-708,  -3575,  247], [0,  -3568,  270], [752,  -3796,  269], [1678,  -4132,  246], [2749,  -4316,  209], [3756,  -4136,  167], [4464,  -3571,  132], [4791,  -2785,  112], [4884,  -1991,  114], [4998,  -1299,  138], [5294,  -671,  179], [5692,  0,  230], [5921,  750,  279], [5722,  1487,  316], [5045,  2056,  331], [4092,  2378,  321], [3173,  2538,  287], [2486,  2738,  235], [1999,  3138,  175], [1513,  3726,  117], [851,  4299,  73]],
  itemRows: [0.07, 0.27, 0.52, 0.82],
  dash: [[0.15, 0], [0.45, -140], [0.72, 140]],
  ramps: [[0.50, -150]],
  piers: [[0.325, 0.36]],
  tunnels: [[0.60, 0.64]],
  // its thing: no fence close by - the forest floor beside the road is open, with big trees standing in it to weave
  // between (solid), and mud on the inside of some bends. Fenced only by the river bridge and the hollow log
  field: 1300,
  walls: [[0.315, 0.37, 540], [0.59, 0.65, 540]],
  trees: 7,
  surfaces: [
    { from: 0.19, to: 0.24, kind: 'mud', lat: [30, 340] },
    { from: 0.755, to: 0.81, kind: 'mud', lat: [30, 340] },
    { from: 0.89, to: 0.925, kind: 'mud', lat: [-340, -30] },
  ],
  // paths between the trees
  shortcuts: [{ from: [-2417, 3609], to: [-4253, -1648], kind: 'jump', roughLen: 1300, diff: 'medium' }, { from: [4915, -1736], to: [2271, 2879], kind: 'jump', roughLen: 1400 }],
  coins: [[0.03, 0, 6], [0.12, 160, 5, -30], [0.22, -150, 5], [0.34, 0, 5], [0.42, 150, 5, -40], [0.57, 0, 5], [0.68, -160, 5], [0.78, 0, 6], [0.92, 150, 5]],
  theme: 'forest',
};
COURSES.street = {
  title: 'ショッピングストリート',
  blurb: 'お店の並ぶ昼の商店街。途中で道が3本に分かれる（大通り・アイテムのある細い路地・石だたみの広場）。直角の角をいくつも曲がり、ガラス屋根のアーケードを駆け抜ける',
  points: [[-4500,  1230,  0], [-4500,  410,  0], [-4500,  -410,  0], [-4500,  -1230,  0], [-4500,  -2050,  0], [-4441,  -2466,  0], [-4262,  -2762,  0], [-3966,  -2941,  0], [-3550,  -3000,  0], [-2662,  -3000,  0], [-1775,  -3000,  0], [-887,  -3000,  0], [0,  -3000,  0], [888,  -3000,  0], [1775,  -3000,  0], [2663,  -3000,  0], [3550,  -3000,  0], [3966,  -2941,  0], [4263,  -2762,  0], [4441,  -2466,  0], [4500,  -2050,  0], [4500,  -1230,  0], [4500,  -410,  0], [4500,  410,  0], [4500,  1230,  0], [4500,  2050,  0], [4441,  2466,  0], [4263,  2763,  0], [3966,  2941,  0], [3550,  3000,  0], [2450,  3000,  0], [2034,  2941,  0], [1738,  2763,  0], [1559,  2466,  0], [1500,  2050,  0], [1500,  1150,  0], [1441,  734,  0], [1263,  438,  0], [966,  259,  0], [550,  200,  0], [-550,  200,  0], [-966,  259,  0], [-1262,  438,  0], [-1441,  734,  0], [-1500,  1150,  0], [-1500,  2050,  0], [-1559,  2466,  0], [-1737,  2763,  0], [-2034,  2941,  0], [-2450,  3000,  0], [-3550,  3000,  0], [-3966,  2941,  0], [-4262,  2763,  0], [-4441,  2466,  0], [-4500,  2050,  0]],
  itemRows: [0.05, 0.27, 0.47, 0.90],
  dash: [[0.20, 0], [0.52, -140]],
  ramps: [0.33],
  tunnels: [[0.725, 0.785]],
  // its thing: past the south-east block the way splits three - the main street round the corner, a narrow back alley
  // with right-angle turns and item boxes, and straight across the cobbled square (short, but the cobbles slow you)
  // - and a shortcut through the arcade at the south-west corner
  shortcuts: [
    { from: [1450, -3000], to: [4500, 900], route: true, via: [[1450, -1200], [3000, -1200], [3000, 500]], half: 160, boxesAt: [0.55] },
    { from: [2700, -3000], to: [4500, -1000], route: true, surface: 'cobble', half: 300 },
    { from: [-4500, 942], to: [-547, -3000], kind: 'pads', roughLen: 1200, roof: 'shed' },
  ],
  coins: [[0.03, 0, 6], [0.13, 160, 5], [0.23, -150, 5, 30], [0.37, 0, 5], [0.45, 150, 5], [0.57, -160, 5], [0.68, 0, 5], [0.83, 150, 5], [0.95, -150, 5]],
  theme: 'street',
};
COURSES.ruins = {
  title: 'エンシェントルーインズ',
  blurb: '森にうもれた古い遺跡。遺跡の中を抜ける近い道は石の玉が転がってくる。外側を回る道は遠いが安全。石のアーチをくぐって高台へ登り、ふもとの長い洞窟を光る水晶の間を抜ける',
  points: [[0,  4032,  566], [-846,  3838,  516], [-1656,  3639,  462], [-2450,  3395,  405], [-3201,  3052,  348], [-3840,  2578,  291], [-4285,  1979,  237], [-4482,  1305,  188], [-4433,  625,  144], [-4200,  0,  108], [-3881,  -548,  79], [-3570,  -1040,  60], [-3315,  -1531,  51], [-3097,  -2079,  52], [-2841,  -2709,  62], [-2450,  -3395,  82], [-1847,  -4060,  112], [-1014,  -4602,  149], [0,  -4928,  194], [1099,  -4986,  244], [2175,  -4780,  298], [3150,  -4365,  355], [3998,  -3812,  412], [4740,  -3182,  469], [5415,  -2501,  523], [6043,  -1760,  572], [6597,  -931,  616], [7000,  0,  652], [7148,  1008,  681], [6954,  2025,  700], [6385,  2949,  709], [5483,  3681,  708], [4358,  4155,  698], [3150,  4365,  678], [1983,  4359,  648], [930,  4221,  611]],
  itemRows: [0.06, 0.38, 0.58, 0.85],
  dash: [[0.15, 0], [0.50, 140], [0.70, -140]],
  ramps: [[0.45, -140]],
  tunnels: [[0.21, 0.33]],
  // its thing: through the old ruins or round the outside - the road through is shorter, but stone balls come rolling
  // down it at you; the way round outside the ruin walls is longer and safe
  hazards: [{ kind: 'rock', lo: 0.415, hi: 0.565 }],
  // hidden stone passages (and that way round)
  shortcuts: [{ from: [-1122, 3773], to: [-3420, -1314], kind: 'jump', roughLen: 900, diff: 'medium' }, { from: [6448, -1185], to: [4579, 4086], kind: 'jump', roughLen: 1200 }, { from: [-578, -4777], to: [5261, -2666], route: true, via: [[800, -5900], [2600, -6400], [4800, -5600], [5900, -4000]], half: 260 }],
  coins: [[0.03, 0, 6], [0.11, -160, 5, 30], [0.26, 0, 6], [0.36, 150, 5], [0.48, 0, 5], [0.63, -150, 5, 40], [0.75, 150, 5], [0.88, 0, 5], [0.95, -150, 5]],
  theme: 'ruins',
};
// ---- 雪の温泉街: a winter hot-spring town. Its play: three ways round the frozen lake (the road round it, straight
// across the slippery ice, or the village lanes with item boxes), slush on the inside of the bends, and a railway
// crossing where a train goes through now and then ----
COURSES.onsen = {
  title: 'ゆけむり温泉街',
  blurb: '雪の温泉街。凍った湖は 湖をまわる道・すべる氷の上・村の路地の3つに分かれる。カーブの内側はシャーベット雪で遅くなり、山の上の踏切では列車が通る',
  points: [[0, 0, 0], [1230, 0, 0], [2460, 0, 0], [3690, 0, 0], [4700, 170, 0], [5700, -170, 0], [6650, 220, 20], [7300, 850, 140], [7600, 1600, 160], [7708, 2624, 112], [7462, 3854, 110], [6724, 4838, 110], [5576, 5330, 112], [4346, 5166, 140], [3450, 5080, 230], [2600, 5250, 330], [2000, 5550, 380], [1300, 5550, 400], [800, 5684, 412], [434, 6050, 423], [300, 6550, 435], [434, 7050, 447], [800, 7416, 458], [1300, 7550, 470], [2000, 7550, 495], [2700, 7550, 520], [3300, 7550, 545], [3800, 7684, 556], [4166, 8050, 567], [4300, 8550, 578], [4166, 9050, 588], [3800, 9416, 599], [3300, 9550, 610], [2500, 9550, 630], [1500, 9550, 700], [200, 9550, 640], [-1300, 9550, 650], [-2800, 9450, 700], [-3900, 9050, 610], [-4800, 8100, 470], [-5084, 6560, 300], [-4592, 5248, 200], [-5166, 3936, 120], [-4756, 2624, 85], [-3936, 1394, 30], [-2706, 492, 5], [-1394, 82, 0]],
  // narrow town streets, a wider road round the lake; the hairpins and the downhill bends banked
  baseWidth: 0.72,
  // out of town the barrier stands well back: snow fields beside the road to cut across (slowly) - in town, close
  field: 1500,
  walls: [[0.0, 0.1, 540], [0.94, 1.0, 540]],
  // and a fork on the way down, round a snowy island
  splits: [[0.70, 0.735]],
  // humps to fly over: two on the main street, one on the road round the lake, one at the top, a big one going down
  bumps: [[0.03, 800, 70], [0.065, 800, 80], [0.25, 900, 85], [0.585, 900, 90], [0.745, 1000, 110], [0.895, 800, 60]],
  widths: [[0.0, 0.1, 0.85], [0.92, 1.0, 0.85], [0.17, 0.31, 1.2]],
  banks: [[0.385, 0.445, 0.22], [0.49, 0.555, 0.22], [0.775, 0.865, 0.16], [0.20, 0.30, 0.08]],
  itemRows: [0.095, 0.36, 0.57, 0.82],
  dash: [[0.33, 0], [0.66, -140], [0.93, 120]],
  // the two other ways round the lake: straight over the ice (short, but it slides), and the village lanes
  shortcuts: [
    { from: [7699, 2756], to: [5278, 5334], route: true, surface: 'ice', half: 260 },
    { from: [6754, 449], to: [4095, 5086], route: true, via: [[5600, 1450], [4300, 2550], [3700, 4000]], half: 210, boxesAt: [0.45] },
  ],
  surfaces: [
    { from: 0.39, to: 0.44, kind: 'slush', lat: [-340, -30] },
    { from: 0.50, to: 0.55, kind: 'slush', lat: [30, 340] },
    { from: 0.80, to: 0.825, kind: 'slush', lat: [-340, -30] },
    { from: 0.835, to: 0.86, kind: 'slush', lat: [30, 340] },
  ],
  train: { at: 0.665, every: 13, v: 1300, cars: 4, span: 4400, lead: 2.2 },
  lake: { x: 6250, y: 3700, rx: 850, ry: 1150, z: 106, frozen: true },
  coins: [[0.03, 0, 5], [0.12, 0, 5], [0.36, 0, 5], [0.52, 0, 5], [0.64, 0, 5], [0.72, 0, 5], [0.86, 0, 5], [0.95, 0, 5]],
  theme: 'onsen',
};
// ---- いろは坂: a mountain road run once, from the lake at the top down the hairpins to the foot ----
// The road is laid out like a turtle: ['S', len] straight on, ['C', deg, R] a bend (+ = left), ['U', side] a hairpin
// (radius 1000, +1 left / -1 right). It drops steadily (grade) all the way down; every hairpin is noted.
function turtle(ops, { x = 0, y = 0, h = 0, z = 4100, grade = 0.036 } = {}) {
  const pts = [[x, y, z]], pins = []; let dist = 0;
  const add = (nx, ny, d) => { dist += d; x = nx; y = ny; pts.push([Math.round(x), Math.round(y), Math.round(z - dist * grade)]); };
  for (const op of ops) {
    if (op[0] === 'S') { const n = Math.max(1, Math.round(op[1] / 1000)); for (let i = 0; i < n; i++) add(x + Math.cos(h) * op[1] / n, y + Math.sin(h) * op[1] / n, op[1] / n); continue; }
    const [deg, R] = op[0] === 'U' ? [180 * op[1], 1000] : [op[1], op[2]];
    const side = Math.sign(deg), ang = Math.abs(deg) * Math.PI / 180, n = Math.max(2, Math.round(ang * R / 520));
    const cx = x - Math.sin(h) * R * side, cy = y + Math.cos(h) * R * side, from = [x, y];
    for (let i = 1; i <= n; i++) { const a = h + side * ang * i / n; add(cx + Math.sin(a) * R * side, cy - Math.cos(a) * R * side, ang * R / n); }
    h += side * ang;
    if (op[0] === 'U') pins.push({ from, to: [x, y], c: [cx, cy], cut: !!op[2] });
  }
  return { pts, pins };
}
{
  const U = (side, cut) => ['U', side, cut];
  const { pts, pins } = turtle([
    ['S', 5000], ['C', -35, 3500], ['S', 2500], ['C', 35, 3500], ['S', 2000],                                  // along the lake, then into the woods
    U(-1), ['S', 4200], U(1, true), ['S', 4200], U(-1, true), ['S', 3600], U(1), ['S', 3000],                    // the first flight of hairpins
    ['C', -25, 4000], ['S', 5000], ['C', 25, 4000], ['S', 2000],                                               // across the mountainside
    U(-1, true), ['S', 3800], U(1), ['S', 4600], U(-1, true), ['S', 3400], U(1, true), ['S', 3000],              // the second flight
    ['C', -30, 3000], ['S', 3000], ['C', 30, 3000], ['S', 1500],
    U(-1, true), ['S', 3600], U(1), ['S', 3600], U(-1, true), ['S', 7000],                                     // the last ones, then down to the foot
  ]);
  COURSES.iroha = {
    title: 'いろは坂',
    blurb: '紅葉の山道を、湖のほとりから ふもとまで一気に下る1本道（3つの区間）。いろは48文字の看板が立つヘアピンカーブが続き、内側の斜面はキノコで横切れる',
    open: true, runIn: 1500, runOut: 1500,
    points: pts,
    itemRows: [0.05, 0.15, 0.24, 0.33, 0.43, 0.53, 0.62, 0.71, 0.81, 0.90],
    dash: [[0.09, 0], [0.27, -140], [0.45, 140], [0.58, 0], [0.76, -140], [0.95, 0]],
    // its thing: hairpin after hairpin, and the slopes inside them to cut across with a mushroom
    shortcuts: pins.filter((p) => p.cut).map((p) => ({ from: p.from, to: p.to, shape: 'cut', half: 400 })),
    hairpins: pins.map((p) => ({ from: p.from, to: p.to, c: p.c })),
    coins: [[0.02, 0, 6], [0.07, -160, 5, 30], [0.12, 160, 5], [0.19, 0, 5], [0.28, 150, 5, -30], [0.36, -150, 5], [0.40, 0, 6], [0.48, 160, 5], [0.56, -150, 5, 30], [0.66, 0, 5], [0.74, 150, 5], [0.79, -160, 5], [0.86, 0, 6], [0.93, 150, 5, -30]],
    // 中禅寺湖 by the start, 男体山 over it
    lake: { x: 1500, y: 3500, rx: 6500, ry: 2500 },
    peak: { x: 3000, y: 13000, r: 5200, h: 5200 },
    theme: 'iroha',
  };
}
export const COURSE_LIST = Object.entries(COURSES).map(([id, c]) => ({ id, title: c.title, blurb: c.blurb }));
// the courses in sets of four (cups), as they are listed for choosing
export const CUPS = [
  { name: 'カップ1', courses: ['seaside', 'snow', 'desert', 'city'] },
  { name: 'カップ2', courses: ['port', 'forest', 'street', 'ruins'] },
  { name: 'カップ3', courses: ['mountain', 'iroha', 'onsen'] },
];
