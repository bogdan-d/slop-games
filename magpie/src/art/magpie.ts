import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { copy, Kit, ring, rod, tube, turned, type Model, type V3 } from './kit.ts';
import { BLUE, EMBER, finish, glow, hdr, INK, TEAL, VIOLET } from './palette.ts';

const { PI } = Math;
const { clamp, smoothstep } = THREE.MathUtils;

// Skinning: every visible panel is a piece cut from a smooth surface.

export type Surface = (u: number, v: number) => THREE.Vector3;
type Edge = number | ((u: number) => number);
const at = (edge: Edge, u: number): number => (typeof edge === 'number' ? edge : edge(u));

/** Smooth curve through rows of [position, ...values]. */
export function curve<T extends readonly number[]>(rows: readonly (readonly [number, ...T])[]): (t: number) => T {
  const spline = new THREE.CubicInterpolant(
    Float32Array.from(rows, (r) => r[0]),
    Float32Array.from(rows.flatMap((r) => r.slice(1))),
    rows[0]!.length - 1,
  );
  return (t) => Array.from(spline.evaluate(t)) as unknown as T;
}

/** Depth of a chamfer for each metre of its width. */
const BEVEL = 0.6;

interface Cut {
  /** Where the panel starts, breaks and ends along u. */
  u: readonly number[];
  v: readonly [Edge, Edge];
  /** Mesh steps per unit of u, and in total across v. */
  n: readonly [number, number];
  /** Metres above the surface. */
  lift?: number;
  /** Chamfer width in metres. Neighbouring panels leave a groove of twice this. */
  rim?: number;
}

