import { Color, Vector3 } from '../vendor/three/three.module.min.js';

export const SUNSET_POSITION = new Vector3(-6, 14, -90);
export const WALK_RADIUS = 58;
export const LANDMARKS = {
  prince: { x: .38, z: 0, radius: .32 },
  fox: { x: -.42, z: .14, radius: .29 },
  rose: { x: 8.5, z: -6.5, radius: .66 },
  b612: { x: 12.5, z: -35, height: 8.1 },
  plane: { x: -12, z: -10, radius: 1.05 },
  sundial: { x: 3.25, z: -13.6, radius: .65 },
  letter: { x: 2.65, z: 1.35, radius: .50 },
};

export const CLASSIC_VIEW = {
  x: .02, z: 2.55, eye: .62,
  lookX: 0, lookZ: -2, lookEye: .55,
};

const hills = [
  [0, 0, 3.40, 14.5, 13.5],
  [-27, -24, 2.2, 15, 14],
  [24, -32, 2.35, 17, 16],
  [-33, -65, 4.35, 22, 15],
  [27, -73, 5.15, 25, 19],
  [-32, -103, 3.9, 29, 22],
  [65, -109, 5.2, 31, 23],
  [-89, -100, 4.7, 32, 25],
  [5, -143, 4.3, 23, 24],
  [14, 30, 2.2, 19, 15],
  [-30, 22, 3.2, 21, 17],
];

export function getTerrainHeight(x, z) {
  let height = -2.2;
  for (const [cx, cz, rise, width, depth] of hills) {
    const u = (x - cx) / width;
    const v = (z - cz) / depth;
    height += rise * Math.exp(-u * u - v * v);
  }
  // The higher-frequency contour is softened around the seat on the ridge.
  const slope = 1 - Math.exp(-(x * x + z * z) / 115);
  return height + slope * (
    .20 * Math.sin(x * .28 + z * .10)
    + .135 * Math.sin(x * .13 - z * .29)
    + .08 * Math.cos(x * .42 + z * .47)
  );
}

export function getTerrainNormal(x, z, target = new Vector3()) {
  const step = .09;
  return target.set(
    getTerrainHeight(x - step, z) - getTerrainHeight(x + step, z),
    step * 2,
    getTerrainHeight(x, z - step) - getTerrainHeight(x, z + step),
  ).normalize();
}

export function groundPosition(x, z, offset = 0) {
  return new Vector3(x, getTerrainHeight(x, z) + offset, z);
}

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export const TRAILS = [
  [[1.9, 4.7], [3.3, .9], [5.1, -2.7], [8.5, -5.2]],
  [[-2.4, 3.4], [-4.3, -.4], [-7.2, -4.5], [-11, -9.4]],
  [[8.5, -5.2], [7.1, -8.1], [5.1, -11.3], [3.6, -12.7], [5.8, -19], [10.9, -30.3], [12.5, -34]],
];

export function trailDistance(x, z) {
  let nearest = Infinity;
  for (const path of TRAILS) {
    for (let index = 1; index < path.length; index++) {
      const [ax, az] = path[index - 1];
      const [bx, bz] = path[index];
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      nearest = Math.min(nearest, (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2);
    }
  }
  return Math.sqrt(nearest);
}

const color = hex => new Color(hex);

export const LIGHTING = [
  {
    id: 'afternoon', minutes: 870, label: '晴暖午后',
    zenith: color(0x9abac1), horizon: color(0xf7e4ae), lower: color(0xc0aa72),
    fog: color(0xd7d3ac), sun: color(0xffeeac), hemi: color(0xefefd0),
    ambientGround: color(0xad9575), turf: color(0xa6bc7b), sunPosition: new Vector3(-31, 58, -78),
    sunPower: 2.05, ambientPower: 1.65, fogDensity: .010, night: 0, wind: .82,
  },
  {
    id: 'sunset', minutes: 960, label: '金色日落',
    zenith: color(0xe9b26b), horizon: color(0xffe9a9), lower: color(0xcead6b),
    fog: color(0xe4cc8e), sun: color(0xffd58a), hemi: color(0xf7e4ae),
    ambientGround: color(0x9b7e62), turf: color(0xa3a766), sunPosition: SUNSET_POSITION,
    sunPower: 2.15, ambientPower: 1.36, fogDensity: .0145, night: 0, wind: 1,
  },
  {
    id: 'night', minutes: 1170, label: '薄雾星夜',
    zenith: color(0x141e45), horizon: color(0x4e647a), lower: color(0x2e4057),
    fog: color(0x43536d), sun: color(0x98b4e9), hemi: color(0x98b5e1),
    ambientGround: color(0x4a5267), turf: color(0x536e84), sunPosition: new Vector3(-45, 38, -68),
    sunPower: .48, ambientPower: .72, fogDensity: .018, night: 1, wind: .61,
  },
];

export const DEFAULT_TIME = LIGHTING[1].minutes;

export function describeTime(minutes) {
  const wholeMinutes = Math.round(minutes);
  const pad = number => String(number).padStart(2, '0');
  const nearest = LIGHTING.reduce((best, item) => (
    Math.abs(item.minutes - wholeMinutes) < Math.abs(best.minutes - wholeMinutes) ? item : best
  ));
  return {
    clock: `${pad(Math.floor(wholeMinutes / 60))}:${pad(wholeMinutes % 60)}`,
    label: nearest.label,
  };
}
