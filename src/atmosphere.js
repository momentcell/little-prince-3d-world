import * as THREE from '../vendor/three/three.module.min.js';
import { getTerrainHeight, seededRandom } from './config.js?v=9';

function foldedBird() {
  const vertices = [], folds = [], indices = [];
  for (const side of [-1, 1]) {
    const first = folds.length;
    for (const [span, rise, front, back] of [[.026, 0, .18, -.22], [.28, .032, .10, -.13], [.57, .085, -.03, -.10]]) {
      vertices.push(side * span, rise, front, side * span, rise + .042, (front + back) / 2,
        side * span, rise - .022, back);
      folds.push(.79, 1, .48);
    }
    for (let row = 0; row < 2; row++) {
      for (let column = 0; column < 2; column++) {
        const a = first + row * 3 + column;
        indices.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    }
  }
  const base = folds.length;
  vertices.push(0, .023, .32, -.072, 0, .05, 0, -.043, .02, .072, 0, .05,
    0, .093, .055, 0, .012, -.32);
  folds.push(1, .68, .49, .78, 1, .60);
  for (const [a, b] of [[1, 4], [4, 3], [3, 2], [2, 1]]) indices.push(base, base + a, base + b, base + 5, base + b, base + a);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('aFold', new THREE.Float32BufferAttribute(folds, 1));
  geometry.setIndex(indices);
  return geometry;
}

function migratingBirds(scene, time, night, random) {
  const geometry = foldedBird();
  const birds = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
    uniforms: { uTime: time, uNight: night }, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute float aFold;
      attribute float aPhase;
      varying vec2 vPaper;
      void main() {
        float route = fract(uTime * .024 + .30);
        float slope = sin(route * 3.14159);
        vec3 center = vec3(-67.0 + 111.0 * route, 12.3 + 8.1 * slope, -83.0 + 39.0 * route - 8.0 * slope);
        vec3 forward = normalize(vec3(111.0, 0.0, 39.0 - 25.0 * cos(route * 3.14159)));
        vec3 side = vec3(forward.z, 0.0, -forward.x);
        float stroke = sin(uTime * (4.0 + aPhase * .22) + aPhase * 6.28);
        float wing = smoothstep(.055, .57, abs(position.x));
        float angle = wing * (.12 + .54 * stroke);
        vec3 paper = vec3(position.x * cos(angle), position.y + abs(position.x) * sin(angle), position.z);
        vec3 local = (instanceMatrix * vec4(paper, 1.0)).xyz;
        local.y += .34 * sin(uTime * .88 + aPhase * 9.0);
        vec3 world = center + side * local.x + forward * local.z + vec3(0.0, local.y, 0.0);
        vPaper = vec2(aFold * (.85 + .15 * stroke), smoothstep(.02, .13, route) * (1.0 - smoothstep(.84, .98, route)));
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      varying vec2 vPaper;
      void main() {
        vec3 white = mix(vec3(.75, .63, .45), vec3(1.0, .97, .86), vPaper.x);
        white = mix(white, vec3(.32, .42, .61) * vPaper.x, uNight);
        gl_FragColor = vec4(white, vPaper.y * (.97 - .40 * uNight));
        #include <colorspace_fragment>
      }
    `,
  }), 16);
  const shape = new THREE.Object3D();
  const phases = [];
  for (let index = 0; index < birds.count; index++) {
    const row = Math.ceil(index / 2);
    shape.position.set((index % 2 ? -1 : 1) * row * 1.31 + random() * .55,
      (random() - .5) * 1.9 - row * .13, -row * 1.31 + random() * .87);
    shape.scale.setScalar(.86 + random() * .38);
    shape.updateMatrix();
    birds.setMatrixAt(index, shape.matrix);
    phases.push(random());
  }
  geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(new Float32Array(phases), 1));
  birds.name = '折纸雁群';
  birds.frustumCulled = false;
  scene.add(birds);
}

function meadowFireflies(scene, time, night, player, random, hdr) {
  const points = [], pulses = [];
  const groves = [[0, 0], [-5, 6], [8, -7], [-14, -9], [-19, 6], [17, 5], [7, -20], [21, -26]];
  for (const [x, z] of groves) {
    for (let count = 0; count < 21; count++) {
      const angle = random() * Math.PI * 2;
      const radius = Math.sqrt(random()) * 5.1;
      const px = x + Math.sin(angle) * radius, pz = z + Math.cos(angle) * radius;
      points.push(px, getTerrainHeight(px, pz) + .24 + random() * 1.20, pz);
      pulses.push(random(), random());
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute('aPulse', new THREE.Float32BufferAttribute(pulses, 2));
  const flies = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: { uTime: time, uNight: night, uPlayerPos: player, uHDR: hdr },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uNight;
      uniform vec3 uPlayerPos;
      attribute vec2 aPulse;
      varying float vSpark;
      void main() {
        float t = uTime * (.53 + aPulse.x * .49) + aPulse.y * 31.4;
        float rise = fract(uTime * (.085 + aPulse.x * .071) + aPulse.y);
        float brush = 1.0 - smoothstep(.45, 2.55, distance(position.xz, uPlayerPos.xz));
        vec3 p = position + vec3(.31 * sin(t), rise * .53 + .11 * sin(t * .63), .27 * cos(t * .81));
        p.y += brush * (.49 + .25 * sin(t * 5.9));
        p.xz += brush * (p.xz - uPlayerPos.xz) * .18;
        vec4 view = viewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp((34.0 + aPulse.y * 29.0) / max(1.0, -view.z), 2.0, 17.0);
        gl_Position = projectionMatrix * view;
        float drift = smoothstep(0.0, .19, rise) * (1.0 - smoothstep(.78, 1.0, rise));
        vSpark = drift * smoothstep(.35, .75, uNight) * pow(.58 + .42 * sin(t * 3.18), 1.7);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vSpark;
      uniform float uHDR;
      void main() {
        float d = distance(gl_PointCoord, vec2(.5)) * 2.0;
        float halo = max(0.0, 1.0 - d);
        float core = exp(-23.0 * d * d);
        vec3 color = mix(vec3(.97, .47, .13), vec3(1.0, .91, .56), core) * (1.0 + .92 * uHDR * core);
        gl_FragColor = vec4(color, vSpark * (.61 * halo * halo + .38 * core));
        #include <colorspace_fragment>
      }
    `,
  }));
  flies.name = '夜间萤火';
  flies.visible = false;
  scene.add(flies);
  return flies;
}

