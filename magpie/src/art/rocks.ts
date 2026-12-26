import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export type RockKind = 'stone' | 'crystal' | 'obsidian' | 'shell' | 'ice' | 'magma' | 'glass';

export interface RockSet {
  /** Four variants of unit radius. */
  shapes: THREE.BufferGeometry[];
  /** For InstancedMesh. The instance colour multiplies the finished pixel, so values above 1 flash. */
  material: THREE.Material;
}

type Random = () => number;
const randomFrom = (seed: number): Random => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const ease = (t: number): number => t * t * (3 - 2 * t);
const smooth = (lo: number, hi: number, x: number): number => ease(Math.min(1, Math.max(0, (x - lo) / (hi - lo))));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** A number from 0 to 1 for each corner of the lattice. */
function hash(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const wrapped = (i: number, wrap: number): number => ((i % wrap) + wrap) % wrap;

/** Smooth noise from -1 to 1. It repeats every `wrap` units in x and `wrapY` in y. */
function noise(x: number, y: number, z: number, wrap = 1 << 20, wrapY = wrap): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const u = ease(x - i);
  const v = ease(y - j);
  const i0 = wrapped(i, wrap);
  const i1 = wrapped(i + 1, wrap);
  const j0 = wrapped(j, wrapY);
  const j1 = wrapped(j + 1, wrapY);
  const near = mix(mix(hash(i0, j0, k), hash(i1, j0, k), u), mix(hash(i0, j1, k), hash(i1, j1, k), u), v);
  const far = mix(mix(hash(i0, j0, k + 1), hash(i1, j0, k + 1), u), mix(hash(i0, j1, k + 1), hash(i1, j1, k + 1), u), v);
  return mix(near, far, ease(z - k)) * 2 - 1;
}

function fbm(x: number, y: number, z: number, octaves: number, wrap = 1 << 20): number {
  let sum = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += a * noise(x * f, y * f, z + i * 7.3, wrap * f);
    a *= 0.5;
    f *= 2;
  }
  return sum;
}

/** Repeating grid of `n` by `n` random points: distances to the nearest two (in cells) and a number of its own for the nearest. */
function scatter(u: number, v: number, n: number, seed: number): { near: number; next: number; id: number } {
  const x = u * n;
  const y = v * n;
  let near = 9;
  let next = 9;
  let id = 0;
  for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
    for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
      const ci = wrapped(i, n);
      const cj = wrapped(j, n);
      const dx = i + hash(ci, cj, seed) - x;
      const dy = j + hash(ci, cj, seed + 1) - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < near) {
        next = near;
        near = d;
        id = hash(ci, cj, seed + 2);
      } else if (d < next) next = d;
    }
  }
  return { near, next, id };
}

/** The faces of a rock: each is a plane `h` from the centre, facing `n`. */
interface Face {
  n: THREE.Vector3;
  h: number;
}

/** What a rock is like in direction `d`, given the face that lies there and how far (0 on the ridge) the next one is. */
interface Spot {
  d: THREE.Vector3;
  face: number;
  /** Where the face's plane is met. */
  flat: number;
  /** Distance to the nearest ridge, in radii. */
  ridge: number;
}

interface Kind {
  build(seed: number): THREE.BufferGeometry;
  /** Repeating close-up detail: height and a mask, both about 0 to 1. */
  detail(u: number, v: number): [height: number, mask: number];
  /** Strength of the bumps, seen from far and from near. */
  bump: [far: number, near: number];
  material: THREE.MeshStandardMaterial;
  /** GLSL. May set color, rough and glow. */
  surface: string;
}

const DETAIL = 13;
/** Length of a triangle's side on the unit ball. */
const SIDE = 1.107 / (DETAIL + 1);

/** An even mesh of a ball whose triangles share corners. */
function ball(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, DETAIL);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  return mergeVertices(g);
}

/** Gives every edge sharper than `crease` its own normals. Corners stay shared elsewhere: hundreds of rocks are drawn at once. */
const edged = (g: THREE.BufferGeometry, crease: number): THREE.BufferGeometry => mergeVertices(toCreasedNormals(g, crease));

