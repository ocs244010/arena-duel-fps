// Skin paint editor: draw on your own player model in 3D. The drawing is an RGBA overlay in the model's paint atlas
// (client/render/playermodel.js layoutPaint), saved per skin in localStorage and sent to the other players (MSG.PAINT).
//
// How painting works: the model is posed once (arms slightly out) and every atlas texel is given the 3D point and normal
// of the surface it covers (the triangles rasterised in atlas space). A brush dab at a point on the model then colours
// every texel within the brush radius whose surface faces the same way - so strokes run across part seams and texel
// borders as if painted on the surface itself. Left drag paints, right drag turns the model, the wheel zooms toward
// the cursor, middle drag (or Shift + right drag) slides the view; the front/back/left/right buttons reset it.
import * as THREE from 'three';
import { PlayerModel, PAINT_SIZE, paintTexture } from './render/playermodel.js';
import { PAINT_MAX_CHARS } from '../shared/protocol.js';

const KEY = (skin) => 'arena-paint-' + skin;
export function loadPaint(skin) { try { const d = localStorage.getItem(KEY(skin)); return d ? { s: skin, d } : null; } catch { return null; } }
function storePaint(skin, d) { try { if (d) localStorage.setItem(KEY(skin), d); else localStorage.removeItem(KEY(skin)); return true; } catch { return false; } }
// Saved drawings ("保存した絵"): any number of named drawings kept beside the one in use, each with a small 3D thumbnail,
// so a new drawing never throws an old one away. [{ n: name, d: data URL, th: thumbnail data URL, t: time }], newest first.
const GKEY = (skin) => 'arena-paint-gallery-' + skin;
export const GALLERY_MAX = 30;
export function loadGallery(skin) { try { const a = JSON.parse(localStorage.getItem(GKEY(skin)) || '[]'); return Array.isArray(a) ? a.filter((e) => e && typeof e.n === 'string' && typeof e.d === 'string') : []; } catch { return []; } }
function storeGallery(skin, a) { try { localStorage.setItem(GKEY(skin), JSON.stringify(a)); return true; } catch { return false; } }
// put a drawing on the character (the one sent to the others); '' clears it
export function usePaint(skin, d) { return storePaint(skin, d || ''); }
// save the drawing in use under a name (overwrites the same name); calls back with an error text or null
export function saveToGallery(skin, color, name, cb, data) {
  const cur = data ? { d: data } : loadPaint(skin);
  if (!cur) return cb('まだ絵が描かれていません。先に「キャラに絵を描く」で描いてください');
  const g = loadGallery(skin), over = g.some((e) => e.n === name);
  if (!over && g.length >= GALLERY_MAX) return cb(`保存できるのは${GALLERY_MAX}枚までです。読み込みの一覧から、いらない絵を削除してください`);
  const th = document.createElement('canvas'); th.width = 48; th.height = 64;
  const put = (thumb) => {
    const list = loadGallery(skin).filter((e) => e.n !== name); list.unshift({ n: name, d: cur.d, th: thumb, t: Date.now() });
    cb(storeGallery(skin, list) ? null : '保存できませんでした（ブラウザの保存領域がいっぱいです）。いらない絵を削除してください', over);
  };
  if (!renderPreview(th, skin, color, { data: cur.d, done: () => put(th.toDataURL('image/png')) })) put('');
}
// a drawing file (a PNG written by 書き出す, possibly from another PC) -> a paint data URL; cb(err, url)
export function readPaintFile(file, cb) {
  if (!file || !/^image\/(png|webp|jpeg)$/.test(file.type)) return cb('絵のファイル（.png）を選んでください');
  const fr = new FileReader();
  fr.onerror = () => cb('ファイルを読めませんでした');
  fr.onload = () => {
    const im = new Image();
    im.onerror = () => cb('絵のファイルとして読めませんでした');
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d');
      x.drawImage(im, 0, 0, S, S);
      let url = c.toDataURL('image/png');
      for (const q of [0.95, 0.85, 0.7]) { if (url.length <= PAINT_MAX_CHARS) break; url = c.toDataURL('image/webp', q); if (!url.startsWith('data:image/webp')) break; }
      if (url.length > PAINT_MAX_CHARS) return cb('絵が細かすぎて読み込めません');
      cb(null, url);
    };
    im.src = fr.result;
  };
  fr.readAsDataURL(file);
}
export function deleteFromGallery(skin, name) { return storeGallery(skin, loadGallery(skin).filter((e) => e.n !== name)); }

