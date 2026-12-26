import * as THREE from 'three';
import { copy, Kit, loft, plate, ring, rod, tube, turned, type Model, type V3 } from './kit.ts';
import { BLUE, BONE, EMBER, finish, glow, hdr, SILVER, TEAL, VIOLET } from './palette.ts';

export type PropName =
  | 'wreck' | 'halo' // obstacles
  | 'relic' | 'ring' | 'gate' // goals
  | 'repair' | 'cell' | 'overdrive' | 'mirror' | 'wingman' // powerups
  | 'missile' | 'pearl'; // in flight

export interface Prop extends Model {
  /** time in seconds. */
  pose(time: number): void;
}

type Pair = readonly [number, number];

const TAU = Math.PI * 2;
const { clamp, lerp, smoothstep } = THREE.MathUtils;

const memo = <K, V>(make: (key: K) => V): ((key: K) => V) => {
  const made = new Map<K, V>();
  return (key) => made.get(key) ?? (made.set(key, make(key)), made.get(key)!);
};
/** The same numbers every time, so a wreck never changes between visits. */
const seeded = (seed: number) => (lo = 0, hi = 1): number => lo + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (hi - lo);

// Surfaces.

const vec3 = (hex: number, strength = 1): string => `vec3( ${hdr(hex, strength).toArray().map((v) => v.toFixed(4)).join(', ')} )`;

const GLSL = /* glsl */ `
  uniform float time;
  float hash( vec3 p ) { return fract( sin( dot( p, vec3( 127.1, 311.7, 74.7 ) ) ) * 43758.5453 ); }
  float noise( vec3 p ) {
    vec3 i = floor( p ), f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    vec2 o = vec2( 0.0, 1.0 );
    return mix(
      mix( mix( hash( i ), hash( i + o.yxx ), f.x ), mix( hash( i + o.xyx ), hash( i + o.yyx ), f.x ), f.y ),
      mix( mix( hash( i + o.xxy ), hash( i + o.yxy ), f.x ), mix( hash( i + o.xyy ), hash( i + o.yyy ), f.x ), f.y ), f.z );
  }
  float fbm( vec3 p ) {
    // Turning each octave hides the grid that noise is made on.
    const mat3 TURN = mat3( 0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64 );
    float sum = 0.0;
    for ( float a = 0.5; a > 0.15; a *= 0.6 ) { sum += a * noise( p ); p = TURN * p * 2.1 + 7.0; }
    return sum;
  }
  const vec3 EMBER = ${vec3(EMBER)}, VIOLET = ${vec3(VIOLET)};
  // The Magpie's colours: teal at 0, blue in the middle, violet at 1.
  vec3 magpie( float k ) { return mix( mix( ${vec3(TEAL)}, ${vec3(BLUE)}, smoothstep( 0.0, 0.5, k ) ), VIOLET, smoothstep( 0.5, 1.0, k ) ); }
`;

interface Patch {
  head?: string;
  /** Runs once colour, roughness, emission and normal are known, and may change them. */
  surface?: string;
  /** Runs last, and may change outgoingLight. */
  light?: string;
  uniforms?: Record<string, THREE.IUniform>;
}
/** Adds GLSL to a standard material. It can read `time`, the model-space position `at` and the texture coordinate `on`. */
function patched<M extends THREE.MeshStandardMaterial>(name: string, material: M, { head = '', surface = '', light = '', uniforms = {} }: Patch): M {
  material.userData.clock = { value: 0 };
  // A copy of the material gets its own userData, so it also keeps its own time.
  material.onBeforeCompile = function (this: THREE.Material, shader) {
    Object.assign(shader.uniforms, uniforms, { time: this.userData.clock });
    const shared = '#include <common>\nvarying vec3 at;\nvarying vec2 on;\n';
    shader.vertexShader = shader.vertexShader.replace('#include <common>', shared).replace('#include <begin_vertex>', '#include <begin_vertex>\nat = position;\non = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', shared + GLSL + head)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${surface}`)
      .replace('#include <opaque_fragment>', `${light}\n#include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `props ${name}`;
  return material;
}

/** Moving light with no surface. The GLSL adds to `c`; it can read `time`, `tint`, and in model space `at` and the camera's position `eye`. */
const light = (glsl: string, tint = 0xffffff): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { time: { value: 0 }, tint: { value: new THREE.Color(tint) } },
    vertexShader: /* glsl */ `
      varying vec3 at, eye;
      void main() {
        at = position;
        eye = ( inverse( modelViewMatrix ) * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 at, eye;
      uniform vec3 tint;
      ${GLSL}
      void main() {
        vec3 c = vec3( 0.0 );
        ${glsl}
        gl_FragColor = vec4( c, 1.0 );
      }`,
  });

let room: THREE.DataTexture | undefined;
/** Softboxes in a dark warm room. Treasure needs something to reflect, and most skies are black. */
function studio(): THREE.DataTexture {
  if (room) return room;
  const [width, height] = [256, 128];
  const data = new Uint16Array(width * height * 4);
  const lamp = (x: number, centre: number, half: number, soft: number): number => 1 - smoothstep(Math.abs(x - centre), half - soft, half + soft);
  for (let y = 0; y < height; y++) {
    const up = Math.sin(((y + 0.5) / height - 0.5) * Math.PI);
    const sky = 0.03 + 0.22 * smoothstep(up, -0.1, 0.9) + 2.4 * smoothstep(up, 0.88, 0.94);
    const floor = 0.35 * smoothstep(-up, 0.2, 1);
    for (let x = 0; x < width; x++) {
      // Five upright lamps around the room, by turns broad and soft or narrow and bright.
      const turn = ((x + 0.5) / width) * 5;
      const [wide, bright] = Math.floor(turn) % 2 ? [0.05, 3.2] : [0.2, 0.95];
      const strip = lamp(turn % 1, 0.5, wide, 0.03) * lamp(up, 0.2, 0.5, 0.06) * bright;
      const color = [sky + strip + floor, sky + strip * 0.94 + floor * 0.55, sky + strip * 0.86 + floor * 0.25, 1];
      data.set(color.map(THREE.DataUtils.toHalfFloat), (y * width + x) * 4);
    }
  }
  room = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType, THREE.EquirectangularReflectionMapping);
  room.magFilter = room.minFilter = THREE.LinearFilter;
  room.needsUpdate = true;
  return room;
}

/** Precious metal, lit by the studio under any sky. Glints keep its colour and have a limit, or bloom would drown the shape. */
const precious = (hex: number, flatShading = false): THREE.MeshStandardMaterial =>
  patched('precious', new THREE.MeshStandardMaterial({ color: hex, metalness: 1, roughness: 0.18, envMap: studio(), emissive: hdr(hex, 0.1), flatShading }), {
    light: 'outgoingLight = min( outgoingLight, diffuseColor.rgb * 5.0 + 0.4 );',
  });
const metal = memo((hex: number) => precious(hex));
const [RICH, PALE] = [0xffb23a, 0xe3a648];

/** Cut stone. Each facet lights up and goes dark on its own as the stone turns. */
const gem = memo((hex: number) =>
  patched('gem', new THREE.MeshStandardMaterial({ color: hdr(hex, 0.12), roughness: 0.04, envMap: studio(), emissive: hex, flatShading: true }), {
    surface: 'totalEmissiveRadiance *= 0.05 + 1.1 * pow(max(0.5 + 0.5 * sin( dot( normal, vec3( 11.0, 17.0, 7.0 ) ) ), 0.0), 3.0 );',
    light: 'outgoingLight = min( outgoingLight, vec3( 2.5 ) );',
  }),
);
const [SAPPHIRE, AMETHYST, EMERALD, DIAMOND] = [0x1f48ff, 0x8430ff, 0x12d890, BONE];

/** Solid light, shaded by a lamp of its own so that its shape reads the same under every sky. */
const emblem = memo((hex: number) =>
  patched('emblem', new THREE.MeshStandardMaterial({ color: hdr(hex, 0.2), roughness: 0.25, metalness: 0.2, envMap: studio(), emissive: hex }), {
    surface: /* glsl */ `
      float lamp = smoothstep( 0.0, 1.0, dot( normal, normalize( vec3( -0.45, 0.75, 0.6 ) ) ) );
      totalEmissiveRadiance *= 0.26 + 1.05 * lamp + 0.7 * pow(abs(1.0 - saturate( normal.z )), 2.0 );`,
  }),
);

// Shapes.

/** A profile of [radius, height] points, bottom to top, turned around the Y axis. `lobes` swells it into that many petals. */
function pot(profile: readonly Pair[], sides = 32, lobes = 0, swell = 0): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), sides);
  if (!lobes) return g;
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const k = 1 + swell * (Math.abs(Math.cos((Math.atan2(p.getZ(i), p.getX(i)) * lobes) / 2)) - 0.6);
    p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
  }
  return g;
}

/** A bevelled plate cut from an outline in the XY plane, facing +Z. */
const badge = (outline: readonly Pair[], thick: number, bevel?: number): THREE.BufferGeometry => plate(outline, thick, bevel).rotateX(-Math.PI / 2);

/** Closes the right half of an outline, given bottom to top, with its mirror image. */
const both = (right: readonly Pair[]): Pair[] => [...right, ...right.map(([x, y]): Pair => [-x, y]).reverse()];

