import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { box, copy, Kit, ring, rod, tube, turned } from './kit.ts';
import type { Model, V3 } from './kit.ts';
import { EMBER, finish, glow } from './palette.ts';

export interface BossPart extends Model {
  /** time in seconds; charge 0 to 1, see each part. */
  pose(time: number, charge: number): void;
}

const { abs, cos, max, min, PI, sin, sqrt } = Math;
const { smoothstep } = THREE.MathUtils;
const vec = (v: V3): THREE.Vector3 => new THREE.Vector3(...v);

/** Turns a shape built along +Z to point along `direction`. */
const along = (g: THREE.BufferGeometry, direction: V3): THREE.BufferGeometry =>
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), vec(direction).normalize()));

// ---- Sculpting ----
// A solid is a function: metres to its surface, negative inside. Shapes are added and cut stroke by stroke,
// then skinned with triangles. Only the right half (x > 0) is worked; the left is its mirror image.

type Field = (x: number, y: number, z: number) => number;
interface Shape {
  field: Field;
  /** Spheres that together hold the shape: x, y, z, r each. Points that cannot feel it skip it. */
  bounds: Float64Array;
}
/** One pass of the chisel: add or cut a shape, with `soft` metres of blend where it meets the rest. */
type Stroke = readonly [op: '+' | '-', soft: number, shape: Shape];
/** A point on a bent stroke and its thickness there. */
type Bead = readonly [x: number, y: number, z: number, r: number];
/** What a sculpture fits in. */
type Box = readonly [x1: number, y0: number, y1: number, z0: number, z1: number];

/** An ellipsoid. */
function ball([ax, ay, az]: V3, [rx, ry, rz]: V3, turn: V3 = [0, 0, 0]): Shape {
  const e = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).elements;
  return {
    bounds: Float64Array.of(ax, ay, az, max(rx, ry, rz)),
    field(px, py, pz) {
      const dx = px - ax;
      const dy = py - ay;
      const dz = pz - az;
      const x = (e[0]! * dx + e[1]! * dy + e[2]! * dz) / rx;
      const y = (e[4]! * dx + e[5]! * dy + e[6]! * dz) / ry;
      const z = (e[8]! * dx + e[9]! * dy + e[10]! * dz) / rz;
      const k = sqrt(x * x + y * y + z * z);
      return (k * (k - 1)) / (sqrt((x * x) / (rx * rx) + (y * y) / (ry * ry) + (z * z) / (rz * rz)) || 1);
    },
  };
}

/** A smooth line through beads. `t` runs from 0 to 1. */
function strand(beads: readonly Bead[]): (t: number) => { at: THREE.Vector3; ahead: THREE.Vector3; r: number } {
  const path = new THREE.CatmullRomCurve3(beads.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const width = new THREE.CatmullRomCurve3(beads.map(([, , , r], i) => new THREE.Vector3(i, r, 0)));
  return (t) => ({ at: path.getPoint(t), ahead: path.getTangent(t), r: max(0.05, width.getPoint(t).y) });
}

/** Bent ridges whose crests point away from `core`. `keen` shapes the section: 0 is round, 1 a sharp crest with flat sides. */
const ridges =
  (core: V3) =>
  (beads: readonly Bead[], keen = 0): Shape => {
    const each = 6;
    const at = strand(beads);
    const line = Array.from({ length: beads.length * each + 1 }, (_, i) => {
      const p = at(i / (beads.length * each));
      const out = p.at.clone().sub(vec(core));
      return { ...p, out: out.addScaledVector(p.ahead, -out.dot(p.ahead)).normalize() };
    });
    const last = (line.length - 1) * 7;
    const w = Float64Array.from(line.flatMap(({ at, r, out }) => [at.x, at.y, at.z, r, out.x, out.y, out.z]));
    return {
      bounds: Float64Array.from(
        beads.flatMap((_, i) => {
          const piece = line.slice(i * each, (i + 1) * each + 1);
          const { center, radius } = new THREE.Sphere().setFromPoints(piece.map((p) => p.at));
          return [...center.toArray(), radius + max(...piece.map(({ r }) => r)) * (1 + keen * 0.42)];
        }),
      ),
      field(x, y, z) {
        // The nearest point of the line, then the exact distance to the pieces on either side of it.
        let near = 0;
        let least = Infinity;
        for (let i = 0; i <= last; i += 7) {
          const square = (x - w[i]!) ** 2 + (y - w[i + 1]!) ** 2 + (z - w[i + 2]!) ** 2;
          if (square < least) {
            near = i;
            least = square;
          }
        }
        let best = Infinity;
        for (let i = max(0, near - 7); i <= min(near, last - 7); i += 7) {
          const dx = w[i + 7]! - w[i]!;
          const dy = w[i + 8]! - w[i + 1]!;
          const dz = w[i + 9]! - w[i + 2]!;
          const t = min(1, max(0, ((x - w[i]!) * dx + (y - w[i + 1]!) * dy + (z - w[i + 2]!) * dz) / (dx * dx + dy * dy + dz * dz)));
          const s = 1 - t;
          const px = x - w[i]! - dx * t;
          const py = y - w[i + 1]! - dy * t;
          const pz = z - w[i + 2]! - dz * t;
          const square = px * px + py * py + pz * pz;
          const up = abs(px * (w[i + 4]! * s + w[i + 11]! * t) + py * (w[i + 5]! * s + w[i + 12]! * t) + pz * (w[i + 6]! * s + w[i + 13]! * t));
          const round = sqrt(square);
          const sharp = (sqrt(max(0, square - up * up)) + up) * 0.7071;
          best = min(best, round + (sharp - round) * keen - w[i + 3]! * s - w[i + 10]! * t);
        }
        return best;
      },
    };
  };

const EVERYWHERE = Float64Array.of(0, 0, 0, Infinity);
/** All but the shape. Cutting it trims to the shape. */
const outside = ({ field }: Shape): Shape => ({ bounds: EVERYWHERE, field: (x, y, z) => -field(x, y, z) });
/** All the space behind a plane. */
function behind(at: V3, normal: V3): Shape {
  const { normal: n, constant } = new THREE.Plane().setFromNormalAndCoplanarPoint(vec(normal), vec(at));
  return { bounds: EVERYWHERE, field: (x, y, z) => x * n.x + y * n.y + z * n.z + constant };
}

/** Might a point be within `reach` metres of a shape? */
function near({ bounds }: Shape, x: number, y: number, z: number, reach: number): boolean {
  for (let i = 0; i < bounds.length; i += 4) {
    const r = bounds[i + 3]! + reach;
    if (r > 0 && (x - bounds[i]!) ** 2 + (y - bounds[i + 1]!) ** 2 + (z - bounds[i + 2]!) ** 2 < r * r) return true;
  }
  return false;
}

/** The solid that a list of strokes leaves. */
const carve =
  (strokes: readonly Stroke[]): Field =>
  (x, y, z) => {
    let d = 1e3;
    for (const [op, soft, shape] of strokes) {
      const add = op === '+';
      if (!near(shape, x, y, z, add ? soft + d : soft - d)) continue;
      const s = add ? shape.field(x, y, z) : -shape.field(x, y, z);
      const blend = max(soft - abs(d - s), 0) ** 2 / (4 * soft || 1);
      d = add ? min(d, s) - blend : max(d, s) + blend;
    }
    return d;
  };

/** The way out of a solid at a point on its surface, felt `e` metres around it. */
function slope(solid: Field, { x, y, z }: THREE.Vector3, e: number): THREE.Vector3 {
  const a = solid(x + e, y - e, z - e);
  const b = solid(x - e, y - e, z + e);
  const c = solid(x - e, y + e, z - e);
  const d = solid(x + e, y + e, z + e);
  return new THREE.Vector3(a - b - c + d, -a - b + c + d, -a + b - c + d).normalize();
}

interface Skin {
  points: THREE.Vector3[];
  tris: [number, number, number][];
}

/** Skins the right half of a solid by dual contouring, which keeps chiselled edges sharp. */
function skin(solid: Field, [x1, y0, y1, z0, z1]: Box, cell: number): Skin {
  const n = [Math.ceil(x1 / cell) + 1, Math.ceil((y1 - y0) / cell), Math.ceil((z1 - z0) / cell)] as const;
  const step = [1, n[0] + 1, (n[0] + 1) * (n[1] + 1)] as const;
  // The first cell straddles x = 0, so its point lies on the centre line and the halves meet without a seam.
  const spot = (i: number, j: number, k: number): V3 => [(i - 0.5) * cell, y0 + j * cell, z0 + k * cell];
  // Blocks of 4x4x4 whose middle is far from the surface are filled without looking closer.
  const middles = new Map<number, number>();
  const values = new Float32Array(step[2] * (n[2] + 1));
  for (let k = 0, v = 0; k <= n[2]; k++) {
    for (let j = 0; j <= n[1]; j++) {
      for (let i = 0; i <= n[0]; i++, v++) {
        const block = (i >> 2) + (j >> 2) * 1e3 + (k >> 2) * 1e6;
        let d = middles.get(block);
        if (d === undefined) middles.set(block, (d = solid(...spot((i | 3) - 1.5, (j | 3) - 1.5, (k | 3) - 1.5))));
        values[v] = abs(d) > cell * 4.5 ? d : solid(...spot(i, j, k));
      }
    }
  }

  // Every grid edge that crosses the surface touches four cells: note the crossing in each and join them with a quad.
  const hits = new Map<number, { at: THREE.Vector3; out: THREE.Vector3 }[]>();
  const quads: number[][] = [];
  for (let k = 0; k <= n[2]; k++) {
    for (let j = 0; j <= n[1]; j++) {
      for (let i = 1; i <= n[0]; i++) {
        const v = i + j * step[1] + k * step[2];
        const ijk = [i, j, k] as const;
        for (const [a, b, c] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]] as const) {
          if (ijk[a] >= n[a] || ijk[b] === 0 || ijk[c] === 0 || ijk[b] >= n[b] || ijk[c] >= n[c]) continue;
          const [d0, d1] = [values[v]!, values[v + step[a]]!];
          if (d0 < 0 === d1 < 0) continue;
          const at = vec(spot(i, j, k));
          at.setComponent(a, at.getComponent(a) + (cell * d0) / (d0 - d1));
          const hit = { at, out: slope(solid, at, cell * 0.05) };
          const cells = [v, v - step[b], v - step[b] - step[c], v - step[c]];
          for (const id of cells) (hits.get(id) ?? hits.set(id, []).get(id)!).push(hit);
          quads.push(d0 < 0 ? cells : cells.reverse());
        }
      }
    }
  }

  // One point per cell, where the planes through its crossings meet.
  const points: THREE.Vector3[] = [];
  const index = new Map<number, number>();
  for (const [id, found] of hits) {
    const middle = id % step[1] === 0;
    if (middle) found.push(...found.map(({ at, out }) => ({ at: at.clone().setX(-at.x), out: out.clone().setX(-out.x) })));
    const p = new THREE.Vector3();
    for (const { at } of found) p.addScaledVector(at, 1 / found.length);
    const [lo, hi] = [p.clone().subScalar(cell * 0.6), p.clone().addScalar(cell * 0.6)];
    for (let pass = 0; pass < 12; pass++) {
      const move = new THREE.Vector3();
      for (const { at, out } of found) move.addScaledVector(out, out.dot(at) - out.dot(p));
      p.addScaledVector(move, 1.6 / found.length);
    }
    p.clamp(lo, hi);
    if (middle) p.x = 0;
    index.set(id, points.push(p) - 1);
  }
  const tris = quads.flatMap((quad): Skin['tris'] => {
    const [a, b, c, d] = quad.map((id) => index.get(id)!) as [number, number, number, number];
    const ac = points[a]!.distanceTo(points[c]!) < points[b]!.distanceTo(points[d]!);
    return ac ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
  });
  return { points, tris };
}

