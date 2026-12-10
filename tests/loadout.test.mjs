// Weapon rule (rules.loadout): everyone spawns with only the chosen weapon (+ the knife), bots included.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../shared/game.js';
import { Bot } from '../shared/bot.js';
import { loadMap } from '../shared/map.js';
import { WEAPONS, LOADOUTS, EV } from '../shared/constants.js';

const mask = (ws) => ws.reduce((m, w) => m | (1 << w), 0);

test('each weapon rule gives exactly its weapons, with the right one in hand', async () => {
  const map = await loadMap('testbox');
  for (const [rule, ws] of Object.entries(LOADOUTS)) {
    const g = new Game(map, { rules: { loadout: rule, warmup: 0 } });
    const p = g.addPlayer(1, 'a'); g.spawnPlayer(p, true);
    assert.equal(p.weapons, mask(ws), rule);
    assert.ok(ws.includes(p.weapon), rule + ' holds an allowed weapon');
  }
  assert.equal(new Game(map, { rules: { loadout: 'bazooka' } }).rules.loadout, 'all', 'unknown rule falls back to all weapons');
});

test('switching to a weapon outside the rule does nothing; bots fight with what they have', async () => {
  const map = await loadMap('testbox');
  for (const rule of ['sr', 'knife']) {
    const g = new Game(map, { seed: 3, rules: { loadout: rule, warmup: 500 } });
    const a = g.addPlayer(1, 'a', { isBot: true }), b = g.addPlayer(2, 'b', { isBot: true });
    const bots = [new Bot(g, a, { skill: 0.8, seed: 4 }), new Bot(g, b, { skill: 0.8, seed: 5 })];
    const used = new Set(); let fires = 0;
    for (let i = 0; i < 60 * 40; i++) { for (const bt of bots) bt.think(); for (const e of g.step()) if (e.type === EV.FIRE) { fires++; used.add(e.weapon ?? g.players.get(e.id).weapon); } }
    for (const w of used) assert.ok(LOADOUTS[rule].includes(w), `${rule}: fired weapon ${w}`);
    assert.ok(fires > 0, rule + ': the bots still fight');
    for (const p of g.players.values()) assert.equal(p.weapons, mask(LOADOUTS[rule]));
  }
});

test('the host changing the rules while the room is open rebuilds the match with them (session.setRules)', async () => {
  const { GameSession, loopbackPair } = await import('../shared/session.js');
  const { MSG, PROTOCOL_VERSION } = await import('../shared/protocol.js');
  const s = new GameSession(await loadMap('testbox'), { rules: { loadout: 'all' }, loadMap });
  const [a, b] = loopbackPair(); const got = []; a.onmessage = (m) => got.push(m);
  s.attach(b, { local: true }); a.send({ t: MSG.JOIN, name: 'host', v: PROTOCOL_VERSION });
  await new Promise((r) => setTimeout(r, 5));
  await s.setRules({ map: 'testbox', mode: 'arena', rules: { loadout: 'sr', physics: 'cpm' } });
  const mc = got.filter((m) => m.t === MSG.MAPCHANGE).pop();
  assert.ok(mc, 'clients are told to follow');
  assert.equal(mc.mode, 'arena'); assert.equal(mc.rules.loadout, 'sr'); assert.equal(mc.rules.physics, 'cpm');
  assert.equal(s.game.rules.loadout, 'sr');
  // a guest joining afterwards gets the new rules in its WELCOME
  const [c, d] = loopbackPair(); const got2 = []; c.onmessage = (m) => got2.push(m);
  s.attach(d, {}); c.send({ t: MSG.JOIN, name: 'guest', v: PROTOCOL_VERSION });
  await new Promise((r) => setTimeout(r, 5));
  const w = got2.find((m) => m.t === MSG.WELCOME);
  assert.equal(w.rules.loadout, 'sr'); assert.equal(w.mode, 'arena');
});