const ball = (r: number, detail = 1): THREE.BufferGeometry => new THREE.IcosahedronGeometry(r, detail);
/** A brilliant-cut stone, table up. */
const stone = (r: number, sides = 8): THREE.BufferGeometry => pot([[0, -0.75 * r], [r, 0], [r, 0.08 * r], [0.62 * r, 0.42 * r], [0, 0.42 * r]], sides);

// Wrecks.

interface Hull {
  seed: number;
  /** The right half of the midship section, keel to deck, in half widths and half heights. */
  section: readonly Pair[];
  /** z, half width, half height, height of the centre line. Bow first. */
  rows: readonly (readonly [number, number, number, number])[];
  /** Everything within `reach` of `at` is gone. `span` weighs that distance along each axis: 0 cuts right through. */
  wound: { at: V3; span: V3; reach: number };
  /** Chance that a plate has come off, by distance along the ship. */
  bare(z: number): number;
  /** GLSL that paints the plating: sets `coat` by the position `at`, and may cut windows into `pane`. */
  livery: string;
  dress(yard: Yard): void;
}

/**
 * Paint, grime, rust and soot. Plating carries three numbers in its vertex colour: r is the plate's own tone,
 * g how hot its torn edge still is, b how deep a point lies in the seam between two plates.
 */
function weathered(name: string, { wound: { at, span, reach } }: Hull, look: THREE.MeshStandardMaterialParameters, livery = '', light = ''): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.25, normalMap: finish('bone').normalMap, side: THREE.DoubleSide, ...look });
  return patched(name, material, {
    uniforms: { wound: { value: new THREE.Vector4(...at, reach) }, span: { value: new THREE.Vector3(...span) } },
    head: /* glsl */ `
      uniform vec4 wound;
      uniform vec3 span;
      // Rows of windows, in metres. x is how much of a window is here, y a number of its own, z how much of its frame.
      vec3 panes( vec2 p, vec2 pitch, vec2 size ) {
        vec2 f = abs( fract( p / pitch ) - 0.5 ) * pitch - size;
        float d = max( f.x, f.y ), w = max( fwidth( p.x ), fwidth( p.y ) ), pane = smoothstep( w, 0.0, d );
        return vec3( pane, hash( vec3( floor( p / pitch ), 1.0 ) ), smoothstep( 0.16 + w, 0.16, d ) - pane );
      }`,
    surface: /* glsl */ `
      vec3 coat = diffuseColor.rgb, pane = vec3( 0.0 );
      float gap = length( ( at - wound.xyz ) * span ) - wound.w;
      ${livery}
      // Dirt and rust run down the sides.
      float streak = noise( at * vec3( 2.2, 0.3, 2.2 ) );
      coat *= mix( 0.5, 1.1, smoothstep( 0.25, 0.7, fbm( at * vec3( 0.24, 0.2, 0.13 ) + 5.0 ) ) ) * ( 0.7 + 0.45 * streak );
      float rust = smoothstep( 0.45, 0.74, fbm( at * vec3( 0.5, 0.13, 0.5 ) + 30.0 ) + 0.35 * ( fbm( at * vec3( 2.6, 0.5, 2.6 ) ) - 0.5 ) );
      coat = mix( coat, vec3( 0.13, 0.06, 0.032 ), rust * 0.75 );
      coat = mix( coat * ( 1.0 - 0.55 * pane.z ), vec3( 0.008, 0.01, 0.014 ) + 0.045 * step( 0.72, pane.y ), pane.x );
      float soot = 1.0 - smoothstep( 0.0, 10.0, gap + ( noise( at * 0.6 ) - 0.5 ) * 6.0 );
      coat *= 1.0 - 0.88 * soot;
      if ( ! gl_FrontFacing ) coat *= 0.25;
      roughnessFactor = mix( mix( roughnessFactor, 0.95, max( soot, rust ) ), 0.08, pane.x );
      metalnessFactor *= 1.0 - max( rust, pane.x );
      #ifdef USE_COLOR
        float worn = smoothstep( 0.0, 0.12, vColor.b ) * (1.0 - smoothstep(0.2, 0.45, vColor.b )) * step( 0.4, streak );
        coat = mix( coat * vColor.r * ( 1.0 - 0.75 * smoothstep( 0.3, 1.0, vColor.b ) ), vec3( 0.42 ), 0.5 * worn );
        roughnessFactor = mix( roughnessFactor, 1.0, smoothstep( 0.0, 0.6, vColor.b ) );
      #endif
      diffuseColor.rgb = coat;`,
    light: /* glsl */ `
      // Glass may glint but not blind, and starlight keeps the shaded side of a dark ship a ship.
      outgoingLight = min( outgoingLight, vec3( 1.6 ) ) + coat * vec3( 0.08, 0.1, 0.14 );
      // A few lamps still flicker behind the panes.
      float lit = step( 0.94, pane.y ) * ( 0.25 + 0.75 * fract( pane.y * 77.0 ) ) * step( 0.35, noise( vec3( pane.y * 900.0, time * 2.6, 1.0 ) ) );
      outgoingLight += ${vec3(0xffd9a0, 1.8)} * pane.x * lit;
      #ifdef USE_COLOR
        float coal = smoothstep( 0.7, 1.05, vColor.g + 0.5 * ( fbm( at * 3.0 ) - 0.5 ) ) * ( 0.7 + 0.3 * sin( time * 0.8 + at.x ) );
        outgoingLight += mix( EMBER, vec3( 2.2, 1.0, 0.3 ), coal * coal ) * coal;
      #endif
      ${light}`,
  });
}

const [CHALK, SLATE, UMBER] = [0xc4c1b6, 0x6c7480, 0x85604c];

/** A corner of a plate: how deep it lies in the seam, and how hot it still is. */
interface Corner {
  p: THREE.Vector3;
  seam: number;
  heat: number;
}

/** Breaks ships: lays plates in strakes over frames, tears away what is near the wound, and shows what was inside. */
class Yard {
  readonly kit = new Kit(7);
  readonly rnd: (lo?: number, hi?: number) => number;
  readonly steel: (color: number) => THREE.MeshStandardMaterial;
  /** Steel with windows in every upright wall. */
  readonly cabin: THREE.MeshStandardMaterial;
  /** What was never meant to be seen. It darkens and smoulders away from the wound. */
  readonly iron: THREE.MeshStandardMaterial;
  private readonly hull: Hull;
  /** The whole section, split into strakes about 3 m wide, from the keel up the right side and down the left. */
  private readonly line: Pair[];

