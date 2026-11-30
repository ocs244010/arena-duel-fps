// Client bootstrap: menu, connection modes (server / practice / P2P host / P2P join), fixed-step input loop, render loop.
import { loadMap } from '../shared/map.js';
import { angleVectors } from '../shared/vec3.js';
import { traceBox } from '../shared/trace.js';
import { MAPS, DEFAULT_MAP } from '../maps/index.js';
import { MSG, PROTOCOL_VERSION } from '../shared/protocol.js';
import { TICK_MS, EV, BOT_TIERS, PLAYER_SKINS, PLAYER_COLORS, PHYSICS, ROYALE, playerColorHex } from '../shared/constants.js';
import { WsTransport, RtcTransport, PeerTransport, makeRoomCode, normalizeRoomCode } from './net/transport.js';
import { ClientGame } from './net/clientgame.js';
import { BrowserHost } from './net/host.js';
import { Input, ACTIONS, normalizeBindings, bindingLabel, keyLabel } from './input.js';
import { isTouchDevice, setupTouchControls } from './touch.js';
import { Hud } from './hud.js';
import { Renderer } from './render/renderer.js';
import { SKIN_PALETTE } from './render/playermodel.js';
import { AudioEngine } from './audio/audio.js';
import { DemoRecorder } from './demo.js';
import { DemoStore, DemoPlayer, unpackDemo, downloadDemo } from './demoplayer.js';

const $ = (id) => document.getElementById(id);
const settings = load();
const canvas = $('gl');
const hud = new Hud();
const audio = new AudioEngine();
let renderer = null, cg = null, input = null, host = null, running = false, loadingMap = false, demoPlayer = null;
// demos: every match is recorded (setting "Record demos") and kept in IndexedDB; the Demos panel lists / plays / exports them
const demoStore = new DemoStore({ keep: 10 });
const recorder = new DemoRecorder({ onDemo: (d) => demoStore.add(d).then((rec) => { refreshDemos(); console.log('[demo] saved', rec.name, Math.round(rec.bytes / 1024) + ' KB'); }).catch((e) => console.warn('[demo] not saved:', e)) });
window.__arena = { get cg() { return cg; }, get renderer() { return renderer; }, get audio() { return audio; }, get input() { return input; }, get host() { return host; }, get demo() { return demoPlayer; }, demos: demoStore, recorder, hud, settings }; // for automated evidence capture

