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
  // crossings: where the course passes over itself, the upper road is a bridge (flagged per sample) - the terrain
  // follows the lower road there and the bridge gets a deck and piers
  T.bridge = new Uint8Array(N);
  {
    const near = (WALL * 2 + 300) ** 2, far = Math.ceil(3000 / step);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j += 2) {
      const along = Math.min(Math.abs(i - j), N - Math.abs(i - j)); if (along < far) continue;
      if ((pos[i * 3] - pos[j * 3]) ** 2 + (pos[i * 3 + 1] - pos[j * 3 + 1]) ** 2 < near && pos[i * 3 + 2] > pos[j * 3 + 2] + 200) { T.bridge[i] = 1; break; }
    }
  }
  // an elevated road (the city's flyover) is all bridge: flat ground below, a deck and piers under it
  if (def.elevated) for (let i = 0; i < N; i++) if (pos[i * 3 + 2] > 40) T.bridge[i] = 1;
  T.onBridge = (s) => !!T.bridge[T.idxAt(s)];
  // glider: a blue ramp launches the kart off the summit, the road is missing until gapTo (a valley under it)
  T.glider = def.glider ? { s: def.glider.ramp * total, len: 170, gapFrom: def.glider.ramp * total + 170, gapTo: def.glider.gapTo * total } : null;
  T.inGap = (s) => !!T.glider && s > T.glider.gapFrom && s < T.glider.gapTo;
  T.tunnels = (def.tunnels || []).map(([a, b]) => [a * total, b * total]);
  // coin lines: [fraction, lateral, count, lateral drift per coin]
  T.coins = [];
  for (const [f, lat, n, dl = 0] of def.coins || []) for (let i = 0; i < n; i++) { const sc = f * total + i * 70, p = T.point(sc, lat + dl * i); T.coins.push({ x: p[0], y: p[1], z: p[2], s: sc }); }
  // shortcuts: a dirt track straight across the inside of a hairpin, from a gap in the barrier on one stretch to a gap
  // on the other (slow going without a mushroom). Given by two points on the course; the corridor runs between the
  // barriers on the facing sides.
  T.shortcuts = (def.shortcuts || []).map((d) => {
    const l1 = T.locate(d.from[0], d.from[1]), l2 = T.locate(d.to[0], d.to[1]);
    const sideOf = (l, tx, ty) => { const i = l.idx; return Math.sign(-(tx - pos[i * 3]) * tan[i * 2 + 1] + (ty - pos[i * 3 + 1]) * tan[i * 2]) || 1; };
    const side1 = sideOf(l1, d.to[0], d.to[1]), side2 = sideOf(l2, d.from[0], d.from[1]);
    const a = T.point(l1.s, side1 * WALL), b = T.point(l2.s, side2 * WALL);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { s1: l1.s, s2: l2.s, side1, side2, a, b, len, ux: (b[0] - a[0]) / len, uy: (b[1] - a[1]) / len, half: d.half || 190, yaw: Math.atan2(b[1] - a[1], b[0] - a[0]) };
  });
  // where a kart is relative to a shortcut: u along it (0 at the first gap, 1 at the second), d sideways, z of its ground
  T.scLocal = (sc, x, y) => { const rx = x - sc.a[0], ry = y - sc.a[1], along = rx * sc.ux + ry * sc.uy, u = along / sc.len; return { u, d: -rx * sc.uy + ry * sc.ux, z: sc.a[2] + (sc.b[2] - sc.a[2]) * Math.min(1, Math.max(0, u)) }; };
  // the barrier is open where a shortcut leaves the course
  T.wallGap = (s, side) => T.shortcuts.some((sc) => (sc.side1 === side && Math.abs(s - sc.s1) < sc.half) || (sc.side2 === side && Math.abs(s - sc.s2) < sc.half));
  // rolling boulders: they come down a climbing stretch towards the karts, one every `every` seconds, in changing lanes
  T.boulders = def.boulders ? (() => {
    const lo = T.locate(def.boulders.from[0], def.boulders.from[1]).s, hi = T.locate(def.boulders.to[0], def.boulders.to[1]).s;
    return { lo, hi, len: hi - lo, v: 820, every: 1.6, R: 80, lanes: [-200, 60, 230, -90, 150, -240, 10, 200, -150] };
  })() : null;
  return T;
}

