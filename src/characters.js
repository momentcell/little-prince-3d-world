import * as THREE from '../vendor/three/three.module.min.js';
import { LANDMARKS, groundPosition } from './config.js?v=9';
import { addContactShadow } from './environment.js?v=9';
import {
  HERO_MODELS, canUpgradeTo8K, estimateHeroBytes, getRequestedQuality,
  harmonizeHeroMaterials, loadHeroModel, mountModelDebug,
} from './character-models.js?v=9';

function createScarf(parent, environment) {
  const positions = [];
  const uv = [];
  const edges = [];
  const indices = [];
  const stops = [
    [0, .592, .508, .080], [.16, .562, .421, .089], [.33, .499, .352, .115],
    [.51, .494, .318, .119], [.71, .564, .377, .108], [.88, .592, .399, .077],
    [1, .547, .363, .039],
  ];
  function contour(t) {
    const index = stops.findIndex((stop, i) => i > 0 && stop[0] >= t);
    const a = stops[Math.max(0, index - 1)];
    const b = stops[index === -1 ? stops.length - 1 : index];
    const blend = THREE.MathUtils.smoothstep(t, a[0], b[0]);
    return [
      THREE.MathUtils.lerp(a[1], b[1], blend),
      THREE.MathUtils.lerp(a[2], b[2], blend),
      THREE.MathUtils.lerp(a[3], b[3], blend),
    ];
  }
  function ribbon(from, to, branch) {
    const start = edges.length;
    const segments = 24;
    const across = 7;
    for (let row = 0; row <= segments; row++) {
      const t = THREE.MathUtils.lerp(from, to, row / segments);
      const [upper, lower, depth] = contour(t);
      const notch = THREE.MathUtils.smoothstep(t, .70, .97);
      const join = 1 - THREE.MathUtils.smoothstep(t, 0, .12);
      for (let column = 0; column <= across; column++) {
        const v = column / across;
        const half = branch > 0 ? .5 + .5 * v : .5 * v;
        const full = branch ? half : v;
        const seam = branch > 0 ? 1 - v : v;
        const fork = branch * notch * seam ** 1.45 * (upper - lower) * .49;
        const wave = Math.sin(full * Math.PI * 3 + t * 7) * .015 * Math.sin(full * Math.PI);
        const centerlineY = THREE.MathUtils.lerp(lower, upper, full);
        const taper = join * ((upper + lower) * .5 - centerlineY) * .30;
        positions.push(.122 + t * .91 - .047 * join, centerlineY + fork + taper, depth + wave - .018 * join);
        uv.push(t, full);
        const hemDistance = branch ? Math.min(branch > 0 ? 1 - v : v, seam + 1 - notch) : Math.min(v, 1 - v);
        edges.push(Math.min(hemDistance, (1 - t) * 1.7));
        if (!row || !column) continue;
        const d = start + row * (across + 1) + column;
        const b = d - (across + 1);
        indices.push(b - 1, b, d - 1, b, d, d - 1);
      }
    }
  }
  ribbon(0, .70, 0);
  ribbon(.70, .99, 1);
  ribbon(.70, 1, -1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('aHem', new THREE.Float32BufferAttribute(edges, 1));
  geometry.setIndex(indices);
  const time = { value: 0 };
  const wind = { value: 1 };
  const baseTint = new THREE.Color(0xc2782d);
  const collarTint = new THREE.Color(0xa36325);
  const collarHem = collarTint.clone().multiplyScalar(.55);
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: time, uWind: wind, uNight: environment.uNight,
      uPaper: environment.uPaper, uSunDirection: environment.uSunDirection,
      uClothTint: { value: baseTint }, uCollarTint: { value: collarTint }, uCollarHem: { value: collarHem },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWind;
      attribute float aHem;
      varying float vHem;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vec3 p = position;
        float flex = pow(uv.x,1.26)*uWind;
        float wave = uv.x*8.2 - uTime*2.65;
        p.y += flex*(sin(wave)*.058 + cos(wave*1.19+uv.y*2.5)*.042);
        p.z += flex*(sin(wave+uv.y*1.12)*.089 + .022*sin(uv.x*22.0-uTime*3.11));
        p.x -= flex*.032*(1.0+sin(wave));
        vUv = uv;
        vHem = aHem;
        vWorld = (modelMatrix*vec4(p,1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld,1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPaper;
      uniform vec3 uSunDirection;
      uniform float uNight;
      uniform vec3 uClothTint;
      uniform vec3 uCollarTint;
      uniform vec3 uCollarHem;
      varying float vHem;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        float fiber = texture2D(uPaper,vUv*vec2(3.5,1.35)).r;
        float weave = .78 + .24*fiber + .044*sin(122.0*vUv.y+17.0*vUv.x);
        float edge = smoothstep(.004,.077,vHem);
        float trans = smoothstep(.07,.9,vUv.x);
        trans *= .31+.69*max(0.0,dot(normalize(vWorld-cameraPosition),uSunDirection));
        float pleat = .80+.20*sin(vUv.y*17.0 + sin(7.4*vUv.x)*1.45);
        float awayFromCollar = smoothstep(0.0,.25,vUv.x);
        vec3 fabric = mix(uCollarTint,uClothTint,awayFromCollar);
        vec3 amber = mix(fabric,vec3(1.0,.54,.122),trans*.96);
        vec3 hemTint = mix(uCollarHem,vec3(.122,.036,.012),awayFromCollar);
        vec3 col = mix(hemTint, amber * weave * pleat, edge);
        col += .015*vec3(1.0,.66,.31)*smoothstep(.024,.035,vHem)*(1.0-smoothstep(.039,.067,vHem));
        col = mix(col, col*vec3(.35,.31,.39)+vec3(.027,.035,.059),uNight);
        gl_FragColor = vec4(col,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const cloth = new THREE.Mesh(geometry, material);
  cloth.name = '风动围巾';
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += .11;
  parent.add(cloth);
  return (elapsed, strength) => {
    time.value = elapsed;
    wind.value = strength;
  };
}

const heroNames = { prince: '小王子', fox: '小狐狸' };
const heroIds = Object.keys(heroNames);

function releaseCharacter(root, paper) {
  root.removeFromParent();
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const bitmaps = new Set();
  root.traverse(node => {
    if (!node.isMesh) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value?.isTexture && value !== paper) textures.add(value);
      }
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) {
    texture.dispose();
    if (typeof texture.image?.close === 'function') bitmaps.add(texture.image);
  }
  for (const bitmap of bitmaps) bitmap.close();
}

export function createCharacters(scene, texture, environment, {
  maxAnisotropy, maxTextureSize, onProgress = () => {}, prepare, onMount,
}) {
  const firstTier = getRequestedQuality() === '8k' && canUpgradeTo8K(maxTextureSize) ? '8k' : '2k';
  const calibration = {
    prince: { ...HERO_MODELS.prince, offset: [...HERO_MODELS.prince.offset], scarfAnchor: [...HERO_MODELS.prince.scarfAnchor] },
    fox: { ...HERO_MODELS.fox, offset: [...HERO_MODELS.fox.offset] },
  };
  const actors = {};
  const motion = {
    uHeroTime: { value: 0 },
    uHeroWind: { value: 1 },
    uHeroLook: { value: 0 },
  };
  let attempt;
  let failed = false;
  let upgradeAllowed = false;
  let upgrade;

  addContactShadow(scene, .42, .12, 1.01, .81, .53);
  addContactShadow(scene, -.28, .26, 1.07, .78, .51);

  function poseScarf(scarf) {
    const { scarfAnchor, scarfYaw, scarfScale } = calibration.prince;
    const neckHeight = (scarfAnchor[1] + .55 * scarfScale) / .88;
    const breathWeight = THREE.MathUtils.smoothstep(neckHeight, .18, .50)
      * (1 - THREE.MathUtils.smoothstep(neckHeight, .66, .90));
    scarf.position.fromArray(scarfAnchor);
    scarf.position.y += Math.sin(motion.uHeroTime.value * 1.37) * .0042 * breathWeight;
    scarf.rotation.y = scarfYaw;
    scarf.scale.setScalar(scarfScale);
  }

  function calibrate(id, actor = actors[id]) {
    if (!actor) return;
    const config = calibration[id];
    const place = LANDMARKS[id];
    const [dx, dy, dz] = config.offset;
    actor.slot.position.copy(groundPosition(place.x + dx, place.z + dz, dy + config.groundSink));
    actor.slot.rotation.y = config.yawOffset;
    actor.slot.scale.setScalar(config.scale);
    if (actor.scarf) poseScarf(actor.scarf);
  }

  const showDebugTier = mountModelDebug(calibration, firstTier, calibrate);

  function showTier(tier) {
    window.__HERO_TIER = tier;
    showDebugTier?.(tier);
  }

  async function buildHero(id, tier, loadOptions, waitForIdle) {
    const actor = { slot: new THREE.Group() };
    actor.slot.name = heroNames[id];
    actor.slot.userData.heroTier = tier;
    const config = calibration[id];
    try {
      const model = await loadHeroModel(config, tier, loadOptions);
      actor.slot.add(model);
      harmonizeHeroMaterials(model, id, config, texture, environment, motion, maxAnisotropy);
      if (id === 'prince' && !actors.prince) {
        actor.scarf = new THREE.Group();
        actor.scarf.name = '围巾挂点';
        actor.waveScarf = createScarf(actor.scarf, environment);
        actor.slot.add(actor.scarf);
      }
      calibrate(id, actor);
      if (waitForIdle) await waitForIdle();
      await prepare?.(actor.slot, waitForIdle);
      return actor;
    } catch {
      releaseCharacter(actor.slot, texture);
      return null;
    }
  }

  function attachHero(id, actor) {
    const previous = actors[id];
    if (previous?.scarf) {
      actor.scarf = previous.scarf;
      actor.waveScarf = previous.waveScarf;
      actor.slot.add(actor.scarf);
    }
    calibrate(id, actor);
    actors[id] = actor;
    scene.add(actor.slot);
    if (previous) releaseCharacter(previous.slot, texture);
    onMount?.();
  }

  async function loadInitialPair() {
    const progress = Object.fromEntries(heroIds.map(id => [
      id, { loaded: 0, total: estimateHeroBytes(calibration[id], firstTier) },
    ]));
    const load = id => buildHero(id, firstTier, {
      onProgress(loaded, total) {
        progress[id] = { loaded, total };
        let downloaded = 0;
        let expected = 0;
        for (const item of Object.values(progress)) {
          downloaded += Math.min(item.loaded, item.total);
          expected += item.total;
        }
        onProgress(downloaded / expected);
      },
    });

    let models;
    if (firstTier === '8k') {
      const prince = await load('prince');
      models = [prince, prince && await load('fox')];
    } else {
      models = await Promise.all(heroIds.map(load));
    }
    if (models.some(actor => !actor)) {
      for (const actor of models) if (actor) releaseCharacter(actor.slot, texture);
      failed = true;
      window.__HERO_UPGRADE_DONE = true;
      return false;
    }

    heroIds.forEach((id, index) => attachHero(id, models[index]));
    showTier(firstTier);
    window.__HERO_READY = true;
    upgradeAllowed = firstTier === '2k' && canUpgradeTo8K(maxTextureSize);
    window.__HERO_UPGRADE_DONE = !upgradeAllowed;
    return true;
  }

  function beginLoading() {
    failed = false;
    window.__HERO_READY = false;
    window.__HERO_TIER = undefined;
    window.__HERO_UPGRADE_DONE = false;
    onProgress(0);
    attempt = loadInitialPair();
    return attempt;
  }

  async function upgradePair(waitForIdle) {
    try {
      // The first 2K frame and its controls can paint before requesting the large files.
      await new Promise(resolve => requestAnimationFrame(resolve));
      for (const id of heroIds) {
        await waitForIdle();
        if (!canUpgradeTo8K(maxTextureSize)) break;
        const actor = await buildHero(id, '8k', { timeoutMs: 120000, retries: 1 }, waitForIdle);
        if (!actor) continue;
        await waitForIdle();
        attachHero(id, actor);
      }
      if (heroIds.every(id => actors[id].slot.userData.heroTier === '8k')) showTier('8k');
    } finally {
      window.__HERO_UPGRADE_DONE = true;
    }
  }

  beginLoading();
  return {
    get ready() { return attempt; },
    retry() { return failed ? beginLoading() : attempt; },
    startUpgrade(waitForIdle) {
      if (upgradeAllowed) upgrade ??= upgradePair(waitForIdle);
      return upgrade;
    },
    update(elapsed, wind, position) {
      const dt = Math.min(.12, Math.max(0, elapsed - motion.uHeroTime.value));
      motion.uHeroTime.value = elapsed;
      motion.uHeroWind.value = wind;
      const { prince, fox } = actors;
      if (prince) {
        poseScarf(prince.scarf);
        prince.waveScarf(elapsed, wind);
      }
      if (fox) {
        const dx = position.x - fox.slot.position.x;
        const dz = position.z - fox.slot.position.z;
        const yaw = calibration.fox.yawOffset;
        const localX = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const near = 1 - THREE.MathUtils.smoothstep(Math.hypot(dx, dz), .7, 4.9);
        const tilt = -Math.tanh(localX / .98) * .14 * near;
        motion.uHeroLook.value = THREE.MathUtils.damp(motion.uHeroLook.value, tilt, 6, dt);
      }
    },
  };
}
