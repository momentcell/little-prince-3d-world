import * as THREE from '../vendor/three/three.module.min.js';
import { DEFAULT_TIME, LIGHTING, getTerrainHeight, getTerrainNormal, seededRandom, trailDistance } from './config.js';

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
    return .54*valueNoise(p) + .27*valueNoise(p*2.03+11.0)
      + .13*valueNoise(p*4.17+27.0) + .06*valueNoise(p*8.71+41.0);
  }
`;

const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const skyFragment = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uLower;
  uniform vec3 uSun;
  uniform vec3 uSunDirection;
  uniform float uNight;
  uniform float uTime;
  varying vec3 vDirection;
  ${noise}

  float starField(vec2 uv, float scale, float cutoff) {
    vec2 cell = floor(uv * scale);
    vec2 point = .22 + .56 * vec2(hash(cell + 37.7), hash(cell + 49.1));
    vec2 offset = fract(uv * scale) - point;
    float seed = hash(cell + 8.3);
    float radius = mix(.047, .135, hash(cell + 110.0));
    float glow = 1.0-smoothstep(.009, radius, length(offset));
    return glow * smoothstep(cutoff, 1.0, seed) * (.84 + .16*sin(uTime*1.45+seed*131.0));
  }

  void main() {
    vec3 dir = normalize(vDirection);
    float altitude = dir.y;
    float sunDot = max(0.0, dot(dir, uSunDirection));
    float dusk = 1.0 - uNight;
    float vertical = pow(smoothstep(0.005,.72,altitude), .65);
    vec3 col = mix(uHorizon, uZenith, vertical);
    col = mix(col, uLower, smoothstep(0.0,.31,-altitude));
    col += (pow(sunDot, 13.0)*.110 + pow(sunDot, 100.0)*.115)*uSun*dusk;
    col += pow(sunDot, 310.0)*uSun*.14*dusk;
    float disc = smoothstep(.99962, .99987, sunDot);
    col = mix(col, vec3(1.0,.92,.68), disc * dusk * .83);

    float azimuth = atan(dir.x, -dir.z);
    vec2 silk = vec2(azimuth*4.9 + uTime*.004, altitude*24.0);
    silk.y += 1.5*fbm(vec2(azimuth*1.7+2.0,altitude*4.0));
    float billow = fbm(silk + vec2(32.0,4.9)) + .27*fbm(silk*vec2(.60,1.37));
    float cloud = smoothstep(.50,.84,billow) * smoothstep(.012,.10,altitude);
    cloud *= 1.0-smoothstep(.36,.69,altitude);
    vec3 silkColor = mix(vec3(.81,.61,.38), vec3(1.0,.90,.68), .36+.44*sunDot);
    col = mix(col, silkColor, cloud*(.46*dusk + .10*uNight));
    float fringes = smoothstep(.45,.67,billow)*(1.0-smoothstep(.67,.82,billow));
    float bands = fringes * smoothstep(.02,.09,altitude) * (1.0-smoothstep(.22,.53,altitude));
    col = mix(col, col*vec3(.99,.90,.75), bands*.31*dusk);

    if (uNight > .001) {
      vec2 angular = vec2(azimuth, asin(clamp(altitude, -1.0, 1.0)));
      float mist = fbm(angular * vec2(9.0, 21.0) + 6.5);
      vec3 plane = normalize(vec3(.38,.78,.43));
      float galaxy = exp(-pow(dot(dir,plane)*6.9,2.0)) * (.24+.76*mist);
      float visibility = smoothstep(.015,.22,altitude);
      float stars = starField(angular, 74.0, .79)*.92 + starField(angular+83.7, 129.0, .81)*.48;
      col += (vec3(.28,.32,.54)*galaxy*.27
         + vec3(.69,.77,1.0)*stars*(.76 + galaxy*.55)) * visibility * uNight;
    }

    col += (hash(gl_FragCoord.xy)*2.0 - 1.0) * .008;
    gl_FragColor = vec4(max(col, 0.0), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const terrainVertex = /* glsl */ `
  attribute float aTrail;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vTrail;
  void main() {
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vTrail = aTrail;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const terrainFragment = /* glsl */ `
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
    float lights = .59+.43*max(0.0,dot(normalize(vNormal),uSunDirection));
    float fibers = texture2D(uPaper, p*.43).g;
    vec3 moss = uTurf * vec3(.48,.60,.36);
    vec3 ochre = uTurf * vec3(.90,.77,.43);
    vec3 col = mix(moss, ochre, smoothstep(.29,.68,broad));
    col *= (.79+.23*fine+.17*fibers)*lights;
    float trail = (1.0-smoothstep(.12,.8,vTrail)) * (.63+.38*valueNoise(p*2.3));
    vec3 soil = mix(vec3(.32,.225,.108), vec3(.074,.085,.115), uNight);
    col = mix(col, soil*(.61+.38*fine+.25*fibers), trail*.66);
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
  const segments = 172;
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
    uTime: { value: 0 },
    uPaper: { value: paper },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(200, 40, 22), new THREE.ShaderMaterial({
    uniforms, vertexShader: skyVertex, fragmentShader: skyFragment,
    side: THREE.BackSide, depthWrite: false, fog: false,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  const terrain = new THREE.Mesh(buildTerrain(), new THREE.ShaderMaterial({
    uniforms, vertexShader: terrainVertex, fragmentShader: terrainFragment,
  }));

  const fog = new THREE.FogExp2(0xe4cc8e, .0145);
  const daylight = new THREE.DirectionalLight();
  const hemisphere = new THREE.HemisphereLight();
  const bounce = new THREE.DirectionalLight(0xe2b285, .27);
  bounce.position.set(2, 3, 5);
  scene.fog = fog;
  scene.add(sky, terrain, daylight, hemisphere, bounce);

  let time = DEFAULT_TIME;
  let targetTime = time;
  let nightMix = 0;
  let wind = 1;
  const sunDirection = uniforms.uSunDirection.value;

  function update(dt, elapsed, camera) {
    time = THREE.MathUtils.damp(time, targetTime, 3.3, dt);
    if (Math.abs(time - targetTime) < .025) time = targetTime;
    const left = time < DEFAULT_TIME ? LIGHTING[0] : LIGHTING[1];
    const right = time < DEFAULT_TIME ? LIGHTING[1] : LIGHTING[2];
    const mix = THREE.MathUtils.smoothstep(time, left.minutes, right.minutes);
    for (const [uniform, key] of [
      ['uZenith', 'zenith'], ['uHorizon', 'horizon'], ['uLower', 'lower'],
      ['uTurf', 'turf'], ['uSun', 'sun'], ['uFog', 'fog'],
    ]) {
      uniforms[uniform].value.copy(left[key]).lerp(right[key], mix);
    }
    nightMix = THREE.MathUtils.lerp(left.night, right.night, mix);
    wind = THREE.MathUtils.lerp(left.wind, right.wind, mix);
    uniforms.uNight.value = nightMix;
    uniforms.uTime.value = elapsed;
    sky.position.copy(camera.position);
    daylight.position.copy(left.sunPosition).lerp(right.sunPosition, mix);
    sunDirection.copy(daylight.position).normalize();
    daylight.color.copy(uniforms.uSun.value);
    daylight.intensity = THREE.MathUtils.lerp(left.sunPower, right.sunPower, mix);
    fog.density = THREE.MathUtils.lerp(left.fogDensity, right.fogDensity, mix);
    uniforms.uFogDensity.value = fog.density;
    fog.color.copy(uniforms.uFog.value);
    hemisphere.color.copy(left.hemi).lerp(right.hemi, mix);
    hemisphere.groundColor.copy(left.ambientGround).lerp(right.ambientGround, mix);
    hemisphere.intensity = THREE.MathUtils.lerp(left.ambientPower, right.ambientPower, mix);
    bounce.color.set(0xe2b285).lerp(right.hemi, .8 * nightMix);
    bounce.intensity = THREE.MathUtils.lerp(.27, .13, nightMix);
  }

  return {
    terrain, uniforms, update,
    get nightMix() { return nightMix; },
    get wind() { return wind; },
    setTime(minutes, immediate = false) {
      targetTime = THREE.MathUtils.clamp(minutes, LIGHTING[0].minutes, LIGHTING[2].minutes);
      if (immediate) time = targetTime;
    },
  };
}
