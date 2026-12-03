import * as THREE from '../vendor/three/three.module.min.js';
import { LANDMARKS, groundPosition, seededRandom } from './config.js';
import { addContactShadow } from './environment.js';
import { TRAVELER_LETTER } from './letter-data.js';

const TWO_PI = Math.PI * 2;

function part(parent, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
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

function makeRose(parent, mats, scale = 1) {
  const rose = new THREE.Group();
  parent.add(rose);
  rose.scale.setScalar(scale);
  const stem = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(-.031, .12, .009),
    new THREE.Vector3(-.02, .25, -.015), new THREE.Vector3(.027, .37, 0),
  ]);
  part(rose, new THREE.TubeGeometry(stem, 12, .012, 6, false), mats.green, 0, 0, 0);
  for (const direction of [-1, 1]) {
    const leaf = new THREE.BufferGeometry();
    leaf.setAttribute('position', new THREE.Float32BufferAttribute([
      -.021, .09, 0, direction * .075, .128, -.016,
      direction * .16, .214, -.004, direction * .081, .191, .035,
      direction * .071, .164, .028,
    ], 3));
    leaf.setAttribute('uv', new THREE.Float32BufferAttribute([.5, 0, 0, .32, .5, 1, 1, .7, .5, .47], 2));
    leaf.setIndex([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]);
    leaf.computeVertexNormals();
    part(rose, leaf, mats.green, 0, direction > 0 ? .036 : 0, 0);
  }
  const random = seededRandom(57);
  for (let layer = 0; layer < 4; layer++) {
    const pieces = 7 - layer;
    const radius = .079 - layer * .018;
    const width = .065 - layer * .009;
    for (let index = 0; index < pieces; index++) {
      const angle = (index / pieces + .037 * layer) * TWO_PI;
      const piece = new THREE.PlaneGeometry(width * 2, .122 - layer * .012, 5, 5);
      const vertices = piece.attributes.position;
      for (let point = 0; point < vertices.count; point++) {
        const u = vertices.getX(point) / width;
        const t = vertices.getY(point) / (.122 - layer * .012) + .5;
        vertices.setXYZ(point, u * width * (.46 + .54 * Math.sin(t * 2.12)),
          t * (.10 - layer * .010) - u * u * .017,
          -.043 + t * .071 - u * u * .025 + Math.sin(u * 9 + index) * t * .003);
      }
      piece.computeVertexNormals();
      const petal = part(rose, piece, mats.petal[(layer + index) % mats.petal.length],
        .025 + Math.sin(angle) * radius,
        .327 + layer * .017 + random() * .015,
        Math.cos(angle) * radius);
      petal.rotation.y = angle;
    }
  }
  return rose;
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