  constructor(hull: Hull) {
    this.hull = hull;
    this.rnd = seeded(hull.seed);
    this.steel = memo((color) => weathered('steel', hull, { color }));
    this.cabin = weathered('cabin', hull, { color: CHALK }, /* glsl */ `
      vec3 wall = normalize( cross( dFdx( at ), dFdy( at ) ) );
      if ( abs( wall.y ) < 0.6 ) pane = panes( vec2( abs( wall.x ) > 0.7 ? at.z : at.x, at.y - 0.3 ), vec2( 1.5, 1.7 ), vec2( 0.45, 0.34 ) );`);
    this.iron = weathered('iron', hull, { color: 0x57504c }, 'coat *= mix( 1.0, 0.3, smoothstep( 1.0, 11.0, gap ) );', /* glsl */ `
      float deep = smoothstep( 1.0, 8.0, gap ) * (1.0 - smoothstep(12.0, 22.0, gap )) * (1.0 - smoothstep(5.0, 9.5, length( at.xy ) ));
      outgoingLight += EMBER * 0.16 * deep * smoothstep( 0.4, 0.8, noise( at * 0.4 + 3.0 ) ) * ( 0.7 + 0.3 * sin( time * 0.7 + at.z ) );`);
    const [w, h] = [Math.max(...hull.rows.map((r) => r[1])), Math.max(...hull.rows.map((r) => r[2]))];
    const loop = [...hull.section, ...hull.section.slice(1, -1).map(([x, y]): Pair => [-x, y]).reverse()];
    this.line = loop.flatMap((a, i) => {
      const b = loop[(i + 1) % loop.length]!;
      const n = Math.ceil(Math.hypot((b[0] - a[0]) * w, (b[1] - a[1]) * h) / 3);
      return Array.from({ length: n }, (_, k): Pair => [lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n)]);
    });
  }

  /** Half width, half height and centre height at z. */
  private size(z: number): V3 {
    const { rows } = this.hull;
    const i = clamp(rows.findIndex((r) => r[0] >= z), 1, rows.length - 1);
    const [a, b] = [rows[i - 1]!, rows[i]!];
    const t = clamp((z - a[0]) / (b[0] - a[0]), 0, 1);
    return [lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t)];
  }

  /** A point on the hull. `s` counts strakes from the keel; a `scale` below 1 is inside. */
  private at(s: number, z: number, scale = 1): THREE.Vector3 {
    const { line } = this;
    const i = Math.floor(s);
    const [a, b] = [line[i % line.length]!, line[(i + 1) % line.length]!];
    const [w, h, y] = this.size(z);
    return new THREE.Vector3(lerp(a[0], b[0], s - i) * w * scale, lerp(a[1], b[1], s - i) * h * scale + y, z);
  }

  /** Which way strake `s` faces. */
  private out(s: number, z: number): THREE.Vector3 {
    const [a, b] = [this.at(Math.floor(s), z), this.at(Math.floor(s) + 1, z)];
    return new THREE.Vector3(b.y - a.y, a.x - b.x, 0).normalize();
  }

  /** Metres of sound hull between a point and the wound. */
  private gap(p: THREE.Vector3): number {
    const { at, span, reach } = this.hull.wound;
    return Math.hypot((p.x - at[0]) * span[0], (p.y - at[1]) * span[1], (p.z - at[2]) * span[2]) - reach;
  }

  /** Half the inside width at height y, or 0 above and below the hull. */
  private wide(y: number, z: number): number {
    const [w, h, middle] = this.size(z);
    const v = (y - middle) / h / 0.92;
    const { section } = this.hull;
    const i = section.findIndex((p) => p[1] > v);
    if (i < 1) return 0;
    const [a, b] = [section[i - 1]!, section[i]!];
    return lerp(a[0], b[0], (v - a[1]) / (b[1] - a[1])) * w * 0.92;
  }

  /** The skin of the ship. Near the wound each plate has split into slivers that curl their own way. */
  plating(): THREE.Mesh {
    const { hull, line, rnd } = this;
    const [points, tones, uvs]: [number[], number[], number[]] = [[], [], []];
    const stern = hull.rows.at(-1)![0];
    for (let s = 0; s < line.length; s++) {
      const out = this.out(s, 0);
      const across = Math.abs(out.x) > 0.7 ? 'y' : 'x';
      for (let z = hull.rows[0]![0], end = 0; z < stern; z = end) {
        end = z + rnd(2.5, 7);
        if (stern - end < 1.5) end = stern;
        const sound = this.gap(this.at(s + 0.5, (z + end) / 2));
        if (sound < rnd(-1.5, 2) || rnd() < hull.bare((z + end) / 2)) continue;
        const tone = rnd() < 0.07 ? rnd(0.35, 0.6) : rnd(0.78, 1.12);
        const quad = (...corners: readonly [Corner, Corner, Corner, Corner]): void => {
          for (const k of [0, 1, 2, 0, 2, 3] as const) {
            const { p, seam, heat } = corners[k];
            points.push(p.x, p.y, p.z);
            tones.push(tone, heat, seam);
            uvs.push(p.z / 7, p[across] / 7);
          }
        };
        const cuts = [z, ...hull.rows.map((r) => r[0]).filter((r) => r > z + 0.4 && r < end - 0.4), end];
        const slivers = sound < 5 ? 3 : 1;
        for (let k = 0; k < slivers; k++) {
          const [lift, curl, hot] = [rnd(0, 0.28), rnd(-0.6, 3.2), rnd() < 0.3 ? 1 : 0];
          const tilt = [rnd(-0.05, 0.05), rnd(-0.05, 0.05)] as const;
          const [left, right, rim] = [k / slivers, (k + 1) / slivers, 0.055 / Math.sqrt(slivers)];
          const corner = (u: number, at: number, seam: number): Corner => {
            const p = this.at(s + u, at);
            const torn = clamp(1 - this.gap(p) / 6, 0, 1.3);
            if (torn > 0.5) p.z += rnd(-1.2, 1.2);
            p.addScaledVector(out, lift + tilt[u < 0.5 ? 0 : 1] - seam * 0.35 + curl * torn * torn);
            return { p, seam, heat: hot * smoothstep(torn, 0.8, 1.1) };
          };
          const ribs = cuts.map((at, i) => {
            const inset = i === 0 ? 0.16 : i === cuts.length - 1 ? -0.16 : 0;
            return [corner(left, at, 1), corner(left + rim, at + inset, 0), corner(right - rim, at + inset, 0), corner(right, at, 1)] as const;
          });
          for (let i = 1; i < ribs.length; i++) {
            const [a, b] = [ribs[i - 1]!, ribs[i]!];
            quad(a[0], a[1], b[1], b[0]);
            quad(a[1], a[2], b[2], b[1]);
            quad(a[2], a[3], b[3], b[2]);
          }
          const [first, last] = [ribs[0]!, ribs.at(-1)!];
          quad(first[3], first[2], first[1], first[0]);
          quad(...last);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(tones, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.computeVertexNormals();
    return new THREE.Mesh(g, weathered(`skin ${hull.seed}`, hull, { vertexColors: true }, hull.livery));
  }

  /** Bare frames `pitch` metres apart, with stringers between them. */
  frames(from: number, to: number, pitch: number): this {
    // There are hundreds of these bars, and open ends halve their cost.
    const bar = (a: THREE.Vector3, b: THREE.Vector3, r: number): void => {
      const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      this.kit.add(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 4, 1, true).applyQuaternion(turn), this.iron, { at: a.clone().lerp(b, 0.5).toArray() });
    };
    for (let z = from; z <= to; z += pitch) {
      for (let s = 0; s < this.line.length; s++) {
        const [a, b, next] = [this.at(s, z, 0.93), this.at(s + 1, z, 0.93), this.at(s, z + pitch, 0.93)];
        if (this.gap(a) > -1) bar(a, b, 0.46);
        if (s % 3 === 0 && z + pitch <= to && this.gap(a) > -1 && this.gap(next) > -1) bar(a, next, 0.28);
      }
    }
    return this;
  }

  /** Floors at the given heights, laid in strips that end raggedly at the wound, with posts between them. */
  decks(heights: readonly number[], from: number, to: number): this {
    const { kit, rnd, iron } = this;
    heights.forEach((y, k) => {
      for (let x = -11; x < 11.1; x += 2.2) {
        const edge = rnd(-1.2, 1.2);
        let start: number | null = null;
        for (let z = from; z <= to; z++) {
          const sound = this.gap(new THREE.Vector3(x, y, z));
          const here = z < to && sound > edge && sound < 13 && Math.abs(x) + 1 < this.wide(y, z);
          if (here) start ??= z;
          if (here || start === null) continue;
          kit.add(new THREE.BoxGeometry(2.15, 0.35, z - start), iron, { at: [x, y, (z + start) / 2] });
          const torn = this.gap(new THREE.Vector3(x, y, start)) < 6 ? start + 0.6 : z - 0.6;
          const above = heights[k + 1];
          if (above !== undefined && rnd() < 0.7) kit.add(rod([x, y, torn], [x + rnd(-1, 1), above, torn + rnd(-1, 1)], 0.16, 0.16, 5), iron);
          start = null;
        }
      }
    });
    return this;
  }

  /** Bent girders that reach from sound hull at z into the wound. */
  girders(count: number, z: number, reach: number): this {
    const { kit, rnd, iron } = this;
    for (let i = 0; i < count; i++) {
      const s = rnd(0, this.line.length);
      const [out, long, bend] = [this.out(s, z), rnd(0.5, 1.1) * reach, rnd(-2, 3.4)];
      const points = [0, 0.35, 0.7, 1].map((k): V3 => this.at(s, z, 0.92).addScaledVector(out, bend * k * k).setZ(z + long * k).toArray());
      kit.add(tube(points, 0.34, 0.26, 4, 6), iron);
    }
    return this;
  }

  /** Closes the hull with a wall. */
  wall(z: number): this {
    const [w, h, y] = this.size(z);
    this.kit.add(badge(both(this.hull.section.map(([x, v]): Pair => [x * w * 0.95, v * h * 0.95])), 0.6), this.iron, { at: [0, y, z] });
    return this;
  }

  /** Hatches, vents, domes and pipes, so the eye has something to measure the hull by. `sides` false keeps them off the windows. */
  clutter(count: number, from: number, to: number, color: number, sides = true): this {
    const { kit, rnd } = this;
    const steel = this.steel(color);
    for (let i = 0; i < count; i++) {
      const [s, z] = [Math.floor(rnd(0, this.line.length)) + 0.5, rnd(from, to)];
      const [p, out] = [this.at(s, z), this.out(s, z)];
      if (this.gap(p) < 4 || (!sides && Math.abs(out.x) > 0.7)) continue;
      const place = { at: p.addScaledVector(out, 0.3).toArray(), turn: [0, 0, Math.atan2(-out.x, out.y)] } as const;
      const kind = i % 5;
      if (kind === 0) kit.add(new THREE.BoxGeometry(rnd(1, 2), rnd(0.4, 1), rnd(1.4, 3.4)), steel, place);
      else if (kind === 1) for (let k = 0; k < 4; k++) kit.add(new THREE.BoxGeometry(1.8, 0.5, 0.25).translate(0, 0, k * 0.6), steel, place);
      else if (kind === 2) kit.add(new THREE.CylinderGeometry(0.42, 0.6, 0.5, 10), steel, place);
      else if (kind === 3) kit.add(new THREE.BoxGeometry(0.5, 0.35, rnd(2, 5)), steel, place);
      else kit.add(rod(this.at(s, z, 1.03).toArray(), this.at(s, Math.min(to, z + rnd(5, 12)), 1.03).toArray(), 0.2, 0.2, 6), steel);
    }
    return this;
  }

  /** Loose cables from one depth towards another, anywhere inside a box `w` by `h`. */
  cables(count: number, w: number, h: number, from: number, to: number): this {
    const { kit, rnd, iron } = this;
    for (let i = 0; i < count; i++) {
      const [a, b] = [[rnd(-w, w), rnd(-h, h)], [rnd(-w, w), rnd(-h, h)]] as const;
      const end = lerp(from, to, rnd(0.4, 1));
      const points = [0, 0.25, 0.5, 0.75, 1].map((k): V3 => {
        const slack = k % 1 ? 2.4 : 0;
        return [lerp(a[0], b[0], k) + rnd(-slack, slack), lerp(a[1], b[1], k) + rnd(-slack, slack), lerp(from, end, k) + rnd(-slack, slack) / 2];
      });
      kit.add(tube(points, 0.13, 0.13, 5, 18), iron);
    }
    return this;
  }

  /** Dead engine bells at the stern, r metres wide. */
  engines(r: number, z: number, at: readonly Pair[]): this {
    const bell = turned([[0.55, -0.9], [0.6, -0.4], [0.85, 0.3], [1, 1.1], [0.92, 1.1], [0.72, 0.3], [0.4, -0.4], [0, -0.45]], 20).scale(r, r, r);
    for (const [x, y] of at) this.kit.add(bell, this.steel(SLATE), { at: [x, y, z] });
    return this;
  }
}

/** A cargo box with ribbed sides, long axis along the ship. */
function container(size: number, long: number): THREE.BufferGeometry {
  const half = size / 2;
  const top = Array.from({ length: 8 }, (_, i): Pair => [((i + 0.5) / 8) * size - half, half - (i % 4 < 2 ? 0 : 0.35)]);
  return badge([...top, ...top.map(([x, y]): Pair => [y, -x]), ...top.map(([x, y]): Pair => [-x, -y]), ...top.map(([x, y]): Pair => [-y, x])], long, 0.2);
}

const HULLS: readonly Hull[] = [
  // A freighter, snapped across the hold. Her cargo hangs in the bare frames.
  {
    seed: 12,
    section: [[0, -1], [0.62, -1], [1, -0.6], [1, 0.6], [0.62, 1], [0, 1]],
    rows: [[-52, 6.4, 6, 2.5], [-49, 8.8, 8.4, 2.3], [-44, 10.6, 10.4, 1.9], [-37, 11.1, 10.9, 1.3], [2, 11.1, 10.9, -2.4], [38, 11.1, 10.9, 1.3], [45, 10.4, 10.2, 1.9], [48, 9.6, 9.3, 2.2]],
    wound: { at: [0, 0, 2], span: [0, 0, 1], reach: 5.5 },
    bare: (z) => (z > -20 && z < 25 ? 0.72 : 0.03),
    livery: /* glsl */ `
      coat = abs( at.z + 1.0 ) - at.y * 0.35 < 34.0 ? vec3( 0.56, 0.54, 0.49 ) : vec3( 0.16, 0.18, 0.21 );
      if ( abs( at.z + 29.0 ) < 2.2 || abs( at.z - 31.0 ) < 1.2 ) coat = vec3( 0.2, 0.085, 0.045 );
      if ( abs( at.z + 39.0 ) < 6.0 && abs( at.y - 6.0 ) < 1.0 ) pane = panes( vec2( at.z, at.y + 1.0 ), vec2( 2.0 ), vec2( 0.55, 0.4 ) );`,
    dress(yard) {
      const { kit, steel, cabin, iron } = yard;
      yard.frames(-21.5, -3, 5.1).frames(7.5, 26, 5.1).girders(9, -6, 7).girders(9, 10, -7).cables(10, 10, 9.5, -2, 6.5);
      yard.wall(-51.6).wall(-22).wall(26).wall(48).clutter(70, -48, -24, SLATE).clutter(60, 27, 46, SLATE);
      yard.engines(3.9, 49.5, [[-4.6, -2.8], [4.6, -2.8], [-4.6, 6.4], [4.6, 6.4]]);
      for (const [x, y, z, skew, color] of [
        [-5, -5.8, -15.6, 0, CHALK], [5, -5.8, -15.4, 0.02, UMBER], [-5, 4.4, -15.6, 0, SLATE], [5, 4.2, -15.2, 0.04, CHALK],
        [-5, -6.2, -4.6, 0.05, UMBER], [5.4, -6, -3.6, 0.16, SLATE], [-4.4, 3.4, -3.4, -0.22, CHALK],
        [1.2, -4.6, 7.4, 0.5, CHALK], [-6.4, 3.6, 10, 0.14, UMBER],
        [5.1, -5.8, 19.4, 0, SLATE], [-5, -5.8, 19.6, 0, CHALK], [-5, 4.6, 20.2, 0.03, SLATE], [5, 4.6, 20.4, 0, UMBER],
      ] as const) {
        kit.add(container(9.4, 10), steel(color), { at: [x, y, z], turn: [skew * 0.8, skew, skew * 0.5] });
      }
      kit
        .add(loft([{ z: -44, w: 5, h: 1.4, e: 6 }, { z: -42, w: 6.2, h: 2.3, e: 6 }, { z: -34, w: 6.4, h: 2.5, e: 6 }, { z: -31, w: 5.8, h: 2.1, e: 6 }], 16), cabin, { at: [0, 13.6, 0] })
        .add(rod([2.5, 15.8, -33], [2.5, 20.5, -32], 0.25, 0.08, 6), iron)
        .add(rod([0.4, 18.6, -32.5], [4.6, 19.1, -32.5], 0.1, 0.1, 5), iron)
        .add(ring(4, 0.7, TAU, 6, 20), iron, { at: [0, 2.2, -52.2] });
    },
  },
  // A warship with a hole blown through amidships.
  {
    seed: 5,
    section: [[0, -1], [0.42, -1], [1, -0.28], [1, 0.15], [0.55, 0.86], [0, 1]],
    rows: [[-53, 0.6, 0.8, 0], [-46, 3.6, 3.2, 0], [-34, 7.6, 6.2, 0], [-17, 11.4, 8.6, 0], [0, 12.8, 9.2, 0], [30, 12.8, 9.4, 0], [42, 11.6, 8.8, 0], [48, 10.4, 7.8, 0]],
    wound: { at: [0, -0.4, 3], span: [0, 1.1, 1], reach: 6.6 },
    bare: () => 0.03,
    livery: /* glsl */ `
      float chevron = at.z + abs( at.y ) * 1.4;
      bool stripe = abs( chevron + 26.0 ) < 2.4 || abs( chevron + 19.5 ) < 1.0;
      coat = abs( at.y + 0.6 ) < 1.5 ? vec3( 0.05, 0.055, 0.07 ) : stripe ? vec3( 0.58, 0.57, 0.53 ) : vec3( 0.17, 0.185, 0.215 );`,
    dress(yard) {
      const { kit, rnd, steel, cabin, iron } = yard;
      yard.frames(-8, 14, 4.4).decks([-6.2, -2.6, 1, 4.6], -16, 22).girders(8, -6, 6).girders(8, 12, -6).cables(8, 8, 6, -3.5, 9.5);
      yard.wall(48).clutter(150, -36, 46, SLATE).engines(3.5, 49.5, [[-6.2, -0.4], [0, 0.6], [6.2, -0.4]]);
      kit
        .add(pot([[4.6, 0], [3.6, 3.4], [0, 3.4]], 6), steel(SLATE), { at: [0, 8.4, 24], turn: [0, Math.PI / 6, 0], scale: [1.1, 1, 1.9] })
        .add(pot([[3.4, 0], [3, 2.6], [3.4, 3], [2.6, 4.4], [0, 4.4]], 6), cabin, { at: [0, 11.6, 23], turn: [0, Math.PI / 6, 0], scale: [1, 1, 1.4] })
        .add(rod([0, 15.6, 25], [0.6, 19.6, 26.4], 0.3, 0.1, 6), iron)
        .add(rod([-1.8, 17.6, 25.6], [2.4, 18.2, 25.6], 0.1, 0.1, 5), iron);
      // Turrets: z, turn, height, and how far the guns have dropped.
      for (const [z, turn, y, drop] of [[-27, 0.1, 6.9, 0.7], [-13.5, -0.5, 8.9, -0.3], [39, 2.75, 8.9, 0.4]] as const) {
        const place = { at: [0, y, z], turn: [0, turn, 0] } as const;
        kit
          .add(pot([[3.3, 0], [3.3, 0.9], [2.9, 1.1], [0, 1.1]], 12), iron, place)
          .add(pot([[3.6, 0.9], [2.4, 3], [0, 3.1]], 4).rotateY(Math.PI / 4), steel(SLATE), place);
        for (const x of [-1, 1]) kit.add(rod([x, 1.7, -1.5], [x + rnd(-0.1, 0.1), 1.9 + drop, -11.5], 0.42, 0.3, 8), iron, place);
      }
    },
  },
  // A liner with her bow torn off.
  {
    seed: 21,
    // The strakes run between the rows of windows.
    section: [-1, -0.9, -0.72, -0.5, -0.29, -0.08, 0.13, 0.34, 0.55, 0.74, 0.9, 1].map((y): Pair => [Math.sqrt(1 - y * y), y]),
    rows: [[-52, 8.4, 8.4, -1.4], [-46, 10.6, 10.4, -1.4], [-36, 12.2, 11.6, -1.4], [-28, 12.5, 11.8, -1.4], [30, 12.5, 11.8, -1.4], [40, 11, 10.6, -1], [47, 8.2, 8.4, 0], [52, 3.6, 4.4, 1.2]],
    wound: { at: [0, 0, -50], span: [0, 0.2, 1], reach: 11 },
    bare: () => 0.02,
    livery: /* glsl */ `
      float high = ( at.y + 1.4 ) / 11.8;
      coat = abs( high + 0.46 ) < 0.035 ? vec3( 0.2, 0.085, 0.045 ) : high < -0.5 ? vec3( 0.13, 0.145, 0.17 ) : vec3( 0.66, 0.64, 0.58 );
      if ( abs( at.x ) > 6.0 && abs( at.z + 1.0 ) < 31.0 && abs( high - 0.025 ) < 0.525 ) pane = panes( vec2( at.z, ( high + 0.08 ) / 0.21 * 2.5 ), vec2( 2.1, 2.5 ), vec2( 0.6, 0.55 ) );`,
    dress(yard) {
      const { kit, steel, cabin } = yard;
      yard.frames(-50, -34, 4).decks([-9.4, -6.6, -4, -1.4, 1.2, 3.8, 6.4], -52, -24).girders(18, -37, -13).cables(8, 9, 9, -36, -50);
      yard.wall(52).clutter(70, -34, 44, CHALK, false);
      for (const [w, h, from, to, y] of [[6.6, 1.5, -30, 29, 10.6], [4.8, 1.3, -26, 22, 13]] as const) {
        kit.add(loft([{ z: from - 2.4, w: w * 0.5, h, e: 5 }, { z: from, w: w * 0.86, h, e: 6 }, { z: from + 4, w, h, e: 8 }, { z: to - 3, w, h, e: 8 }, { z: to, w: w * 0.8, h, e: 6 }], 20), cabin, { at: [0, y, 0] });
      }
      const funnel = pot([[1.3, 0], [1.3, 3.2], [1.42, 3.3], [1.42, 4.4], [1.2, 4.4], [1.1, 3.4], [0, 3.2]], 16).scale(1, 1, 1.9);
      for (const [z, lean] of [[-15, 0.24], [-3, 0.24], [9, 0.42]] as const) kit.add(funnel, steel(UMBER), { at: [0, 13.8, z], turn: [lean, 0, 0] });
    },
  },
];

function wreck(hull: Hull): THREE.Group {
  const yard = new Yard(hull);
  hull.dress(yard);
  return yard.kit.build().add(yard.plating());
}

// The halo.

const HALO = 95;
const NODES = 12;

/** Ivory, fluted and inlaid with light. */
function ivory(): THREE.MeshStandardMaterial {
  const m = finish('shell').clone();
  m.normalMap = null;
  m.color.setHex(0xc6b99f);
  return patched('ivory', m, {
    head: /* glsl */ `
      // Tilts a normal as if the surface were raised by h metres.
      vec3 engrave( vec3 n, float h ) {
        vec3 x = dFdx( - vViewPosition ), y = dFdy( - vViewPosition ), a = cross( y, n ), b = cross( n, x );
        float d = dot( x, a );
        return normalize( abs( d ) * n - sign( d ) * ( dFdx( h ) * a + dFdy( h ) * b ) );
      }
      // A line that never gets thinner than a pixel, only fainter.
      float hair( float d, float w ) { float px = fwidth( d ); return smoothstep( w + px, w, abs( d ) ) * w / ( w + 0.35 * px ); }`,
    // Drawn in metres around the ring (u) and across it (v): 0 is the middle of a face, positive runs inwards.
    surface: /* glsl */ `
      const float PITCH = ${((HALO * TAU) / (NODES * 24)).toFixed(6)};
      float turn = atan( at.y, at.x );
      float u = ( fract( turn * ${HALO.toFixed(1)} / PITCH ) - 0.5 ) * PITCH;
      float v = ( 1.5707963 - atan( abs( at.z ), ${HALO.toFixed(1)} - length( at.xy ) ) ) * 5.4;
      float veins = pow(abs(1.0 - abs( 2.0 * fbm( at * vec3( 0.22, 0.22, 0.4 ) ) - 1.0 )), 14.0 );
      float flute = length( vec2( u, max( abs( v + 0.2 ) - 2.7, 0.0 ) ) ) - 0.72, hollow = (1.0 - smoothstep(-0.7, 0.05, flute ));
      diffuseColor.rgb *= ( 1.0 - vec3( 0.14, 0.18, 0.24 ) * veins ) * ( 1.0 - 0.3 * hollow );
      normal = engrave( normal, -0.32 * hollow );
      float arcs = 1e3;
      for ( float k = -1.0; k < 2.0; k ++ ) arcs = min( arcs, abs( length( vec2( u - k * PITCH, v - 5.6 ) ) - PITCH * 1.02 ) );
      float inlay = max( max( hair( flute - 0.16, 0.035 ), hair( arcs, 0.05 ) * step( 5.6, v ) ), max( hair( v - 5.55, 0.06 ), hair( v + 4.6, 0.06 ) ) );`,
    light: `outgoingLight += ${vec3(0xffe2a8, 2.2)} * inlay * ( 0.65 + 0.35 * sin( turn * 6.0 - time * 0.7 ) );`,
  });
}

function halo(): THREE.Group {
  const [gold, white] = [metal(PALE), ivory()];
  const kit = new Kit(16);
  // The tube's section, from its outer edge over one face to its inner edge.
  const face: Pair[] = [[5.6, 0], [5.5, 1.6], [5, 3], [4.2, 4.2], [2.6, 5.2], [0, 5.6], [-2.6, 5.2], [-4.2, 4.2], [-5, 3], [-5.5, 1.6], [-5.6, 0]];
  const band = (profile: readonly Pair[]): THREE.BufferGeometry => turned(profile.map(([r, z]): Pair => [HALO + r, z]), 120);
  kit.add(band(face), white).add(band(face.map(([r, z]): Pair => [r, -z]).reverse()), white);
  for (const [r, z, t] of [[-4.9, 3.5, 0.36], [4.9, 3.5, 0.36], [-4.9, -3.5, 0.36], [4.9, -3.5, 0.36], [5.7, 0, 0.55]] as const) kit.add(ring(HALO + r, t, TAU, 4, 120), gold, { at: [0, 0, z] });
  // Reliquaries: a knop around the tube, a lit almond front and back, a finial outside.
  const almond = (w: number, h: number): Pair[] => both([[0, -h], [w * 0.55, -h * 0.68], [w * 0.92, -h * 0.3], [w, 0], [w * 0.92, h * 0.3], [w * 0.55, h * 0.68], [0, h]]);
  const collar = (r: number, t: number, sides: number, y = 0): THREE.BufferGeometry => new THREE.TorusGeometry(r, t, sides, 14).rotateX(Math.PI / 2).translate(0, y, 0);
  const at: V3 = [HALO, 0, 0];
  const upright = { at, turn: [0, 0, -Math.PI / 2] } as const;
  kit
    .spin(NODES, collar(4.9, 1.6, 7), gold, { at })
    .spin(NODES, collar(5.9, 0.42, 4, 2.2), gold, { at })
    .spin(NODES, collar(5.9, 0.42, 4, -2.2), gold, { at })
    .spin(NODES, collar(5.9, 0.4, 4), gold, { at, turn: [0, 0, Math.PI / NODES] })
    .spin(NODES, badge(almond(2.5, 6.2), 14, 0.5), gold, upright)
    .spin(NODES, badge(almond(1.75, 5), 15, 0.7), emblem(0xffe2ac), upright)
    .spin(NODES, turned([[0.9, -1], [0.5, 0.2], [0.95, 0.8], [0.4, 1.5], [0, 4.6]], 8).rotateY(Math.PI / 2), gold, { at: [HALO + 7, 0, 0] });
  return kit.build();
}

// The race ring.

/** Two gold wires plaited round a string of running lights. */
function raceRing(): THREE.Group {
  const [radius, turns] = [26.4, 12];
  const kit = new Kit(4);
  for (const phase of [0, Math.PI]) {
    const wire = Array.from({ length: turns * 12 + 1 }, (_, i): V3 => {
      const a = (i / (turns * 12)) * TAU;
      const r = radius + Math.cos(a * turns + phase) * 1.25;
      return [Math.cos(a) * r, Math.sin(a) * r, Math.sin(a * turns + phase) * 1.25];
    });
    kit.add(tube(wire, 0.42, 0.42, 6, turns * 20), metal(RICH));
  }
  // The lights run from the foot up both sides.
  const run = 'float run = fract( abs( atan( at.x, -at.y ) ) * 0.95493 - time * 0.9 );';
  const lamps = light(`${run} c = mix( vec3( 1.0, 0.58, 0.1 ), vec3( 1.0, 0.86, 0.5 ), run * run ) * ( 0.9 + 5.0 * pow(max(run, 0.0), 5.0 ) );`);
  const breath = light(`${run} c = vec3( 1.0, 0.55, 0.12 ) * pow(max(max( length( at.xy ) - 17.0, 0.0 ) / ${(radius - 17).toFixed(1)}, 0.0), 3.0 ) * ( 0.3 + 0.12 * cos( run * 6.2831853 ) );`);
  return kit
    .spin(turns * 2, ball(0.62), lamps, { at: [radius, 0, 0], turn: [0, 0, Math.PI / (turns * 2)] })
    .add(new THREE.RingGeometry(17, radius, 72, 1), breath)
    .build();
}

// The gate.

/** A feather one metre long from its root at the origin to its tip at +Y, bent towards -X. Its uv runs -1 to 1 across and 0 to 1 along. */
function feather(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, 4, 9);
  const [p, uv] = [g.getAttribute('position'), g.getAttribute('uv')];
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) * 2;
    // Rows crowd towards root and tip, where the outline bends.
    const t = 0.5 + 0.5 * Math.sin(p.getY(i) * Math.PI);
    const wide = 0.012 + 0.118 * smoothstep(t, 0.02, 0.3) * Math.sqrt(1 - clamp((t - 0.35) / 0.65, 0, 1) ** 3);
    p.setXYZ(i, u * wide - 0.13 * t * t, t - Math.abs(u) * wide * 0.7, 0.035 * (1 - Math.abs(u)) * (1 - t) + 0.1 * t * t);
    uv.setXY(i, u, t);
  }
  g.computeVertexNormals();
  return g;
}

