import * as THREE from '../vendor/three/three.module.min.js';
import { DEFAULT_TIME, describeTime, getTerrainHeight } from './config.js';
import { createEnvironment, createPaperTexture } from './environment.js';
import { createMeadow } from './meadow.js';
import { createCharacters } from './characters.js?v=5';
import { createLandmarks } from './landmarks.js';
import { createSparkLayer } from './splat-layer.js';
import { createPlayer } from './player-controls.js';
import { createInteractions } from './interactions.js';
import { createAudio } from './audio.js';
import { createLetterOverlay } from './letter-overlay.js';
import { createCinematicTour } from './cinematic-tour.js?v=5';

const select = id => document.getElementById(id);

export function boot() {
  const world = select('world');
  const canvas = select('scene');
  const boundary = select('boundary');
  const touch = select('touch-controls');
  const crouchButton = select('touch-crouch');
  const begin = select('begin');
  const startupError = select('startup-error');
  const loadProgress = select('hero-load-progress');
  const reset = select('reset-view');
  const range = select('time-range');
  const clock = select('time-value');
  const timeName = select('time-name');
  const presets = [...world.querySelectorAll('[data-time]')];
  const notice = select('notice');
  const device = matchMedia('(pointer: coarse)');
  let playing = false;
  let noticeTimer;
  let time = DEFAULT_TIME;
  let contextLost = false;
  let animationId;
  let frameDuration = 0;
  let slowFrames = 0;

  function clearNotice() {
    clearTimeout(noticeTimer);
    notice.hidden = true;
  }

  function announce(message, milliseconds = 4100) {
    clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.hidden = false;
    noticeTimer = setTimeout(() => { notice.hidden = true; }, milliseconds);
  }

  const context = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' })
    || canvas.getContext('webgl2', { alpha: false });
  if (!context) throw new Error('webgl');
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: false, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const maxPixelRatio = Math.min(window.devicePixelRatio || 1, device.matches ? 1.35 : 1.65);
  let pixelRatio = maxPixelRatio;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(41, 1, .035, 245);
  scene.add(camera);
  const paper = createPaperTexture();
  const environment = createEnvironment(scene, paper);
  const meadow = createMeadow(scene, environment.uniforms);
  const characters = createCharacters(scene, paper, environment.uniforms, {
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
    maxTextureSize: renderer.capabilities.maxTextureSize,
    onProgress(ratio) {
      const percent = Math.floor(ratio * 100);
      loadProgress.value = percent;
      begin.firstChild.textContent = percent ? `正在铺开麦田 · ${percent}%` : '正在铺开麦田';
    },
    async prepare(hero, waitForIdle) {
      await renderer.compileAsync(hero, camera, scene);
      if (waitForIdle) await waitForIdle();
      if (context.isContextLost()) throw new Error('Hero shader warm-up interrupted');
      hero.traverse(node => {
        if (!node.isMesh) return;
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          if (material.map) renderer.initTexture(material.map);
        }
      });
      if (context.getError() !== context.NO_ERROR || context.isContextLost()) {
        throw new Error('Hero texture upload interrupted');
      }
    },
  });
  const landmarks = createLandmarks(scene, paper, environment.uniforms);
  const audio = createAudio();
  const audioGestures = new AbortController();
  let playedOpeningChime = false;
  let interaction;
  let tour;

  function wakeAudio() {
    if (contextLost) return;
    audio.setActive(true);
    void audio.enable().then(enabled => {
      if (!enabled) return;
      audioGestures.abort();
      if (!playedOpeningChime && !audio.muted) {
        playedOpeningChime = true;
        audio.chime();
      }
    });
  }

  function resize() {
    const width = Math.max(world.clientWidth, 1);
    const height = Math.max(world.clientHeight, 1);
    camera.aspect = width / height;
    camera.fov = Math.max(41, THREE.MathUtils.radToDeg(
      2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(14.7)) / camera.aspect),
    ));
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
  }

  function setTime(minutes, immediate = false) {
    time = Number(minutes);
    environment.setTime(time, immediate);
    const { clock: label, label: light } = describeTime(time);
    clock.value = label;
    timeName.textContent = light;
    range.value = String(time);
    range.setAttribute('aria-valuetext', `${label} ${light}`);
    range.style.setProperty('--progress', `${100 * (time - Number(range.min)) / (Number(range.max) - Number(range.min))}%`);
    for (const button of presets) {
      button.setAttribute('aria-current', String(Number(button.dataset.time) === time));
    }
  }

  function focusScene() {
    canvas.focus({ preventScroll: true });
  }
  canvas.tabIndex = -1;
  const player = createPlayer(camera, canvas, {
    canMove: () => playing && !interaction?.isOpen && !contextLost && !tour?.isPlaying,
    onBoundary: visible => { boundary.hidden = !visible; },
    onCrouch: active => {
      crouchButton.textContent = active ? '站起' : '蹲下';
      crouchButton.setAttribute('aria-pressed', String(active));
    },
  });
  const letterOverlay = createLetterOverlay(player, audio, paper.image);
  interaction = createInteractions(camera, player, audio, {
    isPlaying: () => playing && !tour?.isPlaying, getTime: () => time, setTime, focusScene, letterOverlay,
  });

  const splats = createSparkLayer(renderer, scene, getTerrainHeight);

  function enter(lock = true) {
    if (playing || !world.hasAttribute('data-ready')) return;
    playing = true;
    world.dataset.entered = '';
    select('intro').inert = true;
    touch.hidden = false;
    wakeAudio();
    focusScene();
    if (lock && !device.matches) player.requestLock();
  }

  tour = createCinematicTour(world, camera, player, letterOverlay, {
    getTime: () => time,
    setTime,
    onBegin: () => enter(false),
    onReturn: focusScene,
    onAspect: resize,
    canStart: () => !contextLost && !interaction.isOpen && !player.isMovingCamera,
    announce,
    clearNotice,
  });

  function showStartupFailure() {
    loadProgress.hidden = true;
    startupError.textContent = '小王子与小狐狸还在赶来的路上，请检查网络后重试。';
    startupError.hidden = false;
    begin.firstChild.textContent = '重新迎接小王子';
    begin.disabled = false;
  }

  begin.addEventListener('click', () => {
    if (world.hasAttribute('data-ready')) {
      enter();
    } else {
      begin.disabled = true;
      startupError.hidden = true;
      loadProgress.hidden = false;
      void revealWhenReady(characters.retry()).catch(showStartupFailure);
    }
  });
  for (const type of ['pointerdown', 'pointerup', 'keydown']) {
    window.addEventListener(type, wakeAudio, { once: true, capture: true, signal: audioGestures.signal });
  }
  window.addEventListener('keydown', event => {
    if (event.code !== 'KeyM' || event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [contenteditable]')) return;
    audio.setMuted(!audio.muted);
    if (!audio.muted) wakeAudio();
    announce(audio.muted ? '已静音（按 M 恢复）' : '环境音已恢复', 2000);
  });
  reset.addEventListener('click', () => {
    player.reset();
    if (playing) focusScene();
  });
  for (const button of touch.querySelectorAll('[data-move]')) {
    button.addEventListener('pointerdown', event => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      player.setTouch(button.dataset.move, true);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, () => player.setTouch(button.dataset.move, false));
    }
  }
  crouchButton.addEventListener('click', () => player.toggleCrouch());
  range.addEventListener('input', () => setTime(range.value));
  for (const button of presets) {
    button.addEventListener('click', () => {
      setTime(button.dataset.time);
      if (playing) focusScene();
    });
  }

  const start = performance.now();
  let previous = start;
  function draw(now) {
    const frameTime = Math.min(.12, Math.max(0, (now - previous) / 1000));
    const dt = Math.min(.065, frameTime);
    const elapsed = (now - start) / 1000;
    previous = now;
    if (tour.isPlaying) {
      tour.step(now);
    } else {
      const footstep = player.step(dt, now, letterOverlay.isActive);
      if (footstep) audio.step(footstep);
    }
    environment.update(frameTime, elapsed, camera);
    audio.setWind(environment.wind);
    meadow.update(camera.position, environment.wind);
    characters.update(elapsed, environment.wind, camera.position);
    landmarks.update(elapsed, environment.nightMix, environment.uniforms.uSunDirection.value);
    interaction.update();
    splats.update(elapsed, environment.nightMix, environment.wind, camera);
    if (contextLost) return;
    try {
      renderer.render(scene, camera);
    } catch (error) {
      if (!splats.isActive) throw error;
      splats.useFallback();
      renderer.render(scene, camera);
    }

    if (elapsed > 1.5 && frameTime > 0) {
      frameDuration = frameDuration * .96 + frameTime * .04;
      slowFrames = frameDuration > .039 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      if (slowFrames > 55 && pixelRatio > .76) {
        pixelRatio = Math.max(.76, pixelRatio * .88);
        slowFrames = 0;
        resize();
      }
    }
  }

  function frame(now) {
    draw(now);
    if (!contextLost) animationId = requestAnimationFrame(frame);
  }

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    contextLost = true;
    cancelAnimationFrame(animationId);
    tour.stop();
    player.releaseLock();
    audio.setActive(false);
    announce('图形设备暂时失去连接，正在等待恢复。', 7000);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    splats.useFallback();
    contextLost = false;
    previous = performance.now();
    audio.setActive(true);
    if (world.hasAttribute('data-ready')) animationId = requestAnimationFrame(frame);
  });

  async function revealWhenReady(attempt) {
    if (!await attempt) {
      showStartupFailure();
      return;
    }
    if (contextLost) {
      await new Promise(resolve => canvas.addEventListener('webglcontextrestored', resolve, { once: true }));
    }
    previous = performance.now();
    draw(previous);
    world.dataset.ready = '';
    loadProgress.hidden = true;
    begin.firstChild.textContent = '进入麦田漫步';
    begin.disabled = false;
    range.disabled = false;
    for (const button of presets) button.disabled = false;
    tour.setHeroesReady();
    animationId = requestAnimationFrame(frame);
    void splats.start(camera);
    void characters.startUpgrade(tour.whenIdle);
  }

  setTime(DEFAULT_TIME);
  resize();
  window.addEventListener('resize', resize);
  return revealWhenReady(characters.ready);
}
