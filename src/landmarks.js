import * as THREE from '../vendor/three/three.module.min.js';
import { LANDMARKS, ROSE_VALLEY, getTerrainHeight, groundPosition, rosePathDistance, seededRandom } from './config.js?v=9';
import { addContactShadow } from './environment.js?v=9';
import { TRAVELER_LETTER } from './letter-data.js?v=9';
import { plantBatch, quadrant } from './paper-plants.js?v=9';

const TWO_PI = Math.PI * 2;

function part(parent, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = material.isMeshStandardMaterial && !material.transparent;
  mesh.receiveShadow = true;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function box(parent, material, x, y, z, width, height, depth) {
  return part(parent, new THREE.BoxGeometry(width, height, depth), material, x, y, z);
}

function cylinder(parent, material, x, y, z, high, low, depth, segments = 14) {
  return part(parent, new THREE.CylinderGeometry(high, low, depth, segments), material, x, y, z);
}

function bar(parent, material, a, b, radius) {
  const first = new THREE.Vector3(...a);
  const last = new THREE.Vector3(...b);
  const delta = last.clone().sub(first);
  const mesh = cylinder(parent, material, ...(first.add(last).multiplyScalar(.5)), radius, radius, delta.length(), 6);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  return mesh;
}

function onGround(scene, place, name) {
  const group = new THREE.Group();
  group.name = name;
  group.position.copy(groundPosition(place.x, place.z));
  scene.add(group);
  return group;
}

function canvasMap(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function plaque(group, mats, name, x, z, yaw = 0, font = 'bold 36px "Microsoft YaHei", sans-serif') {
  const mount = new THREE.Group();
  mount.position.set(x, -.018, z);
  mount.rotation.y = yaw;
  group.add(mount);
  box(mount, mats.wood, 0, .25, 0, .052, .54, .045);
  const board = box(mount, mats.woodDark, 0, .50, .012, .55, .213, .056);
  board.rotation.z = .024;
  const map = canvasMap(320, 120, ctx => {
    ctx.fillStyle = '#65452b';
    ctx.fillRect(0, 0, 320, 120);
    const random = seededRandom(185);
    for (let index = 0; index < 490; index++) {
      ctx.fillStyle = index % 2 ? '#c3915422' : '#21170929';
      ctx.fillRect(random() * 320, random() * 120, random() * 100 + 15, .7 + random() * 2);
    }
    ctx.strokeStyle = '#d5ab6a';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(7, 8, 305, 103);
    ctx.fillStyle = '#ffe4a9';
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 160, 62);
  });
  part(mount, new THREE.PlaneGeometry(.525, .191), new THREE.MeshBasicMaterial({ map }), 0, .50, .042).rotation.z = .024;
  return mount;
}

function propMount(parent, name) {
  const mount = new THREE.Group();
  mount.name = name;
  parent.add(mount);
  return mount;
}

function propMarker(mount, color, height = .44) {
  const marker = propMount(mount, '纸艺地标标记');
  const paper = new THREE.MeshStandardMaterial({ color, roughness: .95 });
  const sign = part(marker, new THREE.OctahedronGeometry(.136), paper, 0, height, 0);
  sign.scale.set(.95, 1.22, .43);
  cylinder(marker, paper, 0, height * .40, 0, .022, .026, height * .8, 7);
  return marker;
}

function glowTexture() {
  return canvasMap(64, 64, ctx => {
    const glow = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
    glow.addColorStop(0, '#fff7e4');
    glow.addColorStop(.21, '#fff1c4bc');
    glow.addColorStop(.52, '#ffd78e38');
    glow.addColorStop(1, '#ffc06300');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 64, 64);
  });
}

function softGlow(parent, texture, color, size) {
  const spark = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture, color: new THREE.Color(color).multiplyScalar(1.55), blending: THREE.AdditiveBlending, opacity: .5, depthWrite: false,
  }));
  spark.scale.setScalar(size);
  parent.add(spark);
  return spark;
}