// the boulders rolling at time t: [{ x, y, z (centre), s, n }]
export function bouldersAt(T, t) {
  const B = T.boulders, out = []; if (!B) return out;
  const tt = t + 60, n1 = Math.floor(tt / B.every), n0 = Math.floor((tt - B.len / B.v) / B.every);
  for (let n = n0; n <= n1; n++) {
    const age = tt - n * B.every; if (age < 0 || age * B.v > B.len) continue;
    const s = B.hi - age * B.v, lat = B.lanes[((n % B.lanes.length) + B.lanes.length) % B.lanes.length], p = T.point(s, lat);
    out.push({ x: p[0], y: p[1], z: p[2] + B.R, s, lat, n, roll: age * B.v / B.R });
  }
  return out;
}

// ---- the courses ----
export const COURSES = {
  seaside: {
    title: 'シーサイドサーキット',
    blurb: '8の字のコース。真ん中の橋で自分の走った道の上を渡る。岬のトンネル、丘の上からグライダーで入り江を越える',
    points: [[-3000, -1500, 0], [0, 0, 0], [2600, 1600, 60], [5200, 2400, 200], [6800, 600, 300], [6000, -1800, 360], [3600, -2600, 400], [1200, -1200, 420], [-1200, 1200, 440], [-3600, 2600, 560], [-6000, 2700, 700], [-7200, 800, 520], [-6600, -1400, 250], [-5200, -2400, 80]],
    itemRows: [0.06, 0.28, 0.52, 0.90],
    dash: [[0.12, 0], [0.42, -140], [0.66, 140], [0.96, 0]],
    ramps: [0.44],
    glider: { ramp: 0.765, gapTo: 0.86 },
    tunnels: [[0.30, 0.345]],
    coins: [[0.02, 0, 6], [0.15, -170, 5, 30], [0.21, 160, 5], [0.37, 0, 5], [0.47, -160, 5, 40], [0.58, 0, 6], [0.69, 170, 5], [0.88, -150, 5, 40], [0.94, 160, 5]],
    theme: 'seaside',
  },
  snow: {
    title: 'スノーピーク',
    blurb: '雪山のコース。山頂からグライダーで凍った谷を越え、ふもとまで下ったら、スタート地点の橋の下をくぐって登り返す',
    points: [[-1800, 0, 400], [1500, 0, 430], [4500, 800, 480], [6200, 3000, 620], [4800, 5200, 800], [2000, 5600, 900], [-1000, 5000, 520], [-3600, 4500, 300], [-5600, 3800, 200], [-5800, 2400, 140], [-4000, 1600, 90], [-1200, 1600, 60], [1400, 1600, 40], [3000, 600, 20], [3500, -1800, 0], [1000, -3300, 60], [-2600, -3300, 200], [-5200, -2000, 330], [-4600, -300, 380]],
    itemRows: [0.05, 0.22, 0.52, 0.82],
    dash: [[0.12, 0], [0.25, -140], [0.58, 140], [0.88, 0]],
    ramps: [0.60],
    glider: { ramp: 0.30, gapTo: 0.40 },
    tunnels: [[0.75, 0.80]],
    coins: [[0.03, 0, 6], [0.10, 170, 5, -30], [0.17, -160, 5], [0.27, 0, 5], [0.44, 150, 5, -40], [0.55, -170, 6], [0.63, 0, 5], [0.70, 160, 5], [0.85, -150, 5, 40], [0.93, 0, 6]],
    theme: 'snow',
  },
  desert: {
    title: 'デザートキャニオン',
    blurb: '砂漠のコース。M字の形で、真ん中の丘へ向かって大きく切れ込む。遺跡の岩山をくぐり、砂丘のジャンプ台を2つ越える',
    points: [[-4000, 0, 0], [3000, 0, 0], [5800, 1200, 20], [6400, 4300, 60], [5700, 7400, 120], [3900, 8300, 180], [2400, 7000, 240], [1500, 4800, 300], [0, 3900, 320], [-1500, 4800, 300], [-2400, 7000, 240], [-3900, 8300, 180], [-5700, 7400, 120], [-6400, 4300, 60], [-5800, 1200, 20]],
    itemRows: [0.08, 0.36, 0.66, 0.86],
    dash: [[0.12, 0], [0.28, -140], [0.52, 0], [0.82, 140]],
    ramps: [0.20, 0.72],
    tunnels: [[0.57, 0.615]],
    coins: [[0.03, 0, 6], [0.15, -170, 5, 30], [0.25, 160, 5], [0.33, 0, 5], [0.42, -150, 5, 40], [0.49, 160, 5], [0.63, 0, 6], [0.76, -160, 5], [0.90, 150, 5, -30], [0.96, 0, 5]],
    theme: 'desert',
  },
  city: {
    title: 'ナイトシティ',
    blurb: '夜の街のコース。ビルの間の直角カーブを曲がり、高架の道路へ駆け上がる。高架の上にはジャンプ台',
    points: [[100, 0, 0], [2275, 0, 0], [4450, 0, 0], [5200, 750, 0], [5200, 2850, 0], [4450, 3600, 0], [2350, 3600, 0], [1600, 4350, 0], [1600, 5500, 150], [1600, 6650, 300], [850, 7400, 300], [-850, 7400, 300], [-2550, 7400, 300], [-4250, 7400, 300], [-5000, 6650, 300], [-5000, 5500, 210], [-5000, 4350, 120], [-5000, 2850, 120], [-5000, 750, 0], [-4250, 0, 0], [-2075, 0, 0]],
    itemRows: [0.07, 0.30, 0.55, 0.88],
    dash: [[0.10, 0], [0.28, 140], [0.50, 0], [0.95, -140]],
    ramps: [0.59],
    coins: [[0.03, 0, 6], [0.19, -160, 5], [0.31, 0, 5], [0.42, 150, 5], [0.53, -150, 6, 40], [0.66, 0, 5], [0.75, 160, 5], [0.85, 0, 5], [0.93, -160, 6]],
    elevated: true,
    theme: 'city',
  },
};
COURSES.mountain = {
  title: 'マウンテンパス',
  blurb: 'ジグザグの山道を登る。ヘアピンの内側にキノコで抜けられる近道、山頂の手前は転がってくる岩をよけながら登り、急な下り坂のジャンプ台で一気に下る',
  points: [[-3600,  0,  0], [-1000,  0,  0], [1800,  0,  30], [4000,  300,  90], [5100,  1300,  240], [5200,  2500,  420], [4600,  3400,  570], [3400,  3600,  660], [1500,  3600,  840], [700,  3600,  915], [0,  3600,  960], [-500,  3734,  980], [-866,  4100,  1000], [-1000,  4600,  1020], [-866,  5100,  1040], [-500,  5466,  1060], [0,  5600,  1080], [700,  5600,  1155], [1800,  5600,  1275], [3100,  5600,  1410], [3800,  5600,  1470], [4300,  5734,  1490], [4666,  6100,  1510], [4800,  6600,  1530], [4666,  7100,  1550], [4300,  7466,  1570], [3800,  7600,  1590], [3100,  7600,  1635], [1500,  7600,  1725], [-1000,  7600,  1875], [-3200,  7600,  1950], [-4900,  7100,  1950], [-5700,  5600,  1725], [-5700,  3700,  1125], [-5400,  2000,  450], [-4800,  700,  60]],
  itemRows: [0.10, 0.33, 0.49, 0.79],
  dash: [[0.16, 0], [0.30, -140], [0.52, 140], [0.94, 0]],
  ramps: [0.865, 0.915],
  shortcuts: [{ from: [0, 3600], to: [0, 5600] }],
  boulders: { from: [3000, 7600], to: [-1500, 7600] },
  coins: [[0.03, 0, 6], [0.13, -160, 5, 30], [0.24, 160, 5], [0.36, 0, 5], [0.47, -150, 5, 40], [0.55, 160, 5], [0.74, 0, 5], [0.80, -150, 5, 30], [0.89, 0, 5], [0.97, 150, 5]],
  theme: 'mountain',
};
export const COURSE_LIST = Object.entries(COURSES).map(([id, c]) => ({ id, title: c.title, blurb: c.blurb }));
