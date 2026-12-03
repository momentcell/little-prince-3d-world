import * as THREE from '../vendor/three/three.module.min.js';
import { mergeGeometries } from '../vendor/three/addons/utils/BufferGeometryUtils.js';
import { LANDMARKS, groundPosition, seededRandom } from './config.js';
import { addContactShadow } from './environment.js';
import { HERO_MODELS, harmonizeHeroMaterials, loadHeroModel, mountModelDebug, selectHeroQuality } from './character-models.js';

const sphere = new THREE.SphereGeometry(1, 13, 9);
const faceted = new THREE.IcosahedronGeometry(1, 1);
const vector = (x, y, z) => new THREE.Vector3(x, y, z);

function paperMaterial(texture, color, extra = {}) {
  return new THREE.MeshStandardMaterial({
    color, map: texture, bumpMap: texture, bumpScale: .013, roughness: .93, flatShading: true, ...extra,
  });
}

function rimLight(material, uniforms, tint, strength) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      uPaperSun: uniforms.uSunDirection,
      uPaperNight: uniforms.uNight,
      uRimTint: { value: new THREE.Color(tint) },
      uRimStrength: { value: strength },
    });
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      uniform vec3 uPaperSun;
      uniform vec3 uRimTint;
      uniform float uRimStrength;
      uniform float uPaperNight;
    `).replace('#include <opaque_fragment>', `
      vec3 paperLight = normalize(mat3(viewMatrix) * uPaperSun);
      float paperEdge = pow(1.0 - clamp(dot(normal,normalize(vViewPosition)),0.0,1.0), 2.35);
      outgoingLight += uRimTint * uRimStrength * paperEdge
        * (.17 + .83*max(0.0,dot(-normal,paperLight))) * (1.0-.94*uPaperNight);
      #include <opaque_fragment>
    `);
  };
  material.customProgramCacheKey = () => 'paper-edge';
  return material;
}

function oval(parent, material, position, scale, geometry = sphere) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.fromArray(position);
  mesh.scale.fromArray(scale);
  parent.add(mesh);
  return mesh;
}

function limb(parent, material, start, end, width, depth = width) {
  const a = new THREE.Vector3(...start);
  const b = new THREE.Vector3(...end);
  const direction = b.clone().sub(a);
  const mesh = oval(parent, material, a.add(b).multiplyScalar(.5).toArray(), [width, direction.length() * .65, depth]);
  mesh.quaternion.setFromUnitVectors(vector(0, 1, 0), direction.normalize());
  return mesh;
}

function fold(length, width, bend, root, direction, face, tone, random) {
  const positions = [];
  const colors = [];
  const uv = [];
  const indices = [];
  const color = new THREE.Color(tone);
  const hue = new THREE.Color();
  const skew = (random() - .5) * width;
  const widths = [.30, .84, 1, .63, .012];
  const placed = new THREE.Vector3();
  const up = direction.clone().normalize();
  const right = up.clone().cross(face).normalize();
  const outward = right.clone().cross(up);
  const basis = new THREE.Matrix4().makeBasis(right, up, outward);

  for (let row = 0; row < widths.length; row++) {
    const t = row / (widths.length - 1);
    for (const side of [-1, 0, 1]) {
      const z = bend * t * t + width * widths[row] * (side ? -.13 : .48);
      placed.set(skew * t * t + side * width * widths[row], t * length, z);
      placed.applyMatrix4(basis).add(root);
      positions.push(...placed);
      hue.copy(color).multiplyScalar(.86 + .25 * t + (side === -1 ? -.12 : .05) + random() * .11);
      colors.push(...hue);
      uv.push(.5 + side * .5, t);
    }
    if (!row) continue;
    const start = (row - 1) * 3;
    for (let column = start; column < start + 2; column++) {
      indices.push(column, column + 1, column + 3, column + 1, column + 4, column + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function paperFolds(parent, panels, material) {
  const geometry = mergeGeometries(panels);
  for (const panel of panels) panel.dispose();
  parent.add(new THREE.Mesh(geometry, material));
}

function createScarf(parent, materials, environment, { includeCollar = true } = {}) {
  if (includeCollar) {
    const collarShape = new THREE.TorusGeometry(.136, .031, 6, 24);
    for (let index = 0; index < 3; index++) {
      const wrap = new THREE.Mesh(collarShape, index === 1 ? materials.scarf : materials.scarfFold);
      wrap.rotation.set(Math.PI / 2 + index * .06, -.17, .32);
      wrap.scale.set(1.05 + index * .025, .86, 1);
      wrap.position.set(.012, .547 + index * .023, .02);
      parent.add(wrap);
    }
    oval(parent, materials.scarf, [.119, .567, .103], [.070, .048, .039], faceted);
  }
  const positions = [];
  const uv = [];
  const edges = [];
  const indices = [];
  const stops = [
    [0, .592, .508, .080], [.16, .562, .421, .089], [.33, .499, .352, .115],
    [.51, .494, .318, .119], [.71, .564, .377, .108], [.88, .592, .399, .077],
    [1, .547, .363, .039],
  ];
  function contour(t) {
    const index = stops.findIndex((stop, i) => i > 0 && stop[0] >= t);
    const a = stops[Math.max(0, index - 1)];
    const b = stops[index === -1 ? stops.length - 1 : index];
    const blend = THREE.MathUtils.smoothstep(t, a[0], b[0]);
    return [
      THREE.MathUtils.lerp(a[1], b[1], blend),
      THREE.MathUtils.lerp(a[2], b[2], blend),
      THREE.MathUtils.lerp(a[3], b[3], blend),
    ];
  }
  function ribbon(from, to, branch) {
    const start = edges.length;
    const segments = 24;
    const across = 7;
    for (let row = 0; row <= segments; row++) {
      const t = THREE.MathUtils.lerp(from, to, row / segments);
      const [upper, lower, depth] = contour(t);
      const notch = THREE.MathUtils.smoothstep(t, .70, .97);
      const join = includeCollar ? 0 : 1 - THREE.MathUtils.smoothstep(t, 0, .12);
      for (let column = 0; column <= across; column++) {
        const v = column / across;
        const half = branch > 0 ? .5 + .5 * v : .5 * v;
        const full = branch ? half : v;
        const seam = branch > 0 ? 1 - v : v;
        const fork = branch * notch * seam ** 1.45 * (upper - lower) * .49;
        const wave = Math.sin(full * Math.PI * 3 + t * 7) * .015 * Math.sin(full * Math.PI);
        const centerlineY = THREE.MathUtils.lerp(lower, upper, full);
        const taper = join * ((upper + lower) * .5 - centerlineY) * .30;
        positions.push(.122 + t * .91 - .047 * join, centerlineY + fork + taper, depth + wave - .018 * join);
        uv.push(t, full);
        const hemDistance = branch ? Math.min(branch > 0 ? 1 - v : v, seam + 1 - notch) : Math.min(v, 1 - v);
        edges.push(Math.min(hemDistance, (1 - t) * 1.7));
        if (!row || !column) continue;
        const d = start + row * (across + 1) + column;
        const b = d - (across + 1);
        indices.push(b - 1, b, d - 1, b, d, d - 1);
      }
    }
  }
  ribbon(0, .70, 0);
  ribbon(.70, .99, 1);
  ribbon(.70, 1, -1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('aHem', new THREE.Float32BufferAttribute(edges, 1));
  geometry.setIndex(indices);
  const time = { value: 0 };
  const wind = { value: 1 };
  const baseTint = includeCollar ? new THREE.Color(.27, .084, .015) : new THREE.Color(0xc2782d);
  const collarTint = includeCollar ? baseTint : new THREE.Color(0xa36325);
  const collarHem = includeCollar ? new THREE.Color(.122, .036, .012) : collarTint.clone().multiplyScalar(.55);
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uTime: time, uWind: wind, uNight: environment.uNight,
      uPaper: environment.uPaper, uSunDirection: environment.uSunDirection,
      uClothTint: { value: baseTint }, uCollarTint: { value: collarTint }, uCollarHem: { value: collarHem },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWind;
      attribute float aHem;
      varying float vHem;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vec3 p = position;
        float flex = pow(uv.x,1.26)*uWind;
        float wave = uv.x*8.2 - uTime*2.65;
        p.y += flex*(sin(wave)*.058 + cos(wave*1.19+uv.y*2.5)*.042);
        p.z += flex*(sin(wave+uv.y*1.12)*.089 + .022*sin(uv.x*22.0-uTime*3.11));
        p.x -= flex*.032*(1.0+sin(wave));
        vUv = uv;
        vHem = aHem;
        vWorld = (modelMatrix*vec4(p,1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld,1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPaper;
      uniform vec3 uSunDirection;
      uniform float uNight;
      uniform vec3 uClothTint;
      uniform vec3 uCollarTint;
      uniform vec3 uCollarHem;
      varying float vHem;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        float fiber = texture2D(uPaper,vUv*vec2(3.5,1.35)).r;
        float weave = .78 + .24*fiber + .044*sin(122.0*vUv.y+17.0*vUv.x);
        float edge = smoothstep(.004,.077,vHem);
        float trans = smoothstep(.07,.9,vUv.x);
        trans *= .31+.69*max(0.0,dot(normalize(vWorld-cameraPosition),uSunDirection));
        float pleat = .80+.20*sin(vUv.y*17.0 + sin(7.4*vUv.x)*1.45);
        float awayFromCollar = smoothstep(0.0,.25,vUv.x);
        vec3 fabric = mix(uCollarTint,uClothTint,awayFromCollar);
        vec3 amber = mix(fabric,vec3(1.0,.54,.122),trans*.96);
        vec3 hemTint = mix(uCollarHem,vec3(.122,.036,.012),awayFromCollar);
        vec3 col = mix(hemTint, amber * weave * pleat, edge);
        col += .015*vec3(1.0,.66,.31)*smoothstep(.024,.035,vHem)*(1.0-smoothstep(.039,.067,vHem));
        col = mix(col, col*vec3(.35,.31,.39)+vec3(.027,.035,.059),uNight);
        gl_FragColor = vec4(col,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const cloth = new THREE.Mesh(geometry, material);
  cloth.name = '风动围巾';
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += .11;
  parent.add(cloth);
  return (elapsed, strength) => {
    time.value = elapsed;
    wind.value = strength;
  };
}

function makePrince(texture, uniforms) {
  const root = new THREE.Group();
  root.name = '小王子';
  const { x, z } = LANDMARKS.prince;
  root.position.copy(groundPosition(x, z));
  const coat = paperMaterial(texture, 0x465239);
  const coatShade = paperMaterial(texture, 0x313c2c);
  const seam = paperMaterial(texture, 0x606544);
  const pants = paperMaterial(texture, 0x343d2b);
  const boot = paperMaterial(texture, 0x493f30);
  const skin = paperMaterial(texture, 0xe1b78e);
  const dark = paperMaterial(texture, 0x382616);
  const white = paperMaterial(texture, 0xe8d4a6);
  const hair = rimLight(paperMaterial(texture, 0xb88b42), uniforms, 0xe9a644, .31);
  const hairFold = rimLight(paperMaterial(texture, 0xffffff, {
    vertexColors: true, side: THREE.DoubleSide,
  }), uniforms, 0xeebc5a, .27);
  const scarf = paperMaterial(texture, 0xa36325);
  const scarfFold = paperMaterial(texture, 0x815421);
  const brass = paperMaterial(texture, 0xc4a16b);

  const hips = oval(root, coatShade, [0, .154, .024], [.224, .114, .166], faceted);
  hips.rotation.x = -.13;
  for (const side of [-1, 1]) {
    limb(root, pants, [side * .077, .141, .012], [side * .235, .129, -.141], .111, .094);
    limb(root, pants, [side * .226, .110, -.142], [-side * .092, .067, -.280], .070, .061);
    const shoe = oval(root, boot, [-side * .101, .061, -.285], [.102, .047, .064], faceted);
    shoe.rotation.y = side * .63;
    oval(root, coatShade, [side * .170, .085, .062], [.148, .070, .127], faceted).rotation.z = side * .2;
  }

  const chest = new THREE.Group();
  root.add(chest);
  oval(chest, coat, [0, .374, .020], [.182, .215, .126]).rotation.x = -.082;
  oval(chest, coat, [0, .474, .025], [.196, .102, .130]);
  limb(chest, seam, [-.009, .202, .123], [.013, .482, .155], .009, .008);
  limb(chest, coatShade, [-.129, .281, .118], [.128, .272, .124], .018, .023);
  for (const side of [-1, 1]) {
    limb(chest, coatShade, [side * .153, .465, .029], [side * .216, .304, -.018], .072, .079);
    limb(chest, coat, [side * .209, .313, -.012], [side * .203, .181, -.151], .063, .066);
    limb(chest, seam, [side * .202, .212, -.127], [side * .201, .184, -.157], .064, .067);
    oval(chest, skin, [side * .19, .171, -.174], [.047, .041, .061], faceted);
    const lapel = oval(chest, seam, [side * .074, .455, -.105], [.064, .108, .025], faceted);
    lapel.rotation.z = -side * .37;
    limb(chest, coatShade, [side * .12, .27, -.109], [side * .059, .28, -.119], .012);
    limb(chest, coatShade, [side * .115, .230, .108], [side * .141, .328, .121], .017, .008);
    limb(chest, seam, [side * .055, .290, .139], [side * .085, .416, .148], .010, .006);
  }
  for (let i = 0; i < 3; i++) oval(chest, brass, [.02, .419 - i * .056, -.111], [.011, .011, .006]);

  const head = new THREE.Group();
  head.position.set(0, .580, .014);
  chest.add(head);
  oval(head, skin, [0, .111, -.006], [.148, .168, .130]);
  oval(head, skin, [0, -.001, .005], [.077, .076, .076]);
  oval(head, skin, [0, .105, -.137], [.024, .026, .031], faceted);
  for (const side of [-1, 1]) {
    oval(head, skin, [side * .145, .100, .002], [.025, .044, .024]);
    const eye = oval(head, dark, [side * .053, .131, -.127], [.014, .020, .010]);
    eye.rotation.y = -side * .27;
    oval(head, white, [side * .054 - .003, .138, -.137], [.0048, .005, .0048]);
  }
  limb(head, dark, [-.020, .067, -.131], [.020, .064, -.131], .0036, .0036);
  const cap = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, 1.68);
  oval(head, hair, [0, .158, .013], [.157, .152, .134], cap);
  oval(head, hair, [0, .101, .069], [.149, .101, .102]);
  const random = seededRandom(912);
  const panels = [];
  const hairTones = [0x986b36, 0xbd8d42, 0xcf9c48, 0xa67639, 0xe0af58, 0xb88543];
  for (let row = 0; row < 5; row++) {
    const count = [12, 12, 10, 8, 6][row];
    for (let i = 0; i < count; i++) {
      const angle = (i + row * .47) / count * Math.PI * 2;
      const sx = Math.sin(angle);
      const sz = Math.cos(angle);
      const radius = [.141, .152, .137, .104, .064][row];
      const y = [.072, .121, .173, .227, .269][row] + (random() - .5) * .027
        + Math.max(0, -sz) * .072;
      const pos = vector(sx * radius, y, sz * radius * .88);
      const toward = vector(sx * (.21 + random() * .19) + .11, .81 + random() * .30, sz * .25 - .22);
      const outward = vector(sx, .17 + row * .15, sz);
      panels.push(fold(
        .076 + random() * .091, .020 + random() * .020, .019 + random() * .040,
        pos, toward, outward, hairTones[(row + i) % hairTones.length], random,
      ));
    }
  }
  paperFolds(head, panels, hairFold);
  const moveScarf = createScarf(chest, { scarf, scarfFold }, uniforms);
  return {
    root,
    update(elapsed, wind) {
      chest.rotation.x = Math.sin(elapsed * 1.37) * .010;
      head.rotation.y = Math.sin(elapsed * .53) * .035;
      moveScarf(elapsed, wind);
    },
  };
}

function tailGeometry() {
  const curve = new THREE.CatmullRomCurve3([
    vector(-.06, .141, .11), vector(-.12, .104, .29), vector(.06,.106,.44),
    vector(.33,.133,.46), vector(.58,.172,.41), vector(.77,.232,.29),
  ]);
  const geometry = new THREE.BufferGeometry();
  const vertices = [];
  const colors = [];
  const uv = [];
  const indices = [];
  const segments = 22;
  const facets = 10;
  const ginger = new THREE.Color(0xab572e);
  const highlight = new THREE.Color(0xd47b43);
  const cream = new THREE.Color(0xf4cb8d);
  const tip = new THREE.Color();
  for (let row = 0; row <= segments; row++) {
    const t = row / segments;
    const point = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t);
    const horizontal = vector(tangent.z, 0, -tangent.x).normalize();
    const up = tangent.clone().cross(horizontal).negate().normalize();
    const radius = .006 + .122 * Math.sin(Math.PI * (.105 + .895 * t)) ** .85;
    for (let side = 0; side <= facets; side++) {
      const angle = side / facets * Math.PI * 2;
      const panel = 1 + .065 * Math.sin(row * 1.81 + side * 3.2);
      const pos = point.clone().addScaledVector(horizontal, Math.cos(angle) * radius * panel)
        .addScaledVector(up, Math.sin(angle) * radius * .66 * panel);
      vertices.push(...pos);
      uv.push(t * 2, side / facets);
      const tipEdge = THREE.MathUtils.smoothstep(t + Math.sin(angle * 4 + .17) * .035, .73, .87);
      tip.copy(ginger).lerp(highlight, Math.max(0, Math.sin(angle)) * .59).lerp(cream, tipEdge);
      colors.push(...tip);
      if (!row || !side) continue;
      const d = row * (facets + 1) + side;
      const b = d - (facets + 1);
      indices.push(b - 1, d - 1, b, b, d - 1, d);
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeFox(texture, uniforms) {
  const root = new THREE.Group();
  root.name = '小狐狸';
  const { x, z } = LANDMARKS.fox;
  root.position.copy(groundPosition(x, z));
  const russet = paperMaterial(texture, 0xad572e);
  const shadow = paperMaterial(texture, 0x783c28);
  const ochre = paperMaterial(texture, 0xca713f);
  const white = paperMaterial(texture, 0xeed1a4);
  const paws = paperMaterial(texture, 0x573529);
  const nose = paperMaterial(texture, 0x3b2a23);
  const iris = paperMaterial(texture, 0x7d4e32);
  const folds = rimLight(paperMaterial(texture, 0xffffff, { vertexColors: true, side: THREE.DoubleSide }), uniforms, 0xfa9a48, .3);
  const earsMaterial = rimLight(paperMaterial(texture, 0xffffff, { vertexColors: true, side: THREE.DoubleSide }), uniforms, 0xf3934e, .52);
  const tail = new THREE.Mesh(tailGeometry(), folds);
  root.add(tail);
  const body = new THREE.Group();
  root.add(body);
  oval(body, russet, [0, .224, .018], [.116, .206, .107]);
  oval(body, shadow, [0, .123, .079], [.152, .110, .130], faceted);
  oval(body, white, [0, .233, -.071], [.081, .140, .055]);
  const random = seededRandom(1782);
  const neck = [];
  const tones = [0x9f522e, 0x874128, 0xbd6536, 0xab522e, 0xce773b];
  for (let row = 0; row < 4; row++) {
    for (let index = 0; index < 9; index++) {
      const angle = (index + .42 * row) / 9 * (Math.PI * 1.68) - Math.PI * .84;
      const sx = Math.sin(angle);
      const sz = Math.cos(angle);
      neck.push(fold(.085 + random() * .052, .022 + random() * .026, .028,
        vector(sx * (.101 - .009 * row), .218 + row * .054, .014 + sz * .092),
        vector(sx * .48, -.94, sz * .25), vector(sx, .1, sz),
        tones[(index + row) % tones.length], random));
    }
  }
  paperFolds(body, neck, folds);
  for (const side of [-1, 1]) {
    oval(body, russet, [side * .105, .128, -.023], [.060, .105, .074], faceted);
    limb(body, ochre, [side * .073, .225, -.064], [side * .073, .071, -.133], .033);
    oval(body, paws, [side * .074, .044, -.151], [.042, .034, .059], faceted);
    oval(body, white, [side * .047, .338, -.065], [.059, .077, .045], faceted);
  }

  const head = new THREE.Group();
  head.position.set(0, .468, -.009);
  body.add(head);
  oval(head, russet, [0, .009, .001], [.131, .108, .107], faceted);
  oval(head, ochre, [0, .046, -.026], [.115, .072, .092]);
  const snout = oval(head, white, [0, -.032, -.087], [.077, .048, .091], faceted);
  snout.rotation.x = -.21;
  oval(head, ochre, [0, -.014, -.107], [.051, .044, .073], faceted);
  oval(head, nose, [0, -.027, -.174], [.026, .017, .020], faceted);
  const ears = [];
  for (const side of [-1, 1]) {
    oval(head, white, [side * .086, -.032, -.033], [.074, .043, .064], faceted).rotation.y = side * .14;
    const eye = oval(head, nose, [side * .073, .017, -.093], [.027, .013, .011]);
    eye.rotation.z = side * .31;
    eye.rotation.y = -side * .42;
    oval(head, iris, [side * .073, .016, -.100], [.012, .010, .009]);
    oval(head, white, [side * .073 - .005, .021, -.106], [.004, .004, .004]);
    const ear = new THREE.Group();
    ear.position.set(side * .073, .057, .019);
    const outside = fold(.272, .066, -.038, vector(0, 0, 0), vector(side * .32, 1, -.04),
      vector(0, .09, 1), 0xa05332, random);
    const inside = fold(.234, .046, .022, vector(side * .005, .017, -.015), vector(side * .29, 1, -.04),
      vector(0, .06, -1), 0xcb8050, random);
    paperFolds(ear, [outside, inside], earsMaterial);
    head.add(ear);
    ears.push(ear);
  }
  return {
    root,
    update(elapsed, player) {
      body.scale.y = 1 + Math.sin(elapsed * 1.65) * .024;
      tail.rotation.y = .086 * Math.sin(elapsed * 1.21);
      tail.rotation.x = .044 * Math.sin(elapsed * 1.75 + .5);
      const angle = Math.atan2(player.x - x, -(player.z - z));
      const closeness = 1 - THREE.MathUtils.smoothstep(Math.hypot(player.x - x, player.z - z), 1.3, 5.2);
      ears[0].rotation.y = angle * .25 * closeness + .06 * Math.sin(elapsed * 2);
      ears[1].rotation.y = angle * .23 * closeness + .06 * Math.sin(elapsed * 2 + .82);
    },
  };
}

function releaseCharacter(root, paper, releaseTextures = false) {
  root.removeFromParent();
  const geometry = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse(node => {
    if (!node.isMesh) return;
    if (node.geometry !== sphere && node.geometry !== faceted) geometry.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      if (releaseTextures) {
        for (const value of Object.values(material)) {
          if (value?.isTexture && value !== paper) textures.add(value);
        }
      }
    }
  });
  for (const item of geometry) item.dispose();
  for (const item of materials) item.dispose();
  for (const item of textures) {
    item.dispose();
    item.image?.close?.();
  }
}

export function createCharacters(scene, texture, environmentUniforms, maxAnisotropy, prepare) {
  window.__HERO_READY = false;
  const quality = selectHeroQuality();
  const calibration = {
    prince: { ...HERO_MODELS.prince, offset: [...HERO_MODELS.prince.offset], scarfAnchor: [...HERO_MODELS.prince.scarfAnchor] },
    fox: { ...HERO_MODELS.fox, offset: [...HERO_MODELS.fox.offset] },
  };
  const actors = {
    prince: { fallback: makePrince(texture, environmentUniforms) },
    fox: { fallback: makeFox(texture, environmentUniforms) },
  };
  const motion = {
    uHeroTime: { value: 0 },
    uHeroWind: { value: 1 },
    uHeroLook: { value: 0 },
  };
  scene.add(actors.prince.fallback.root, actors.fox.fallback.root);
  addContactShadow(scene, .42, .12, 1.01, .81, .53);
  addContactShadow(scene, -.28, .26, 1.07, .78, .51);

  function moveActor(id, root, groundedModel) {
    const place = LANDMARKS[id];
    const config = calibration[id];
    const [dx, dy, dz] = config.offset;
    root.position.copy(groundPosition(place.x + dx, place.z + dz, dy + (groundedModel ? config.groundSink : 0)));
    root.rotation.y = config.yawOffset;
    root.scale.setScalar(config.scale);
  }

  function calibrate(id) {
    const actor = actors[id];
    if (!actor.slot) {
      moveActor(id, actor.fallback.root, false);
      return;
    }
    moveActor(id, actor.slot, true);
    if (id === 'prince') {
      const { scarfAnchor, scarfYaw, scarfScale } = calibration.prince;
      actor.scarf.position.fromArray(scarfAnchor);
      actor.scarf.rotation.y = scarfYaw;
      actor.scarf.scale.setScalar(scarfScale);
    }
  }

  async function replace(id) {
    const actor = actors[id];
    const config = calibration[id];
    const slot = new THREE.Group();
    let scarf;
    let waveScarf;
    try {
      const model = await loadHeroModel(config, quality);
      slot.add(model);
      harmonizeHeroMaterials(model, id, config, texture, environmentUniforms, motion, maxAnisotropy);
      if (id === 'prince') {
        scarf = new THREE.Group();
        scarf.name = '围巾挂点';
        scarf.position.fromArray(config.scarfAnchor);
        scarf.rotation.y = config.scarfYaw;
        scarf.scale.setScalar(config.scarfScale);
        waveScarf = createScarf(scarf, undefined, environmentUniforms, { includeCollar: false });
        slot.add(scarf);
      }
      moveActor(id, slot, true);
      await prepare?.(slot);
    } catch {
      releaseCharacter(slot, texture, true);
      return false;
    }

    slot.name = actor.fallback.root.name;
    slot.userData.heroQuality = quality;
    Object.assign(actor, { slot, scarf, waveScarf });
    calibrate(id);
    actor.fallback.root.visible = false;
    scene.add(slot);
    releaseCharacter(actor.fallback.root, texture);
    actor.fallback = undefined;
    return true;
  }

  mountModelDebug(calibration, quality, calibrate);
  const ready = Promise.all(Object.keys(actors).map(replace)).then(results => {
    const replacedBoth = results.every(Boolean);
    if (replacedBoth) {
      sphere.dispose();
      faceted.dispose();
      window.__HERO_READY = true;
    }
    return replacedBoth;
  });

  return {
    ready,
    update(elapsed, wind, position) {
      const dt = Math.min(.12, Math.max(0, elapsed - motion.uHeroTime.value));
      motion.uHeroTime.value = elapsed;
      motion.uHeroWind.value = wind;
      const { prince, fox } = actors;
      prince.fallback?.update(elapsed, wind);
      fox.fallback?.update(elapsed, position);
      if (prince.scarf) {
        const { scarfAnchor, scarfScale } = calibration.prince;
        const neckHeight = (scarfAnchor[1] + .55 * scarfScale) / .88;
        const breathWeight = THREE.MathUtils.smoothstep(neckHeight, .18, .50)
          * (1 - THREE.MathUtils.smoothstep(neckHeight, .66, .90));
        prince.scarf.position.y = scarfAnchor[1] + Math.sin(elapsed * 1.37) * .0042 * breathWeight;
        prince.waveScarf(elapsed, wind);
      }
      if (fox.slot) {
        const dx = position.x - fox.slot.position.x;
        const dz = position.z - fox.slot.position.z;
        const yaw = calibration.fox.yawOffset;
        const localX = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const near = 1 - THREE.MathUtils.smoothstep(Math.hypot(dx, dz), .7, 4.9);
        const tilt = -Math.tanh(localX / .98) * .14 * near;
        motion.uHeroLook.value = THREE.MathUtils.damp(motion.uHeroLook.value, tilt, 6, dt);
      }
    },
  };
}
