import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export type V3 = readonly [x: number, y: number, z: number];
export interface Place {
  at?: V3;
  /** Euler XYZ in radians. */
  turn?: V3;
  scale?: number | V3;
}

/** A ship, foe or prop ready to put in the scene. Noses point along -Z. */
export interface Model {
  root: THREE.Group;
  /** Bounding sphere used for hits. */
  radius: number;
  /** Where shots leave, in model space. */
  muzzles: THREE.Vector3[];
  /** Exhaust points, in model space. */
  engines: THREE.Vector3[];
  /** 0 is normal, 1 is fully white. */
  flash(amount: number): void;
}

const placement = ({ at = [0, 0, 0], turn = [0, 0, 0], scale = 1 }: Place): THREE.Matrix4 =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(...at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)),
    typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale),
  );

/** Projects UVs from the dominant axis so surface textures keep one scale everywhere. */
function boxUV(geometry: THREE.BufferGeometry, tile: number): void {
  const p = geometry.getAttribute('position');
  const n = geometry.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const [ax, ay, az] = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    const [u, v] = ax > ay && ax > az ? [p.getZ(i), p.getY(i)] : ay > az ? [p.getX(i), p.getZ(i)] : [p.getX(i), p.getY(i)];
    uv[i * 2] = u / tile;
    uv[i * 2 + 1] = v / tile;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Collects placed parts and merges them into one mesh per material. */
export class Kit {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly tile: number;
  private readonly crease: number;

  /** `tile` is how many metres one repeat of the surface texture covers. `crease` is the angle that stays a hard edge. */
  constructor(tile = 4, crease = 0.6) {
    this.tile = tile;
    this.crease = crease;
  }

  add(geometry: THREE.BufferGeometry, material: THREE.Material, place: Place = {}): this {
    return this.put(geometry, material, placement(place));
  }

  /** Adds the part and its mirror image across the ship's centre line. */
  pair(geometry: THREE.BufferGeometry, material: THREE.Material, place: Place = {}): this {
    const m = placement(place);
    return this.put(geometry, material, m).put(geometry, material, new THREE.Matrix4().makeScale(-1, 1, 1).multiply(m));
  }

  /** Adds `count` copies spun evenly around the Z axis (or Y with `axis: 'y'`). */
  spin(count: number, geometry: THREE.BufferGeometry, material: THREE.Material, place: Place = {}, axis: 'y' | 'z' = 'z'): this {
    const m = placement(place);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = axis === 'z' ? new THREE.Matrix4().makeRotationZ(a) : new THREE.Matrix4().makeRotationY(a);
      this.put(geometry, material, r.multiply(m));
    }
    return this;
  }

  private put(source: THREE.BufferGeometry, material: THREE.Material, m: THREE.Matrix4): this {
    let g = source.index ? source.toNonIndexed() : source.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g.applyMatrix4(m);
    if (m.determinant() < 0) {
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
      for (let i = 0; i < p.count; i += 3) {
        a.fromBufferAttribute(p, i + 1);
        b.fromBufferAttribute(p, i + 2);
        p.setXYZ(i + 1, b.x, b.y, b.z).setXYZ(i + 2, a.x, a.y, a.z);
      }
    }
    g = toCreasedNormals(g, this.crease);
    boxUV(g, this.tile);
    const list = this.parts.get(material) ?? [];
    list.push(g);
    this.parts.set(material, list);
    return this;
  }

  build(name = ''): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [material, list] of this.parts) group.add(new THREE.Mesh(mergeGeometries(list), material));
    return group;
  }
}

/**
 * A copy of a template that shares geometry but can flash white on its own.
 * Templates are slow to build, copies are cheap: build once, copy per spawn.
 */
export function copy(template: THREE.Group): Pick<Model, 'root' | 'flash'> {
  const root = template.clone(true);
  const own = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !(o.material instanceof THREE.MeshStandardMaterial)) return;
    const shared = o.material;
    let mine = own.get(shared);
    if (!mine) {
      mine = shared.clone();
      mine.onBeforeCompile = shared.onBeforeCompile;
      mine.customProgramCacheKey = shared.customProgramCacheKey;
      own.set(shared, mine);
    }
    o.material = mine;
  });
  const rest = [...own].map(([shared, mine]) => ({ mine, emissive: (shared as THREE.MeshStandardMaterial).emissive }));
  return {
    root,
    flash(amount) {
      for (const { mine, emissive } of rest) mine.emissive.copy(emissive).addScalar(amount * 0.9);
    },
  };
}