/** Magpie feathers: black with a sheen, some with a white vane. The instance colour holds how white (r) and which sheen (g). */
const plumage = (): THREE.MeshStandardMaterial =>
  patched('plumage', new THREE.MeshPhysicalMaterial({ roughness: 0.34, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.12, side: THREE.DoubleSide }), {
    surface: /* glsl */ `
      float edge = abs( on.x ), barb = 0.5 + 0.5 * sin( ( on.y * 22.0 - edge * 4.0 ) * 6.2831853 );
      float white = vColor.r * (1.0 - smoothstep(0.7, 0.8, edge )) * smoothstep( 0.03, 0.1, edge ) * (1.0 - smoothstep(0.82, 0.9, on.y + edge * 0.1 ));
      diffuseColor.rgb = mix( vec3( 0.003, 0.004, 0.008 ), vec3( 0.86, 0.9, 0.95 ) * ( 0.62 + 0.38 * edge ) * ( 0.8 + 0.2 * barb ), white );`,
    light: /* glsl */ `
      float slant = pow(max(1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 0.0), 3.0 ), quill = (1.0 - smoothstep(0.02, 0.075, edge )) * (1.0 - smoothstep(0.4, 1.0, on.y ));
      outgoingLight += magpie( vColor.g ) * ( ( 1.0 - white ) * ( 0.012 + 0.05 * edge * edge * ( 0.6 + 0.4 * barb ) + 0.8 * slant ) + 2.4 * quill );
      outgoingLight += white * vec3( 0.18, 0.21, 0.25 );`,
  });

