import { MathUtils } from '../vendor/three/three.module.min.js';

const propDirectory = new URL('../assets/models/props/', import.meta.url);
const sleeper = time => new Promise(resolve => setTimeout(resolve, time));
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const landmarkRange = 10.5 ** 2;
const distanceTo = ({ place }, { x, z }) => (place.x - x) ** 2 + (place.z - z) ** 2;

async function downloadProp(file, retry, timeout) {
  const url = new URL(`${file}.glb?v=9`, propDirectory);
  const controller = new AbortController();
  let timer;
  try {
    const read = fetch(url, { signal: controller.signal, cache: retry ? 'reload' : 'default' }).then(response => {
      if (!response.ok) throw new Error(`Prop unavailable: ${file}`);
      return response.arrayBuffer();
    });
    const expiry = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Prop timed out: ${file}`)), timeout);
    });
    return await Promise.race([read, expiry]);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function materialsOf(root) {
  const materials = new Set();
  root.traverse(node => {
    if (!node.isMesh) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  return [...materials];
}

function releaseProp(root, releaseImages = false) {
  const geometries = new Set();
  const maps = new Set();
  root.removeFromParent();
  root.traverse(node => {
    if (node.isMesh) geometries.add(node.geometry);
    if (node.isInstancedMesh) node.dispose();
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materialsOf(root)) {
    if (releaseImages) {
      for (const value of Object.values(material)) if (value?.isTexture) maps.add(value);
    }
    material.dispose();
  }
  for (const map of maps) map.dispose();
  for (const bitmap of new Set([...maps].map(map => map.image))) bitmap?.close?.();
}

function animateOpacity(root) {
  const originals = materialsOf(root).map(material => ({
    material, opacity: material.opacity, transparent: material.transparent, depthWrite: material.depthWrite,
  }));
  for (const { material } of originals) {
    material.transparent = true;
    material.depthWrite = false;
    material.needsUpdate = true;
  }
  return (opacity, done) => {
    for (const item of originals) {
      item.material.opacity = item.opacity * opacity;
      if (item.material.uniforms?.uOpacity) item.material.uniforms.uOpacity.value = opacity;
      if (done) {
        item.material.transparent = item.transparent;
        item.material.depthWrite = item.depthWrite;
        item.material.needsUpdate = true;
      }
    }
  };
}

export function createPropLoader({ prefer8K = false, warmBase = false, prepare = async () => {},
  invalidateShadows = () => {} } = {}) {
  const queue = [];
  const upgradable = [];
  const fades = new Set();
  let resident;
  let running;
  let upgrading;
  let proximity;
  let nextCheck = 0;
  window.__PROP_UPGRADE_DONE = false;

  function nearest(jobs, position) {
    jobs.sort((a, b) => distanceTo(a, position) - distanceTo(b, position));
    return jobs[0];
  }

  async function load(job, high, whenIdle, wanted = () => true, reserve = () => true) {
    const file = high ? `${job.file}-8k` : job.file;
    const retries = high ? 1 : 2;
    for (let retry = 0; retry <= retries; retry++) {
      let source, model;
      try {
        if (high && !wanted()) return;
        const bytes = await downloadProp(file, retry, high ? 120000 : 20000);
        const { GLTFLoader } = await import('../vendor/three/addons/loaders/GLTFLoader.js');
        await whenIdle();
        if (high) {
          await nextFrame();
          if (!reserve()) return;
        }
        source = (await new GLTFLoader().parseAsync(bytes, propDirectory.href)).scene;
        await whenIdle();
        if (high || warmBase) await nextFrame();
        if (high && !wanted()) {
          releaseProp(source, true);
          return;
        }
        model = job.build(source);
        model.traverse(node => {
          if (!node.isMesh) return;
          node.castShadow = job.castShadow;
          node.receiveShadow = job.receiveShadow;
        });
        if (high || warmBase) {
          await prepare(model, whenIdle);
          await nextFrame();
        }
        await whenIdle();
        if (high && !wanted()) {
          releaseProp(model, true);
          return;
        }
        return model;
      } catch {
        if (model || source) releaseProp(model ?? source, true);
        if (retry < retries) await sleeper(700 * 2 ** retry);
      }
    }
    return null;
  }

  function showBase(job, model, high) {
    const { mount, placeholder, installed, fadeScale } = job;
    const opacity = animateOpacity(model);
    const baseScale = model.scale.clone();
    opacity(0);
    model.scale.multiplyScalar(fadeScale);
    installed?.(model);
    mount.add(model);
    mount.userData.propTier = high ? '8k' : '2k';
    mount.userData.propState = 'revealing';
    fades.add({ job, model, opacity, baseScale, fadeScale, placeholder, fadeOut: placeholder && animateOpacity(placeholder) });
    job.model = model;
  }

  async function stream(getPosition, whenIdle) {
    // The first frame has its own network budget.
    await nextFrame();
    while (queue.length) {
      await whenIdle();
      const job = nearest(queue, getPosition());
      queue.shift();
      job.mount.userData.propState = 'loading';
      let high = prefer8K && job.hiRes;
      let model = high && await load(job, true, whenIdle);
      if (!model) {
        high = false;
        model = await load(job, false, whenIdle);
      }
      if (!model) {
        job.mount.userData.propState = 'fallback';
        continue;
      }
      showBase(job, model, high);
      if (job.hiRes && !prefer8K) {
        job.base = model;
        upgradable.push(job);
      }
    }
  }

  function swap(job, model, tier) {
    job.installed?.(model, job.model);
    job.model.removeFromParent();
    job.mount.add(model);
    job.model = model;
    job.mount.userData.propTier = tier;
    invalidateShadows();
  }

  function isNear(job) {
    return proximity.canUpgrade() && distanceTo(job, proximity.getPosition()) < landmarkRange;
  }

  function reserveSlot(job, evict = false) {
    if (!isNear(job)) return false;
    if (!resident) return true;
    const position = proximity.getPosition();
    // Keep the closer asset through small movements where two ranges overlap.
    if (Math.sqrt(distanceTo(job, position)) + .55 >= Math.sqrt(distanceTo(resident, position))) return false;
    if (evict) {
      const old8K = resident.model;
      swap(resident, resident.base, '2k');
      resident = undefined;
      releaseProp(old8K, true);
    }
    return true;
  }

  async function promote(job) {
    const { whenIdle } = proximity;
    await whenIdle();
    if (!reserveSlot(job)) return;
    const model = await load(job, true, whenIdle, () => isNear(job), () => reserveSlot(job, true));
    if (model === null) job.highUnavailable = true;
    if (!model) return;
    swap(job, model, '8k');
    resident = job;
  }

  return {
    add(file, { place, mount, placeholder, build = model => model, installed, hiRes = false,
      castShadow = true, receiveShadow = true, fadeScale = .97 }) {
      mount.userData.propState = 'queued';
      queue.push({ file, place, mount, placeholder, build, installed, hiRes, castShadow, receiveShadow, fadeScale });
    },
    start(getPosition, whenIdle) {
      running ??= stream(getPosition, whenIdle);
      return running;
    },
    async whenRevealed() {
      while (fades.size) await nextFrame();
    },
    enableProximity(getPosition, whenIdle, canUpgrade) {
      if (!prefer8K) proximity = { getPosition, whenIdle, canUpgrade };
      window.__PROP_UPGRADE_DONE = true;
    },
    update(elapsed) {
      for (const fade of fades) {
        fade.start ??= elapsed;
        const blend = MathUtils.smootherstep(elapsed - fade.start, 0, .62);
        const done = blend === 1;
        fade.model.scale.copy(fade.baseScale).multiplyScalar(MathUtils.lerp(fade.fadeScale, 1, blend));
        fade.opacity(blend, done);
        fade.fadeOut?.(1 - blend);
        if (done) {
          if (fade.placeholder) releaseProp(fade.placeholder);
          fade.job.mount.userData.propState = 'ready';
          if (fade.job.castShadow || fade.job.hiRes) invalidateShadows();
          fades.delete(fade);
        }
      }
      if (!proximity || upgrading || elapsed < nextCheck) return;
      nextCheck = elapsed + .2;
      const position = proximity.getPosition();
      const job = nearest(upgradable.filter(item => item.model === item.base && !item.highUnavailable
        && item.mount.userData.propState === 'ready'), position);
      if (job && reserveSlot(job)) upgrading = promote(job).finally(() => { upgrading = undefined; });
    },
  };
}