test('two rule changes in quick succession: the second is applied after the first finishes, not dropped', async () => {
  const { GameSession } = await import('../shared/session.js');
  const s = new GameSession(await loadMap('testbox'), { rules: { loadout: 'all' }, loadMap });
  const p1 = s.setRules({ map: 'testbox', mode: 'duel', rules: { loadout: 'sr' } });
  const p2 = s.setRules({ map: 'yard', mode: 'duel', rules: { loadout: 'sr' } });
  await p1; await p2; for (let i = 0; i < 50 && s.map.name !== 'yard'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(s.map.name, 'yard'); assert.equal(s.game.rules.loadout, 'sr');
});

test('rematch screen: votes for the weapon rule and movement become the next match rules', async () => {
  const { GameSession, loopbackPair } = await import('../shared/session.js');
  const { MSG, PROTOCOL_VERSION } = await import('../shared/protocol.js');
  const s = new GameSession(await loadMap('testbox'), { rules: { loadout: 'all', physics: 'apex' }, loadMap });
  const [a, b] = loopbackPair(); const got = []; a.onmessage = (m) => got.push(m);
  s.attach(b, { local: true }); a.send({ t: MSG.JOIN, name: 'host', v: PROTOCOL_VERSION });
  await new Promise((r) => setTimeout(r, 5));
  s.onMatchEnd();
  a.send({ t: MSG.VOTE, loadout: 'sr', physics: 'vq3' }); await new Promise((r) => setTimeout(r, 5));
  let v = s.votesMsg(); assert.equal(v.next.loadout, 'sr'); assert.equal(v.next.physics, 'vq3');
  a.send({ t: MSG.VOTE, loadout: 'bogus' }); await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.votesMsg().next.loadout, 'all', 'an unknown rule is ignored');
  a.send({ t: MSG.VOTE, loadout: 'knife' }); await new Promise((r) => setTimeout(r, 5));
  await s.startNext();
  for (let i = 0; i < 50 && s.changing; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(s.game.rules.loadout, 'knife'); assert.equal(s.game.rules.physics, 'vq3');
  const mc = got.filter((m) => m.t === MSG.MAPCHANGE).pop();
  assert.ok(mc && mc.rules.loadout === 'knife' && mc.rules.physics === 'vq3', 'clients follow with the new rules');
});

test('room lobby: the match is held until every member but the leader is ready; rule changes clear ready; back to the lobby', async () => {
  const { GameSession, loopbackPair } = await import('../shared/session.js');
  const { MSG, PROTOCOL_VERSION } = await import('../shared/protocol.js');
  const s = new GameSession(await loadMap('testbox'), { rules: { warmup: 0 }, loadMap, lobby: true });
  const [a, b] = loopbackPair(); const gotA = []; a.onmessage = (m) => gotA.push(m);
  s.attach(b, { local: true }); a.send({ t: MSG.JOIN, name: 'leader', v: PROTOCOL_VERSION });
  const [c, d] = loopbackPair(); const gotC = []; c.onmessage = (m) => gotC.push(m);
  s.attach(d, {}); c.send({ t: MSG.JOIN, name: 'guest', v: PROTOCOL_VERSION });
  await new Promise((r) => setTimeout(r, 5));
  const step = (n) => { for (let i = 0; i < n; i++) s.game.step(); };
  let lob = gotC.filter((m) => m.t === MSG.LOBBY).pop();
  assert.ok(lob && lob.open && lob.players.length === 2, 'both see the lobby with two members');
  assert.equal(lob.leader, lob.players.find((p) => p.name === 'leader').id, 'the host is the leader');
  step(300); assert.notEqual(s.game.match.state, 'playing', 'held while the lobby is open');
  // the leader changes a rule: still the lobby, ready flags cleared
  c.send({ t: MSG.REMATCH, ready: true }); await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.lobby, false, 'the only member ready -> the match starts');
  s.backToLobby(); assert.equal(s.lobby, true);
  await s.setRules({ map: 'testbox', mode: 'duel', rules: { loadout: 'sr' } });
  lob = gotC.filter((m) => m.t === MSG.LOBBY).pop();
  assert.ok(lob.open && lob.rules.loadout === 'sr' && !lob.players.find((p) => p.name === 'guest').ready, 'rule change keeps the lobby open and clears ready');
  step(300); assert.notEqual(s.game.match.state, 'playing', 'still held after the map rebuild');
  a.send({ t: MSG.LOADED, map: 'testbox' }); c.send({ t: MSG.LOADED, map: 'testbox' });
  c.send({ t: MSG.REMATCH, ready: true }); await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.lobby, false);
  step(400); assert.equal(s.game.match.state, 'playing', 'the match runs once everyone is ready');
});

test('個人戦 (ffa) runs 3-4 players to the time limit; チーム戦 (team): no friendly fire, team spawns, team score decides', async () => {
  const { Game } = await import('../shared/game.js');
  const { WEAPONS } = await import('../shared/constants.js');
  const map = await loadMap('testbox');
  const g = new Game(map, { mode: 'ffa', rules: { warmup: 0, timelimit: 2000 } });
  const ps = [1, 2, 3].map((i) => g.addPlayer(i, 'p' + i));
  for (let i = 0; i < 30; i++) g.step();
  assert.equal(g.match.state, 'playing');
  g.killPlayer(ps[1], ps[0], WEAPONS.MACHINEGUN);
  for (let i = 0; i < 160; i++) g.step();
  assert.equal(g.match.state, 'ended'); assert.equal(g.match.winner, 1);
  const t = new Game(map, { mode: 'team', rules: { warmup: 0, timelimit: 2000 } });
  const a = t.addPlayer(1, 'a', { team: 1 }), b = t.addPlayer(2, 'b', { team: 1 }), c = t.addPlayer(3, 'c', { team: 2 }), d = t.addPlayer(4, 'd', { team: 2 });
  for (let i = 0; i < 30; i++) t.step();
  const hp = b.health; t.damage(b, a, 50, [1, 0, 0], b.ps.origin, WEAPONS.MACHINEGUN, 0);
  assert.equal(b.health, hp, 'no friendly fire');
  t.damage(c, a, 50, [1, 0, 0], c.ps.origin, WEAPONS.MACHINEGUN, 0);
  assert.ok(c.health < hp, 'enemies take damage');
  const before = t.teamScores();
  t.killPlayer(c, a, WEAPONS.MACHINEGUN); t.killPlayer(d, b, WEAPONS.MACHINEGUN); t.killPlayer(c, a, WEAPONS.MACHINEGUN);
  const after = t.teamScores();
  assert.equal(after[1] - before[1], 2, 'team score = sum of its players frags'); assert.equal(after[2], before[2]);
  for (const p of [a, b, c, d]) p.frags = 0; a.frags = 3; c.frags = 1;
  for (let i = 0; i < 160; i++) t.step();
  assert.equal(t.match.state, 'ended'); assert.equal(t.match.winnerTeam, 1);
  if (map.spawns.some((s) => s.origin[0] < 0) && map.spawns.some((s) => s.origin[0] > 0)) for (const p of [a, b]) { t.spawnPlayer(p, false); assert.ok(p.ps.origin[0] < 0, 'team 1 spawns west'); }
});

