// Transport-agnostic authoritative session: used by the Node headless server and by the browser P2P host.
// A "link" is { send(obj), close(), onmessage, onclose } - WebSocket, DataChannel or an in-memory loopback.
//
// Match flow across matches: when the Game ends a match the session opens an intermission. Each joined client may
// VOTE a map/mode for the next match and toggle REMATCH (ready); bots are always ready. When every human is ready,
// or after rules.intermission ms, the next match starts: same map -> Game.resetMatch(); a different map or mode ->
// the Game is rebuilt (loadMap) with the same players, MAPCHANGE tells the clients to rebuild theirs, and the
// countdown is held until every client answered LOADED (or 30 s pass).
import { Game, MAX_CMD_QUEUE as GAME_MAX_CMD_QUEUE } from './game.js';
import { Bot } from './bot.js';
import { TICK_MS, TICK_RATE, PLAYER_SKINS, PLAYER_COLORS, LOADOUTS, PHYSICS, ROOM_MAX, defaultMaxClients } from './constants.js';
import { PROTOCOL_VERSION, MSG, compactSnapshot, validPaint } from './protocol.js';
import { loadMap as defaultLoadMap } from './map.js';
import { MAPS } from '../maps/index.js';

const MODES = ['duel', 'arena', 'ffa', 'team', 'royale'];
// how many players each lobby mode takes: [min, max]
const LOBBY_PLAYERS = { duel: [2, 2], arena: [2, 2], ffa: [2, 4], team: [2, 4] };
const MAX_SPECTATORS = 2;     // watchers beside the players (each costs the host one more snapshot stream)
const LOAD_TIMEOUT_MS = 30000; // a client that never reports LOADED after a map change does not block the others forever

