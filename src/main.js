import * as THREE from '../vendor/three/three.module.min.js';
import { DEFAULT_TIME, describeTime, getTerrainHeight } from './config.js?v=9';
import { createEnvironment, createPaperTexture } from './environment.js?v=9';
import { createRaytraceLook } from './raytrace-look.js?v=9';
import { createMeadow } from './meadow.js?v=9';
import { createPlantCulling } from './paper-plants.js?v=9';
import { createCharacters } from './characters.js?v=9';
import { canUpgradeTo8K, getRequestedQuality } from './character-models.js?v=9';
import { createLandmarks } from './landmarks.js?v=9';
import { createPropLoader } from './prop-models.js?v=9';
import { createSparkLayer } from './splat-layer.js?v=9';
import { createPlayer } from './player-controls.js?v=9';
import { createInteractions } from './interactions.js?v=9';
import { createAudio } from './audio.js?v=9';
import { createAtmosphere, savePostcard } from './atmosphere.js?v=9';
import { createLetterOverlay } from './letter-overlay.js?v=9';
import { createCinematicTour } from './cinematic-tour.js?v=9';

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
  const params = new URLSearchParams(location.search);
  const requestedLook = params.get('rt') !== '0' && (!device.matches || params.get('rt') === '1');
  let playing = false;
  let noticeTimer;
  let time = DEFAULT_TIME;
  let contextLost = false;
  let animationId;
  let qualityAfter = Infinity;
  let frameDuration = 0;
  let slowFrames = 0;
  let postcardRequested = false;
  let lastTimeInput = -Infinity;
  const timePointers = new Set();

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

  const antialias = !requestedLook;
  const context = canvas.getContext('webgl2', { alpha: false, antialias, powerPreference: 'high-performance' })
    || canvas.getContext('webgl2', { alpha: false, antialias });
  if (!context) throw new Error('webgl');
  const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: false, antialias });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const maxPixelRatio = Math.min(window.devicePixelRatio || 1, device.matches ? 1.35 : 1.15);
  let pixelRatio = maxPixelRatio;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(41, 1, .035, 245);
  scene.add(camera);
  const paper = createPaperTexture();
  const environment = createEnvironment(scene, paper);
  const look = createRaytraceLook(renderer, scene, camera, environment, requestedLook);
  async function prepareModel(root, waitForIdle) {
    if (context.isContextLost()) throw new Error('Texture upload interrupted');
    await look.compile(root);
    const maps = new Set();
    root.traverse(node => {
      if (!node.isMesh) return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (material.map) maps.add(material.map);
        if (material.normalMap) maps.add(material.normalMap);
      }
    });
    for (const map of maps) {
      if (waitForIdle) {
        await waitForIdle();
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      if (context.isContextLost()) throw new Error('Texture upload interrupted');
      if (map.image?.width > renderer.capabilities.maxTextureSize) throw new Error('Texture exceeds device limit');
      renderer.initTexture(map);
    }
    if (context.getError() !== context.NO_ERROR || context.isContextLost()) throw new Error('Texture upload interrupted');
  }

  const canUpgrade = () => canUpgradeTo8K(renderer.capabilities.maxTextureSize);
  const force8K = getRequestedQuality() === '8k' && canUpgrade();
  const waitForCinemaProps = force8K && params.get('cinema') === '1';
  const props = createPropLoader({ prefer8K: force8K, warmBase: !device.matches,
    prepare: prepareModel, invalidateShadows: look.invalidateShadows });
  const culling = createPlantCulling();
  const meadow = createMeadow(scene, environment.uniforms, props, device.matches, culling);
  const characters = createCharacters(scene, paper, environment.uniforms, {
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
    maxTextureSize: renderer.capabilities.maxTextureSize,
    onMount: look.invalidateShadows,
    onProgress(ratio) {
      const percent = Math.floor(ratio * 100);
      loadProgress.value = percent;
      begin.firstChild.textContent = percent ? `正在铺开麦田 · ${percent}%` : '正在铺开麦田';
    },
    async prepare(hero, waitForIdle) {
      hero.traverse(node => {
        if (node.isMesh) node.castShadow = node.receiveShadow = true;
      });
      await prepareModel(hero, waitForIdle);
    },
  });
  const landmarks = createLandmarks(scene, paper, environment.uniforms, props, meadow.uniforms, device.matches, culling);
  const audio = createAudio();
  const atmosphere = createAtmosphere(scene, audio, environment.uniforms.uHDR);
  const facing = new THREE.Vector3();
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
        audio.openingChime();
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
    look.resize();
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
    landmarks,
  });

  const splats = createSparkLayer(renderer, scene, getTerrainHeight, params.get('spark') === '1');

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
    if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [contenteditable]')) return;
    if (event.code === 'KeyP' && world.hasAttribute('data-ready') && !interaction.isOpen && !contextLost) {
      event.preventDefault();
      postcardRequested = true;
    }
    if (event.code !== 'KeyM') return;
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
  range.addEventListener('pointerdown', event => timePointers.add(event.pointerId));
  for (const event of ['pointerup', 'pointercancel']) {
    window.addEventListener(event, pointer => timePointers.delete(pointer.pointerId), { capture: true });
  }
  window.addEventListener('blur', () => timePointers.clear());
  range.addEventListener('input', () => {
    lastTimeInput = performance.now();
    setTime(range.value);
  });
  for (const button of presets) {
    button.addEventListener('click', () => {
      setTime(button.dataset.time);
      if (playing) focusScene();
    });
  }

  const start = performance.now();
  let previous = start;

  function governQuality(now, frameTime) {
    if (now < qualityAfter || frameTime <= 0) return;
    const coarse = device.matches;
    frameDuration = frameDuration ? THREE.MathUtils.lerp(frameDuration, frameTime, .07) : frameTime;
    slowFrames = frameDuration > (coarse ? .039 : .021) ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames < (coarse ? 55 : 25)) return;
    slowFrames = 0;
    if (!coarse && look.reducePostQuality()) return;
    const floor = coarse ? .76 : .85;
    if (pixelRatio > floor) {
      pixelRatio = Math.max(floor, pixelRatio * .90);
      resize();
    } else if (!coarse) {
      look.setPostEnabled(false);
    }
  }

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
    if (playing) audio.updateLandmarks(camera.position, camera.getWorldDirection(facing), elapsed, landmarks.lampLit);
    atmosphere.update(elapsed, environment.nightMix, camera);
    meadow.update(camera.position, environment.wind);
    characters.update(elapsed, environment.wind, camera.position);
    props.update(elapsed);
    landmarks.update(elapsed, environment.nightMix, environment.uniforms.uSunDirection.value, environment.wind);
    interaction.update();
    splats.update(elapsed, environment.nightMix, environment.wind, camera);
    culling.update(camera);
    if (contextLost) return;
    try {
      look.render();
    } catch (error) {
      if (!splats.isActive) throw error;
      splats.useFallback();
      look.render();
    }
    if (postcardRequested) {
      postcardRequested = false;
      savePostcard(canvas, () => announce('这张明信片没能保存，再按一次 P 试试。'));
    }

    governQuality(now, frameTime);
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
    qualityAfter = previous + 1200;
    frameDuration = slowFrames = 0;
    look.invalidateShadows();
    audio.setActive(true);
    if (world.hasAttribute('data-ready')) animationId = requestAnimationFrame(frame);
  });

  async function loadScenery() {
    const position = () => camera.position;
    await props.start(position, tour.whenIdle);
    await characters.startUpgrade(tour.whenIdle);
    if (look.active) {
      // Wait for the crossfades to dispose their placeholder materials before compiling the scene.
      await props.whenRevealed();
      await tour.whenIdle();
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (!contextLost) await look.compile(scene);
    }
    props.enableProximity(position, tour.whenIdle, canUpgrade);
    if (waitForCinemaProps) tour.setHeroesReady();
    void splats.start(camera);
  }

  async function revealWhenReady(attempt) {
    if (!await attempt) {
      showStartupFailure();
      return;
    }
    if (contextLost) {
      await new Promise(resolve => canvas.addEventListener('webglcontextrestored', resolve, { once: true }));
    }
    previous = performance.now();
    qualityAfter = previous + 1200;
    draw(previous);
    world.dataset.ready = '';
    loadProgress.hidden = true;
    begin.firstChild.textContent = '进入麦田漫步';
    begin.disabled = false;
    range.disabled = false;
    for (const button of presets) button.disabled = false;
    if (!waitForCinemaProps) tour.setHeroesReady();
    animationId = requestAnimationFrame(frame);
    void loadScenery();
  }

  setTime(DEFAULT_TIME);
  resize();
  look.start(() => !timePointers.size && performance.now() - lastTimeInput > 240 && !tour.isPlaying);
  window.addEventListener('resize', resize);
  return revealWhenReady(characters.ready);
}
