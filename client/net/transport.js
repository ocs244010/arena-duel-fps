// Transports: WebSocket client, and a WebRTC DataChannel pair for direct P2P (host/guest) with manual signaling.
import { encode, decode } from '../../shared/protocol.js';

// Works unchanged in browsers and in Node >= 22 (global WebSocket); bytesIn/bytesOut count wire text bytes for netbench.
export class WsTransport {
  constructor(url) { this.url = url; this.onmessage = null; this.onclose = null; this.onopen = null; this.ws = null; this.bytesIn = 0; this.bytesOut = 0; this.msgsIn = 0; }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      ws.onopen = () => { this.onopen && this.onopen(); resolve(); };
      ws.onerror = () => reject(new Error('websocket error'));
      ws.onclose = () => this.onclose && this.onclose();
      ws.onmessage = (ev) => { if (typeof ev.data !== 'string') return; this.bytesIn += ev.data.length; this.msgsIn++; const m = decode(ev.data); if (m && this.onmessage) this.onmessage(m); };
    });
  }
  send(obj) { if (this.ws && this.ws.readyState === 1) { const s = encode(obj); this.bytesOut += s.length; this.ws.send(s); } }
  close() { this.ws && this.ws.close(); }
  get open() { return !!this.ws && this.ws.readyState === 1; }
}

// ---- WebRTC P2P with a short room code ----
// Signaling goes through the public PeerJS server (free, no account): the host registers the room id, the guest
// looks it up. Game data still flows directly between the two browsers over the DataChannel (reliable+ordered,
// same semantics as the WebSocket path). ROOM_PREFIX namespaces our ids on the shared server.
const ROOM_PREFIX = 'arena-duel-';
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I ambiguity
export function makeRoomCode(n = 5) { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map((v) => ROOM_ALPHABET[v % ROOM_ALPHABET.length]).join(''); }
export function normalizeRoomCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^ARENADUEL/, '').replace(/^ARENA/, ''); }

// PeerJS's JSON channel refuses any message of 16300 bytes or more ("Message too big for JSON channel" - an error,
// not a send), so a large message (a player's drawing, MSG.PAINT, up to 60 000 characters) is cut into pieces that
// stay under the limit and joined again on arrival. 5000 characters is at most 15 000 bytes even if all of them are
// 3-byte UTF-8 (Japanese names), plus the small wrapper. Everything else - snapshots, commands - goes as before.
const PIECE = 5000;
let pieceSeq = 0;
export function peerSend(conn, obj) {
  if (!conn || !conn.open) return;
  try {
    const s = JSON.stringify(obj);
    if (s.length <= PIECE) { conn.send(obj); return; }
    const id = ++pieceSeq, n = Math.ceil(s.length / PIECE);
    for (let i = 0; i < n; i++) conn.send({ __pc: id, i, n, p: s.slice(i * PIECE, (i + 1) * PIECE) });
  } catch {}
}
// Returns a function that turns arriving data into whole messages (or null while pieces are still missing).
export function peerAssembler() {
  const parts = new Map();
  return (m) => {
    if (!m || typeof m !== 'object') return null;
    if (m.__pc == null) return m;
    if (!Number.isInteger(m.n) || m.n < 1 || m.n > 64 || !Number.isInteger(m.i) || m.i < 0 || m.i >= m.n || typeof m.p !== 'string') return null;
    let e = parts.get(m.__pc); if (!e) { e = { n: m.n, got: 0, p: new Array(m.n) }; parts.set(m.__pc, e); if (parts.size > 8) parts.delete(parts.keys().next().value); }
    if (e.p[m.i] == null) { e.p[m.i] = m.p; e.got++; }
    if (e.got < e.n) return null;
    parts.delete(m.__pc);
    try { return JSON.parse(e.p.join('')); } catch { return null; }
  };
}
// a channel error that is not a broken connection (a message that could not be sent) must not end the match
export const fatalPeerError = (e) => !(e && (e.type === 'message-too-big' || /too big/i.test(e.message || '')));