/** Along a wing from the foot of the gate (0) to its top (1): how long the feathers are, and how far they lean from straight outwards. */
const SPREAD = [[0, 8, 0.95], [0.25, 11, 0.8], [0.5, 17, 0.58], [0.7, 31, 0.36], [0.82, 27, 0.2], [1, 11, 0.1]] as const;
/** Rows of feathers, back to front. */
const ROWS = [
  { count: 23, to: 1, long: 1, wide: 1, z: -1.8, white: 1 },
  { count: 27, to: 0.99, long: 0.66, wide: 1.25, z: -0.5, white: 0 },
  { count: 31, to: 0.98, long: 0.38, wide: 1.6, z: 0.8, white: 0 },
  { count: 15, to: 0.48, long: 0.4, wide: 1.5, z: 1.7, white: 1 },
] as const;

/** The angle of a place along the right wing, which climbs the ring from just past the foot to just past the top. */
const around = (t: number): number => lerp(-1.66, 1.72, t);

/** The right wing. */
function wing(): THREE.InstancedMesh {
  const feathers = new THREE.InstancedMesh(feather(), plumage(), ROWS.reduce((n, row) => n + row.count, 0));
  const [part, tint] = [new THREE.Object3D(), new THREE.Color()];
  let n = 0;
  for (const { count, to, long, wide, z, white } of ROWS) {
    for (let i = 0; i < count; i++) {
      const t = (i / (count - 1)) * to;
      const k = clamp(SPREAD.findIndex(([at]) => at >= t), 1, SPREAD.length - 1);
      const [a, b] = [SPREAD[k - 1]!, SPREAD[k]!];
      const f = smoothstep(t, a[0], b[0]);
      const length = lerp(a[1], b[1], f) * long;
      part.position.set(Math.cos(around(t)) * 32.2, Math.sin(around(t)) * 32.2, z);
      part.rotation.set(0, 0.3, around(t) + lerp(a[2], b[2], f) - Math.PI / 2);
      part.scale.set(length * wide, length, length);
      part.updateMatrix();
      feathers.setMatrixAt(n, part.matrix);
      feathers.setColorAt(n++, tint.setRGB(white, t, 0));
    }
  }
  return feathers;
}