function rosePedestal(scene, mats, uniforms) {
  const place = LANDMARKS.rose;
  const group = onGround(scene, place, '玫瑰玻璃罩');
  addContactShadow(scene, place.x, place.z, 1.85, 1.65);
  cylinder(group, mats.stoneDark, 0, .105, 0, .57, .64, .23, 9).rotation.y = .16;
  cylinder(group, mats.stone, 0, .33, 0, .38, .44, .29, 9);
  cylinder(group, mats.stone, 0, .527, 0, .57, .45, .13, 12).rotation.y = .08;
  cylinder(group, mats.brass, 0, .602, 0, .434, .439, .037, 24);
  const soil = cylinder(group, mats.soil, 0, .623, 0, .364, .363, .046, 19);
  makeRose(soil, mats, 1.15).position.y = .026;
  const profile = [
    [.421, 0], [.430, .034], [.423, .105], [.414, .44], [.404, .59],
    [.374, .686], [.322, .759], [.258, .810], [.175, .845], [.091, .869], [0, .888],
  ].map(point => new THREE.Vector2(...point));
  const glass = clocheGlass(uniforms);
  part(group, new THREE.LatheGeometry(profile, 48), glass, 0, .63, 0).renderOrder = 3;
  part(group, new THREE.SphereGeometry(.049, 16, 12), glass, 0, 1.538, 0).renderOrder = 3;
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

function miniaturePlanet(scene, mats) {
  const place = LANDMARKS.b612;
  const beacon = onGround(scene, place, 'B612 观星牌');
  plaque(beacon, mats, 'B612  观星处', 0, 0, .16);
  const planet = new THREE.Group();
  planet.name = 'B612';
  scene.add(planet);
  const world = new THREE.Group();
  world.rotation.z = -.25;
  world.scale.setScalar(.75);
  planet.add(world);
  const ground = new THREE.IcosahedronGeometry(1.01, 2);
  const vertices = ground.attributes.position;
  const values = [];
  const color = new THREE.Color();
  const low = new THREE.Color(0x905b45);
  const high = new THREE.Color(0xd7a46a);
  const random = seededRandom(9132);
  for (let index = 0; index < vertices.count; index += 3) {
    const y = vertices.getY(index);
    color.copy(low).lerp(high, THREE.MathUtils.clamp(.41 + y * .35 + random() * .33, 0, 1));
    for (let vertex = 0; vertex < 3; vertex++) values.push(...color);
  }
  ground.setAttribute('color', new THREE.Float32BufferAttribute(values, 3));
  part(world, ground, mats.world, 0, 0, 0).scale.set(1.03, .94, .99);
  for (const [x, y, z, size] of [[-.47, .759, .13, .30], [.22, .799, .41, .23]]) {
    const profile = [[.24, 0], [.29, .09], [.18, .76], [.16, .91], [.12, .94], [.101, .69], [0, .54]]
      .map(([radius, height]) => new THREE.Vector2(radius * size * 2, height * size));
    const cone = part(world, new THREE.LatheGeometry(profile, 9), mats.stoneDark, x, y, z);
    cone.rotation.z = -x * .97;
    cylinder(cone, mats.ember, 0, .66 * size, 0, .19 * size, .19 * size, .012, 8);
  }
  const rose = makeRose(world, mats, .64);
  rose.position.set(.38, .81, .16);
  rose.rotation.z = -.34;
  part(rose, new THREE.IcosahedronGeometry(.057, 0), mats.ember, .02, .363, 0);
  return elapsed => {
    planet.position.copy(beacon.position);
    planet.position.y += place.height + Math.sin(elapsed * .51) * .26;
    world.rotation.y = elapsed * .13 + .3;
  };
}

function wing(parent, mats, y, z, span, chord) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -span * .5, -.028, -chord * .34, -span * .45, .041, chord * .32,
    0, .079, chord * .47, span * .45, .041, chord * .32,
    span * .5, -.025, -chord * .37, 0, .055, -chord * .47, 0, .132, -.011,
  ], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([
    0, .12, .05, .8, .5, 1, .95, .8, 1, .12, .5, 0, .5, .47,
  ], 2));
  geometry.setIndex([0, 1, 6, 1, 2, 6, 2, 3, 6, 3, 4, 6, 4, 5, 6, 5, 0, 6]);
  geometry.computeVertexNormals();
  part(parent, geometry, mats.linen, 0, y, z);
  for (const sign of [-1, 1]) {
    bar(parent, mats.wood, [sign * span * .11, y + .105, z - chord * .06],
      [sign * span * .465, y + .035, z - chord * .22], .014);
    const trim = box(parent, mats.rust, sign * span * .421, y + .069, z + .035, .112, .018, chord * .61);
    trim.rotation.z = -sign * .073;
  }
}

