import * as THREE from '../vendor/three/three.module.min.js';
import { PointerLockControls } from '../vendor/three/addons/controls/PointerLockControls.js';
import { CLASSIC_VIEW, LANDMARKS, SUNSET_POSITION, WALK_RADIUS, getTerrainHeight, groundPosition } from './config.js?v=9';

const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'ShiftLeft', 'ShiftRight', 'Space', 'KeyC', 'KeyR',
]);
const obstacles = Object.values(LANDMARKS).filter(landmark => landmark.radius);
const looks = '(any-pointer: fine)';

export function createPlayer(camera, canvas, { canMove, onBoundary, onCrouch }) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = new PointerLockControls(camera);
  // A denied request leaves drag-look available in embedded browsers.
  pointer._onPointerlockError = () => {};
  pointer.connect(canvas);
  pointer.minPolarAngle = .17;
  pointer.maxPolarAngle = Math.PI - .17;
  pointer.pointerSpeed = .94;

  const home = groundPosition(CLASSIC_VIEW.x, CLASSIC_VIEW.z, CLASSIC_VIEW.eye);
  const target = groundPosition(CLASSIC_VIEW.lookX, CLASSIC_VIEW.lookZ, CLASSIC_VIEW.lookEye);
  camera.position.copy(home);
  camera.lookAt(target);
  const homeRotation = camera.quaternion.clone();
  const keys = new Set();
  const touchKeys = new Set();
  const velocity = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const look = new THREE.Euler(0, 0, 0, 'YXZ');
  const poseCamera = new THREE.PerspectiveCamera();
  let transition;
  let drag;
  let dragDistance = 0;
  let stance = 'classic';
  let crouched = false;
  let eyeHeight = CLASSIC_VIEW.eye;
  let jumpHeight = 0;
  let jumpSpeed = 0;
  let stepPhase = 0;
  let stepDistance = 0;

  function releaseLock() {
    if (document.pointerLockElement === canvas) pointer.unlock();
  }

  function requestLock() {
    if (!canMove() || !matchMedia(looks).matches || document.pointerLockElement) return;
    // A drag starts on the canvas as well, so request capture on release of a click only.
    if (typeof canvas.requestPointerLock !== 'function') return;
    try {
      const pending = canvas.requestPointerLock();
      pending?.catch(() => {});
    } catch {
      // Drag-look stays enabled.
    }
  }

  function clearInput() {
    keys.clear();
    touchKeys.clear();
    drag = undefined;
    velocity.set(0, 0, 0);
  }

  function setCrouch(value) {
    if (crouched === value) return;
    crouched = value;
    onCrouch(crouched);
  }

  function toggleCrouch() {
    if (!canMove()) return;
    transition = undefined;
    stance = 'walk';
    setCrouch(!crouched);
  }

  function travelTo(position, rotation, eye, kind, duration) {
    velocity.set(0, 0, 0);
    jumpHeight = jumpSpeed = 0;
    setCrouch(false);
    stance = kind;
    transition = {
      start: performance.now(), duration, from: camera.position.clone(),
      fromRotation: camera.quaternion.clone(), to: position, rotation, eye, kind,
    };
  }

  function reset() {
    clearInput();
    travelTo(home, homeRotation, CLASSIC_VIEW.eye, 'classic', 1200);
  }

  function sit() {
    clearInput();
    poseCamera.position.copy(groundPosition(-1.02, .69, .48));
    poseCamera.lookAt(groundPosition(.10, -3.0, .56));
    travelTo(poseCamera.position.clone(), poseCamera.quaternion.clone(), .48, 'sit', 980);
  }

  function sitForSunset() {
    clearInput();
    const vertical = camera.aspect < 1.05;
    const seat = groundPosition(vertical ? -1.62 : -2.55, vertical ? 5.07 : 3.72, .48);
    const actors = groundPosition(.02, .06, .77).sub(seat).normalize();
    const dusk = SUNSET_POSITION.clone().sub(seat).normalize();
    poseCamera.position.copy(seat);
    poseCamera.lookAt(actors.lerp(dusk, .46).add(seat));
    travelTo(seat, poseCamera.quaternion.clone(), .48, 'sit', 1320);
  }

  function stand() {
    if (stance !== 'sit') return;
    transition = undefined;
    stance = 'walk';
  }

  function pressed(...codes) {
    return codes.some(code => keys.has(code) || touchKeys.has(code));
  }

  function handleKey(event) {
    if (!canMove() || !movementKeys.has(event.code) || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable]')) return;
    if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    if (event.code === 'KeyR') {
      if (!event.repeat) reset();
      return;
    }
    if (event.code === 'KeyC') {
      if (!event.repeat) toggleCrouch();
      return;
    }
    if (event.code === 'Space') {
      if (!event.repeat && !transition && !jumpHeight && !jumpSpeed && !crouched) {
        stance = 'walk';
        jumpSpeed = 3.05;
      }
      return;
    }
    keys.add(event.code);
  }

  window.addEventListener('keydown', handleKey);
  window.addEventListener('keyup', event => keys.delete(event.code));
  window.addEventListener('blur', clearInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearInput(); });
  canvas.addEventListener('pointerdown', event => {
    if (!canMove() || pointer.isLocked || drag || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    dragDistance = 0;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId || !canMove()) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    dragDistance += Math.hypot(dx, dy);
    if (!transition && dragDistance >= 2) {
      look.setFromQuaternion(camera.quaternion);
      look.y -= dx * .0034;
      look.x = THREE.MathUtils.clamp(look.x - dy * .0034, -1.40, 1.40);
      camera.quaternion.setFromEuler(look);
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    drag = undefined;
    if (dragDistance < 5 && event.pointerType === 'mouse') requestLock();
  });
  canvas.addEventListener('lostpointercapture', event => {
    if (drag?.id === event.pointerId) drag = undefined;
  });

  function step(dt, now, paused = false) {
    const inputAllowed = canMove();
    pointer.enabled = inputAllowed && !transition;
    if (paused) {
      velocity.set(0, 0, 0);
      onBoundary(false);
      return 0;
    }
    const previousX = camera.position.x;
    const previousZ = camera.position.z;
    if (transition) {
      const ratio = THREE.MathUtils.clamp((now - transition.start) / transition.duration, 0, 1);
      const smooth = THREE.MathUtils.smootherstep(ratio, 0, 1);
      camera.position.lerpVectors(transition.from, transition.to, smooth);
      const ground = getTerrainHeight(camera.position.x, camera.position.z);
      const distance = transition.from.distanceTo(transition.to);
      camera.position.y = Math.max(camera.position.y,
        ground + transition.eye + Math.sin(Math.PI * ratio) * Math.min(3.1, distance * .12));
      camera.quaternion.slerpQuaternions(transition.fromRotation, transition.rotation, smooth);
      if (ratio >= 1) {
        camera.position.copy(transition.to);
        eyeHeight = transition.eye;
        stance = transition.kind;
        transition = undefined;
      }
      onBoundary(false);
      return 0;
    }

    const along = inputAllowed ? Number(pressed('KeyW', 'ArrowUp')) - Number(pressed('KeyS', 'ArrowDown')) : 0;
    const across = inputAllowed ? Number(pressed('KeyD', 'ArrowRight')) - Number(pressed('KeyA', 'ArrowLeft')) : 0;
    if (along || across) stance = 'walk';
    const sprint = pressed('ShiftLeft', 'ShiftRight');
    const speed = crouched ? 1.38 : sprint ? 5.15 : 2.90;
    pointer.getDirection(forward);
    forward.y = 0;
    forward.normalize();
    right.set(-forward.z, 0, forward.x);
    direction.copy(forward).multiplyScalar(along).addScaledVector(right, across).normalize();
    const radius = Math.hypot(previousX, previousZ);
    const easy = 1 - THREE.MathUtils.smoothstep(radius, WALK_RADIUS - 4.5, WALK_RADIUS);
    const outward = radius > 0 ? (previousX * direction.x + previousZ * direction.z) / radius : 0;
    direction.multiplyScalar(speed * (1 - Math.max(0, outward) * .70 * (1 - easy)));
    velocity.lerp(direction, 1 - Math.exp(-dt * 14));
    if (!along && !across && velocity.lengthSq() < .0025) velocity.set(0, 0, 0);

    const position = camera.position;
    if (velocity.lengthSq() > 0) {
      position.addScaledVector(velocity, dt);
      for (const obstacle of obstacles) {
        const dx = position.x - obstacle.x;
        const dz = position.z - obstacle.z;
        const distance = Math.hypot(dx, dz);
        const limit = obstacle.radius + .13;
        if (distance >= limit || distance === 0) continue;
        position.x = obstacle.x + dx * limit / distance;
        position.z = obstacle.z + dz * limit / distance;
      }
      const edge = Math.hypot(position.x, position.z);
      if (edge > WALK_RADIUS) {
        position.x *= WALK_RADIUS / edge;
        position.z *= WALK_RADIUS / edge;
      }
    }

    if (jumpSpeed || jumpHeight) {
      jumpSpeed -= dt * 9.5;
      jumpHeight = Math.max(0, jumpHeight + jumpSpeed * dt);
      if (jumpHeight === 0) jumpSpeed = 0;
    }

    const height = stance === 'classic' ? CLASSIC_VIEW.eye : stance === 'sit' ? .48 : crouched ? .49 : 1.57;
    eyeHeight = THREE.MathUtils.damp(eyeHeight, height, 9, dt);
    const traveled = Math.hypot(previousX - position.x, previousZ - position.z);
    stepDistance += jumpHeight ? 0 : traveled;
    stepPhase += traveled * (crouched ? 10.1 : 8);
    const bob = reducedMotion.matches
      ? 0
      : Math.abs(Math.sin(stepPhase)) * .025 * Math.min(1, traveled / Math.max(.001, dt) / 2);
    position.y = getTerrainHeight(position.x, position.z) + eyeHeight + jumpHeight + bob;
    onBoundary(Math.hypot(position.x, position.z) > WALK_RADIUS - 4 && inputAllowed);
    if (stepDistance > (sprint && !crouched ? 1.18 : .84)) {
      stepDistance = 0;
      return crouched ? .43 : sprint ? 1 : .68;
    }
    return 0;
  }

  return {
    step, reset, sit, sitForSunset, stand, clearInput, requestLock, releaseLock, toggleCrouch,
    setTouch(code, enabled) {
      if (enabled && canMove()) touchKeys.add(code);
      if (!enabled) touchKeys.delete(code);
    },
    get isSitting() { return stance === 'sit'; },
    get isMovingCamera() { return Boolean(transition); },
  };
}