function gate(): THREE.Group {
  const right = wing();
  const left = right.clone();
  // The wings pass through each other where they meet, feather by feather.
  left.scale.x = -1;
  left.position.z = -0.7;
  const arm = Array.from({ length: 16 }, (_, i): V3 => [Math.cos(around(i / 14)) * 32, Math.sin(around(i / 14)) * 32, 1.8]);
  const running = light(/* glsl */ `
    float run = fract( abs( atan( at.x, -at.y ) ) * 0.95493 - time * 0.6 );
    c = magpie( at.y / 62.0 + 0.5 ) * ( 1.3 + 3.5 * pow(abs(run), 6.0 ) );`);
  // Four layers of threads that swirl inwards. The further ones slide with the view, so the opening looks deep.
  const veil = light(/* glsl */ `
    vec2 p = at.xy / 30.0;
    vec3 look = at - eye;
    vec2 lean = look.xy / max( abs( look.z ), 0.25 * length( look ) );
    for ( float layer = 0.0; layer < 4.0; layer ++ ) {
      vec2 q = p + lean * layer * 0.22;
      float d = length( q ), swirl = atan( q.y, q.x ) + d * 2.2 - time * ( 0.1 + 0.05 * layer );
      vec2 e = vec2( cos( swirl ), sin( swirl ) );
      float n = 0.65 * noise( vec3( e * ( 2.0 + layer ), d * 3.0 - time * 0.25 + layer * 9.0 ) ) + 0.35 * noise( vec3( e * ( 7.0 + layer * 3.0 ), d * 2.0 - time * 0.4 ) );
      float thread = pow(max(1.0 - abs( n * 2.0 - 1.0 ), 0.0), 9.0 );
      c += magpie( d * 0.75 + 0.14 * layer + 0.3 * n - 0.15 ) * thread * ( 0.36 - 0.07 * layer ) * smoothstep( 0.05, 0.75, d );
    }
    c += magpie( 0.5 + 0.5 * p.y ) * ( 0.05 + 0.9 * pow( length( p ), 9.0 ) );`);
  return new Kit(20)
    .add(ring(31.4, 0.95, TAU, 6, 96), finish('lacquer'), { scale: [1, 1, 1.6] })
    .pair(tube(arm, 1.1, 0.6, 8, 48), finish('bone'))
    .add(ring(30.5, 0.32, TAU, 5, 96), running)
    .add(new THREE.CircleGeometry(30.3, 72), veil)
    .build()
    .add(right, left);
}

// Relics.

function crown(): THREE.Group {
  const [gold, silver] = [metal(RICH), metal(SILVER)];
  const velvet = new THREE.MeshPhysicalMaterial({ color: hdr(VIOLET, 0.08), roughness: 0.9, sheen: 1, sheenColor: hdr(VIOLET, 0.5), sheenRoughness: 0.5 });
  const [face, r, eighth] = [Math.PI / 2, 5.2 * Math.SQRT1_2, Math.PI / 8];
  const kit = new Kit(4)
    .add(pot([[4.75, -3.6], [5.15, -3.6], [5.35, -3.35], [5.05, -3], [5.15, -1.5], [5.5, -1.15], [5.3, -0.8], [5, -0.8], [4.8, -1.4], [4.7, -3.4], [4.75, -3.6]], 48), gold)
    .add(pot([[4.7, -1.8], [4.75, -0.6], [3.9, 0.6], [2.2, 1.2], [0, 1.1]], 32, 8, 0.1), velvet)
    .spin(44, ball(0.2, 0), silver, { at: [5.36, -3.3, 0] }, 'y')
    .spin(44, ball(0.2, 0), silver, { at: [5.52, -1.1, 0] }, 'y')
    // Four lilies, four small points between them, and stones around the band.
    .spin(4, badge(both([[0.35, 0], [0.55, 1], [1, 2.4], [0.7, 3.6], [0, 5]]), 0.5), gold, { at: [0, -0.9, 5.2], turn: [0.16, 0, 0] }, 'y')
    .spin(4, ball(0.55, 2), silver, { at: [0, 4.4, 6.05] }, 'y')
    .spin(4, stone(0.55, 6), gem(EMERALD), { at: [0, 1.5, 5.8], turn: [face, 0, 0] }, 'y')
    .spin(4, badge(both([[0.3, 0], [0.55, 1.4], [0, 2.9]]), 0.45), gold, { at: [r, -0.9, r], turn: [0, Math.PI / 4, 0] }, 'y')
    .spin(4, ball(0.42, 2), silver, { at: [r * 1.03, 2.2, r * 1.03] }, 'y')
    .spin(8, stone(0.72), gem(SAPPHIRE), { at: [0, -2.25, 5.15], turn: [face, 0, 0] }, 'y')
    .spin(8, stone(0.45, 4), gem(EMERALD), { at: [5.15 * Math.sin(eighth), -2.25, 5.15 * Math.cos(eighth)], turn: [face, 0, -eighth] }, 'y');
  for (const x of [-1, 1]) {
    kit
      .spin(4, tube([[0.25 * x, 0, 0], [0.9 * x, 1.3, 0], [1.9 * x, 2.1, 0], [2.4 * x, 1.4, 0], [1.9 * x, 0.9, 0]], 0.32, 0.14, 8), gold, { at: [0, -0.9, 5.2], turn: [0.16, 0, 0] }, 'y')
      .spin(4, ball(0.24), gold, { at: [1.85 * x, -0.02, 5.36] }, 'y');
  }
  return kit.build();
}