function clocheGlass(uniforms) {
  const glass = new THREE.MeshPhysicalMaterial({
    transparent: true, opacity: .16, color: 0xfff8ec, roughness: .07, metalness: .04,
    clearcoat: 1, clearcoatRoughness: .06, depthWrite: false, side: THREE.FrontSide,
  });
  glass.onBeforeCompile = shader => {
    shader.uniforms.uGlassNight = uniforms.uNight;
    shader.uniforms.uGlassSunDirection = uniforms.uSunDirection;
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', /* glsl */ `
      #include <common>
      uniform float uGlassNight;
      uniform vec3 uGlassSunDirection;
    `).replace('#include <opaque_fragment>', /* glsl */ `
      vec3 viewNormal = normalize(normal);
      vec3 viewDirection = normalize(vViewPosition);
      vec3 lightDirection = normalize(mat3(viewMatrix) * uGlassSunDirection);
      vec3 glassUp = mat3(viewMatrix) * vec3(0.0, 1.0, 0.0);
      float fresnel = pow(1.0 - abs(dot(viewNormal, viewDirection)), 2.6);
      float sheen = pow(max(0.0, dot(reflect(-lightDirection, viewNormal), viewDirection)), 13.0);
      float lowerGlass = 1.0 - smoothstep(-0.57, 0.36, dot(viewNormal, glassUp));
      vec3 daylight = vec3(1.0, 0.87, 0.66);
      vec3 moonlight = mix(vec3(0.43, 0.59, 0.82), vec3(0.86, 0.24, 0.22), lowerGlass * 0.22);
      vec3 reflectionTint = mix(daylight, moonlight, uGlassNight);
      outgoingLight = mix(reflectionTint, min(outgoingLight, vec3(0.93)), 0.16);
      diffuseColor.a = diffuseColor.a * mix(0.29, 0.20, uGlassNight)
        + fresnel * mix(0.43, 0.22, uGlassNight) + sheen * mix(0.18, 0.075, uGlassNight);
      #include <opaque_fragment>
    `);
  };
  return glass;
}

function rosePedestal(scene, mats, uniforms, props) {
  const place = LANDMARKS.rose;
  const group = onGround(scene, place, '玫瑰玻璃罩');
  addContactShadow(scene, place.x, place.z, 1.85, 1.65);
  const mount = propMount(group, 'rose-pedestal');
  const placeholder = propMount(mount, '玫瑰纸艺标记');
  const stone = new THREE.MeshStandardMaterial({ color: 0x9b876e, roughness: .94 });
  const pigment = new THREE.MeshStandardMaterial({ color: 0xb73b37, roughness: .93 });
  cylinder(placeholder, stone, 0, .11, 0, .56, .62, .22, 10);
  cylinder(placeholder, stone, 0, .395, 0, .411, .382, .47, 10);
  cylinder(placeholder, stone, 0, .77, 0, .014, .017, .27, 5);
  part(placeholder, new THREE.IcosahedronGeometry(.082, 0), pigment, 0, .94, 0);
  props.add('rose-pedestal', { place, mount, placeholder, hiRes: true });

  const profile = [
    [.421, 0], [.430, .034], [.423, .105], [.414, .44], [.404, .59],
    [.374, .686], [.322, .759], [.258, .810], [.175, .845], [.091, .869], [0, .888],
  ].map(([radius, y]) => new THREE.Vector2(radius, y * .957));
  const glass = clocheGlass(uniforms);
  const dome = part(group, new THREE.LatheGeometry(profile, 48), glass, 0, .63, 0);
  dome.name = '玻璃罩 Fresnel';
  dome.renderOrder = 3;
  part(group, new THREE.SphereGeometry(.049, 16, 12), glass, 0, 1.50, 0).renderOrder = 3;
  const lip = new THREE.MeshBasicMaterial({ color: 0xffe5bd, transparent: true, opacity: .36, depthWrite: false });
  const rim = part(group, new THREE.TorusGeometry(.422, .0055, 8, 48), lip, 0, .635, 0);
  rim.rotation.x = Math.PI / 2;
  rim.renderOrder = 4;
  plaque(group, mats, '玻璃罩下的玫瑰', .79, .29, -.24);
  const light = new THREE.PointLight(0xff6551, 0, 3.3);
  light.position.set(0, .91, .11);
  group.add(light);
  return light;
}

function miniaturePlanet(scene, mats, props, halo) {
  const place = LANDMARKS.b612;
  const beacon = onGround(scene, place, 'B612 观星牌');
  plaque(beacon, mats, 'B612  观星处', 0, 0, .16);
  const planet = propMount(scene, 'B612');
  const world = propMount(planet, 'b612-planet');
  world.rotation.z = -.25;
  const placeholder = propMount(world, 'B612 纸艺标记');
  const pigment = new THREE.MeshStandardMaterial({ color: 0xaa745a, roughness: .96, flatShading: true });
  part(placeholder, new THREE.IcosahedronGeometry(.77, 1), pigment, 0, 0, 0).castShadow = false;
  const embers = [];
  props.add('b612-planet', {
    place, mount: world, placeholder, hiRes: true, castShadow: false,
    installed(model) {
      const craters = [];
      model.traverse(node => { if (node.name.startsWith('EmberMount')) craters.push(node); });
      craters.sort((a, b) => a.name.localeCompare(b.name));
      for (const [index, node] of craters.entries()) {
        if (embers[index]) node.add(embers[index]);
        else embers[index] = softGlow(node, halo, 0xff7942, .16);
      }
    },
  });
  return (elapsed, night) => {
    planet.position.copy(beacon.position);
    planet.position.y += place.height + Math.sin(elapsed * .51) * .26;
    world.rotation.y = elapsed * .13 + .3;
    embers.forEach((glow, index) => { glow.material.opacity = .28 + night * .45 + .10 * Math.sin(elapsed * 2.1 + index); });
  };
}

function makeWatch(group, mats) {
  const watch = new THREE.Group();
  watch.position.set(.91, .715, .96);
  watch.rotation.x = Math.PI / 2 - .48;
  watch.rotation.y = -.24;
  group.add(watch);
  cylinder(watch, mats.brass, 0, 0, 0, .155, .158, .038, 24);
  const face = canvasMap(192, 192, ctx => {
    ctx.fillStyle = '#ebce98';
    ctx.fillRect(0, 0, 192, 192);
    ctx.strokeStyle = '#63472c';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(96, 96, 84, 0, TWO_PI);
    ctx.stroke();
    ctx.fillStyle = '#473421';
    for (let i = 0; i < 12; i++) {
      const angle = i / 12 * TWO_PI;
      ctx.beginPath();
      ctx.arc(96 + Math.sin(angle) * 69, 96 - Math.cos(angle) * 69, 2.5, 0, TWO_PI);
      ctx.fill();
    }
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(139, 123);
    ctx.lineTo(96, 96);
    ctx.lineTo(96, 39);
    ctx.stroke();
  });
  const dial = part(watch, new THREE.CircleGeometry(.137, 32), new THREE.MeshBasicMaterial({ map: face }), 0, .024, 0);
  dial.rotation.x = -Math.PI / 2;
  const windingRing = part(watch, new THREE.TorusGeometry(.027, .008, 6, 12), mats.brass, 0, 0, -.177);
  windingRing.rotation.x = -Math.PI / 2;
}

function aviator(scene, mats, props) {
  const place = LANDMARKS.plane;
  const group = onGround(scene, place, '飞行员的双翼机');
  addContactShadow(scene, place.x, place.z, 4.2, 2.9, .45);
  const frame = propMount(group, 'biplane');
  frame.rotation.y = -.58;
  let propeller;
  const axis = new THREE.Vector3(0, .20, 1).normalize();
  props.add('biplane', {
    place, mount: frame, placeholder: propMarker(frame, 0xc3a278), hiRes: true,
    installed(model) {
      const blade = model.getObjectByName('Propeller');
      if (blade && propeller) blade.quaternion.copy(propeller.quaternion);
      propeller = blade;
    },
  });
  const stump = cylinder(group, mats.wood, .91, .334, .99, .173, .195, .67, 12);
  stump.rotation.z = -.04;
  cylinder(group, mats.woodDark, .91, .673, .99, .169, .178, .025, 12);
  makeWatch(group, mats);
  plaque(group, mats, '飞行员的怀表', 1.45, .80, .23);
  return (dt, wind) => { propeller?.rotateOnAxis(axis, -dt * (.68 + wind * .88)); };
}

function sundial(scene, mats) {
  const place = LANDMARKS.sundial;
  const group = onGround(scene, place, '四点钟日晷');
  addContactShadow(scene, place.x, place.z, 1.9, 1.75);
  cylinder(group, mats.stoneDark, 0, .08, 0, .61, .67, .18, 9);
  cylinder(group, mats.stone, 0, .38, 0, .36, .45, .48, 8).rotation.y = .14;
  cylinder(group, mats.stone, 0, .651, 0, .53, .48, .135, 18);
  const map = canvasMap(320, 320, ctx => {
    ctx.fillStyle = '#a6814b';
    ctx.fillRect(0, 0, 320, 320);
    ctx.strokeStyle = '#49351f';
    for (const radius of [148, 139, 83]) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(160, 160, radius, 0, TWO_PI);
      ctx.stroke();
    }
    ctx.font = 'bold 23px Georgia, serif';
    ctx.fillStyle = '#3d2e21';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let index = 0; index < 12; index++) {
      const angle = index / 12 * TWO_PI;
      const numeral = ['XII','I','II','III','IV','V','VI','VII','VIII','IX','X','XI'][index];
      ctx.fillText(numeral, 160 + Math.sin(angle) * 109, 160 - Math.cos(angle) * 109);
    }
  });
  part(group, new THREE.CircleGeometry(.495, 36), new THREE.MeshBasicMaterial({ map }),
    0, .721, 0).rotation.x = -Math.PI / 2;
  const gnomon = new THREE.Shape();
  gnomon.moveTo(-.28, 0);
  gnomon.lineTo(.29, 0);
  gnomon.lineTo(-.067, .27);
  gnomon.closePath();
  const hand = part(group, new THREE.ExtrudeGeometry(gnomon, { depth: .027, bevelEnabled: false }), mats.brass, 0, .723, 0);
  const shadow = part(group, new THREE.ShapeGeometry(gnomon),
    new THREE.MeshBasicMaterial({ color: 0x322417, opacity: .45, transparent: true, side: THREE.DoubleSide, depthWrite: false }),
    0, .723, 0);
  shadow.scale.set(.92, .72, 1);
  plaque(group, mats, '下午四点', .70, .37, -.14);
  return (sunDirection, night) => {
    hand.rotation.y = -.24;
    shadow.rotation.set(-Math.PI / 2, 0, Math.atan2(-sunDirection.z, sunDirection.x) + .32);
    shadow.material.opacity = .47 * (1 - night);
  };
}

function letterStump(group) {
  const bark = canvasMap(192, 192, ctx => {
    ctx.fillStyle = '#705238';
    ctx.fillRect(0, 0, 192, 192);
    const random = seededRandom(621);
    for (let index = 0; index < 650; index++) {
      const x = random() * 194;
      const y = random() * 224 - 26;
      ctx.lineWidth = .45 + random() * 3.6;
      ctx.strokeStyle = index % 3 ? '#3a2a1d45' : '#c0966352';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + random() * 5 - 2.5, y + random() * 61 + 8);
      ctx.stroke();
    }
  });
  const rimRadius = .326;
  const facets = 18;
  function rimScale(x, z) {
    const angle = Math.atan2(z, x);
    return 1 + .032 * Math.sin(angle * 7) + .029 * Math.sin(angle * 11 + .6);
  }
  const trunk = new THREE.CylinderGeometry(rimRadius, .364, .48, facets, 2, true);
  const points = trunk.attributes.position;
  for (let index = 0; index < points.count; index++) {
    const x = points.getX(index);
    const z = points.getZ(index);
    const roughEdge = rimScale(x, z);
    points.setXYZ(index, x * roughEdge, points.getY(index), z * roughEdge);
  }
  trunk.computeVertexNormals();
  part(group, trunk, new THREE.MeshStandardMaterial({
    color: 0xc0a583, roughness: .95, map: bark, bumpMap: bark, bumpScale: .038, flatShading: true,
  }), 0, .235, 0);

  const cut = canvasMap(208, 208, ctx => {
    ctx.fillStyle = '#ac8459';
    ctx.fillRect(0, 0, 208, 208);
    const random = seededRandom(97);
    for (let ring = 10; ring < 109; ring += 4 + random() * 3) {
      ctx.lineWidth = .7 + random() * 1.1;
      ctx.strokeStyle = ring % 3 > 1 ? '#79573759' : '#e9bb7959';
      ctx.beginPath();
      for (let piece = 0; piece <= 54; piece++) {
        const angle = piece / 54 * TWO_PI;
        const radius = ring + 1.7 * Math.cos(angle * 4 + ring * .035) + 1.3 * Math.sin(angle * 7);
        const x = 100 + Math.cos(angle) * radius;
        const y = 108 + Math.sin(angle) * radius * .963;
        if (piece === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = '#5d412e9c';
    ctx.lineWidth = 1.4;
    for (const angle of [.81, 2.92, 4.82]) {
      ctx.beginPath();
      ctx.moveTo(104 + Math.cos(angle) * 104, 104 + Math.sin(angle) * 104);
      ctx.lineTo(104 + Math.cos(angle - .068) * 87, 104 + Math.sin(angle - .068) * 87);
      ctx.lineTo(104 + Math.cos(angle + .034) * 65, 104 + Math.sin(angle + .034) * 65);
      ctx.stroke();
    }
  });
  const cap = new THREE.CircleGeometry(rimRadius, facets, -Math.PI / 2);
  const edge = cap.attributes.position;
  for (let index = 1; index < edge.count; index++) {
    const x = edge.getX(index);
    const y = edge.getY(index);
    const scale = rimScale(x, -y);
    edge.setXY(index, x * scale, y * scale);
  }
  part(group, cap, new THREE.MeshStandardMaterial({
    color: 0xe9cfab, roughness: .93, map: cut, bumpMap: cut, bumpScale: .01,
  }), 0, .475, 0).rotation.x = -Math.PI / 2;
}

function letterEnvelope(group, mats) {
  const packet = new THREE.Group();
  packet.name = '火漆信封';
  packet.position.set(.031, .49, .021);
  packet.rotation.set(-.037, -.30, .038);
  group.add(packet);
  box(packet, mats.cotton, 0, .002, 0, .41, .022, .275);
  for (const [material, vertices] of [
    [mats.cottonShade, [[-.205,.013,-.132], [-.205,.013,.132], [.061,.027,.011]]],
    [mats.cottonShade, [[.205,.014,.132], [.205,.014,-.132], [-.061,.027,.011]]],
    [mats.cotton, [[-.205,.014,.135], [.205,.014,.135], [0,.028,-.056]]],
    [mats.cottonLight, [[-.205,.014,-.136], [0,.036,.057], [.205,.014,-.136]]],
  ]) {
    const fold = new THREE.BufferGeometry();
    fold.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flat(), 3));
    fold.setAttribute('uv', new THREE.Float32BufferAttribute(vertices.flatMap(([x, , z]) => [x / .41 + .5, z / .275 + .5]), 2));
    fold.computeVertexNormals();
    part(packet, fold, material, 0, 0, 0);
  }
  const seal = cylinder(packet, mats.wax, .012, .036, .039, .037, .043, .016, 15);
  seal.rotation.y = .14;
  const ink = canvasMap(100, 100, ctx => {
    ctx.fillStyle = '#9e4733';
    ctx.fillRect(0, 0, 100, 100);
    ctx.strokeStyle = '#ce8160';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(50, 50, 40, 0, TWO_PI);
    ctx.stroke();
    ctx.fillStyle = '#f1b997';
    ctx.font = 'bold 55px KaiTi, SimSun, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(TRAVELER_LETTER.seal, 50, 52);
  });
  const stamp = part(packet, new THREE.CircleGeometry(.033, 24), new THREE.MeshStandardMaterial({
    color: 0xffdbc5, roughness: .66, map: ink,
  }), .012, .045, .039);
  stamp.rotation.x = -Math.PI / 2;
  const weight = cylinder(packet, mats.brass, .148, .029, .094, .035, .038, .026, 16);
  part(weight, new THREE.TorusGeometry(.025, .0027, 6, 18), mats.woodDark, 0, .014, 0).rotation.x = -Math.PI / 2;
}

function dryWheat(group, mats) {
  const grains = new THREE.SphereGeometry(1, 6, 4);
  const vertical = new THREE.Vector3(0, 1, 0);
  for (const [start, end] of [
    [[-.13,.502,.156], [-.27,.542,-.153]],
    [[-.157,.501,.144], [-.31,.524,-.120]],
    [[-.117,.508,.166], [-.215,.536,-.171]],
  ]) {
    bar(group, mats.dryWheat, start, end, .003);
    const root = new THREE.Vector3(...start);
    const tip = new THREE.Vector3(...end);
    const along = tip.clone().sub(root).normalize();
    const across = new THREE.Vector3(-along.z, 0, along.x).normalize();
    for (let row = 0; row < 4; row++) {
      for (const side of [-1, 1]) {
        const center = root.clone().lerp(tip, .72 + row * .083).addScaledVector(across, side * .009);
        const direction = along.clone().addScaledVector(across, side * .56).normalize();
        const grain = part(group, grains, mats.dryWheat, ...center);
        grain.quaternion.setFromUnitVectors(vertical, direction);
        grain.scale.set(.007, .018 - row * .0011, .006);
      }
    }
  }
}

function travelerLetter(scene, mats) {
  const place = LANDMARKS.letter;
  const group = onGround(scene, place, '远方旅人的信');
  addContactShadow(scene, place.x + .08, place.z + .03, 1.36, 1.19, .46);
  letterStump(group);
  letterEnvelope(group, mats);
  dryWheat(group, mats);
  const label = plaque(group, mats, '远方旅人的信', .39, .50, -.55, 'bold 37px KaiTi, "Kaiti SC", "Microsoft YaHei", serif');
  label.position.y += groundPosition(place.x + label.position.x, place.z + label.position.z).y - group.position.y;

  const halo = canvasMap(64, 64, ctx => {
    const gradient = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    gradient.addColorStop(0, '#fff4c1d9');
    gradient.addColorStop(.18, '#fdda88a3');
    gradient.addColorStop(.45, '#f5ba4260');
    gradient.addColorStop(1, '#e7a33800');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
  });
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: halo, opacity: .45, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.position.set(.032, .81, .023);
  glow.scale.setScalar(.108);
  group.add(glow);
  const light = new THREE.PointLight(0xffc47c, 0, 2.3);
  light.position.set(.05, .78, .047);
  group.add(light);
  return (elapsed, night) => {
    const pulse = Math.sin(elapsed * 1.35);
    glow.position.y = .80 + pulse * .049;
    glow.material.opacity = .28 + .075 * pulse + .22 * night;
    light.intensity = night * (.48 + .09 * pulse);
  };
}

function starWater(uniforms) {
  const ripple = { value: 0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0x405879, roughness: .24, metalness: .21, envMapIntensity: 1.14,
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { uWellTime: uniforms.uTime, uWellNight: uniforms.uNight, uRipple: ripple });
    shader.vertexShader = shader.vertexShader.replace('#include <common>',
      '#include <common>\nvarying vec2 vPool;').replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvPool = position.xy;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', /* glsl */
      "#include <common>\nuniform float uWellTime;\nuniform float uWellNight;\nuniform float uRipple;\nvarying vec2 vPool;")
      .replace('#include <color_fragment>', /* glsl */
        "#include <color_fragment>\n" +
        "vec2 current = vPool + .009*vec2(sin(vPool.y*29.0+uWellTime),sin(vPool.x*25.0-uWellTime));\n" +
        "float radius = length(current);\n" +
        "float waves = .5+.5*sin(67.0*radius-uWellTime*4.0);\n" +
        "vec2 grid = current*vec2(31.0,41.0);\n" +
        "float grain = fract(sin(dot(floor(grid),vec2(39.6,63.19)))*23432.653);\n" +
        "float starlight = step(.72,grain)*(.66+.34*sin(grain*24.0+uWellTime*2.1));\n" +
        "starlight *= 1.0-smoothstep(.022,.20,length(fract(grid)-.5));\n" +
        "diffuseColor.rgb = mix(vec3(.056,.080,.095),vec3(.025,.054,.106),uWellNight) * " +
        "(.65+.43*(1.0-smoothstep(.30,.49,radius)));\n")
      .replace('#include <normal_fragment_maps>', "#include <normal_fragment_maps>\n" +
        "normal = normalize(normal + vec3(.055*sin(31.0*current.x-uWellTime),.049*cos(38.0*current.y+uWellTime),0.0));")
      .replace('#include <emissivemap_fragment>', "#include <emissivemap_fragment>\n" +
        "totalEmissiveRadiance += vec3(.45,.55,.77)*(.18*uWellNight + .16*uRipple*pow(waves,7.0)) + " +
        "vec3(1.17,.97,.62)*starlight*(.13+.89*uWellNight+.36*uRipple);");
  };
  material.customProgramCacheKey = () => 'well-starlight-reflections';
  const pool = new THREE.Mesh(new THREE.CircleGeometry(.475, 64), material);
  pool.name = '井中星光水纹';
  pool.rotation.x = -Math.PI / 2;
  pool.receiveShadow = true;
  return { pool, ripple };
}

function wellLandmark(scene, mats, uniforms, props) {
  const place = LANDMARKS.well;
  const group = onGround(scene, place, '沙漠星光水井');
  const mount = propMount(group, 'star-well');
  addContactShadow(scene, place.x, place.z, 1.84, 1.68);
  plaque(group, mats, '沙漠星光水井', .92, .55, -.08);
  const water = starWater(uniforms);
  let started = -Infinity;
  props.add('star-well', {
    place, mount, placeholder: propMarker(mount, 0x9da6a0), hiRes: true,
    installed(model) { model.getObjectByName('WaterMount')?.add(water.pool); },
  });
  return {
    draw(elapsed) { started = elapsed; },
    update(elapsed) {
      const age = elapsed - started;
      water.ripple.value = age < 3.65 ? Math.min(1, age * 7) * Math.exp(-age * 1.11) : 0;
    },
  };
}

function lampLandmark(scene, mats, props, halo) {
  const place = LANDMARKS.lamp;
  const group = onGround(scene, place, '点灯人孤岛街灯');
  const mount = propMount(group, 'lamppost');
  mount.rotation.y = .26;
  plaque(group, mats, '点灯人的街灯', .83, .46, -.12);
  addContactShadow(scene, place.x, place.z, 1.49, 1.28);
  let flame;
  const light = new THREE.PointLight(0xffb76e, 0, 6.8);
  light.name = '街灯暖光';
  group.add(light);
  let lit = true;
  props.add('lamppost', {
    place, mount, placeholder: propMarker(mount, 0xdbac68, .75), hiRes: true,
    installed(model) {
      const glassless = model.getObjectByName('FlameMount');
      if (!glassless) return;
      if (!flame) {
        flame = softGlow(glassless, halo, 0xffc480, .44);
        flame.name = '街灯纸焰';
      }
      glassless.add(flame, light);
    },
  });
  return {
    get lit() { return lit; },
    toggle() { lit = !lit; return lit; },
    update(elapsed, night) {
      if (!flame) return;
      const flicker = .91 + .09 * Math.sin(elapsed * 7.6) * Math.cos(elapsed * 3.2);
      flame.visible = lit;
      flame.material.opacity = flicker * (.46 + night * .46);
      flame.scale.set(.42, flicker * .57, 1);
      light.intensity = lit ? flicker * (.38 + 3.2 * night) : 0;
    },
  };
}

function snakeSign(group, mats) {
  const stand = propMount(group, '蛇与帽子木牌');
  stand.position.set(.79, 0, .20);
  stand.rotation.y = -.19;
  box(stand, mats.wood, 0, .21, 0, .051, .44, .048);
  box(stand, mats.woodDark, 0, .405, .012, .43, .206, .049);
  const drawing = canvasMap(256, 128, ctx => {
    ctx.fillStyle = '#725031';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#cc9d5f';
    ctx.lineWidth = 2;
    ctx.strokeRect(7, 8, 242, 112);
    ctx.strokeStyle = '#f3ce8e';
    ctx.lineWidth = 4.4;
    ctx.beginPath();
    ctx.moveTo(30, 88);
    ctx.bezierCurveTo(66, 84, 80, 85, 111, 47);
    ctx.bezierCurveTo(130, 20, 153, 34, 172, 58);
    ctx.bezierCurveTo(185, 75, 210, 74, 228, 87);
    ctx.quadraticCurveTo(130, 102, 30, 88);
    ctx.stroke();
  });
  part(stand, new THREE.PlaneGeometry(.404, .186), new THREE.MeshBasicMaterial({ map: drawing }), 0, .405, .038);
}

function sheepLandmark(scene, mats, props, halo) {
  const place = LANDMARKS.sheep;
  const group = onGround(scene, place, '装小羊的纸箱');
  const mount = propMount(group, 'sheep-box');
  addContactShadow(scene, place.x, place.z, 1.51, 1.19);
  snakeSign(group, mats);
  let breathing;
  let started = -Infinity;
  props.add('sheep-box', {
    place, mount, placeholder: propMarker(mount, 0xc79e67),
    installed(model) {
      const inside = model.getObjectByName('BreathingMount');
      if (!inside) return;
      breathing = [-.271, 0, .273].map((x, index) => {
        const glow = softGlow(inside, halo, 0xffc982, .18);
        glow.position.set(x, index === 1 ? .051 : .025, .006);
        glow.name = '箱中呼吸微光';
        return glow;
      });
    },
  });
  return {
    listen(elapsed) { started = elapsed; },
    update(elapsed, night) {
      if (!breathing) return;
      const pulse = Math.exp(-Math.max(0, elapsed - started) * 1.65);
      breathing.forEach((glow, index) => {
        glow.material.opacity = (.41 + .14 * Math.sin(elapsed * 1.8 + index * .38)) * (.48 + .37 * night) + .47 * pulse;
      });
    },
  };
}

function instancedProp(source, placements, name) {
  const group = new THREE.Group();
  source.updateMatrixWorld(true);
  const matrix = new THREE.Matrix4();
  source.traverse(child => {
    if (!child.isMesh) return;
    const batch = new THREE.InstancedMesh(child.geometry, child.material, placements.length);
    batch.name = name;
    batch.castShadow = batch.receiveShadow = true;
    for (const [i, placement] of placements.entries()) batch.setMatrixAt(i, matrix.multiplyMatrices(placement, child.matrixWorld));
    batch.computeBoundingSphere();
    group.add(batch);
  });
  return group;
}

function driftingPetals(group, placements, uniforms, random) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-.054,0,0, 0,.015,-.084, .062,0,0, 0,0,.082, 0,.023,0], 3));
  geometry.setIndex([0,1,4,1,2,4,2,3,4,3,0,4]);
  const seeds = new Float32Array(54);
  const petals = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
    uniforms, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWind;
      attribute float aPetal;
      varying float vFade;
      varying vec3 vWorld;
      void main() {
        float phase = fract(uTime * (.073 + .048*aPetal) + aPetal*7.29);
        float t = phase * 6.283;
        float angle = uTime * (1.8+aPetal) + aPetal*41.0;
        vec3 paper = position;
        paper.xz = mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*paper.xz;
        paper.xy = mat2(cos(angle*.63),-sin(angle*.63),sin(angle*.63),cos(angle*.63))*paper.xy;
        vec3 local = (instanceMatrix*vec4(paper,1.0)).xyz;
        local += vec3(uWind*(phase-.5)*2.6, .19+1.03*sin(phase*3.14159), .42*sin(t+aPetal*18.0));
        vWorld = (modelMatrix*vec4(local,1.0)).xyz;
        vFade = smoothstep(.0,.17,phase) * (1.0-smoothstep(.8,1.0,phase)) * (.66+.34*cos(angle)*cos(angle));
        gl_Position = projectionMatrix*viewMatrix*vec4(vWorld,1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uFog;
      uniform float uFogDensity;
      uniform float uNight;
      varying float vFade;
      varying vec3 vWorld;
      void main() {
        vec3 red = mix(vec3(.69,.16,.13),vec3(.22,.087,.12),uNight);
        float fog = 1.0-exp(-pow(length(cameraPosition-vWorld)*uFogDensity,1.45));
        gl_FragColor = vec4(mix(red,uFog,fog), vFade * .89);
        #include <colorspace_fragment>
      }
    `,
  }), seeds.length);
  for (let i = 0; i < petals.count; i++) {
    seeds[i] = random();
    petals.setMatrixAt(i, placements[Math.floor(random() * placements.length)]);
  }
  geometry.setAttribute('aPetal', new THREE.InstancedBufferAttribute(seeds, 1));
  petals.name = '花谷纸瓣';
  petals.frustumCulled = false;
  group.add(petals);
}