export class GameSession {
  constructor(map, opts = {}) {
    this.map = map;
    // maxClients defaults per-mode (royale wants a full lobby, duel/arena stay 1v1) unless the caller passes an
    // explicit value; autoMaxClients tracks that so a mode change via vote (changeMap) keeps recomputing it.
    this.autoMaxClients = opts.maxClients == null;
    this.opts = { mode: 'duel', snapRate: 60, lagComp: true, maxClients: 2, seed: 1337, rules: {}, log: () => {}, loadMap: defaultLoadMap, maps: MAPS.map((m) => m.id), ...opts };
    if (!MODES.includes(this.opts.mode)) this.opts.mode = 'duel';
    if (this.autoMaxClients) this.opts.maxClients = this.clampMaxClients(defaultMaxClients(this.opts.mode), map);
    this.game = this.newGame(map, this.opts.mode);
    this.clients = new Map();
    this.bots = new Map();
    this.nextId = 1;
    this.snapEvery = Math.max(1, Math.round(TICK_RATE / Math.min(60, Math.max(20, this.opts.snapRate))));
    this.acc = 0; this.last = null; this.tickTimes = [];
    this.inter = null;          // intermission: { autoAt } (votes and ready flags live on the clients)
    this.pendingLoads = new Set(); this.holdUntil = 0; this.changing = false;
    this.matches = 0;           // matches started by the session (map changes + rematches), for tests / logs
    // lobby (rooms made with 部屋を作る): the match is held until the members are ready; the leader (the host) picks
    // the stage / mode / rules meanwhile
    this.lobby = !!this.opts.lobby;
    if (this.lobby) { this.game.setHold(true); this.opts.maxClients = ROOM_MAX; this.autoMaxClients = false; }
  }
  // release a held countdown (map loads) - never while the lobby is open
  releaseHold() { if (!this.lobby) this.game.setHold(false); }
  leaderId() {
    const hs = this.humans();
    const local = hs.find((c) => c.local);
    return local ? local.id : (hs.length ? Math.min(...hs.map((c) => c.id)) : null);
  }
  lobbyMsg() {
    const leader = this.leaderId(), check = this.lobbyCheck();
    return { t: MSG.LOBBY, open: this.lobby, leader, startable: check.ok, why: check.why,
      players: this.humans().map((c) => ({ id: c.id, name: c.name, ready: c.id === leader || !!c.ready, role: c.role || 'player', team: c.team || 1, watching: !!c.watching })),
      map: this.map.name, mode: this.opts.mode, rules: { loadout: this.game.rules.loadout, physics: this.game.rules.physics } };
  }
  // can the chosen members play this mode? (player count per mode, both teams filled in チーム戦)
  lobbyCheck() {
    const ps = this.humans().filter((c) => (c.role || 'player') === 'player'), [lo, hi] = LOBBY_PLAYERS[this.opts.mode] || [2, 2];
    if (ps.length < lo) return { ok: false, why: `プレイヤーが${lo}人以上必要です` };
    if (ps.length > hi) return { ok: false, why: `このモードのプレイヤーは${hi}人までです（ほかの人を観戦にしてください）` };
    if (this.opts.mode === 'team' && !(ps.some((c) => (c.team || 1) === 1) && ps.some((c) => c.team === 2))) return { ok: false, why: '両方のチームに1人以上必要です' };
    return { ok: true, why: '' };
  }
  // a new member: plays if this mode has room for another player, else watches; in チーム戦 joins the smaller team
  assignRole(c) {
    const ps = this.humans().filter((o) => o !== c && (o.role || 'player') === 'player');
    const hi = (LOBBY_PLAYERS[this.opts.mode] || [2, 2])[1];
    c.role = ps.length < hi ? 'player' : 'spec';
    const n1 = ps.filter((o) => (o.team || 1) === 1).length, n2 = ps.filter((o) => o.team === 2).length;
    c.team = n2 < n1 ? 2 : 1;
  }
  // put the members into the game as the lobby set them: players (with their team) in, those watching out
  applyRoles() {
    for (const c of this.humans()) {
      const watch = (c.role || 'player') === 'spec';
      c.watching = watch;
      const p = this.game.players.get(c.id);
      if (watch) { if (p) this.game.removePlayer(c.id); continue; }
      const team = this.opts.mode === 'team' ? (c.team || 1) : 0;
      if (!p) this.game.addPlayer(c.id, c.name, { skin: c.skin, color: c.color, team });
      else p.team = team;
    }
  }
  broadcastLobby() { if (!this.opts.lobby) return; const m = this.lobbyMsg(); for (const c of this.clients.values()) if (c.joined || c.spectator) this.send(c, m); }
  // every member but the leader ready, and at least two players: start the match
  checkLobbyStart() {
    if (!this.lobby || this.changing) return;
    const hs = this.humans(), leader = this.leaderId();
    if (hs.length < 2 || !hs.every((c) => c.id === leader || c.ready) || !this.lobbyCheck().ok) return;
    this.lobby = false;
    for (const c of this.clients.values()) c.ready = false;
    this.matches++;
    this.applyRoles();
    this.game.resetMatch(); this.game.setHold(this.pendingLoads.size > 0);
    this.log('lobby: everyone ready, match starts');
    this.broadcastLobby();
  }
  // back to the lobby (the 「ロビーに戻る」 button after a match): hold the game and clear the ready flags
  backToLobby() {
    if (!this.opts.lobby) return;
    this.lobby = true; this.inter = null;
    for (const c of this.clients.values()) { c.ready = false; c.vote = null; }
    // everyone is back in the game world for the lobby (those who watched too)
    for (const c of this.humans()) { c.watching = false; if (!this.game.players.has(c.id)) this.game.addPlayer(c.id, c.name, { skin: c.skin, color: c.color }); }
    this.game.resetMatch(); this.game.setHold(true);
    this.broadcastVotes(); this.broadcastLobby();
  }
  log(...m) { this.opts.log(...m); }
  // A map must have at least as many spawn points as players sharing it at once, or match-start spawning (every
  // player placed in one pass, see Game.startMatch) is forced to reuse a spawn already standing on someone and
  // telefrags them before the match has really begun. Royale lobbies can be bigger than a map's spawn count (most
  // maps here were built with 2-player duels in mind), so auto maxClients is capped to what the map can actually seat.
  clampMaxClients(n, map) { return Math.max(2, Math.min(n, (map && map.spawns && map.spawns.length) || n)); }
  newGame(map, mode) { return new Game(map, { mode, seed: this.opts.seed, lagComp: this.opts.lagComp, rules: this.opts.rules }); }

