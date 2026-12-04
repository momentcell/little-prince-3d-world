import * as THREE from '../vendor/three/three.module.min.js';
import { CLASSIC_VIEW, LANDMARKS, ROSE_VALLEY, getTerrainHeight, getTerrainNormal, seededRandom, trailDistance } from './config.js?v=9';
import { boundPlantBatch, buildPlantChunks, plantBatch, quadrant } from './paper-plants.js?v=9';

const { prince, fox, rose, sundial, plane, letter, well, lamp, sheep, chair } = LANDMARKS;
const clearings = [
  [prince, .54], [fox, .42], [rose, rose.radius + .55], [sundial, sundial.radius + .42],
  [plane, plane.radius + .65], [letter, letter.radius + .45],
  [well, 1.4], [lamp, 1.25], [sheep, .99], [chair, .92],
];

const fieldChunk = (x, z) => x*x + z*z <= 14**2 ? 'center' : quadrant(x, z);

function distanceToClearing(x, z) {
  const valley = ROSE_VALLEY;
  if (Math.hypot((x - valley.x) / valley.rx, (z - valley.z) / valley.rz) < 1.025) return -1;
  let clearance = Infinity;
  for (const [place, radius] of clearings) {
    const dx = x - place.x;
    const dz = z - place.z;
    const distanceSquared = dx * dx + dz * dz;
    if (distanceSquared < radius * radius) return -1;
    const edge = radius + .45;
    if (distanceSquared < edge * edge) clearance = Math.min(clearance, Math.sqrt(distanceSquared) - radius);
  }
  return clearance;
}

const bladeVertex = /* glsl */ `
  uniform float uTime;
  uniform float uWind;
  uniform vec3 uPlayerPos;
  attribute float aSeed;
  attribute float aPart;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vBladeColor;
  varying vec2 vUv;
  varying float vPart;
  varying float vHeight;
  void main() {
    vec3 base = (modelMatrix * instanceMatrix * vec4(0.0,0.0,0.0,1.0)).xyz;
    vec3 world = (modelMatrix * instanceMatrix * vec4(position,1.0)).xyz;
    mat3 model = mat3(modelMatrix * instanceMatrix);
    vec3 axisScale = vec3(length(model[0]),length(model[1]),length(model[2]));
    vec3 localNormal = normalize(normal / axisScale);
    vNormal = normalize(mat3(model[0]/axisScale.x,model[1]/axisScale.y,model[2]/axisScale.z) * localNormal);
    float flex = max(0.0, position.y);
    flex *= flex;
    float gust = sin(base.x*.36 + base.z*.19 - uTime*1.96);
    gust = .48 + .38*gust + .15*sin(base.z*.71 - uTime*2.66 + aSeed*4.0);
    float lean = flex*axisScale.y*gust*uWind;
    world.x += lean*.51;
    world.z += lean*(.11 + .13*sin(aSeed*47.0+uTime*2.58));
    world.y -= lean*.20;
    vec2 fromPlayer = base.xz - uPlayerPos.xz;
    float playerDistance = length(fromPlayer);
    float brush = (1.0-smoothstep(.12,.68,playerDistance)) * flex;
    world.xz += fromPlayer / max(.12,playerDistance) * brush * .38;
    world.y -= brush * axisScale.y * .38;
    vBladeColor = instanceColor;
    vUv = uv;
    vWorld = world;
    vPart = aPart;
    vHeight = position.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(world,1.0);
  }
`;

