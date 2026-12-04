import * as THREE from '../vendor/three/three.module.min.js';

export function quadrant(x, z) {
  return (z < 0 ? 'N' : 'S') + (x < 0 ? 'W' : 'E');
}

export function buildPlantChunks(count, name, chunkAt, makeBatch) {
  if (!chunkAt) return makeBatch(Array.from({ length: count }, (_, index) => index), name);
  const chunks = new Map();
  for (let index = 0; index < count; index++) {
    const label = chunkAt(index);
    if (!chunks.has(label)) chunks.set(label, []);
    chunks.get(label).push(index);
  }
  const group = new THREE.Group();
  group.name = name;
  for (const [label, indices] of chunks) group.add(makeBatch(indices, `${name} ${label}`));
  return group;
}

function plantFootprint(points) {
  points.sort((a, b) => a[0]-b[0] || a[1]-b[1]);
  const chain = ordered => {
    const edge = [];
    for (const point of ordered) {
      while (edge.length >= 2) {
        const a = edge[edge.length - 2], b = edge[edge.length - 1];
        const turn = (b[0]-a[0]) * (point[1]-a[1]) - (b[1]-a[1]) * (point[0]-a[0]);
        if (turn > 0) break;
        edge.pop();
      }
      edge.push(point);
    }
    return edge;
  };
  if (points.length < 3) return points;
  const lower = chain(points), upper = chain(points.reverse());
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

export function createPlantCulling() {
  const chunks = new Map();
  const frustum = new THREE.Frustum(), viewProjection = new THREE.Matrix4();

  function intersects(chunk, mesh) {
    mesh.updateWorldMatrix(true, false);
    const m = mesh.matrixWorld.elements;
    for (const { normal: n, constant } of frustum.planes) {
      const x = n.x*m[0] + n.y*m[1] + n.z*m[2];
      const y = n.x*m[4] + n.y*m[5] + n.z*m[6];
      const z = n.x*m[8] + n.y*m[9] + n.z*m[10];
      const offset = n.x*m[12] + n.y*m[13] + n.z*m[14] + constant
        + y * (y > 0 ? chunk.top : chunk.bottom) + Math.hypot(x,z) * chunk.margin;
      if (!chunk.outline.some(([px, pz]) => x*px + z*pz + offset >= 0)) return false;
    }
    return true;
  }

  return {
    track(mesh, points, radius, motion) {
      // A padded footprint rejects the empty corners of large quadrant spheres.
      chunks.set(mesh, { outline: plantFootprint(points), margin: radius + motion,
        top: mesh.boundingBox.max.y + motion, bottom: mesh.boundingBox.min.y - motion });
      mesh.addEventListener('dispose', () => chunks.delete(mesh));
    },
    update(camera) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const [mesh, chunk] of chunks) mesh.visible = intersects(chunk, mesh);
    },
  };
}

export function boundPlantBatch(batch, motionPadding, culling) {
  batch.castShadow = batch.receiveShadow = false;
  batch.frustumCulled = true;
  batch.computeBoundingBox();
  const { geometry } = batch;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const center = batch.boundingBox.getCenter(new THREE.Vector3());
  const instance = new THREE.Sphere(), matrix = new THREE.Matrix4();
  const centers = culling ? [] : undefined;
  let radius = 0;
  let largestPlant = 0;
  for (let index = 0; index < batch.count; index++) {
    batch.getMatrixAt(index, matrix);
    instance.copy(geometry.boundingSphere).applyMatrix4(matrix);
    radius = Math.max(radius, center.distanceTo(instance.center) + instance.radius);
    centers?.push([instance.center.x, instance.center.z]);
    largestPlant = Math.max(largestPlant, instance.radius);
  }
  batch.boundingSphere = new THREE.Sphere(center, radius + motionPadding);
  culling?.track(batch, centers, largestPlant, motionPadding);
}