  attach(link, meta = {}) {
    const id = this.nextId++;
    const c = { id, link, name: null, joined: false, snapEvents: [], bytesOut: 0, addr: meta.addr || 'local', local: !!meta.local, cmdWindow: [], cmdsDropped: 0, cmdsReceived: 0, msgs: 0, vote: null, ready: false };
    this.clients.set(id, c);
    link.onmessage = (msg) => this.handle(c, msg);
    link.onclose = () => this.detach(c);
    this.log(`client ${id} connected (${c.addr})`);
    return c;
  }
  detach(c) {
    if (!this.clients.has(c.id)) return;
    this.clients.delete(c.id);
    if (c.joined) this.game.removePlayer(c.id);
    this.pendingLoads.delete(c.id);
    if (this.pendingLoads.size === 0 && this.game.match.hold) this.releaseHold();
    // Q3 tourney semantics: when no human is left, the match is over; reset so the next player gets a fresh warmup
    if (c.joined && ![...this.game.players.values()].some((p) => !p.isBot)) this.game.resetMatch();
    this.log(`client ${c.id} disconnected`);
    this.broadcastInfo();
    if (this.inter) { this.broadcastVotes(); this.checkAllReady(); }
    if (c.joined) this.broadcastLobby();
  }
  send(c, obj) { try { c.link.send(obj); } catch {} }

  info() {
    return { name: 'arena-duel', version: PROTOCOL_VERSION, map: this.map.name, mode: this.opts.mode, players: [...this.game.players.values()].map((p) => ({ name: p.name, bot: p.isBot, frags: p.frags })), spectators: [...this.clients.values()].filter((c) => c.spectator).length, tick: TICK_RATE, snapRate: TICK_RATE / this.snapEvery, match: this.game.match.state };
  }
  // every other player's paint, for a client that just joined or started watching
  sendPaints(c) { for (const o of this.clients.values()) if (o !== c && o.joined && o.paint) this.send(c, { t: MSG.PAINT, id: o.id, s: o.paint.s, d: o.paint.d }); }
  sendWelcome(c) { this.send(c, { t: MSG.WELCOME, id: c.id, spectator: !!c.spectator, map: this.map.name, mode: this.opts.mode, tick: this.game.tick, time: this.game.time, snapRate: TICK_RATE / this.snapEvery, rules: this.game.rules, lagComp: this.opts.lagComp, maps: this.opts.maps }); }
  broadcastInfo() { const info = this.info(); for (const c of this.clients.values()) this.send(c, { t: MSG.INFO, info }); }