function key(): THREE.Group {
  const [gold, silver] = [metal(RICH), metal(SILVER)];
  const kit = new Kit(4)
    .add(pot([[0, -6.4], [0.45, -6.3], [0.7, -5.9], [0.5, -5.6], [0.5, -0.8], [0.75, -0.6], [1.1, -0.2], [0.75, 0.2], [0.6, 0.5], [0.9, 0.8], [0.6, 1.2], [0, 1.3]], 16), gold)
    .add(badge([[0.3, -5.7], [3.4, -5.7], [3.4, -4.8], [2.5, -4.8], [2.5, -4.3], [3.4, -4.3], [3.4, -2.7], [2.3, -2.7], [2.3, -3.3], [1.5, -3.3], [1.5, -2.5], [0.3, -2.5]], 0.7, 0.14), gold)
    .add(ring(0.78, 0.2, TAU, 8, 20), silver, { at: [0, -1.6, 0], turn: [Math.PI / 2, 0, 0] })
    .add(ball(0.75, 2), silver, { at: [0, 3, 0] });
  for (const side of [-1, 1]) kit.add(stone(0.7), gem(SAPPHIRE), { at: [0, 3, 0.6 * side], turn: [(Math.PI / 2) * side, 0, 0] });
  for (const a of [90, 210, 330]) {
    const [x, y] = [Math.cos(a * THREE.MathUtils.DEG2RAD), Math.sin(a * THREE.MathUtils.DEG2RAD)];
    kit.add(ring(1.45, 0.4, TAU, 10, 28), gold, { at: [x * 1.85, y * 1.85 + 3, 0] }).add(ball(0.42, 2), gold, { at: [x * 3.85, y * 3.85 + 3, 0] });
  }
  return kit.build();
}

function jewel(): THREE.Group {
  const gold = metal(RICH);
  const band = ring(4.1, 0.62, TAU, 14, 64);
  const p = band.getAttribute('position');
  // Shoulders: the band swells towards the stone.
  for (let i = 0; i < p.count; i++) {
    const [x, y] = [p.getX(i), p.getY(i)];
    const swell = Math.exp(-(Math.atan2(x, y) ** 2) / 0.35);
    const k = 1 + 0.22 * swell * (1 - 4.1 / Math.hypot(x, y));
    p.setXYZ(i, x * k, y * k, p.getZ(i) * (1.5 + 0.45 * swell));
  }
  const kit = new Kit(4)
    .add(band, gold, { at: [0, -1.6, 0] })
    .add(pot([[0.6, 2.4], [1.4, 2.7], [1.9, 3.5], [2.35, 3.9], [2.2, 4.1], [1.7, 3.8], [0, 3.6]], 24), gold)
    .add(stone(2.5, 10), gem(SAPPHIRE), { at: [0, 4.5, 0] })
    .spin(6, tube([[1.9, 3.3, 0], [2.6, 4.2, 0], [2.5, 5, 0], [1.95, 5.3, 0]], 0.26, 0.2, 8), gold, {}, 'y');
  for (const [a, r] of [[0.64, 0.78], [0.93, 0.66], [1.22, 0.54]] as const) {
    for (const turn of [a, -a]) {
      const place = { at: [Math.sin(turn) * 4.62, Math.cos(turn) * 4.62 - 1.6, 0], turn: [0, 0, -turn] } as const;
      kit.add(stone(r), gem(DIAMOND), place).add(pot([[r * 0.8, -0.3], [r + 0.14, 0.12], [r, 0.16]], 12), gold, place);
    }
  }
  return kit.build();
}

function chalice(): THREE.Group {
  const [gold, silver] = [metal(RICH), metal(SILVER)];
  const outwards: V3 = [0, 0, -Math.PI / 2];
  return new Kit(4)
    .add(pot([[0, -6.3], [3.7, -6.3], [3.9, -6.05], [3.5, -5.7]], 72, 6, 0.16), silver)
    .add(pot([[3.55, -5.8], [2.4, -5.2], [1.3, -4.3], [0.8, -3.2], [0.66, -2.4]], 72, 6, 0.16), gold)
    .add(pot([[0.6, -2.6], [0.95, -2.4], [0.7, -2.1], [1.2, -1.7], [1.55, -1.2], [1.2, -0.7], [0.7, -0.3], [0.95, 0], [0.6, 0.2]], 32), gold)
    .spin(6, stone(0.42, 6), gem(SAPPHIRE), { at: [1.5, -1.2, 0], turn: outwards }, 'y')
    .add(pot([[0.5, 0], [1.4, 0.2], [2.7, 0.9], [3.6, 2], [4.1, 3.5], [4.25, 5.2], [4.4, 5.9]], 48), silver)
    .add(pot([[0.6, -0.02], [1.6, 0.16], [2.95, 0.85], [3.75, 1.9], [3.6, 2.1]], 96, 12, 0.07), gold)
    .add(pot([[4.12, 3.35], [4.3, 3.45], [4.35, 4.55], [4.22, 4.65]], 48), gold)
    .spin(8, stone(0.42), gem(AMETHYST), { at: [4.32, 4, 0], turn: outwards }, 'y')
    .add(pot([[4.3, 5.7], [4.62, 5.95], [4.55, 6.25], [4.35, 6.2], [4.05, 5.2], [3.9, 3.5], [3.4, 2.1], [2.5, 1.1], [0, 0.6]], 48), gold)
    .build();
}

// Powerups: a gold hoop means take me.

type Powerup = 'repair' | 'cell' | 'overdrive' | 'mirror' | 'wingman';
interface Emblem {
  hex: number;
  /** The same colour in shade, for the parts further back. */
  deep: number;
  build(kit: Kit, bright: THREE.Material, dark: THREE.Material): void;
}
const EMBLEMS: Record<Powerup, Emblem> = {
  repair: {
    hex: 0xd8ffe6,
    deep: 0x5fe39a,
    build(kit, bright, dark) {
      const quill = (t: number): Pair => [1.7 * (t - 0.5) ** 2 - 0.35, 7.8 * t - 4];
      // Each vane as [place along the quill, width], with splits where the barbs have parted.
      for (const [side, paint, edge] of [
        [1, dark, [[0.2, 0], [0.24, 0.75], [0.38, 1.3], [0.42, 0.7], [0.5, 1.45], [0.66, 1.5], [0.68, 0.95], [0.78, 1.3], [0.92, 0.75], [1, 0]]],
        [-1, bright, [[0.2, 0], [0.27, 0.7], [0.48, 1.15], [0.52, 0.65], [0.62, 1.15], [0.8, 1], [0.93, 0.5], [1, 0]]],
      ] as const) {
        const outer = edge.map(([t, w]): Pair => [quill(t)[0] + side * w, quill(t)[1] + w * 0.5]);
        kit.add(badge([...outer, ...[0.9, 0.75, 0.6, 0.45, 0.3].map(quill)], 0.5, 0.12), paint, { turn: [0, side * -0.3, 0] });
      }
      kit.add(tube([0, 0.25, 0.5, 0.75, 1].map((t): V3 => [...quill(t), 0.25]), 0.24, 0.05, 8, 16), bright);
    },
  },
  cell: {
    hex: 0x7ab8ff,
    deep: 0x1c50d8,
    build(kit, bright, dark) {
      const shield = (k: number, thick: number, bevel: number): THREE.BufferGeometry =>
        badge(both([[0, -3.5 * k], [1.2 * k, -2.6 * k], [2.3 * k, -1.2 * k], [2.8 * k, 0.4 * k], [2.85 * k, 2.5 * k], [1.5 * k, 2.4 * k], [0, 3 * k]]), thick, bevel);
      kit.add(shield(1, 0.9, 0.3), bright).add(shield(0.8, 1.3, 0.2), dark).add(shield(0.42, 1.9, 0.5), bright);
    },
  },
  overdrive: {
    hex: 0xffb526,
    deep: 0xff8c08,
    build(kit, bright, dark) {
      const chevron = badge(both([[0, 0], [2.8, -2], [2.8, -0.3], [0, 1.7]]), 1.1, 0.35);
      kit.add(chevron, bright, { at: [0, 1.4, 0] }).add(chevron, dark, { at: [0, -1.1, 0] });
    },
  },
  mirror: {
    hex: 0xdbe4f0,
    deep: 0x7f9bd0,
    build(kit, bright, dark) {
      kit
        .add(turned([[0, -0.2], [2.4, -0.2], [2.4, 0], [1.7, 0.45], [0.9, 0.7], [0, 0.78]], 40), bright, { at: [0, 1, 0] })
        .add(ring(2.45, 0.36, TAU, 10, 40), dark, { at: [0, 1, 0] })
        .add(rod([0, -1.6, 0], [0, -3.9, 0], 0.26, 0.5), dark);
    },
  },
  wingman: {
    hex: 0x8ffff0,
    deep: 0x18b8a2,
    build(kit, bright, dark) {
      const span: Pair[] = [[0.2, 1.4], [1.1, 1.95], [2.1, 1.9], [3.3, 1.1], [4.2, -0.3], [3.3, 0.15], [3.5, -0.9], [2.6, -0.25], [2.6, -1.3], [1.8, -0.55], [1.6, -1.3], [0.9, -0.8], [0.2, -0.9]];
      kit
        .pair(badge(span, 0.45, 0.14), dark, { turn: [0, -0.25, 0] })
        .add(badge(both([[0, -4], [0.75, -3.2], [0.4, -1.1], [0.2, -0.6]]), 0.4, 0.12), dark)
        .add(pot([[0.1, -1.8], [0.42, -0.8], [0.66, 0.6], [0.42, 1.6], [0.44, 2.2], [0.2, 2.5], [0, 3.2]], 12), bright);
    },
  },
};