/** Folds away the edges that matter least until `count` triangles are left. Points on the centre line stay on it. */
function thin({ points, tris }: Skin, count: number): Skin {
  const faces = points.map(() => new Set<number>());
  // Per point, the planes of the faces around it, summed into a symmetric 4x4 matrix: any spot's squared distance from them all.
  const planes = points.map(() => new Float64Array(10));
  const facet = new THREE.Triangle();
  const plane = new THREE.Plane();
  tris.forEach((tri, f) => {
    const weight = facet.setFromPointsAndIndices(points, ...tri).getArea();
    const { normal: n, constant: d } = facet.getPlane(plane);
    for (const i of tri) {
      faces[i]!.add(f);
      for (const x of points[i]!.x === 0 ? [n.x, -n.x] : [n.x])
        [x * x, x * n.y, x * n.z, x * d, n.y * n.y, n.y * n.z, n.y * d, n.z * n.z, n.z * d, d * d].forEach((v, k) => (planes[i]![k]! += v * weight));
    }
  });
  const both = new Float64Array(10);
  const error = ({ x, y, z }: THREE.Vector3): number =>
    both[0]! * x * x + both[4]! * y * y + both[7]! * z * z + both[9]! + 2 * ((both[1]! * y + both[2]! * z + both[3]!) * x + (both[5]! * z + both[6]!) * y + both[8]! * z);

  const spot = new THREE.Vector3();
  const [before, after] = [new THREE.Vector3(), new THREE.Vector3()];
  /** Would moving a point to the spot turn a face over? Faces shared with `other` vanish. */
  const flips = (from: number, other: number): boolean => {
    for (const f of faces[from]!) {
      const tri = tris[f]!;
      if (tri.includes(other)) continue;
      facet.setFromPointsAndIndices(points, ...tri).getNormal(before);
      [facet.a, facet.b, facet.c][tri.indexOf(from)]!.copy(spot);
      if (facet.getNormal(after).dot(before) < 0.5) return true;
    }
    return false;
  };

  const gone = new Uint8Array(tris.length);
  let left = tris.length;
  for (let limit = 1e-4; left > count && limit < 100; limit *= 1.8) {
    const settled = new Uint8Array(points.length);
    for (let f = 0; f < tris.length && left > count; f++) {
      if (gone[f]) continue;
      const tri = tris[f]!;
      for (let side = 0; side < 3; side++) {
        let [a, b] = [tri[side]!, tri[(side + 1) % 3]!];
        if (settled[a] || settled[b]) continue;
        if (points[a]!.x === 0) [a, b] = [b, a];
        const [pa, pb] = [points[a]!, points[b]!];
        for (let k = 0; k < 10; k++) both[k] = planes[a]![k]! + planes[b]![k]!;
        spot.lerpVectors(pa, pb, 0.5);
        if (pb.x === 0 && pa.x !== 0) spot.copy(pb);
        else for (const p of [pa, pb]) if (error(p) < error(spot)) spot.copy(p);
        if (error(spot) > limit || flips(a, b) || flips(b, a)) continue;
        pb.copy(spot);
        planes[b]!.set(both);
        for (const g of faces[a]!) {
          const other = tris[g]!;
          if (other.includes(b)) {
            gone[g] = 1;
            left--;
            for (const i of other) if (i !== a) faces[i]!.delete(g);
          } else {
            other[other.indexOf(a)] = b;
            faces[b]!.add(g);
          }
        }
        settled[a] = settled[b] = 1;
        break;
      }
    }
  }
  return { points, tris: tris.filter((_, f) => !gone[f]) };
}

const attribute = (data: readonly number[], size: number): THREE.BufferAttribute => new THREE.Float32BufferAttribute(data, size);

/**
 * The right half of a sculpture in `count` triangles. Normals are read from the solid itself. Vertex colour is
 * baked shading, dark in the recesses and bright on worn edges. UVs are the front view, in metres.
 */