  handle(c, msg) {
    if (!msg || typeof msg !== 'object') return;
    c.msgs++;
    switch (msg.t) {
      case MSG.JOIN: {
        if (msg.v !== PROTOCOL_VERSION) { this.send(c, { t: MSG.KICK, reason: `protocol mismatch (server ${PROTOCOL_VERSION}, client ${msg.v})` }); c.link.close(); return; }
        // Already joined: the client did not get our WELCOME (lost packet on an unreliable P2P channel, or the JOIN retry
        // raced the reply). Resend WELCOME and INFO so it can complete the handshake; never add a second player.
        if (c.joined || c.spectator) {
          this.sendWelcome(c); this.send(c, { t: MSG.INFO, info: this.info() });
          // the drawings sent with the first WELCOME may have gone to a client that was not listening yet (the guest's
          // handshake only waits for WELCOME): hand them over once more when its game client joins
          if (!c.paintsResent) { c.paintsResent = true; this.sendPaints(c); }
          if (this.opts.lobby) this.send(c, this.lobbyMsg()); // the guest's game client may not have been listening for the first one
          return;
        }
        if (typeof msg.name !== 'string' && msg.name != null) return;
        // spectators: no player in the game, just snapshots (up to MAX_SPECTATORS at a time)
        if (msg.spectate) {
          const watching = [...this.clients.values()].filter((x) => x.spectator).length;
          if (watching >= MAX_SPECTATORS) { this.send(c, { t: MSG.KICK, reason: 'spectators full' }); setTimeout(() => c.link.close(), 500); return; }
          c.spectator = true; c.name = String(msg.name || `観戦者${c.id}`).slice(0, 24);
          this.sendWelcome(c); this.send(c, { t: MSG.INFO, info: this.info() }); this.sendPaints(c);
          this.log(`spectator ${c.id} "${c.name}" joined`);
          return;
        }
        const humans = [...this.game.players.values()].filter((p) => !p.isBot).length;
        if (this.opts.lobby && this.humans().length >= ROOM_MAX) { this.send(c, { t: MSG.KICK, reason: 'server full' }); setTimeout(() => c.link.close(), 500); return; }
        if (!this.opts.lobby && humans + this.bots.size >= this.opts.maxClients) {
          // make room by dropping a bot - an already-eliminated one first, so a live royale fight is not cut short
          const b = [...this.bots.keys()].find((id) => this.game.players.get(id)?.dead) ?? [...this.bots.keys()][0];
          if (b !== undefined) this.removeBot(b); else { this.send(c, { t: MSG.KICK, reason: 'server full' }); setTimeout(() => c.link.close(), 500); return; }
        }
        c.name = String(msg.name || `プレイヤー${c.id}`).slice(0, 24);
        // identity: skin must be a known name, colour an index into the palette; anything else means the defaults
        c.skin = PLAYER_SKINS.includes(msg.skin) ? msg.skin : null;
        c.color = Number.isInteger(msg.color) && msg.color >= 0 && msg.color < PLAYER_COLORS.length ? msg.color : null;
        c.joined = true;
        if (this.opts.lobby) this.assignRole(c);
        // a room whose match is already running: the newcomer watches until the next lobby
        if (this.opts.lobby && !this.lobby) { c.role = 'spec'; c.watching = true; }
        else { if (!this.opts.lobby && this.opts.mode === 'team') c.team = this.smallerTeam(); this.game.addPlayer(c.id, c.name, { skin: c.skin, color: c.color, team: !this.opts.lobby && this.opts.mode === 'team' ? c.team : 0 }); }
        // a client that just joined may still be loading the arena (map + lighting bake). If it says it will report LOADED
        // (msg.ld, sent by this game's browser client), hold the countdown until it does - exactly as after a map change -
        // so the other player's match does not start without it. Clients that do not send ld are not waited for.
        if (msg.ld) { this.pendingLoads.add(c.id); this.game.setHold(true); this.holdUntil = Math.max(this.holdUntil, this.game.time + LOAD_TIMEOUT_MS); }
        this.sendWelcome(c); this.sendPaints(c);
        this.log(`player ${c.id} "${c.name}" joined`);
        // bot fill: duel/arena top up to 2 players total; royale fills the whole lobby (maxClients) so practice
        // matches have real elimination pressure instead of a single opponent.
        if (msg.bot && this.bots.size === 0) {
          const want = this.opts.mode === 'royale' || this.opts.mode === 'ffa' || this.opts.mode === 'team' ? this.opts.maxClients : 2;
          const skill = Number.isFinite(msg.botSkill) ? msg.botSkill : undefined;
          while (this.game.players.size < want) this.addBot(undefined, skill);
        }
        this.broadcastInfo();
        if (this.inter) this.broadcastVotes();
        this.broadcastLobby();
        break;
      }
      case MSG.CMD: {
        if (!c.joined || !Array.isArray(msg.c) || msg.c.length > MAX_CMDS_PER_MSG) return;
        const p = this.game.players.get(c.id);
        if (!p) return;
        for (const cmd of msg.c) {
          if (!validCmd(cmd)) { c.cmdsDropped++; continue; }
          if (cmd.seq <= p.lastCmdSeq) continue; // redundant resend of an executed command: not counted against the rate
          if (p.cmdQueue.length && cmd.seq <= p.cmdQueue[p.cmdQueue.length - 1].seq) continue; // already queued
          // rate limit: a 60 Hz client sends 60 new commands per second; allow bursts (catch-up after a stall) but
          // never more than MAX_CMD_RATE per second, and never let the queue grow past MAX_CMD_QUEUE.
          if (p.cmdQueue.length >= MAX_CMD_QUEUE) { c.cmdsDropped++; continue; }
          const now = this.game.time;
          // a new Game (map / rule change) restarts game.time at 0: stamps from the old game would otherwise look
          // "less than a second old" for as long as the old match ran, and every command would be dropped
          if (c.cmdWindow.length && c.cmdWindow[c.cmdWindow.length - 1] > now) c.cmdWindow.length = 0;
          while (c.cmdWindow.length && c.cmdWindow[0] <= now - 1000) c.cmdWindow.shift();
          if (c.cmdWindow.length >= MAX_CMD_RATE) { c.cmdsDropped++; continue; }
          c.cmdWindow.push(now);
          c.cmdsReceived++;
          this.game.queueCommand(c.id, cmd);
        }
        break;
      }
      case MSG.PING: {
        if (!Number.isFinite(msg.c)) return;
        this.send(c, { t: MSG.PONG, c: msg.c, s: this.game.time });
        if (Number.isFinite(msg.rtt)) { const p = this.game.players.get(c.id); if (p) p.ping = Math.max(0, Math.min(9999, Math.round(msg.rtt))); }
        break;
      }
      case MSG.CHAT: { if (!c.joined) return; const text = String(msg.text || '').slice(0, 120); for (const o of this.clients.values()) this.send(o, { t: MSG.CHAT, from: c.name, text }); break; }
      // ---- intermission: next map / mode vote and ready toggle (only while a match has ended) ----
      case MSG.VOTE: {
        if (!c.joined || !this.inter) return;
        const v = c.vote || { map: null, mode: null, loadout: null, physics: null };
        if (msg.map != null) v.map = this.opts.maps.includes(msg.map) ? msg.map : null;
        if (msg.mode != null) v.mode = MODES.includes(msg.mode) ? msg.mode : null;
        if (msg.loadout != null) v.loadout = Object.prototype.hasOwnProperty.call(LOADOUTS, msg.loadout) ? msg.loadout : null;
        if (msg.physics != null) v.physics = PHYSICS.includes(msg.physics) ? msg.physics : null;
        c.vote = v;
        this.broadcastVotes();
        break;
      }
      case MSG.ROLE: {
        if (!c.joined || !this.lobby || c.id !== this.leaderId()) return;
        const o = this.clients.get(msg.id); if (!o || !o.joined) return;
        if (msg.role === 'player' || msg.role === 'spec') o.role = msg.role;
        if (msg.team === 1 || msg.team === 2) o.team = msg.team;
        o.ready = false;
        this.broadcastLobby();
        break;
      }
      case MSG.REMATCH: {
        if (c.joined && this.lobby) { c.ready = msg.ready !== false; this.broadcastLobby(); this.checkLobbyStart(); return; }
        if (c.joined && msg.lobby && this.inter) { if (c.id === this.leaderId()) this.backToLobby(); return; } // leader: back to the lobby
        if (!c.joined || !this.inter) return;
        c.ready = msg.ready !== false;
        this.broadcastVotes();
        this.checkAllReady();
        break;
      }
      case MSG.PAINT: {
        if (!c.joined || !validPaint(msg.s, msg.d, PLAYER_SKINS)) return;
        const now = Date.now(); if (c.paintAt != null && now - c.paintAt < 1000) return; c.paintAt = now; // at most one a second
        c.paint = msg.d ? { s: msg.s, d: msg.d } : null;
        for (const o of this.clients.values()) if (o !== c && (o.joined || o.spectator)) this.send(o, { t: MSG.PAINT, id: c.id, s: msg.s, d: msg.d });
        break;
      }
      case MSG.LOADED: {
        if (!c.joined) return;
        if (msg.map != null && msg.map !== this.map.name) return; // a stale LOADED for the previous map does not count
        this.pendingLoads.delete(c.id);
        if (this.opts.lobby) this.send(c, this.lobbyMsg());
        if (this.pendingLoads.size === 0 && this.game.match.hold && !this.lobby) { this.game.setHold(false); this.log('all clients loaded ' + this.map.name); }
        break;
      }
    }
  }