test('room lobby: up to 4 members, the leader sets who plays / watches and the teams; watchers are not in the match', async () => {
  const { GameSession, loopbackPair } = await import('../shared/session.js');
  const { MSG, PROTOCOL_VERSION } = await import('../shared/protocol.js');
  const s = new GameSession(await loadMap('yard'), { rules: { warmup: 0 }, loadMap, lobby: true });
  const ends = [];
  for (let i = 0; i < 5; i++) {
    const [a, b] = loopbackPair(); const got = []; a.onmessage = (m) => got.push(m);
    s.attach(b, i === 0 ? { local: true } : {}); a.send({ t: MSG.JOIN, name: 'p' + i, v: PROTOCOL_VERSION });
    ends.push({ a, got });
  }
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(ends[4].got.some((m) => m.t === MSG.KICK && m.reason === 'server full'), 'a 5th person is turned away');
  let lob = ends[0].got.filter((m) => m.t === MSG.LOBBY).pop();
  assert.equal(lob.players.length, 4);
  assert.deepEqual(lob.players.map((p) => p.role), ['player', 'player', 'spec', 'spec'], 'duel: two play, the rest watch');
  assert.equal(lob.startable, true);
  // チーム戦 2 vs 2
  await s.setRules({ map: 'yard', mode: 'team' });
  const ids = lob.players.map((p) => p.id);
  const L = ends[0].a;
  L.send({ t: MSG.ROLE, id: ids[2], role: 'player', team: 2 }); L.send({ t: MSG.ROLE, id: ids[3], role: 'player', team: 1 }); L.send({ t: MSG.ROLE, id: ids[1], team: 2 });
  ends[1].a.send({ t: MSG.ROLE, id: ids[1], role: 'spec' }); // only the leader may set roles
  await new Promise((r) => setTimeout(r, 5));
  lob = ends[0].got.filter((m) => m.t === MSG.LOBBY).pop();
  assert.deepEqual(lob.players.map((p) => [p.role, p.team]), [['player', 1], ['player', 2], ['player', 2], ['player', 1]]);
  for (const e of ends.slice(0, 4)) e.a.send({ t: MSG.LOADED, map: 'yard' });
  for (const e of ends.slice(1, 4)) e.a.send({ t: MSG.REMATCH, ready: true });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.lobby, false, 'all ready -> started');
  assert.deepEqual([...s.game.players.values()].map((p) => p.team).sort(), [1, 1, 2, 2]);
  // back to the lobby, then 1 player + 3 watchers is not startable in チーム戦
  s.backToLobby();
  for (const id of ids.slice(1)) L.send({ t: MSG.ROLE, id, role: 'spec' });
  await new Promise((r) => setTimeout(r, 5));
  lob = ends[0].got.filter((m) => m.t === MSG.LOBBY).pop();
  assert.equal(lob.startable, false); assert.ok(lob.why);
  // 個人戦 with two players and two watchers: watchers are out of the game once it starts
  await s.setRules({ map: 'yard', mode: 'ffa' });
  L.send({ t: MSG.ROLE, id: ids[1], role: 'player' });
  await new Promise((r) => setTimeout(r, 5));
  for (const e of ends.slice(0, 4)) e.a.send({ t: MSG.LOADED, map: 'yard' });
  for (const e of ends.slice(1, 4)) e.a.send({ t: MSG.REMATCH, ready: true });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.lobby, false);
  assert.deepEqual([...s.game.players.keys()].sort(), [ids[0], ids[1]].sort());
  { let t = 1000; for (let i = 0; i < 10; i++) s.frame(t += 50); await new Promise((r) => setTimeout(r, 5)); }
  assert.ok(ends[2].got.some((m) => m.t === MSG.SNAP), 'a watcher still gets snapshots');
});
