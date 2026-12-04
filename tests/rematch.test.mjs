// Rematch on another map / after a rule change: the new Game restarts game.time at 0, and the per-client command rate
// window must not keep the old game's timestamps (it used to drop every command until the new game's clock caught up
// with the old one - minutes after a full match: the player was pulled back to the spawn and the client, replaying a
// full queue of unacknowledged commands on every snapshot, slowed down).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameSession, loopbackPair } from '../shared/session.js';
import { loadMap } from '../shared/map.js';
import { MSG, PROTOCOL_VERSION } from '../shared/protocol.js';

const tick = () => new Promise((r) => setTimeout(r, 2));

test('after a long match and a map change, the server keeps accepting the player\'s commands', async () => {
  const s = new GameSession(await loadMap('testbox'), { rules: { warmup: 0 }, loadMap });
  const [a, b] = loopbackPair(); a.onmessage = () => {};
  s.attach(b, {}); a.send({ t: MSG.JOIN, name: 'A', v: PROTOCOL_VERSION });
  await tick();
  const id = [...s.clients.values()][0].id;
  let seq = 0;
  const cmd = () => ({ seq: ++seq, forward: 127, right: 0, up: 0, buttons: 0, angles: [0, 0, 0], weapon: 0, vt: 0 });
  // two minutes of play: one command per tick
  for (let i = 0; i < 60 * 120; i++) { s.handle([...s.clients.values()][0], { t: MSG.CMD, c: [cmd()] }); s.step(); }
  assert.ok(s.game.time > 100000);
  await s.setRules({ map: 'testbox', mode: 'duel', rules: {} });
  assert.ok(s.game.time < 1000, 'a new game started');
  const p = s.game.players.get(id), c = [...s.clients.values()][0];
  const dropped = c.cmdsDropped;
  for (let i = 0; i < 120; i++) { s.handle(c, { t: MSG.CMD, c: [cmd()] }); s.step(); }
  assert.equal(c.cmdsDropped - dropped, 0, 'no command dropped after the map change');
  assert.equal(p.lastCmdSeq, seq, 'the latest command was executed');
});
