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
//        itemRows: [fraction of the lap...], dash: [[fraction, lateral]...], ramps: [fraction...], theme }
export function buildTrack(def) {
  const P = def.points, n = P.length;
  // dense polyline first, then resample at an even STEP
  const dense = [];
  for (let i = 0; i < n; i++) for (let k = 0; k < 40; k++) dense.push(catmull(P[(i - 1 + n) % n], P[i], P[(i + 1) % n], P[(i + 2) % n], k / 40));
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) { const a = dense[i - 1], b = dense[i % dense.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const total = cum[dense.length];
  const N = Math.round(total / STEP), step = total / N;
  const pos = new Float64Array(N * 3);
  let j = 0;
  for (let i = 0; i < N; i++) {
    const s = i * step;
    while (cum[j + 1] < s) j++;
    const a = dense[j], b = dense[(j + 1) % dense.length], f = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    for (let c = 0; c < 3; c++) pos[i * 3 + c] = a[c] + (b[c] - a[c]) * f;
    if (pos[i * 3 + 2] < 0) pos[i * 3 + 2] = 0;   // the spline dips a little between flat points: keep the road above the sea
  }
  // tangent (2D), left normal, signed curvature (+ = turning left)
  const tan = new Float64Array(N * 2), curv = new Float64Array(N), yaw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const a = (i - 1 + N) % N, b = (i + 1) % N;
    const dx = pos[b * 3] - pos[a * 3], dy = pos[b * 3 + 1] - pos[a * 3 + 1], l = Math.hypot(dx, dy) || 1;
    tan[i * 2] = dx / l; tan[i * 2 + 1] = dy / l; yaw[i] = Math.atan2(dy, dx);
  }
  for (let i = 0; i < N; i++) {
    const a = (i - 4 + N) % N, b = (i + 4) % N;
    let d = yaw[b] - yaw[a]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    curv[i] = d / (8 * step);
  }
  const T = {
    def, title: def.title, N, step, length: total, pos, tan, curv, yaw,
    at(i) { i = ((i % N) + N) % N; return [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]; },
    idxAt(s) { return ((Math.floor(s / step) % N) + N) % N; },
    // world point at lap distance s and lateral offset lat (+ = left), with the road height
    point(s, lat = 0) {
      const f = ((s % total) + total) % total / step, i = Math.floor(f) % N, k = f - Math.floor(f), i2 = (i + 1) % N;
      const x = pos[i * 3] + (pos[i2 * 3] - pos[i * 3]) * k, y = pos[i * 3 + 1] + (pos[i2 * 3 + 1] - pos[i * 3 + 1]) * k, z = pos[i * 3 + 2] + (pos[i2 * 3 + 2] - pos[i * 3 + 2]) * k;
      return [x - tan[i * 2 + 1] * lat, y + tan[i * 2] * lat, z];
    },
    // nearest centreline spot to (x, y), searching around a hint index: { idx, s, lat, z, yaw }
    locate(x, y, hint = -1, win = 48) {
      let best = -1, bd = Infinity;
      if (hint < 0) { for (let i = 0; i < N; i += 2) { const d = (pos[i * 3] - x) ** 2 + (pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } } win = 4; hint = best; }
      for (let o = -win; o <= win; o++) { const i = (hint + o + N) % N; const d = (pos[i * 3] - x) ** 2 + (pos[i * 3 + 1] - y) ** 2; if (d < bd) { bd = d; best = i; } }
      const i = best, tx = tan[i * 2], ty = tan[i * 2 + 1];
      const rx = x - pos[i * 3], ry = y - pos[i * 3 + 1];
      const along = rx * tx + ry * ty, lat = -rx * ty + ry * tx;
      const i2 = along >= 0 ? (i + 1) % N : (i - 1 + N) % N, k = Math.min(1, Math.abs(along) / step);
      const z = pos[i * 3 + 2] + (pos[i2 * 3 + 2] - pos[i * 3 + 2]) * k;
      let s = i * step + along; if (s < 0) s += total; if (s >= total) s -= total;
      return { idx: i, s, lat, z, yaw: yaw[i] };
    },
    // the sharpest curvature over the next `dist` units after lap distance s (signed value of the max |k|)
    curvAhead(s, dist) { let m = 0; const i0 = T.idxAt(s), n2 = Math.ceil(dist / step); for (let o = 0; o < n2; o += 3) { const c = curv[(i0 + o) % N]; if (Math.abs(c) > Math.abs(m)) m = c; } return m; },
  };
  // placed features (by lap fraction)
  T.itemRows = (def.itemRows || []).map((f) => f * total);
  T.dash = (def.dash || []).map(([f, lat]) => ({ s: f * total, lat, len: 150, half: 70 }));
  T.ramps = (def.ramps || []).map((f) => ({ s: f * total, len: 120 }));
  return T;
}

// ---- the courses ----
export const COURSES = {
  seaside: {
    title: 'シーサイドサーキット',
    blurb: '海に囲まれた島のコース。丘の上のジャンプ台、くねくねの峠、長いストレート',
    points: [[-3500, 0, 0], [1500, 0, 0], [4300, 500, 0], [5400, 2400, 0], [4500, 4100, 150], [2600, 4000, 300], [1300, 2700, 400], [-600, 2300, 450], [-2000, 3400, 380], [-1400, 5300, 280], [-3600, 6600, 140], [-6000, 5700, 40], [-6300, 3000, 0], [-5300, 900, 0]],
    itemRows: [0.085, 0.43, 0.74],
    dash: [[0.05, -120], [0.82, 140], [0.885, -150]],
    ramps: [0.49],
    theme: 'seaside',
  },
};
export const COURSE_LIST = Object.entries(COURSES).map(([id, c]) => ({ id, title: c.title, blurb: c.blurb }));
