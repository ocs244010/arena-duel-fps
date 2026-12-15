// Client bootstrap: menu, connection modes (server / practice / P2P host / P2P join), fixed-step input loop, render loop.
import { loadMap } from '../shared/map.js';
import { angleVectors } from '../shared/vec3.js';
import { traceBox } from '../shared/trace.js';
import { MAPS, DEFAULT_MAP } from '../maps/index.js';
import { MSG, PROTOCOL_VERSION } from '../shared/protocol.js';
import { TICK_MS, EV, WEAPONS, BOT_TIERS, PLAYER_SKINS, PLAYER_COLORS, PHYSICS, ROYALE, playerColorHex } from '../shared/constants.js';
import { WsTransport, RtcTransport, PeerTransport, makeRoomCode, normalizeRoomCode } from './net/transport.js';
import { ClientGame } from './net/clientgame.js';
import { BrowserHost } from './net/host.js';
import { Input, ACTIONS, normalizeBindings, bindingLabel, keyLabel } from './input.js';
import { isTouchDevice, setupTouchControls } from './touch.js';
import { Hud } from './hud.js';
import { Renderer } from './render/renderer.js';
import { SKIN_PALETTE } from './render/playermodel.js';
import { openPaintEditor, loadPaint, renderPreview, loadGallery, saveToGallery, deleteFromGallery, usePaint, readPaintFile } from './skinpaint.js';
import { AudioEngine } from './audio/audio.js';
import { COURSE_LIST, CUPS } from './race/track.js';
import { RACE_KEYS } from './race/race.js';

const $ = (id) => document.getElementById(id);
const settings = load();
const canvas = $('gl');
const hud = new Hud();
const audio = new AudioEngine();
let renderer = null, cg = null, input = null, host = null, running = false, loadingMap = false;
window.__arena = { get cg() { return cg; }, get renderer() { return renderer; }, get audio() { return audio; }, get input() { return input; }, get host() { return host; }, hud, settings }; // for automated evidence capture

// ---- menu ----
const MODE_JA = { duel: 'デュエル', arena: 'ラウンド制', ffa: '個人戦', team: 'チーム戦', royale: 'バトルロイヤル' };
const MODE_BLURB = { duel: '1対1。同点なら延長戦', ffa: '全員が敵。5分間で倒した数が多い人の勝ち（練習はボット3人）', team: '2チームで6分間、倒した数の合計で勝負（練習は2対2）', arena: '1回倒したらそのラウンドの勝ち。6ラウンド先取', royale: `全員が敵・最大${ROYALE.maxPlayers}人・復活なし・安全地帯が縮む・最後の1人が勝ち` };
$('name').value = settings.name; $('server').value = settings.server || defaultServer();
$('sens').value = settings.sens; $('sens-v').textContent = settings.sens; $('fov').value = settings.fov; $('fov-v').textContent = settings.fov; $('vol').value = settings.vol; $('opt-cshair').checked = !!settings.bigCrosshair; $('opt-interp').value = settings.interp;
$('sens').oninput = (e) => { settings.sens = +e.target.value; $('sens-v').textContent = settings.sens; if (input) input.sensitivity = settings.sens; save(); };
$('opt-lite').checked = settings.lite !== false;
$('opt-scale').value = settings.renderScale; $('opt-scale-v').textContent = settings.renderScale + '%';
$('opt-scale').oninput = (e) => { settings.renderScale = +e.target.value; $('opt-scale-v').textContent = settings.renderScale + '%'; if (renderer) renderer.setRenderScale(settings.renderScale / 100); save(); };
$('opt-lite').onchange = (e) => { settings.lite = e.target.checked; if (renderer) renderer.setLite(settings.lite); save(); };
$('fov').oninput = (e) => { settings.fov = +e.target.value; $('fov-v').textContent = settings.fov; if (renderer) renderer.setFov(settings.fov); save(); };
$('vol').oninput = (e) => { settings.vol = +e.target.value; audio.setVolume(settings.vol); save(); };
$('opt-perf').checked = !!settings.perf; $('hud').classList.toggle('show-perf', !!settings.perf);
$('opt-perf').onchange = (e) => { settings.perf = e.target.checked; $('hud').classList.toggle('show-perf', settings.perf); save(); };
$('opt-cshair').onchange = (e) => { settings.bigCrosshair = e.target.checked; $('crosshair').classList.toggle('large', settings.bigCrosshair); save(); };
// map / mode selectors (host side; the guest learns both from the WELCOME handshake), bot difficulty for practice
for (const mp of MAPS) { const o = document.createElement('option'); o.value = mp.id; o.textContent = mp.title; $('map').appendChild(o); }
if (!MAPS.some((mp) => mp.id === settings.map)) settings.map = DEFAULT_MAP;
// Battle royale is hidden from the menu (the mode itself stays in the code); a saved 'royale' choice falls back to duel
if (!['duel', 'arena'].includes(settings.mode)) settings.mode = 'duel';
if (!BOT_TIERS[settings.botSkill]) settings.botSkill = 'normal';
$('map').value = settings.map; $('map-blurb').textContent = (MAPS.find((mp) => mp.id === settings.map) || {}).blurb || '';
$('map').onchange = (e) => { settings.map = e.target.value; $('map-blurb').textContent = (MAPS.find((mp) => mp.id === settings.map) || {}).blurb || ''; save(); pushRules(); };
// The room's host changing a rule after 部屋を作る: send it to the open room (before, it only applied to the next room)
function pushRules() {
  if (!host) return; // the room exists from 部屋を作る on, even while this page is still loading the stage
  host.setRules({ map: settings.map, mode: settings.mode, rules: { physics: settings.physics, loadout: settings.loadout } });
  status('ルールを変更しました（試合はこのルールで始まります）');
}
$('mode').value = settings.mode; $('mode-blurb').textContent = MODE_BLURB[settings.mode];
$('mode').onchange = (e) => { settings.mode = e.target.value; $('mode-blurb').textContent = MODE_BLURB[settings.mode]; save(); pushRules(); };
$('bot-skill').value = settings.botSkill;
$('bot-skill').onchange = (e) => { settings.botSkill = e.target.value; save(); };
const interpLabel = () => { $('opt-interp-v').textContent = settings.interp + 'コマ'; };
interpLabel();
$('opt-interp').oninput = (e) => { settings.interp = +e.target.value; interpLabel(); if (cg) cg.interpSnaps = settings.interp; save(); };
// physics rule (host side, like map / mode): vq3 or CPM air control; a dedicated server keeps its own rules
const PHYSICS_BLURB = { apex: '押すとすぐ動き、離すとピタッと止まる。SHIFTでダッシュ', vq3: '元の動き（Quake 3の標準）', cpm: '上級者向け。空中で鋭く曲がれる' };
// weapon rule (rules.loadout): decided by whoever sets up the match - the room's host, or you when practising
const LOADOUT_BLURB = { all: '4つの武器を全部持ち、1〜4キーで持ち替え', ak: '全員AKとナイフだけ。中距離の撃ち合い', sr: '全員SRとナイフだけ。一発勝負の狙撃戦', handgun: '全員ハンドガンとナイフだけ。近〜中距離の撃ち合い', knife: '全員ナイフだけ。近づいて切る' };
if (!LOADOUT_BLURB[settings.loadout]) settings.loadout = 'all';
$('loadout').value = settings.loadout; $('loadout-blurb').textContent = LOADOUT_BLURB[settings.loadout];
$('loadout').onchange = (e) => { settings.loadout = e.target.value; $('loadout-blurb').textContent = LOADOUT_BLURB[settings.loadout]; save(); pushRules(); };
if (!PHYSICS.includes(settings.physics)) settings.physics = 'apex';
if (!settings.apexIntro) { settings.apexIntro = true; settings.physics = 'apex'; save(); } // the Apex-style movement becomes everyone's default once
$('physics').value = settings.physics; $('physics-blurb').textContent = PHYSICS_BLURB[settings.physics];
$('physics').onchange = (e) => { settings.physics = e.target.value; $('physics-blurb').textContent = PHYSICS_BLURB[settings.physics]; save(); pushRules(); };
// ---- identity: skin + colour (sent in JOIN, echoed in snapshots so the opponent sees them) ----
const SKIN_BLURB = { plain: '装備なしの真っ白な体。「キャラに絵を描く」で好きな模様にできる' };
const SKIN_JA = { plain: 'まっしろ' };
const COLOR_JA = { red: '赤', orange: 'オレンジ', yellow: '黄', green: '緑', cyan: '水色', blue: '青', purple: '紫', magenta: 'マゼンタ', white: '白' };
const KICK_JA = { 'server full': '部屋が満員です', 'spectators full': '観戦の枠も満員です（2人まで）' };
settings.skin = 'plain'; // the only skin
if (!Number.isInteger(settings.color) || !PLAYER_COLORS[settings.color]) settings.color = 5;
for (const s of PLAYER_SKINS) { const o = document.createElement('option'); o.value = s; o.textContent = SKIN_JA[s] || (s[0].toUpperCase() + s.slice(1)); $('skin').appendChild(o); }
PLAYER_COLORS.forEach((c, i) => { const d = document.createElement('span'); d.className = 'sw'; d.title = COLOR_JA[c.name] || c.name; d.style.setProperty('--c', hexCss(c.hex)); d.onclick = () => { settings.color = i; save(); refreshIdentity(); }; $('colors').appendChild(d); });
$('skin').onchange = (e) => { settings.skin = e.target.value; save(); refreshIdentity(); };
// home: the character (click it or 更衣室) -> the 更衣室 with drawing / loading / saving
$('btn-wardrobe').onclick = () => { $('wardrobe').classList.remove('hidden'); galList(); };
$('skin-preview').onclick = () => $('btn-wardrobe').click();
$('wr-close').onclick = () => { $('wardrobe').classList.add('hidden'); };
// the name lives under the character on the home screen: saved as it is typed, Enter / Esc just leave the field
$('name').addEventListener('input', () => { settings.name = ($('name').value || '').trim() || 'プレイヤー'; save(); });
$('name').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); $('name').blur(); } });
$('name').addEventListener('blur', () => { if (!($('name').value || '').trim()) $('name').value = 'プレイヤー'; });
// ---- home screen: ひとりで / みんなと / 設定 open their own screens; 戻る comes back ----
let viewBeforeMatchMenu = null;
const VIEW_TITLE = { fps: 'FPS', race: 'レース', solo: 'FPS ・ ひとりで', multi: 'FPS ・ みんなと', settings: 'FPS ・ 設定', 'race-solo': 'レース ・ ひとりで', 'race-multi': 'レース ・ みんなと', 'race-settings': 'レース ・ 設定' };
// where 戻る goes from each screen: ホーム -> FPS / レース -> their screens
const VIEW_PARENT = { fps: 'home', race: 'home', solo: 'fps', multi: 'fps', settings: 'fps', 'race-solo': 'race', 'race-multi': 'race', 'race-settings': 'race' };
// each menu part carries v-<screen> classes for the screens it shows on
function applyViewClasses(v) { for (const el of $('menu').querySelectorAll('[class*="v-"]')) { const vs = [...el.classList].filter((c) => c.startsWith('v-')); if (vs.length) el.classList.toggle('vhide', !vs.includes('v-' + v)); } }
function setView(v) { $('menu').dataset.view = v; applyViewClasses(v); if (typeof rrViewChanged === 'function') rrViewChanged(v); $('menu').querySelector('.view-title').textContent = VIEW_TITLE[v] || ''; const pn = $('menu').querySelector('.panel'); if (pn) pn.scrollTop = 0; }
setView('home');
for (const b of document.querySelectorAll('#menu [data-go]')) b.onclick = () => setView(b.dataset.go);
$('menu').querySelector('.view-back').onclick = () => setView(VIEW_PARENT[$('menu').dataset.view] || 'home');
// ---- kart race (レース): its own screen and game (client/race/); your character and drawing drive the kart ----
for (const cup of CUPS) { const gr = document.createElement('optgroup'); gr.label = cup.name; for (const id of cup.courses) { const c = COURSE_LIST.find((x) => x.id === id); if (!c) continue; const o = document.createElement('option'); o.value = c.id; o.textContent = c.title; gr.appendChild(o); } $('race-course').appendChild(gr); }
if (!COURSE_LIST.some((c) => c.id === settings.raceCourse)) settings.raceCourse = COURSE_LIST[0].id;
$('race-course').value = settings.raceCourse; $('race-skill').value = settings.raceSkill || 'normal';
const raceBlurb = () => { $('race-course-blurb').textContent = (COURSE_LIST.find((c) => c.id === settings.raceCourse) || {}).blurb || ''; };
raceBlurb();
$('race-course').onchange = (e) => { settings.raceCourse = e.target.value; raceBlurb(); save(); };
$('race-skill').onchange = (e) => { settings.raceSkill = e.target.value; save(); };
for (const [what, key] of RACE_KEYS) { const tr = document.createElement('tr'); const a2 = document.createElement('td'); a2.textContent = key; const b2 = document.createElement('td'); b2.textContent = what; tr.append(a2, b2); $('race-keys').appendChild(tr); }
let raceGame = null;
$('btn-race').onclick = async () => {
  if (raceGame) return;
  $('btn-race').disabled = true; $('btn-race').textContent = '読み込み中…';
  try {
    const { startRace } = await import('./race/race.js');
    if (document.activeElement) document.activeElement.blur();
    $('menu').classList.add('hidden');
    raceGame = startRace({ course: settings.raceCourse, skill: settings.raceSkill || 'normal', name: settings.name, color: settings.color, skin: settings.skin, vol: settings.vol, lite: settings.lite !== false,
      onExit: () => { raceGame = null; $('menu').classList.remove('hidden'); setView('race-solo'); } });
  } catch (err) { console.error(err); status('レースを始められませんでした: ' + (err && err.message || err)); $('menu').classList.remove('hidden'); raceGame = null; }
  $('btn-race').disabled = false; $('btn-race').textContent = 'レースを始める';
};