export class PeerTransport {
  constructor() { this.onmessage = null; this.onclose = null; this.onopen = null; this.peer = null; this.conn = null; }
  static available() { return typeof Peer !== 'undefined'; }
  _wire(conn) {
    this.conn = conn;
    const assemble = peerAssembler();
    conn.on('open', () => this.onopen && this.onopen());
    conn.on('data', (d) => { const m = assemble(d); if (m && this.onmessage) this.onmessage(m); });
    conn.on('close', () => this.onclose && this.onclose());
    conn.on('error', (e) => { if (fatalPeerError(e)) this.onclose && this.onclose(); else console.warn('[peer]', e && e.message); });
  }
  // Host: register the room on the signaling server; resolves once the room is live (guest may arrive later).
  host(code) {
    return new Promise((resolve, reject) => {
      const peer = new Peer(ROOM_PREFIX + code.toLowerCase(), { config: RTC_CONFIG, debug: 0 });
      this.peer = peer;
      peer.on('open', () => resolve(code));
      peer.on('error', (e) => reject(e));
      // the signalling link dropped (sleep, network blip): get the room back on it so guests can still find / rejoin it
      peer.on('disconnected', () => { setTimeout(() => { try { if (!peer.destroyed) peer.reconnect(); } catch {} }, 1500); });
      // the first guest is this transport's own link; anyone after that (a 3rd person: room full -> watch or leave,
      // or a new opponent after the first left) goes to onExtra so the host session can decide, instead of being dropped
      peer.on('connection', (conn) => { if (!this.conn) { this._wire(conn); return; } if (this.onExtra) this.onExtra(conn); else conn.close(); });
    });
  }
  // Guest: connect to the host's room; resolves when the data channel is open.
  join(code, onProgress = () => {}) {
    return new Promise((resolve, reject) => {
      const peer = new Peer({ config: RTC_CONFIG, debug: 0 });
      this.peer = peer;
      let opened = false, conn = null;
      const iceState = () => { const pc = conn && conn.peerConnection; return pc ? pc.iceConnectionState + '/' + pc.iceGatheringState : 'no-pc'; };
      onProgress('接続仲介サーバーに接続中...');
      peer.on('error', (e) => { if (!opened) { e.iceState = iceState(); reject(e); } else this.onclose && this.onclose(); });
      peer.on('open', () => {
        onProgress('部屋 ' + code + ' を探しています...');
        conn = peer.connect(ROOM_PREFIX + code.toLowerCase(), { reliable: true, serialization: 'json' });
        this._wire(conn);
        const watch = setInterval(() => { if (opened) return clearInterval(watch); const pc = conn.peerConnection; if (pc) onProgress('ホストが見つかりました。通信経路を確立中（' + pc.iceConnectionState + '）...'); }, 1000);
        conn.on('open', () => { opened = true; clearInterval(watch); resolve(); });
      });
      setTimeout(() => { if (!opened) { const e = new Error('timeout'); e.type = 'timeout'; e.iceState = iceState(); reject(e); } }, 30000);
    });
  }
  send(obj) { peerSend(this.conn, obj); }
  close() { try { this.conn && this.conn.close(); } catch {} try { this.peer && this.peer.destroy(); } catch {} }
  get open() { return !!(this.conn && this.conn.open); }
}

// ---- WebRTC P2P with copy/paste signaling (no server at all) ----
// STUN only: there is no free, account-less public TURN relay any more (Open Relay was tested: DNS lookup fails),
// so two symmetric NATs cannot connect directly; the documented fallback is a dedicated server (port forward / tunnel).
export const RTC_CONFIG = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }], iceCandidatePoolSize: 2 };

// Wait for ICE gathering. The code we exchange must carry a public (server-reflexive) candidate or two peers behind
// different NATs can never connect, so keep waiting (up to 8 s) until STUN has answered or gathering completes.
function waitIce(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    let haveSrflx = false;
    const done = () => { clearTimeout(hard); clearTimeout(soft); resolve(); };
    const hard = setTimeout(done, 8000);
    let soft = null;
    pc.addEventListener('icecandidate', (e) => {
      if (e.candidate && /typ srflx/.test(e.candidate.candidate) && !haveSrflx) { haveSrflx = true; soft = setTimeout(done, 400); } // a little grace for more candidates
    });
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') done(); };
  });
}
const b64 = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o))));
const unb64 = (s) => JSON.parse(decodeURIComponent(escape(atob(s.trim()))));

export class RtcTransport {
  constructor() { this.pc = new RTCPeerConnection(RTC_CONFIG); this.dc = null; this.onmessage = null; this.onclose = null; this.onopen = null; }
  _wire(dc) {
    this.dc = dc;
    dc.onopen = () => this.onopen && this.onopen();
    dc.onclose = () => this.onclose && this.onclose();
    dc.onmessage = (ev) => { const m = decode(ev.data); if (m && this.onmessage) this.onmessage(m); };
  }
  // Host: create an offer code to share
  async createOffer() {
    const dc = this.pc.createDataChannel('game', { ordered: false, maxRetransmits: 0 });
    this._wire(dc);
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await waitIce(this.pc);
    return b64({ sdp: this.pc.localDescription });
  }
  // Host: accept the guest's answer code
  async acceptAnswer(code) { const { sdp } = unb64(code); await this.pc.setRemoteDescription(sdp); }
  // Guest: consume the offer code and produce an answer code
  async answer(code) {
    const { sdp } = unb64(code);
    this.pc.ondatachannel = (ev) => this._wire(ev.channel);
    await this.pc.setRemoteDescription(sdp);
    const ans = await this.pc.createAnswer();
    await this.pc.setLocalDescription(ans);
    await waitIce(this.pc);
    return b64({ sdp: this.pc.localDescription });
  }
  send(obj) { if (this.dc && this.dc.readyState === 'open') { try { this.dc.send(encode(obj)); } catch {} } }
  close() { this.dc && this.dc.close(); this.pc.close(); }
  get open() { return this.dc && this.dc.readyState === 'open'; }
}
