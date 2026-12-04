import { CatmullRomCurve3, MathUtils, Vector3 } from '../vendor/three/three.module.min.js';
import { DEFAULT_TIME, LIGHTING, getTerrainHeight } from './config.js?v=9';

const DURATION = 50;
const NIGHT_TIME = LIGHTING[2].minutes;
const CAPTURE_HINT = '可直接用 Win+Alt+R 或 OBS 配合「播放巡游」录制。';
const FRAME_SIZES = { wide: [16, 9], vertical: [9, 16] };
const FILE_NAME = 'little-prince-world-tour.webm';

// Each key stores seconds, x, height above the terrain, and z.
const CAMERA_KEYS = [
  [0, .05, .78, 3.45], [7, .02, .58, 2.15],
  [10, 2.1, .92, 1.2], [12.7, 2.25, .88, -1.55], [15, .85, .82, -2.15],
  [17.65, 3.85, 1.38, -3.35], [19.60, 6.4, 1.25, -4.4],
  [21.0, 7.2, 1.05, -5.0], [22.65, 9.4, 1.02, -4.9],
  [24.45, 3.4, 1.95, -4.05], [26.15, -5.2, 2.1, -6.2], [27.85, -8.8, 1.45, -7.8],
  [30.0, -5.8, 2.13, -6.35], [31.3, -2.45, 1.88, -1.65],
  [33, 1.6, 1.08, 2.35], [35, 1.62, 1.08, 2.36], [40.2, 1.61, 1.08, 2.35],
  [42.5, .02, .62, 2.45], [50, .08, .86, 3.85],
];

const GAZE_KEYS = [
  [0, 0, .54, -2], [7, 0, .54, -2], [9.25, 0, .46, .05], [14.8, 0, .46, .05],
  [15.85, 4.6, .89, .25], [17.8, 8.5, .92, -6.5], [22.65, 8.5, .92, -6.5],
  [24.5, -6.0, .72, -9.9], [27.25, -12, .60, -10],
  [28.35, -10.0, 3.7, -27], [29.6, 12.5, 8.1, -35], [30.3, 12.5, 8.1, -35],
  [31.45, 7.55, 2.3, -3.3], [32.65, 2.65, .55, 1.35],
  [39.9, 2.65, .55, 1.35], [42.35, 0, .54, -2], [50, 0, .54, -2],
];

function timelinePath(keys) {
  const times = keys.map(([time]) => time);
  const path = new CatmullRomCurve3(keys.map(([, x, height, z]) => new Vector3(x, height, z)));
  const last = times.length - 1;
  const rates = times.map((_, index) => (
    index === 0 || index === last ? 0 : 2 / (times[index + 1] - times[index - 1])
  ));

  return (time, target) => {
    const next = times.findIndex(key => time < key);
    if (next === -1) {
      path.getPoint(1, target);
    } else {
      const interval = times[next] - times[next - 1];
      const t = (time - times[next - 1]) / interval;
      const t2 = t * t;
      // Match the time derivative on both sides of each curve control point.
      const progress = t2 * (3 - 2 * t)
        + t * (1 - t) ** 2 * rates[next - 1] * interval
        - t2 * (1 - t) * rates[next] * interval;
      path.getPoint((next - 1 + progress) / last, target);
    }
    target.y += getTerrainHeight(target.x, target.z);
    return target;
  };
}

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

async function cropCapture(source, world, aspect) {
  const dimensions = FRAME_SIZES[aspect];
  if (!dimensions) return { stream: source, release() {} };

  const player = document.createElement('video');
  player.muted = true;
  player.playsInline = true;
  player.srcObject = new MediaStream(source.getVideoTracks());
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  let cropped;
  let callback;
  const frameCallbacks = typeof player.requestVideoFrameCallback === 'function';
  const release = () => {
    if (frameCallbacks && callback !== undefined) player.cancelVideoFrameCallback(callback);
    else cancelAnimationFrame(callback);
    player.pause();
    player.srcObject = null;
    stopTracks(cropped);
  };

  try {
    await player.play();
    const bounds = world.getBoundingClientRect();
    const units = Math.max(2, 2 * Math.floor(Math.min(
      player.videoWidth * bounds.width / innerWidth / dimensions[0],
      player.videoHeight * bounds.height / innerHeight / dimensions[1],
    ) / 2));
    canvas.width = units * dimensions[0];
    canvas.height = units * dimensions[1];
    function frame() {
      const frameBounds = world.getBoundingClientRect();
      const xScale = player.videoWidth / innerWidth;
      const yScale = player.videoHeight / innerHeight;
      context.drawImage(player, frameBounds.x * xScale, frameBounds.y * yScale,
        frameBounds.width * xScale, frameBounds.height * yScale, 0, 0, canvas.width, canvas.height);
      callback = frameCallbacks ? player.requestVideoFrameCallback(frame) : requestAnimationFrame(frame);
    }
    frame();
    cropped = canvas.captureStream(60);
    return { stream: new MediaStream([...cropped.getVideoTracks(), ...source.getAudioTracks()]), release };
  } catch (error) {
    release();
    throw error;
  }
}

