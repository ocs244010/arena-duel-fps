// Touch controls (phones/tablets): a virtual joystick for movement, a drag zone for looking (stands in for
// pointer-lock mouse look, which touch devices don't have), and hold-buttons for fire/jump/crouch/aim. All of it
// just feeds the same Input instance desktop mouse+keyboard drives - see the touch* methods on Input (input.js).
const $ = (id) => document.getElementById(id);

export function isTouchDevice() {
  return ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
}

// preventDefault() on a pointerdown suppresses the browser's synthetic compatibility mouse events (mousedown/
// mouseup/click) it would otherwise replay after a touch - without that, a tap here would also fire Input's own
// document-level mousedown listener (bound to Mouse0/'attack' by default) once requireLock is off for touch.
export function setupTouchControls(input, hud) {
  document.body.classList.add('touch');

  // --- movement joystick: drag from anywhere on the base, knob clamps to the ring, released -> snaps back to 0 ---
  const base = $('touch-move'), knob = $('touch-move-knob');
  const radius = 34; // px the knob can travel from centre (base is 104px across, see style.css)
  let moveId = null, baseRect = null;
  base.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (moveId !== null) return;
    moveId = e.pointerId; base.setPointerCapture(moveId);
    baseRect = base.getBoundingClientRect();
    updateMove(e);
  });
  base.addEventListener('pointermove', (e) => { if (e.pointerId === moveId) updateMove(e); });
  const endMove = (e) => { if (e.pointerId !== moveId) return; moveId = null; knob.style.transform = ''; input.touchMove(0, 0); };
  base.addEventListener('pointerup', endMove);
  base.addEventListener('pointercancel', endMove);
  function updateMove(e) {
    const cx = baseRect.left + baseRect.width / 2, cy = baseRect.top + baseRect.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const d = Math.hypot(dx, dy);
    if (d > radius) { dx = dx / d * radius; dy = dy / d * radius; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    input.touchMove(dx / radius, -dy / radius); // screen down (+dy) is "back", so forward is negated
  }

  // --- look: drag anywhere else on screen to turn the camera, exactly like mouse movementX/Y ---
  const look = $('touch-look');
  let lookId = null, lastX = 0, lastY = 0;
  look.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (lookId !== null) return;
    lookId = e.pointerId; look.setPointerCapture(lookId); lastX = e.clientX; lastY = e.clientY;
  });
  look.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    input.touchLook(e.clientX - lastX, e.clientY - lastY);
    lastX = e.clientX; lastY = e.clientY;
  });
  const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  look.addEventListener('pointerup', endLook);
  look.addEventListener('pointercancel', endLook);

  // --- hold buttons: fire / jump / crouch / aim ---
  const holdButton = (id, action) => {
    const el = $(id);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('down'); input.touchHold(action, true); });
    const release = () => { el.classList.remove('down'); input.touchHold(action, false); };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  };
  holdButton('touch-fire', 'attack');
  holdButton('touch-jump', 'jump');
  holdButton('touch-crouch', 'crouch');
  holdButton('touch-ads', 'zoom');

  // --- weapon taps: reuse the existing weapon-bar HUD rows (1 Handgun / 2 AK / 3 SR / 4 Knife) ---
  if (hud && hud.weaponRows) {
    for (const w in hud.weaponRows) {
      hud.weaponRows[w].el.addEventListener('pointerdown', (e) => { e.preventDefault(); input.touchWeapon(Number(w)); });
    }
  }

  // --- pause: there's no Esc key on a touch keyboard, and nothing ever drops pointer lock to trigger onEscape ---
  $('touch-pause').addEventListener('pointerdown', (e) => { e.preventDefault(); input.onEscape(); });
}