const bladeFragment = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uSunDirection;
  uniform vec3 uTurf;
  uniform vec3 uFog;
  uniform float uFogDensity;
  uniform float uNight;
  uniform float uSunset;
  uniform float uOpacity;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying vec3 vBladeColor;
  varying vec2 vUv;
  varying float vPart;
  varying float vHeight;
  void main() {
    vec3 normal = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 eye = normalize(cameraPosition-vWorld);
    float lambert = max(0.0, dot(normal,uSunDirection));
    float transmit = max(0.0, dot(-normal,uSunDirection));
    float inLight = pow(max(0.0,dot(-eye,uSunDirection)),2.3);
    float rim = pow(1.0-abs(dot(normal,eye)),2.3);
    float up = smoothstep(.03,.95,vHeight);
    float margin = pow(abs(vUv.x-.5)*2.0,4.0);
    float vein = .95+.09*sin(vUv.x*36.0) + .13*exp(-pow((vUv.x-.50)*34.0,2.0));
    vec3 color = vBladeColor * mix(.25,1.21,up) * (.67+.48*lambert) * vein;
    color += vBladeColor * uSun * (.14 + .82*transmit) * inLight * up * (1.0-uNight) * (1.0 + .22*uSunset);
    color += uSun * (.10*rim+.095*margin) * (up*.81+.19) * (1.0-uNight);
    color += uSun * vPart * (.08+.12*lambert) * mix(1.0,0.32,uNight);
    float tinyGrain = fract(sin(dot(gl_FragCoord.xy,vec2(17.13,41.71)))*45961.9);
    color *= .95+ .10*tinyGrain;
    color = mix(color, color*.34 + uTurf*(.19+.09*up),uNight);
    float fog = 1.0-exp(-pow(length(vWorld-cameraPosition)*uFogDensity,1.45));
    color = mix(color,uFog,fog*.93);
    color /= 1.0 + max(vec3(0.0), color - 0.85) * 0.9;
    color = min(color, vec3(0.98));
    gl_FragColor = vec4(color,uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function plantGeometry(wheat) {
  const vertices = [];
  const uv = [];
  const parts = [];
  const indices = [];

  function vertex(x, y, z, u, v, part = 0) {
    vertices.push(x, y, z);
    uv.push(u, v);
    parts.push(part);
    return parts.length - 1;
  }

  const widths = wheat ? [.105, .095, .077, .062, .012] : [.27, .54, .48, .28, .008];
  const heights = wheat ? [0, .29, .54, .79, 1.13] : [0, .26, .54, .79, 1.0];
  for (let row = 0; row < widths.length; row++) {
    const y = heights[row];
    for (let column = -1; column <= 1; column++) {
      const x = column * widths[row];
      const z = (wheat ? .44 : 1.9) * y * y + (1 - Math.abs(column)) * widths[row] * .31;
      vertex(x, y, z, (column + 1) * .5, y);
    }
    if (row === 0) continue;
    for (let column = 0; column < 2; column++) {
      const a = (row - 1) * 3 + column;
      const b = a + 3;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }

  if (wheat) {
    for (let row = 0; row < 6; row++) {
      const y = .68 + row * .073;
      const width = .48 - row * .044;
      for (const side of [-1, 1]) {
        const z = y * y * .44 + side * .22;
        const a = vertex(0, y, z, .5, y, 1);
        const b = vertex(side * width, y + .061, z + .16, 1, y, 1);
        const c = vertex(side * width * .58, y + .115, z + .34, 0, y, 1);
        const d = vertex(side * width * .17, y + .088, z - .03, .4, y, 1);
        const awn = vertex(side * width * 1.09, y + .207, z + .48, 1, y, 1);
        indices.push(a, b, c, a, c, d, b, awn, c);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function scatter(parent, material, wheat, count, random, { first = 0, last = 1, widthScale = 1, culling } = {}) {
  const geometry = plantGeometry(wheat);
  const transforms = new Float32Array(count * 16);
  const colors = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const axis = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const tilt = new THREE.Quaternion();
  const rotation = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const palette = (wheat
    ? [0xc2a152, 0x9e8644, 0xdac280, 0xd0a857, 0x99904c]
    : [0x536140, 0x778449, 0x8a904c, 0x687544, 0xa5a15e, 0x58663b, 0x989957]
  ).map(hex => new THREE.Color(hex));
  let index = 0;
  while (index < count) {
    const fraction = THREE.MathUtils.lerp(first, last, index / count);
    let radius;
    let x;
    let z;
    if (fraction < .24) {
      x = random() * 11 - 5.5;
      z = random() * 13 - 8;
      radius = Math.hypot(x, z);
    } else {
      const outer = fraction < .43 ? 15 : fraction < .77 ? 36 : 69;
      const inner = fraction < .43 ? 1.15 : fraction < .77 ? 10 : 25;
      const a = random() * Math.PI * 2;
      radius = Math.sqrt(inner * inner + random() * (outer * outer - inner * inner));
      x = radius * Math.cos(a);
      z = radius * Math.sin(a);
    }
    const clearance = distanceToClearing(x, z);
    if (clearance < 0) continue;
    const trail = trailDistance(x, z);
    if (trail < .61 && random() < .82 - trail) continue;
    const meadowPatch = .5 + .5 * Math.sin(x * .31 + z * .27 + Math.sin(z * .51));
    if (wheat && meadowPatch < .34 && random() < .78) continue;
    const atCamera = Math.hypot(x - CLASSIC_VIEW.x, z - CLASSIC_VIEW.z);
    const insideFrame = z > .30 && z < 4.15 && Math.abs(x) < 1.95;
    if (wheat && insideFrame) continue;

    let height = wheat ? .37 + random() * .32 : .14 + random() ** 1.8 * .31;
    if (radius > 25) height *= 1.23;
    if (trail < .7) height *= .55;
    if (insideFrame) height *= .79;
    if (atCamera < .85) height *= .60 + atCamera * .32;
    height *= THREE.MathUtils.lerp(.18, 1, THREE.MathUtils.smoothstep(clearance, 0, .45));
    const width = (wheat ? .021 + random() * .025 : .028 + random() * .036) * widthScale;
    position.set(x, getTerrainHeight(x, z) - .010, z);
    getTerrainNormal(x, z, normal);
    tilt.setFromUnitVectors(axis, normal);
    rotation.setFromAxisAngle(axis, random() * Math.PI * 2).premultiply(tilt);
    scale.set(width, height, width * (1 + random() * .7));
    matrix.compose(position, rotation, scale);
    matrix.toArray(transforms, index * 16);
    color.copy(palette[Math.floor(random() * palette.length)]);
    color.multiplyScalar(.73 + .36 * random() + .13 * meadowPatch);
    color.toArray(colors, index * 3);
    seeds[index] = random();
    index++;
  }
  const chunkAt = culling && (i => fieldChunk(transforms[i * 16 + 12], transforms[i * 16 + 14]));
  const plants = buildPlantChunks(count, wheat ? '金色麦穗' : '弯曲草叶', chunkAt, (indices, name) => {
    const blade = culling ? geometry.clone() : geometry;
    const batch = new THREE.InstancedMesh(blade, material, indices.length);
    const phases = new Float32Array(indices.length);
    batch.name = name;
    for (const [slot, i] of indices.entries()) {
      batch.setMatrixAt(slot, matrix.fromArray(transforms, i * 16));
      batch.setColorAt(slot, color.fromArray(colors, i * 3));
      phases[slot] = seeds[i];
    }
    blade.setAttribute('aSeed', new THREE.InstancedBufferAttribute(phases, 1));
    boundPlantBatch(batch, wheat ? 1.60 : .80, culling);
    return batch;
  });
  parent.add(plants);
  return { plants, transforms };
}

export function createMeadow(scene, environmentUniforms, props, coarse, culling) {
  const uniforms = {
    ...environmentUniforms,
    uWind: { value: 1 },
    uPlayerPos: { value: new THREE.Vector3(0, 0, 100) },
  };
  const blades = () => new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uOpacity: { value: 1 } },
    vertexShader: bladeVertex, fragmentShader: bladeFragment, side: THREE.DoubleSide,
  });
  const random = seededRandom(61239);
  scatter(scene, blades(), false, coarse ? 21600 : 22000, random, { widthScale: coarse ? 1 : 1.08, culling });
  const gold = [0xffefc1,0xeed6a0,0xffe2a0,0xe6ce9f,0xfff3ca].map(color => new THREE.Color(color));
  const sets = coarse ? [[1, 1800, 0, 1]] : [[0, 650, 0, .155], [1, 3550, .155, 1]];
  for (const [tier, count, first, last] of sets) {
    const mount = new THREE.Group();
    mount.name = `wheat-lod${tier}`;
    scene.add(mount);
    const { plants: placeholder, transforms } = scatter(mount, blades(), true, count, random,
      { first, last, culling: tier ? culling : undefined });
    props.add(`wheat-lod${tier}`, {
      place: tier ? { x: -5.7, z: -4.2 } : CLASSIC_VIEW, mount, placeholder, fadeScale: 1,
      castShadow: false, receiveShadow: false,
      build(source) {
        const position = new THREE.Vector3(), scale = new THREE.Vector3(), rotation = new THREE.Quaternion();
        const matrix = new THREE.Matrix4();
        const placements = [];
        for (let index = 0; index < count; index++) {
          matrix.fromArray(transforms, index * 16);
          matrix.decompose(position, rotation, scale);
          const height = scale.y / .78;
          scale.set(height * (.47 + (index % 7) * .025), height, height * .57);
          placements.push(matrix.compose(position, rotation, scale).clone());
        }
        return plantBatch(source, placements, gold, uniforms, 'wheat', tier,
          tier ? '远景纸艺麦穗' : '近景纸艺麦穗', tier ? { region: fieldChunk, culling } : undefined);
      },
    });
  }
  return {
    uniforms,
    update(position, wind) {
      uniforms.uPlayerPos.value.copy(position);
      uniforms.uWind.value = wind;
    },
  };
}