// Shapes. All are centred on the origin unless noted.

export interface Section {
  z: number;
  /** Half width and half height. */
  w: number;
  h: number;
  y?: number;
  x?: number;
  /** Roundness: 1 diamond, 2 ellipse, 4 or more boxy. */
  e?: number;
  /** Flattens the lower half: 1 is symmetric, 0 is a flat belly. */
  belly?: number;
}

/** A hull skinned over cross sections ordered nose (-Z) to tail (+Z). Ends are capped. */
export function loft(sections: Section[], sides = 24): THREE.BufferGeometry {
  const pos: number[] = [];
  for (const { z, w, h, x = 0, y = 0, e = 2, belly = 1 } of sections) {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const px = Math.sign(c) * Math.abs(c) ** (2 / e) * w;
      const py = Math.sign(s) * Math.abs(s) ** (2 / e) * h;
      pos.push(x + px, y + (py < 0 ? py * belly : py), z);
    }
  }
  const index: number[] = [];
  for (let s = 0; s < sections.length - 1; s++) {
    for (let i = 0; i < sides; i++) {
      const [a, b] = [s * sides + i, s * sides + ((i + 1) % sides)];
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const cap = (s: number, flip: boolean): void => {
    const c = sections[s]!;
    const centre = pos.length / 3;
    pos.push(c.x ?? 0, c.y ?? 0, c.z);
    for (let i = 0; i < sides; i++) {
      const [a, b] = [s * sides + i, s * sides + ((i + 1) % sides)];
      index.push(...(flip ? [centre, b, a] : [centre, a, b]));
    }
  };
  cap(0, true);
  cap(sections.length - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

/** A bevelled plate cut from an outline given in the XZ plane (x right, z back), `thick` along Y. For wings, blades, fins. */
export function plate(outline: readonly (readonly [x: number, z: number])[], thick: number, bevel = thick * 0.35): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, thick - bevel * 2),
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    curveSegments: 10,
  });
  return g.translate(0, 0, -(thick - bevel * 2) / 2).rotateX(Math.PI / 2);
}

/** A chamfered box. */
export const box = (w: number, h: number, d: number, chamfer = Math.min(w, h, d) * 0.12): THREE.BufferGeometry =>
  new RoundedBoxGeometry(w, h, d, 1, chamfer);

/** A tapered cylinder between two points. */
export function rod(from: V3, to: V3, r0: number, r1 = r0, sides = 12): THREE.BufferGeometry {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const dir = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r1, r0, dir.length(), sides);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}

/** A torus (or part of one) around the Z axis. */
export const ring = (radius: number, tube: number, arc = Math.PI * 2, sides = 10, steps = 48): THREE.BufferGeometry =>
  new THREE.TorusGeometry(radius, tube, sides, Math.max(3, Math.round((steps * arc) / (Math.PI * 2))), arc);

/**
 * A profile of [radius, z] points, z ascending, turned around the Z axis. For bells, nozzles, barrels.
 * Open ends are see-through: start and end at radius 0, or fold the profile back inside for a lip.
 */
export const turned = (profile: readonly (readonly [radius: number, z: number])[], sides = 24): THREE.BufferGeometry =>
  new THREE.LatheGeometry(
    profile.map(([r, z]) => new THREE.Vector2(r, z)),
    sides,
  ).rotateX(Math.PI / 2);

/** A bent tube through points. Radius may taper from `r0` to `r1`. For horns, claws, cables. */
export function tube(points: readonly V3[], r0: number, r1 = r0, sides = 10, steps = points.length * 6): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, steps, 1, sides);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const [v, c] = [new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i <= steps; i++) {
    curve.getPointAt(i / steps, c);
    const r = r0 + (r1 - r0) * (i / steps);
    for (let j = 0; j <= sides; j++) {
      const k = i * (sides + 1) + j;
      v.fromBufferAttribute(p, k).sub(c).multiplyScalar(r).add(c);
      p.setXYZ(k, v.x, v.y, v.z);
    }
  }
  return g;
}