// ---- kart race with friends (レース ・ みんなと): one browser hosts the room, up to 8 people, CPUs fill the grid ----
var rr = null;   // { role: 'host' | 'guest', room, code, members: [{ name, color }], pendingPaints }
const rrStatus = (t) => { $('rr-status').textContent = t; };
function rrViewChanged(v) {
  $('race-opts-note').textContent = v === 'race-multi' ? '3周で競争。人数が足りない分はCPUが走ります。あなたのキャラがカートに乗ります' : 'CPU 7台と3周で競争。あなたのキャラがカートに乗ります';
  $('race-opts').classList.toggle('gone', v === 'race-multi' && !(rr && rr.role === 'host'));
}
function rrRender() {
  const inRoom = !!rr;
  $('rr-entry').classList.toggle('hidden', inRoom);
  $('rr-box').classList.toggle('hidden', !(rr && rr.role === 'host'));
  if (rr && rr.code) $('rr-code').textContent = rr.code;
  $('rr-actions').classList.toggle('hidden', !inRoom);
  $('rr-start').classList.toggle('gone', !(rr && rr.role === 'host'));
  const ul = $('rr-members'); ul.textContent = '';
  for (const m of (rr && rr.members) || []) { const li = document.createElement('li'); const i = document.createElement('i'); i.style.background = '#' + ((PLAYER_COLORS[m.color] || PLAYER_COLORS[5]).hex).toString(16).padStart(6, '0'); li.append(i, document.createTextNode(m.name)); ul.appendChild(li); }
  rrViewChanged($('menu').dataset.view);
}
const rrMe = () => ({ name: settings.name, color: settings.color, paint: loadPaint(settings.skin || 'plain') });
function rrPushLobby() {
  if (!rr || rr.role !== 'host') return;
  rr.members = [{ name: settings.name, color: settings.color }, ...[...rr.room.guests.values()].map((g) => ({ name: g.name, color: g.color }))];
  rr.room.broadcast({ t: 'lobby', members: rr.members });
  rrRender();
  rrStatus(rr.members.length > 1 ? `${rr.members.length}人います。そろったら「レースを始める」を押してください` : 'ルームコード（またはリンク）を友達に送ってください');
}
function rrReset(msg) {
  if (raceGame && raceGame.net) { const g = raceGame; raceGame = null; g.stop(true); }
  if (rr) { try { rr.room.close(); } catch {} }
  rr = null; rrRender(); if (msg !== undefined) rrStatus(msg);
  $('menu').classList.remove('hidden');
}
const rrJoinError = (e, code) => { const t = e && e.type; return t === 'peer-unavailable' ? '部屋 ' + code + ' が見つかりません（コードが正しいか、部屋を作った人がページを開いたままか確認してください）' : t === 'timeout' ? '部屋は見つかりましたが、30秒以内につながりませんでした。もう一度試してください' : t === 'network' || t === 'server-error' || t === 'socket-error' ? '接続仲介サーバーにつながりません（' + t + '）' : '接続できませんでした（' + (t || (e && e.message)) + '）'; };
$('rr-host').onclick = async () => {
  if (rr) return;
  const { RaceHostRoom } = await import('./race/racenet.js');
  if (!RaceHostRoom.available()) { rrStatus('接続用のライブラリが読み込まれていません'); return; }
  $('rr-host').disabled = true; rrStatus('部屋を登録中...');
  const room = new RaceHostRoom();
  try { await room.open(); }
  catch (e) { $('rr-host').disabled = false; rrStatus('接続仲介サービスにつながりません（' + (e && e.type || e.message) + '）'); return; }
  $('rr-host').disabled = false;
  rr = { role: 'host', room, code: room.code, members: [] };
  room.onjoin = (g) => { rrPushLobby(); if (raceGame && raceGame.net) room.sendTo(g.id, { t: 'busy' }); };
  room.onleave = (id) => { if (raceGame && raceGame.net) raceGame.dropGuest(id); rrPushLobby(); };
  room.onmsg = (id, m) => { if (raceGame && raceGame.net) raceGame.onNet(m, id); };
  rrPushLobby();
};
async function rrJoin(codeIn) {
  if (rr) return;
  const { RaceGuestRoom, normalizeRoomCode } = await import('./race/racenet.js');
  if (typeof Peer === 'undefined') { rrStatus('接続用のライブラリが読み込まれていません'); return; }
  const code = normalizeRoomCode(codeIn);
  if (code.length < 4) { rrStatus('部屋を作った人から受け取ったコードを入力してください'); return; }
  $('rr-join').disabled = true;
  const room = new RaceGuestRoom();
  try { await room.join(code, rrMe(), rrStatus); }
  catch (e) { $('rr-join').disabled = false; rrStatus(rrJoinError(e, code)); return; }
  $('rr-join').disabled = false;
  rr = { role: 'guest', room, code, members: [], pendingPaints: [] };
  rrRender(); rrStatus('部屋に入りました。部屋を作った人がレースを始めるのを待っています');
  room.onclose = () => rrReset('部屋との接続が切れました');
  room.onmsg = (m) => {
    if (!rr) return;
    if (m.t === 'lobby') { rr.members = m.members || []; rrRender(); }
    else if (m.t === 'full') rrReset('部屋がいっぱいです（最大8人）');
    else if (m.t === 'busy') rrStatus('今レース中です。次のレースから参加できます');
    else if (m.t === 'start') { rr.pendingPaints = []; rrLaunch({ role: 'guest', ...m }); }
    else if (m.t === 'paint') { if (raceGame && raceGame.net) raceGame.onNet(m); else rr.pendingPaints.push(m); }
    else if (m.t === 'abort') { if (raceGame && raceGame.net) { const g = raceGame; raceGame = null; g.stop(true); } $('menu').classList.remove('hidden'); setView('race-multi'); rrStatus('部屋を作った人がレースをやめました。次のレースを待っています'); }
    else if (raceGame && raceGame.net) raceGame.onNet(m);
  };
}
$('rr-join').onclick = () => rrJoin($('rr-code-in').value);
$('rr-copy').onclick = () => copyText(rr ? rr.code : '', $('rr-copy'));
$('rr-copy-link').onclick = () => copyText(location.origin + location.pathname + '?race=' + (rr ? rr.code : ''), $('rr-copy-link'));
$('rr-leave').onclick = () => rrReset('');
$('rr-start').onclick = () => rrHostStart();
async function rrHostStart() {
  if (!rr || rr.role !== 'host') return;
  const { makeGrid } = await import('./race/racenet.js');
  const guests = [...rr.room.guests.values()];
  const people = [{ name: settings.name, color: settings.color }, ...guests.map((g) => ({ name: g.name, color: g.color }))];
  const used = new Set(people.map((p) => (PLAYER_COLORS[p.color] || PLAYER_COLORS[5]).hex));
  const cpuColors = PLAYER_COLORS.map((c) => c.hex).filter((h) => !used.has(h));
  const { racers, slots } = makeGrid(people, cpuColors.length ? cpuColors : PLAYER_COLORS.map((c) => c.hex));
  // people carry a colour index, CPUs a colour value: give every racer a colour value
  racers.forEach((r) => { if (r.human) r.color = (PLAYER_COLORS[r.color] || PLAYER_COLORS[5]).hex; });
  const seed = (Math.random() * 1e9) | 0, course = settings.raceCourse, skill = settings.raceSkill || 'normal';
  const guestSlots = new Map(guests.map((g, i) => [g.id, slots[i + 1]]));
  for (const g of guests) rr.room.sendTo(g.id, { t: 'start', course, skill, seed, racers, slot: guestSlots.get(g.id) });
  // drawings: each person's goes to everyone else
  const myPaint = loadPaint(settings.skin || 'plain');
  const paints = [{ slot: slots[0], paint: myPaint }, ...guests.map((g, i) => ({ slot: slots[i + 1], paint: g.paint }))].filter((p) => p.paint);
  for (const p of paints) for (const g of guests) if (guestSlots.get(g.id) !== p.slot) rr.room.sendTo(g.id, { t: 'paint', slot: p.slot, paint: p.paint });
  rrLaunch({ role: 'host', course, skill, seed, racers, slot: slots[0], guestSlots });
}
async function rrLaunch(net) {
  try {
    const { startRace } = await import('./race/race.js');
    if (raceGame) { const g = raceGame; raceGame = null; g.stop(true); }
    if (!rr) return;
    if (document.activeElement) document.activeElement.blur();
    $('menu').classList.add('hidden');
    const room = rr.room;
    const n = {
      ...net, paints: net.role === 'guest' ? rr.pendingPaints.splice(0) : [],
      send: (o) => room.send(o), sendTo: (id, o) => room.sendTo(id, o),
      retry: () => rrHostStart(),
      // leaving the race: the host ends it for everyone, a guest's kart goes on as a CPU
      quit: () => { if (net.role === 'host') room.broadcast({ t: 'abort' }); else room.send({ t: 'leave' }); },
    };
    raceGame = startRace({ course: net.course, skill: net.skill, name: settings.name, color: settings.color, skin: settings.skin, vol: settings.vol, lite: settings.lite !== false, net: n,
      onExit: () => { raceGame = null; $('menu').classList.remove('hidden'); setView('race-multi'); if (rr && rr.role === 'guest') rrStatus('部屋を作った人が次のレースを始めるのを待っています'); else if (rr) rrPushLobby(); } });
  } catch (err) { console.error(err); rrStatus('レースを始められませんでした: ' + (err && err.message || err)); $('menu').classList.remove('hidden'); raceGame = null; }
}
function refreshIdentity() {
  $('skin').value = settings.skin; $('skin-blurb').textContent = SKIN_BLURB[settings.skin] || '';
  [...$('colors').children].forEach((d, i) => d.classList.toggle('on', i === settings.color));
  $('color-name').textContent = COLOR_JA[PLAYER_COLORS[settings.color].name] || PLAYER_COLORS[settings.color].name;
  drawSkinPreview($('wr-preview'), settings.skin, PLAYER_COLORS[settings.color].hex);
  renderPreview($('wr-preview'), settings.skin, PLAYER_COLORS[settings.color].hex);
  renderPreview($('skin-preview'), settings.skin, PLAYER_COLORS[settings.color].hex); // the 3D model with your drawing (the flat figure stays if WebGL fails)
  $('paint-note').textContent = loadPaint(settings.skin) ? '描いた絵があります' : '';
}
// paint editor: draw on the chosen skin; a save during a match is sent to the others right away
$('btn-paint').onclick = () => openPaintEditor({ skin: settings.skin, skinName: 'キャラ', color: PLAYER_COLORS[settings.color].hex, onClose: (saved) => {
  refreshIdentity();
  if (saved && cg && !cg.spectator) cg.sendPaint(loadPaint(settings.skin) || { s: settings.skin, d: '' });
  // 保存して閉じる also files the drawing in the saved list below (unless the very same drawing is there already)
  const cur = saved && loadPaint(settings.skin);
  if (cur && !loadGallery(settings.skin).some((x) => x.d === cur.d)) {
    const name = galNext();
    saveToGallery(settings.skin, PLAYER_COLORS[settings.color].hex, name, (err) => { galMsg(err ? '一覧への保存はできませんでした: ' + err : `「${name}」として一覧に保存しました`); galList(); }, cur.d);
  }
} });
// saved drawings: 名前をつけて保存 keeps the drawing in use under a name, 読み込み lists them to put one back on
const galMsg = (t) => { $('paint-note').textContent = t; };
const galNext = () => { const g = loadGallery(settings.skin); let i = g.length + 1; while (g.some((e) => e.n === '絵' + i)) i++; return '絵' + i; };
$('btn-gal-save').onclick = () => {
  if (!loadPaint(settings.skin)) { galMsg('まだ絵が描かれていません。先に「キャラに絵を描く」で描いてください'); return; }
  $('gal-save').classList.remove('hidden'); $('gal-name').value = galNext(); $('gal-name').focus(); $('gal-name').select();
};
$('gal-save-x').onclick = () => $('gal-save').classList.add('hidden');
$('gal-ok').onclick = () => {
  const name = ($('gal-name').value || '').trim().slice(0, 20) || galNext();
  saveToGallery(settings.skin, PLAYER_COLORS[settings.color].hex, name, (err, over) => {
    if (err) { galMsg(err); return; }
    $('gal-save').classList.add('hidden'); galMsg(over ? `「${name}」を上書き保存しました` : `「${name}」として保存しました`);
    galList();
  });
};
$('gal-name').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('gal-ok').onclick(); } };
// before another drawing replaces the one on the character: if that one is not in the saved list yet, keep it there
// as 「自動保存（前の絵）」 (one slot, overwritten each time), so pressing 使う / 読み込み by mistake loses nothing.
// cb(err, savedName) - err when it could not be kept (the list is full)
const AUTO_NAME = '自動保存（前の絵）';
function keepCurrent(cb) {
  const cur = loadPaint(settings.skin);
  if (!cur || loadGallery(settings.skin).some((x) => x.d === cur.d)) return cb(null, null);
  saveToGallery(settings.skin, PLAYER_COLORS[settings.color].hex, AUTO_NAME, (err) => cb(err, err ? null : AUTO_NAME), cur.d);
}
function galList() {
  const g = loadGallery(settings.skin), box = $('gal-list'); box.innerHTML = '';
  if (!g.length) { const d = document.createElement('div'); d.className = 'gal-empty'; d.textContent = 'まだありません。「名前をつけて保存」で保存した絵がここに並びます'; box.appendChild(d); return; }
  for (const e of g) {
    const it = document.createElement('div'); it.className = 'gal-item';
    const im = document.createElement('img'); im.alt = ''; if (e.th) im.src = e.th;
    const n = document.createElement('span'); n.className = 'gal-n'; n.textContent = e.n; n.title = e.n;
    const row = document.createElement('div'); row.className = 'row';
    const use = document.createElement('button'); use.textContent = '使う';
    use.onclick = () => {
      const apply = (kept) => {
        if (!usePaint(settings.skin, e.d)) { galMsg('読み込めませんでした（ブラウザの保存領域が使えません）'); return; }
        refreshIdentity(); galMsg(`「${e.n}」をキャラに付けました` + (kept ? `。前の絵は「${kept}」として一覧に残しました` : ''));
        if (cg && !cg.spectator) cg.sendPaint(loadPaint(settings.skin) || { s: settings.skin, d: '' });
        if (kept) galList();
      };
      if (use.dataset.arm) { delete use.dataset.arm; apply(null); return; } // confirmed: replace without keeping
      keepCurrent((err, kept) => {
        if (!err) { apply(kept); return; }
        // the list is full, so the current drawing cannot be kept: ask once more before throwing it away
        use.dataset.arm = '1'; use.textContent = '本当に？'; use.classList.add('arm');
        galMsg('今キャラに付いている絵は保存されていません（一覧がいっぱいです）。もう一度押すと消えて入れ替わります');
        setTimeout(() => { if (use.isConnected) { delete use.dataset.arm; use.textContent = '使う'; use.classList.remove('arm'); } }, 4000);
      });
    };
    const del = document.createElement('button'); del.textContent = '削除';
    del.onclick = () => {
      if (!del.classList.contains('arm')) { del.classList.add('arm'); del.textContent = '本当に？'; setTimeout(() => { if (del.isConnected) { del.classList.remove('arm'); del.textContent = '削除'; } }, 3000); return; }
      deleteFromGallery(settings.skin, e.n); galList(); galMsg(`「${e.n}」を削除しました`);
    };
    const ex = document.createElement('button'); ex.textContent = '書き出す'; ex.title = '別のパソコンで使うためのファイルにする'; ex.onclick = () => exportPaint(e.n, e.d);
    const row2 = document.createElement('div'); row2.className = 'row'; row2.append(ex);
    row.append(use, del); it.append(im, n, row, row2); box.appendChild(it);
  }
}
// 読み込み: a drawing file written by 書き出す (e.g. on another PC) goes onto the character and into this PC's list
$('btn-gal-load').onclick = () => { $('gal-file').value = ''; $('gal-file').click(); };
$('gal-file').onchange = (ev) => {
  const f = ev.target.files && ev.target.files[0]; if (!f) return;
  readPaintFile(f, (err, url) => {
    if (err) { galMsg(err); return; }
    keepCurrent((e0) => {
    if (e0) { galMsg('今キャラに付いている絵を残せないので読み込みをやめました（一覧がいっぱいです）。いらない絵を削除してください'); return; }
    if (!usePaint(settings.skin, url)) { galMsg('読み込めませんでした（ブラウザの保存領域が使えません）'); return; }
    refreshIdentity();
    if (cg && !cg.spectator) cg.sendPaint(loadPaint(settings.skin) || { s: settings.skin, d: '' });
    let name = f.name.replace(/\.[^.]+$/, '').slice(0, 20) || galNext();
    const g = loadGallery(settings.skin);
    if (g.some((e) => e.n === name && e.d !== url)) { let i = 2; while (g.some((e) => e.n === `${name}(${i})`)) i++; name = `${name}(${i})`; }
    saveToGallery(settings.skin, PLAYER_COLORS[settings.color].hex, name, (e2) => {
      galMsg(e2 ? `「${name}」をキャラに付けました（一覧への保存はできませんでした: ${e2}）` : `「${name}」を読み込んでキャラに付けました（このパソコンの「保存した絵」にも入りました）`);
      galList();
    }, url);
    });
  });
};
// 書き出す: the drawing as a .png file to carry to another PC (artifact viewer: the downloads capability; elsewhere a plain link)
function dataUrlBlob(u) { const [h, b64] = u.split(','); const mime = (h.match(/data:([^;]+)/) || [])[1] || 'image/png'; const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: mime }); }
async function exportPaint(name, url) {
  const blob = dataUrlBlob(url), ext = blob.type === 'image/webp' ? 'webp' : 'png', filename = `${name}.${ext}`;
  if (window.claude && typeof window.claude.use === 'function') {
    const dl = await window.claude.use('downloads').catch(() => null);
    if (dl) {
      try { await dl.save({ filename, data: blob }); galMsg(`「${filename}」を書き出しました。別のパソコンでは「読み込み」でこのファイルを選んでください`); }
      catch (e) { galMsg(e && e.code === 'declined' ? '書き出しをやめました' : '書き出せませんでした'); }
      return;
    }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  galMsg(`「${filename}」を書き出しました。別のパソコンでは「読み込み」でこのファイルを選んでください`);
}
// Menu preview: a small 2D figure of the character (the plain body: the same silhouette as the 3D model).
function drawSkinPreview(canvas, skin, colorHex) {
  const ctx = canvas.getContext('2d'), pal = SKIN_PALETTE[skin] || SKIN_PALETTE.plain;
  ctx.setTransform(canvas.width / 96, 0, 0, canvas.height / 128, 0, 0); const W = 96, H = 128; // drawn on a 96x128 grid, scaled to the canvas
  const rgb = (c, k = 1) => `rgb(${c.map((v) => Math.round(Math.min(1, v * k) * 255)).join(',')})`;
  const col = hexCss(colorHex);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(W / 2, H - 8, 26, 6, 0, 0, Math.PI * 2); ctx.fill(); // blob shadow
  if (pal.plain) { // the めっちゃカメレオン figure: round head, a short neck, a soft block body, tube arms and legs
    const pill = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); };
    ctx.fillStyle = '#ececea';
    pill(37, 72, 10.5, 47, 5.2); pill(48.5, 72, 10.5, 47, 5.2);  // legs (rounded ends, no feet)
    pill(23.5, 37, 9.5, 47, 4.7); pill(63, 37, 9.5, 47, 4.7);    // arms (rounded ends, no hands)
    pill(31, 34, 34, 13, 6.5);                                   // shoulders
    pill(34.5, 36, 27, 45, 8);                                   // body
    pill(43, 26, 10, 12, 3);                                     // neck
    ctx.beginPath(); ctx.arc(48, 21, 11.5, 0, Math.PI * 2); ctx.fill(); // head
    return;
  }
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
if (!settings.sprintIntro) { settings.sprintIntro = true; if (settings.keys && Array.isArray(settings.keys.crouch)) settings.keys.crouch = settings.keys.crouch.filter((c) => c !== 'ShiftLeft'); save(); } // Shift moved from crouch to sprint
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
  $('help').textContent = `${moveTxt} 移動 · ${one('jump')} ジャンプ · ${one('sprint')} ダッシュ · ${one('crouch')} しゃがむ · ${one('attack')} 撃つ · ${one('reload')} リロード · ${w1}-${w4}${wheel} 武器 · ${one('scoreboard')} スコア · Esc メニュー`;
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
$('btn-practice').onclick = () => { if (staticPage) start({ kind: 'local' }); else start({ kind: 'ws', url: $('server').value.trim() || defaultServer(), bot: true }); };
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
if (params.get('loadout') && LOADOUT_BLURB[params.get('loadout')]) { settings.loadout = params.get('loadout'); $('loadout').value = settings.loadout; $('loadout-blurb').textContent = LOADOUT_BLURB[settings.loadout]; }
if (params.get('color') && PLAYER_COLORS[+params.get('color')]) settings.color = +params.get('color');
if (params.get('skin') || params.get('color')) refreshIdentity();
let rulesOverride = null;
if (params.get('rules') && LOCAL_PAGE) { try { rulesOverride = JSON.parse(params.get('rules')); } catch { rulesOverride = null; } }
// Static hosting (e.g. GitHub Pages): no game server behind the page. Detect it once and put the P2P flow forward.
const servedByGameServer = fetch('info', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
servedByGameServer.then((info) => {
  if (info) return;
  staticPage = true;
  $('server').value = '';
  // shown inside another page's frame (e.g. a Claude artifact): that sandbox blocks game-server and peer-to-peer
  // connections, so say so and grey those buttons out instead of letting them fail silently
  let embedded = true; try { embedded = window.self !== window.top; } catch { embedded = true; }
  if (embedded) {
    const why = 'このページでは使えません（友達との対戦は、GitHub Pagesで公開したページで遊べます）';
    for (const id of ['btn-connect', 'btn-host', 'btn-join', 'btn-host-manual', 'btn-join-manual', 'rr-host', 'rr-join']) { $(id).disabled = true; $(id).title = why; }
    rrStatus('このページでは使えません。友達とのレースは、GitHub Pagesで公開したページで遊べます。');
    status('このページではボットとの練習だけ遊べます。友達との対戦は、GitHub Pagesで公開したページで遊べます。');
  }
});
// Invite links: ?join=<invite code> pre-fills the code and starts the guest flow automatically.
const raceParam = params.get('race');
if (raceParam) { setView('race-multi'); $('rr-code-in').value = raceParam; setTimeout(() => rrJoin(raceParam), 100); }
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
  if (!renderer) { renderer = new Renderer(canvas); renderer.renderScale = Math.min(1, Math.max(0.5, (settings.renderScale || 100) / 100)); renderer.setLite(settings.lite !== false); }
  renderer.loadMap(map); renderer.setFov(settings.fov);
  hud.setMap(map);
  if (renderer.bakePromise) { status('ライティングを準備中...'); await renderer.bakePromise; status(''); }
  return map;
}