export function plantBatch(source, placements, palette, uniforms, kind, tier, name, { region, culling } = {}) {
  source.updateMatrixWorld(true);
  let plant;
  source.traverse(node => { if (node.isMesh) plant ??= node; });
  if (!plant) throw new Error('Paper plant has no glTF primitive');
  const geometry = plant.geometry;
  const detailed = tier === 0;
  const material = detailed ? plant.material : new THREE.MeshLambertMaterial({
    map: plant.material.map, color: plant.material.color, side: THREE.DoubleSide,
  });
  if (detailed) {
    material.side = THREE.DoubleSide;
    material.normalScale.setScalar(kind === 'rose' ? .64 : .74);
    material.envMapIntensity = .25;
  }
  material.onBeforeCompile = shader => {
    const rose = kind === 'rose';
    Object.assign(shader.uniforms, {
      uPlantTime: uniforms.uTime, uPlantWind: uniforms.uWind, uPlantPlayer: uniforms.uPlayerPos,
      uPlantSun: uniforms.uSun, uPlantSunDir: uniforms.uSunDirection, uPlantNight: uniforms.uNight,
      uPlantSunset: uniforms.uSunset,
    });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', /* glsl */ `
      #include <common>
      uniform float uPlantTime;
      uniform float uPlantWind;
      uniform vec3 uPlantPlayer;
      varying float vPetal;
    `).replace('#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      mat4 plantSpace = modelMatrix * instanceMatrix;
      vec2 base = plantSpace[3].xz;
      vec2 fromPlayer = base - uPlantPlayer.xz;
      float distanceToBoot = length(fromPlayer);
      float stem = clamp(position.y / ${rose ? '.50' : '.78'}, 0.0, 1.0);
      float flex = stem * stem;
      float phase = dot(base, vec2(.73,.39)) - uPlantTime * 2.36;
      float wind = (.38 + .39*sin(phase) + .13*sin(phase*1.46)) * uPlantWind;
      float parting = 1.0 - smoothstep(.22, ${rose ? '.84' : '.74'}, distanceToBoot);
      vec2 sway = vec2(wind*.176,wind*.079) + fromPlayer / max(.18,distanceToBoot) * parting * .34;
      vec3 bend = vec3(sway.x, -.09*parting - .035*abs(wind), sway.y) * flex;
      vec3 x = plantSpace[0].xyz, y = plantSpace[1].xyz, z = plantSpace[2].xyz;
      transformed += vec3(dot(bend,x)/dot(x,x),dot(bend,y)/dot(y,y),dot(bend,z)/dot(z,z));
      vPetal = smoothstep(.42,.74,stem);
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', /* glsl */ `
      #include <common>
      uniform vec3 uPlantSun;
      uniform vec3 uPlantSunDir;
      uniform float uPlantNight;
      uniform float uPlantSunset;
      varying float vPetal;
    `).replace('#include <color_fragment>', rose ? /* glsl */ `
      #if defined(USE_COLOR) || defined(USE_INSTANCING_COLOR)
        float scarlet = smoothstep(.018,.24,diffuseColor.r - diffuseColor.g);
        diffuseColor.rgb *= mix(vec3(1.0),vColor.rgb,vPetal*scarlet);
      #endif
    ` : '#include <color_fragment>').replace('#include <opaque_fragment>', /* glsl */ `
      vec3 lookingSun = normalize(mat3(viewMatrix) * uPlantSunDir);
      float translucence = max(0.0,dot(-normal,lookingSun));
      float towardLight = pow(max(0.0,dot(-normalize(vViewPosition),lookingSun)),1.9);
      float warmRim = ${rose ? '1.0' : '1.0 + .24*uPlantSunset'};
      outgoingLight += diffuseColor.rgb*uPlantSun*(.10 + .48*translucence)*towardLight*vPetal*(1.0-uPlantNight)*warmRim;
      #include <opaque_fragment>
    `);
  };
  material.customProgramCacheKey = () => `papercraft-instanced-${kind}-${tier}`;
  const matrix = new THREE.Matrix4();
  const chunkAt = region && (index => {
    const placement = placements[index].elements;
    return region(placement[12], placement[14]);
  });
  return buildPlantChunks(placements.length, name, chunkAt, (indices, label) => {
    const batch = new THREE.InstancedMesh(geometry, material, indices.length);
    batch.name = label;
    for (const [slot, index] of indices.entries()) {
      batch.setMatrixAt(slot, matrix.multiplyMatrices(placements[index], plant.matrixWorld));
      batch.setColorAt(slot, palette[index % palette.length]);
    }
    boundPlantBatch(batch, .55, culling);
    return batch;
  });
}
