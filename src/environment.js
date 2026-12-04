import * as THREE from '../vendor/three/three.module.min.js';
import { DEFAULT_TIME, LIGHTING, getTerrainHeight, getTerrainNormal, seededRandom, trailDistance } from './config.js?v=9';

const noise = /* glsl */ `
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453);
  }
  float valueNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);
  }
  float fbm(vec2 p) {
    return .57*valueNoise(p) + .29*valueNoise(p*2.03+11.0) + .14*valueNoise(p*4.17+27.0);
  }
`;

const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = clip.xyww;
  }
`;

const skyFragment = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uLower;
  uniform vec3 uSun;
  uniform vec3 uSunDirection;
  uniform float uNight;
  uniform float uSunset;
  uniform float uTime;
  uniform float uHDR;
  uniform float uProbe;
  varying vec3 vDirection;

  float hash3(vec3 p) {
    p = fract(p * .1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f *= f * (3.0 - 2.0 * f);
    vec2 a = mix(vec2(hash3(i), hash3(i+vec3(0,0,1))),
                 vec2(hash3(i+vec3(1,0,0)), hash3(i+vec3(1,0,1))), f.x);
    vec2 b = mix(vec2(hash3(i+vec3(0,1,0)), hash3(i+vec3(0,1,1))),
                 vec2(hash3(i+vec3(1,1,0)), hash3(i+1.0)), f.x);
    vec2 c = mix(a, b, f.y);
    return mix(c.x, c.y, f.z);
  }
  float fbm3(vec3 p) {
    return .57*noise3(p) + .28*noise3(p*2.03+11.0) + .15*noise3(p*4.17+27.0);
  }
  float starField(vec3 direction, float scale, vec3 offset, float cutoff) {
    vec3 volume = direction * scale + offset;
    vec3 cell = floor(volume);
    float seed = hash3(cell + 8.3);
    vec3 center = .22 + .56 * vec3(hash3(cell+37.7), hash3(cell+49.1), hash3(cell+73.8));
    float radius = mix(.073, .166, hash3(cell + 110.0));
    // The support fits inside its voxel, so crossing any cell plane remains continuous.
    float glow = 1.0 - smoothstep(.021, radius, length(fract(volume) - center));
    return glow * smoothstep(cutoff, 1.0, seed) * (.86 + .14 * sin(uTime * 1.45 + seed * 131.0));
  }

  void main() {
    vec3 dir = normalize(vDirection);
    float altitude = dir.y;
    float sunDot = max(0.0, dot(dir, uSunDirection));
    float dusk = 1.0 - uNight;
    float vertical = pow(smoothstep(0.005,.72,altitude), .65);
    vec3 col = mix(uHorizon, uZenith, vertical);
    col = mix(col, uLower, smoothstep(0.0,.31,-altitude));
    vec3 corona = pow(sunDot, 140.0) * vec3(1.0,.68,.28) * (.36 + .42*uSunset);
    vec3 aureole = pow(sunDot, 16.0) * vec3(1.0,.58,.24) * (.18 + .24*uSunset);
    vec3 horizonGlow = exp(-abs(altitude)*11.0) * pow(sunDot, 3.2) * vec3(1.0,.48,.22) * .28*uSunset;
    col += (corona + aureole + horizonGlow) * dusk;

    vec3 advected = dir;
    float c = cos(uTime * .004), s = sin(uTime * .004);
    advected.xz = mat2(c, -s, s, c) * advected.xz;
    vec3 silk = advected * vec3(5.4, 23.0, 5.4);
    silk.y += 1.55 * noise3(advected * vec3(3.0, 4.0, 3.0) + 2.0);
    float billow = fbm3(silk + vec3(32.0,4.9,18.9)) + .27 * noise3(silk * vec3(.61,1.37,.61));
    float cloud = smoothstep(.50,.84,billow) * smoothstep(.012,.10,altitude);
    cloud *= 1.0-smoothstep(.36,.69,altitude);
    vec3 silkColor = mix(vec3(.81,.61,.38), vec3(1.0,.90,.68), .36+.44*sunDot);
    float forwardScatter = pow(sunDot, 8.0) * .85 * dusk;
    silkColor = mix(silkColor, vec3(1.0,.82,.46), forwardScatter);
    col = mix(col, silkColor, cloud*(.46*dusk + .10*uNight));
    float fringes = smoothstep(.45,.67,billow)*(1.0-smoothstep(.67,.82,billow));
    float bands = fringes * smoothstep(.02,.09,altitude) * (1.0-smoothstep(.22,.53,altitude));
    col = mix(col, col*vec3(.99,.90,.75), bands*.31*dusk*(1.0-.62*forwardScatter));
    col += vec3(1.0,.63,.23) * bands * forwardScatter * .31;

    float inner = smoothstep(mix(.9995,.9986,uSunset), mix(.99985,.99945,uSunset), sunDot);
    float rim = smoothstep(mix(.9992,.9978,uSunset), mix(.9997,.9990,uSunset), sunDot);
    vec3 core = vec3(1.0,.96,.84), amber = vec3(1.0,.56,.19);
    float transmitted = (1.0 - .20*cloud) * dusk;
    col = mix(col, amber, rim * transmitted * .89);
    col = mix(col, core, inner * transmitted);
    col += uHDR * transmitted * (core * inner * 1.9 + amber * rim * .85);

    if (uNight > .001) {
      float mist = fbm3(advected * vec3(14.0,19.0,14.0) + 6.5);
      vec3 plane = normalize(vec3(.38,.78,.43));
      float galaxy = exp(-pow(dot(dir,plane)*6.9,2.0)) * (.24+.76*mist);
      float visibility = smoothstep(.015,.22,altitude);
      float stars = 0.0;
      if (uProbe < .5) {
        stars = starField(dir, 63.0, vec3(7.2,11.7,3.0), .76) * .97
          + starField(dir, 119.0, vec3(83.7,62.2,13.4), .78) * .51;
      }
      col += (vec3(.28,.32,.54)*galaxy*.27
         + vec3(.69,.77,1.0)*stars*(.76 + galaxy*.55)) * visibility * uNight;
    }

    col += (hash3(vec3(gl_FragCoord.xy,0.0))*2.0 - 1.0) * .008 * (1.0 - uProbe);
    gl_FragColor = vec4(max(col, 0.0), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const terrainVertex = /* glsl */ `
  #include <common>
  #include <shadowmap_pars_vertex>
  attribute float aTrail;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vTrail;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vec3 transformedNormal = normalMatrix * normal;
    #include <shadowmap_vertex>
    vWorld = worldPosition.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vTrail = aTrail;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const terrainFragment = /* glsl */ `
  #include <common>
  #include <packing>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  uniform vec3 uTurf;
  uniform vec3 uFog;
  uniform vec3 uSun;
  uniform vec3 uSunDirection;
  uniform float uFogDensity;
  uniform float uNight;
  uniform sampler2D uPaper;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vTrail;
  ${noise}

  void main() {
    vec2 p = vWorld.xz;
    float broad = fbm(p*vec2(.18,.28));
    float fine = valueNoise(p*10.2);
    float shadow = getShadowMask();
    float lights = .58+.44*max(0.0,dot(normalize(vNormal),uSunDirection))*mix(.34,1.0,shadow);
    float fibers = texture2D(uPaper, p*.43).g;
    vec3 moss = uTurf * vec3(.48,.60,.36);
    vec3 ochre = uTurf * vec3(.90,.77,.43);
    vec3 col = mix(moss, ochre, smoothstep(.29,.68,broad));
    col *= (.79+.23*fine+.17*fibers)*lights;
    float trail = (1.0-smoothstep(.12,.8,vTrail)) * (.63+.38*valueNoise(p*2.3));
    vec3 soil = mix(vec3(.32,.225,.108), vec3(.074,.085,.115), uNight);
    col = mix(col, soil*(.61+.38*fine+.25*fibers)*mix(.72,1.0,shadow), trail*.66);
    col = mix(col, col*.46+uTurf*.13, uNight);
    float distanceFromEye = distance(cameraPosition, vWorld);
    float fog = 1.0-exp(-pow(distanceFromEye*uFogDensity,1.45));
    col = mix(col, uFog*(.88+.1*broad), fog*.94);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createPaperTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const random = seededRandom(911);
  const pixels = ctx.createImageData(canvas.width, canvas.height);
  for (let index = 0; index < pixels.data.length; index += 4) {
    const grain = 219 + random() * 35 - (random() ** 14) * 24;
    pixels.data[index] = grain;
    pixels.data[index + 1] = grain;
    pixels.data[index + 2] = grain - 5;
    pixels.data[index + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  for (let index = 0; index < 9200; index++) {
    const x = random() * 256;
    const y = random() * 256;
    ctx.lineWidth = .25 + random() * .58;
    ctx.strokeStyle = index % 2 ? 'rgba(101,83,47,.12)' : 'rgba(255,251,227,.22)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 1 + random() * 7, y + random() * 3 - 1);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

let shadowTexture;
export function addContactShadow(scene, x, z, width, depth, opacity = .38) {
  if (!shadowTexture) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const shade = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
    shade.addColorStop(0, '#100e08');
    shade.addColorStop(.46, '#100e08a0');
    shade.addColorStop(1, '#100e0800');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 64, 64);
    shadowTexture = new THREE.CanvasTexture(canvas);
    shadowTexture.colorSpace = THREE.SRGBColorSpace;
  }
  const geometry = new THREE.PlaneGeometry(width, depth, 5, 5).rotateX(-Math.PI / 2);
  const vertices = geometry.attributes.position;
  for (let index = 0; index < vertices.count; index++) {
    const px = x + vertices.getX(index);
    const pz = z + vertices.getZ(index);
    vertices.setXYZ(index, px, getTerrainHeight(px, pz) + .012, pz);
  }
  scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    map: shadowTexture, transparent: true, opacity, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1,
  })));
}

function buildTerrain() {
  const segments = 112;
  const geometry = new THREE.PlaneGeometry(2, 2, segments, segments).rotateX(-Math.PI / 2);
  const vertices = geometry.attributes.position;
  const normals = geometry.attributes.normal;
  const trail = new Float32Array(vertices.count);
  const normal = new THREE.Vector3();
  const spread = t => t * (32 + 132 * t * t);
  for (let index = 0; index < vertices.count; index++) {
    const x = spread(vertices.getX(index));
    const z = spread(vertices.getZ(index)) - 26 * vertices.getZ(index) ** 2;
    vertices.setXYZ(index, x, getTerrainHeight(x, z), z);
    getTerrainNormal(x, z, normal);
    normals.setXYZ(index, normal.x, normal.y, normal.z);
    trail[index] = Math.min(1.8, trailDistance(x, z));
  }
  geometry.setAttribute('aTrail', new THREE.BufferAttribute(trail, 1));
  return geometry;
}

const skyPalette = [['uZenith', 'zenith'], ['uHorizon', 'horizon'], ['uLower', 'lower'], ['uSun', 'sun']];

function lightingAt(minutes) {
  const left = minutes < DEFAULT_TIME ? LIGHTING[0] : LIGHTING[1];
  const right = minutes < DEFAULT_TIME ? LIGHTING[1] : LIGHTING[2];
  return [left, right, THREE.MathUtils.smoothstep(minutes, left.minutes, right.minutes)];
}

function paintSky(uniforms, minutes, left, right, mix) {
  for (const [uniform, key] of skyPalette) uniforms[uniform].value.copy(left[key]).lerp(right[key], mix);
  uniforms.uSunDirection.value.copy(left.sunPosition).lerp(right.sunPosition, mix).normalize();
  uniforms.uNight.value = THREE.MathUtils.lerp(left.night, right.night, mix);
  uniforms.uSunset.value = Math.exp(-(((minutes - DEFAULT_TIME) / 85) ** 2));
}

export function createEnvironment(scene, paper) {
  const uniforms = {
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uLower: { value: new THREE.Color() },
    uTurf: { value: new THREE.Color() },
    uSun: { value: new THREE.Color() },
    uSunDirection: { value: new THREE.Vector3() },
    uFog: { value: new THREE.Color() },
    uFogDensity: { value: 0 },
    uNight: { value: 0 },
    uSunset: { value: 0 },
    uTime: { value: 0 },
    uHDR: { value: 0 },
    uProbe: { value: 0 },
    uPaper: { value: paper },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 40, 22), new THREE.ShaderMaterial({
    uniforms, vertexShader: skyVertex, fragmentShader: skyFragment,
    side: THREE.BackSide, depthTest: true, depthFunc: THREE.LessEqualDepth, depthWrite: false, fog: false,
  }));
  sky.name = '三维天空';
  sky.frustumCulled = false;
  sky.renderOrder = 1;
  const terrain = new THREE.Mesh(buildTerrain(), new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), ...uniforms },
    vertexShader: terrainVertex, fragmentShader: terrainFragment, lights: true,
  }));
  terrain.receiveShadow = true;

  const fog = new THREE.FogExp2(0xe4cc8e, .0145);
  const daylight = new THREE.DirectionalLight();
  const hemisphere = new THREE.HemisphereLight();
  const bounce = new THREE.DirectionalLight(0xe2b285, .27);
  bounce.position.set(2, 3, 5);
  scene.fog = fog;
  scene.add(sky, terrain, daylight, daylight.target, hemisphere, bounce);

  let time = DEFAULT_TIME;
  let targetTime = time;
  let nightMix = 0;
  let wind = 1;
  function update(dt, elapsed, camera) {
    time = THREE.MathUtils.damp(time, targetTime, 3.3, dt);
    if (Math.abs(time - targetTime) < .025) time = targetTime;
    const [left, right, mix] = lightingAt(time);
    paintSky(uniforms, time, left, right, mix);
    for (const [uniform, key] of [['uTurf', 'turf'], ['uFog', 'fog']]) {
      uniforms[uniform].value.copy(left[key]).lerp(right[key], mix);
    }
    nightMix = uniforms.uNight.value;
    wind = THREE.MathUtils.lerp(left.wind, right.wind, mix);
    uniforms.uTime.value = elapsed;
    sky.position.copy(camera.position);
    if (!daylight.castShadow) daylight.position.copy(left.sunPosition).lerp(right.sunPosition, mix);
    daylight.color.copy(uniforms.uSun.value);
    daylight.intensity = THREE.MathUtils.lerp(left.sunPower, right.sunPower, mix);
    fog.density = THREE.MathUtils.lerp(left.fogDensity, right.fogDensity, mix);
    uniforms.uFogDensity.value = fog.density;
    fog.color.copy(uniforms.uFog.value);
    hemisphere.color.copy(left.hemi).lerp(right.hemi, mix);
    hemisphere.groundColor.copy(left.ambientGround).lerp(right.ambientGround, mix);
    hemisphere.intensity = THREE.MathUtils.lerp(left.ambientPower, right.ambientPower, mix) * (1 - .16 * uniforms.uHDR.value);
    bounce.color.set(0xe2b285).lerp(right.hemi, .8 * nightMix);
    bounce.intensity = THREE.MathUtils.lerp(.27, .13, nightMix);
  }

  return {
    terrain, daylight, uniforms, update,
    get minutes() { return time; },
    get nightMix() { return nightMix; },
    get wind() { return wind; },
    setTime(minutes, immediate = false) {
      targetTime = THREE.MathUtils.clamp(minutes, LIGHTING[0].minutes, LIGHTING[2].minutes);
      if (immediate) time = targetTime;
    },
    makeSkyProbe() {
      const capture = new THREE.Scene();
      const palette = Object.fromEntries(skyPalette.map(([key]) => [key, { value: new THREE.Color() }]));
      const probe = {
        ...palette, uSunDirection: { value: new THREE.Vector3() }, uNight: { value: 0 }, uSunset: { value: 0 },
        uTime: { value: 0 }, uHDR: { value: .78 }, uProbe: { value: 1 },
      };
      const sample = new THREE.Mesh(sky.geometry, new THREE.ShaderMaterial({
        uniforms: probe, vertexShader: skyVertex, fragmentShader: skyFragment,
        side: THREE.BackSide, depthTest: true, depthFunc: THREE.LessEqualDepth, depthWrite: false,
        fog: false, toneMapped: false,
      }));
      sample.frustumCulled = false;
      capture.add(sample);
      return { scene: capture, setTime(minutes) { paintSky(probe, minutes, ...lightingAt(minutes)); } };
    },
  };
}