// No announcer voice pack: audio.announce() finds no clips and the countdown / FIGHT fall back to the synthesized cues.
async function start(mode) {
  if (running) return;
  if (!mode.reconnect) leavingRoom = false;
  settings.name = mode.name || $('name').value.trim() || 'プレイヤー'; settings.server = $('server').value.trim(); save();
  $('full-panel').classList.add('hidden');
  status('読み込み中...');
  try {
    audio.init(); audio.resume(); audio.setVolume(settings.vol); audio.announcerEnabled = false; audio.loadSamples().catch((err) => console.warn('[audio] sample pack', err));
    let transport, mapName = settings.map || DEFAULT_MAP, gameMode = settings.mode || 'duel';
    const ident = { skin: settings.skin, color: settings.color };
    const hostOpts = () => ({ mode: gameMode, rules: { physics: settings.physics, loadout: settings.loadout, ...(rulesOverride || {}) }, log: (...m) => console.log('[host]', ...m) });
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
      const botCount = gameMode === 'royale' ? host.maxClients - 1 : gameMode === 'ffa' || gameMode === 'team' ? Math.min(3, host.maxClients - 1) : 1;
      for (let i = 0; i < botCount; i++) host.addBot(botSkill());
      transport.onmessage = null;
    } else if (mode.kind === 'host-room') {
      if (!PeerTransport.available()) throw new Error('接続用のライブラリが読み込まれていません。下の「手動で接続」を使ってください');
      const map = await loadMap(mapName);
      host = new BrowserHost(map, { ...hostOpts(), lobby: true });
      transport = host.localLink();
      $('p2p-status').textContent = '部屋を登録中...';
      let code = makeRoomCode();
      for (let attempt = 0; ; attempt++) {
        try { await host.inviteRoom(code); break; }
        catch (e) { if (e && e.type === 'unavailable-id' && attempt < 3) { code = makeRoomCode(); continue; } throw new Error('接続仲介サービスにつながりません（' + (e && e.type || e.message) + '）。下の「手動で接続」を使ってください'); }
      }
      $('room-code').textContent = code; $('room-box').classList.remove('hidden'); currentRoom = code;
      $('p2p-status').textContent = 'ロビーで仲間を待っています。ルームコード（またはリンク）を送ってください。';
      transport.onmessage = null;
    } else if (mode.kind === 'join-room') {
      if (!PeerTransport.available()) throw new Error('接続用のライブラリが読み込まれていません。下の「手動で接続」を使ってください');
      const code = normalizeRoomCode(mode.room);
      if (code.length < 4) throw new Error('ホストから受け取ったルームコードを入力してください');
      const pt = new PeerTransport();
      $('p2p-status').textContent = '部屋 ' + code + ' に参加中...';
      try { await pt.join(code, (msg) => { $('p2p-status').textContent = msg; }); $('p2p-status').textContent = 'ホストに接続しました。ステージを読み込み中...'; }
      catch (e) { const t = e && e.type; throw new Error(t === 'peer-unavailable' ? '部屋 ' + code + ' のホストが見つかりません（コードが正しいか、ホストが「部屋を作る」を押してページを開いたままか確認してください）' : t === 'timeout' ? 'ホストは見つかりましたが、30秒以内に通信経路が開きませんでした（ICE ' + e.iceState + '）。もう一度試して、続くようならどちらかのネットワークが直接通信を遮断しています' : t === 'network' || t === 'server-error' || t === 'socket-error' ? '接続仲介サーバーにつながりません（' + t + '）。ファイアウォールかプロキシが wss://0.peerjs.com を遮断しています。「ルームコードでつながらないとき」の手動接続を使ってください' : '接続できませんでした（' + (t || e.message) + '、ICE ' + (e.iceState || '?') + '）。もう一度試すか、「ルームコードでつながらないとき」の手動接続を使ってください'); }
      transport = pt; currentRoom = code;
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
    let hostWaiting = mode.kind === 'host';
    const inRoom = mode.kind === 'host-room' || mode.kind === 'join-room';
    const game = cg = new ClientGame(map, transport, { mode: gameMode, name: settings.name, skin: ident.skin, color: ident.color, interpSnaps: settings.interp, paint: mode.spectate ? null : loadPaint(ident.skin || settings.skin), onEvent: onEvent, onKick: (r) => { if (r === 'server full' || r === 'spectators full') { stop(''); roomFull(mode, r); } else stop('切断されました: ' + (KICK_JA[r] || r)); }, spectator: !!mode.spectate,
      onInfo: (info) => {
        // P2P host: stay on the menu (the invite code is there) until the guest has joined, then enter the arena
        if (hostWaiting && info.players && info.players.length >= 2) { hostWaiting = false; $('menu').classList.add('hidden'); $('p2p-status').textContent = '相手と接続しました'; if (!noLock) input.lock(); audio.resume(); }
      },
      onVotes: (v) => hud.votes(v, game),
      onLobby: (m) => lobbyUpdate(game, m),
      onMapChange: (m) => {
        // a rematch vote may change the weapon rule / movement: the host's menu follows, so a later menu change keeps them
        if (host && m.rules) {
          if (LOADOUT_BLURB[m.rules.loadout]) { settings.loadout = m.rules.loadout; $('loadout').value = settings.loadout; $('loadout-blurb').textContent = LOADOUT_BLURB[settings.loadout]; }
          if (PHYSICS.includes(m.rules.physics)) { settings.physics = m.rules.physics; $('physics').value = settings.physics; $('physics-blurb').textContent = PHYSICS_BLURB[settings.physics]; }
          if (m.map && MAPS.some((x) => x.id === m.map)) { settings.map = m.map; $('map').value = m.map; $('map-blurb').textContent = (MAPS.find((x) => x.id === m.map) || {}).blurb || ''; }
          if (MODE_BLURB[m.mode]) { settings.mode = m.mode; $('mode').value = m.mode; $('mode-blurb').textContent = MODE_BLURB[m.mode]; }
          save();
        }
        return changeMap(game, m);
      },
      // the host runs another map than the one we loaded (the handshake fell back to the default): switch to it
      onWelcome: (m) => { showRules(m.map, m.mode, m.rules); if (m.map && m.map !== game.mapName && !loadingMap) changeMap(game, { map: m.map, mode: m.mode || game.game.mode, rules: m.rules }); },
    });
    // a dropped room connection: the guest rejoins the same room code by itself instead of going back to the menu
    game.joinedAsSpectator = !!mode.spectate;
    transport.onclose = () => { if (mode.kind === 'join-room' && !leavingRoom) { const room = mode.room; stop(''); reconnectRoom(room, 1); } else stop('接続が切れました'); };
    cg.join(mode.bot && !mode.spectate ? { bot: true, botSkill: botSkill() } : {}); // ClientGame.join sends the protocol version and retries until WELCOME
    cg.sendLoaded(); // the arena is loaded and baked by now: lets the server release the start of the match
    ensureInput();
    // end screen controls -> intermission protocol
    hud.onVote = (v) => { if (cg) cg.sendVote(v); };
    hud.onReady = (r) => { if (cg) cg.sendReady(r); };
    hud.onLeave = () => { leavingRoom = true; stop('試合から退出しました'); };
    hud.onBackToLobby = () => { if (cg) cg.sendBackToLobby(); };
    running = true; $('menu').classList.add('running'); quitArm(false);
    hud.show(); $('crosshair').classList.toggle('large', settings.bigCrosshair);
    if (inRoom) { $('menu').classList.add('hidden'); input.onLockChange(input.locked); } // the lobby (or the click-to-play overlay) takes over
    else if (!hostWaiting) { $('menu').classList.add('hidden'); if (!noLock) { input.lock(); input.onLockChange(input.locked); } }
    else status('ホスト中：下の招待コードを共有してください。相手が接続すると試合が始まります');
    $('btn-connect').onclick = resumeHandler; $('btn-resume').onclick = resumeHandler;
    $('click-to-play').onclick = () => { input.lock(); audio.resume(); };
    loop();
  } catch (e) { console.error(e); status('失敗しました: ' + e.message); running = false; }
}

