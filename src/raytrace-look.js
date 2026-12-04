import * as THREE from '../vendor/three/three.module.min.js';
import { DEFAULT_TIME, LIGHTING, getTerrainHeight } from './config.js?v=9';

const fullscreen = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const extraction = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uScene;
  uniform sampler2D uDepth;
  uniform vec2 uSunScreenPos;
  uniform float uRays;
  void main() {
    vec3 color = texture2D(uScene, vUv).rgb;
    float value = max(color.r, max(color.g, color.b));
    float knee = smoothstep(.79, 1.52, value);
    vec3 radiance = color * knee * (max(.0, value - .63) / max(.1, value));
    vec2 toSun = (vUv - uSunScreenPos) * vec2(1.35, 1.0);
    float haze = exp(-dot(toSun,toSun) * 19.0);
    float clearSky = step(.999995, texture2D(uDepth, vUv).x);
    gl_FragColor = vec4(min(radiance, vec3(2.5)), haze * clearSky * uRays);
  }
`;

const horizontalBlur = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uBright;
  uniform vec2 uPixel;
  uniform vec2 uSunScreenPos;
  uniform float uRays;
  void main() {
    vec2 x = vec2(uPixel.x, 0.0);
    vec3 bloom = texture2D(uBright, vUv).rgb * .294;
    bloom += (texture2D(uBright,vUv-x*1.43).rgb + texture2D(uBright,vUv+x*1.43).rgb) * .245;
    bloom += (texture2D(uBright,vUv-x*3.38).rgb + texture2D(uBright,vUv+x*3.38).rgb) * .108;
    float scatter = 0.0;
    if (uRays > .005) {
      vec2 uv = vUv;
      vec2 stepToSun = (vUv - uSunScreenPos) * .086;
      float energy = 1.0;
      for (int sampleIndex = 0; sampleIndex < 10; sampleIndex++) {
        uv -= stepToSun;
        vec2 border = min(uv, 1.0 - uv);
        float inside = smoothstep(.0, .045, min(border.x,border.y));
        scatter += texture2D(uBright,uv).a * inside * energy;
        energy *= .92;
      }
    }
    gl_FragColor = vec4(bloom, scatter);
  }
`;

const grade = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uScene;
  uniform sampler2D uBlur;
  uniform vec2 uPixel;
  uniform vec2 uScenePixel;
  uniform float uNight;

  float edgeLuma(vec3 color) {
    float luma = dot(color, vec3(.299,.587,.114));
    return luma / (1.0 + luma);
  }

  vec3 fxaa(vec2 uv) {
    vec2 x = vec2(uScenePixel.x,0.0), y = vec2(0.0,uScenePixel.y);
    vec3 middle = texture2D(uScene,uv).rgb;
    vec3 north = texture2D(uScene,uv+y).rgb, south = texture2D(uScene,uv-y).rgb;
    vec3 east = texture2D(uScene,uv+x).rgb, west = texture2D(uScene,uv-x).rgb;
    float m = edgeLuma(middle), n = edgeLuma(north), s = edgeLuma(south);
    float e = edgeLuma(east), w = edgeLuma(west);
    float hi = max(m, max(max(n,s), max(e,w)));
    float lo = min(m, min(min(n,s), min(e,w)));
    float contrast = hi - lo;
    float limit = max(.022, hi*.11);
    if (contrast < limit) return middle;

    float acrossX = abs(e-m) + abs(w-m), acrossY = abs(n-m) + abs(s-m);
    float xWeight = acrossX / max(.0001, acrossX + acrossY);
    vec3 neighbors = mix(.5*(north+south), .5*(east+west), xWeight);
    float alias = abs(.25*(n+s+e+w)-m) / contrast;
    float blend = (.18 + .36*smoothstep(.12,.58,alias)) * smoothstep(limit, limit*2.2, contrast);
    return mix(middle, neighbors, blend);
  }

  void main() {
    vec2 y = vec2(0.0, uPixel.y);
    vec4 center = texture2D(uBlur, vUv);
    vec3 bloom = center.rgb * .294;
    bloom += (texture2D(uBlur,vUv-y*1.43).rgb + texture2D(uBlur,vUv+y*1.43).rgb) * .245;
    bloom += (texture2D(uBlur,vUv-y*3.38).rgb + texture2D(uBlur,vUv+y*3.38).rgb) * .108;
    vec3 source = fxaa(vUv);
    vec3 hazy = vec3(1.0,.70,.34) * center.a * .024;
    vec3 color = source + bloom * mix(.27,.37,uNight) + hazy;
    color *= mix(vec3(1.00,.979,.942), vec3(.971,.988,1.0), uNight);
    float light = dot(color, vec3(.2126,.7152,.0722));
    color += (color - vec3(light)) * (.055 * (1.0 - smoothstep(.64,1.17,light)));
    color *= 1.0 + .041 * smoothstep(.09,.52,light) * (1.0-smoothstep(.63,1.0,light));
    float peak = max(color.r,max(color.g,color.b));
    float shoulder = max(0.0, peak - .76);
    color *= (.76 + shoulder/(1.0 + 2.8*shoulder)) / max(.76,peak);
    gl_FragColor = vec4(max(color,0.0), 1.0);
    #include <colorspace_fragment>
  }