/** `count` directions spread around the ball, shaken by `loose`. */
const around = (count: number, random: Random, loose: number): THREE.Vector3[] =>
  Array.from({ length: count }, (_, i) => {
    const y = 1 - ((i + 0.5) / count) * 2;
    const [a, r] = [i * 2.39996, Math.sqrt(1 - y * y)];
    return new THREE.Vector3(Math.cos(a) * r + (random() - 0.5) * loose, y + (random() - 0.5) * loose, Math.sin(a) * r + (random() - 0.5) * loose).normalize();
  });

interface Cut {
  /** Number of faces and how deep their planes may cut. */
  faces: number;
  depth: [min: number, max: number];
  loose?: number;
  /** Angle that stays a hard edge. */
  crease: number;
  /** Radius at a spot, and a number between 0 and 1 for the surface to use. */
  form(spot: Spot, seed: number): [radius: number, own: number];
}

/**
 * A ball cut by planes. Points of the ball that are close to a ridge slide onto it, so edges are clean lines
 * whatever the triangles, and every rock keeps an even mesh that can carry finer shape.
 */
const chunk = (cut: Cut) => (seed: number): THREE.BufferGeometry => {
  const random = randomFrom(seed);
  const faces: Face[] = around(cut.faces, random, cut.loose ?? 0.5).map((n) => ({ n, h: mix(...cut.depth, random()) }));
  const sorted = (d: THREE.Vector3): [Spot, number] => {
    let [best, second, face, next] = [9, 9, 0, 0];
    faces.forEach(({ n, h }, i) => {
      const c = d.dot(n);
      const r = c > 0.1 ? h / c : 9;
      if (r < best) [best, second, face, next] = [r, best, i, face];
      else if (r < second) [second, next] = [r, i];
    });
    return [{ d, face, flat: best, ridge: second - best }, next];
  };
  const g = ball();
  const p = g.getAttribute('position');
  const marks = new Float32Array(p.count * 2);
  const d = new THREE.Vector3();
  const across = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    d.fromBufferAttribute(p, i).normalize();
    const [spot, next] = sorted(d);
    const [a, b] = [faces[spot.face]!, faces[next]!];
    across.copy(a.n).multiplyScalar(b.h).addScaledVector(b.n, -a.h).normalize();
    const off = d.dot(across);
    if (Math.abs(off) < SIDE * 0.45) d.addScaledVector(across, -off).normalize();
    const [settled] = sorted(d);
    const [radius, own] = cut.form(settled, seed);
    marks.set([settled.ridge, own], i * 2);
    d.multiplyScalar(THREE.MathUtils.clamp(radius, 0.8, 1.12));
    p.setXYZ(i, d.x, d.y, d.z);
  }
  g.setAttribute('mark', new THREE.BufferAttribute(marks, 2));
  return edged(g, cut.crease);
};

/** Triangles with their own corners and two marks each, for shapes that are not one skin. */
class Soup {
  private readonly position: number[] = [];
  private readonly mark: number[] = [];

  add(a: number, b: number, ...corners: THREE.Vector3[]): void {
    for (const c of corners) {
      this.position.push(c.x, c.y, c.z);
      this.mark.push(a, b);
    }
  }

  build(crease: number): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('mark', new THREE.Float32BufferAttribute(this.mark, 2));
    return edged(g, crease);
  }
}

/**
 * Six-sided crystals packed around a burning core.
 * Marks: how deep a corner sits (1 is at the core), and the crystal's own number, plus 2 on the bevels between its sides.
 */