function roseGarden(scene, mats, props, uniforms, coarse, culling) {
  const place = ROSE_VALLEY;
  const group = onGround(scene, place, '五千朵玫瑰谷');
  const [ex, ez] = place.entrance;
  const entry = onGround(scene, { x: ex - .08, z: ez + 1.00 }, '玫瑰谷入口');
  plaque(entry, mats, '五千朵玫瑰', 0, 0, -1.18);
  const fenceMount = propMount(group, 'garden-fence');
  const dummy = new THREE.Object3D();
  const pose = (x, z, yaw, scale, tilt = 0) => {
    dummy.position.set(x, getTerrainHeight(place.x + x, place.z + z) - group.position.y, z);
    dummy.rotation.set(0, yaw, tilt, 'YXZ');
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  };
  const random = seededRandom(5000);
  const flowers = [];
  for (let row = -43; row <= 43; row++) {
    for (let column = -56; column <= 56; column++) {
      const x = column * .152 + (random() - .5) * .099;
      const z = row * .153 + (random() - .5) * .105;
      const a = Math.atan2(z / place.rz, x / place.rx);
      const edge = .97 + .055 * Math.sin(a * 3 + .7) + .038 * Math.cos(a * 7);
      if (Math.hypot(x / place.rx, z / place.rz) > edge) continue;
      const trail = rosePathDistance(place.x + x, place.z + z);
      if (trail < .64) continue;
      flowers.push({ x, z, trail, seed: random() });
    }
  }
  flowers.sort((a, b) => a.seed - b.seed);
  const chosen = flowers.slice(0, coarse ? 2200 : 5000);
  const shades = [0xffc9af,0xffffe9,0xff888d,0xffc1d8,0xf4b2b1,0xffe1c7].map(color => new THREE.Color(color));
  const inWorld = chosen.map(({ x, z, trail, seed }) => ({ trail,
    pose: pose(x, z, random() * TWO_PI, (.71 + seed*.38 + .07*Math.sin(x*.55+z*.90)) * (coarse ? 1.22 : 1),
      (random() - .5) * .24) }));
  inWorld.sort((a, b) => a.trail - b.trail);
  const front = coarse ? 0 : 1000;
  for (const [tier, assigned] of [[0, inWorld.slice(0, front)], [1, inWorld.slice(front)]]) {
    if (!assigned.length) continue;
    const file = `rose-lod${tier}`;
    const mount = propMount(group, file);
    props.add(file, {
      place, mount, castShadow: false, receiveShadow: false, fadeScale: 1,
      build: source => plantBatch(source, assigned.map(point => point.pose), shades, uniforms,
        'rose', tier, tier ? '花谷远景玫瑰' : '步道近景玫瑰', tier ? { region: quadrant, culling } : undefined),
      installed() {
        if (tier === 1) driftingPetals(group, inWorld.map(point => point.pose), uniforms, random);
      },
    });
  }

  const fence = [];
  for (let segment = 0; segment < 16; segment++) {
    if (segment === 0 || segment === 8) continue;
    const theta = segment * TWO_PI / 16 + .034 * Math.sin(segment * 2.8);
    const x = Math.cos(theta) * place.rx * 1.027, z = Math.sin(theta) * place.rz * 1.033;
    const yaw = Math.atan2(-place.rz * Math.cos(theta), -place.rx * Math.sin(theta));
    const dx = Math.cos(yaw) * .79, dz = -Math.sin(yaw) * .79;
    const adjacent = getTerrainHeight(place.x + x + dx, place.z + z + dz) - getTerrainHeight(place.x + x - dx, place.z + z - dz);
    fence.push(pose(x, z, yaw, .92 + random()*.13, Math.atan2(adjacent, 1.58)));
  }
  props.add('garden-fence', { place, mount: fenceMount, build: source => instancedProp(source, fence, '花谷纸木围栏') });
}