`;

function setSoftShadows(renderer, light) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  light.castShadow = true;
  const shadow = light.shadow;
  const mapSize = 2048;
  const reach = 20;
  shadow.mapSize.set(mapSize, mapSize);
  shadow.camera.left = shadow.camera.bottom = -reach;
  shadow.camera.right = shadow.camera.top = reach;
  shadow.camera.near = .5;
  shadow.camera.far = 131;
  shadow.camera.updateProjectionMatrix();
  shadow.bias = -.00035;
  shadow.normalBias = .025;
  shadow.radius = 2.4;
  const texel = reach * 2 / mapSize;
  const up = new THREE.Vector3(0,1,0), xAxis = new THREE.Vector3(), yAxis = new THREE.Vector3();
  const center = new THREE.Vector3();
  const lastDirection = new THREE.Vector3(), lastPosition = new THREE.Vector3();
  let dirty = true;

  function update(direction, player) {
    if (!dirty && direction.distanceToSquared(lastDirection) <= .002 ** 2
        && player.distanceToSquared(lastPosition) <= 2.2 ** 2) return;
    xAxis.crossVectors(up, direction).normalize();
    yAxis.crossVectors(direction, xAxis).normalize();
    const ridge = 1 - THREE.MathUtils.smoothstep(Math.hypot(player.x, player.z), 4, 13);
    center.set(player.x * (1 - ridge), getTerrainHeight(player.x, player.z) + .8, player.z * (1 - ridge));
    for (const axis of [xAxis, yAxis]) {
      const projection = center.dot(axis);
      center.addScaledVector(axis, Math.round(projection / texel) * texel - projection);
    }
    light.target.position.copy(center);
    light.position.copy(center).addScaledVector(direction, 67);
    lastPosition.copy(player);
    lastDirection.copy(direction);
    renderer.shadowMap.needsUpdate = true;
    dirty = false;
  }

  return {
    update,
    invalidate() { dirty = true; },
  };
}

function skyEnvironment(renderer, scene, env) {
  const generator = new THREE.PMREMGenerator(renderer);
  const capture = env.makeSkyProbe();
  const presets = [DEFAULT_TIME, ...LIGHTING.map(key => key.minutes).filter(minutes => minutes !== DEFAULT_TIME)];
  const cached = new Map();
  let started = false;

  return {
    start(canBake) {
      if (started) return;
      started = true;
      function schedule(delay) {
        setTimeout(() => {
          const bakeNext = () => {
            if (document.hidden || renderer.getContext().isContextLost() || !canBake()) {
              schedule(180);
              return;
            }
            const minutes = presets[cached.size];
            capture.setTime(minutes);
            cached.set(minutes, generator.fromScene(capture.scene, .042, .12, 216, { size: 128 }));
            if (cached.size < presets.length) schedule(1150);
            else generator.dispose();
          };
          if (window.requestIdleCallback) window.requestIdleCallback(bakeNext, { timeout: 600 });
          else setTimeout(bakeNext, 0);
        }, delay);
      }
      schedule(0);
    },
    update() {
      let closest = Infinity;
      let texture;
      for (const [minutes, target] of cached) {
        const distance = Math.abs(minutes - env.minutes);
        if (distance >= closest) continue;
        closest = distance;
        texture = target.texture;
      }
      if (texture && scene.environment !== texture) scene.environment = texture;
      scene.environmentIntensity = THREE.MathUtils.lerp(.58,.44,env.nightMix);
    },
  };
}

export function createRaytraceLook(renderer, scene, camera, environment, requested) {
  const gl = renderer.getContext();
  const active = requested && Boolean(gl.getExtension('EXT_color_buffer_float'));
  if (!active) return {
    active, resize() {}, start() {}, invalidateShadows() {}, setPostEnabled() {}, reducePostQuality: () => false,
    compile: root => renderer.compileAsync(root, camera, scene),
    render: () => renderer.render(scene, camera),
  };

  const shadow = setSoftShadows(renderer, environment.daylight);
  const probe = skyEnvironment(renderer, scene, environment);
  environment.uniforms.uHDR.value = 1;
  const floatTarget = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    ...floatTarget, samples: 0,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
  });
  const bright = new THREE.WebGLRenderTarget(1, 1, { ...floatTarget, depthBuffer: false });
  const blur = new THREE.WebGLRenderTarget(1, 1, { ...floatTarget, depthBuffer: false });
  const screen = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  screen.add(quad);
  const view = new THREE.Camera();
  const rayStrength = { value: 0 };
  const sunScreen = { value: new THREE.Vector2() };
  const bloomPixels = { value: new THREE.Vector2() };
  const scenePixel = { value: new THREE.Vector2() };
  const source = { value: sceneTarget.texture };
  const threshold = { value: bright.texture };
  const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const extract = pass(extraction, { uScene: source, uDepth: { value: sceneTarget.depthTexture }, uSunScreenPos: sunScreen, uRays: rayStrength });
  const soften = pass(horizontalBlur, { uBright: threshold, uPixel: bloomPixels, uSunScreenPos: sunScreen, uRays: rayStrength });
  const finish = pass(grade, { uScene: source, uBlur: { value: blur.texture }, uPixel: bloomPixels,
    uScenePixel: scenePixel, uNight: environment.uniforms.uNight });
  const drawingSize = new THREE.Vector2(), sun = new THREE.Vector3(), forward = new THREE.Vector3();
  let bloomScale = .36;
  let postEnabled = true;

  function resize() {
    if (!postEnabled) return;
    renderer.getDrawingBufferSize(drawingSize);
    const width = Math.max(1, drawingSize.x), height = Math.max(1, drawingSize.y);
    sceneTarget.setSize(width, height);
    scenePixel.value.set(1 / width, 1 / height);
    const w = Math.max(1, Math.round(width * bloomScale)), h = Math.max(1, Math.round(height * bloomScale));
    bright.setSize(w, h);
    blur.setSize(Math.max(1, Math.round(width * .40)), Math.max(1, Math.round(height * .40)));
    bloomPixels.value.set(1 / w, 1 / blur.height);
  }

  function paint(material, target) {
    renderer.setRenderTarget(target);
    quad.material = material;
    renderer.render(screen, view);
  }

  return {
    active, resize,
    start: probe.start,
    invalidateShadows: shadow.invalidate,
    compile(root) {
      const previous = renderer.getRenderTarget();
      try {
        if (postEnabled) renderer.setRenderTarget(sceneTarget);
        return renderer.compileAsync(root, camera, scene);
      } finally {
        renderer.setRenderTarget(previous);
      }
    },
    reducePostQuality() {
      if (!postEnabled || bloomScale === .25) return false;
      bloomScale = .25;
      resize();
      return true;
    },
    setPostEnabled(enabled) {
      if (enabled === postEnabled) return;
      postEnabled = enabled;
      environment.uniforms.uHDR.value = enabled ? 1 : 0;
      if (enabled) resize();
      else for (const target of [sceneTarget, bright, blur]) target.dispose();
    },
    render() {
      const direction = environment.uniforms.uSunDirection.value;
      probe.update();
      shadow.update(direction, camera.position);
      if (!postEnabled) {
        renderer.render(scene, camera);
        return;
      }

      camera.updateMatrixWorld();
      const facing = camera.getWorldDirection(forward).dot(direction);
      sun.copy(camera.position).addScaledVector(direction, 180).project(camera);
      sunScreen.value.set(sun.x * .5 + .5, sun.y * .5 + .5);
      const field = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(sun.x), Math.abs(sun.y)), .91, 1.24);
      const dusk = 1 - THREE.MathUtils.smoothstep(environment.minutes, 1010, 1103);
      rayStrength.value = facing > 0 ? dusk * field * (1 - environment.nightMix) : 0;

      try {
        renderer.setRenderTarget(sceneTarget);
        renderer.render(scene, camera);
        paint(extract, bright);
        paint(soften, blur);
        paint(finish, null);
      } finally {
        renderer.setRenderTarget(null);
      }
    },
  };
}