function cluster(seed: number): THREE.BufferGeometry {
  const random = randomFrom(seed);
  const soup = new Soup();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const depth = (v: THREE.Vector3): number => smooth(1.02, 0.78, v.length());
  for (const axis of around(74, random, 0.34)) {
    const size = random() ** 1.5;
    const [wide, tip] = [mix(0.15, 0.35, size), mix(0.93, 1.08, size) + 0.03 * random()];
    // Neighbours mostly share a colour.
    const own = smooth(-0.35, 0.35, noise(axis.x * 1.3, axis.y * 1.3, axis.z * 1.3 + seed) + (random() - 0.5) * 0.5) * 0.99;
    turn.setFromUnitVectors(up, axis);
    const [skew, twist] = [(random() - 0.5) * wide * 1.2, random()];
    const at = (k: number, r: number, y: number): THREE.Vector3 => new THREE.Vector3(Math.cos(k) * r, y, Math.sin(k) * r).applyQuaternion(turn);
    const apex = new THREE.Vector3(skew, tip, skew * 0.6).applyQuaternion(turn);
    const angles = Array.from({ length: 12 }, (_, i) => (Math.floor(i / 2) + (i % 2 ? 0.10 : -0.10) + 0.5 + twist) * (Math.PI / 3));
    const shoulder = angles.map((_, i) => tip - wide * (0.45 + 0.55 * hash(i >> 1, seed, Math.floor(own * 9999))));
    angles.forEach((a, i) => {
      const j = (i + 1) % 12;
      const b = angles[j]!;
      const [low, low2] = [at(a, wide, 0.58), at(b, wide, 0.58)];
      const [mid, mid2] = [at(a, wide * 0.93, shoulder[i]!), at(b, wide * 0.93, shoulder[j]!)];
      for (const v of [low, mid2, low2, low, mid, mid2, mid, apex, mid2]) soup.add(depth(v), own + (i % 2 ? 0 : 2), v);
    });
  }
  const core = new THREE.IcosahedronGeometry(0.8, 4).getAttribute('position');
  for (let i = 0; i < core.count; i++) soup.add(1, 0, new THREE.Vector3().fromBufferAttribute(core, i));
  return soup.build(0.2);
}

/** Broken plates of eggshell around a pearly lining. Marks: 0 outside, 0.5 on a broken edge, 1 inside, and the distance to a crack. */
function eggshell(seed: number): THREE.BufferGeometry {
  const random = randomFrom(seed);
  const LOST = 0.885;  // how far out the lining lies
  const plates = around(13, random, 0.8).map((n, i) => ({
    n,
    high: i % 5 === 1 ? LOST : mix(0.985, 1.05, random()),
    tilt: new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(i % 5 === 1 ? 0 : 0.16),
  }));
  const nearest = (d: THREE.Vector3): { plate: number; gap: number; across: THREE.Vector3 } => {
    // Shaken a little, so the pieces do not end in straight lines.
    const q = new THREE.Vector3(...[0, 40, 80].map((k) => fbm(d.x * 3.4, d.y * 3.4, d.z * 3.4 + seed + k, 2))).multiplyScalar(0.44).add(d).normalize();
    const [plate, next] = plates.map((_, i) => i).sort((i, j) => q.dot(plates[j]!.n) - q.dot(plates[i]!.n)) as [number, number];
    const across = plates[plate]!.n.clone().sub(plates[next]!.n).normalize();
    return { plate, gap: q.dot(across), across };
  };
  const g = ball();
  const p = g.getAttribute('position');
  const points = Array.from({ length: p.count }, (_, i) => {
    const d = new THREE.Vector3().fromBufferAttribute(p, i).normalize();
    for (let k = 0; k < 3; k++) {
      const { gap, across } = nearest(d);
      if (gap < SIDE * 0.45) d.addScaledVector(across, -gap).normalize();
    }
    return { d, gap: nearest(d).gap };
  });
  const lift = (i: number, plate: number): THREE.Vector3 => {
    const { d } = points[i]!;
    return d.clone().multiplyScalar(Math.min(1.11, plates[plate]!.high + plates[plate]!.tilt.dot(d)));
  };
  const soup = new Soup();
  const edges = new Map<string, number>();
  const index = g.getIndex()!;
  const middle = new THREE.Vector3();
  for (let t = 0; t < index.count; t += 3) {
    const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)] as const;
    middle.set(0, 0, 0);
    for (const c of corners) middle.add(points[c]!.d);
    const { plate } = nearest(middle.normalize());
    for (const c of corners) soup.add(plates[plate]!.high === LOST ? 1 : 0, points[c]!.gap, lift(c, plate));
    corners.forEach((a, k) => {
      const b = corners[(k + 1) % 3]!;
      const other = edges.get(`${b},${a}`);
      // Where two pieces meet at different heights a wall of broken shell joins them.
      if (other !== undefined && other !== plate) soup.add(0.5, 0, lift(b, plate), lift(a, plate), lift(a, other), lift(b, plate), lift(a, other), lift(b, other));
      edges.set(`${a},${b}`, plate);
    });
  }
  return soup.build(1.0);
}

