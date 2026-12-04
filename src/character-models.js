import { Color, MeshStandardMaterial, SRGBColorSpace } from '../vendor/three/three.module.min.js';

export const HERO_MODELS = {
  prince: {
    desktopUrl: './assets/models/prince.glb?v=9',
    mobileUrl: './assets/models/prince-mobile.glb?v=9',
    scale: 1.0,
    yawOffset: 0,
    groundSink: -.014,
    offset: [0, 0, 0],
    rimTint: 0xeebc5a,
    rimStrength: .28,
    scarfAnchor: [-.01, -.055, -.015],
    scarfScale: .96,
    scarfYaw: .04,
  },
  fox: {
    desktopUrl: './assets/models/fox.glb?v=9',
    mobileUrl: './assets/models/fox-mobile.glb?v=9',
    scale: 1.0,
    yawOffset: 0,
    groundSink: -.012,
    offset: [0, 0, 0],
    rimTint: 0xf3934e,
    rimStrength: .34,
  },
};

export function getRequestedQuality() {
  const param = new URLSearchParams(location.search).get('quality');
  if (param === '8k' || param === 'desktop') return '8k';
  if (param === '2k' || param === 'mobile') return '2k';
  return 'auto';
}

export function canUpgradeTo8K(maxTextureSize) {
  if (!(maxTextureSize >= 8192) || matchMedia('(pointer: coarse)').matches) return false;
  const requested = getRequestedQuality();
  if (requested !== 'auto') return requested === '8k';
  if (Math.min(innerWidth, innerHeight) < 700) return false;
  if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4) return false;
  const connection = navigator.connection;
  return !connection?.saveData && !['slow-2g', '2g'].includes(connection?.effectiveType);
}

const princeMotion = /* glsl */ `
  float h = clamp(position.y / 0.88, 0.0, 1.0);
  transformed.y += sin(uHeroTime * 1.37) * 0.0042
    * smoothstep(0.18, 0.50, h) * (1.0 - smoothstep(0.66, 0.90, h));
  transformed.x += sin(uHeroTime * 0.53) * 0.0055 * smoothstep(0.58, 0.96, h)
    + sin(uHeroTime * 2.4 + position.x * 18.0) * 0.0018 * uHeroWind * smoothstep(0.74, 0.98, h);
`;

const foxMotion = /* glsl */ `
  float h = clamp(position.y / 0.78, 0.0, 1.0);
  transformed.y += sin(uHeroTime * 1.65) * 0.0045 * smoothstep(0.14, 0.54, h);
  float lookAngle = uHeroLook * smoothstep(0.56, 0.88, h);
  float heroCos = cos(lookAngle);
  float heroSin = sin(lookAngle);
  transformed.xz = mat2(heroCos, -heroSin, heroSin, heroCos) * transformed.xz;
  float tailW = smoothstep(0.16, 0.54, position.x)
    * (1.0 - smoothstep(0.28, 0.45, h)) * smoothstep(0.14, 0.21, h);
  transformed.z += sin(uHeroTime * 1.25 + position.x * 3.0) * 0.014 * tailW;
  transformed.y += sin(uHeroTime * 1.75) * 0.006 * tailW;
`;

export function harmonizeHeroMaterials(model, id, config, paper, environment, motion, maxAnisotropy) {
  const replacements = new Map();
  const lighting = {
    uHeroNight: environment.uNight,
    uHeroSunDirection: environment.uSunDirection,
    uHeroRimTint: { value: new Color(config.rimTint) },
    uHeroRimStrength: { value: config.rimStrength },
  };

  function paperMaterial(original) {
    if (replacements.has(original)) return replacements.get(original);
    const material = original.isMeshStandardMaterial ? original : new MeshStandardMaterial({
      color: original.color,
      map: original.map,
      side: original.side,
      vertexColors: original.vertexColors,
    });
    replacements.set(original, material);
    material.roughness = Math.max(material.roughness ?? 1, .88);
    material.metalness = Math.min(material.metalness ?? 0, .04);
    if (material.map) {
      material.map.colorSpace = SRGBColorSpace;
      material.map.anisotropy = Math.min(8, maxAnisotropy);
      material.map.needsUpdate = true;
    }
    material.bumpMap = paper;
    material.bumpScale = .005;
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, lighting, motion);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uHeroTime;
        uniform float uHeroWind;
        uniform float uHeroLook;
      `).replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        ${id === 'prince' ? princeMotion : foxMotion}
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uHeroNight;
        uniform vec3 uHeroSunDirection;
        uniform vec3 uHeroRimTint;
        uniform float uHeroRimStrength;
      `).replace('#include <opaque_fragment>', /* glsl */ `
        vec3 heroSun = normalize(mat3(viewMatrix) * uHeroSunDirection);
        float heroNdotV = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
        float heroBacklight = 0.17 + 0.83 * max(0.0, dot(-normalize(normal), heroSun));
        outgoingLight += uHeroRimTint * uHeroRimStrength * pow(1.0 - heroNdotV, 2.35)
          * heroBacklight * (1.0 - 0.94 * uHeroNight);
        outgoingLight = mix(outgoingLight, outgoingLight * vec3(0.72, 0.80, 0.96), uHeroNight * 0.42);
        outgoingLight /= 1.0 + max(vec3(0.0), outgoingLight - 0.88) * 0.85;
        #include <opaque_fragment>
      `);
    };
    material.customProgramCacheKey = () => `hero-paper-${id}`;
    return material;
  }

  const bounds = new Set();
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(paperMaterial) : paperMaterial(mesh.material);
    bounds.add(mesh.geometry);
  });
  if (!bounds.size) throw new Error('Hero model contains no mesh');
  for (const geometry of bounds) {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    geometry.boundingSphere.radius += .027;
  }
  for (const [original, material] of replacements) {
    if (original !== material) original.dispose();
  }
}

