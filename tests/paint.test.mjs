// Player paint relay (MSG.PAINT): a joined player's drawing goes to everyone else, a later joiner (or spectator) gets
// the earlier drawings, and anything that is not a small PNG/WebP data URL for a known skin is dropped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameSession, loopbackPair } from '../shared/session.js';
import { loadMap } from '../shared/map.js';
import { PROTOCOL_VERSION, MSG, PAINT_MAX_CHARS, validPaint } from '../shared/protocol.js';
import { PLAYER_SKINS } from '../shared/constants.js';

const tick = () => new Promise((r) => setTimeout(r, 5));
function client(s, name, extra = {}) {
  const [a, b] = loopbackPair(); const got = [];
  a.onmessage = (m) => got.push(m);
  s.attach(b, { addr: name });
  a.send({ t: MSG.JOIN, name, v: PROTOCOL_VERSION, ...extra });
  return { send: (m) => a.send(m), got, paints: () => got.filter((m) => m.t === MSG.PAINT) };
}
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('validPaint accepts small png/webp data URLs for a known skin only', () => {
  assert.ok(validPaint('plain', PNG, PLAYER_SKINS));
  assert.ok(validPaint('plain', 'data:image/webp;base64,UklGRg==', PLAYER_SKINS));
  assert.ok(validPaint('plain', '', PLAYER_SKINS));
  assert.ok(!validPaint('sarge', PNG, PLAYER_SKINS), 'the old skins are gone');                       // '' clears the drawing
  assert.ok(!validPaint('nobody', PNG, PLAYER_SKINS));
  assert.ok(!validPaint('plain', 'javascript:alert(1)', PLAYER_SKINS));
  assert.ok(!validPaint('plain', 'data:image/svg+xml;base64,PHN2Zz4=', PLAYER_SKINS));
  assert.ok(!validPaint('plain', 'data:image/png;base64,' + 'A'.repeat(PAINT_MAX_CHARS), PLAYER_SKINS));
  assert.ok(!validPaint('plain', 42, PLAYER_SKINS));
});

test('a drawing is relayed to the other player and handed to later joiners and spectators', async () => {
  const s = new GameSession(await loadMap('testbox'), { rules: { warmup: 0, timelimit: 60000 } });
  const a = client(s, 'A'); await tick();
  a.send({ t: MSG.PAINT, s: 'plain', d: PNG }); await tick();
  const b = client(s, 'B'); await tick();
  const toB = b.paints();
  assert.equal(toB.length, 1); assert.equal(toB[0].s, 'plain'); assert.equal(toB[0].d, PNG);
  assert.equal(a.paints().length, 0, 'the sender does not get its own drawing back');
  b.send({ t: MSG.PAINT, s: 'plain', d: PNG }); await tick();
  assert.equal(a.paints().length, 1); assert.equal(a.paints()[0].s, 'plain');
  const w = client(s, 'W', { spectate: true }); await tick();
  assert.equal(w.paints().length, 2, 'a spectator sees both drawings');
  // junk is dropped, and so is a second drawing within a second
  const n = b.paints().length;
  a.send({ t: MSG.PAINT, s: 'plain', d: 'data:text/html;base64,PGI+' }); await tick();
  a.send({ t: MSG.PAINT, s: 'plain', d: '' }); await tick();
  assert.equal(b.paints().length, n);
  s.close && s.close();
});

test('room-code (PeerJS) channel: a drawing larger than the 16300-byte JSON limit is split and rebuilt', async () => {
  const { peerSend, peerAssembler, fatalPeerError } = await import('../client/net/transport.js');
  const got = [], assemble = peerAssembler();
  // PeerJS's JSON channel: messages of 16300 bytes or more are refused with an error instead of sent
  const conn = { open: true, send(o) { const b = new TextEncoder().encode(JSON.stringify(o)).byteLength; if (b >= 16300) throw new Error('too big ' + b); const m = assemble(JSON.parse(JSON.stringify(o))); if (m) got.push(m); } };
  const big = { t: MSG.PAINT, id: 2, s: 'plain', d: 'data:image/png;base64,' + 'Q'.repeat(PAINT_MAX_CHARS - 30) };
  peerSend(conn, big);
  peerSend(conn, { t: MSG.CHAT, text: 'あ'.repeat(4000) }); // 3-byte characters: still under the limit per piece
  peerSend(conn, { t: MSG.PING, c: 1 });
  assert.equal(got.length, 3);
  assert.deepEqual(got[0], big);
  assert.equal(got[1].text.length, 4000);
  assert.equal(got[2].t, MSG.PING);
  assert.equal(fatalPeerError({ type: 'message-too-big' }), false);
  assert.equal(fatalPeerError({ type: 'network' }), true);
});
