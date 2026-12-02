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