const modelBytes = {
  'prince-mobile.glb': 1542864,
  'fox-mobile.glb': 1513448,
  'prince.glb': 11922504,
  'fox.glb': 11864316,
};

function modelURL(config, tier) {
  return new URL(tier === '8k' ? config.desktopUrl : config.mobileUrl, document.baseURI);
}

export function estimateHeroBytes(config, tier) {
  const filename = modelURL(config, tier).pathname.split('/').pop();
  return modelBytes[filename] ?? (tier === '8k' ? 11900000 : 1540000);
}

async function readModelBytes(response, estimate, onProgress) {
  if (!onProgress) return response.arrayBuffer();
  const length = Number(response.headers.get('Content-Length'));
  const encoding = response.headers.get('Content-Encoding');
  // The stream contains decoded bytes. A compressed Content-Length counts wire bytes instead.
  const total = (!encoding || encoding === 'identity') && length > 0 ? length : estimate;
  onProgress(0, total);
  const reader = response.body?.getReader?.();
  if (!reader) {
    const buffer = await response.arrayBuffer();
    onProgress(buffer.byteLength, buffer.byteLength || total);
    return buffer;
  }

  const chunks = [];
  let loaded = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(loaded, total);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  onProgress(loaded, loaded || total);
  return bytes.buffer;
}

export async function loadHeroModel(config, tier, {
  timeoutMs = tier === '8k' ? 120000 : 60000, retries = 2, onProgress,
} = {}) {
  const url = modelURL(config, tier);
  const estimate = estimateHeroBytes(config, tier);
  for (let attempt = 0; ; attempt++) {
    onProgress?.(0, estimate);
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: attempt ? 'reload' : 'default' });
      if (!response.ok) throw new Error('Hero model unavailable');
      const buffer = await readModelBytes(response, estimate, onProgress);
      clearTimeout(deadline);
      const { GLTFLoader } = await import('../vendor/three/addons/loaders/GLTFLoader.js');
      const result = await new GLTFLoader().parseAsync(buffer, new URL('./', url).href);
      return result.scene;
    } catch (error) {
      controller.abort();
      if (attempt >= retries) throw error;
    } finally {
      clearTimeout(deadline);
    }
    await new Promise(resolve => setTimeout(resolve, 1500 * 2 ** attempt));
  }
}

export function mountModelDebug(calibration, tier, onChange) {
  if (new URLSearchParams(location.search).get('modeldebug') !== '1') return;

  const panel = document.createElement('aside');
  panel.className = panel.id = 'model-debug';
  panel.setAttribute('aria-label', '主角对位调试');
  const title = document.createElement('h2');
  const showTier = value => { title.textContent = `主角对位 · ${value.toUpperCase()}`; };
  showTier(tier);
  panel.append(title);

  function field(parent, id, label, record, key, step = .001, min) {
    const row = document.createElement('label');
    row.textContent = label;
    const input = document.createElement('input');
    input.dataset.modelField = `${id}.${label}`;
    input.type = 'number';
    input.step = String(step);
    if (min !== undefined) input.min = String(min);
    input.value = String(record[key]);
    input.addEventListener('input', () => {
      const value = input.valueAsNumber;
      if (!Number.isFinite(value) || (min !== undefined && value < min)) return;
      record[key] = value;
      onChange(id);
    });
    row.append(input);
    parent.append(row);
  }

  for (const [id, label] of [['prince', '小王子'], ['fox', '小狐狸']]) {
    const config = calibration[id];
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = label;
    group.append(legend);
    for (const [index, axis] of ['X', 'Y', 'Z'].entries()) field(group, id, `offset${axis}`, config.offset, index);
    field(group, id, 'yawOffset', config, 'yawOffset');
    field(group, id, 'scale', config, 'scale', .01, .01);
    if (id === 'prince') {
      for (const [index, axis] of ['X', 'Y', 'Z'].entries()) field(group, id, `scarfAnchor${axis}`, config.scarfAnchor, index);
      field(group, id, 'scarfScale', config, 'scarfScale', .01, .01);
      field(group, id, 'scarfYaw', config, 'scarfYaw');
    }
    panel.append(group);
  }

  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'quiet-button';
  copy.textContent = '复制 HERO_MODELS JSON';
  const result = document.createElement('p');
  result.setAttribute('role', 'status');
  const text = document.createElement('textarea');
  text.readOnly = true;
  text.hidden = true;
  text.setAttribute('aria-label', '主角对位 JSON');
  copy.addEventListener('click', async () => {
    const json = JSON.stringify(calibration, null, 2);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(json);
      text.hidden = true;
      result.textContent = '已复制';
    } catch {
      text.value = json;
      text.hidden = false;
      text.focus();
      text.select();
      let copied = false;
      try {
        copied = document.execCommand?.('copy') === true;
      } catch {
        // The selected text remains available when the browser blocks clipboard access.
      }
      if (copied) {
        text.hidden = true;
        copy.focus();
      }
      result.textContent = copied ? '已复制' : 'JSON 已选中，可直接复制';
    }
  });
  panel.append(copy, result, text);
  document.getElementById('world').append(panel);
  return showTier;
}