/** Packs a repeating height field: slopes in red and green, height in blue, mask in alpha. */
function detailTexture(paint: Kind['detail']): THREE.DataTexture {
  const size = 512;
  const field = new Float32Array(size * size * 2);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) field.set(paint(x / size, y / size), (y * size + x) * 2);
  const at = (x: number, y: number): number => field[(((y + size) % size) * size + ((x + size) % size)) * 2]!;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [dx, dy] = [(at(x - 1, y) - at(x + 1, y)) * 9, (at(x, y - 1) - at(x, y + 1)) * 9];
      const k = 127 / Math.hypot(dx, dy, 1);
      data.set([128 + dx * k, 128 + dy * k, at(x, y) * 255, field[(y * size + x) * 2 + 1]! * 255].map((c) => THREE.MathUtils.clamp(c, 0, 255)), (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const clock = { value: 0 };

/** Wraps the detail around the rock from three sides, once at its own scale and once in metres, and hands over to the kind's surface. */
function dress({ material, detail, bump, surface }: Kind): THREE.Material {
  const texture = detailTexture(detail);
  material.onBeforeRender = () => void (clock.value = performance.now() / 1000);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { detailMap: { value: texture }, time: clock });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 mark;
        varying vec2 vMark;
        varying vec3 vSpot, vFacing;
        flat varying mat3 vTurn;
        flat varying float vSize;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        mat3 turn = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          turn = turn * mat3(instanceMatrix);
        #endif
        vSize = length(turn[0]);
        vTurn = mat3(viewMatrix) * turn / vSize;
        vSpot = position;
        vFacing = normal;
        vMark = mark;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D detailMap;
        uniform float time;
        varying vec2 vMark;
        varying vec3 vSpot, vFacing;
        flat varying mat3 vTurn;
        flat varying float vSize;
        struct Grain { vec3 slope; float tall, mask; };
        Grain grain(vec3 p, vec3 share) {
          vec4 x = texture2D(detailMap, p.zy), y = texture2D(detailMap, p.xz + 0.37), z = texture2D(detailMap, p.xy + 0.71);
          vec3 slope = share.x * vec3(0.0, x.yx - 0.5) + share.y * vec3(y.x - 0.5, 0.0, y.y - 0.5) + share.z * vec3(z.xy - 0.5, 0.0);
          return Grain(slope * 2.0, dot(share, vec3(x.b, y.b, z.b)), dot(share, vec3(x.a, y.a, z.a)));
        }`)
      .replace('#include <normal_fragment_maps>', `
        vec3 away = normalize(vFacing), share = pow(abs(away), vec3(5.0));
        share /= share.x + share.y + share.z;
        float shift = fract(vSize * 7.31);  // two rocks of one shape still differ
        Grain far = grain(vSpot * 0.62 + shift, share);
        Grain near = grain(vSpot * max(vSize / 10.0, 1.7) + shift + far.slope * 0.2, share);
        normal = normalize(vTurn * (away + far.slope * ${bump[0].toFixed(2)} + near.slope * ${bump[1].toFixed(2)}));
        // Near the outline a bump can face away from the eye, where highlights blow up into sparks.
        vec3 toEye = normalize(vViewPosition);
        normal = normalize(normal + toEye * max(0.0, 0.15 - dot(normal, toEye)));`)
      .replace('#include <emissivemap_fragment>', `
        // At the outline a sample can lie just outside its triangle, where the distance would turn negative.
        vec2 own = max(vMark, 0.0);
        vec3 into = -toEye * vTurn;
        float facing = saturate(dot(normal, toEye)), rim = 1.0 - facing;
        vec3 color = diffuseColor.rgb, glow = vec3(0.0);
        float rough = roughnessFactor;
        ${surface}
        diffuseColor.rgb = color;
        roughnessFactor = rough;
        totalEmissiveRadiance += glow;`)
      .replace('#include <color_fragment>', '')
      .replace('#include <opaque_fragment>', `
        #ifdef USE_COLOR
          outgoingLight = outgoingLight * vColor.rgb + max(vColor.rgb - 1.0, 0.0) * 0.12;
        #endif
        // A polished face that mirrors the sun would otherwise bloom over half the screen.
        outgoingLight = min(outgoingLight, vec3(5.0));
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => surface;
  return material;
}

const KINDS: Record<RockKind, Kind> = {
  // Slate: cleaved in layers, then beaten full of craters. Own number: how deep in a crater.
  stone: {
    build: chunk({
      faces: 16,
      depth: [0.87, 1.0],
      loose: 0.85,
      crease: 0.5,
      form({ d, flat, ridge }, seed) {
        const random = randomFrom(seed + 5);
        let r = flat - 0.05 * Math.exp(-ridge / 0.05) + 0.07 * fbm(d.x * 2.2 + seed, d.y * 2.2, d.z * 2.2, 4);
        let pit = 0;
        for (const at of around(11, random, 1.6)) {
          const size = mix(0.13, 0.42, random() ** 2);
          const x = d.angleTo(at) / size;
          r += size * (0.26 * Math.min(x * x - 1, 0) + 0.11 * Math.exp(-(((x - 1) / 0.18) ** 2)));
          pit = Math.max(pit, 1 - x);
        }
        return [r, smooth(0, 0.8, pit)];
      },
    }),
    detail(u, v) {
      const wave = fbm(u * 4, v * 4, 1, 6, 4);
      const layers = noise(u * 3 + wave, v * 24 + wave * 5, 4, 3, 24);
      const crack = smooth(0.09, 0, Math.abs(fbm(u * 5 + wave * 0.6, v * 5, 7, 5, 5)));
      const pits = scatter(u, v, 9, 3);
      const hole = Math.max(0, 1 - pits.near / (0.10 + 0.30 * pits.id ** 2));
      return [0.52 + 0.55 * wave + 0.15 * layers - 0.16 * crack - 0.22 * hole * hole, smooth(-0.2, 0.35, fbm(u * 6, v * 6, 9, 5, 6))];
    },
    bump: [1.2, 1.2],
    material: new THREE.MeshStandardMaterial({ roughness: 0.92 }),
    surface: `
      float worn = far.tall * 0.6 + near.tall * 0.4;
      color = mix(vec3(0.095, 0.110, 0.140), vec3(0.42, 0.47, 0.53), smoothstep(0.25, 0.75, worn));
      color = mix(color, vec3(0.52, 0.57, 0.63), exp(-own.x / 0.035) * smoothstep(0.35, 0.7, worn) * 0.7);
      color *= mix(1.0, 0.42, own.y) * mix(0.75, 1.1, far.mask);`,
  },
  // Rose and turquoise crystals over a core that is about to go off.
  crystal: {
    build: cluster,
    detail(u, v) {
      const veil = fbm(u * 3, v * 3 + 0.6 * noise(u * 2, v * 2, 3, 2), 2, 4, 3);
      const fleck = scatter(u, v, 16, 8);
      return [0.5 + 0.10 * noise(u * 2, v * 40, 5, 2, 40), smooth(0, 0.5, veil) * 0.7 + smooth(0.16, 0.02, fleck.near) * fleck.id];
    },
    bump: [0.12, 0.10],
    material: new THREE.MeshPhysicalMaterial({ roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.06 }),
    surface: `
      Grain inner = grain(vSpot * 0.9 + shift + into * 0.09, share);
      float bevel = step(1.5, own.y), deep = own.x, beat = 0.82 + 0.18 * sin(time * 3.1 + shift * 40.0);
      vec3 hue = mix(vec3(1.0, 0.055, 0.215), vec3(0.015, 0.66, 0.60), smoothstep(0.35, 0.65, own.y - 2.0 * bevel));
      color = hue * 0.18;
      glow = hue * (0.025 + 0.13 * facing * facing + 0.40 * inner.mask * (0.25 + deep) + 0.95 * deep * deep * beat);
      glow += mix(hue, vec3(1.0, 0.30, 0.22), 0.5) * pow(abs(deep), 6.0) * 0.45 * beat;
      glow += mix(hue, vec3(1.0), 0.30) * (bevel * 0.30 + 0.35 * pow(max(rim, 0.0), 3.0));
      rough = 0.08 + 0.25 * near.mask;`,
  },
  // Volcanic glass: scooped, knife-edged fractures. Thin edges let violet through.
  obsidian: {
    build: chunk({
      faces: 19,
      depth: [0.84, 1.0],
      loose: 0.9,
      crease: 0.28,
      form: ({ d, flat, ridge }, seed) => [flat + 0.02 - 0.075 * smooth(0, 0.2, ridge) + 0.012 * fbm(d.x * 3 + seed, d.y * 3, d.z * 3, 2), 0],
    }),
    detail(u, v) {
      // Ripples spread from where each flake was struck.
      const [x, y] = [u + 0.06 * noise(u * 3, v * 3, 1, 3), v + 0.06 * noise(u * 3, v * 3, 5, 3)];
      const a = scatter(x, y, 2, 5);
      const wave = Math.sin(48 * a.near ** 1.4) * smooth(-0.1, 0.5, noise(u * 4, v * 4, 7, 4)) * smooth(0.1, 0.5, a.near);
      return [0.5 + 0.13 * wave + 0.12 * fbm(u * 4, v * 4, 8, 3, 4), smooth(-0.15, 0.4, fbm(u * 5, v * 5, 3, 5, 5))];
    },
    bump: [0.40, 0.40],
    material: new THREE.MeshPhysicalMaterial({ color: 0x08070c, roughness: 0.16, metalness: 0.4, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 3 }),
    surface: `
      rough = mix(0.10, 0.42, near.mask * 0.5 + far.mask * 0.5);
      float thin = exp(-own.x / 0.012) * smoothstep(0.30, 0.62, far.tall) + 0.35 * exp(-own.x / 0.045) * far.mask;
      glow = vec3(0.25, 0.09, 0.80) * (pow(abs(rim), 4.0) * 0.24 + thin * (0.10 + 0.60 * rim)) + vec3(0.009, 0.006, 0.021) * far.tall * (0.4 + near.mask);`,
  },
  // A great speckled egg, long broken. Glazed outside, mother-of-pearl inside.
  shell: {
    build: eggshell,
    detail(u, v) {
      const craze = scatter(u + 0.03 * noise(u * 6, v * 6, 1, 6), v + 0.03 * noise(u * 6, v * 6, 4, 6), 8, 3);
      const [big, small] = [scatter(u, v, 7, 11), scatter(u, v, 23, 17)];
      const blot = fbm(u * 12, v * 12, 6, 3, 12) * 0.35;
      const large = smooth(0.30, 0.16, big.near + blot) * smooth(0.35, 0.6, big.id);
      const spots = Math.max(large, smooth(0.36, 0.2, small.near + blot) * smooth(0.5, 0.7, small.id));
      return [0.6 + 0.12 * fbm(u * 8, v * 8, 2, 3, 8) - 0.16 * Math.exp(-(craze.next - craze.near) * 18), spots];
    },
    bump: [0.35, 0.30],
    material: new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 0.9, clearcoatRoughness: 0.18 }),
    surface: `
      float inside = smoothstep(0.7, 0.9, own.x), torn = smoothstep(0.2, 0.4, own.x) * (1.0 - inside);
      vec3 glaze = mix(vec3(0.62, 0.76, 0.70), vec3(0.84, 0.86, 0.74), far.tall);
      glaze = mix(glaze, vec3(0.150, 0.105, 0.050), far.mask * 0.85);
      glaze = mix(glaze, glaze * 0.75, near.mask * 0.4);
      vec3 pearl = 0.70 + 0.20 * cos(6.2831853 * (facing * 1.1 + far.tall * 0.9 + vec3(0.0, 0.33, 0.60)));
      glaze *= 1.0 - 0.80 * exp(-own.y / 0.011);
      color = mix(mix(glaze, vec3(0.80, 0.76, 0.66) * (0.7 + 0.5 * near.tall), torn), pearl, inside);
      color *= 1.0 - 0.60 * inside * exp(-own.y / 0.05);
      rough = mix(mix(0.32, 0.85, torn), 0.22, inside);
      glow = pearl * inside * 0.10;`,
  },
  // Old glacier ice: clear and blue where it is polished, white where it is frosted or cracked.
  ice: {
    build: chunk({
      faces: 15,
      depth: [0.86, 1.0],
      loose: 0.95,
      crease: 0.9,
      form: ({ d, flat, ridge }, seed) => [flat - 0.045 * Math.exp(-ridge / 0.06) + 0.05 * fbm(d.x * 1.8 + seed, d.y * 1.8, d.z * 1.8, 3), 0],
    }),
    detail(u, v) {
      const [x, y] = [u + 0.10 * fbm(u * 3, v * 3, 1, 4, 3), v + 0.10 * fbm(u * 3, v * 3, 5, 4, 3)];
      const [a, b] = [scatter(x, y, 3, 2), scatter(x, y, 8, 7)];
      const large = Math.exp(-(a.next - a.near) * 24) * smooth(-0.3, 0.3, noise(u * 4, v * 4, 9, 4));
      const small = Math.exp(-(b.next - b.near) * 18) * smooth(-0.1, 0.5, noise(u * 6, v * 6, 2, 6));
      const crack = Math.max(large, small * 0.5);
      return [0.5 + 0.55 * fbm(u * 3, v * 3, 3, 6, 3) - 0.10 * crack, crack];
    },
    bump: [0.65, 0.50],
    material: new THREE.MeshPhysicalMaterial({ roughness: 0.2, clearcoat: 0.8, clearcoatRoughness: 0.10 }),
    surface: `
      Grain inner = grain(vSpot * 0.62 + shift + 0.2 + into * 0.10, share);
      float frost = smoothstep(0.46, 0.74, far.tall * 0.65 + near.tall * 0.35 + 0.30 * exp(-own.x / 0.05));
      color = mix(vec3(0.050, 0.235, 0.420), vec3(0.80, 0.88, 0.94), frost * 0.85 + 0.35 * near.mask * (1.0 - frost));
      rough = mix(0.07, 0.65, frost);
      glow = (1.0 - frost) * (vec3(0.010, 0.060, 0.115) * facing + vec3(0.13, 0.27, 0.36) * inner.mask + vec3(0.05, 0.12, 0.17) * inner.tall * inner.tall);
      glow += vec3(0.36, 0.52, 0.66) * pow(max(rim, 0.0), 3.0) * 0.55;`,
  },
  // A crust that floats on fire. Own number: how hot the plate under it is.
  magma: {
    build: chunk({
      faces: 30,
      depth: [0.93, 0.955],
      loose: 1.2,
      crease: 0.7,
      form({ d, face, ridge }, seed) {
        const rise = smooth(0, 0.13, ridge);
        return [0.875 + (0.10 + 0.07 * hash(face, seed, 3)) * rise + 0.05 * fbm(d.x * 4 + seed, d.y * 4, d.z * 4, 3) * rise, hash(face, seed, 8)];
      },
    }),
    detail(u, v) {
      const [x, y] = [u + 0.05 * fbm(u * 5, v * 5, 1, 5, 5), v + 0.05 * fbm(u * 5, v * 5, 5, 5, 5)];
      const [a, b] = [scatter(x, y, 5, 4), scatter(x, y, 14, 6)];
      const small = Math.exp(-(b.next - b.near) * 16) * smooth(-0.1, 0.5, noise(u * 6, v * 6, 4, 6));
      const crack = Math.max(Math.exp(-(a.next - a.near) * 24), small * 0.6);
      return [0.55 + 0.45 * fbm(u * 6, v * 6, 2, 6, 6) - 0.25 * crack, crack];
    },
    bump: [0.9, 1.0],
    material: new THREE.MeshStandardMaterial({ roughness: 0.95 }),
    surface: `
      float heat = 1.1 * exp(-own.x / 0.013) + 0.30 * exp(-own.x / 0.045) * (0.35 + far.mask);
      heat += smoothstep(0.35, 1.0, far.mask) * 0.50 * pow(abs(own.y), 4.0) + near.mask * 0.30 * exp(-own.x / 0.10) * own.y;
      heat *= 0.9 + 0.1 * sin(time * 1.7 + vSpot.x * 9.0 + shift * 40.0);
      color = mix(vec3(0.020, 0.018, 0.019), vec3(0.105, 0.092, 0.088), smoothstep(0.3, 0.8, far.tall * 0.5 + near.tall * 0.5));
      glow = vec3(1.15, 0.095, 0.008) * smoothstep(0.06, 0.75, heat) + vec3(2.3, 0.85, 0.14) * smoothstep(0.75, 1.45, heat);`,
  },
  // Black glass cut like a gem, with a night sky caught inside. Its edges break light into colours.
  glass: {
    build: chunk({
      faces: 16,
      depth: [0.88, 0.96],
      loose: 0.7,
      crease: 0.42,
      form: ({ d, flat, ridge }, seed) => [flat - 0.03 * Math.exp(-ridge / 0.03) + 0.01 * noise(d.x * 2 + seed, d.y * 2, d.z * 2), 0],
    }),
    detail(u, v) {
      const [dust, star] = [scatter(u, v, 41, 4), scatter(u, v, 13, 9)];
      const drift = smooth(-0.1, 0.5, fbm(u * 3, v * 3, 5, 4, 3));
      const light = drift * (0.10 + smooth(0.20, 0.03, dust.near) * dust.id ** 3) + smooth(0.10, 0.01, star.near) * star.id ** 2;
      return [0.5 + 0.35 * fbm(u * 3, v * 3, 1, 4, 3), light];
    },
    bump: [0.12, 0.05],
    material: new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.06, metalness: 0.5, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 3 }),
    surface: `
      Grain inner = grain(vSpot * 0.8 + shift + into * 0.18, share), deeper = grain(vSpot * 1.3 + shift + into * 0.42, share);
      float edge = exp(-own.x / 0.014);
      vec3 film = 0.5 + 0.5 * cos(6.2831853 * (rim * 1.5 + far.tall * 0.9 + vSpot.y * 0.4 + vec3(0.0, 0.33, 0.67)));
      glow = film * (pow(abs(rim), 4.0) * 0.35 + edge * (0.12 + 0.35 * rim));
      glow += vec3(1.0, 0.92, 0.80) * (inner.mask * 0.36 + deeper.mask * 0.24) * facing;
      rough = 0.05 + 0.15 * near.tall * near.tall;`,
  },
};

const cache = new Map<RockKind, RockSet>();

/** Slow the first time a kind is asked for, free after that. */
export function rockSet(kind: RockKind): RockSet {
  let set = cache.get(kind);
  if (!set) {
    const look = KINDS[kind];
    set = { shapes: [11, 23, 37, 53].map(look.build), material: dress(look) };
    cache.set(kind, set);
  }
  return set;
}