function downloadVideo(chunks, mime) {
  const url = URL.createObjectURL(new Blob(chunks, { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = FILE_NAME;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function prepareRecorder(capture, output, onInterrupted) {
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mime) throw new Error(CAPTURE_HINT);
  const recorder = new MediaRecorder(output.stream, { mimeType: mime, videoBitsPerSecond: 7000000 });
  const chunks = [];
  let done = false;
  let save = false;
  function release() {
    output.release();
    stopTracks(capture);
  }
  function interrupt() {
    if (!done) onInterrupted();
  }
  recorder.addEventListener('dataavailable', event => {
    if (event.data.size) chunks.push(event.data);
  });
  recorder.addEventListener('stop', () => {
    release();
    if (save) {
      if (chunks.length) downloadVideo(chunks, recorder.mimeType || mime);
      else onInterrupted();
    } else {
      interrupt();
    }
  }, { once: true });
  recorder.addEventListener('error', interrupt, { once: true });
  capture.getTracks().forEach(track => track.addEventListener('ended', interrupt, { once: true }));
  return {
    start() { recorder.start(1000); },
    stop(complete) {
      if (done) return;
      done = true;
      save = complete;
      if (recorder.state === 'inactive') release();
      else recorder.stop();
    },
  };
}

export function createCinematicTour(world, camera, player, letterOverlay, {
  getTime, setTime, onBegin, onReturn, onAspect, canStart, announce, clearNotice,
}) {
  const bar = document.getElementById('cinema-controls');
  const play = document.getElementById('cinema-play');
  const record = document.getElementById('cinema-record');
  const fade = document.getElementById('cinema-fade');
  const aspectButtons = [...bar.querySelectorAll('[data-cinema-aspect]')];
  const sampleCamera = timelinePath(CAMERA_KEYS);
  const sampleGaze = timelinePath(GAZE_KEYS);
  const focus = new Vector3();
  let enabled = new URLSearchParams(location.search).get('cinema') === '1';
  let aspect = 'full';
  let choosing = false;
  let waitingForHeroes = true;
  let run;
  const idleWaiters = [];

  function updateBar() {
    bar.hidden = !enabled || Boolean(run);
    const waiting = choosing || waitingForHeroes;
    play.disabled = record.disabled = waiting;
    for (const button of aspectButtons) button.disabled = choosing;
    bar.setAttribute('aria-busy', String(waiting));
  }

  function changeAspect(next) {
    aspect = next;
    if (next === 'full') delete world.dataset.cinemaAspect;
    else world.dataset.cinemaAspect = next;
    for (const button of aspectButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.cinemaAspect === next));
    }
    onAspect();
  }

  function finish(complete = false) {
    const previous = run;
    if (!previous) return;
    run = undefined;
    previous.recorder?.stop(complete);
    letterOverlay.dismiss();
    camera.position.copy(previous.position);
    camera.quaternion.copy(previous.orientation);
    setTime(previous.time, true);
    delete world.dataset.cinemaPlaying;
    fade.hidden = true;
    player.clearInput();
    updateBar();
    onReturn();
    for (const resolve of idleWaiters.splice(0)) resolve();
  }

  function applyPose(time) {
    sampleCamera(time, camera.position);
    camera.lookAt(sampleGaze(time, focus));
  }

  function start(recorder) {
    run = {
      position: camera.position.clone(), orientation: camera.quaternion.clone(), time: getTime(),
      recorder, paintFirst: true, started: undefined, letterOpened: false, letterClosed: false, endPainted: false,
    };
    onBegin();
    player.clearInput();
    player.releaseLock();
    clearNotice();
    world.dataset.cinemaPlaying = '';
    fade.style.opacity = '0';
    fade.hidden = false;
    updateBar();
    setTime(DEFAULT_TIME, true);
    applyPose(0);
  }

  async function recordTour() {
    if (run || choosing || waitingForHeroes || !canStart()) return;
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
      announce(CAPTURE_HINT, 6400);
      return;
    }
    choosing = true;
    updateBar();
    const media = navigator.mediaDevices;
    let handle;
    let capture;
    let output;

    try {
      // The handle helps reject a different tab when the browser exposes its identity.
      if (media.setCaptureHandleConfig && crypto.randomUUID) {
        try {
          handle = crypto.randomUUID();
          media.setCaptureHandleConfig({ handle, permittedOrigins: [location.origin] });
        } catch {
          handle = undefined;
        }
      }
      capture = await media.getDisplayMedia({
        video: { frameRate: 60, displaySurface: 'browser' },
        audio: true, preferCurrentTab: true, selfBrowserSurface: 'include',
        surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude',
      });
      const [video] = capture.getVideoTracks();
      const surface = video?.getSettings().displaySurface;
      if (!video || (surface && surface !== 'browser')
        || (handle && video.getCaptureHandle && video.getCaptureHandle()?.handle !== handle)
        || !capture.getAudioTracks().length) {
        throw new Error(`请选择此标签页并共享标签页音频。${CAPTURE_HINT}`);
      }
      output = await cropCapture(capture, world, aspect);
      if (!canStart() || video.readyState !== 'live') throw new Error(CAPTURE_HINT);
      const recorder = prepareRecorder(capture, output, () => {
        if (run?.recorder === recorder) finish();
        if (!run) announce(CAPTURE_HINT, 6400);
      });
      start(recorder);
    } catch (error) {
      output?.release();
      stopTracks(capture);
      announce(error?.message?.includes(CAPTURE_HINT) ? error.message : CAPTURE_HINT, 6400);
    } finally {
      choosing = false;
      updateBar();
    }
  }

  function step(now) {
    if (run.paintFirst) {
      run.paintFirst = false;
      return;
    }
    if (run.started === undefined) {
      run.started = now;
      try {
        run.recorder?.start();
      } catch {
        finish();
        announce(CAPTURE_HINT, 6400);
        return;
      }
    }
    if (run.endPainted) {
      finish(true);
      return;
    }
    const elapsed = Math.min(DURATION, Math.max(0, (now - run.started) / 1000));
    applyPose(elapsed);
    if (elapsed >= 23 && elapsed <= 31) {
      setTime(MathUtils.lerp(DEFAULT_TIME, NIGHT_TIME, MathUtils.smootherstep(elapsed, 23, 29)), true);
    } else if (elapsed > 31 && getTime() !== NIGHT_TIME) {
      setTime(NIGHT_TIME, true);
    }
    if (elapsed >= 33 && elapsed < 41.5 && !run.letterOpened) {
      run.letterOpened = true;
      letterOverlay.open(undefined, { cinematic: true });
    }
    if (elapsed >= 35 && elapsed <= 41.5) {
      letterOverlay.scrollTo(MathUtils.clamp((elapsed - 35) / 6.2, 0, 1));
    }
    if (elapsed >= 41.5 && run.letterOpened && !run.letterClosed) {
      run.letterClosed = true;
      letterOverlay.close();
    }
    if (elapsed >= 42.5 && letterOverlay.isActive) letterOverlay.dismiss();
    fade.style.opacity = String(MathUtils.smootherstep(elapsed, 48.5, DURATION));
    if (elapsed >= DURATION) run.endPainted = true;
  }

  play.addEventListener('click', () => { if (!play.disabled && !run && canStart()) start(); });
  record.addEventListener('click', recordTour);
  for (const button of aspectButtons) {
    button.addEventListener('click', () => changeAspect(button.dataset.cinemaAspect));
  }
  window.addEventListener('keydown', event => {
    if (event.code === 'Escape' && run) {
      event.preventDefault();
      event.stopImmediatePropagation();
      finish();
      return;
    }
    if (event.code !== 'KeyV' || !event.shiftKey || event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
    if (run || choosing || !canStart()) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, [contenteditable]')) return;
    event.preventDefault();
    enabled = !enabled;
    player.releaseLock();
    if (!enabled && aspect !== 'full') changeAspect('full');
    updateBar();
  }, { capture: true });
  window.addEventListener('pagehide', () => run?.recorder?.stop(false));
  updateBar();

  return {
    step,
    stop: finish,
    setHeroesReady() {
      waitingForHeroes = false;
      updateBar();
    },
    whenIdle() {
      return run ? new Promise(resolve => idleWaiters.push(resolve)) : Promise.resolve();
    },
    get isPlaying() { return Boolean(run); },
  };
}