function sunsetChair(scene, mats, props) {
  const place = LANDMARKS.chair;
  const group = onGround(scene, place, '四十四次日落的小木椅');
  const mount = propMount(group, 'sunset-chair');
  mount.rotation.y = .84;
  addContactShadow(scene, place.x, place.z, 1.05, .93, .44);
  props.add('sunset-chair', { place, mount, placeholder: propMarker(mount, 0xc09565) });
  let started = Infinity;
  return {
    move(elapsed) { if (started === Infinity) started = elapsed; },
    update(elapsed) {
      const slide = THREE.MathUtils.smootherstep(elapsed - started, 0, 1.05);
      mount.position.set(-.089 * slide, 0, -.078 * slide);
    },
  };
}

function lanterns(scene, mats) {
  const pad = [[2.7, 3.3], [4.0, -.7], [5.7, -3.1], [8.1, -4.4], [7.4, -8.4],
    [5.6, -10.9], [4.7, -14.6], [-3.0, 1.5], [-5.6, -3.5], [-8.1, -5.7], [-10.8, -8.3],
    [6.6, -18.1], [7.8, -22.9], [10.6, -29.5], [11.7, -33.2],
    [-13.7, -7.7], [-18.0, -2.1], [-19.1, 3.8], [-15.8, 7.8], [-10.4, 9.4], [-5.2, 8.4], [-1.8, 6.5],
    [10.55, -2.9], [10.08, 2.2], [13.08, 7.07], [16.08, 5.93], [19.38, 2.64],
    [22.92, 3.71], [25.81, 6.43], [28.71, .9], [28.62, -4.9],
    [26.74, -14.0], [24.9, -21.3], [22.8, -24.1], [18.0, -27.0], [12.9, -25.9]];
  const paper = mats.lantern;
  const template = new THREE.Group();
  cylinder(template, mats.stoneDark, 0, .041, 0, .172, .194, .11, 7);
  cylinder(template, mats.wood, 0, .13, 0, .094, .10, .10, 8);
  cylinder(template, paper, 0, .254, 0, .127, .139, .178, 8);
  cylinder(template, mats.woodDark, 0, .352, 0, .090, .148, .047, 8);
  for (let rib = 0; rib < 8; rib++) {
    const angle = TWO_PI * rib / 8;
    const sx = Math.sin(angle), sz = Math.cos(angle);
    bar(template, mats.wood, [sx * .140, .167, sz * .140], [sx * .127, .344, sz * .127], .008);
  }
  const handle = part(template, new THREE.TorusGeometry(.041, .007, 5, 10), mats.woodDark, 0, .393, 0);
  handle.rotation.y = Math.PI * .2;
  const matrices = [];
  const stance = new THREE.Object3D();
  for (const [index, [x, z]] of pad.entries()) {
    stance.position.copy(groundPosition(x, z));
    stance.rotation.y = index * .79;
    stance.updateMatrix();
    matrices.push(stance.matrix.clone());
  }
  scene.add(instancedProp(template, matrices, '纸灯笼路径'));
  return (elapsed, night) => {
    paper.emissiveIntensity = .20 + night * (.98 + .09 * Math.sin(elapsed * 2.4));
  };
}

