// The browser host's authoritative match, run off the main thread. On the main thread the 60 Hz simulation shared a
// thread with rendering: whenever a frame took long to draw, ticks and snapshots stalled for everyone (measured: the
// guest received 13-29 snapshots/s instead of 60 on a slow GPU). In a worker the session keeps its own clock, so a
// slow renderer on the host only costs the host frames, never the match.
//
// Protocol with client/net/host.js (structured-clone messages):
//   main -> worker  { k: 'init', mapName, opts } | { k: 'attach', id, meta } | { k: 'msg', id, m } | { k: 'close', id }
//                   | { k: 'addBot', skill }
//   worker -> main  { k: 'ready' } | { k: 'send', id, m } | { k: 'close', id } | { k: 'error', message }
// Each `id` is one client link (the host's own loopback client, or a remote guest's DataChannel).
import { GameSession } from '../../shared/session.js';
import { loadMap } from '../../shared/map.js';

let session = null;
const links = new Map(); // id -> the link object handed to session.attach
const early = [];        // messages that arrive while the map is still loading

async function init(mapName, opts) {
  try {
    const map = await loadMap(mapName);
    session = new GameSession(map, { ...opts, log: (...a) => console.log('[host]', ...a) });
    setInterval(() => session.frame(performance.now()), 4);
    postMessage({ k: 'ready' });
    for (const msg of early.splice(0)) handle(msg);
  } catch (e) { postMessage({ k: 'error', message: String(e && e.message || e) }); }
}

function handle(msg) {
  if (!session) { early.push(msg); return; }
  switch (msg.k) {
    case 'attach': {
      const id = msg.id;
      const link = {
        onmessage: null, onclose: null,
        send: (m) => postMessage({ k: 'send', id, m }),
        close: () => { if (links.delete(id)) postMessage({ k: 'close', id }); },
      };
      links.set(id, link);
      session.attach(link, msg.meta || {});
      break;
    }
    case 'msg': { const l = links.get(msg.id); if (l && l.onmessage) l.onmessage(msg.m); break; }
    case 'close': { const l = links.get(msg.id); if (l) { links.delete(msg.id); if (l.onclose) l.onclose(); } break; }
    case 'addBot': session.addBot(undefined, msg.skill); break;
    case 'rules': session.setRules(msg.r); break;
  }
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg && msg.k === 'init') init(msg.mapName, msg.opts || {});
  else if (msg) handle(msg);
};
