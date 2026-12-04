// Browser-hosted authoritative session for direct P2P play (host is also a player via a loopback link).
// The GameSession itself runs in a Web Worker (hostworker.js) so that the host's rendering can never stall the 60 Hz
// simulation or the snapshots both players depend on; this class only relays each client link's messages to it.
// If a worker cannot be created, the session runs here on the main thread exactly as before.
import { GameSession, loopbackPair } from '../../shared/session.js';
import { defaultMaxClients } from '../../shared/constants.js';
import { RtcTransport, PeerTransport, peerSend, peerAssembler, fatalPeerError } from './transport.js';

export class BrowserHost {
  // opts: mode 'duel' | 'arena', rules (match rule overrides, e.g. shorter rounds for automation), snapRate, log
  constructor(map, opts = {}) {
    const sopts = { mode: opts.mode || 'duel', snapRate: opts.snapRate || 60, lagComp: true, rules: opts.rules || {}, lobby: !!opts.lobby, ...(opts.maxClients != null ? { maxClients: opts.maxClients } : {}) };
    // same rule as GameSession.clampMaxClients: the mode's lobby size, capped by the map's spawn count
    this.maxClients = opts.maxClients ?? Math.max(2, Math.min(defaultMaxClients(sopts.mode), (map.spawns && map.spawns.length) || 2));
    this.links = new Map(); this.nextLink = 1;
    this.peers = [];
    try {
      this.worker = new Worker(new URL('./hostworker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => this.fromWorker(e.data);
      this.worker.onerror = (e) => console.error('[host worker]', e.message || e);
      this.worker.postMessage({ k: 'init', mapName: map.name, opts: sopts });
    } catch (e) {
      console.warn('[host] no worker, running the match on the main thread:', e);
      this.worker = null;
      this.session = new GameSession(map, { ...sopts, log: opts.log || (() => {}) });
      this.timer = setInterval(() => this.session.frame(performance.now()), 4);
    }
  }
  // Hand one client link (main-thread end) to the session: its messages go to the worker, the worker's replies come back.
  attachLink(link, meta) {
    if (!this.worker) { this.session.attach(link, meta); return; }
    const id = this.nextLink++;
    this.links.set(id, link);
    link.onmessage = (m) => { if (this.worker) this.worker.postMessage({ k: 'msg', id, m }); };
    link.onclose = () => { if (this.links.delete(id) && this.worker) this.worker.postMessage({ k: 'close', id }); };
    this.worker.postMessage({ k: 'attach', id, meta });
  }
  fromWorker(msg) {
    if (!msg) return;
    if (msg.k === 'send') { const l = this.links.get(msg.id); if (l) l.send(msg.m); }
    else if (msg.k === 'close') { const l = this.links.get(msg.id); if (l) { this.links.delete(msg.id); l.close(); } }
    else if (msg.k === 'error') console.error('[host worker]', msg.message);
  }
  // Returns a link the local ClientGame can use as its transport.
  localLink() {
    const [a, b] = loopbackPair();
    this.attachLink(b, { local: true, addr: 'host' });
    return a;
  }
  // Create an invite code for a remote guest; resolves with the code. Call acceptAnswer with the guest's reply.
  async invite() {
    const rtc = new RtcTransport();
    const link = { onmessage: null, onclose: null, send: (o) => rtc.send(o), close: () => rtc.close() };
    rtc.onmessage = (m) => link.onmessage && link.onmessage(m);
    rtc.onclose = () => link.onclose && link.onclose();
    rtc.onopen = () => this.attachLink(link, { addr: 'p2p' });
    this.pendingRtc = rtc;
    return rtc.createOffer();
  }
  async acceptAnswer(code) { await this.pendingRtc.acceptAnswer(code); }
  // Register a room on the PeerJS signaling server; the guest joins with the short code. Resolves with the code.
  async inviteRoom(code) {
    const pt = new PeerTransport();
    const link = { onmessage: null, onclose: null, send: (o) => pt.send(o), close: () => pt.close() };
    pt.onmessage = (m) => link.onmessage && link.onmessage(m);
    pt.onclose = () => link.onclose && link.onclose();
    pt.onopen = () => this.attachLink(link, { addr: 'p2p-room' });
    // further guests on the same room code: each gets its own link into the session (the session turns a 3rd player
    // away with 'server full', or takes them as a spectator when they ask to watch)
    pt.onExtra = (conn) => {
      const x = { onmessage: null, onclose: null, send: (o) => peerSend(conn, o), close: () => { try { conn.close(); } catch {} } };
      const assemble = peerAssembler();
      conn.on('data', (d) => { const m = assemble(d); if (m && x.onmessage) x.onmessage(m); });
      conn.on('close', () => x.onclose && x.onclose());
      conn.on('error', (e) => { if (fatalPeerError(e)) x.onclose && x.onclose(); });
      conn.on('open', () => this.attachLink(x, { addr: 'p2p-room' }));
    };
    await pt.host(code);
    this.pendingPeer = pt;
    return code;
  }
  // the host changed the rules in its menu: apply them to the open room (the match restarts with them)
  setRules(r) { if (this.worker) this.worker.postMessage({ k: 'rules', r }); else this.session.setRules(r); }
  addBot(skill) { if (this.worker) this.worker.postMessage({ k: 'addBot', skill }); else this.session.addBot(undefined, skill); }
  close() {
    if (this.worker) {
      const ls = [...this.links.values()]; this.links.clear();
      for (const l of ls) { try { l.close(); } catch {} }
      this.worker.terminate(); this.worker = null;
    } else { clearInterval(this.timer); for (const c of this.session.clients.values()) c.link.close(); }
  }
}