const PALETTE = ['#111111', '#ffffff', '#7a7a7a', '#d02a2a', '#ff7a1a', '#ffd23a', '#3fbf3f', '#1f7a3a', '#2fd0d0', '#2f6fff', '#1f2f8a', '#8a3fd0', '#ff5ac8', '#8a5a2f', '#e8c49a', '#5a6a3a'];
const S = PAINT_SIZE;
const $ = (id) => document.getElementById(id);

let ed = null; // the open editor
let sharedRenderer = null;

export function openPaintEditor({ skin, color, skinName = skin, onClose = () => {} }) {
  if (ed) return;
  const root = $('paint-editor');
  root.classList.remove('hidden');
  $('pe-title').textContent = `${skinName} に絵を描く`;
  const canvas = $('pe-canvas');
  // one WebGL context for the editor, kept between openings (browsers cap the number of live contexts)
  if (!sharedRenderer) { sharedRenderer = new THREE.WebGLRenderer({ canvas, antialias: true }); sharedRenderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); sharedRenderer.outputColorSpace = THREE.SRGBColorSpace; }
  const renderer = sharedRenderer;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x10141e);
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(60, -40, 90); scene.add(sun);
  const back = new THREE.DirectionalLight(0xb0c0ff, 0.7); back.position.set(-70, 50, 30); scene.add(back);
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 1000); camera.up.set(0, 0, 1);

  // ---- the model, posed: standing straight, arms a little away from the body, no weapon ----
  const model = new PlayerModel(scene, color, skin, 0);
  model.shadow.visible = false;
  model.armR.rotation.set(-0.28, 0, 0); model.armL.rotation.set(0.28, 0, 0); // arms opened away from the body (rotating -z about x by +t leans it toward +y)
  model.root.updateMatrixWorld(true);

  // ---- the paint canvas + texture ----
  const pc = document.createElement('canvas'); pc.width = pc.height = S;
  const pctx = pc.getContext('2d', { willReadFrequently: true });
  const tex = paintTexture(pc, THREE.CanvasTexture);
  model.setPaintTexture(tex, skin);
  let img = pctx.getImageData(0, 0, S, S);
  const saved = loadPaint(skin);
  if (saved) { const im = new Image(); im.onload = () => { pctx.drawImage(im, 0, 0); img = pctx.getImageData(0, 0, S, S); tex.needsUpdate = true; }; im.src = saved.d; }

  // ---- texel -> surface map ----
  const pos = new Float32Array(S * S * 3), nrm = new Float32Array(S * S * 3), has = new Uint8Array(S * S);
  const pickMeshes = [];
  model.root.traverse((o) => { if (o.isMesh && o.userData.deco) pickMeshes.push(o); });
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3(), nn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const m of pickMeshes) {
    if (m.userData.role === 'visor') continue;
    const P = m.geometry.attributes.position, U = m.geometry.attributes.paintUv; if (!U) continue;
    for (let t = 0; t < P.count; t += 3) {
      va.fromBufferAttribute(P, t).applyMatrix4(m.matrixWorld); vb.fromBufferAttribute(P, t + 1).applyMatrix4(m.matrixWorld); vc.fromBufferAttribute(P, t + 2).applyMatrix4(m.matrixWorld);
      nn.crossVectors(e1.subVectors(vb, va), e2.subVectors(vc, va)); if (nn.lengthSq() < 1e-12) continue; nn.normalize();
      const x0 = U.getX(t) * S, y0 = (1 - U.getY(t)) * S, x1 = U.getX(t + 1) * S, y1 = (1 - U.getY(t + 1)) * S, x2 = U.getX(t + 2) * S, y2 = (1 - U.getY(t + 2)) * S;
      const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2); if (Math.abs(den) < 1e-9) continue;
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(S - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(S - 1, Math.ceil(Math.max(y0, y1, y2)));
      for (let py = minY; py <= maxY; py++) for (let px = minX; px <= maxX; px++) {
        const X = px + 0.5, Y = py + 0.5;
        const a = ((y1 - y2) * (X - x2) + (x2 - x1) * (Y - y2)) / den, b = ((y2 - y0) * (X - x2) + (x0 - x2) * (Y - y2)) / den, c = 1 - a - b;
        if (a < -0.02 || b < -0.02 || c < -0.02) continue;
        const k = py * S + px;
        pos[k * 3] = va.x * a + vb.x * b + vc.x * c; pos[k * 3 + 1] = va.y * a + vb.y * b + vc.y * c; pos[k * 3 + 2] = va.z * a + vb.z * b + vc.z * c;
        nrm[k * 3] = nn.x; nrm[k * 3 + 1] = nn.y; nrm[k * 3 + 2] = nn.z; has[k] = 1;
      }
    }
  }
  // grow the covered texels by two into their chart margins, so the edges sampled at a chart border carry the paint too
  for (let pass = 0; pass < 2; pass++) {
    const add = [];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = y * S + x; if (has[k]) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= S || Y >= S) continue; const j = Y * S + X; if (has[j] === 1) { add.push([k, j]); break; } }
    }
    for (const [k, j] of add) { pos.copyWithin(k * 3, j * 3, j * 3 + 3); nrm.copyWithin(k * 3, j * 3, j * 3 + 3); has[k] = 2; }
    for (let k = 0; k < has.length; k++) if (has[k] === 2) has[k] = 1;
  }
  const texels = []; for (let k = 0; k < has.length; k++) if (has[k]) texels.push(k);
  const charts = model.paintLayout.charts;

  // ---- state + UI ----
  let tool = 'pen', rgb = [208, 42, 42], hex = '#d02a2a', size = 0.1, mirror = true, dirty = false;
  const undo = [];
  const sizeEl = $('pe-size'), sizeV = $('pe-size-v'), colorEl = $('pe-color');
  const setColor = (h) => { hex = h; rgb = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); colorEl.value = h; [...$('pe-palette').children].forEach((d) => d.classList.toggle('on', d.dataset.c === h)); if (tool === 'eraser' || tool === 'pick') setTool('pen'); };
  const setTool = (t) => { tool = t; document.querySelectorAll('#paint-editor [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t)); };
  $('pe-palette').innerHTML = '';
  for (const c of PALETTE) { const d = document.createElement('span'); d.className = 'sw'; d.dataset.c = c; d.style.setProperty('--c', c); d.onclick = () => setColor(c); $('pe-palette').appendChild(d); }
  colorEl.oninput = (e) => setColor(e.target.value);
  sizeEl.value = size; sizeV.textContent = size;
  sizeEl.oninput = (e) => { size = +e.target.value; sizeV.textContent = size; };
  $('pe-mirror').checked = mirror; $('pe-mirror').onchange = (e) => { mirror = e.target.checked; };
  document.querySelectorAll('#paint-editor [data-tool]').forEach((b) => { b.onclick = () => setTool(b.dataset.tool); });
  setTool('pen'); setColor(hex);
  const pushUndo = () => { undo.push(new Uint8ClampedArray(img.data)); if (undo.length > 40) undo.shift(); };
  const commit = () => { pctx.putImageData(img, 0, 0); tex.needsUpdate = true; dirty = true; };
  $('pe-undo').onclick = () => { const u = undo.pop(); if (!u) return; img.data.set(u); commit(); };
  $('pe-clear').onclick = () => { pushUndo(); img.data.fill(0); commit(); };
  const status = (t) => { $('pe-status').textContent = t || ''; };
  status('左ドラッグで描く・右ドラッグで回転・ホイールでマウスの位置に拡大・中ボタン（またはShift+右）ドラッグで移動');

  // ---- painting ----
  const dab = (p, n) => {
    const r2 = size * size, d = img.data;
    const put = (k) => { const i = k * 4; if (tool === 'eraser') d[i + 3] = 0; else { d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255; } };
    let hit = false, best = -1, bestD = 1; // a very thin brush still paints the texel nearest to the cursor
    for (const k of texels) {
      const dx = pos[k * 3] - p.x, dy = pos[k * 3 + 1] - p.y, dz = pos[k * 3 + 2] - p.z, q = dx * dx + dy * dy + dz * dz;
      if (q > r2 && q >= bestD) continue;
      if (nrm[k * 3] * n.x + nrm[k * 3 + 1] * n.y + nrm[k * 3 + 2] * n.z < 0.2) continue; // the far side of a thin part
      if (q <= r2) { put(k); hit = true; } else { best = k; bestD = q; }
    }
    if (!hit && best >= 0) put(best);
  };
  const dabSym = (p, n) => { dab(p, n); if (mirror && Math.abs(p.y) > size * 0.5) dab(new THREE.Vector3(p.x, -p.y, p.z), new THREE.Vector3(n.x, -n.y, n.z)); };
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const hitAt = (ev) => {
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(pickMeshes, false)[0];
    if (!h || h.object.userData.role === 'visor') return null;
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
    let texel = -1;
    if (h.uv !== undefined && h.object.geometry.attributes.paintUv) {
      const U = h.object.geometry.attributes.paintUv, f = h.face, bc = h.barycoord || null;
      if (bc) { const u = U.getX(f.a) * bc.x + U.getX(f.b) * bc.y + U.getX(f.c) * bc.z, v = U.getY(f.a) * bc.x + U.getY(f.b) * bc.y + U.getY(f.c) * bc.z; texel = Math.min(S - 1, Math.floor((1 - v) * S)) * S + Math.min(S - 1, Math.floor(u * S)); }
      else texel = Math.min(S - 1, Math.floor((1 - U.getY(f.a)) * S)) * S + Math.min(S - 1, Math.floor(U.getX(f.a) * S));
    }
    return { p: h.point.clone(), n, texel };
  };
  const fillPart = (texel) => {
    const x = texel % S, y = Math.floor(texel / S);
    const c = charts.find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h); if (!c) return;
    const d = img.data;
    for (const r of charts) if (r.part === c.part) for (let yy = r.y; yy < r.y + r.h; yy++) for (let xx = r.x; xx < r.x + r.w; xx++) {
      const i = (yy * S + xx) * 4; d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255;
    }
  };
  // camera orbit
  let yaw = 0.35, pitch = 0.12, dist = 150;
  const HOME = new THREE.Vector3(0, 0, 3), target = HOME.clone();
  const clampTarget = () => { target.x = Math.max(-30, Math.min(30, target.x)); target.y = Math.max(-30, Math.min(30, target.y)); target.z = Math.max(-28, Math.min(40, target.z)); };
  const placeCam = () => { camera.position.set(target.x + Math.cos(yaw) * Math.cos(pitch) * dist, target.y + Math.sin(yaw) * Math.cos(pitch) * dist, target.z + Math.sin(pitch) * dist); camera.lookAt(target); };
  let drag = null, last = null;
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    // right drag turns the model; middle drag (or Shift + right drag) slides the view, so any spot can be brought to the middle
    if (e.button === 1 || (e.button === 2 && e.shiftKey)) { drag = { kind: 'pan', x: e.clientX, y: e.clientY }; return; }
    if (e.button === 2) { drag = { kind: 'orbit', x: e.clientX, y: e.clientY }; return; }
    if (e.button !== 0) return;
    const h = hitAt(e);
    if (!h) { if (tool === 'pen' || tool === 'eraser') { pushUndo(); drag = { kind: 'paint' }; last = null; } return; } // the stroke starts once it reaches the model
    if (tool === 'pick') { const d = img.data, i = h.texel * 4; if (h.texel >= 0 && d[i + 3] > 0) setColor('#' + [d[i], d[i + 1], d[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')); else status('ここはまだ塗られていません'); return; }
    pushUndo();
    if (tool === 'fill') { if (h.texel >= 0) fillPart(h.texel); commit(); return; }
    drag = { kind: 'paint' }; last = h; dabSym(h.p, h.n); commit();
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    if (drag.kind === 'pan') {
      const r = canvas.getBoundingClientRect(), k = (2 * dist * Math.tan((camera.fov * Math.PI / 180) / 2)) / Math.max(1, r.height);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      target.addScaledVector(right, -(e.clientX - drag.x) * k).addScaledVector(up, (e.clientY - drag.y) * k); clampTarget();
      drag.x = e.clientX; drag.y = e.clientY; return;
    }
    if (drag.kind === 'orbit') { yaw -= (e.clientX - drag.x) * 0.01; pitch = Math.max(-1.2, Math.min(1.2, pitch + (e.clientY - drag.y) * 0.01)); drag.x = e.clientX; drag.y = e.clientY; return; }
    const h = hitAt(e); if (!h) { last = null; return; }
    if (tool !== 'pen' && tool !== 'eraser') return;
    if (last && last.p.distanceTo(h.p) < Math.max(size * 4, 3)) { // fill the gap between two pointer events with dabs
      const steps = Math.ceil(last.p.distanceTo(h.p) / Math.max(0.12, size * 0.5));
      for (let i = 1; i <= steps; i++) { const t = i / steps; dabSym(last.p.clone().lerp(h.p, t), last.n.clone().lerp(h.n, t).normalize()); }
    } else dabSym(h.p, h.n);
    last = h; commit();
  };
  canvas.onpointerup = () => { drag = null; last = null; };
  // the wheel zooms toward the spot under the cursor (the model point, or the point at the view's depth), so you can
  // zoom straight into a hand or the face; zooming all the way out drifts back to the whole body
  canvas.onwheel = (e) => {
    e.preventDefault();
    const nd = Math.max(14, Math.min(260, dist * (e.deltaY > 0 ? 1.12 : 0.88)));
    const f = nd / dist;
    const h = hitAt(e);
    let pt = h ? h.p : null;
    if (!pt) { pt = new THREE.Vector3(); ray.ray.at(camera.position.distanceTo(target), pt); }
    target.lerp(pt, 1 - f); // keeps the spot under the cursor fixed while dist scales by f
    if (f > 1 && nd > 120) target.lerp(HOME, Math.min(1, (nd - 120) / 140));
    dist = nd; clampTarget();
  };
  document.querySelectorAll('#paint-editor [data-view]').forEach((b) => { b.onclick = () => { yaw = { front: 0, back: Math.PI, left: Math.PI / 2, right: -Math.PI / 2 }[b.dataset.view]; pitch = 0.1; target.copy(HOME); dist = 150; }; });
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $('pe-undo').onclick(); }
  };
  window.addEventListener('keydown', onKey, true);

  // ---- loop ----
  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) renderer.setSize(w, h, false);
    // the camera is new each time the editor opens: always match its aspect to the canvas (the renderer may already
    // have the right size from last time, which used to leave a reopened editor stretched)
    const asp = w / Math.max(1, h); if (Math.abs(camera.aspect - asp) > 1e-4) { camera.aspect = asp; camera.updateProjectionMatrix(); }
    placeCam(); renderer.render(scene, camera);
  };
  frame();

  // ---- save / close ----
  const encode = () => {
    const d = img.data; let any = false; for (let i = 3; i < d.length; i += 4) if (d[i]) { any = true; break; }
    if (!any) return '';
    let url = pc.toDataURL('image/png');
    for (const q of [0.95, 0.85, 0.7]) { if (url.length <= PAINT_MAX_CHARS) break; url = pc.toDataURL('image/webp', q); if (!url.startsWith('data:image/webp')) break; }
    return url.length <= PAINT_MAX_CHARS ? url : null;
  };
  function close(save) {
    if (save) {
      const url = encode();
      if (url === null) { status('絵が細かすぎて保存できません。少し減らしてください'); return; }
      if (!storePaint(skin, url)) { status('保存できませんでした（ブラウザの保存領域が使えません）'); return; }
    } else if (dirty && !root.dataset.confirm) { root.dataset.confirm = '1'; status('変更が保存されていません。もう一度「閉じる」で破棄します'); return; }
    delete root.dataset.confirm;
    cancelAnimationFrame(raf); window.removeEventListener('keydown', onKey, true);
    canvas.onpointerdown = canvas.onpointermove = canvas.onpointerup = canvas.onwheel = null;
    model.setPaintTexture(null, null); tex.dispose(); model.dispose(); renderer.renderLists.dispose();
    root.classList.add('hidden'); ed = null; onClose(!!save);
  }
  $('pe-save').onclick = () => close(true);
  $('pe-cancel').onclick = () => close(false);
  ed = { close };
}

