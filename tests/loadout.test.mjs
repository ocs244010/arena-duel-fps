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