/** A panel cut from a surface, chamfered along its edges and at every break. */
export function panel(surface: Surface, { u: stations, v: [lo, hi], n: [density, nv], lift = 0, rim = 0 }: Cut): THREE.BufferGeometry {
  const h = 1e-3;
  const [p, du, dv, normal] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const speed = (u: number, v: number, along: 'u' | 'v'): number =>
    Math.max(1e-4, surface(u + (along === 'u' ? h : 0), v + (along === 'v' ? h : 0)).distanceTo(surface(u, v)) / h);
  /** Even stops from a to b, except that the first and last step are the chamfer. */
  const stops = (n: number, a: number, b: number, edge: number): number[] => {
    const r = Math.min(edge, Math.abs(b - a) / 3) * Math.sign(b - a);
    return Array.from({ length: n + 1 }, (_, i) => (i === 0 ? a : i === n ? b : a + r + ((b - a - 2 * r) * (i - 1)) / (n - 2)));
  };
  const inside = (stations[0]! + stations[1]!) / 2;
  const facing = Math.sign(at(hi, inside) - at(lo, inside));
  const rows = stations.slice(1).flatMap((end, k) => {
    const start = stations[k]!;
    const middle = (start + end) / 2;
    const nu = Math.max(4, Math.round((end - start) * density));
    return stops(nu, start, end, rim / speed(middle, at(lo, middle), 'u')).map((u, i) => ({ u, out: i === 0 ? -1 : i === nu ? 1 : 0 }));
  });
  const [pos, normals, uv, index]: [number[], number[], number[], number[]] = [[], [], [], []];
  rows.forEach(({ u, out: outU }, i) => {
    const [a, b] = [at(lo, u), at(hi, u)];
    stops(nv, a, b, rim / speed(u, (a + b) / 2, 'v')).forEach((v, j) => {
      p.copy(surface(u, v));
      du.subVectors(surface(u + h, v), surface(u - h, v)).normalize(); // Both sides, because curves stop dead at their ends.
      dv.subVectors(surface(u, v + h), p).setLength(facing);
      normal.crossVectors(dv, du).normalize();
      const outV = j === 0 ? -1 : j === nv ? 1 : 0;
      p.addScaledVector(normal, outU || outV ? lift - rim * BEVEL : lift);
      normal.addScaledVector(du, outU * 0.8).addScaledVector(dv, outV * 0.8).normalize();
      pos.push(p.x, p.y, p.z);
      normals.push(normal.x, normal.y, normal.z);
      uv.push(u, v);
      if (outU === -1 || j === 0) return;
      const k = i * (nv + 1) + j;
      index.push(k - nv - 2, k - nv - 1, k - 1, k - 1, k - nv - 1, k);
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g.setIndex(index);
}

function mirrored(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const m = g.clone().applyMatrix4(new THREE.Matrix4().makeScale(-1, 1, 1));
  const index = m.index!.array;
  for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2]!, index[i + 1]!];
  return m;
}

/** Panels merged into one mesh per material. The kit's own builder would throw away their exact normals. */
export class Skin {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(material: THREE.Material, ...panels: THREE.BufferGeometry[]): this {
    this.parts.set(material, [...(this.parts.get(material) ?? []), ...panels]);
    return this;
  }
  /** Adds the panels and their mirror images across the ship's centre line. */
  pair(material: THREE.Material, ...panels: THREE.BufferGeometry[]): this {
    return this.add(material, ...panels, ...panels.map(mirrored));
  }
  addTo(group: THREE.Group): THREE.Group {
    for (const [material, list] of this.parts) group.add(new THREE.Mesh(mergeGeometries(list), material));
    return group;
  }
}

// Materials.

/** Shared things are made on first use. */
const once = <T>(make: () => T): (() => T) => {
  let value: T | undefined;
  return () => (value ??= make());
};

/** Brightest a surface may get. Sun glints above this would flood the picture with bloom, and sparkle at a distance. */
const GLINT = 1.5;

/** A private variant of a shared finish. Keeps its shader, adds the cap on glints. */
export function variant<M extends THREE.Material>(shared: M, changes: Partial<M>, uniforms: Record<string, THREE.IUniform> = {}): M {
  const mine = Object.assign(shared.clone(), changes);
  mine.onBeforeCompile = (shader, renderer) => {
    shared.onBeforeCompile(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `outgoingLight = min( outgoingLight, vec3( ${GLINT} ) );\n#include <opaque_fragment>`);
  };
  mine.customProgramCacheKey = () => `${shared.customProgramCacheKey()} capped`;
  return mine;
}

/** The shared panel lines, stretched to follow the hull: u is metres of length, v is radians around it. */
const seams = once(() => {
  const map = finish('bone').normalMap!.clone();
  map.repeat.set(0.2, 0.36);
  return map;
});

/** Lacquer under a clear coat, whose edges glow from `inner` to `outer`. A higher `power` is a thinner edge. */
export const gloss = (inner: THREE.Color, outer: THREE.Color, power: number, changes: Partial<THREE.MeshPhysicalMaterial>): THREE.MeshPhysicalMaterial =>
  variant(
    finish('lacquer') as THREE.MeshPhysicalMaterial,
    {
      color: new THREE.Color(INK), metalness: 0.1, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05,
      iridescence: 0.5, iridescenceIOR: 2.1, iridescenceThicknessMaximum: 300,
      normalMap: seams(), normalScale: new THREE.Vector2(0.2, 0.2), ...changes,
    },
    { rimInner: { value: inner }, rimOuter: { value: outer }, rimPower: { value: power } },
  );

interface Film {
  /** Root, middle, tip. */
  hues: THREE.Color[];
  /** Share of the colour that is reflected as metal or, at metalness 0, as chalk. */
  depth: number;
  metalness: number;
  /** Light of its own, so it reads against a black sky. */
  glow: number;
  barbs?: number;
}
/**
 * Feathers: a film whose colour runs from root to tip and slides further as it turns away from you, combed with fine
 * barbs. Expects uv.x root to tip (0 to 1) and uv.y across (-1 to 1).
 */
function film({ hues, depth, metalness, glow: own, barbs = 40 }: Film): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    metalness,
    specularIntensity: 0.4, // Only the devil's chalk feels this: metal ignores it.
    roughness: 0.52,
    anisotropy: 0.5, // Also what makes three provide vUv and tbn below.
    anisotropyRotation: PI / 2,
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { hues: { value: hues }, depth: { value: depth }, own: { value: own }, barbs: { value: barbs } });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 hues[3];\nuniform float depth, own, barbs;')
      .replace(
        '#include <normal_fragment_maps>',
        `float side = abs( vUv.y );
        float barb = vUv.x * barbs - side * 4.0;
        float fine = 1.0 - smoothstep( 0.2, 0.55, fwidth( barb ) );
        normal = normalize( normal + ( tbn[0] - tbn[1] * sign( vUv.y ) ) * sin( barb * PI2 ) * 0.12 * fine );
        float turn = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );
        float hue = vUv.x * 0.6 + turn * 0.4;
        vec3 tint = mix( mix( hues[0], hues[1], smoothstep( 0.0, 0.5, hue ) ), hues[2], smoothstep( 0.5, 1.0, hue ) );
        diffuseColor.rgb = tint * depth;`,
      )
      .replace(
        '#include <opaque_fragment>',
        // Glancing reflections give way to the film's own colour. White ones would sparkle along distant feathers.
        `outgoingLight = outgoingLight * ( 1.0 - pow(abs(turn), 4.0 ) ) + tint * ( own + 0.4 * pow(max(turn, 0.0), 3.0 ) ) * ( 0.4 + 0.6 * side );
        outgoingLight = min( outgoingLight, vec3( 1.2 ) );
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => 'film';
  return m;
}
/** The thief's own feathers: teal to blue to violet. */
export const sheen = (barbs?: number): THREE.Material => film({ hues: [hdr(TEAL, 0.8), hdr(BLUE, 1), hdr(VIOLET, 1)], depth: 0.065, metalness: 1, glow: 0.02, barbs });

interface Coat {
  /** Head, back and arms. */
  dark: THREE.Material;
  /** Shoulders, belly and the inner vanes of the long feathers. */
  pale: THREE.Material;
  feathers: THREE.Material;
  trim: THREE.Material;
  lines: THREE.Material;
  exhaust: THREE.Material;
}
const COATS: Record<'thief' | 'devil', () => Coat> = {
  thief: once(() => ({
    // Dull enough that a pale sky at a glancing angle does not turn it grey.
    dark: gloss(hdr(TEAL, 0.35), hdr(VIOLET, 0.1), 6, { iridescence: 0.4, specularIntensity: 0.5, clearcoat: 0.65 }),
    // Lights itself a little, so the magpie's pattern still reads on the night side.
    pale: variant(finish('bone'), { normalMap: seams(), color: new THREE.Color(0xccd3da), emissive: new THREE.Color(0x343c48) }),
    feathers: sheen(),
    trim: finish('gold'),
    lines: glow(TEAL, 2.2),
    exhaust: glow(TEAL, 3.5),
  })),
  // The same bird as a photographic negative.
  devil: once(() => ({
    dark: gloss(hdr(EMBER, 0.08), hdr(EMBER, 0.6), 3.5, { color: new THREE.Color(0xb9b1ab), roughness: 0.5, iridescence: 0, clearcoat: 0.4, emissive: new THREE.Color(0x5e554f) }),
    pale: gloss(hdr(EMBER, 0.1), hdr(EMBER, 0.6), 4, { iridescence: 0 }),
    feathers: film({ hues: [new THREE.Color(0xb9a8a0), new THREE.Color(0xa88074), hdr(EMBER, 0.9)], depth: 0.5, metalness: 0, glow: 0.22 }),
    trim: glow(EMBER, 1.2),
    lines: glow(EMBER, 2.5),
    exhaust: glow(EMBER, 4),
  })),
};

// The bird. A plan is a set of tables in metres, nose towards -Z, right side only.

interface Feather {
  from: V3;
  to: V3;
  width: number;
  /** Sideways bow in metres, away from the centre line. */
  bow?: number;
}
interface Plan {
  /** Size of the detail, grooves and mesh, as a multiple of the Magpie's. */
  coarse: number;
  /** z, half width, height above and below the chine, chine height, pinch (1 round, 3 knife-edged), shoulder swell, gap between the shells. */
  body: [number, number, number, number, number, number, number, number][];
  /** Stations where panels break. */
  breaks: number[];
  /** z, angle up from the chine at which the glass starts. */
  canopy: [number, number][];
  /** z, outer and inner edge of the shoulder patch in metres from the centre line. */
  shoulder: [number, number, number][];
  /** z, angle at which the black breast gives way to the belly patch. */
  bib: [number, number][];
  /** Along the wing's leading arm: 0 to 1, x, y, z of mid chord, chord, half thickness. */
  arm: [number, number, number, number, number, number][];
  wing: Feather[];
  /** Feathers from this one outwards have pale inner vanes. */
  primaries: number;
  tail: Feather[];
  intake: [number, number];
  exhaust: [number, number];
  muzzle: V3;
  engine: V3;
}

const TOP = PI / 2;
/** The shells stop just short of angle zero, where the gap parts them. */
const CHINE = 1e-4;

/** Width along a feather: parallel edges, then a knife tip. */
const OUTLINE = curve<[number]>([[0, 0.86], [0.2, 0.95], [0.5, 1], [0.78, 0.97], [0.86, 0.86], [0.94, 0.5], [1, 0.04]]);
/** Top (side 1) or underside (side -1) of a feather. `s` runs root to tip, `t` from -1 (inner edge) to 1 (outer edge). */
function feather({ from, to, width, bow = 0 }: Feather, side: 1 | -1, rim: number): Surface {
  const root = new THREE.Vector3(...from);
  const along = new THREE.Vector3(...to).sub(root);
  const right = new THREE.Vector3(along.z, 0, -along.x).normalize();
  return (s, t) => {
    const w = OUTLINE(s)[0];
    const x = width * 0.5 * (t * w + 0.85 * (1 - w)) + bow * 4 * s * (1 - s);
    const p = root.clone().addScaledVector(along, s).addScaledVector(right, x);
    // The edge is as thick as its chamfer is deep, so the chamfers of both faces meet there instead of crossing.
    return p.setY(from[1] + along.y * s * s + side * ((0.055 - 0.035 * s) * (1 - Math.abs(t)) + rim * BEVEL));
  };
}

function build(plan: Plan, { dark, pale, feathers, trim, lines, exhaust }: Coat): THREE.Group {
  const [rim, vaneRim] = [0.03 * plan.coarse, 0.022 * plan.coarse];
  const mesh = (density: number, across: number): [number, number] => [density / plan.coarse, Math.max(4, Math.round(across / plan.coarse))];
  const rib = curve<[number, number, number, number, number, number, number]>(plan.body);
  // `a` runs around the hull: 0 right chine, half pi top, pi left chine, minus half pi belly. Stations sweep back towards the chine.
  const hull: Surface = (u, a) => {
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const z = u + 0.7 * c * c * smoothstep(u, -10, -7) * (1 - smoothstep(u, 5, 9));
    const [w, top, bottom, y, pinch, swell, gap] = rib(z);
    const x = w * c;
    const bump = swell * Math.max(0, 1 - ((Math.abs(x) - 1.45) / 1.15) ** 2) ** 2;
    const rise = Math.abs(s) ** pinch;
    const half = gap + rim * BEVEL * Math.min(1, pinch - 1); // A knife edge as thick as its chamfer, as on the feathers.
    return new THREE.Vector3(x, s > 0 ? y + half + top * rise + bump : y - half - bottom * rise - bump * 0.6, z);
  };
  // The hull shrunk towards its middle. In black, it keeps the sky from showing through the gaps between panels.
  const lining: Surface = (u, a) => {
    const p = hull(u, a);
    const chine = rib(p.z)[3];
    return p.set(p.x * 0.95, chine + (p.y - chine) * 0.93, p.z);
  };
  // A wall set back inside the gap between the shells: black in the intakes, light in the exhausts.
  const slot = (inset: number, height: number): Surface => (z, v) => {
    const [w, , , y, , , gap] = rib(z);
    return new THREE.Vector3(w - inset, y + v * gap * height, z);
  };
  const spar = curve<[number, number, number, number, number]>(plan.arm);
  // `a`: pi leading edge, half pi top, 0 trailing edge.
  const arm: Surface = (s, a) => {
    const [x, y, z, chord, h] = spar(s);
    const [c, sn] = [Math.cos(a), Math.sin(a)];
    return new THREE.Vector3(x, y + Math.sign(sn) * h * Math.abs(sn) ** (1.35 + 0.5 * c), z + chord * 0.5 * c);
  };

  // Seams. Outside its own stretch a patch has shrunk to nothing on the centre line.
  const span = (rows: readonly (readonly [number, ...number[]])[]): [number, number] => [rows[0]![0], rows.at(-1)![0]];
  const patch = (rows: [number, number][], end: number): ((u: number) => number) => {
    const [first, last] = span(rows);
    const angle = curve<[number]>(rows);
    return (u) => (u < first || u > last ? end : clamp(angle(u)[0], -TOP, TOP));
  };
  const canopy = patch(plan.canopy, TOP);
  const bib = patch(plan.bib, -TOP);
  const shoulder = curve<[number, number]>(plan.shoulder);
  const edge = (i: 0 | 1) => (u: number): number => Math.acos(clamp(shoulder(u)[i] / rib(u)[0], 0, 1));
  const [outer, inner] = [edge(0), edge(1)];
  const [nose, tail] = [plan.body[0]![0], plan.body.at(-1)![0] - 0.1];
  const [glassFrom, glassTo] = span(plan.canopy);
  const [neck, rump] = span(plan.shoulder);
  const [breast, vent] = span(plan.bib);

  const HULL: [THREE.Material, from: number, to: number, lo: Edge, hi: Edge, steps: number][] = [
    [dark, nose, neck, CHINE, canopy, 14],
    [dark, neck, rump, CHINE, outer, 9],
    [pale, neck, rump, outer, inner, 14],
    [dark, neck, rump, inner, TOP, 9],
    [dark, rump, tail, CHINE, TOP, 10],
    [dark, nose, breast, -TOP, -CHINE, 14],
    [dark, breast, vent, bib, -CHINE, 9],
    [pale, breast, vent, -TOP, bib, 14],
    [dark, vent, tail, -TOP, -CHINE, 10],
  ];
  const skin = new Skin();
  for (const [material, from, to, lo, hi, steps] of HULL) {
    const breaks = plan.breaks.filter((z) => z > from + 0.3 && z < to - 0.3);
    skin.pair(material, panel(hull, { u: [from, ...breaks, to], v: [lo, hi], n: mesh(5, steps), rim }));
  }
  const ink = new THREE.MeshBasicMaterial({ color: INK, side: THREE.DoubleSide });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x010304, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.02, ior: 2 });
  skin
    .add(glass, panel(hull, { u: [glassFrom, glassTo], v: [canopy, (u) => PI - canopy(u)], n: mesh(5, 18), rim }))
    .add(ink, ...[CHINE, PI + CHINE].map((a) => panel(lining, { u: [nose + 1.8, tail - 0.5], v: [a, a + PI - 2 * CHINE], n: mesh(4, 24) })))
    .pair(ink, panel(slot(0.3, 1.3), { u: plan.intake, v: [-1, 1], n: mesh(5, 4) }), panel(slot(0.12, 0.14), { u: plan.exhaust, v: [-1, 1], n: mesh(5, 4) }))
    .pair(exhaust, panel(slot(0.3, 1.3), { u: plan.exhaust, v: [-1, 1], n: mesh(5, 4) }))
    .pair(dark, panel(arm, { u: [0, 1], v: [PI, 0], n: mesh(36, 14), rim }), panel(arm, { u: [0, 1], v: [2 * PI, PI], n: mesh(36, 14), rim }));

  const plume = (f: Feather, outerVane: THREE.Material, innerVane: THREE.Material): void => {
    // Two vanes that meet in a groove, the shaft, and a cap of finer mesh at the tip.
    const VANES: [THREE.Material, u: [number, number], t: 1 | -1, density: number][] = [
      [outerVane, [0, 0.78], 1, 13],
      [innerVane, [0, 0.78], -1, 13],
      [outerVane, [0.78, 1], 1, 55],
      [outerVane, [0.78, 1], -1, 55],
    ];
    for (const side of [1, -1] as const) {
      const surface = feather(f, side, vaneRim);
      for (const [material, u, t, density] of VANES) skin.pair(material, panel(surface, { u, v: t === side ? [t, 0] : [0, t], n: mesh(density, 4), rim: vaneRim }));
    }
  };
  plan.wing.forEach((f, i) => {
    const [[x, y, z], [tx, , tz]] = [f.from, f.to];
    plume(f, feathers, i < plan.primaries ? feathers : pale);
    // A short dark covert laps over each root.
    plume({ from: [x - (tx - x) * 0.1, y + 0.06, z - (tz - z) * 0.1], to: [x + (tx - x) * 0.34, y + 0.02, z + (tz - z) * 0.34], width: f.width * 1.04 }, dark, dark);
  });
  plan.tail.forEach((f) => plume(f, feathers, feathers));

  // Fine lines and fittings.
  const along = (surface: Surface, v: Edge, from: number, to: number): V3[] =>
    Array.from({ length: 13 }, (_, i) => from + ((to - from) * i) / 12).map((u) => surface(u, at(v, u)).toArray());
  const [mx, my, mz] = plan.muzzle;
  const fittings = new Kit()
    .pair(tube(along(hull, 0.02, nose + 0.7, neck - 1.3), 0.016), lines)
    .pair(tube(along(hull, canopy, glassFrom, glassTo), 0.014, 0.014, 6), trim)
    .pair(tube(along(hull, outer, neck + 0.02, rump - 0.02), 0.014, 0.014, 6), trim)
    .pair(tube(along(arm, PI * 0.82, 0.12, 0.96), 0.014, 0.006, 6), trim)
    .pair(rod([mx, my, mz + 3.5], [mx, my, mz + 0.4], 0.09, 0.06), finish('graphite'))
    .pair(turned([[0.045, 0], [0.075, 0], [0.085, 0.5], [0.06, 0.6]], 16), finish('graphite'), { at: plan.muzzle })
    .pair(ring(0.075, 0.012), trim, { at: [mx, my, mz + 0.55] });
  return skin.addTo(fittings.build());
}

/** 22 m long, 20 m span. */
const MAGPIE: Plan = {
  coarse: 1,
  body: [
    [-10.4, 0.002, 0.002, 0.002, -0.46, 1, 0, 0],
    [-9.6, 0.2, 0.15, 0.13, -0.42, 1.1, 0, 0],
    [-8.6, 0.38, 0.3, 0.25, -0.34, 1.15, 0, 0],
    [-7.8, 0.62, 0.58, 0.36, -0.27, 1.2, 0, 0],
    [-6.8, 0.88, 0.96, 0.48, -0.19, 1.2, 0, 0],
    [-5.6, 0.98, 1.12, 0.56, -0.12, 1.2, 0, 0],
    [-4.4, 1.0, 1.04, 0.66, -0.05, 1.3, 0, 0],
    [-3.2, 1.45, 0.98, 0.82, 0, 1.8, 0.08, 0.07],
    [-2, 2.3, 1, 0.94, 0.02, 2.3, 0.24, 0.06],
    [-0.5, 2.75, 1, 0.94, 0.03, 2.5, 0.34, 0],
    [1, 2.75, 0.92, 0.84, 0.04, 2.5, 0.34, 0],
    [2.3, 2.5, 0.76, 0.66, 0.05, 2.8, 0.24, 0.1],
    [3.3, 1.8, 0.62, 0.5, 0.06, 2.8, 0.08, 0.18],
    [4.2, 1.06, 0.5, 0.38, 0.08, 2.2, 0, 0.1],
    [5.2, 0.7, 0.4, 0.28, 0.1, 1.5, 0, 0],
    [8, 0.32, 0.22, 0.14, 0.12, 1.1, 0, 0],
    [10.5, 0.06, 0.05, 0.05, 0.12, 1, 0, 0],
  ],
  breaks: [-8.75, -6.2, -1, 1.2, 2.9, 6.6],
  canopy: [[-8.1, TOP], [-7.6, 1.18], [-6.8, 0.92], [-5.6, 0.86], [-4.6, 1.05], [-3.9, 1.38], [-3.5, TOP]],
  shoulder: [[-3.3, 0.95, 0.9], [-2.7, 1.42, 0.92], [-1.8, 2, 0.86], [-0.5, 2.42, 0.72], [1.2, 2.3, 0.6], [2.8, 1.3, 0.5], [4.4, 0.52, 0.46]],
  bib: [[-4, -TOP], [-3.6, -1.1], [-2.6, -0.62], [-1, -0.42], [1.5, -0.4], [3, -0.5], [4.6, -0.8], [5.8, -TOP]],
  arm: [
    [0, 1.9, 0.16, -0.4, 4.2, 0.22],
    [0.25, 3.6, 0.56, -0.2, 2.7, 0.18],
    [0.5, 5.4, 0.82, 1.0, 1.7, 0.12],
    [0.75, 7.7, 0.66, 3.5, 1, 0.07],
    [1, 9.72, 0.36, 7.5, 0.02, 0.004],
  ],
  wing: [
    { from: [2.75, 0.35, 0.6], to: [3.0, 0.08, 5.4], width: 0.84 },
    { from: [3.5, 0.51, 0.5], to: [3.95, 0.2, 5.5], width: 0.82 },
    { from: [4.25, 0.65, 0.6], to: [4.95, 0.3, 5.8], width: 0.8 },
    { from: [4.95, 0.75, 0.9], to: [5.95, 0.36, 6.3], width: 0.76 },
    { from: [5.65, 0.8, 1.4], to: [6.95, 0.38, 7.0], width: 0.7, bow: 0.1 },
    { from: [6.3, 0.8, 2.0], to: [7.85, 0.36, 7.8], width: 0.64, bow: 0.15 },
    { from: [6.95, 0.77, 2.7], to: [8.7, 0.3, 8.5], width: 0.58, bow: 0.2 },
    { from: [7.55, 0.73, 3.4], to: [9.45, 0.22, 9.0], width: 0.52, bow: 0.22 },
    { from: [8.15, 0.65, 4.2], to: [10.05, 0.12, 9.2], width: 0.46, bow: 0.22 },
  ],
  primaries: 4,
  tail: [
    { from: [0.22, 0.02, 3], to: [0.12, 0.1, 12.2], width: 0.46 },
    { from: [0.5, -0.03, 3], to: [0.46, 0.02, 10.9], width: 0.5 },
    { from: [0.78, -0.08, 3], to: [0.9, -0.06, 9.5], width: 0.5 },
    { from: [1.02, -0.13, 3], to: [1.36, -0.14, 8.1], width: 0.48 },
  ],
  intake: [-4.2, -1],
  exhaust: [1.7, 4.9],
  muzzle: [2.05, -0.1, -4.5],
  engine: [1.7, 0.06, 3.6],
};

/** A chick: big head, short beak, stubby wings. Drawn as large as its parent, then shrunk. */
const FLEDGLING: Plan = {
  coarse: 1.8,
  body: [
    [-8.6, 0.004, 0.004, 0.004, -0.5, 1, 0, 0],
    [-7.8, 0.5, 0.36, 0.3, -0.44, 1.1, 0, 0],
    [-6.6, 1.35, 1.2, 0.8, -0.3, 1.2, 0, 0],
    [-5, 1.9, 1.9, 1.15, -0.15, 1.3, 0, 0],
    [-3.2, 2.1, 1.95, 1.4, -0.05, 1.5, 0, 0.08],
    [-1.2, 2.7, 1.75, 1.5, 0, 2, 0.3, 0.06],
    [0.8, 2.9, 1.5, 1.3, 0.03, 2.3, 0.35, 0],
    [2.6, 2.5, 1.1, 0.95, 0.05, 2.6, 0.2, 0.16],
    [3.8, 1.7, 0.85, 0.7, 0.07, 2.6, 0.05, 0.28],
    [4.9, 1, 0.6, 0.45, 0.1, 2, 0, 0.14],
    [6.2, 0.55, 0.35, 0.28, 0.1, 1.4, 0, 0],
    [8.2, 0.1, 0.08, 0.08, 0.1, 1, 0, 0],
  ],
  breaks: [1.4],
  canopy: [[-7, TOP], [-6.4, 1.02], [-5.4, 0.72], [-4.3, 0.8], [-3.4, 1.15], [-2.9, TOP]],
  shoulder: [[-2.8, 1.5, 1.4], [-1.8, 2.1, 1.3], [0, 2.5, 1.05], [2, 2, 0.85], [4.6, 0.7, 0.6]],
  bib: [[-4, -TOP], [-3.5, -1.1], [-2.4, -0.62], [0, -0.42], [2.4, -0.45], [4.4, -0.8], [5.6, -TOP]],
  arm: [
    [0, 2, 0.2, 0, 4, 0.3],
    [0.5, 4.8, 0.9, 1, 2.4, 0.2],
    [1, 8.45, 0.42, 5.9, 0.03, 0.006],
  ],
  wing: [
    { from: [3, 0.35, 0.8], to: [3.4, 0.05, 5.8], width: 1.15 },
    { from: [4, 0.6, 0.9], to: [4.9, 0.2, 6.5], width: 1.1 },
    { from: [5, 0.75, 1.4], to: [6.4, 0.25, 7.4], width: 1, bow: 0.1 },
    { from: [6, 0.72, 2.2], to: [7.8, 0.25, 8.2], width: 0.88, bow: 0.2 },
    { from: [6.9, 0.6, 3.2], to: [9, 0.15, 8.6], width: 0.74, bow: 0.25 },
  ],
  primaries: 2,
  tail: [
    { from: [0.32, 0, 3.6], to: [0.2, 0.1, 12], width: 0.68 },
    { from: [0.85, -0.07, 3.6], to: [0.95, 0, 9.9], width: 0.72 },
  ],
  intake: [-4.4, -0.8],
  exhaust: [2, 5.6],
  muzzle: [2.3, -0.1, -4.2],
  engine: [1.7, 0.06, 4.1],
};
const FLEDGLING_SCALE = 0.145;

const TEMPLATES = {
  thief: once(() => build(MAGPIE, COATS.thief())),
  devil: once(() => build(MAGPIE, COATS.devil())),
  fledgling: once(() => {
    const bird = build(FLEDGLING, COATS.thief());
    bird.scale.setScalar(FLEDGLING_SCALE);
    return new THREE.Group().add(bird);
  }),
};

function model(template: THREE.Group, { muzzle, engine }: Plan, radius: number, scale = 1): Model {
  const both = ([x, y, z]: V3): THREE.Vector3[] => [-x, x].map((side) => new THREE.Vector3(side, y, z).multiplyScalar(scale));
  return { ...copy(template), radius, muzzles: both(muzzle), engines: both(engine) };
}

export const buildMagpie = (skin: 'thief' | 'devil'): Model => model(TEMPLATES[skin](), MAGPIE, 8);
export const buildFledgling = (): Model => model(TEMPLATES.fledgling(), FLEDGLING, 1.1, FLEDGLING_SCALE);