function makeWatch(group, mats) {
  const watch = new THREE.Group();
  watch.position.set(-.70, .708, .86);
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

function aviator(scene, mats) {
  const place = LANDMARKS.plane;
  const group = onGround(scene, place, '飞行员的双翼机');
  addContactShadow(scene, place.x, place.z, 4.2, 2.9, .45);
  const frame = new THREE.Group();
  frame.rotation.set(-.06, -.58, -.20);
  frame.position.set(0, .19, 0);
  group.add(frame);
  const body = part(frame, new THREE.CylinderGeometry(.221, .052, 1.88, 7), mats.wood, 0, .32, -.01);
  body.rotation.x = Math.PI / 2;
  const nose = cylinder(frame, mats.rust, 0, .32, .98, .182, .235, .27, 9);
  nose.rotation.x = Math.PI / 2;
  const hub = cylinder(frame, mats.brass, 0, .32, 1.17, .079, .090, .097, 10);
  hub.rotation.x = Math.PI / 2;
  const prop = box(frame, mats.woodDark, 0, .32, 1.225, .082, .84, .045);
  prop.rotation.z = -.70;
  wing(frame, mats, .10, .02, 2.55, .57);
  wing(frame, mats, .84, -.06, 3.20, .70);
  wing(frame, mats, .36, -.86, .88, .30);
  for (const sign of [-1, 1]) {
    for (const offset of [-.19, .16]) {
      bar(frame, mats.woodDark, [sign * 1.02, .15, offset], [sign * 1.18, .88, offset - .10], .024);
    }
    bar(frame, mats.brass, [sign * .28, .19, .46], [sign * .48, -.038, .55], .025);
    const wheel = cylinder(frame, mats.woodDark, sign * .49, -.035, .55, .146, .146, .095, 12);
    wheel.rotation.z = Math.PI / 2;
  }
  const tail = new THREE.Shape();
  tail.moveTo(-.24, 0);
  tail.lineTo(.20, 0);
  tail.lineTo(-.069, .43);
  tail.closePath();
  part(frame, new THREE.ShapeGeometry(tail), mats.rust, 0, .33, -.86).rotation.y = Math.PI / 2;
  box(group, mats.wood, -.70, .322, .88, .24, .65, .24).rotation.z = -.09;
  makeWatch(group, mats);
  plaque(group, mats, '飞行员的怀表', .87, 1.06, .23);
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

function lanterns(scene, mats) {
  const pad = [[2.7, 3.3], [4.0, -.7], [5.7, -3.1], [8.1, -4.4], [7.4, -8.4],
    [5.6, -10.9], [4.7, -14.6], [-3.0, 1.5], [-5.6, -3.5], [-8.1, -5.7], [-10.8, -8.3],
    [6.6, -18.1], [7.8, -22.9], [10.6, -29.5], [11.7, -33.2]];
  const paper = mats.lantern;
  for (const [index, [x, z]] of pad.entries()) {
    const group = onGround(scene, { x, z }, '纸灯笼');
    group.rotation.y = index * .79;
    cylinder(group, mats.stoneDark, 0, .041, 0, .172, .194, .11, 7);
    cylinder(group, mats.wood, 0, .13, 0, .094, .10, .10, 8);
    cylinder(group, paper, 0, .254, 0, .127, .139, .178, 8);
    cylinder(group, mats.woodDark, 0, .352, 0, .090, .148, .047, 8);
    for (let rib = 0; rib < 8; rib++) {
      const angle = TWO_PI * rib / 8;
      const sx = Math.sin(angle);
      const sz = Math.cos(angle);
      bar(group, mats.wood, [sx * .140, .167, sz * .140], [sx * .127, .344, sz * .127], .008);
    }
    const handle = part(group, new THREE.TorusGeometry(.041, .007, 5, 10), mats.woodDark, 0, .393, 0);
    handle.rotation.y = Math.PI * .2;
  }
  return (elapsed, night) => {
    paper.emissiveIntensity = .20 + night * (.98 + .09 * Math.sin(elapsed * 2.4));
  };
}

export function createLandmarks(scene, texture, uniforms) {
  const material = (color, settings = {}) => new THREE.MeshStandardMaterial({
    color, map: texture, bumpMap: texture, bumpScale: .022, roughness: .91, flatShading: true, ...settings,
  });
  const materials = {
    stone: material(0xa59571), stoneDark: material(0x716759), brass: material(0xba9155, { roughness: .48, metalness: .34 }),
    soil: material(0x59462b), wood: material(0x987044), woodDark: material(0x604832),
    linen: material(0xe0b981, { side: THREE.DoubleSide }), rust: material(0xb26745, { side: THREE.DoubleSide }),
    green: material(0x566b3a, { side: THREE.DoubleSide }),
    world: material(0xffffff, { vertexColors: true }),
    ember: material(0xc95e43, { emissive: 0xfb5639, emissiveIntensity: .63 }),
    lantern: material(0xd0a865, { emissive: 0xfbc474, emissiveIntensity: .2 }),
    cotton: material(0xf3dfb5, { bumpScale: .008 }),
    cottonShade: material(0xd9bd94, { bumpScale: .007 }),
    cottonLight: material(0xffebc5, { bumpScale: .007 }),
    wax: material(0xaa4836, { roughness: .56, bumpScale: .004 }),
    dryWheat: material(0xcfa366),
    petal: [0xb73736, 0xc74945, 0xe06152, 0x9e2c33].map(color => material(color, { side: THREE.DoubleSide })),
  };
  const roseLight = rosePedestal(scene, materials, uniforms);
  const movePlanet = miniaturePlanet(scene, materials);
  aviator(scene, materials);
  const moveDial = sundial(scene, materials);
  const lightLetter = travelerLetter(scene, materials);
  const lightPath = lanterns(scene, materials);
  return {
    update(elapsed, night, sunDirection) {
      roseLight.intensity = night * (1.25 + .18 * Math.sin(elapsed * 2.3));
      movePlanet(elapsed);
      moveDial(sunDirection, night);
      lightLetter(elapsed, night);
      lightPath(elapsed, night);
    },
  };
}
