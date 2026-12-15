// Kart race with friends: one person's browser hosts (it runs the CPUs, items, boxes, coins and places), everyone
// drives their own kart on their own computer and sends where it is. Rooms go through the same free PeerJS
// signalling server as the FPS (a short room code), the game data flows directly between the browsers.
//
// The message helpers at the top are plain functions (no DOM, no PeerJS) so tests can run host and guests in one process.
import { PHYS, STATUS, setRemotePhys, setPuppet, applyFx } from './sim.js';
import { peerSend, peerAssembler, fatalPeerError, makeRoomCode, normalizeRoomCode, RTC_CONFIG } from '../net/transport.js';

export const MAX_PEOPLE = 8;
const ROOM_PREFIX = 'arena-race-';
const r1 = (v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v);
const pack = (k, fields) => fields.map((f) => { const v = k[f]; return typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : f === 'finishT' ? v : r1(v); });
const BOOL = new Set(['air', 'glide', 'hop', 'finished', 'trick', 'offroad']);
const unpack = (a, fields) => { const o = {}; fields.forEach((f, i) => { o[f] = BOOL.has(f) ? !!a[i] : a[i]; }); return o; };
const KF = [...PHYS, ...STATUS];

// ---- host -> guests: the race as the host sees it (karts, items on the road, boxes, coins, what happened) ----
export function hostSnapshot(st, events) {
  return {
    t: 'snap', time: r1(st.t), over: st.over ? 1 : 0, overT: r1(st.overT),
    k: st.karts.map((k) => pack(k, KF)),
    o: st.objs.map((o) => [o.id, o.type, r1(o.x), r1(o.y), r1(o.z), o.fly ? 1 : 0, o.target ?? -1]),
    b: st.boxes.map((b) => r1(b.downT)), c: st.coins.map((c) => (c.downT > 0 ? 1 : 0)),
    ev: events.filter((e) => e.type !== 'count' && e.type !== 'go'),
  };
}
// the same for one guest, with what happened to its own kart that it has to do itself
export function forGuest(snap, st, slot) { const k = st.karts[slot]; const fx = k.fxq || []; k.fxq = []; return fx.length ? { ...snap, fx } : snap; }

// guest: take the host's update. Own kart: only what the host decides (items, coins, place...); the others are puppets.
export function applySnapshot(st, m, slot) {
  m.k.forEach((a, i) => {
    const k = st.karts[i]; if (!k) return;
    const v = unpack(a, KF);
    if (i === slot) { for (const f of STATUS) k[f] = v[f]; }
    else setPuppet(k, v);
  });
  const prev = new Map(st.objs.map((o) => [o.id, o]));
  st.objs = m.o.map(([id, type, x, y, z, fly, target]) => {
    const p = prev.get(id), dtS = p ? Math.max(1 / 60, (m.time - p.at) || 1 / 30) : 0;
    const o = { id, type, x, y, z, fly: !!fly, at: m.time, target: target ?? -1 };
    if (p && dtS < 0.3) { o.vx = (x - p.sx) / dtS; o.vy = (y - p.sy) / dtS; o.vz = type === 'banana' && !fly ? 0 : (z - p.sz) / dtS; }
    o.sx = x; o.sy = y; o.sz = z;
    if (p) { o.x = p.x + (x - p.x) * 0.5; o.y = p.y + (y - p.y) * 0.5; o.z = p.z + (z - p.z) * 0.5; }   // ease, no jumps
    return o;
  });
  m.b.forEach((d, i) => { if (st.boxes[i]) st.boxes[i].downT = d; });
  m.c.forEach((d, i) => { if (st.coins[i]) st.coins[i].downT = d ? 1 : 0; });
  for (const e of m.ev) st.events.push(e);
  for (const fx of m.fx || []) { applyFx(st, st.karts[slot], fx); if (fx.boost || fx.rocket) st.events.push({ type: 'boost', id: slot }); }
  if (m.over && !st.over) { st.over = true; st.overT = m.overT; }
  if (Math.abs(st.t - m.time) > 1) st.t = m.time;   // keep the clocks together
}

// ---- guest -> host: my kart, and the item button ----
export function guestUpdate(st, slot, items) { return { t: 'in', ph: pack(st.karts[slot], PHYS), i: items }; }
export function applyGuestUpdate(st, slot, m) {
  const k = st.karts[slot]; if (!k || !k.remote) return;
  setRemotePhys(k, unpack(m.ph, PHYS));
  const n = k.netIn || (k.netIn = {}), i = m.i || {};
  if (i.p) n.itemPress = true; if (i.r) n.itemRelease = true;
  n.itemHeld = !!i.h; if (i.d) n.itemDir = i.d;
}