  addBot(name, skill) {
    const id = this.nextId++;
    const p = this.game.addPlayer(id, name || this.nextBotName(), { isBot: true, team: this.opts.mode === 'team' ? this.smallerTeam() : 0 });
    this.bots.set(id, new Bot(this.game, p, { skill: skill ?? 0.7, seed: this.opts.seed + id }));
    this.broadcastInfo();
    return id;
  }
  smallerTeam() { let a = 0, b = 0; for (const p of this.game.players.values()) { if (p.team === 1) a++; else if (p.team === 2) b++; } return b < a ? 2 : 1; }
  removeBot(id) { this.game.removePlayer(id); this.bots.delete(id); }
  // "ボット1", "ボット2", ...: the lowest number no current bot is using, so names never repeat in a lobby
  nextBotName() {
    const used = new Set([...this.bots.values()].map((b) => b.p.name));
    let n = 1; while (used.has(`ボット${n}`)) n++;
    return `ボット${n}`;
  }

  // ---- intermission ----
  humans() { return [...this.clients.values()].filter((c) => c.joined); }
  onMatchEnd() {
    this.inter = { autoAt: this.game.match.endTime + this.game.rules.intermission };
    for (const c of this.clients.values()) { c.vote = null; c.ready = false; }
    this.broadcastVotes();
  }
  // Next map/mode: unanimous vote wins, otherwise the first voter's (lowest id: the P2P host / first to join); no vote = current.
  resolveVote() {
    const voters = this.humans().filter((c) => c.vote).sort((a, b) => a.id - b.id);
    const pick = (key, current) => {
      const vs = voters.map((c) => c.vote[key]).filter((v) => v != null);
      return vs.length ? vs[0] : current; // unanimous or not, the first voter's pick is the answer
    };
    const r = this.opts.rules || {};
    return { map: pick('map', this.map.name), mode: pick('mode', this.opts.mode), loadout: pick('loadout', r.loadout || 'all'), physics: pick('physics', r.physics || this.game.rules.physics || 'apex') };
  }
  votesMsg() {
    const players = {};
    for (const c of this.humans()) players[c.id] = { name: c.name, bot: false, map: c.vote ? c.vote.map : null, mode: c.vote ? c.vote.mode : null, loadout: c.vote ? c.vote.loadout : null, physics: c.vote ? c.vote.physics : null, ready: !!c.ready };
    for (const [id, b] of this.bots) players[id] = { name: b.p.name, bot: true, map: null, mode: null, ready: true };
    return { t: MSG.VOTES, players, next: this.resolveVote(), left: this.inter ? Math.max(0, this.inter.autoAt - this.game.time) : 0, open: !!this.inter };
  }
  broadcastVotes() { const m = this.votesMsg(); for (const c of this.clients.values()) if (c.joined) this.send(c, m); }
  checkAllReady() {
    if (!this.inter) return;
    const hs = this.humans().filter((c) => !c.watching);
    if (hs.length && hs.every((c) => c.ready)) this.startNext();
  }
  // Start the next match now: same map -> reset in place; new map or mode -> rebuild the game (async map load).
  startNext() {
    if (!this.inter || this.changing) return;
    const { map, mode, loadout, physics } = this.resolveVote();
    this.inter = null;
    for (const c of this.clients.values()) { c.vote = null; c.ready = false; }
    this.matches++;
    // weapon rule / movement picked in the rematch screen: they become the room's rules from now on
    const r = this.opts.rules || {}, rulesChanged = loadout !== (r.loadout || 'all') || physics !== (r.physics || this.game.rules.physics || 'apex');
    if (rulesChanged) this.opts.rules = { ...r, loadout, physics };
    if (map === this.map.name && mode === this.opts.mode && !rulesChanged) { this.game.resetMatch(); this.broadcastVotes(); return Promise.resolve(); }
    return this.changeMap(map, mode);
  }
  // The host changed the match rules in its menu (stage / mode / weapon rule / movement) while the room is open:
  // rebuild the match with them right away; every client follows the MAPCHANGE as after a vote.
  setRules({ map, mode, rules } = {}) {
    if (this.changing) { this.queuedRules = { map, mode, rules }; return Promise.resolve(); } // a switch is loading: the latest change follows it
    if (rules && typeof rules === 'object') this.opts.rules = { ...this.opts.rules, ...rules };
    this.inter = null;
    if (this.lobby) for (const c of this.clients.values()) c.ready = false; // the rules changed: members confirm again
    return this.changeMap(map || this.map.name, mode || this.opts.mode);
  }
  async changeMap(name, mode = this.opts.mode) {
    if (this.changing) return;
    this.changing = true;
    let map;
    try { map = await this.opts.loadMap(name); }
    catch (e) { this.log(`map ${name} failed to load (${e && e.message}); staying on ${this.map.name}`); this.changing = false; this.game.resetMatch(); this.broadcastVotes(); return; }
    this.map = map; this.opts.mode = MODES.includes(mode) ? mode : this.opts.mode;
    if (this.autoMaxClients) this.opts.maxClients = this.clampMaxClients(defaultMaxClients(this.opts.mode), map);
    const old = this.game;
    const game = this.newGame(map, this.opts.mode);
    // a bot-filled lobby follows the new mode's size: duel/arena are 1v1, royale fills up to maxClients
    const hadBots = this.bots.size > 0, botSkill = hadBots ? [...this.bots.values()][0].skill : undefined;
    const wantBots = Math.max(0, (this.opts.mode === 'royale' || this.opts.mode === 'ffa' || this.opts.mode === 'team' ? this.opts.maxClients : 2) - this.humans().length);
    while (hadBots && this.bots.size > wantBots) this.bots.delete([...this.bots.keys()].pop());
    for (const c of this.clients.values()) if (c.joined && !c.watching) { const p = game.addPlayer(c.id, c.name, { skin: c.skin, color: c.color, team: this.opts.mode === 'team' && !this.lobby ? (c.team || 1) : 0 }); const op = old.players.get(c.id); if (op) p.ping = op.ping; }
    for (const [id, b] of this.bots) { const p = game.addPlayer(id, b.p.name, { isBot: true, team: this.opts.mode === 'team' ? (b.p.team || 2) : 0 }); this.bots.set(id, new Bot(game, p, { skill: b.skill, seed: this.opts.seed + id })); }
    this.game = game;
    for (const c of this.clients.values()) c.cmdWindow = []; // the rate window counts in game.time, which restarts at 0
    while (hadBots && this.bots.size < wantBots) this.addBot(undefined, botSkill);
    // hold the countdown until every client has rebuilt its game for this map
    this.pendingLoads = new Set(this.humans().map((c) => c.id));
    if (this.pendingLoads.size) { game.setHold(true); this.holdUntil = game.time + LOAD_TIMEOUT_MS; }
    if (this.lobby) game.setHold(true);
    for (const c of this.clients.values()) { c.snapEvents = []; if (c.joined || c.spectator) this.send(c, { t: MSG.MAPCHANGE, map: map.name, mode: this.opts.mode, rules: game.rules, tick: game.tick, time: game.time }); }
    this.changing = false;
    this.log(`map changed to ${map.name} (${this.opts.mode})`);
    this.broadcastInfo();
    this.broadcastVotes();
    this.broadcastLobby();
    if (this.queuedRules) { const q = this.queuedRules; this.queuedRules = null; await this.setRules(q); }
  }

