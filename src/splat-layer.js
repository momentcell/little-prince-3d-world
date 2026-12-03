import * as THREE from '../vendor/three/three.module.min.js';
import { LANDMARKS, seededRandom } from './config.js';

const GROUPS = { mist: 0, cloud: 1, pollen: 2, firefly: 3 };
const sprite = new THREE.PlaneGeometry(2, 2);
const identity = new THREE.Quaternion();

const motion = /* glsl */ `
  vec4 atmosphereMotion(vec3 base, float kind, float time, float night, float wind) {
    float phase = base.x*.83+base.z*.46+base.y*1.71;
    if (kind < 1.5) {
      float drift = sin(time*.115+phase*.43);
      return vec4((.53+.9*kind)*drift*wind, .12*sin(time*.34+phase), 0.0, 1.0-night*.29);
    }
    float fly = step(2.5,kind);
    float breath = .58+.36*sin(time*(1.19+fly*.94)+phase);
    vec3 offset = vec3(sin(time*.82+phase)*(.42+fly*.22)*wind,
      cos(time*.91+phase*.76)*(.22+fly*.17), sin(time*.48+phase*1.71)*.28);
    return vec4(offset, breath*mix(1.0-night*.82,night,fly));
  }
`;

function createSamples(height) {
  const random = seededRandom(144619);
  const range = (a, b) => THREE.MathUtils.lerp(a, b, random());
  const spread = () => (random() + random() + random() - 1.5) / 1.5;
  const samples = [[], [], [], []];
  function push(group, x, y, z, scales, opacity, color) {
    samples[group].push({
      center: new THREE.Vector3(x, y, z),
      scale: new THREE.Vector3(...scales),
      opacity, color: new THREE.Color(color),
    });
  }

  for (let index = 0; index < 92; index++) {
    const angle = (index / 92) * Math.PI * 2;
    const radius = range(23, 118);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    push(GROUPS.mist, x, height(x, z) + range(.55, 2.7), z,
      [range(2.5, 8), range(.26, .75), range(1.2, 4)], range(.035, .12),
      index % 2 ? 0xffe4a2 : 0xf6d5a3);
  }

  const terraces = [[-41, 13, -93], [-15, 16, -132], [40, 15, -125], [67, 11, -95],
    [-101, 15, -53], [109, 17, 0], [-47, 16, 90], [58, 16, 99]];
  for (const [cloudX, cloudY, cloudZ] of terraces) {
    for (let pocket = 0; pocket < 22; pocket++) {
      const ridge = spread();
      const x = cloudX + ridge * 22;
      const z = cloudZ + spread() * 9;
      const y = cloudY + spread() * 2.8 + .7 * Math.cos(ridge * 3);
      push(GROUPS.cloud, x, y, z, [range(3.5, 8), range(.56, 1.38), range(2, 4.5)],
        range(.045, .14), pocket % 3 ? 0xffedc2 : 0xd9ad7a);
    }
  }

  const rose = LANDMARKS.rose;
  for (let index = 0; index < 210; index++) {
    const center = index < 40;
    const angle = random() * Math.PI * 2;
    const radius = center ? range(.65, 5.8) : range(5.8, 43);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (Math.hypot(x - rose.x, z - rose.z) < 1.6) continue;
    const size = center ? range(.012, .035) : range(.020, .054);
    push(GROUPS.pollen, x, height(x, z) + range(.30, center ? 1.8 : 3.6), z,
      [size, size, size], range(.30, .83), index % 3 ? 0xffd586 : 0xfff1ac);
  }

  const groves = [[-2.7,-2.4], [3.1,-4.1], [8.4,-7.4], [3.4,-14], [-12,-11], [12.5,-35], [5, 8], [-15, 13]];
  for (const [gx, gz] of groves) {
    for (let index = 0; index < 25; index++) {
      const x = gx + spread() * 5.1;
      const z = gz + spread() * 5.1;
      const size = range(.027, .071);
      push(GROUPS.firefly, x, height(x, z) + range(.36, 2.3), z,
        [size, size, size], range(.56, .97), index % 4 ? 0xf7ed87 : 0xcaeda7);
    }
  }
  return samples;
}