export function createLandmarks(scene, texture, uniforms, props, plantUniforms, coarse, culling) {
  const material = (color, settings = {}) => new THREE.MeshStandardMaterial({
    color, map: texture, bumpMap: texture, bumpScale: .022, roughness: .91, flatShading: true, ...settings,
  });
  const materials = {
    stone: material(0xa59571), stoneDark: material(0x716759), brass: material(0xba9155, { roughness: .48, metalness: .34 }),
    wood: material(0x987044), woodDark: material(0x604832),
    lantern: material(0xd0a865, { emissive: 0xfbc474, emissiveIntensity: .2 }),
    cotton: material(0xf3dfb5, { bumpScale: .008 }),
    cottonShade: material(0xd9bd94, { bumpScale: .007 }),
    cottonLight: material(0xffebc5, { bumpScale: .007 }),
    wax: material(0xaa4836, { roughness: .56, bumpScale: .004 }),
    dryWheat: material(0xcfa366),
  };
  const halo = glowTexture();
  const roseLight = rosePedestal(scene, materials, uniforms, props);
  const movePlanet = miniaturePlanet(scene, materials, props, halo);
  const turnPropeller = aviator(scene, materials, props);
  const moveDial = sundial(scene, materials);
  const lightLetter = travelerLetter(scene, materials);
  const lightPath = lanterns(scene, materials);
  const well = wellLandmark(scene, materials, uniforms, props);
  const lamp = lampLandmark(scene, materials, props, halo);
  const sheep = sheepLandmark(scene, materials, props, halo);
  roseGarden(scene, materials, props, plantUniforms, coarse, culling);
  const chair = sunsetChair(scene, materials, props);
  let lastFrame = 0;
  return {
    get lampLit() { return lamp.lit; },
    drawWater() { well.draw(lastFrame); },
    toggleLamp: lamp.toggle,
    listenToSheep() { sheep.listen(lastFrame); },
    moveChair() { chair.move(lastFrame); },
    update(elapsed, night, sunDirection, wind) {
      const dt = Math.min(.12, elapsed - lastFrame);
      lastFrame = elapsed;
      roseLight.intensity = night * (1.25 + .18 * Math.sin(elapsed * 2.3));
      movePlanet(elapsed, night);
      turnPropeller(dt, wind);
      moveDial(sunDirection, night);
      lightLetter(elapsed, night);
      lightPath(elapsed, night);
      well.update(elapsed);
      lamp.update(elapsed, night);
      sheep.update(elapsed, night);
      chair.update(elapsed);
    },
  };
}