  // Advance simulation by wall-clock time; call frequently (every few ms). Returns steps run.
  frame(now) {
    if (this.last == null) this.last = now;
    this.acc += now - this.last; this.last = now;
    let steps = 0;
    const clock = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
    while (this.acc >= TICK_MS && steps < 8) {
      const t0 = clock();
      this.step();
      this.acc -= TICK_MS; steps++;
      const dt = clock() - t0;
      this.tickTimes.push(dt); if (this.tickTimes.length > 600) this.tickTimes.shift();
    }
    if (this.acc > TICK_MS * 8) this.acc = 0;
    return steps;
  }
  step() {
    if (this.changing) return; // between the old game and the new one (map module loading): nothing to simulate
    // auto restart: checked before the tick so the session (which honours the votes) pre-empts the Game's own
    // same-map fallback that fires at the same time
    if (this.inter && this.game.time + TICK_MS >= this.inter.autoAt) { this.startNext(); if (this.changing) return; }
    const game = this.game;
    const wasEnded = game.match.state === 'ended';
    for (const b of this.bots.values()) b.think();
    const events = game.step();
    for (const c of this.clients.values()) c.snapEvents.push(...events);
    if (game.tick % this.snapEvery === 0) {
      const base = game.snapshot();
      for (const c of this.clients.values()) {
        if (!c.joined && !c.spectator) continue;
        const snap = compactSnapshot({ ...base, ev: c.snapEvents }, c.id);
        c.snapEvents = [];
        this.send(c, { t: MSG.SNAP, s: snap });
      }
    }
    if (game.match.state === 'ended' && !wasEnded) this.onMatchEnd();
    else if (this.inter && game.match.state !== 'ended') { this.inter = null; this.broadcastVotes(); } // the game reset itself (no human left)
    if (this.inter && game.time >= this.inter.autoAt) this.startNext();
    if (game.match.hold && !this.lobby && game.time >= this.holdUntil) { this.pendingLoads.clear(); game.setHold(false); this.log('load timeout: countdown released'); }
  }
  tickStats() { const t = this.tickTimes; return { avg: t.reduce((a, b) => a + b, 0) / (t.length || 1), max: Math.max(0, ...t) }; }
}