// ---- menu preview: the model with its saved paint, drawn once into a small 2D canvas ----
// A small WebGL renderer of its own (kept between calls), rendered and copied right away; returns false when WebGL is
// unavailable so the caller keeps its flat drawing.
let previewRenderer = null, previewTicket = 0;
export function renderPreview(canvas, skin, color, opts = {}) {
  // opts.data: draw this drawing instead of the one in use (gallery thumbnails); opts.done: called once drawn
  // one pending draw per canvas: a newer request for the same canvas wins (the home and 更衣室 previews draw together)
  const thumb = opts.data !== undefined, ticket = thumb ? 0 : (canvas._previewTicket = ++previewTicket);
  try {
    if (!previewRenderer) {
      previewRenderer = new THREE.WebGLRenderer({ canvas: document.createElement('canvas'), antialias: true, alpha: true });
      previewRenderer.outputColorSpace = THREE.SRGBColorSpace; previewRenderer.setClearColor(0x000000, 0);
    }
  } catch { return false; }
  const draw = (img) => {
    if (!thumb && ticket !== canvas._previewTicket) return;
    const W = canvas.width, H = canvas.height, k = 3, r = previewRenderer;
    r.setPixelRatio(1); r.setSize(W * k, H * k, false);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3328, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(60, -40, 90); scene.add(sun);
    const back = new THREE.DirectionalLight(0xb0c0ff, 0.7); back.position.set(-70, 50, 30); scene.add(back);
    const model = new PlayerModel(scene, color, skin, 0);
    model.shadow.visible = false;
    model.armR.rotation.set(-0.1, 0, 0); model.armL.rotation.set(0.1, 0, 0);
    model.root.rotation.z = -0.35; // turned a little, so it reads as 3D
    let tex = null;
    if (img) { tex = paintTexture(img); model.setPaintTexture(tex, skin); }
    model.root.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(30, W / H, 1, 1000); camera.up.set(0, 0, 1);
    camera.position.set(135, 0, 8); camera.lookAt(0, 0, 6);
    r.render(scene, camera);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.beginPath(); ctx.ellipse(W / 2, H - H / 16, W * 0.27, H * 0.047, 0, 0, Math.PI * 2); ctx.fill(); // blob shadow
    ctx.drawImage(r.domElement, 0, 0, W, H);
    model.setPaintTexture(null, null); if (tex) tex.dispose(); model.dispose(); r.renderLists.dispose();
    if (opts.done) opts.done();
  };
  const saved = thumb ? (opts.data ? { d: opts.data } : null) : loadPaint(skin);
  if (saved) { const im = new Image(); im.onload = () => draw(im); im.onerror = () => draw(null); im.src = saved.d; }
  else draw(null);
  return true;
}