function sculpt(strokes: readonly Stroke[], fits: Box, cell: number, count: number): THREE.BufferGeometry {
  const half = carve(strokes);
  const solid: Field = (x, y, z) => half(abs(x), y, z);
  const { points, tris } = thin(skin(solid, fits, cell), count);
  const facet = new THREE.Triangle();
  const out = points.map(() => new THREE.Vector3());
  for (const tri of tris) {
    const n = facet.setFromPointsAndIndices(points, ...tri).getNormal(new THREE.Vector3());
    for (const i of tri) out[i]!.add(n);
  }
  const shades = points.map((p, i) => {
    const n = out[i]!.setX(p.x === 0 ? 0 : out[i]!.x).normalize();
    const probe = (d: number): number => solid(p.x + n.x * d, p.y + n.y * d, p.z + n.z * d);
    const open = max(0, probe(1) + probe(2.5) + probe(5)) / 8.5;
    const worn = max(0, 1 + probe(-1.2) / 1.2);
    return max(0.04, min(1, open ** 1.4)) * (1 + 1.4 * worn);
  });
  const [position, normal, color, uv]: [number[], number[], number[], number[]] = [[], [], [], []];
  for (const tri of tris) {
    const middle = facet.setFromPointsAndIndices(points, ...tri).getMidpoint(new THREE.Vector3());
    for (const i of tri) {
      const p = points[i]!;
      position.push(p.x, p.y, p.z);
      // Read a little inside the face, so each side of a hard edge keeps its own normal.
      normal.push(...slope(solid, p.clone().lerp(middle, 0.2), cell * 0.5).toArray());
      color.push(shades[i]!, shades[i]!, shades[i]!);
      uv.push(p.x, p.y);
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', attribute(position, 3))
    .setAttribute('normal', attribute(normal, 3))
    .setAttribute('color', attribute(color, 3))
    .setAttribute('uv', attribute(uv, 2));
}

/** One geometry from several, with the attributes they have in common. */
function fuse(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const plain = parts.map((g) => (g.index ? g.toNonIndexed() : g.clone()));
  for (const g of plain) for (const name of Object.keys(g.attributes)) if (!plain.every((other) => other.hasAttribute(name))) g.deleteAttribute(name);
  return mergeGeometries(plain);
}

/** The left half of a right one. */
function mirror(right: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = fuse([right]);
  for (const [name, { array, count, itemSize }] of Object.entries(g.attributes)) {
    if (['position', 'normal', 'uv'].includes(name)) for (let i = 0; i < count; i++) array[i * itemSize]! *= -1;
    // Swap two corners of every triangle, or it would face inwards.
    for (let i = itemSize; i < array.length; i += itemSize * 3) {
      const corner = array.slice(i, i + itemSize);
      array.copyWithin(i, i + itemSize, i + itemSize * 2);
      array.set(corner, i + itemSize);
    }
  }
  return g;
}

/** Fits a texture to the front view: `width` metres out from the centre line, mirrored on the left. */
function lay<T extends THREE.Texture>(texture: T, width: number, y0: number, y1: number): T {
  texture.repeat.set(1 / width, 1 / (y1 - y0));
  texture.offset.y = -y0 / (y1 - y0);
  texture.wrapS = THREE.MirroredRepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** Box blur, `r` texels either way. */
function blur(source: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (from: Float32Array, n: number, stride: number, rows: number, jump: number): Float32Array => {
    const to = new Float32Array(from.length);
    for (let row = 0; row < rows; row++) {
      const at = (i: number): number => from[row * jump + min(n - 1, max(0, i)) * stride]!;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        to[row * jump + i * stride] = sum / (r * 2 + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
    return to;
  };
  return pass(pass(source, w, 1, h, w), h, w, w, 1);
}

/**
 * The finish the chisel leaves, seen from the front at five texels a metre: far finer than the mesh.
 * Holds the normal's x and y, the depth, and shading that is dark in hollows and bright on worn edges.
 */
function relief(strokes: readonly Stroke[], [x1, y0, y1, z0, z1]: Box): THREE.DataTexture {
  const texel = 0.2;
  const [w, h] = [Math.round(x1 / texel), Math.round((y1 - y0) / texel)];
  // Only a few strokes reach any one tile of 8x8 texels.
  const tiles = new Map<number, Field>();
  const tile = (i: number, j: number): Field => {
    const id = (i >> 3) + (j >> 3) * w;
    let solid = tiles.get(id);
    if (!solid) {
      const [x, y] = [((i | 7) - 3) * texel, y0 + ((j | 7) - 3) * texel];
      solid = carve(strokes.filter(([, soft, { field, bounds }]) => near({ field, bounds: bounds.map((v, k) => (k % 4 === 2 ? 0 : v)) }, x, y, 0, soft + 6 * texel)));
      tiles.set(id, solid);
    }
    return solid;
  };
  const depth = new Float32Array(w * h).fill(z0);
  const lean = new Float32Array(w * h * 2);
  for (let k = 0; k < w * h; k++) {
    const [i, j] = [k % w, Math.floor(k / w)];
    const solid = tile(i, j);
    const p = new THREE.Vector3((i + 0.5) * texel, y0 + (j + 0.5) * texel, z1);
    for (let d = 1; d > 0.01 && p.z > z0; p.z -= max(0.02, d * 0.9)) d = solid(p.x, p.y, p.z);
    if (p.z <= z0) continue;
    depth[k] = p.z;
    // Felt over a hand's breadth at this scale: edges come out worn and catch the light.
    lean.set(slope(solid, p, 0.35).toArray().slice(0, 2), k * 2);
  }
  // The mesh reaches a little past what the front view shows, so spread the finish over every edge, and further into the void.
  let upper = Array.from(depth, (_, k) => k);
  for (let pass = 0; pass < 4; pass++) {
    const last = upper;
    const deep = (k: number): number => depth[last[k] ?? k] ?? z0;
    upper = last.map((from, k) => (pass > 0 && deep(k) > z0 ? from : [k - 1, k + 1, k - w, k + w].reduce((best, n) => (deep(n) > max(depth[best]!, deep(k) + 1) ? last[n]! : best), from)));
  }
  const [fine, broad] = [blur(depth, w, h, 3), blur(depth, w, h, 18)];
  const shade = blur(Float32Array.from(upper, (k) => 0.62 + (depth[k]! - fine[k]!) * 0.35 + (depth[k]! - broad[k]!) * 0.09), w, h, 1);
  const data = new Uint8ClampedArray(w * h * 4);
  upper.forEach((from, k) => data.set([127.5 + lean[from * 2]! * 127.5, 127.5 + lean[from * 2 + 1]! * 127.5, (255 * (depth[from]! - z0)) / (z1 - z0), 255 * shade[k]!], k * 4));
  return lay(new THREE.DataTexture(data, w, h), x1, y0, y1);
}

// ---- Fire ----
// Everything hot shares one ramp from ember to white, and each part has dials of its own: `time`, `stoke`
// (its charge) and `seed`, which sets copies of one part apart. Varyings are centroid because multisampling would
// otherwise read heat from beyond the edge of a triangle and scatter white-hot specks.

const FIRE = /* glsl */ `
uniform float time, stoke, seed;
vec3 ember( float h ) { h = clamp( h, 0.0, 1.8 ); return vec3( 2.4, 0.62 * h, 0.13 * h * h * h ) * h * h; }
float hash( vec3 p ) { p = fract( p * 0.3183 + 0.1 ) * 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float noise( vec3 p ) {
  vec3 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  const vec2 o = vec2( 0, 1 );
  return mix( mix( mix( hash( i ), hash( i + o.yxx ), f.x ), mix( hash( i + o.xyx ), hash( i + o.yyx ), f.x ), f.y ),
    mix( mix( hash( i + o.xxy ), hash( i + o.yxy ), f.x ), mix( hash( i + o.xyy ), hash( i + o.yyy ), f.x ), f.y ), f.z );
}`;
const CRACKS = /* glsl */ `
vec3 scatter( vec3 p ) { return fract( sin( vec3( dot( p, vec3( 127.1, 311.7, 74.7 ) ), dot( p, vec3( 269.5, 183.3, 246.1 ) ), dot( p, vec3( 113.5, 271.9, 124.6 ) ) ) ) * 43758.5453 ); }
// 0 on the walls between Voronoi cells, rising towards their middles.
float cracks( vec3 p ) {
  p += 0.35 * vec3( noise( p * 1.7 ), noise( p * 1.7 + 9.0 ), noise( p * 1.7 + 17.0 ) );
  vec3 cell = floor( p ), f = fract( p );
  float d1 = 8.0, d2 = 8.0;
  for ( int k = -1; k <= 1; k ++ ) for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) {
    vec3 g = vec3( i, j, k );
    vec3 r = g + scatter( cell + g ) - f;
    float d = dot( r, r );
    if ( d < d1 ) { d2 = d1; d1 = d; } else d2 = min( d2, d );
  }
  return sqrt(max(d2, 0.0)) - sqrt(max(d1, 0.0));
}`;

/** Open fire, streaming from v = 0 to v = 1 of its UVs. The `heat` attribute says how hot each point burns. */
const flame = new THREE.ShaderMaterial({
  // Fires are bowls and domes turned from the middle out, which leaves the side we look at facing backwards.
  side: THREE.BackSide,
  uniforms: { time: { value: 0 }, stoke: { value: 0 }, seed: { value: 0 } },
  vertexShader: 'attribute float heat; centroid varying float vHeat; centroid varying vec2 vUv; void main() { vHeat = heat; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
  fragmentShader: /* glsl */ `
    centroid varying float vHeat; centroid varying vec2 vUv;
    ${FIRE}
    void main() {
      vec2 around = vec2( cos( vUv.x * 6.2832 ), sin( vUv.x * 6.2832 ) );
      float n = noise( vec3( around * 3.0, vUv.y * 2.5 - time * 1.3 ) ) * 0.6 + noise( vec3( around * 9.0, vUv.y * 5.0 - time * 2.6 ) ) * 0.4;
      gl_FragColor = vec4( ember( vHeat * ( 0.6 + 0.7 * stoke ) * ( 0.5 + n ) ), 1.0 );
    }`,
});

/** Gives a fire its heat, from the middle (v = 0) out. */
function hot(g: THREE.BufferGeometry, heat: (v: number) => number): THREE.BufferGeometry {
  const uv = g.getAttribute('uv');
  return g.setAttribute('heat', attribute(Array.from({ length: uv.count }, (_, i) => heat(uv.getY(i))), 1));
}

/** GLSL to add after the named chunks of three's own shader. */
type Extra = Readonly<Record<string, string>>;
const extend = (source: string, extra: Extra): string =>
  Object.entries(extra).reduce((code, [chunk, glsl]) => code.replace(`#include <${chunk}>`, `#include <${chunk}>\n${glsl}`), source);

/** A new material from a shared finish. `key` names the shader it ends up with. */
function rework(base: THREE.MeshStandardMaterial, look: THREE.MeshPhysicalMaterialParameters, key: string, vertex: Extra, fragment: Extra): THREE.MeshStandardMaterial {
  const material = base.clone();
  material.setValues(look);
  material.onBeforeCompile = (shader, renderer) => {
    base.onBeforeCompile(shader, renderer);
    shader.vertexShader = extend(shader.vertexShader, vertex);
    shader.fragmentShader = extend(shader.fragmentShader, fragment);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/** The Keepers' brass, dulled: at this size the bright finish glitters like treasure. */
const oldBrass = (): THREE.MeshStandardMaterial => rework(finish('brass'), { color: 0xa87632, roughness: 0.46, normalScale: new THREE.Vector2(0.2, 0.2) }, 'plain', {}, {});

const templates = new Map<string, THREE.Group>();
/** A copy of a named template, built the first time it is asked for, with fire of its own. `move` poses its joints. */
function part(name: string, radius: number, muzzles: THREE.Vector3[], make: () => THREE.Group, move?: (root: THREE.Group, time: number, charge: number) => void): BossPart {
  const { root, flash } = copy(templates.get(name) ?? templates.set(name, make()).get(name)!);
  const dials = { time: { value: 0 }, stoke: { value: 0 }, seed: { value: Math.random() * 100 } };
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o.material instanceof THREE.ShaderMaterial) {
      o.material = o.material.clone();
      Object.assign(o.material.uniforms, dials);
    } else if (o.material instanceof THREE.MeshStandardMaterial) {
      const { material } = o;
      const { onBeforeCompile } = material;
      material.onBeforeCompile = (shader, renderer) => {
        onBeforeCompile(shader, renderer);
        Object.assign(shader.uniforms, dials);
      };
    }
  });
  return {
    root,
    radius,
    muzzles,
    engines: [],
    flash,
    pose(time, charge) {
      dials.time.value = time;
      dials.stoke.value = charge;
      move?.(root, time, charge);
    },
  };
}

// ---- Sheets ----
// Horns, plates and hoops are skinned over loops of points. Each vertex carries a colour and a heat.

/** Skins loops of points into a sheet, closed round each loop. U runs round, V from the first loop to the last. */
function sheet(loops: readonly (readonly V3[])[]): THREE.BufferGeometry {
  const n = loops[0]!.length;
  const index = loops.slice(1).flatMap((_, j) =>
    Array.from({ length: n }, (_, i) => {
      const [a, b] = [j * n + i, j * n + ((i + 1) % n)];
      return [a, b, a + n, b, b + n, a + n];
    }).flat(),
  );
  const uv = loops.flatMap((loop, j) => loop.flatMap((_, i) => [i / n, j / (loops.length - 1)]));
  return new THREE.BufferGeometry().setIndex(index).setAttribute('position', attribute(loops.flat(2), 3)).setAttribute('uv', attribute(uv, 2));
}

const PORCELAIN = new THREE.Color(0xf0e4cc);
const FLESH = new THREE.Color(0x1c0d0b);
/** Porcelain, darkened towards flesh. */
const stained = (stain: number): THREE.Color => PORCELAIN.clone().lerp(FLESH, stain);

/** Colours a sheet and sets its embers, from the UVs. */
function glaze(g: THREE.BufferGeometry, at: (u: number, v: number) => readonly [colour: THREE.Color, heat: number]): THREE.BufferGeometry {
  const uv = g.getAttribute('uv');
  const glazes = Array.from({ length: uv.count }, (_, i) => at(uv.getX(i), uv.getY(i)));
  return g.setAttribute('color', attribute(glazes.flatMap(([colour]) => colour.toArray()), 3)).setAttribute('heat', attribute(glazes.map(([, heat]) => heat), 1));
}

/** Burns where the `heat` attribute says so. */
const GLOWING = {
  vertex: { common: 'attribute float heat; centroid varying float vHeat; centroid varying vec3 vAt;', begin_vertex: 'vHeat = heat; vAt = position;' },
  fragment: {
    common: `centroid varying float vHeat; centroid varying vec3 vAt;\n${FIRE}`,
    emissivemap_fragment: 'totalEmissiveRadiance += ember( vHeat * ( 0.4 + stoke ) * ( 0.7 + 0.6 * noise( vAt * 0.5 - vec3( 0.0, time, 0.0 ) ) ) );',
  },
};

// ---- Seven for the devil: the mask ----
// Sculpted looking along +Z in a frame of its own, then turned to face -Z with the mouth at the centre.

const ridge = ridges([0, 2, -24]);
const BACK = -9;
const FRONT = 32;
const flat = behind([0, 0, BACK + 1], [0, 0, 1]);

const FACE_FITS: Box = [48, -12, 44, BACK, FRONT];
const FACE: readonly Stroke[] = [
  // Skull and muzzle.
  ['+', 0, ball([0, 9, -8], [27, 30, 20])],
  ['+', 4, ball([0, -2, 1], [17.5, 10, 14.5])],
  // Cheekbone, sweeping up to the ear, and the hollow under it.
  ['+', 2.5, ridge([[8, 3, 9, 3], [14.5, 3.4, 11.5, 4.4], [22, 7, 6, 4.2], [28, 12, -5, 2]], 0.6)],
  ['-', 2.5, ball([22, -2, 8], [6, 4.5, 6], [0, 0, 0.6])],
  // The fold from nostril round the grin.
  ['+', 0.8, ridge([[7.5, 6, 14.5, 0.6], [12.5, 2.8, 16.4, 2], [18.5, 2.8, 12.6, 2.2], [22.6, -0.5, 6.5, 1.7], [22.5, -7, 1, 0.5]], 0.6)],
  // Trim to the line of the grin, open the mouth, and add the upper lip.
  ['-', 0.5, outside(ball([0, 25, 0], [38, 29.8, 60]))],
  ['-', 0.5, ball([0, -9, 2], [16.5, 9, 11])],
  ['+', 0.5, ridge([[0, -3.8, 15.6, 1.4], [7, -3, 15.2, 1.4], [13, -1, 12.8, 1.3], [19.5, 3, 7.6, 0.6]], 0.5)],
  // Eye socket.
  ['-', 1, ball([12.4, 10.6, 16], [7.8, 4.2, 8.5], [0, 0, 0.42])],
  // Brow, low over the eye, and the furrows above it.
  ['+', 0.8, ridge([[1.4, 9.6, 17, 1], [4.4, 12.4, 19.4, 3.2], [11, 17.6, 17.6, 4.4], [18.5, 21, 11, 3.6], [25.5, 21.5, 2, 0.8]], 0.75)],
  ['+', 0.8, ridge([[1.2, 15.5, 15, 0.9], [5.2, 20.6, 15.6, 2], [11.5, 24.6, 12.4, 2.2], [19, 27, 5, 0.6]], 0.85)],
  ['+', 0.8, ridge([[0.9, 21, 13.4, 0.8], [4.6, 26, 12.6, 1.8], [10.5, 29.4, 8.6, 1.8], [17, 31, 2, 0.5]], 0.85)],
  // The boss the horn springs from.
  ['+', 3, ball([22.4, 21.5, -4], [8, 6, 7])],
  // Lower lid and bag.
  ['+', 0.5, ridge([[5, 6.8, 14, 0.5], [10.6, 6.6, 13.8, 1.3], [16.4, 9.6, 11, 1.2], [20.6, 14.4, 6, 0.4]], 0.7)],
  ['+', 0.6, ridge([[6, 4.6, 14.2, 0.4], [11.6, 3.8, 15.4, 1.4], [18, 7, 11.4, 1.3], [23, 12.4, 4.4, 0.3]], 0.75)],
  // Nose: a blade on a broad root, long hooked tip, curled nostril, snarl line.
  ['+', 2, ridge([[0, 14, 11, 3], [0, 7, 15, 4.2], [0, 2.4, 17, 4.8], [0, 0, 16, 3.6]], 0.2)],
  ['+', 1, ridge([[0, 16, 13, 1.2], [0, 10.5, 20.4, 2.7], [0, 5, 25, 2.9], [0, 0.4, 26.6, 2.6], [0, -2.8, 23.6, 1]], 0.9)],
  ['+', 0.6, ridge([[3.2, 6.2, 18.4, 0.8], [6.8, 5.2, 17, 2], [7.4, 2, 16, 2], [4.4, 0, 18, 1.2]], 0.3)],
  ['-', 0.6, ball([3.7, 1.6, 19.4], [1.5, 1.7, 4])],
  ['+', 0.5, ridge([[2.6, 9.4, 18, 0.3], [5, 7.4, 16.6, 0.9], [8, 6.4, 14.6, 0.3]], 0.7)],
  // Ear.
  ['+', 1.5, ridge([[26, 4, -5, 2], [33, 8, -5, 4], [39, 8.4, -4, 3], [47, 5, -2, 0.2]], 0.5)],
  ['-', 0.6, ridge([[29, 5.6, -1, 0.8], [34, 8.4, -0.5, 2.3], [39.4, 8.3, 0, 1.6], [45, 6, 0, 0.2]], 0.2)],
  // Flames of hair.
  ['+', 0.6, ridge([[11, 30, 6, 0.8], [15.4, 32.6, 3.4, 2.4], [17, 35.6, 0.8, 1.8], [20.5, 37.4, 0.6, 0.9], [23.6, 37, 2, 0.2]], 0.85)],
  ['+', 0.6, ridge([[5.5, 29, 9.5, 0.8], [9.6, 33, 8, 2.6], [10, 37, 5, 2], [13.5, 40.4, 4.5, 1], [17, 41, 6, 0.2]], 0.85)],
  ['+', 0.6, ridge([[0.9, 24, 14, 0.8], [3.4, 30, 13, 2.6], [3, 35.6, 9.4, 2.2], [6, 40.5, 8, 1.1], [9.4, 42.5, 9.5, 0.2]], 0.85)],
  ['-', 0, flat],
];

const JAW_FITS: Box = [32, -47, 7, BACK, FRONT];
const JAW: readonly Stroke[] = [
  // Jawbone, hollowed and trimmed to the line of the grin.
  ['+', 0, ridge([[25, 2, -4.5, 3], [21.5, -7, 2, 3.8], [13, -15, 8.5, 4.2], [4, -20.5, 12.5, 4.4]], 0.6)],
  ['+', 3, ball([1, -12, 7], [13, 6, 8])],
  ['-', 0.5, ball([0, 22, 6], [26, 31.6, 44])],
  ['-', 1, ball([0, -9, 1], [16, 9.5, 11.5])],
  // Chin and lower lip.
  ['+', 1.5, ridge([[1.6, -12.5, 14, 1], [3, -17, 17.5, 2.8], [3.2, -21, 17.5, 3], [2.4, -25, 14, 2]], 0.7)],
  ['+', 0.5, ridge([[0, -10.4, 15.4, 1.4], [8, -8.8, 14.6, 1.4], [14, -4.8, 11.6, 1.3], [20.4, 2.4, 6.4, 0.6]], 0.5)],
  // Whiskers and a forked beard, curling out like flames.
  ['+', 0.6, ridge([[21, -1, 5, 0.8], [22.8, -7, 2.4, 2.1], [22.6, -12, 0, 1.7], [25.6, -15.4, 0, 0.9], [28.4, -15.6, 2, 0.2]], 0.9)],
  ['+', 0.6, ridge([[16, -7, 9.5, 0.8], [18, -13.5, 6.4, 2.5], [17.4, -19.5, 3.6, 2.1], [20.6, -23.6, 3.4, 1.1], [23.8, -24.4, 5.4, 0.2]], 0.9)],
  ['+', 0.6, ridge([[10.8, -12, 13, 0.8], [13, -19, 10.8, 2.8], [12.2, -25.6, 7.6, 2.3], [15.6, -30.6, 7.2, 1.2], [19, -31.8, 9.4, 0.2]], 0.9)],
  ['+', 0.6, ridge([[6.4, -16, 15.8, 0.8], [8.6, -23, 14.6, 3], [7.4, -30.4, 11.2, 2.5], [10.4, -36, 10.6, 1.3], [14, -38, 13, 0.2]], 0.9)],
  ['+', 0.6, ridge([[1.8, -20, 17.5, 1], [4, -27, 18.4, 3.1], [3, -34.6, 15, 2.6], [5.6, -41, 14.4, 1.4], [9.4, -44, 17, 0.2]], 0.9)],
  // The split down the middle.
  ['-', 0, behind([0.45, 0, 0], [1, 0, 0])],
  ['-', 0, flat],
];

/** How each inlay looks, and its roughness (green) and metalness (blue). */
const TONES = {
  iron: { colour: '#4a403c', surface: 'rgb(0,150,215)' },
  brass: { colour: '#a87632', surface: 'rgb(0,108,255)' },
  ivory: { colour: '#e6dcc6', surface: 'rgb(0,96,0)' },
};
/** Inlay in the front view, in metres. Lines are `width` wide, cut into tiles or dots by `dash`. Width 0 fills the outline and edges it in brass. */
const INLAY: readonly (readonly [tone: keyof typeof TONES, width: number, dash: number[], path: string])[] = [
  // Nose, brow (cut into tiles), studs, cheekbone.
  ['ivory', 0, [], 'M0 16 Q1.7 11 1.2 5 Q1 1 0 -1.4 L-2 -1.4 L-2 16 Z'],
  ['ivory', 0, [], 'M3.2 12.8 Q8 21.4 21.8 22.9 Q11.4 18.8 3.2 12.8 Z'],
  ['iron', 4, [0.35, 1.5], 'M3.6 13 Q9.6 20.2 21.4 22.6'],
  ['brass', 1.1, [0, 3], 'M5.2 20.4 Q10.6 25 19 26.6'],
  ['ivory', 0, [], 'M10.4 4 Q17 5.4 26 12.4 Q20 9.4 16.6 7.4 Q13 5.6 10.4 4 Z'],
  ['brass', 0.5, [], 'M10 2.2 Q18 3 27 11'],
  // Lips, lower lid, thorns down the jaw.
  ['brass', 1, [], 'M0 -3.9 Q12 -2.9 19.4 3 M0 -10.4 Q13 -7.8 20.6 2.8'],
  ['brass', 0.8, [], 'M5 6.8 Q11 5.4 16.4 9.6 Q19 11.8 20.6 14.4'],
  ['ivory', 0, [], 'M23 1 Q25.6 1 26.8 -1.6 Q24.4 -1 22.8 -3 Z M22 -3.6 Q24.6 -3.6 25.6 -6.4 Q23.2 -5.6 21.2 -7.2 Z M20 -7.8 Q22.6 -8 23.2 -10.8 Q21 -9.8 18.6 -11 Z M17.2 -11.6 Q19.8 -12 20 -14.8 Q18 -13.6 15.4 -14.2 Z'],
  // Ear, hair and beard.
  ['brass', 0.7, [], 'M29 10 Q34 13 39.4 11.4 Q44 9.6 47 5'],
  ['brass', 0.6, [], 'M1.4 24 Q4.6 31 3 36 Q4.6 41 9 42.4 M6 29.6 Q10.6 34 10 37.4 Q12 40.8 17 41 M11.6 30.4 Q17 33 17.2 36 Q20 38 23.6 37'],
  ['brass', 0.6, [], 'M2 -20.4 Q4.6 -28 3 -34.8 Q4 -41 9.2 -43.8 M6.6 -16.4 Q9.6 -24 7.4 -30.6 Q8.6 -36.4 13.6 -38 M11 -12.4 Q14 -20 12.2 -25.8 Q14 -31 18.8 -31.8'],
];
/** Paints the inlay of the whole face, jaw included. */
function inlay(layer: 'colour' | 'surface'): THREE.Texture {
  const [width, y0, y1] = [FACE_FITS[0], JAW_FITS[1], FACE_FITS[2]];
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [1024, 2048];
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = TONES.iron[layer];
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const scale = canvas.height / (y1 - y0);
  pen.setTransform(canvas.width / width, 0, 0, -scale, 0, y1 * scale);
  for (const [tone, thick, dash, path] of INLAY) {
    const shape = new Path2D(path);
    pen.fillStyle = TONES[tone][layer];
    pen.strokeStyle = TONES[thick ? tone : 'brass'][layer];
    pen.lineWidth = thick || 0.5;
    pen.lineCap = dash[0] === 0 ? 'round' : 'butt';
    pen.setLineDash(dash);
    if (!thick) pen.fill(shape);
    pen.stroke(shape);
  }
  const texture = lay(new THREE.CanvasTexture(canvas), width, y0, y1);
  if (layer === 'colour') texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** An old wound down one side of the face: a crack and its branches, in the front view. */
const SCAR = [
  [[-9, 34], [-11.4, 26.4], [-9.4, 20.6], [-14, 14.4], [-12.2, 6.4], [-16.6, 1.8], [-15.4, -2]],
  [[-11.4, 26.4], [-14.6, 24.6]],
  [[-9.4, 20.6], [-6.4, 19.4], [-5.4, 16.8]],
  [[-14, 14.4], [-18.6, 15.4], [-21, 13.4]],
  [[-12.2, 6.4], [-8.6, 4.4]],
].flatMap((line) => line.slice(1).map((end, i) => `vec4( ${[...line[i]!, ...end].map((v) => v.toFixed(1)).join(', ')} )`));

/** Inlaid iron that wears a relief. The fires in eye and mouth light it, and its deepest cuts glow. */
const carvedIron = (finishing: THREE.Texture, map: THREE.Texture, surface: THREE.Texture): THREE.MeshStandardMaterial =>
  rework(
    finish('iron'),
    { color: 0xffffff, roughness: 1, metalness: 1, map, roughnessMap: surface, metalnessMap: surface, normalMap: finishing, normalMapType: THREE.ObjectSpaceNormalMap },
    'carved',
    { common: 'centroid varying vec3 vAt;', begin_vertex: 'vAt = position;' },
    {
      common: /* glsl */ `
        centroid varying vec3 vAt;
        ${FIRE}
        const vec4 SCAR[ ${SCAR.length} ] = vec4[]( ${SCAR.join(', ')} );
        // Metres from the edge of the wound, which is widest where it started and thins out along its branches.
        float scar( vec2 p ) {
          float d = 9.0;
          for ( int i = 0; i < ${SCAR.length}; i ++ ) {
            vec2 a = p - SCAR[ i ].xy, b = SCAR[ i ].zw - SCAR[ i ].xy;
            float t = clamp( dot( a, b ) / dot( b, b ), 0.0, 1.0 );
            d = min( d, length( a - b * t ) - ( i < 6 ? 0.3 - 0.045 * float( i ) : 0.16 - 0.14 * t ) );
          }
          return d;
        }
        // Light on a facet from a fire in the right half of the face. The left has its twin.
        float lit( vec3 facet, vec3 fire, float reach ) {
          float side = sign( vAt.x );
          vec3 ray = fire * vec3( side, 1.0, 1.0 ) - vAt;
          float d = length( ray );
          return max( 0.0, dot( facet, ray / d ) + 0.1 ) / ( 1.0 + d * d / ( reach * reach ) );
        }`,
      normal_fragment_maps: /* glsl */ `
        vec4 cut = texture2D( normalMap, vNormalMapUv );
        vec2 lean = ( cut.xy * 2.0 - 1.0 ) * vec2( sign( vNormalMapUv.x ), 1.0 );
        float facing = sqrt( max( 0.0, 1.0 - dot( lean, lean ) ) );
        vec3 carvedNormal = normalize( normalMatrix * vec3( lean, facing ) );
        // Where the front view cannot see the surface, the relief is someone else's: keep the mesh's own normal.
        float seen = ( 1.0 - smoothstep( 0.6, 2.0, abs( vAt.z - mix( ${BACK}.0, ${FRONT}.0, cut.z ) ) ) ) * smoothstep( 0.2, 0.7, dot( nonPerturbedNormal, carvedNormal ) ) * smoothstep( 0.1, 0.35, facing );
        normal = normalize( mix( nonPerturbedNormal, carvedNormal, seen ) );
        float shade = mix( 0.38, cut.a, seen );
        diffuseColor.rgb *= shade * ( 0.5 + 1.4 * shade * shade );`,
      emissivemap_fragment: /* glsl */ `
        vec3 facet = normalize( normal * normalMatrix );
        float glow = lit( facet, vec3( 12.0, 10.4, 15.0 ), 5.0 ) + lit( facet, vec3( 0.0, -7.5, 13.0 ), 9.0 );
        float flicker = 0.75 + 0.5 * noise( vec3( time * 3.0, vAt.xy * 0.05 ) );
        totalEmissiveRadiance += ember( ( 0.35 + 0.8 * stoke ) * flicker ) * glow * shade * ( 0.05 + diffuseColor.rgb );
        // What follows is drawn in the front view, so it must stay off the flat back.
        float front = step( ${BACK + 1.5}, vAt.z );
        totalEmissiveRadiance += ember( front * ( 1.0 - smoothstep( 0.03, 0.16, cut.a ) ) * ( 0.3 + 0.6 * stoke ) * flicker );
        float wound = scar( vAt.xy + 0.7 * vec2( noise( vAt * 0.8 ), noise( vAt * 0.8 + 7.0 ) ) - 0.35 ) + 0.16 * noise( vAt * 1.6 );
        diffuseColor.rgb *= mix( 1.0, smoothstep( 0.0, 0.5, wound ), front );
        totalEmissiveRadiance += ember( front * ( 1.0 - smoothstep( 0.0, 0.16, wound ) ) * ( 0.7 + 0.55 * stoke ) * flicker );`,
    },
  );

/** Teeth like the jaws of a gin trap: how far out along the lip, and how long. */
const UPPER_TEETH = [[1.9, 5], [5.6, 4.8], [9.2, 6], [12.6, 4.2], [15.6, 3.4], [18, 2.6]] as const;
const LOWER_TEETH = [[3.7, 4.8], [7.4, 4.8], [11, 4.6], [14.2, 4], [17, 3]] as const;
const tooth = (x: number, lip: number, long: number): THREE.BufferGeometry =>
  new THREE.ConeGeometry(2.3, abs(long), 4).rotateY(PI / 4).rotateX(long < 0 ? PI : 0).scale(1, 1, 0.75).translate(x, lip + long / 2, 13.3 - 0.022 * x * x);

const HINGE: V3 = [25.5, 1, -4];
/** The way out of a horn's socket. */
const TEMPLE: V3 = [0.29, 0.93, -0.17];

function makeMask(): THREE.Group {
  const face = new THREE.Group();
  face.rotation.y = PI;
  face.position.y = 5.6;
  face.scale.setScalar(0.93);
  const [colour, surface] = [inlay('colour'), inlay('surface')];
  const [iron, brass] = [finish('iron'), oldBrass()];
  const steel = rework(iron, { color: 0x9a928a, roughness: 0.4 }, 'rim', {}, {});

  const half = sculpt(FACE, FACE_FITS, 0.8, 3600);
  const fixed = new Kit(24);
  for (const [x, long] of UPPER_TEETH) fixed.pair(tooth(x, -3.6 + 0.019 * x * x, -long), steel);
  fixed.pair(new THREE.OctahedronGeometry(1), steel, { at: [11.7, 10.2, 10.6], turn: [0, 0, -0.12], scale: [0.75, 4, 0.7] });
  // The sockets the horns are torn from: a collar, and what is left of its claws.
  const collar = turned([[7.4, -3], [9.4, -2.6], [9.9, 0.4], [9.2, 1.6], [8.2, 1.6], [7.8, -1.5], [6, -3]], 18);
  const claws = Array.from({ length: 9 }, (_, i) => {
    const long = 3.4 + 2.6 * sin(i * 4.1);
    return new THREE.ConeGeometry(1.8, long, 4).rotateX(PI / 2 - 0.16).translate(0, 9.1, 1 + long / 2).rotateZ(i * 0.7);
  });
  fixed.pair(along(fuse([collar, ...claws]), TEMPLE), iron, { at: [23.6, 25, -5] }).pair(along(ring(9.7, 0.7, undefined, 6, 28), TEMPLE), brass, { at: [23.8, 25.6, -5.1] });
  fixed.pair(along(turned([[2.6, -1], [2.2, 0.8], [1.4, 1.4], [0, 1.6]], 12), [0.9, 0, 0.45]), brass, { at: [27.4, 1, -4] });
  face.add(new THREE.Mesh(fuse([half, mirror(half)]), carvedIron(relief(FACE, FACE_FITS), colour, surface)), ...fixed.build().children);

  // The jaw is split. Each half swings on its own hinge.
  const jaw = sculpt(JAW, JAW_FITS, 0.8, 2200);
  const jawIron = carvedIron(relief(JAW, JAW_FITS), colour, surface);
  for (const side of [1, -1]) {
    const teeth = new Kit(24);
    for (const [x, long] of LOWER_TEETH) teeth.add(tooth(x * side, -10.4 + 0.034 * x * x, long), steel);
    teeth.add(tube([[12.4 * side, -8.4, 8], [15 * side, -6.6, 14], [18.8 * side, -2.8, 16.8], [20.2 * side, 3.4, 16.4]], 2.7, 0.2, 12, 14), finish('shell'));
    const hinge = new THREE.Group();
    hinge.name = `jaw${side}`;
    hinge.position.set(HINGE[0] * side, HINGE[1], HINGE[2]);
    hinge.add(new THREE.Mesh(side > 0 ? jaw : mirror(jaw), jawIron), ...teeth.build().children);
    for (const o of hinge.children) o.position.copy(hinge.position).negate();
    face.add(hinge);
  }

  // The furnace in the throat. Its lower half is longer and narrower, to fill the gap where the jaw splits.
  const bowl = hot(turned([[0, -9], [0.3, -7], [0.7, -3], [1, 2]], 32), (v) => 1.25 - 1.25 * v).scale(22, 20, 1);
  const { array } = bowl.getAttribute('position');
  for (let i = 0; i < array.length; i += 3) {
    const low = max(0, -array[i + 1]! / 20) ** 2;
    array[i]! *= 1 - 0.5 * low;
    array[i + 1]! -= 7 * low;
  }
  const throat = new THREE.Mesh(bowl.translate(0, -7, 0), flame);
  throat.name = 'throat';
  throat.position.y = -2;
  const fires = [
    hot(turned([[0, 3.4], [0.35, 3.2], [0.7, 2.4], [1, 0]]), (v) => 1.05 - 0.45 * v).scale(7.4, 4.6, 1).rotateZ(0.42).translate(12.4, 10.6, 7.6),
    hot(turned([[0, -0.3], [1, 0]], 8), () => 0.42).scale(2.3, 2.5, 1).translate(3.7, 1.6, 17.2),
    along(hot(turned([[0, -2], [1, 0]], 12), (v) => 0.75 - 0.4 * v).scale(8, 8, 1), TEMPLE).translate(23.6, 25, -5),
  ];
  face.add(throat, new THREE.Mesh(fuse([...fires, ...fires.map(mirror)]), flame));
  return new THREE.Group().add(face);
}

/** Charge drops the split jaw and stokes eyes and throat. */
export function buildMask(): BossPart {
  return part('mask', 34, [new THREE.Vector3(0, -1, -13)], makeMask, (root, time, charge) => {
    const open = charge + 0.03 * sin(time * 1.9);
    for (const side of [1, -1]) root.getObjectByName(`jaw${side}`)!.rotation.set(open * 0.5, side * open * 0.12, side * open * 0.14);
    // Shut, the furnace leans forward to hide in the beard.
    root.getObjectByName('throat')!.rotation.x = -0.36 * (1 - charge);
  });
}

/** The line of the right horn from the temple: up and back, out, down, forward, and the tip flicking out in front. */
const HORN: readonly Bead[] = [
  [-12.6, 0.4, 4.2, 7.9], [-9.5, 8.8, 6.5, 7.3], [0.5, 14.5, 9, 6.5], [10, 9.5, 9, 5.7], [12.5, -1.5, 5.5, 4.9], [6.5, -10, -0.5, 4],
  [-3, -9.5, -6.5, 3.1], [-6.5, -1, -11.5, 2.3], [-1, 6, -15.5, 1.5], [8, 7.5, -19, 0.8], [16.5, 11.5, -21.5, 0.08],
];
/** Growth rings: each is a cup set in the one before, wide at the lip and drawn in at the root. */
const RINGS = 36;
const CUP = [0, 0.3, 0.8, 0.999];
/** Where a ring starts. They are not evenly spaced. */
const lip = (ring: number): number => ring + 0.3 * sin(ring * 2.4);

function makeHorn(side: -1 | 1): THREE.Group {
  const line = strand(HORN);
  const rows = Array.from({ length: RINGS * CUP.length }, (_, j) => ({ ring: Math.floor(j / CUP.length), root: CUP[j % CUP.length]! }));
  const loops = rows.map(({ ring, root }) =>
    Array.from({ length: 16 }, (_, i): V3 => {
      const phi = (i / 16) * PI * 2;
      const { at, ahead, r } = line(min(1, max(0, (lip(ring) + (lip(ring + 1) - lip(ring)) * root + 0.22 * cos(phi)) / RINGS)));
      const out = at.clone().addScaledVector(ahead, -at.dot(ahead)).normalize();
      // A ram's horn is a rounded triangle in section, keel outward. No two rings are alike.
      const thick = r * (1 - (0.13 + 0.07 * sin(ring * 5.3)) * root) * (1 + 0.1 * cos(3 * phi) + 0.06 * cos(phi));
      return at.addScaledVector(out, cos(phi) * thick).addScaledVector(ahead.cross(out), sin(phi) * thick * 0.92).toArray();
    }),
  );
  const horn = glaze(toCreasedNormals(sheet(loops), 0.5), (u, v) => {
    const { root } = rows[Math.round(v * (rows.length - 1))]!;
    const bone = smoothstep(v + 0.03 * sin(u * 44), 0.62, 0.9);
    return [new THREE.Color(0x2b2422).lerp(PORCELAIN, bone).multiplyScalar(1 - 0.85 * root ** 4), root > 0.9 ? max(0, 1.1 - v * 1.3) : 0];
  });
  // The iron's hammer dents, stretched into long gouge marks.
  const uv = horn.getAttribute('uv');
  for (let i = 0; i < uv.array.length; i++) uv.array[i]! *= 5;
  const material = rework(finish('iron'), { color: 0xffffff, vertexColors: true, metalness: 0.45, roughness: 0.5, normalScale: new THREE.Vector2(0.6, 0.6) }, 'glowing', GLOWING.vertex, GLOWING.fragment);
  return new THREE.Group().add(new THREE.Mesh(side > 0 ? horn : mirror(horn), material));
}

/** Charge stokes the embers between the rings. -1 is the left horn (-X), 1 the right. */
export function buildHorn(side: -1 | 1): BossPart {
  return part(`horn${side}`, 13, [], () => makeHorn(side));
}

// ---- Four for birth: the serpent ----
// Bands of broken porcelain over dark flesh. Its light shows in the gaps.

/** A plate of a band, in degrees round from the top: middle, half width, how far its tip reaches forward, how high its keel stands, and how far off centre the tip is (-1 to 1). */
type Plate = readonly [middle: number, half: number, tip: number, keel: number, skew?: number];
/** Broken eggshell round the neck: long shards above, stubs below, no two alike. */
const RUFF: readonly Plate[] = [
  [5, 17, 9, 6.5, 0.3], [34, 13, 1.5, 0.6, -0.4], [66, 19, 9, 6, 0.45], [100, 15, 3, 2.2, 0.4], [131, 16, 6, 4.4, -0.4],
  [178, 32, 1, 0.4, 0.2], [226, 16, 5, 3.4, 0.4], [257, 15, 3.5, 2.4, -0.5], [291, 19, 10, 7, -0.4], [325, 14, 2, 0.8, 0.4],
];
const WIDE: readonly Plate[] = [[0, 30, 4.4, 1], [58, 28, 3, 0.8], [112, 26, 2.2, 0.6], [180, 42, 1, 0.2], [248, 26, 2.2, 0.6], [302, 28, 3, 0.8]];
const NARROW: readonly Plate[] = [[29, 29, 2.8, 0.8], [86, 28, 2.2, 0.6], [136, 22, 1.4, 0.4], [180, 22, 0.8, 0.2], [224, 22, 1.4, 0.4], [274, 28, 2.2, 0.6], [331, 29, 2.8, 0.8]];

/** A band of armour: flares to `r0` at its front edge `z0`, narrows to `r1` at `z1`, where the next band covers it. */
type Band = readonly [plates: readonly Plate[], z0: number, z1: number, r0: number, r1: number];
/** Its section, from under the lip, round it, and back along the plate: how far back (0 to 1), metres back, metres up. */
const LIP = [[0.65, 0, -0.75], [0, 0.6, -0.95], [0, 0, -0.5], [0, 0.35, -0.02], [0.12, 0.3, 0.05], [0.42, 0, 0], [0.66, 0, 0], [1, 0, -0.4]] as const;

function band([plates, z0, z1, r0, r1]: Band): THREE.BufferGeometry {
  const size = r0 / 9.3;
  const columns = plates.toReversed().flatMap(([middle, half, tip, keel, skew = 0]) =>
    [1, 0.86, (1 + skew) / 2, skew, (skew - 1) / 2, -0.86].map((s) => {
      const notch = abs(s) === 1;
      const off = (s - skew) / (s > skew ? 1 - skew : 1 + skew);
      // Scales are rounded, shards break straight.
      const point = 1 - abs(off) ** (skew ? 0.85 : 1.25);
      return {
        a: ((middle + s * half) * PI) / 180,
        front: z0 + ((notch ? 1 + tip * 0.4 : 0) - tip * point) * size,
        keel: (keel * point - (notch ? 0.5 : 0)) * size,
      };
    }),
  );
  const loops = LIP.map(([back, inset, up]) =>
    columns.map(({ a, front, keel }): V3 => {
      const r = r0 + (r1 - r0) * back ** 0.75 + (0.9 * (1 - back) ** 4 + up) * size + keel * (1 - back * 0.7);
      return [sin(a) * r, cos(a) * r, front + inset * size + (z1 - front) * back];
    }),
  );
  // Hottest where the next band's lip is about to cover it, and on the underside.
  return glaze(toCreasedNormals(sheet(loops), 0.45), (_, v) => {
    if (v < 0.3) return [stained(0.9 - 1.2 * v), 0.85 - 2.4 * v];
    const covered = smoothstep(v * 7 - 3, 1, 3);
    return [stained(0.75 * covered), 0.95 * covered];
  });
}

/** A swept-back blade standing on the Y axis, hot at the root. */
function blade(tall: number): THREE.BufferGeometry {
  const loops = [0, 0.3, 0.62, 0.86, 1].map((v) => {
    const chord = 2.5 * (1 - v ** 1.6);
    const wide = 0.42 * (1 - v) + 0.02;
    return [[0, -1], [1, -0.2], [0.7, 0.6], [0, 1], [-0.7, 0.6], [-1, -0.2]].map(([x, z]): V3 => [x! * wide, tall * v, tall * 0.75 * v ** 1.7 + z! * chord]);
  });
  return glaze(toCreasedNormals(sheet(loops), 0.4), (_, v) => [stained(0.35 * (1 - v) ** 3), 0.8 * (1 - v) ** 3]);
}

/** A broadhead whose wings sweep forward: where the wings are, where the middle is, half width, half height. */
const BARB = [[23, 23, 1, 1.1], [27, 27, 1.2, 1.4], [23.6, 27.6, 6.4, 1.9], [30.5, 30.5, 3.4, 1.7], [40, 40, 0.05, 0.05]] as const;
const barb = (): THREE.BufferGeometry =>
  glaze(toCreasedNormals(sheet(BARB.map(([wing, z, w, h]): V3[] => [[w, 0, wing], [0, h, z], [-w, 0, wing], [0, -h, z]])), 0.4), (_, v) => [PORCELAIN, v < 0.4 ? 0.5 : 0]);

/** Needle teeth down both sides of a jaw. A negative length hangs down. */
const needles = (teeth: readonly (readonly [x: number, z: number, long: number])[], y: number): THREE.BufferGeometry[] =>
  teeth.flatMap(([x, z, long]) =>
    [x, -x].map((side) => glaze(new THREE.ConeGeometry(0.6, abs(long), 5).rotateX(long < 0 ? PI + 0.15 : -0.15).translate(side, y + long / 2, z), () => [PORCELAIN, 0])),
  );

// The head is sculpted as it flies, looking along -Z.
const spine = ridges([0, -1, 0]);
const PALATE = ball([0, -4, -6], [3.6, 4.6, 11.4]);
const SKULL: readonly Stroke[] = [
  ['+', 0, ball([0, 2.2, 1.5], [5.4, 4.8, 7])],
  ['+', 2.5, spine([[0, 2, -3, 4], [0, 1.2, -9, 2.8], [0, 0.5, -14, 2], [0, 0, -17, 1.1]], 0.4)],
  // Cheek, running back to a spike.
  ['+', 0.8, spine([[3, 0.2, -7.5, 1], [4.8, -0.1, -2.5, 2.3], [6.2, 0.6, 2.5, 2.3], [8, 2, 6.5, 1.2], [10, 3.4, 9.5, 0.2]], 0.6)],
  // Eye socket, open towards the front, the brow over it that ends in a horn bud, and the crest.
  ['-', 0.6, spine([[3.4, 2.2, -9, 0.8], [5, 2.6, -5, 1.7], [6.4, 3.2, -1.6, 1]])],
  ['+', 0.5, spine([[1.2, 3.2, -12, 0.5], [2.8, 4.2, -8, 1], [4.9, 5.1, -3.6, 1.4], [6, 7.3, 0.5, 1.5], [7.4, 11, 3, 1.1], [10.6, 16, 3.6, 0.15]], 0.7)],
  ['+', 0.5, spine([[0, 2.8, -13.5, 0.5], [0, 4.4, -8, 0.9], [0, 6.8, -2, 1.3], [0, 8, 3, 1.3], [0, 9.4, 7.5, 0.3]], 0.9)],
  // Lip, nostril, palate.
  ['+', 0.5, spine([[0, -0.8, -17.8, 0.8], [1.8, -1.2, -14.2, 0.8], [3.2, -1.5, -9, 0.9], [4.9, -1.5, -4, 1], [6.2, -0.8, 0.5, 0.8]], 0.6)],
  ['-', 0.3, ball([1.4, 1.7, -15.4], [0.7, 0.5, 1.2])],
  ['-', 0.2, behind([0, -2.4, 0], [0, 1, 0])],
  ['-', 0.4, PALATE],
  // The tooth it broke the shell with.
  ['+', 0.6, spine([[0, 1, -16.6, 1.1], [0, 2.6, -18.4, 0.7], [0, 5, -19, 0.12]], 0.3)],
];
const GULLET = ball([0, -0.6, -6.2], [3.3, 3, 9]);
const MANDIBLE: readonly Stroke[] = [
  ['+', 0, spine([[5.4, -1.8, 3, 1.5], [4.5, -3.2, -3, 1.7], [2.9, -3.2, -9, 1.3], [1.1, -2.8, -14, 1], [0, -2.6, -15.8, 0.9]], 0.5)],
  ['+', 1, ball([0, -4.4, -5], [4, 1.5, 9])],
  ['+', 0.5, spine([[0, -3.4, -14.6, 1.1], [0, -5.2, -13.6, 0.9], [0, -8, -11, 0.15]], 0.4)],
  ['+', 0.5, spine([[4.4, -3.2, -2, 1], [6.4, -4.8, 2.5, 1.1], [8.4, -6.4, 6.5, 0.2]], 0.7)],
  ['-', 0.3, GULLET],
];
const JOINT: V3 = [0, -1.4, 2];

/** A sculpture made whole and glazed: porcelain outside, flesh and embers in the cuts and wherever the `mouth` was cut. */
function glazed(strokes: readonly Stroke[], mouth: Shape, fits: Box, count: number): THREE.BufferGeometry {
  const half = sculpt(strokes, fits, 0.36, count);
  const g = fuse([half, mirror(half)]);
  const [position, shades] = [g.getAttribute('position'), g.getAttribute('color')];
  const at = new THREE.Vector3();
  const glazes = Array.from({ length: position.count }, (_, i): [THREE.Color, number] => {
    at.fromBufferAttribute(position, i);
    // The fire in the throat lights the way out.
    if (abs(mouth.field(at.x, at.y, at.z)) < 0.25) return [FLESH, max(0.2, 1.5 + at.z / 9)];
    const shade = shades.getX(i);
    return [stained(1 - smoothstep(shade, 0.08, 0.5)), 0.8 * (1 - smoothstep(shade, 0.03, 0.3))];
  });
  return g.setAttribute('color', attribute(glazes.flatMap(([colour]) => colour.toArray()), 3)).setAttribute('heat', attribute(glazes.map(([, heat]) => heat), 1));
}

/** Porcelain that broke and healed over fire: hot at the gaps, with a net of seams, some live and wide, some long cold. */
const shell = (): THREE.MeshStandardMaterial =>
  rework(finish('shell'), { color: 0xffffff, vertexColors: true, normalMap: null, roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.4 }, 'seamed', GLOWING.vertex, {
    common: `centroid varying float vHeat; centroid varying vec3 vAt;\n${FIRE}\n${CRACKS}`,
    emissivemap_fragment: /* glsl */ `
      float seam = cracks( vAt / 5.0 + seed );
      float live = smoothstep( 0.35, 0.65, noise( vAt * 0.22 + seed ) );
      float line = 1.0 - smoothstep( 0.006 + 0.01 * live, 0.012 + 0.014 * live + fwidth( seam ) * 1.4, seam );
      diffuseColor.rgb *= ( 1.0 - 0.9 * line ) * ( 0.84 + 0.16 * smoothstep( 0.0, 0.16, seam ) );
      totalEmissiveRadiance += ember( max( vHeat, line * ( 0.2 + 0.6 * live ) ) * ( 0.68 + 0.2 * stoke ) * ( 0.7 + 0.6 * noise( vAt * 0.35 + seed - vec3( 0.0, 0.0, time * 2.0 ) ) ) );`,
  });

/** Dark meat lit from inside through fissures that crawl. */
const meat = (): THREE.MeshStandardMaterial =>
  rework(finish('iron'), { color: 0x1a0c0a, roughness: 0.42, metalness: 0.1 }, 'meat', GLOWING.vertex, {
    common: `centroid varying float vHeat; centroid varying vec3 vAt;\n${FIRE}`,
    emissivemap_fragment: /* glsl */ `
      float vein = abs( noise( vAt * 0.55 + seed + vec3( 0.0, 0.0, time * 0.8 ) ) - 0.5 ) + 0.5 * abs( noise( vAt * 1.3 - seed ) - 0.5 );
      totalEmissiveRadiance += ember( vHeat * ( 0.6 + 0.5 * stoke ) * ( 1.25 - smoothstep( 0.0, 0.2, vein ) ) );`,
  });

interface Segment {
  bands: readonly Band[];
  /** Blades down the back: where, how high above the axis they stand, how tall. */
  crest: readonly (readonly [z: number, y: number, tall: number])[];
  /** The flesh inside, turned round Z. */
  flesh: readonly (readonly [r: number, z: number])[];
}
const SEGMENTS: Record<'head' | 'body' | 'tail', Segment> = {
  head: {
    bands: [[RUFF, 3.5, 10, 9.4, 5.9]],
    crest: [[6.4, 8, 5.5], [10.6, 6, 5]],
    flesh: [[0, -5], [4.6, -3], [5.6, 2], [5.6, 9], [4.4, 12.4], [0, 14.2]],
  },
  body: {
    bands: [[WIDE, -11.2, 2.5, 9.9, 6.4], [NARROW, -1.4, 10, 8.4, 5.9]],
    crest: [[-6.4, 8.4, 5.5], [-2.1, 7.6, 6.5], [2.1, 7.2, 6], [6.4, 6.6, 5.2]],
    flesh: [[0, -14.2], [4.4, -12.4], [5.6, -8.5], [5.6, 8.5], [4.4, 12.4], [0, 14.2]],
  },
  tail: {
    bands: [[WIDE, -11.2, 2.5, 9.9, 6.2], [NARROW, -1.4, 8.5, 8, 4.8], [WIDE, 5.6, 14.5, 6.4, 3.2], [NARROW, 12, 20, 4.6, 2], [WIDE, 18, 25, 3.1, 1]],
    crest: [[-6.4, 8.4, 5.5], [-2.1, 7.5, 6], [2.1, 6.8, 5.6], [6.4, 5.6, 5.2], [10.6, 4.8, 4.8], [14.8, 3.6, 4.2], [19, 2.6, 3.6]],
    flesh: [[0, -14.2], [4.4, -12.4], [5.6, -8.5], [5.2, 2], [2.8, 14], [1, 25], [0, 26]],
  },
};

function makeSerpent(name: 'head' | 'body' | 'tail'): THREE.Group {
  const { bands, crest, flesh } = SEGMENTS[name];
  const [root, porcelain] = [new THREE.Group(), shell()];
  const plates = [...bands.map(band), ...crest.map(([z, y, tall]) => blade(tall).translate(0, y, z))];
  if (name === 'tail') plates.push(barb(), barb().rotateZ(PI / 2));
  if (name === 'head') {
    plates.push(glazed(SKULL, PALATE, [11.5, -3, 17, -20, 11], 3600), ...needles([[1.2, -16.2, -3.6], [2.1, -13.6, -2.2], [2.9, -11, -3], [3.7, -8.2, -2.2], [4.5, -5.4, -2], [5.2, -2.8, -1.5]], -1.7));
    const lower = [glazed(MANDIBLE, GULLET, [10, -9, 1, -18, 8], 1600), ...needles([[1, -15, 3], [1.9, -12.4, 2.2], [2.7, -9.8, 2.6], [3.5, -7, 1.9], [4.2, -4.2, 1.6]], -2.3)];
    const jaw = new THREE.Mesh(fuse(lower).translate(-JOINT[0], -JOINT[1], -JOINT[2]), porcelain);
    jaw.name = 'jaw';
    jaw.position.set(...JOINT);
    const gaze: V3 = [0.62, 0.05, -0.78];
    const pupil = glaze(along(new THREE.OctahedronGeometry(1).scale(0.2, 1.15, 0.3), gaze).translate(5.2, 3, -4.9), () => [FLESH, 0]);
    plates.push(pupil, mirror(pupil));
    const eye = along(hot(turned([[0, 1.3], [0.35, 1.2], [0.7, 0.8], [1, 0]], 12), () => 1).scale(2, 1.25, 1).rotateZ(0.35), gaze).translate(4.5, 2.9, -4);
    const throat = hot(turned([[0, -3], [0.5, -2], [1, 1]], 16), (v) => 1.2 - 0.7 * v).scale(3.6, 3.4, 1).rotateY(PI).translate(0, -2, -1.5);
    root.add(jaw, new THREE.Mesh(fuse([eye, mirror(eye), throat]), flame));
  }
  return root.add(new THREE.Mesh(fuse(plates), porcelain), new THREE.Mesh(hot(turned(flesh, 18), () => 0.8), meat()));
}

/** Charge opens the head's jaw and stokes the fire in every part. */
export function buildSerpent(name: 'head' | 'body' | 'tail'): BossPart {
  return part(name, 9.5, name === 'head' ? [new THREE.Vector3(0, -2, -16)] : [], () => makeSerpent(name), (root, time, charge) => {
    const jaw = root.getObjectByName('jaw');
    if (jaw) jaw.rotation.x = -0.62 * charge - 0.04 - 0.03 * sin(time * 2.3);
  });
}

// ---- Four for birth: the egg ----

/** A point of the shell in the direction `d`. */
function onShell(d: THREE.Vector3): THREE.Vector3 {
  const wide = 41 * (1 - 0.13 * d.y - 0.05 * d.y * d.y);
  return new THREE.Vector3(d.x * wide, d.y * 52, d.z * wide);
}
function shellNormal(d: THREE.Vector3): THREE.Vector3 {
  const side = new THREE.Vector3(d.z, 0, -d.x).normalize();
  const tangent = (t: THREE.Vector3): THREE.Vector3 => onShell(d.clone().addScaledVector(t, 1e-3).normalize()).sub(onShell(d.clone().addScaledVector(t, -1e-3).normalize()));
  return tangent(side).cross(tangent(new THREE.Vector3().crossVectors(d, side).normalize())).normalize();
}

/** A smooth wander, about -2 to 2. */
const wander = (p: THREE.Vector3, f: number): number => sin(p.x * f * 1.3 + p.y * f * 2.1) + sin(p.y * f * 1.7 - p.z * f * 1.9) + sin(p.z * f * 1.1 + p.x * f * 2.3);
/** Where the hatchling pecks, and how late the cracks start there. */
const PECKS = [[0.25, 0.5, -0.8, 0], [-0.9, -0.05, -0.1, 0.12], [0.6, -0.4, 0.6, 0.08], [-0.3, 0.45, 0.8, 0.2]] as const;
/** The charge at which cracks arrive in a direction, up to about 0.7. */
const arrival = (d: THREE.Vector3): number => max(0.02, min(...PECKS.map(([x, y, z, late]) => late + new THREE.Vector3(x, y, z).angleTo(d) * 0.42)) + 0.025 * wander(d, 5));

/**
 * The shell, broken into Voronoi pieces that fit without a seam until they open. Per vertex: `piece` is the middle of
 * its piece and when that comes loose, `crack` is when the crack arrives, metres from the break and metres deep, and
 * `away` points out over the break.
 */
function shards(count: number): THREE.BufferGeometry {
  let seed = 5;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const jitter = (): number => (random() - 0.5) * 0.24;
  const sites = Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * i + 1) / count;
    const a = i * 2.39996 + random() * 0.5;
    const r = sqrt(1 - y * y);
    return new THREE.Vector3(cos(a) * r + jitter(), y + jitter(), sin(a) * r + jitter()).normalize();
  });
  const [position, normal, piece, crack, away]: [number[], number[], number[], number[], number[]] = [[], [], [], [], []];
  for (const site of sites) {
    // Start from a big square in the tangent plane and cut it back halfway to every neighbour.
    const side = new THREE.Vector3(site.z, 0.01, -site.x).normalize();
    const up = new THREE.Vector3().crossVectors(site, side);
    let outline = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => site.clone().addScaledVector(side, x!).addScaledVector(up, y!));
    for (const other of sites) {
      if (other === site || other.dot(site) < 0.2) continue;
      const cut = site.clone().sub(other);
      outline = outline.flatMap((p, i) => {
        const q = outline[(i + 1) % outline.length]!;
        const [dp, dq] = [p.dot(cut), q.dot(cut)];
        const cross = dp < 0 !== dq < 0 ? [p.clone().lerp(q, dp / (dp - dq))] : [];
        return dp < 0 ? cross : [p, ...cross];
      });
    }
    // Break the straight edges. The shift depends only on the place, so neighbours still fit.
    const edge = outline.flatMap((p, i) => {
      const [a, b] = [p.clone().normalize(), outline[(i + 1) % outline.length]!.clone().normalize()];
      const steps = max(1, Math.round(a.distanceTo(b) / 0.1));
      return Array.from({ length: steps }, (_, k) => {
        const q = a.clone().lerp(b, k / steps).normalize();
        return q.add(new THREE.Vector3(wander(q, 31), wander(q, 37), wander(q, 41)).multiplyScalar(0.0085)).normalize();
      });
    });
    const n = edge.length;
    const over = edge.map((q, i) => edge[(i + 1) % n]!.clone().sub(edge.at(i - 1)!).cross(q).normalize());
    const middle = onShell(site);
    const wide = middle.distanceTo(onShell(edge[0]!));
    /** Adds a vertex `inset` of the way from the edge to the middle, `deep` metres under the surface. */
    const put = (i: number, inset: number, deep = 0, face?: THREE.Vector3): void => {
      const d = edge[i % n]!.clone().lerp(site, inset).normalize();
      const out = shellNormal(d);
      position.push(...onShell(d).addScaledVector(out, -deep).toArray());
      normal.push(...(face ?? out).toArray());
      piece.push(...middle.toArray(), arrival(site));
      crack.push(arrival(d), inset * wide, deep);
      away.push(...over[i % n]!.toArray());
    };
    for (let i = 0; i < n; i++) {
      for (const [a, b] of [[0, 0.12], [0.12, 0.5]] as const) for (const [k, inset] of [[i, a], [i + 1, a], [i + 1, b], [i, a], [i + 1, b], [i, b]] as const) put(k, inset);
      for (const [k, inset] of [[i, 0.5], [i + 1, 0.5], [i, 1]] as const) put(k, inset);
      // The broken side.
      const face = edge[(i + 1) % n]!.clone().cross(edge[i]!).normalize();
      for (const [k, deep] of [[i, 0.1], [i + 1, 2.2], [i + 1, 0.1], [i, 0.1], [i, 2.2], [i + 1, 2.2]] as const) put(k, 0, deep, face);
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', attribute(position, 3))
    .setAttribute('normal', attribute(normal, 3))
    .setAttribute('piece', attribute(piece, 4))
    .setAttribute('crack', attribute(crack, 3))
    .setAttribute('away', attribute(away, 3));
}

const eggShell = (): THREE.MeshStandardMaterial =>
  rework(
    finish('shell'),
    { color: 0xdccfb4, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.2, normalMap: null },
    'egg',
    {
      common: /* glsl */ `
        attribute vec4 piece; attribute vec3 crack, away;
        uniform float stoke;
        centroid varying vec3 vAt, vCrack, vEye; centroid varying float vOpen;`,
      begin_vertex: /* glsl */ `
        vAt = position;
        vCrack = crack;
        vEye = ( inverse( modelViewMatrix ) * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        // The crack arrives and gapes. Once it has run right round, the piece lifts and tilts.
        vOpen = smoothstep( crack.x, crack.x + 0.3, stoke );
        float loose = smoothstep( piece.w + 0.15, piece.w + 0.55, stoke );
        float rim = 1.0 - smoothstep( 0.0, 3.0, crack.y );
        transformed -= away * rim * ( vOpen * 0.4 + loose * 0.5 - 0.04 );
        // Whole, the pieces overlap by a hair and their sides sink out of sight, so nothing shows between them.
        transformed -= normalize( position ) * step( 0.05, crack.z ) * 2.0 * ( 1.0 - smoothstep( 0.0, 0.25, vOpen ) );
        vec3 axis = sin( piece.zxy * 1.7 );
        transformed += loose * ( normalize( piece.xyz ) * ( 1.2 + 0.8 * axis.x ) + cross( axis, position - piece.xyz ) * 0.03 );`,
    },
    {
      common: /* glsl */ `
        centroid varying vec3 vAt, vCrack, vEye; centroid varying float vOpen;
        ${FIRE}
        ${CRACKS}
        // One ragged blot in some of the cells of a grid. More of them, and larger, where it is thick.
        float speckle( vec3 p, float thick ) {
          p += 0.45 * vec3( noise( p * 2.1 ), noise( p * 2.1 + 5.0 ), noise( p * 2.1 + 11.0 ) );
          vec3 spot = scatter( floor( p ) );
          float size = 0.3 * spot.y * step( spot.x, thick );
          return 1.0 - smoothstep( size - 0.05, size + 0.02, length( fract( p ) - 0.3 - 0.4 * spot.zxy ) + 0.02 );
        }
        // The hatchling's shadow on the shell: a coil of balls melted together, head up, turning slowly. 0 dark, 1 clear.
        float candled( vec3 from, vec3 ray ) {
          float near = 2.0;
          for ( int i = 0; i < 32; i ++ ) {
            float s = 1.0 - pow( max( 0.0, 1.0 - float( i ) / 31.0 ), 1.5 );
            float a = s * 11.5 - time * 0.22 + 0.25 * sin( time * 0.9 + s * 9.0 );
            float wide = 21.0 - 6.0 * s;
            vec3 c = vec3( cos( a ) * wide, 25.0 - 50.0 * s + 2.0 * sin( time * 0.7 + s * 5.0 ), sin( a ) * wide );
            float r = 8.2 * ( 1.0 - 0.88 * s * s ) * min( 1.0, 0.75 + 0.1 * float( i ) );
            float d = length( cross( ray, c - from ) ) / r;
            float melt = max( 0.0, 0.5 - abs( near - d ) );
            near = min( near, d ) - melt * melt * 0.5;
          }
          return smoothstep( 0.6, 1.1, near );
        }`,
      color_fragment: /* glsl */ `
        // Speckled like a magpie's egg, thickest in a wreath round the blunt end.
        float wreath = 0.35 + 0.65 * ( 1.0 - smoothstep( 0.0, 26.0, abs( vAt.y + 26.0 + 8.0 * noise( vAt * 0.05 ) ) ) );
        float blots = max( speckle( vAt / 5.5, wreath ), max( speckle( vAt / 2.6 + 40.0, wreath ), 0.6 * speckle( vAt / 1.4 + 80.0, wreath ) ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.065, 0.035 ), 0.8 * blots );
        // Scorched along the breaks, so the fire has something dark to shine against.
        diffuseColor.rgb *= 1.0 - 0.85 * vOpen * exp( - max( 0.0, vCrack.y ) / 1.5 );`,
      emissivemap_fragment: /* glsl */ `
        float outside = step( vCrack.z, 0.05 );
        float towards = max( 0.0, dot( normal, normalize( vViewPosition ) ) );
        // Hairlines run ahead of the breaks.
        float arrived = smoothstep( vCrack.x - 0.06, vCrack.x + 0.12, stoke ) * outside;
        if ( arrived > 0.0 ) {
          float hair = cracks( vAt / 11.0 + 3.0 );
          float line = ( 1.0 - smoothstep( 0.004, 0.006 + fwidth( hair ) * 1.4, hair ) ) * arrived * smoothstep( 0.42, 0.62, noise( vAt * 0.16 ) );
          diffuseColor.rgb *= 1.0 - 0.85 * line;
          totalEmissiveRadiance += ember( line * ( 0.15 + 0.7 * stoke ) );
        }
        // Light leaks out along the breaks and burns on their sides.
        float leak = exp( - max( 0.0, vCrack.y ) / ( 0.2 + 0.7 * vOpen ) ) * vOpen;
        totalEmissiveRadiance += ember( leak * ( 0.4 + 0.5 * stoke ) * ( 1.0 + 0.2 * vCrack.z ) );
        // Pearl: the glaze turns from rose to green as it turns away.
        diffuseColor.rgb *= mix( vec3( 0.88, 1.0, 0.96 ), vec3( 1.0, 0.94, 0.96 ), smoothstep( 0.2, 0.8, towards ) );`,
      lights_fragment_end: /* glsl */ `
        // Where the sun does not drown it, the egg shines with its own light, and its heart beats.
        float shadow = outside * ( 1.0 - smoothstep( 0.0, 0.5, dot( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, vec3( 0.333 ) ) ) );
        if ( shadow > 0.0 ) {
          float beat = pow( max( 0.0, sin( time * 2.6 ) ), 6.0 ) + 0.6 * pow( max( 0.0, sin( time * 2.6 - 0.7 ) ), 6.0 );
          float through = candled( vAt, normalize( vAt - vEye ) ) * ( 0.8 + 0.3 * noise( vAt * 0.09 - vec3( 0.0, time * 0.5, 0.0 ) ) );
          totalEmissiveRadiance += ember( ( 0.52 + 0.12 * beat + 0.2 * stoke ) * ( 0.22 + 0.78 * through ) * towards ) * shadow;
        }`,
    },
  );

/** A hoop: the way through it, how far along that it sits (-1 to 1), the part of its turn that is left, and its width. */
type Hoop = readonly [through: V3, shift: number, from: number, to: number, wide: number];
const HOOPS: readonly Hoop[] = [
  [[0.06, 1, 0.05], 0.5, 0.03, 0.93, 5],
  [[-0.1, 1, 0.04], -0.08, 0.66, 1.52, 6.4],
  [[0.05, 1, -0.08], -0.62, 0, 1, 5],
  [[1, 0, 0.1], 0.02, 0.3, 1.18, 5],
  [[0.1, 0.02, 1], -0.03, -0.14, 0.72, 5],
];
function addHoop(kit: Kit, brass: THREE.Material, [axis, shift, from, to, wide]: Hoop): void {
  const through = vec(axis).normalize();
  const u = new THREE.Vector3(axis[1], axis[2], axis[0]).cross(through).normalize();
  const w = new THREE.Vector3().crossVectors(through, u);
  const steps = Math.round((to - from) * 32);
  /** A point on the band: which step, how high off the shell, how far across. Torn ends spring off. */
  const spot = (step: number, high: number, across: number): V3 => {
    const turn = from + ((to - from) * step) / steps;
    const d = through.clone().multiplyScalar(shift).addScaledVector(u, cos(turn * PI * 2)).addScaledVector(w, sin(turn * PI * 2)).normalize();
    const out = shellNormal(d);
    const loose = to - from < 1 ? max(0, 1 - min(turn - from, to - turn) / 0.09) ** 2 : 0;
    const side = through.clone().addScaledVector(out, -through.dot(out)).normalize();
    return onShell(d).addScaledVector(out, 0.4 + high + loose * 9).addScaledVector(side, across + loose * 2.5).toArray();
  };
  const strip = (section: readonly (readonly [high: number, across: number])[]): THREE.BufferGeometry =>
    sheet(Array.from({ length: steps + 1 }, (_, i) => section.map(([high, across]) => spot(i, high, across))));
  const h = wide / 2;
  kit.add(strip([[0, h], [1.1, h], [1.1, -h], [0, -h]]), finish('iron'));
  for (const s of [-h, h]) kit.add(strip([[0.7, s + 0.8], [1.9, s], [0.7, s - 0.8]]), brass);
  for (let i = 1; i < steps; i += 3) {
    const at = spot(i, 1.1, 0);
    kit.add(along(turned([[1.3, 0], [1, 0.7], [0, 1]], 6), vec(at).sub(vec(spot(i, 0, 0))).toArray()), brass, { at });
  }
}

/** What the cage hung from, what it stood on, and the lock on its front. */
function addFittings(kit: Kit, brass: THREE.Material): void {
  const [iron, ember] = [finish('iron'), glow(EMBER, 3)];
  const up: V3 = [-PI / 2, 0, 0];
  kit.add(turned([[17, -4.6], [15.6, -2.2], [10, 1.2], [5, 2.6], [3.4, 4.4], [0, 5]], 20), iron, { at: [0, 51, 0], turn: up });
  kit.add(turned([[15, -4], [12, -1], [4, 1.4], [2.6, 3], [4, 5], [2.4, 7.4], [0, 16]], 16), iron, { at: [0, -51.5, 0], turn: [PI / 2, 0, 0] });
  for (const [r, y] of [[16.6, 47], [14.6, -48]] as const) kit.add(ring(r, 1, undefined, 6, 22), brass, { at: [0, y, 0], turn: up });
  // Three links of a chain that broke.
  for (const [at, turn] of [[[0, 61, 0], [0, 0.2, 0]], [[0.6, 71, 1], [0, 1.7, 0.1]], [[2.6, 80.6, 2], [0, 0.3, 0.28]]] as const) kit.add(ring(4.6, 1.3, undefined, 6, 18), iron, { at, turn, scale: [1, 1.45, 1] });
  const turn: V3 = [0.06, 0, 0.05];
  kit.add(box(12, 10.5, 4.4, 0.9), iron, { at: [0, -9, -44.4], turn }).add(box(9, 7.5, 4.8, 0.5), brass, { at: [0, -9, -44.5], turn });
  kit.add(ring(3.7, 1, PI, 6, 24), iron, { at: [0, -4, -44.2], turn });
  kit.add(rod([0, -8, -46.4], [0, -8, -47.4], 1.2, 1.2, 10), ember).add(box(1.1, 3.6, 1, 0.1), ember, { at: [0, -10, -46.9] });
}

function makeEgg(): THREE.Group {
  // The furnace seen through the cracks: an egg inside the egg, turned inside out to suit the flame.
  const core = hot(new THREE.SphereGeometry(1, 20, 12), () => 1);
  const p = core.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setXYZ(i, ...onShell(new THREE.Vector3().fromBufferAttribute(p, i)).multiplyScalar(0.93).toArray());
  const kit = new Kit(12, 0.5);
  const brass = oldBrass();
  for (const hoop of HOOPS) addHoop(kit, brass, hoop);
  addFittings(kit, brass);
  return new THREE.Group().add(new THREE.Mesh(shards(60), eggShell()), new THREE.Mesh(core.scale(-1, 1, 1), flame), kit.build('irons'));
}

/** Charge breaks the shell: 0 is whole, 1 about to burst. */
export function buildEgg(): BossPart {
  return part('egg', 44, [], makeEgg, (root, _, charge) => {
    // The hoops ride out ahead of the lifting shell.
    root.getObjectByName('irons')!.scale.setScalar(1 + 0.06 * smoothstep(charge, 0.1, 0.6));
  });
}