// grid for a race with people: people at the back of the grid (like the solo race), CPUs fill the rest of the 8
export function makeGrid(people, cpuColors) {
  const n = 8, racers = [], slots = [];
  const humanSlots = people.map((_, i) => n - people.length + i);   // the host starts furthest forward of the people
  let ci = 0;
  for (let s = 0; s < n; s++) {
    const pi = humanSlots.indexOf(s);
    if (pi >= 0) { racers.push({ name: people[pi].name, color: people[pi].color, human: true }); slots[pi] = s; }
    else racers.push({ name: 'CPU', color: cpuColors[ci++ % cpuColors.length] });
  }
  return { racers, slots };
}

// ---------------------------------------------------------------------------------------------------
// PeerJS rooms. Host: register the room code and accept up to 7 friends; guest: join by code.
export { makeRoomCode, normalizeRoomCode };
const wire = (conn, onmsg, onclose) => {
  const assemble = peerAssembler();
  conn.on('data', (d) => { const m = assemble(d); if (m) onmsg(m); });
  conn.on('close', onclose);
  conn.on('error', (e) => { if (fatalPeerError(e)) onclose(); });
};

export class RaceHostRoom {
  constructor() { this.guests = new Map(); this.nextId = 1; this.onmsg = null; this.onjoin = null; this.onleave = null; this.peer = null; this.code = ''; this.closed = false; this.locked = false; }
  static available() { return typeof Peer !== 'undefined'; }
  async open() {
    let code = makeRoomCode();
    for (let attempt = 0; ; attempt++) {
      try { await this._open(code); this.code = code; return code; }
      catch (e) { if (e && e.type === 'unavailable-id' && attempt < 3) { code = makeRoomCode(); continue; } throw e; }
    }
  }
  _open(code) {
    return new Promise((resolve, reject) => {
      const peer = new Peer(ROOM_PREFIX + code.toLowerCase(), { config: RTC_CONFIG, debug: 0 });
      this.peer = peer;
      peer.on('open', () => resolve(code));
      peer.on('error', (e) => { if (!this.code) { try { peer.destroy(); } catch {} reject(e); } });
      peer.on('disconnected', () => { setTimeout(() => { try { if (!peer.destroyed && !this.closed) peer.reconnect(); } catch {} }, 1500); });
      peer.on('connection', (conn) => this._accept(conn));
    });
  }
  _accept(conn) {
    const id = this.nextId++;
    const g = { id, conn, name: '', color: 0, paint: null, ready: false };
    wire(conn, (m) => {
      if (m.t === 'hello') {
        if (this.guests.size >= MAX_PEOPLE - 1) { peerSend(conn, { t: 'full' }); setTimeout(() => { try { conn.close(); } catch {} }, 300); return; }
        g.name = String(m.name || 'プレイヤー').slice(0, 16); g.color = m.color | 0; g.paint = m.paint && typeof m.paint.d === 'string' ? { s: String(m.paint.s || 'plain'), d: m.paint.d } : null;
        g.ready = true; this.guests.set(id, g); if (this.onjoin) this.onjoin(g); return;
      }
      if (g.ready && this.onmsg) this.onmsg(id, m);
    }, () => { if (this.guests.delete(id) && this.onleave) this.onleave(id); });
  }
  sendTo(id, obj) { const g = this.guests.get(id); if (g) peerSend(g.conn, obj); }
  broadcast(obj) { for (const g of this.guests.values()) peerSend(g.conn, obj); }
  close() { this.closed = true; for (const g of this.guests.values()) { try { g.conn.close(); } catch {} } this.guests.clear(); try { this.peer && this.peer.destroy(); } catch {} }
}

export class RaceGuestRoom {
  constructor() { this.onmsg = null; this.onclose = null; this.peer = null; this.conn = null; this.closed = false; }
  join(code, me, onProgress = () => {}) {
    return new Promise((resolve, reject) => {
      const peer = new Peer({ config: RTC_CONFIG, debug: 0 });
      this.peer = peer;
      let opened = false;
      onProgress('接続仲介サーバーに接続中...');
      peer.on('error', (e) => { if (!opened) { try { peer.destroy(); } catch {} reject(e); } else this._closed(); });
      peer.on('open', () => {
        onProgress('部屋 ' + code + ' を探しています...');
        const conn = peer.connect(ROOM_PREFIX + code.toLowerCase(), { reliable: true, serialization: 'json' });
        this.conn = conn;
        wire(conn, (m) => this.onmsg && this.onmsg(m), () => this._closed());
        conn.on('open', () => { opened = true; peerSend(conn, { t: 'hello', ...me }); resolve(); });
      });
      setTimeout(() => { if (!opened) { const e = new Error('timeout'); e.type = 'timeout'; try { peer.destroy(); } catch {} reject(e); } }, 30000);
    });
  }
  _closed() { if (this.closed) return; this.closed = true; try { this.peer && this.peer.destroy(); } catch {} if (this.onclose) this.onclose(); }
  send(obj) { peerSend(this.conn, obj); }
  close() { this.closed = true; try { this.conn && this.conn.close(); } catch {} try { this.peer && this.peer.destroy(); } catch {} }
}