// ---- room lobby: members (with their drawn character), the leader's rule pickers, ready flags ----
let currentRoom = null, leavingRoom = false, lobbyState = null;
const lobbyCards = new Map(); // player id -> { el, key } (the 3D preview is redrawn only when the drawing changes)
function lobbyOpen() { return !$('lobby').classList.contains('hidden'); }
for (const mp of MAPS) { const o = document.createElement('option'); o.value = mp.id; o.textContent = mp.title; $('lb-map').appendChild(o); }
// the leader's pickers drive the same settings as the menu (they save and send the rules to the room)
for (const [lb, menu] of [['lb-map', 'map'], ['lb-mode', 'mode'], ['lb-loadout', 'loadout'], ['lb-physics', 'physics']]) $(lb).onchange = (e) => { $(menu).value = e.target.value; $(menu).onchange({ target: $(menu) }); };
$('lb-ready').onclick = () => {
  if (!cg || !lobbyState) return;
  const me = lobbyState.players.find((p) => p.id === cg.localId);
  if (!me || lobbyState.leader === cg.localId) return;
  cg.sendReady(!me.ready); audio.resume();
};
$('lb-leave').onclick = () => { leavingRoom = true; stop('部屋から退出しました'); };
$('lb-copy').onclick = () => copyText(location.origin + location.pathname + '?room=' + encodeURIComponent(currentRoom || ''), $('lb-copy'));
function reconnectRoom(room, n) {
  if (leavingRoom) return;
  status(`接続が切れました。部屋 ${room} に再接続しています（${n}回目）...`);
  setTimeout(async () => {
    if (leavingRoom || running) return;
    await start({ kind: 'join-room', room, reconnect: n });
    if (running) { status(''); return; }
    if (n < 8 && !leavingRoom) reconnectRoom(room, n + 1);
    else status(`部屋 ${room} に再接続できませんでした。ホストが部屋を開いたままか確認して、もう一度「参加」を押してください。`);
  }, 2000);
}
function lobbyUpdate(game, m) {
  if (cg !== game) return;
  lobbyState = m;
  const mine = m.players.find((p) => p.id === game.localId);
  // watching (picked as 観戦 in the lobby, or joined while a match runs): no own player - the 神視点 free camera
  const watching = !m.open && !!(mine && mine.watching);
  if (game.spectator !== watching && !game.joinedAsSpectator) { game.spectator = watching; specId = null; if (renderer) { renderer.freeCamera = null; renderer.overviewClip = null; renderer.hideId = null; } hud.spectating(null); $('god-back').classList.add('hidden'); }
  if (!m.open) {
    if (lobbyOpen()) { $('lobby').classList.add('hidden'); if (!noLock && !watching) input.lock(); input.onLockChange(input.locked); audio.resume(); }
    return;
  }
  hud.hideEnd();
  if (!lobbyOpen()) { $('lobby').classList.remove('hidden'); try { if (document.pointerLockElement) document.exitPointerLock(); } catch {} }
  $('click-to-play').classList.add('hidden');
  const leader = m.leader === game.localId;
  $('lb-codebox').classList.toggle('hidden', !currentRoom); $('lb-code').textContent = currentRoom || '';
  $('lb-sub').textContent = leader ? 'あなたがリーダーです。ステージとルールを決めて、メンバーの準備OKを待ちます' : 'リーダーがステージとルールを決めます。準備ができたら「準備OK」を押してください';
  // member cards
  const box = $('lb-members'), seen = new Set();
  for (const p of m.players) {
    seen.add(p.id);
    let c = lobbyCards.get(p.id);
    if (!c) {
      const el = document.createElement('div'); el.className = 'lb-card';
      const cv = document.createElement('canvas'); cv.width = 96; cv.height = 128;
      const nm = document.createElement('div'); nm.className = 'lb-name';
      const tags = document.createElement('div'); tags.className = 'lb-tags';
      el.append(cv, nm, tags); c = { el, cv, nm, tags, key: null }; lobbyCards.set(p.id, c);
    }
    box.appendChild(c.el); // keeps the server's order
    c.nm.textContent = p.name + (p.id === game.localId ? '（あなた）' : '');
    c.el.classList.toggle('ready', !!p.ready && p.id !== m.leader);
    c.tags.innerHTML = '';
    const tag = (t, cls) => { const s = document.createElement('span'); s.className = 'lb-tag ' + cls; s.textContent = t; c.tags.appendChild(s); };
    if (p.id === m.leader) tag('リーダー', 'leader'); else tag(p.ready ? '準備OK' : '準備中', p.ready ? 'ok' : 'wait');
    const team = m.mode === 'team', roleKey = p.role === 'spec' ? 'spec' : team ? 't' + (p.team || 1) : 'player';
    const roleText = { spec: '観戦（神視点）', player: 'プレイヤー', t1: 'チームA', t2: 'チームB' }[roleKey];
    if (leader) {
      if (!c.sel) { c.sel = document.createElement('select'); c.sel.className = 'lb-role'; c.el.appendChild(c.sel); c.sel.onchange = (ev) => { const v = ev.target.value; cg && cg.transport.send({ t: 'role', id: p.id, role: v === 'spec' ? 'spec' : 'player', ...(v === 't1' ? { team: 1 } : v === 't2' ? { team: 2 } : {}) }); }; }
      const opts = team ? [['t1', 'チームA'], ['t2', 'チームB'], ['spec', '観戦（神視点）']] : [['player', 'プレイヤー'], ['spec', '観戦（神視点）']];
      const sig = opts.map((o) => o[0]).join();
      if (c.sel.dataset.sig !== sig) { c.sel.dataset.sig = sig; c.sel.innerHTML = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join(''); }
      c.sel.value = roleKey;
    } else { if (c.sel) { c.sel.remove(); c.sel = null; } tag(roleText, roleKey === 'spec' ? 'spec' : roleKey === 't2' ? 'tb' : roleKey === 't1' ? 'ta' : 'pl'); }
    c.el.classList.toggle('watch', roleKey === 'spec');
    const paint = p.id === game.localId ? (loadPaint(settings.skin) || {}).d : ((game.paints.get(p.id) || {}).d);
    const key = paint ? paint.length + ':' + paint.slice(-40) : 'plain';
    if (c.key !== key) { c.key = key; renderPreview(c.cv, 'plain', PLAYER_COLORS[settings.color].hex, { data: paint || '' }); }
  }
  for (const [id, c] of lobbyCards) if (!seen.has(id)) { c.el.remove(); lobbyCards.delete(id); }
  box.querySelectorAll('.lb-card.empty').forEach((e) => e.remove());
  for (let i = m.players.length; i < 4; i++) { const e = document.createElement('div'); e.className = 'lb-card empty'; e.textContent = i < 2 ? '参加を待っています...' : '空き'; box.appendChild(e); }
  // rules
  $('lb-rules-edit').classList.toggle('hidden', !leader);
  if (leader) { $('lb-map').value = m.map; $('lb-mode').value = m.mode; $('lb-loadout').value = (m.rules && m.rules.loadout) || 'all'; $('lb-physics').value = (m.rules && m.rules.physics) || 'apex'; }
  const mapT = (MAPS.find((x) => x.id === m.map) || {}).title || m.map;
  $('lb-rules-view').textContent = `ステージ ${mapT} ・ ${MODE_JA[m.mode] || m.mode} ・ 武器 ${LOADOUT_JA[(m.rules && m.rules.loadout) || 'all'] || '全部使える'} ・ 動き ${({ apex: 'キビキビ', vq3: 'VQ3', cpm: 'CPM' })[(m.rules && m.rules.physics) || 'apex']}`;
  // ready button
  const me = m.players.find((p) => p.id === game.localId), others = m.players.filter((p) => p.id !== m.leader);
  const b = $('lb-ready');
  if (leader) { b.disabled = true; b.classList.remove('ready'); b.textContent = others.length ? 'メンバーの準備OKを待っています' : '参加者を待っています'; }
  else { b.disabled = false; b.classList.toggle('ready', !!(me && me.ready)); b.textContent = me && me.ready ? '準備OK！（もう一度押すと取り消し）' : '準備OK'; }
  $('lb-note').textContent = !m.startable ? '⚠ ' + (m.why || 'このままでは始められません') + (leader ? '' : '（リーダーが設定します）') : others.length && others.every((p) => p.ready) ? 'まもなく試合が始まります' : 'リーダー以外の全員が準備OKを押すと試合が始まります（最大4人・観戦の人は神視点で見られます）';
}
// The Input object is created once (its document listeners live for the page) and used by the live game.
function ensureInput() {
  const firstTime = !input;
  input = input || new Input(canvas, { sensitivity: settings.sens, bindings: settings.keys, requireLock: !noLock, keysAllowed: () => running && $('menu').classList.contains('hidden') && !hud.endVisible && !lobbyOpen(), onLockChange: (locked) => { $('click-to-play').classList.toggle('hidden', locked || !running || noLock || !$('menu').classList.contains('hidden') || hud.endVisible || lobbyOpen() || !!(cg && cg.spectator && !cg.joinedAsSpectator)); }, onEscape: () => { if (running && !hud.endVisible && !lobbyOpen()) { viewBeforeMatchMenu = $('menu').dataset.view; setView('settings'); $('menu').classList.remove('hidden'); $('menu').classList.add('in-match'); quitArm(false); menuOpenedAt = performance.now(); $('click-to-play').classList.add('hidden'); status('メニューを開いています（試合は続いています）。設定を変えたら「試合に戻る」かEscで戻れます'); } }, onScoreboard: (s) => hud.scoreboard(s, cg), currentWeapon: () => cg && cg.predicted ? cg.predicted.weapon : 0, hasWeapon: (w) => cg && cg.predicted ? (cg.predicted.weapons & (1 << w)) !== 0 : true });
  input.sensitivity = settings.sens;
  if (firstTime && isTouch) setupTouchControls(input, hud);
  return input;
}
const connectHandler = $('btn-connect').onclick; // CONNECT starts a session; during one it resumes (menu closed, mouse captured)
// Esc in a match opens the menu (settings stay usable); "試合に戻る" or Esc again closes it and recaptures the mouse
let menuOpenedAt = 0;
document.addEventListener('keydown', (e) => { if (e.code !== 'Escape' || listening || !running || !$('menu').classList.contains('in-match') || $('menu').classList.contains('hidden')) return; if (performance.now() - menuOpenedAt < 400) return; e.preventDefault(); resumeHandler(); });
const resumeHandler = () => { if (running && cg) { $('menu').classList.remove('in-match'); if (viewBeforeMatchMenu) { setView(viewBeforeMatchMenu); viewBeforeMatchMenu = null; } $('menu').classList.add('hidden'); if (!noLock) input.lock(); input.onLockChange(input.locked); audio.resume(); } };
// Server-driven map / mode change (after a map vote): reload the renderer and HUD for the new map, rebuild the client
// game, then report LOADED so the server can release the countdown. Snapshots that arrive meanwhile belong to the
// new server game and are only applied once the client game matches it (setMap), which is why this is sequential.
// "この試合のルール": stage, mode, weapon rule, movement - what the host chose, shown to everyone for a few seconds
const LOADOUT_JA = { all: '全部使える', ak: 'AKだけ', sr: 'SRだけ', handgun: 'ハンドガンだけ', knife: 'ナイフだけ' };
let rulesTimer = 0;
function showRules(mapId, mode, rules = {}) {
  const el = $('rules-info'); if (!el) return;
  const map = (MAPS.find((mp) => mp.id === mapId) || {}).title || mapId;
  el.textContent = `この試合のルール：${map} ・ ${MODE_JA[mode] || mode} ・ 武器 ${LOADOUT_JA[(rules && rules.loadout) || 'all'] || '全部使える'} ・ 動き ${({ apex: 'キビキビ', vq3: 'VQ3', cpm: 'CPM' })[(rules && rules.physics) || 'apex'] || 'キビキビ'}`;
  el.classList.remove('hidden'); clearTimeout(rulesTimer); rulesTimer = setTimeout(() => el.classList.add('hidden'), 9000);
}
async function changeMap(game, m) {
  if (cg !== game) return;
  showRules(m.map, m.mode, m.rules);
  loadingMap = true;
  hud.hideEnd();
  hud.center('読み込み中', 1500, (MAPS.find((mp) => mp.id === m.map) || {}).title || m.map);
  try {
    const sameMap = game.mapName === m.map;
    const map = sameMap ? game.map : await loadArena(m.map);
    if (cg !== game) return; // the session ended while the map was loading
    game.setMap(map, m.mode, m.rules);
    game.sendLoaded();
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
    const done = (v) => { transport.onmessage = prev; clearTimeout(t); clearInterval(retry); resolve(v); };
    const t = setTimeout(() => done({ map: DEFAULT_MAP, mode: 'duel' }), 15000);
    transport.onmessage = (msg) => { if (msg && msg.t === MSG.WELCOME) done({ map: msg.map || DEFAULT_MAP, mode: msg.mode || 'duel' }); else if (msg && msg.t === MSG.KICK) done({ map: DEFAULT_MAP, mode: 'duel', kick: msg.reason || 'kicked' }); };
    const join = { t: MSG.JOIN, name, v: PROTOCOL_VERSION, ld: 1, ...extra, ...(ident.skin ? { skin: ident.skin } : {}), ...(Number.isInteger(ident.color) ? { color: ident.color } : {}) };
    transport.send(join);
    const retry = setInterval(() => transport.send(join), 1000); // a lost JOIN must not leave us waiting (the server answers duplicates with WELCOME)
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
// "やめてホームに戻る": the first press asks again (a host leaving also ends the guest's match), the second leaves
function quitArm(on) {
  const b = $('btn-quit'); b.classList.toggle('confirm', on);
  b.textContent = on ? (host ? 'もう一度押すとやめます（相手との接続も切れます）' : 'もう一度押すとやめます') : (host && !$('menu').classList.contains('in-match') ? '部屋を閉じてホームに戻る' : 'やめてホームに戻る');
}
$('btn-quit').onclick = () => { if (!$('btn-quit').classList.contains('confirm')) { quitArm(true); return; } quitArm(false); stop('ホームに戻りました'); };
function stop(reason) { if (!running && !cg && !host) return; running = false; updateGodLabels(false); $('god-back').classList.add('hidden'); if (renderer) { renderer.overviewClip = null; renderer.hideId = null; } $('lobby').classList.add('hidden'); lobbyState = null; lobbyCards.clear(); $('menu').classList.remove('in-match', 'running'); if (viewBeforeMatchMenu) { setView(viewBeforeMatchMenu); viewBeforeMatchMenu = null; } specId = null; if (renderer) renderer.freeCamera = null; hud.spectating(null); hud.hide(); $('menu').classList.remove('hidden'); $('click-to-play').classList.add('hidden'); $('btn-connect').onclick = connectHandler; status(reason); const c = cg, h = host; cg = null; host = null; if (c) c.close(); if (h) h.close(); }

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
      spectate(view);
    }
    renderer.setZoom(!cg.spectator && input.active('zoom') && !view.dead && !(cg.predicted && cg.predicted.weapon === WEAPONS.GAUNTLET)); // knife: right click stabs, no aim-in
    renderer.update(cg, view, now, dt);
    $('hud').classList.toggle('scoped', (renderer.scopeT || 0) > 0.5); // SR scope mask has its own reticle, hide the normal crosshair
    audio.updateListener([view.origin[0], view.origin[1], view.origin[2] + view.viewHeight], view.angles);
    hud.update(cg, view, now);
    updateGodLabels(cg.spectator && !cg.joinedAsSpectator && specId == null);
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
// 神視点 (lobby watchers): the whole map seen from straight above (the ceiling cut away), every player marked with
// their name; clicking a name switches to that player's own first-person view, 「神視点に戻る」 goes back up.
const godLabels = new Map(); // player id -> button
function overviewView() {
  const b = cg.map.bounds, cam = renderer.camera;
  const cx = (b.mins[0] + b.maxs[0]) / 2, cy = (b.mins[1] + b.maxs[1]) / 2, sx = b.maxs[0] - b.mins[0], sy = b.maxs[1] - b.mins[1];
  const t = Math.tan((cam.fov * Math.PI / 180) / 2), h = Math.max(sy / 2 / t, sx / 2 / (t * cam.aspect)) * 1.04;
  renderer.overviewClip = cg.map.overviewClip ?? b.maxs[2] - 40;  // stacked maps (メカデッキ) cut lower, just above their top floor
  renderer.freeCamera = { origin: [cx, cy, b.mins[2] + h], angles: [89.9, 90] };
  hud.spectating('神視点', 0, 'god');
  return { origin: [cx, cy, b.mins[2] + h], viewHeight: 0, angles: [89.9, 90, 0], velocity: [0, 0, 0], ducked: false, ground: false, dead: false, player: cg.game.players.values().next().value || null, god: true };
}
// name buttons over the players in the overview (positions projected through the camera of the last frame)
function updateGodLabels(on) {
  const box = $('god-labels');
  if (!on) { if (godLabels.size) { for (const el of godLabels.values()) el.remove(); godLabels.clear(); } box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const cam = renderer.camera, seen = new Set(), W = innerWidth, H = innerHeight;
  for (const r of cg.remote.values()) {
    const p = cg.game.players.get(r.id); if (!p || !r.snap) continue;
    seen.add(r.id);
    let el = godLabels.get(r.id);
    if (!el) { el = document.createElement('button'); el.className = 'god-label'; el.onclick = () => { specId = r.id; }; box.appendChild(el); godLabels.set(r.id, el); }
    const v = cam.position.clone().set(r.origin[0], r.origin[1], r.origin[2] + 40).project(cam);
    el.style.left = ((v.x + 1) / 2 * W) + 'px'; el.style.top = ((1 - v.y) / 2 * H) + 'px';
    const dead = !(r.snap.h > 0);
    el.textContent = (r.snap.tm ? (r.snap.tm === 1 ? '[A] ' : '[B] ') : '') + r.snap.n + (dead ? '（やられ中）' : '');
    el.classList.toggle('ta', r.snap.tm === 1); el.classList.toggle('tb', r.snap.tm === 2); el.classList.toggle('dead', dead);
  }
  for (const [id, el] of godLabels) if (!seen.has(id)) { el.remove(); godLabels.delete(id); }
}
$('god-back').onclick = () => { specId = null; };
function spectatorView() {
  const all = [...cg.remote.values()].filter((r) => r.snap && cg.game.players.get(r.id)).sort((a, b) => a.id - b.id);
  const alive = all.filter((r) => r.snap.h > 0);
  const pool = alive.length ? alive : all;
  const press = input.active('attack');
  const god = !cg.joinedAsSpectator;
  if (god) {
    renderer.overviewClip = null; renderer.hideId = null;
    if (specId == null || !all.some((r) => r.id === specId)) { specId = null; $('god-back').classList.add('hidden'); return overviewView(); }
    // a clicked player's own view: their eye, their aim
    const r = all.find((x) => x.id === specId), vh = r.snap.vh || 26;
    renderer.freeCamera = { origin: [r.origin[0], r.origin[1], r.origin[2] + vh], angles: [r.angles[0], r.angles[1]] };
    $('god-back').classList.remove('hidden');
    renderer.hideId = r.id;
    hud.spectating(r.snap.n, all.length, 'follow');
    return { origin: [...r.origin], viewHeight: vh, angles: [r.angles[0], r.angles[1], 0], velocity: r.snap.v || [0, 0, 0], ducked: false, ground: !!r.snap.g, dead: false, player: cg.game.players.get(r.id) };
  }
  if (!pool.length) return null;
  const jump = input.active('jump') || press;
  let idx = pool.findIndex((r) => r.id === specId);
  if (idx < 0) idx = 0; else if (jump && !specPrevPress) idx = (idx + 1) % pool.length;
  specPrevPress = jump;
  const r = pool[idx]; specId = r.id;
  chaseCamera(r);
  hud.spectating(r.snap.n, all.length, true);
  return { origin: [...r.origin], viewHeight: r.snap.vh || 26, angles: [r.angles[0], r.angles[1], 0], velocity: r.snap.v || [0, 0, 0], ducked: false, ground: !!r.snap.g, dead: false, player: cg.game.players.get(r.id) };
}

function DEFAULT_SETTINGS() { return { name: 'プレイヤー', server: '', sens: 5, fov: 100, vol: 0.8, interp: 2, bigCrosshair: false, perf: false, lite: true, renderScale: 100, map: 'arena_duel', mode: 'duel', raceCourse: 'seaside', raceSkill: 'normal', loadout: 'all', botSkill: 'normal', physics: 'apex', skin: 'plain', color: 5, keys: {} }; }
function load() { try { return { ...DEFAULT_SETTINGS(), ...JSON.parse(localStorage.getItem('arena-settings') || '{}') }; } catch { return DEFAULT_SETTINGS(); } }
function save() { try { localStorage.setItem('arena-settings', JSON.stringify(settings)); } catch {} }