// ---- menu ----
const MODE_BLURB = { duel: '5分間で倒した数を競う・同点ならサドンデスの延長戦', arena: 'ラウンド制・1キルで決着（90秒経ったら体力が多いほうの勝ち）・6ラウンド先取', royale: `全員が敵・最大${ROYALE.maxPlayers}人・復活なし・安全地帯が縮む・最後の1人が勝ち` };
$('name').value = settings.name; $('server').value = settings.server || defaultServer();
$('sens').value = settings.sens; $('sens-v').textContent = settings.sens; $('fov').value = settings.fov; $('fov-v').textContent = settings.fov; $('vol').value = settings.vol; $('opt-cshair').checked = !!settings.bigCrosshair; $('opt-interp').value = settings.interp;
$('sens').oninput = (e) => { settings.sens = +e.target.value; $('sens-v').textContent = settings.sens; if (input) input.sensitivity = settings.sens; save(); };
$('fov').oninput = (e) => { settings.fov = +e.target.value; $('fov-v').textContent = settings.fov; if (renderer) renderer.setFov(settings.fov); save(); };
$('vol').oninput = (e) => { settings.vol = +e.target.value; audio.setVolume(settings.vol); save(); };
$('opt-cshair').onchange = (e) => { settings.bigCrosshair = e.target.checked; $('crosshair').classList.toggle('large', settings.bigCrosshair); save(); };
$('opt-announcer').checked = settings.announcer !== false;
$('opt-announcer').onchange = (e) => { settings.announcer = e.target.checked; audio.announcerEnabled = settings.announcer; if (!settings.announcer) audio.stopAnnounce(); save(); };
$('opt-demos').checked = settings.recordDemos !== false;
$('opt-demos').onchange = (e) => { settings.recordDemos = e.target.checked; save(); if (!settings.recordDemos) recorder.disarm(); else if (cg && cg.localId) recorder.arm(DemoRecorder.headerFrom(cg)); };
// map / mode selectors (host side; the guest learns both from the WELCOME handshake), bot difficulty for practice
for (const mp of MAPS) { const o = document.createElement('option'); o.value = mp.id; o.textContent = mp.title; $('map').appendChild(o); }
if (!MAPS.some((mp) => mp.id === settings.map)) settings.map = DEFAULT_MAP;
// Battle royale is hidden from the menu (the mode itself stays in the code); a saved 'royale' choice falls back to duel
if (!['duel', 'arena'].includes(settings.mode)) settings.mode = 'duel';
if (!BOT_TIERS[settings.botSkill]) settings.botSkill = 'normal';
$('map').value = settings.map; $('map-blurb').textContent = (MAPS.find((mp) => mp.id === settings.map) || {}).blurb || '';
$('map').onchange = (e) => { settings.map = e.target.value; $('map-blurb').textContent = (MAPS.find((mp) => mp.id === settings.map) || {}).blurb || ''; save(); };
$('mode').value = settings.mode; $('mode-blurb').textContent = MODE_BLURB[settings.mode];
$('mode').onchange = (e) => { settings.mode = e.target.value; $('mode-blurb').textContent = MODE_BLURB[settings.mode]; save(); };
$('bot-skill').value = settings.botSkill;
$('bot-skill').onchange = (e) => { settings.botSkill = e.target.value; save(); };
$('opt-interp').onchange = (e) => { settings.interp = +e.target.value; if (cg) cg.interpSnaps = settings.interp; save(); };
// physics rule (host side, like map / mode): vq3 or CPM air control; a dedicated server keeps its own rules
const PHYSICS_BLURB = { vq3: '標準のQuake 3の動き', cpm: 'ProModeの空中制御：空中で前キーを押すと曲がれる、A/Dの空中ストレイフが鋭い' };
if (!PHYSICS.includes(settings.physics)) settings.physics = 'vq3';
$('physics').value = settings.physics; $('physics-blurb').textContent = PHYSICS_BLURB[settings.physics];
$('physics').onchange = (e) => { settings.physics = e.target.value; $('physics-blurb').textContent = PHYSICS_BLURB[settings.physics]; save(); };
// ---- identity: skin + colour (sent in JOIN, echoed in snapshots so the opponent sees them) ----
const SKIN_BLURB = { sarge: 'オリーブ色の鎧、定番の兵士', visor: '青白い鎧、ミラーバイザー', anarki: 'マゼンタのパンク、素顔' };
const SKIN_JA = { sarge: 'サージ', visor: 'バイザー', anarki: 'アナーキー' };
const COLOR_JA = { red: '赤', orange: 'オレンジ', yellow: '黄', green: '緑', cyan: '水色', blue: '青', purple: '紫', magenta: 'マゼンタ', white: '白' };
const KICK_JA = { 'server full': 'サーバーが満員です', 'spectators full': '観戦の枠も満員です（2人まで）' };
if (!PLAYER_SKINS.includes(settings.skin)) settings.skin = 'sarge';
if (!Number.isInteger(settings.color) || !PLAYER_COLORS[settings.color]) settings.color = 5;
for (const s of PLAYER_SKINS) { const o = document.createElement('option'); o.value = s; o.textContent = SKIN_JA[s] || (s[0].toUpperCase() + s.slice(1)); $('skin').appendChild(o); }
PLAYER_COLORS.forEach((c, i) => { const d = document.createElement('span'); d.className = 'sw'; d.title = COLOR_JA[c.name] || c.name; d.style.setProperty('--c', hexCss(c.hex)); d.onclick = () => { settings.color = i; save(); refreshIdentity(); }; $('colors').appendChild(d); });
$('skin').onchange = (e) => { settings.skin = e.target.value; save(); refreshIdentity(); };
function refreshIdentity() {
  $('skin').value = settings.skin; $('skin-blurb').textContent = SKIN_BLURB[settings.skin] || '';
  [...$('colors').children].forEach((d, i) => d.classList.toggle('on', i === settings.color));
  $('color-name').textContent = COLOR_JA[PLAYER_COLORS[settings.color].name] || PLAYER_COLORS[settings.color].name;
  drawSkinPreview($('skin-preview'), settings.skin, PLAYER_COLORS[settings.color].hex);
}
// Menu preview: a small 2D figure in the skin's palette (armour / plate / undersuit / flesh) with the chosen colour
// on the visor and the chest stripe, the same parts the third-person model lights up.
function drawSkinPreview(canvas, skin, colorHex) {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height, pal = SKIN_PALETTE[skin] || SKIN_PALETTE.sarge;
  const rgb = (c, k = 1) => `rgb(${c.map((v) => Math.round(Math.min(1, v * k) * 255)).join(',')})`;
  const col = hexCss(colorHex);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(W / 2, H - 8, 26, 6, 0, 0, Math.PI * 2); ctx.fill(); // blob shadow
  const rect = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  rect(34, 84, 11, 30, rgb(pal.suit)); rect(51, 84, 11, 30, rgb(pal.suit));                       // legs
  rect(31, 110, 15, 8, rgb(pal.plate, 0.9)); rect(50, 110, 15, 8, rgb(pal.plate, 0.9));           // boots
  rect(36, 92, 8, 12, rgb(pal.base, 0.9)); rect(52, 92, 8, 12, rgb(pal.base, 0.9));               // thigh plates
  rect(30, 76, 36, 10, rgb(pal.suit)); rect(30, 74, 36, 3, rgb(pal.plate));                       // pelvis + belt
  rect(28, 44, 40, 32, rgb(pal.base)); rect(18, 44, 10, 26, rgb(pal.suit)); rect(68, 44, 10, 26, rgb(pal.suit)); // chest + arms
  rect(16, 40, 14, 10, rgb(pal.base, 1.05)); rect(66, 40, 14, 10, rgb(pal.base, 1.05));         // shoulder pads
  rect(38, 50, 20, 14, rgb(pal.plate)); ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 8; ctx.fillRect(28, 66, 40, 4); ctx.fillRect(44, 54, 8, 5); ctx.shadowBlur = 0; // breastplate, stripe, emblem
  rect(19, 70, 8, 10, rgb(pal.plate, 0.9)); rect(69, 70, 8, 10, rgb(pal.plate, 0.9));           // hands
  ctx.fillStyle = pal.face ? rgb(pal.flesh) : rgb(pal.suit); ctx.beginPath(); ctx.ellipse(48, 30, 11, 12, 0, 0, Math.PI * 2); ctx.fill(); // head
  ctx.fillStyle = rgb(pal.base, 1.05); ctx.beginPath(); ctx.ellipse(48, 27, 12.5, 12, 0, Math.PI, Math.PI * 2); ctx.fill(); // helmet cap
  ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 10; ctx.fillRect(39, 27, 18, 5); ctx.shadowBlur = 0;   // visor
}
function hexCss(h) { return '#' + (h >>> 0).toString(16).padStart(6, '0'); }
refreshIdentity();
// ---- keys: the bindings table (click a binding, press a key / mouse button / wheel; Esc cancels) ----
settings.keys = normalizeBindings(settings.keys);
let listening = null; // { action, btn } while a rebind waits for a key
function buildKeys() {
  const t = $('keys'); t.innerHTML = '';
  for (const [a, label] of ACTIONS) {
    const tr = document.createElement('tr'); tr.innerHTML = `<td class="a">${label}</td><td class="b"></td>`;
    const b = document.createElement('button'); b.className = 'kb'; b.dataset.action = a; b.textContent = bindingLabel(settings.keys[a]);
    b.onclick = () => startRebind(a, b);
    tr.lastChild.appendChild(b); t.appendChild(tr);
  }
  updateHelp();
}
function startRebind(action, btn) {
  cancelRebind();
  listening = { action, btn }; btn.classList.add('listening'); btn.textContent = 'キーを押してください...';
  $('keys-hint').textContent = `「${ACTIONS.find((x) => x[0] === action)[1]}」を設定中：キーかマウスボタンを押すか、ホイールを回してください（Escで取り消し）`;
}
function cancelRebind() { if (!listening) return; listening.btn.classList.remove('listening'); listening.btn.textContent = bindingLabel(settings.keys[listening.action]); listening = null; $('keys-hint').textContent = '変えたい操作をクリックして、キーかマウスボタンを押してください（Escで取り消し）'; }
function finishRebind(code) {
  const { action, btn } = listening; listening = null;
  settings.keys[action] = [code]; // one key per action after a rebind (defaults may list alternates)
  const stolen = [];
  for (const a in settings.keys) if (a !== action && settings.keys[a].includes(code)) { settings.keys[a] = settings.keys[a].filter((c) => c !== code); if (!settings.keys[a].length) stolen.push(ACTIONS.find((x) => x[0] === a)[1]); } // a key binds one action
  btn.classList.remove('listening'); save(); applyKeys();
  $('keys-hint').textContent = `${ACTIONS.find((x) => x[0] === action)[1]} = ${keyLabel(code)}` + (stolen.length ? `（${stolen.join('、')} の割り当てを外しました）` : '');
}
function applyKeys() { for (const b of $('keys').querySelectorAll('.kb')) b.textContent = bindingLabel(settings.keys[b.dataset.action]); if (input) input.setBindings(settings.keys); updateHelp(); }
function updateHelp() {
  const k = settings.keys, one = (a) => (k[a].length ? keyLabel(k[a][0]) : '-');
  const move = ['forward', 'left', 'back', 'right'].map(one); const moveTxt = move.every((m) => m.length === 1) ? move.join('') : move.join('/');
  const w1 = one('weapon1'), w4 = one('weapon4'), wheel = k.nextweapon.some((c) => c.startsWith('Wheel')) ? ' / ホイール' : '';
  $('help').textContent = `${moveTxt} 移動 · ${one('jump')} ジャンプ · ${one('crouch')} しゃがむ · ${one('attack')} 撃つ · ${w1}-${w4}${wheel} 武器 · ${one('scoreboard')} スコア · Esc メニュー`;
}
// capture-phase listeners so a rebind press never reaches the game (and Esc in the middle of one only cancels it)
document.addEventListener('keydown', (e) => { if (!listening) return; e.preventDefault(); e.stopImmediatePropagation(); if (e.code === 'Escape') cancelRebind(); else if (e.code) finishRebind(e.code); }, true);
document.addEventListener('mousedown', (e) => { if (!listening || e.target === listening.btn) return; e.preventDefault(); e.stopImmediatePropagation(); finishRebind('Mouse' + e.button); }, true);
document.addEventListener('contextmenu', (e) => { if (listening) e.preventDefault(); }, true);
document.addEventListener('wheel', (e) => { if (!listening) return; e.preventDefault(); e.stopImmediatePropagation(); finishRebind(e.deltaY > 0 ? 'WheelDown' : 'WheelUp'); }, { capture: true, passive: false });
$('keys-reset').onclick = () => { cancelRebind(); settings.keys = normalizeBindings({}); save(); applyKeys(); $('keys-hint').textContent = '初期設定に戻しました'; };
buildKeys();
window.__arena.rebind = (action, code) => { settings.keys[action] = [code]; save(); applyKeys(); }; // automation hook
let staticPage = false; // true when the page is not served by a game server (GitHub Pages etc.)
const NO_SERVER_MSG = 'このページにはゲームサーバーがありません。対戦するには「部屋を作る」でルームコードを送るか、相手のコードで「参加」してください。専用サーバーに入るときは、上の欄にアドレス（ws://ホスト:27960）を入力してください。';
$('btn-connect').onclick = () => { const url = $('server').value.trim(); if (staticPage && !url) { status(NO_SERVER_MSG); $('p2p-panel').open = true; return; } start({ kind: 'ws', url }); };
// practice: server bot when a game server serves the page, otherwise an in-browser session with a bot (no network at all)
$('btn-practice').onclick = () => { const url = $('server').value.trim(); if (staticPage && !url) start({ kind: 'local' }); else start({ kind: 'ws', url, bot: true }); };
$('btn-host').onclick = () => start({ kind: 'host-room' });
$('btn-join').onclick = () => start({ kind: 'join-room', room: $('room').value });
$('room').addEventListener('keydown', (e) => { if (e.key === 'Enter') start({ kind: 'join-room', room: $('room').value }); });
$('btn-host-manual').onclick = () => start({ kind: 'host' });
$('btn-join-manual').onclick = () => start({ kind: 'join', code: $('p2p-code').value });
$('btn-copy-room').onclick = () => copyText($('room-code').textContent, $('btn-copy-room'));
$('btn-copy-room-link').onclick = () => copyText(location.origin + location.pathname + '?room=' + $('room-code').textContent, $('btn-copy-room-link'));
const params = new URLSearchParams(location.search);
// Touch devices (phones/tablets): no keyboard, no pointer lock. The on-screen joystick/buttons (client/touch.js)
// take over instead of click-to-capture, same as the `nolock` automation param - so both gate the same checks.
const isTouch = isTouchDevice();
const noLock = !!params.get('nolock') || isTouch;
// Automation parameters: ?mode=arena&skill=pro&map=lava_spire pre-select the menu; ?rules={"rounds":3} overrides the
// match rules of a browser-hosted session (practice / P2P host) and is honoured only when the page is served from
// localhost (test hook, never on a public deployment).
const LOCAL_PAGE = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
// on localhost any map module (e.g. testbox) may be named for automation; a public page only offers the menu maps
if (params.get('map') && (MAPS.some((mp) => mp.id === params.get('map')) || (LOCAL_PAGE && /^[a-z0-9_]+$/.test(params.get('map'))))) { settings.map = params.get('map'); $('map').value = settings.map; }
if (params.get('mode') && MODE_BLURB[params.get('mode')] && params.get('mode') !== 'royale') { settings.mode = params.get('mode'); $('mode').value = settings.mode; $('mode-blurb').textContent = MODE_BLURB[settings.mode]; }
if (params.get('skill') && BOT_TIERS[params.get('skill')]) { settings.botSkill = params.get('skill'); $('bot-skill').value = settings.botSkill; }
if (params.get('name')) $('name').value = params.get('name').slice(0, 24);
if (params.get('physics') && PHYSICS.includes(params.get('physics'))) { settings.physics = params.get('physics'); $('physics').value = settings.physics; $('physics-blurb').textContent = PHYSICS_BLURB[settings.physics]; }
if (params.get('skin') && PLAYER_SKINS.includes(params.get('skin'))) settings.skin = params.get('skin');
if (params.get('color') && PLAYER_COLORS[+params.get('color')]) settings.color = +params.get('color');
if (params.get('skin') || params.get('color')) refreshIdentity();
let rulesOverride = null;
if (params.get('rules') && LOCAL_PAGE) { try { rulesOverride = JSON.parse(params.get('rules')); } catch { rulesOverride = null; } }
// Static hosting (e.g. GitHub Pages): no game server behind the page. Detect it once and put the P2P flow forward.
const servedByGameServer = fetch('info', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
servedByGameServer.then((info) => {
  if (info) return;
  staticPage = true;
  $('btn-connect').title = NO_SERVER_MSG; $('btn-practice').textContent = 'ボットと練習（オフライン）';
  $('p2p-panel').open = true;
  $('server').placeholder = 'ws://ホスト:27960（起動中のサーバーが必要）';
  if (!settings.server) $('server').value = '';
  status('このページにはゲームサーバーがありません。ルームコード（部屋を作る / 参加）で対戦するか、ボットと練習してください。');
  // shown inside another page's frame (e.g. a Claude artifact): that sandbox blocks game-server and peer-to-peer
  // connections, so say so and grey those buttons out instead of letting them fail silently
  let embedded = true; try { embedded = window.self !== window.top; } catch { embedded = true; }
  if (embedded) {
    const why = 'このページでは使えません（サーバー接続とルームコード対戦は、GitHub Pagesなどで公開したページで使えます）';
    for (const id of ['btn-connect', 'btn-host', 'btn-join', 'btn-host-manual', 'btn-join-manual']) { $(id).disabled = true; $(id).title = why; }
    $('p2p-panel').open = false;
    status('このページではボットとの練習だけ遊べます。サーバー接続とルームコード対戦は、GitHub Pagesなどで公開したページで使えます。');
  }
});
// Invite links: ?join=<invite code> pre-fills the code and starts the guest flow automatically.
const roomParam = params.get('room');
if (roomParam) { $('p2p-panel').open = true; $('room').value = normalizeRoomCode(roomParam); setTimeout(() => start({ kind: 'join-room', room: roomParam }), 100); }
const joinCode = params.get('join');
if (joinCode) { $('p2p-panel').open = true; $('p2p-panel').querySelector('details').open = true; $('p2p-code').value = joinCode; setTimeout(() => start({ kind: 'join', code: joinCode }), 100); }
const copyText = async (text, btn) => {
  try { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = 'コピーしました'; setTimeout(() => (btn.textContent = t), 1200); }
  catch { $('p2p-code').select(); document.execCommand && document.execCommand('copy'); }
};
$('btn-copy-code').onclick = () => copyText($('p2p-code').value, $('btn-copy-code'));
$('btn-copy-link').onclick = () => copyText(location.origin + location.pathname + '?join=' + encodeURIComponent($('p2p-code').value), $('btn-copy-link'));
// ---- demos panel: the library (newest first) with Play / Download / Delete, and Load file to import one ----
async function refreshDemos() {
  const list = $('demos-list');
  let demos = [];
  try { demos = await demoStore.list(); } catch (e) { list.innerHTML = '<div class="none">リプレイを保存できません（' + esc(e.message) + '）</div>'; return; }
  if (!demos.length) { list.innerHTML = '<div class="none">リプレイはまだありません。設定の「リプレイを記録」がオンなら毎試合記録されます</div>'; return; }
  list.innerHTML = demos.map((d) => `<div class="demo" data-id="${d.id}"><div class="n">${esc(d.name)}</div><div class="m">${fmtDur(d.duration)} · ${d.snaps || '?'}スナップショット · ${Math.round(d.bytes / 1024)} KB${d.gz ? ' gzip' : ''}</div><div class="b"><button class="play primary">再生</button><button class="dl">ダウンロード</button><button class="del">削除</button></div></div>`).join('');
  for (const row of list.querySelectorAll('.demo')) {
    const id = +row.dataset.id;
    row.querySelector('.play').onclick = async () => { try { $('demos-status').textContent = 'リプレイを読み込み中...'; const demo = await demoStore.get(id); $('demos-status').textContent = ''; start({ kind: 'demo', demo }); } catch (e) { $('demos-status').textContent = '再生できません: ' + e.message; } };
    row.querySelector('.dl').onclick = async () => { try { const rec = await demoStore.getRecord(id); const name = await downloadDemo(rec); $('demos-status').textContent = '保存しました: ' + name; } catch (e) { $('demos-status').textContent = 'ダウンロードに失敗しました: ' + e.message; } };
    row.querySelector('.del').onclick = async () => { await demoStore.remove(id); refreshDemos(); };
  }
}
$('btn-demo-load').onclick = () => $('demo-file').click();
$('demo-file').onchange = async (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = ''; if (!f) return;
  try { $('demos-status').textContent = f.name + ' を読み込み中...'; const demo = await unpackDemo(f); const rec = await demoStore.add(demo); await refreshDemos(); $('demos-status').textContent = '読み込みました: ' + rec.name; }
  catch (err) { $('demos-status').textContent = '読み込みに失敗しました: ' + err.message; }
};
$('demos-panel').addEventListener('toggle', () => { if ($('demos-panel').open) refreshDemos(); });
refreshDemos();
function fmtDur(ms) { const s = Math.round((ms || 0) / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function esc(t) { return String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
// ?auto=1 joins the server (bot=1: practice); ?auto=1&local=1 runs a browser-hosted practice match (no server needed)
if (params.get('auto')) setTimeout(() => start(params.get('local') ? { kind: 'local', name: params.get('name') } : { kind: 'ws', url: params.get('server') || defaultServer(), bot: params.get('bot') === '1', name: params.get('name') }), 100);

function defaultServer() { return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`; }
function status(t) { $('menu-status').textContent = t; }
const botSkill = () => BOT_TIERS[settings.botSkill] ?? BOT_TIERS.normal;

// Load a map into the renderer and the HUD (first start and every server-driven map change). Q3 shows the map only
// once the lightmap is loaded: wait for the vertex bake so the countdown never plays over unbaked black faces.
async function loadArena(mapName) {
  const map = await loadMap(mapName);
  renderer = renderer || new Renderer(canvas);
  renderer.loadMap(map); renderer.setFov(settings.fov);
  hud.setMap(map);
  if (renderer.bakePromise) { status('ライティングを準備中...'); await renderer.bakePromise; status(''); }
  return map;
}

async function start(mode) {
  if (running) return;
  if (mode.kind === 'demo') return startDemo(mode.demo);
  settings.name = mode.name || $('name').value.trim() || 'プレイヤー'; settings.server = $('server').value.trim(); save();
  $('full-panel').classList.add('hidden');
  status('読み込み中...');
  try {
    audio.init(); audio.resume(); audio.setVolume(settings.vol); audio.announcerEnabled = settings.announcer !== false; audio.loadVoices().catch((err) => console.warn('[audio] voice pack', err)); audio.loadSamples().catch((err) => console.warn('[audio] sample pack', err));
    let transport, mapName = settings.map || DEFAULT_MAP, gameMode = settings.mode || 'duel';
    const ident = { skin: settings.skin, color: settings.color };
    const hostOpts = () => ({ mode: gameMode, rules: { physics: settings.physics, ...(rulesOverride || {}) }, log: (...m) => console.log('[host]', ...m) });
    if (mode.kind === 'ws') {
      if (!mode.url) throw new Error('サーバーのアドレスがありません。ws://ホスト:27960 を入力するか、ルームコード（部屋を作る / 参加）を使ってください');
      transport = new WsTransport(normalizeWs(mode.url));
      try { await transport.connect(); } catch { throw new Error(normalizeWs(mode.url) + ' のサーバーにつながりません（起動していて接続できる状態か確認してください）。サーバーなしで遊ぶときは「部屋を作る / 参加」を使ってください。'); }
      // ask the server which map and mode it runs
      const info = await fetch(mode.url.replace(/^ws/, 'http').replace(/\/$/, '') + '/info').then((r) => r.json()).catch(() => null);
      if (info) { mapName = info.map; gameMode = info.mode; }
    } else if (mode.kind === 'local') {
      // practice without any server: the browser hosts the session and a bot fills the other slot
      const map = await loadMap(mapName);
      host = new BrowserHost(map, hostOpts());
      transport = host.localLink();
      // royale practice: fill the whole lobby with bots so elimination/placement actually means something; duel/arena
      // keep the single opponent they've always had.
      const botCount = gameMode === 'royale' ? host.session.opts.maxClients - 1 : 1;
      for (let i = 0; i < botCount; i++) host.addBot(botSkill());
      transport.onmessage = null;
    } else if (mode.kind === 'host-room') {
      if (!PeerTransport.available()) throw new Error('接続用のライブラリが読み込まれていません。下の「手動で接続」を使ってください');
      const map = await loadMap(mapName);
      host = new BrowserHost(map, hostOpts());
      transport = host.localLink();
      $('p2p-status').textContent = '部屋を登録中...';
      let code = makeRoomCode();
      for (let attempt = 0; ; attempt++) {
        try { await host.inviteRoom(code); break; }
        catch (e) { if (e && e.type === 'unavailable-id' && attempt < 3) { code = makeRoomCode(); continue; } throw new Error('接続仲介サービスにつながりません（' + (e && e.type || e.message) + '）。下の「手動で接続」を使ってください'); }
      }
      $('room-code').textContent = code; $('room-box').classList.remove('hidden');
      $('p2p-status').textContent = 'このルームコード（またはリンク）を対戦相手に送ってください。相手が参加すると試合が始まります。';
      transport.onmessage = null;
    } else if (mode.kind === 'join-room') {
      if (!PeerTransport.available()) throw new Error('接続用のライブラリが読み込まれていません。下の「手動で接続」を使ってください');
      const code = normalizeRoomCode(mode.room);
      if (code.length < 4) throw new Error('ホストから受け取ったルームコードを入力してください');
      const pt = new PeerTransport();
      $('p2p-status').textContent = '部屋 ' + code + ' に参加中...';
      try { await pt.join(code, (msg) => { $('p2p-status').textContent = msg; }); $('p2p-status').textContent = 'ホストに接続しました。ステージを読み込み中...'; }
      catch (e) { const t = e && e.type; throw new Error(t === 'peer-unavailable' ? '部屋 ' + code + ' のホストが見つかりません（コードが正しいか、ホストが「部屋を作る」を押してページを開いたままか確認してください）' : t === 'timeout' ? 'ホストは見つかりましたが、30秒以内に通信経路が開きませんでした（ICE ' + e.iceState + '）。もう一度試して、続くようならどちらかのネットワークが直接通信を遮断しています。専用サーバーを使ってください（README参照）' : t === 'network' || t === 'server-error' || t === 'socket-error' ? '接続仲介サーバーにつながりません（' + t + '）。ファイアウォールかプロキシが wss://0.peerjs.com を遮断しています。下の「手動で接続」かサーバーを使ってください' : '接続できませんでした（' + (t || e.message) + '、ICE ' + (e.iceState || '?') + '）。もう一度試すか、サーバーを使ってください'); }
      transport = pt;
      const hs = await handshake(transport, settings.name, ident, mode.spectate ? { spectate: true } : {});
      if (hs.kick) { transport.close(); roomFull(mode, hs.kick); return; }
      ({ map: mapName, mode: gameMode } = hs);
    } else if (mode.kind === 'host') {
      const map = await loadMap(mapName);
      host = new BrowserHost(map, hostOpts());
      transport = host.localLink();
      $('p2p-status').textContent = '招待コードを作成中...';
      const code = await host.invite();
      $('p2p-code').value = code; $('btn-copy-link').classList.remove('hidden'); $('btn-copy-code').classList.remove('hidden');
      $('p2p-status').textContent = '招待リンク（またはコード）を対戦相手に送り、返ってきた返答コードをここに貼り付けて「コードで参加」を押してください。';
      $('btn-join-manual').onclick = async () => { try { await host.acceptAnswer($('p2p-code').value); $('p2p-status').textContent = '相手と接続中...'; } catch (e) { $('p2p-status').textContent = '返答コードが正しくありません'; } };
      transport.onmessage = null;
    } else if (mode.kind === 'join') {
      const rtc = new RtcTransport();
      $('p2p-status').textContent = '返答コードを作成中...';
      const ans = await rtc.answer(mode.code);
      $('p2p-code').value = ans; $('btn-copy-code').classList.remove('hidden'); $('btn-copy-link').classList.add('hidden'); $('p2p-status').textContent = 'この返答コードをホストに送ってください。接続を待っています...';
      await new Promise((res, rej) => { rtc.onopen = res; setTimeout(() => rej(new Error('P2P connection timed out after 5 minutes (host did not accept the answer, or both sides are behind symmetric NAT)')), 300000); });
      transport = rtc;
      const hs = await handshake(transport, settings.name, ident, mode.spectate ? { spectate: true } : {});
      if (hs.kick) { transport.close(); roomFull(mode, hs.kick); return; }
      ({ map: mapName, mode: gameMode } = hs);
    }
    const map = await loadArena(mapName);
    let hostWaiting = mode.kind === 'host' || mode.kind === 'host-room';
    const game = cg = new ClientGame(map, transport, { mode: gameMode, name: settings.name, skin: ident.skin, color: ident.color, interpSnaps: settings.interp, onEvent: onEvent, onKick: (r) => { if (r === 'server full' || r === 'spectators full') { stop(''); roomFull(mode, r); } else stop('切断されました: ' + (KICK_JA[r] || r)); }, spectator: !!mode.spectate,
      // demo recording: armed on WELCOME (map / mode / rules known), every snapshot on arrival, the view per frame in loop()
      onWelcome: (m) => { if (settings.recordDemos !== false) recorder.arm(DemoRecorder.headerFrom(game, m)); if (!game.welcomed) { game.welcomed = true; audio.loadVoices().then(() => audio.announce('welcome')).catch(() => {}); } },
      onSnap: (snap) => recorder.snapshot(snap, snap.recvAt),
      onInfo: (info) => {
        // P2P host: stay on the menu (the invite code is there) until the guest has joined, then enter the arena
        if (hostWaiting && info.players && info.players.length >= 2) { hostWaiting = false; $('menu').classList.add('hidden'); $('p2p-status').textContent = '相手と接続しました'; if (!noLock) input.lock(); audio.resume(); }
      },
      onVotes: (v) => hud.votes(v, game),
      onMapChange: (m) => changeMap(game, m),
    });
    transport.onclose = () => stop('接続が切れました');
    cg.join(mode.bot && !mode.spectate ? { bot: true, botSkill: botSkill() } : {}); // ClientGame.join sends the protocol version and retries until WELCOME
    ensureInput();
    // end screen controls -> intermission protocol
    hud.onVote = (v) => { if (cg) cg.sendVote(v); };
    hud.onReady = (r) => { if (cg) cg.sendReady(r); };
    hud.onLeave = () => stop('試合から退出しました');
    running = true;
    hud.show(); $('crosshair').classList.toggle('large', settings.bigCrosshair);
    if (!hostWaiting) { $('menu').classList.add('hidden'); if (!noLock) { input.lock(); input.onLockChange(input.locked); } }
    else status('ホスト中：下の招待コードを共有してください。相手が接続すると試合が始まります');
    $('btn-connect').onclick = resumeHandler;
    $('click-to-play').onclick = () => { input.lock(); audio.resume(); };
    loop();
  } catch (e) { console.error(e); status('失敗しました: ' + e.message); running = false; }
}
// The Input object is created once (its document listeners live for the page) and shared by the live game and the demo player.
function ensureInput() {
  const firstTime = !input;
  input = input || new Input(canvas, { sensitivity: settings.sens, bindings: settings.keys, requireLock: !noLock, keysAllowed: () => running && $('menu').classList.contains('hidden') && !hud.endVisible, onLockChange: (locked) => { $('click-to-play').classList.toggle('hidden', locked || !running || noLock || !$('menu').classList.contains('hidden') || hud.endVisible); }, onEscape: () => { if (running && !hud.endVisible) { $('menu').classList.remove('hidden'); $('click-to-play').classList.add('hidden'); status('一時停止中：「サーバーに接続」ボタンを押すと試合に戻ります'); } }, onScoreboard: (s) => hud.scoreboard(s, cg), currentWeapon: () => cg && cg.predicted ? cg.predicted.weapon : 0, hasWeapon: (w) => cg && cg.predicted ? (cg.predicted.weapons & (1 << w)) !== 0 : true });
  input.sensitivity = settings.sens;
  if (firstTime && isTouch) setupTouchControls(input, hud);
  return input;
}
const connectHandler = $('btn-connect').onclick; // CONNECT starts a session; during one it resumes (menu closed, mouse captured)
const resumeHandler = () => { if (running && cg) { $('menu').classList.add('hidden'); if (!noLock) input.lock(); input.onLockChange(input.locked); audio.resume(); } };
// ---- demo playback: the recorded match through the same renderer / HUD / audio, no network (client/demoplayer.js) ----
async function startDemo(demo) {
  if (running) return;
  status('リプレイを読み込み中...');
  try {
    audio.init(); audio.resume(); audio.setVolume(settings.vol); audio.announcerEnabled = settings.announcer !== false; audio.loadVoices().catch((err) => console.warn('[audio] voice pack', err)); audio.loadSamples().catch((err) => console.warn('[audio] sample pack', err));
    const map = await loadArena(demo.map);
    ensureInput();
    running = true;
    demoPlayer = new DemoPlayer(demo, { map, renderer, hud, audio, input, canvas, settings, onExit: () => stopDemo('demo closed') });
    hud.show(); $('crosshair').classList.toggle('large', settings.bigCrosshair); $('menu').classList.add('hidden'); $('click-to-play').classList.add('hidden');
    demoPlayer.start();
    status('');
  } catch (e) { console.error(e); status('リプレイの再生に失敗しました: ' + e.message); running = false; if (demoPlayer) { demoPlayer.stop(); demoPlayer = null; } }
}
function stopDemo(reason) { running = false; if (demoPlayer) demoPlayer.stop(); demoPlayer = null; hud.hide(); $('menu').classList.remove('hidden'); $('btn-connect').onclick = connectHandler; status(reason); }
// Server-driven map / mode change (after a map vote): reload the renderer and HUD for the new map, rebuild the client
// game, then report LOADED so the server can release the countdown. Snapshots that arrive meanwhile belong to the
// new server game and are only applied once the client game matches it (setMap), which is why this is sequential.
async function changeMap(game, m) {
  if (cg !== game) return;
  loadingMap = true;
  hud.hideEnd();
  hud.center('読み込み中', 1500, (MAPS.find((mp) => mp.id === m.map) || {}).title || m.map);
  try {
    const sameMap = game.mapName === m.map;
    const map = sameMap ? game.map : await loadArena(m.map);
    if (cg !== game) return; // the session ended while the map was loading
    game.setMap(map, m.mode, m.rules);
    game.sendLoaded();
    recorder.stop(); if (settings.recordDemos !== false) recorder.arm(DemoRecorder.headerFrom(game)); // a new match on the new map: a new demo
    spawnedAngles = false;
    if (input) input.onLockChange(input.locked); // the click-to-play overlay comes back if the end screen released the mouse
  } catch (e) { console.error('map change failed', e); stop('ステージの切り替えに失敗しました: ' + e.message); }
  finally { loadingMap = false; }
}
// One-shot JOIN -> WELCOME exchange to learn which map/mode the host runs (the session resends WELCOME on the
// client's later JOIN, so this costs nothing). This first JOIN is the one that creates the player, so it carries
// the identity (skin / colour) too. Falls back to the default map if the host never answers.
function handshake(transport, name, ident = {}, extra = {}) {
  return new Promise((resolve) => {
    const prev = transport.onmessage;
    const done = (v) => { transport.onmessage = prev; clearTimeout(t); resolve(v); };
    const t = setTimeout(() => done({ map: DEFAULT_MAP, mode: 'duel' }), 8000);
    transport.onmessage = (msg) => { if (msg && msg.t === MSG.WELCOME) done({ map: msg.map || DEFAULT_MAP, mode: msg.mode || 'duel' }); else if (msg && msg.t === MSG.KICK) done({ map: DEFAULT_MAP, mode: 'duel', kick: msg.reason || 'kicked' }); };
    transport.send({ t: MSG.JOIN, name, v: PROTOCOL_VERSION, ...extra, ...(ident.skin ? { skin: ident.skin } : {}), ...(Number.isInteger(ident.color) ? { color: ident.color } : {}) });
  });
}
// The room (or server) already has its two players: offer to watch the match or to practise against a bot instead.
function roomFull(mode, reason) {
  running = false;
  const watchFull = reason === 'spectators full';
  $('full-text').textContent = watchFull ? '対戦も観戦も満員です（観戦は2人まで）。ボットと練習して待ちましょう。' : 'この部屋は満員です（対戦は2人まで）。観戦するか、ボットと練習できます。';
  $('btn-full-watch').classList.toggle('hidden', watchFull);
  $('btn-full-watch').onclick = () => start({ ...mode, spectate: true, bot: false });
  $('btn-full-practice').onclick = () => start({ kind: 'local' });
  $('full-panel').classList.remove('hidden');
  $('menu').classList.remove('hidden');
  status('');
}
function normalizeWs(u) { if (!u) return defaultServer(); if (!/^wss?:\/\//.test(u)) u = 'ws://' + u; return u; }
// Re-entrant: closing a browser-hosted session fires the local link's onclose synchronously, which lands here again.
function stop(reason) { if (!running && !cg && !host) return; running = false; specId = null; if (renderer) renderer.freeCamera = null; hud.spectating(null); recorder.stop(); hud.hide(); $('menu').classList.remove('hidden'); $('click-to-play').classList.add('hidden'); $('btn-connect').onclick = connectHandler; status(reason); const c = cg, h = host; cg = null; host = null; if (c) c.close(); if (h) h.close(); }

function onEvent(e, predicted) {
  if (!cg) return;
  if (!e.origin && e.id === cg.localId && cg.predicted) e.origin = cg.predicted.ps.origin;
  renderer.event(e, cg);
  audio.event(e, cg, predicted);
  hud.event(e, cg);
}

// ---- main loop: 60 Hz fixed-step input/prediction on a timer (keeps running when the tab is not painting), render on rAF ----
let acc = 0, lastT = 0, lastSim = 0, spawnedAngles = false, lastTeleSeq = 0, simTimer = null;
function simStep() {
  if (!running || !cg) { clearInterval(simTimer); simTimer = null; return; }
  const now = performance.now();
  acc += lastSim ? now - lastSim : TICK_MS; lastSim = now;
  let steps = 0;
  while (acc >= TICK_MS && steps < 5) { cg.runCommand(input.sample()); acc -= TICK_MS; steps++; }
  if (acc > TICK_MS * 5) acc = 0;
}
function loop() {
  if (!running) return;
  requestAnimationFrame(loop);
  if (!simTimer) simTimer = setInterval(simStep, 4);
  const now = performance.now();
  const dt = Math.min(0.1, lastT ? (now - lastT) / 1000 : 0.016); lastT = now;
  hud.frame(now);
  if (cg.predicted) {
    const p = cg.predicted;
    // adopt spawn / teleport angles
    if ((p.teleportSeq || 0) !== lastTeleSeq) { lastTeleSeq = p.teleportSeq || 0; input.setAngles(0, p.ps.viewangles[1]); }
    if (!spawnedAngles) { spawnedAngles = true; input.setAngles(0, p.ps.viewangles[1]); }
    if (p.dead && p.deathTime && cg.game.time - p.deathTime < 50) { /* keep angles */ }
    if (p.spawnTime && cg.game.time - p.spawnTime < 40 && p.spawnAngles && !p.dead) input.setAngles(0, p.spawnAngles[1]);
  }
  input.applyMouse();
  cg.interpolate();
  const view = loadingMap ? null : cg.spectator ? spectatorView() : cg.localView(now);
  if (view) {
    if (!cg.spectator) {
      // render the freshest mouse angles even between sim steps (lowest possible look latency)
      view.angles = [input.pitch, input.yaw, 0];
      if (recorder.recording) recorder.view(cg.lastRenderTime ?? cg.renderTime(now), view, now); // the demo keeps what this frame shows
      spectate(view);
    }
    renderer.setZoom(!cg.spectator && input.active('zoom') && !view.dead);
    renderer.update(cg, view, now, dt);
    $('hud').classList.toggle('scoped', (renderer.scopeT || 0) > 0.5); // SR scope mask has its own reticle, hide the normal crosshair
    audio.updateListener([view.origin[0], view.origin[1], view.origin[2] + view.viewHeight], view.angles);
    hud.update(cg, view, now);
  }
  audio.update(cg, now);
}

// Battle royale has no respawn, so an eliminated player watches the survivors instead of a frozen death camera:
// 2 s after dying the camera moves behind a living player; fire / jump switches to the next one. Ends by itself when
// the match ends (or the player is alive again in the next match).
let specId = null, specPrevPress = false;
const SPEC_BACK = 110, SPEC_UP = 36;
function spectate(view) {
  const p = cg.predicted;
  const on = view.dead && cg.game.mode === 'royale' && cg.game.match.state === 'playing' && p && p.deathTime != null && cg.game.time - p.deathTime > 2000;
  const alive = on ? [...cg.remote.values()].filter((r) => r.id !== cg.localId && r.snap && r.snap.h > 0) : [];
  if (!alive.length) { if (specId !== null || renderer.freeCamera) { specId = null; renderer.freeCamera = null; hud.spectating(null); } return; }
  const press = input.active('attack') || input.active('jump');
  let idx = alive.findIndex((r) => r.id === specId);
  if (idx < 0) idx = 0; else if (press && !specPrevPress) idx = (idx + 1) % alive.length;
  specPrevPress = press;
  const r = alive[idx]; specId = r.id;
  chaseCamera(r);
  hud.spectating(r.snap.n, alive.length);
}
function chaseCamera(r) {
  const eye = [r.origin[0], r.origin[1], r.origin[2] + (r.snap.vh || 26)];
  const av = angleVectors([r.angles[0], r.angles[1], 0]);
  const want = [eye[0] - av.forward[0] * SPEC_BACK, eye[1] - av.forward[1] * SPEC_BACK, eye[2] - av.forward[2] * SPEC_BACK + SPEC_UP];
  const tr = traceBox(cg.game.world, eye, want, [-6, -6, -6], [6, 6, 6], null, { skipFlags: 4 });
  renderer.freeCamera = { origin: tr.endpos, angles: [r.angles[0], r.angles[1]] };
}
// A spectator (3rd person on a full room who chose to watch) has no player of its own: the view follows one of the
// players from behind - living ones first - and fire / jump switches to the next player.
function spectatorView() {
  const all = [...cg.remote.values()].filter((r) => r.snap && cg.game.players.get(r.id)).sort((a, b) => a.id - b.id);
  const alive = all.filter((r) => r.snap.h > 0);
  const pool = alive.length ? alive : all;
  if (!pool.length) return null;
  const press = input.active('attack') || input.active('jump');
  let idx = pool.findIndex((r) => r.id === specId);
  if (idx < 0) idx = 0; else if (press && !specPrevPress) idx = (idx + 1) % pool.length;
  specPrevPress = press;
  const r = pool[idx]; specId = r.id;
  chaseCamera(r);
  hud.spectating(r.snap.n, all.length, true);
  return { origin: [...r.origin], viewHeight: r.snap.vh || 26, angles: [r.angles[0], r.angles[1], 0], velocity: r.snap.v || [0, 0, 0], ducked: false, ground: !!r.snap.g, dead: false, player: cg.game.players.get(r.id) };
}

function DEFAULT_SETTINGS() { return { name: 'プレイヤー', server: '', sens: 5, fov: 100, vol: 0.8, interp: 2, bigCrosshair: false, recordDemos: true, map: 'arena_duel', mode: 'duel', botSkill: 'normal', physics: 'vq3', skin: 'sarge', color: 5, keys: {} }; }
function load() { try { return { ...DEFAULT_SETTINGS(), ...JSON.parse(localStorage.getItem('arena-settings') || '{}') }; } catch { return DEFAULT_SETTINGS(); } }
function save() { try { localStorage.setItem('arena-settings', JSON.stringify(settings)); } catch {} }