function makeFallback(scene, groups) {
  const fog = [];
  const lights = [];
  for (const [kind, samples] of groups.entries()) {
    const list = kind < 2 ? fog : lights;
    for (const sample of samples) list.push({ ...sample, kind });
  }
  const uniforms = { uTime: { value: 0 }, uNight: { value: 0 }, uWind: { value: 1 } };
  const visual = new THREE.Group();
  visual.name = 'Three.js 体积粒子';
  for (const [order, list] of [fog, lights].entries()) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = sprite.index;
    geometry.setAttribute('position', sprite.attributes.position);
    geometry.instanceCount = list.length;
    geometry.setAttribute('aCenter', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(item => item.center.toArray())), 3));
    geometry.setAttribute('aScale', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(item => item.scale.toArray())), 3));
    geometry.setAttribute('aShape', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(item => [item.opacity, item.kind])), 2));
    geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(item => item.color.toArray())), 3));
    const material = new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false,
      blending: order ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uNight;
        uniform float uWind;
        attribute vec3 aCenter;
        attribute vec3 aScale;
        attribute vec2 aShape;
        attribute vec3 aTint;
        varying vec3 vTint;
        varying vec2 vPlane;
        varying float vOpacity;
        ${motion}
        void main() {
          vec4 shift=atmosphereMotion(aCenter,aShape.y,uTime,uNight,uWind);
          vec4 viewPoint=viewMatrix*vec4(aCenter+shift.xyz,1.0);
          float isLight=step(1.5,aShape.y);
          float width=mix(aScale.x,aScale.y,isLight);
          viewPoint.xy+=position.xy*vec2(width,aScale.y)*2.45;
          vPlane=position.xy;
          vTint=mix(aTint,aTint*vec3(.49,.60,.91),uNight*(1.0-isLight));
          vOpacity=aShape.x*shift.w*smoothstep(.07,.70,-viewPoint.z);
          gl_Position=projectionMatrix*viewPoint;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vTint;
        varying vec2 vPlane;
        varying float vOpacity;
        void main() {
          float radial=dot(vPlane,vPlane);
          float energy=exp(-3.63*radial)*(1.0-smoothstep(.72,1.0,radial));
          if (vOpacity*energy < .001) discard;
          gl_FragColor=vec4(vTint,energy*vOpacity);
          #include <colorspace_fragment>
        }
      `,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1 + order;
    visual.add(mesh);
  }
  scene.add(visual);
  return { visual, uniforms };
}

function gpuModifier(dyno, kind, time, night, wind) {
  return dyno.dynoBlock({ gsplat: dyno.Gsplat }, { gsplat: dyno.Gsplat }, ({ gsplat }) => {
    const node = new dyno.Dyno({
      inTypes: { gsplat: dyno.Gsplat, time: 'float', night: 'float', wind: 'float' },
      outTypes: { result: dyno.Gsplat },
      globals: () => [motion],
      statements: ({ inputs, outputs }) => [
        `${outputs.result} = ${inputs.gsplat};`,
        `vec4 shift = atmosphereMotion(${inputs.gsplat}.center,${kind.toFixed(1)},${inputs.time},${inputs.night},${inputs.wind});`,
        `${outputs.result}.center += shift.xyz;`,
        `${outputs.result}.rgba.a *= shift.w;`,
        `${outputs.result}.rgba.rgb *= mix(vec3(1.0),vec3(.59,.67,.88),${inputs.night}*${kind < 2 ? '1.0' : '0.0'});`,
      ],
    });
    return { gsplat: node.apply({ gsplat, time, night, wind }).result };
  });
}

async function importSpark() {
  let timer;
  try {
    return await Promise.race([
      import('@sparkjsdev/spark'),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('SparkJS timed out')), 5500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function createSparkLayer(renderer, scene, getTerrainHeight) {
  const samples = createSamples(getTerrainHeight);
  const fallback = makeFallback(scene, samples);
  const meshes = [];
  let spark;
  let uniforms;
  let active = false;
  let fellBack = false;
  let busy = false;
  let lastUpdate = -Infinity;

  function useFallback() {
    if (fellBack) return;
    fellBack = true;
    active = false;
    fallback.visual.visible = true;
    for (const mesh of meshes.splice(0)) {
      mesh.removeFromParent();
      mesh.dispose();
    }
    if (spark) {
      spark.removeFromParent();
      spark.dispose();
      spark = undefined;
    }
  }

  async function start(camera) {
    if (!HTMLScriptElement.supports?.('importmap')) {
      useFallback();
      return;
    }
    try {
      const { SparkRenderer, SplatMesh, PackedSplats, dyno } = await importSpark();
      if (fellBack) return;
      uniforms = {
        time: dyno.dynoFloat(0, 'uTime'),
        night: dyno.dynoFloat(0, 'uNightMix'),
        wind: dyno.dynoFloat(1, 'uWindStrength'),
      };
      spark = new SparkRenderer({ renderer, autoUpdate: false, enableLod: false, maxPixelRadius: 420 });
      spark.renderOrder = 2;
      for (const [kind, points] of samples.entries()) {
        const populate = packed => {
          for (const { center, scale, opacity, color } of points) {
            packed.pushSplat(center, scale, identity, opacity, color.clone().convertLinearToSRGB());
          }
        };
        const objectModifier = gpuModifier(dyno, kind, uniforms.time, uniforms.night, uniforms.wind);
        const skyLayer = kind === GROUPS.mist || kind === GROUPS.cloud;
        const mesh = skyLayer
          ? new SplatMesh({ constructSplats: populate, objectModifier, raycast: false })
          : new SplatMesh({ packedSplats: new PackedSplats({ construct: populate }), objectModifier, raycast: false });
        meshes.push(mesh);
      }
      await Promise.all(meshes.map(mesh => mesh.initialized));
      if (fellBack) return;
      scene.add(...meshes);
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      await spark.update({ scene, camera });
      if (fellBack) return;
      if (spark.activeSplats < 1) throw new Error('SparkJS produced no visible splats');
      scene.add(spark);
      active = true;
      fallback.visual.visible = false;
    } catch {
      useFallback();
    }
  }

  function update(elapsed, nightMix, windStrength, camera) {
    fallback.uniforms.uTime.value = elapsed;
    fallback.uniforms.uNight.value = nightMix;
    fallback.uniforms.uWind.value = windStrength;
    if (!active || busy || elapsed - lastUpdate < 1 / 24) return;
    lastUpdate = elapsed;
    uniforms.time.value = elapsed;
    uniforms.night.value = nightMix;
    uniforms.wind.value = windStrength;
    for (const mesh of meshes) mesh.updateVersion();
    busy = true;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    spark.update({ scene, camera }).catch(useFallback).finally(() => { busy = false; });
  }

  return {
    get isActive() { return active; },
    start, update, useFallback,
  };
}