// Input validation: every field the simulation reads must be a finite number in range. Rejected commands are dropped
// (never executed), so a hostile client can at worst freeze its own player.
export const MAX_CMDS_PER_MSG = 8;   // client sends the last 3 commands per message; 8 leaves room for catch-up bursts
export const MAX_CMD_RATE = 120;     // new commands per second per client (client runs 60 Hz; 2x allows post-stall catch-up)
export const MAX_CMD_QUEUE = GAME_MAX_CMD_QUEUE; // same bound as Game.MAX_CMD_QUEUE (~1.5 s of input)
export function validCmd(c) {
  if (!c || typeof c !== 'object') return false;
  if (!Number.isInteger(c.seq) || c.seq <= 0 || c.seq > 2 ** 31) return false;
  if (!Number.isFinite(c.forward) || !Number.isFinite(c.right) || !Number.isFinite(c.up)) return false;
  if (Math.abs(c.forward) > 127 || Math.abs(c.right) > 127 || Math.abs(c.up) > 127) return false;
  if (!Array.isArray(c.angles) || c.angles.length < 2 || !Number.isFinite(c.angles[0]) || !Number.isFinite(c.angles[1])) return false;
  if (Math.abs(c.angles[0]) > 1e6 || Math.abs(c.angles[1]) > 1e6) return false;
  if (c.buttons != null && (!Number.isInteger(c.buttons) || c.buttons < 0 || c.buttons > 0xffff)) return false;
  if (c.weapon != null && (!Number.isInteger(c.weapon) || c.weapon < 0 || c.weapon > 8)) return false;
  if (c.vt != null && !Number.isFinite(c.vt)) return false;
  return true;
}

// In-memory link pair for a host that is also a player.
export function loopbackPair() {
  const a = { onmessage: null, onclose: null, send: (o) => queueMicrotask(() => b.onmessage && b.onmessage(clone(o))), close: () => { a.onclose && a.onclose(); b.onclose && b.onclose(); } };
  const b = { onmessage: null, onclose: null, send: (o) => queueMicrotask(() => a.onmessage && a.onmessage(clone(o))), close: () => { b.onclose && b.onclose(); a.onclose && a.onclose(); } };
  return [a, b];
}
const clone = (o) => JSON.parse(JSON.stringify(o));
