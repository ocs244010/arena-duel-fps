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