function powerup(name: Powerup): THREE.Group {
  const { hex, deep, build } = EMBLEMS[name];
  const kit = new Kit(4, 0.4);
  build(kit, emblem(hex), emblem(deep));
  const hoop = new Kit(4)
    .add(ring(4.6, 0.2, TAU, 10, 72), metal(RICH))
    .spin(3, ring(0.24, 0.12, TAU, 8, 14), metal(RICH), { at: [4.6, 0, 0], turn: [Math.PI / 2, 0, 0] });
  const aura = new THREE.Mesh(new THREE.PlaneGeometry(10, 10).translate(0, 0, -0.7), light('c = tint * 0.5 * pow( max( 1.0 - length( at.xy ) / 4.9, 0.0 ), 1.6 );', deep));
  return new THREE.Group().add(kit.build('emblem'), hoop.build('hoop'), aura);
}

// In flight.

/** Ours: a black dart fletched like an arrow. */
function dart(): THREE.Group {
  const [bone, teal] = [finish('bone'), glow(TEAL, 5)];
  return new Kit(1.6)
    .add(turned([[0, -2.1], [0.07, -1.85], [0.2, -1.1], [0.27, -0.2], [0.25, 0.7], [0.17, 1.75], [0.1, 1.75], [0, 1.5]], 16), finish('lacquer'))
    .add(turned([[0.2, -1.13], [0.225, -1.1], [0.25, -0.85], [0.225, -0.82]], 16), bone)
    .spin(4, plate([[0.12, 0.35], [0.5, 0.95], [0.86, 1.95], [0.62, 1.8], [0.5, 1.95], [0.12, 1.5]], 0.05), bone)
    .spin(4, new THREE.BoxGeometry(0.03, 0.03, 0.8), teal, { at: [0.19, 0.19, 0], turn: [0, 0, Math.PI / 4] })
    .add(ring(0.2, 0.055, TAU, 8, 20), teal, { at: [0, 0, 1.82] })
    .build();
}

/** Theirs: a barbed iron quarrel. Its head is a lantern, so it also shows from the front. */
function quarrel(): THREE.Group {
  const [iron, brass, ember] = [finish('iron'), finish('brass'), glow(EMBER, 5)];
  return new Kit(1)
    .add(turned([[0, -2.1], [0.36, -1.25], [0.3, -1.12], [0.17, -1.05], [0.17, 1.2], [0.3, 1.45], [0.3, 1.9], [0.22, 1.9], [0, 1.6]], 8), iron)
    .spin(4, tube([[0.28, 0, -1.3], [0.52, 0, -1.05], [0.66, 0, -0.55]], 0.09, 0.015, 5, 6), iron, { turn: [0, 0, Math.PI / 4] })
    .spin(4, plate([[0.12, 0.5], [0.78, 1.15], [0.78, 1.95], [0.12, 1.75]], 0.07), iron)
    .add(ring(0.2, 0.07, TAU, 6, 16), brass, { at: [0, 0, -0.62] })
    .add(ring(0.31, 0.05, TAU, 6, 16), brass, { at: [0, 0, 1.45] })
    .spin(4, new THREE.BoxGeometry(0.07, 0.1, 0.46), ember, { at: [0.225, 0, -1.58], turn: [0, 0.4, 0] })
    .add(turned([[0, 1.7], [0.24, 1.88], [0.13, 2.25], [0, 2.6]], 10), ember)
    .build();
}

/** A black hole you can hold. */
function pearl(): THREE.Group {
  const disc = new THREE.Mesh(
    new THREE.RingGeometry(1.75, 3.6, 72, 1),
    light(/* glsl */ `
      float r = length( at.xy ), k = clamp( ( r - 1.75 ) / 1.85, 0.0, 1.0 ), a = atan( at.y, at.x ), b = a + k * 5.0 - time * 3.0;
      float swirl = 0.35 + 1.4 * noise( vec3( cos( b ) * 3.0, sin( b ) * 3.0, r * 6.0 ) );
      c = mix( vec3( 1.0, 0.95, 1.0 ), VIOLET, smoothstep( 0.0, 0.7, k ) ) * pow(max(1.0 - k, 0.0), 1.6 ) * swirl * ( 1.1 + 0.66 * cos( a ) );`),
  );
  disc.rotation.set(-1.32, 0.3, 0);
  // Light that has gone round the hole: a thin blazing line and a breath of violet outside it.
  const rim = light(/* glsl */ `
    float r = length( at.xy ) - 1.68, line = exp( - abs( r ) * 22.0 ) * 1.9 + step( 0.0, r ) * exp( - r * 2.6 ) * 0.22;
    c = mix( VIOLET, vec3( 1.0, 0.96, 1.0 ), exp( - abs( r ) * 9.0 ) ) * line * ( 0.8 + 0.35 * cos( atan( at.y, at.x ) - 0.8 ) ) * (1.0 - smoothstep(0.3, 2.7, r ));`);
  return new THREE.Group().add(new THREE.Mesh(ball(1.6, 5), new THREE.MeshBasicMaterial({ color: 0 })), disc, new THREE.Mesh(new THREE.PlaneGeometry(9, 9), rim));
}

// The catalogue.

interface Design {
  radius: number;
  /** One builder per look. */
  looks: readonly (() => THREE.Group)[];
  engine?: V3;
  /** Finds the moving parts of a fresh copy and returns what moves them. */
  rig?(root: THREE.Group): (time: number) => void;
}

/** Puts everything in `root` into a group of its own. */
function pivot(root: THREE.Group): THREE.Group {
  const inner = new THREE.Group().add(...root.children);
  root.add(inner);
  return inner;
}

const [eye, here, up, own, square] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Matrix4()];
/** Keeps a prop square to whoever looks at it, however its body is turned. */
function facing(root: THREE.Group): void {
  const inner = pivot(root);
  const meet: THREE.Object3D['onBeforeRender'] = (_renderer, _scene, camera) => {
    square.lookAt(eye.setFromMatrixPosition(camera.matrixWorld), here.setFromMatrixPosition(root.matrixWorld), up.setFromMatrixColumn(camera.matrixWorld, 1));
    inner.quaternion.setFromRotationMatrix(square).premultiply(root.getWorldQuaternion(own).invert());
    inner.updateMatrixWorld(true);
  };
  inner.traverse((o) => void (o.onBeforeRender = meet));
}

/** Turns treasure on a slant. It lingers face on and hurries past edge on, so a key is always a key. */
function turning(root: THREE.Group): (time: number) => void {
  const spin = pivot(root);
  spin.rotation.set(0.22, 0, -0.2, 'ZXY');
  facing(root);
  return (time) => void (spin.rotation.y = time * 0.7 - 0.42 * Math.sin(time * 1.4));
}

const powered = (name: Powerup): Design => ({
  radius: 5,
  looks: [() => powerup(name)],
  rig(root) {
    const [sign, hoop] = [root.getObjectByName('emblem')!, root.getObjectByName('hoop')!];
    facing(root);
    return (time) => {
      sign.rotation.set(0.12 * Math.sin(time * 1.3), 0.4 * Math.sin(time * 1.9), 0);
      hoop.rotation.set(0.7 * Math.sin(time * 1.6), 0.7 * Math.cos(time * 1.6), time);
    };
  },
});

const DESIGNS: Record<PropName, Design> = {
  wreck: { radius: 53, looks: HULLS.map((hull) => () => wreck(hull)) },
  halo: { radius: 102, looks: [halo] },
  relic: { radius: 7, looks: [crown, key, jewel, chalice], rig: turning },
  ring: { radius: 24, looks: [raceRing] },
  gate: { radius: 30, looks: [gate] },
  repair: powered('repair'),
  cell: powered('cell'),
  overdrive: powered('overdrive'),
  mirror: powered('mirror'),
  wingman: powered('wingman'),
  missile: { radius: 1.5, looks: [dart, quarrel], engine: [0, 0, 2] },
  pearl: { radius: 2.5, looks: [pearl], rig: (root) => (facing(root), () => {}) },
};

const template = memo((build: () => THREE.Group) => build());

/** `variant` is any integer: it picks a look where there are several. */
export function buildProp(name: PropName, variant = 0): Prop {
  const { radius, looks, engine, rig } = DESIGNS[name];
  const { root, flash } = copy(template(looks[THREE.MathUtils.euclideanModulo(variant, looks.length)]!));
  const clocks: { value: number }[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o.material instanceof THREE.ShaderMaterial) {
      o.material = o.material.clone();
      clocks.push(o.material.uniforms.time);
    } else if (o.material.userData.clock) clocks.push(o.material.userData.clock);
  });
  const move = rig?.(root);
  return {
    root,
    flash,
    radius,
    muzzles: [],
    engines: engine ? [new THREE.Vector3(...engine)] : [],
    pose(time) {
      for (const clock of clocks) clock.value = time;
      move?.(time);
    },
  };
}

/** One glinting sliver, about 0.9 m long. */
export const shardGeometry = (): THREE.BufferGeometry => pot([[0, -0.45], [0.16, -0.06], [0.11, 0.14], [0, 0.45]], 5).scale(1, 1, 0.4);
export const shardMaterial = (): THREE.Material => precious(0xffffff, true);