function shootingStar(scene, audio, random, hdr) {
  const uniforms = {
    uFlight: { value: 0 }, uOrigin: { value: new THREE.Vector3() },
    uForward: { value: new THREE.Vector3() }, uSide: { value: new THREE.Vector3() }, uHDR: hdr,
  };
  const star = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 32, 1), new THREE.ShaderMaterial({
    uniforms, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uFlight;
      uniform vec3 uForward;
      uniform vec3 uSide;
      uniform vec3 uOrigin;
      varying vec3 vStroke;
      void main() {
        float t = uFlight - .29 * (1.0 - uv.x);
        vec3 p = uOrigin + uForward * 54.0 + uSide * (38.0 * t - 19.0);
        p.y += 19.0 - 9.0 * t + 2.6 * sin(t * 3.14159) + position.y * (.19 + .16 * uv.x);
        vStroke = vec3(uv, smoothstep(0.0, .14, t) * (1.0 - smoothstep(.87, 1.05, t)));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vStroke;
      uniform float uHDR;
      void main() {
        float edge = 1.0 - abs(vStroke.y * 2.0 - 1.0);
        float pigment = .83 + .17 * sin(vStroke.x * 119.0 + vStroke.y * 17.0);
        float alpha = pow(edge, 1.65) * pow(vStroke.x, 1.8) * vStroke.z * pigment;
        gl_FragColor = vec4(vec3(1.0, .69, .30) * (1.0 + .83 * uHDR * vStroke.x), alpha);
        #include <colorspace_fragment>
      }
    `,
  }));
  star.name = '金色流星';
  star.frustumCulled = false;
  star.visible = false;
  scene.add(star);
  let next = Infinity;
  let start = -Infinity;
  return (elapsed, night, camera) => {
    if (night <= .73) {
      next = Infinity;
      start = -Infinity;
      star.visible = false;
      return;
    }
    if (next === Infinity) next = elapsed + 15 + random() * 10;
    if (elapsed >= next) {
      start = elapsed;
      next = elapsed + 15 + random() * 10;
      uniforms.uOrigin.value.copy(camera.position);
      const forward = camera.getWorldDirection(uniforms.uForward.value);
      forward.y = 0;
      if (forward.lengthSq() < .01) forward.set(0, 0, -1);
      forward.normalize();
      uniforms.uSide.value.set(-forward.z, 0, forward.x);
      audio.shootingStar();
    }
    uniforms.uFlight.value = (elapsed - start) / 1.65;
    star.visible = uniforms.uFlight.value < 1.34;
  };
}

export function createAtmosphere(scene, audio, hdr) {
  const time = { value: 0 }, night = { value: 0 }, player = { value: new THREE.Vector3() };
  const random = seededRandom(61206);
  migratingBirds(scene, time, night, random);
  const fireflies = meadowFireflies(scene, time, night, player, random, hdr);
  const updateStar = shootingStar(scene, audio, random, hdr);
  return {
    update(elapsed, darkness, camera) {
      time.value = elapsed;
      night.value = darkness;
      player.value.copy(camera.position);
      fireflies.visible = darkness > .35;
      updateStar(elapsed, darkness, camera);
    },
  };
}

export function savePostcard(frame, onFailure) {
  const card = document.createElement('canvas');
  card.width = frame.width;
  card.height = frame.height;
  const ink = card.getContext('2d');
  ink.drawImage(frame, 0, 0);
  const margin = Math.round(Math.min(card.width, card.height) * .035);
  ink.font = `500 ${Math.max(13, margin * .72)}px Georgia, "Microsoft YaHei", serif`;
  ink.textAlign = 'right';
  ink.textBaseline = 'bottom';
  ink.shadowColor = '#22170ec9';
  ink.shadowBlur = margin * .39;
  ink.fillStyle = '#fff0ce';
  ink.fillText('B612 · 麦田漫步', card.width - margin, card.height - margin);
  card.toBlob(png => {
    if (!png) { onFailure(); return; }
    const url = URL.createObjectURL(png);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'B612-麦田明信片.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }, 'image/png');
}
