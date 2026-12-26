import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { box, copy, Kit, loft, plate, ring, rod, tube, turned, type Model, type Place, type V3 } from './kit.ts';
import { finish } from './palette.ts';

export type KeeperName = 'mite' | 'shrike' | 'beater' | 'fowler' | 'warden' | 'turret' | 'snare' | 'lantern';
export interface Keeper extends Model {
  /** `time` in seconds. `charge` 0 to 1 is winding up an attack: the ironwork springs open and the lamps swell. */
  pose(time: number, charge: number): void;
}

const { PI, sin, cos } = Math;
const { clamp, lerp } = THREE.MathUtils;
const vec = (p: V3): THREE.Vector3 => new THREE.Vector3(...p);
const curve = (points: readonly V3[]): THREE.CatmullRomCurve3 => new THREE.CatmullRomCurve3(points.map(vec));

// Fire.

/** One keeper's own fire. Its lamps, the air around them and the shine on its ironwork all read these. */
interface Light {
  power: { value: number };
  time: { value: number };
  /** Lamps further than this ahead of the centre stay dim. */
  reach: { value: number };
}

const fire = (colour: string, options: THREE.ShaderMaterialParameters = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    uniforms: { power: { value: 1 }, time: { value: 0 }, reach: { value: 1000 } },
    vertexShader: /* glsl */ `
      #include <morphtarget_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vToEye;
      varying vec3 vAt;
      void main() {
        #include <beginnormal_vertex>
        #include <morphnormal_vertex>
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <project_vertex>
        vNormal = normalMatrix * objectNormal;
        vToEye = -mvPosition.xyz;
        vAt = position;
      }`,
    fragmentShader: /* glsl */ `
      uniform float power, time, reach;
      varying vec3 vNormal;
      varying vec3 vToEye;
      varying vec3 vAt;
      void main() {
        float face = abs(dot(normalize(vNormal), normalize(vToEye)));
        ${colour}
      }`,
    ...options,
  });

const AIR = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false };
/**
 * Burning coal behind old glass. Heat changes the hue, from red through orange to near white, and hardly the brightness:
 * the game's tone curve keeps hues, and washes out anything very bright.
 */
const EMBER = fire(/* glsl */ `
  vec3 p = vAt * 1.8 - vec3(0.0, time * 1.4, 0.0);
  p += 0.9 * sin(p.yzx * 1.6 + time);
  p += 0.6 * sin(p.zxy * 2.7 - time * 1.3);
  float heat = (-vAt.z < reach ? power : 0.8) * (0.3 + 0.7 * face * face) * (0.85 + 0.5 * sin(p.x) * sin(p.y + p.z));
  vec3 hue = min(vec3(1.0, 0.04 + heat * (0.05 + 0.06 * heat), 0.006 + 0.005 * pow(abs(heat), 4.0)), vec3(1.0, 0.92, 0.75));
  gl_FragColor = vec4(hue * heat / (1.0 + 0.3 * heat), 1.0);`);
/** The air around a lamp. Only the far half of the ball is drawn, so it never veils the lamp or the iron in front. */
const HALO = fire(/* glsl */ `
  float r = sqrt(max(1.0 - face * face, 0.0));
  gl_FragColor = vec4(vec3(1.0, 0.16, 0.01) * power * power * 0.1 * exp(-3.0 * r) * (1.0 - r), 1.0);`, { ...AIR, side: THREE.BackSide });
/** An empty glass, seen only at its rim. */
const GLASS = fire('gl_FragColor = vec4(vec3(1.0, 0.25, 0.06) * (0.1 + power * 0.1) * pow(abs(1.0 - face), 2.0), 1.0);', AIR);

// Metal.

const [iron, brass] = [finish('iron'), finish('brass')];
/** Iron ground bright, for blades and teeth. */
const steel = Object.assign(iron.clone(), {
  roughness: 0.44,
  onBeforeCompile: iron.onBeforeCompile,
  customProgramCacheKey: iron.customProgramCacheKey,
});
steel.color.set(0x8c8179);

/** Makes a keeper's lamp shine on its own metal. The rest of the scene never sees this light, so it costs nothing there. */
function shine(metal: THREE.MeshStandardMaterial, light: Light, lamp: V3): void {
  const { onBeforeCompile } = metal;
  const key = `${metal.customProgramCacheKey()} lamp`;
  metal.normalScale.multiplyScalar(0.6);
  metal.customProgramCacheKey = () => key;
  metal.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(metal, shader, renderer);
    shader.uniforms.power = light.power;
    shader.uniforms.lamp = { value: vec(lamp) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 lamp;\nvarying vec3 vLamp;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvLamp = ( modelViewMatrix * vec4( lamp, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float power;\nvarying vec3 vLamp;')
      .replace(
        '#include <lights_fragment_begin>',
        `#include <lights_fragment_begin>
        vec3 toLamp = vLamp - geometryPosition;
        directLight.direction = normalize( toLamp );
        directLight.color = vec3( 1.0, 0.4, 0.09 ) * ( 0.6 + 0.4 * power ) * 60.0 / ( 4.0 + dot( toLamp, toLamp ) );
        RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );`,
      )
      .replace(
        '#include <opaque_fragment>',
        // Polished edges catch the lamp so hard that they would bloom into blots.
        `outgoingLight *= 1.2 / max( 1.2, max3( outgoingLight ) );
        #include <opaque_fragment>`,
      )
      // The finish's rim should follow the shape more than the dents: a lit edge instead of red scales.
      .replace('dot( normal, normalize( vViewPosition ) )', 'dot( normalize( normal + nonPerturbedNormal * 2.0 ), normalize( vViewPosition ) )');
  };
}

/** Lays the hammer dents on face by face, 3 m to a tile. (The kit picks a side per vertex, which smears them where a face bridges two.) */
function dress(geometry: THREE.BufferGeometry): void {
  const [p, n, uv] = [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getAttribute('uv')];
  for (let i = 0; i < p.count; i += 3) {
    const lean = (k: number): number => Math.abs(n.getComponent(i, k) + n.getComponent(i + 1, k) + n.getComponent(i + 2, k));
    const [x, y, z] = [lean(0), lean(1), lean(2)];
    const [u, v] = x > y && x > z ? [2, 1] : y > z ? [0, 2] : [0, 1];
    for (let j = i; j < i + 3; j++) uv.setXY(j, p.getComponent(j, u) / 3, p.getComponent(j, v) / 3);
  }
}

// Shapes.

/** Stands up things made along or around Z: +Z becomes +Y. */
const UP: V3 = [-PI / 2, 0, 0];

const ball = (radius: number, detail = 2): THREE.BufferGeometry => new THREE.IcosahedronGeometry(radius, detail);
/** A square nail head on a wall that faces -Z. */
const nail = (size: number): THREE.BufferGeometry => new THREE.ConeGeometry(size, size * 0.8, 4, 1, true).rotateX(-PI / 2).translate(0, 0, -size * 0.4);
/** A hoop lying flat around Y. */
const hoop = (radius: number, thick: number, y: number, steps = 28): THREE.BufferGeometry => ring(radius, thick, PI * 2, 6, steps).rotateX(PI / 2).translate(0, y, 0);

/**
 * A forged blade between two curves that meet at the tip, in three strips: the back, the ground face and the red-hot edge.
 * `heat` (0 to 1) is how far the glow has crept up the ground face. `saw` cuts teeth.
 */
function blade(spine: readonly V3[], edge: readonly V3[], thick: number, steps: number, heat: number, saw = false): [back: THREE.BufferGeometry, face: THREE.BufferGeometry, hot: THREE.BufferGeometry] {
  const [outer, inner] = [curve(spine), curve(edge)];
  const pos: number[] = [];
  const normal = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const [s, e] = [outer.getPoint(t), inner.getPoint(t)];
    if (i < steps) normal.crossVectors(outer.getTangent(t), e.clone().sub(s)).normalize();
    const mid = s.clone().lerp(e, 0.55);
    if (saw && i % 2 === 0) e.lerp(s, 0.22);
    const glow = e.clone().lerp(mid, heat);
    const half = (thick / 2) * (1 - t * 0.85);
    for (const [p, k] of [[s, 0.8], [mid, 1], [glow, heat], [e, 0], [glow, -heat], [mid, -1], [s, -0.8]] as const) pos.push(...p.clone().addScaledVector(normal, k * half));
  }
  const points = new THREE.Float32BufferAttribute(pos, 3);
  const strip = (root: number[], sides: number[]): THREE.BufferGeometry => {
    const index = [...root];
    for (let i = 0; i < steps * 7; i += 7) {
      for (const j of sides) {
        const [a, b] = [i + j, i + ((j + 1) % 7)];
        index.push(a, b, a + 7, b, b + 7, a + 7);
      }
    }
    return new THREE.BufferGeometry().setAttribute('position', points).setIndex(index);
  };
  return [strip([0, 6, 5, 0, 5, 1], [0, 5, 6]), strip([1, 5, 4, 1, 4, 2], [1, 4]), strip([2, 4, 3], [2, 3])];
}

/** Links hung along a curve. */
function chain(points: readonly V3[], size: number): THREE.BufferGeometry {
  const path = curve(points);
  const count = Math.round(path.getLength() / (size * 1.5));
  const link = ring(size * 0.6, size * 0.18, PI * 2, 4, 8).scale(1.5, 1, 1);
  const along = new THREE.Vector3(1, 0, 0);
  return mergeGeometries(
    Array.from({ length: count }, (_, i) => {
      const t = (i + 0.5) / count;
      const lie = new THREE.Quaternion().setFromUnitVectors(along, path.getTangentAt(t));
      const roll = new THREE.Quaternion().setFromAxisAngle(along, (i % 2) * (PI / 2));
      return link.clone().applyQuaternion(lie.multiply(roll)).translate(...path.getPointAt(t).toArray());
    }),
  );
}

// The Keepers.

interface Design {
  radius: number;
  /** Where the light that falls on the ironwork comes from. */
  lamp: V3;
  /** How bright the lamps burn at rest and fully wound up. */
  glow: readonly [rest: number, full: number];
  muzzles?: V3[];
  engines?: V3[];
  /**
   * Makes the parts, at rest (0) or fully wound up (1). Both must have the same pieces in the same order: the GPU blends between them.
   * The first kit is the body, the others move on their own.
   */
  forge(open: 0 | 1): Kit[];
  move?(parts: THREE.Object3D[], time: number, charge: number, light: Light): void;
}

/** A coal in a shell of iron scales, each with a sickle for a thorn. It opens like a flower, and the coal is its mouth. */
const mite: Design = {
  radius: 3.4,
  lamp: [0, 0, 0],
  glow: [0.9, 3.4],
  engines: [[0, 0, 2.5]],
  forge(open) {
    const kit = new Kit();
    const nose = new THREE.Vector3(0, 0, -1);
    const shell = new THREE.IcosahedronGeometry(1, 0);
    const corner = (i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(shell.getAttribute('position'), i);
    const middle = (i: number): THREE.Vector3 => corner(i).add(corner(i + 1)).add(corner(i + 2)).normalize();
    shell.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(middle(0), nose));
    // The face at the nose is left out, and those around it peel back furthest.
    for (let i = 3; i < 60; i += 3) {
      const out = middle(i);
      const peel = new THREE.Quaternion().setFromAxisAngle(nose.clone().cross(out).normalize(), open * 0.75 * (1 - out.angleTo(nose) / PI));
      const lip = (k: number): THREE.Vector3 => corner(i + k).lerp(out, 0.16).multiplyScalar(1.8 + open * 0.3).applyQuaternion(peel);
      const [a, b, c] = [lip(0), lip(1), lip(2)];
      out.applyQuaternion(peel);
      const top = out.clone().multiplyScalar(2.3 + open * 0.3);
      kit.add(new THREE.BufferGeometry().setFromPoints([a, b, top, b, c, top, c, a, top, b, a, out, c, b, out, a, c, out]), iron);

      const swirl = new THREE.Vector3(1e-6 - out.y, out.x, 0).normalize(); // The nudge is for the claw at the very back.
      const size = 0.94 + ((i * 7) % 10) * 0.014;
      const at = (along: number, side: number, ahead = 0): V3 => {
        const { x, y, z } = out.clone().multiplyScalar(along * size).addScaledVector(swirl, side * size);
        return [x, y, z - ahead];
      };
      const [spine, edge] = open
        ? [[at(2, -0.5), at(3.3, -0.55), at(4.4, -0.2), at(4.9, 0.4, 0.7), at(4.6, 1.2, 1.8)], [at(2, 0.5), at(3.1, 0.35), at(4, 0.4), at(4.4, 0.7, 0.7), at(4.6, 1.2, 1.8)]] as const
        : [[at(1.7, -0.5), at(2.5, -0.45), at(3.1, 0), at(3.25, 0.8), at(2.7, 1.7)], [at(1.7, 0.5), at(2.3, 0.4), at(2.65, 0.55), at(2.8, 0.95), at(2.7, 1.7)]] as const;
      const [back, face, hot] = blade(spine, edge, 0.7, 7, open ? 0.85 : 0.25);
      kit.add(back, iron).add(face, iron).add(hot, EMBER);
    }
    return [kit.add(ball(1.5 + open * 0.4), EMBER).add(ball(3.6 + open * 2.6), HALO)];
  },
  move([burr], time, charge) {
    // It tumbles until it has found you, then holds its mouth to you.
    const loose = 1 - charge;
    burr!.rotation.set(sin(time * 0.9) * 2.2 * loose, sin(time * 0.7 + 1) * 2.2 * loose, time * 2);
  },
};

/** Two saw-edged scythes on the head of a hawk. */
const shrike: Design = {
  radius: 6,
  lamp: [0, 0.4, -3.8],
  glow: [1.2, 3.6],
  muzzles: [[-1.6, 0.8, -5.4], [1.6, 0.8, -5.4]],
  engines: [[0, 0.8, 8]],
  forge(open) {
    const kit = new Kit();
    const skull = [
      { z: -7, w: 0.4, h: 0.6, y: -1.3 },
      { z: -5.6, w: 1.1, h: 1.2, y: -0.7 },
      { z: -3.5, w: 2, h: 1.9, y: -0.1 },
      { z: -0.2, w: 2.5, h: 2.2, y: 0.1 },
      { z: 3.6, w: 1.5, h: 1.4, y: 0.4 },
      { z: 8, w: 0.3, h: 0.5, y: 0.8 },
    ];
    kit.add(loft(skull, 12), iron);
    // Beak, brows, tail, and a slit of light under each brow.
    kit.add(tube([[0, 2, -2.1], [0, 1.5, -4.5], [0, 0.1, -6.9], [0, -1.8, -8.2], [0, -3, -8]], 0.65, 0.07, 6, 9), iron);
    kit.pair(plate([[0, -6.6], [1.5, -5.8], [3.2, -2.6], [2.5, 1.7], [0, 3.3]], 0.5), iron, { at: [0, 2.05, 0], turn: [0.2, 0, -0.22] });
    kit.pair(plate([[0, 3.4], [2, 7.4], [1.3, 11], [0, 6.3]], 0.3), iron, { at: [0, 0.8, 0], turn: [0, 0, 0.12] });
    kit.pair(ball(1), EMBER, { at: [1.45, 0.8, -4.5], turn: [-0.42, 0.5, 0], scale: [0.5, 0.5, 2] });
    kit.pair(ball(2.6 + open * 2), HALO, { at: [1.2, 0.7, -4.2] });
    kit.add(ring(2.5, 0.24, PI * 2, 6, 18), brass, { at: [0, 0.15, 1], scale: [1, 0.9, 1] });

    // The blades hang like folded wings, and swing up and out to strike.
    const swing: Place = { at: [1.9, 0.6, 1.2], turn: [lerp(-0.5, 0.6, open), lerp(0.12, -0.35, open), lerp(-0.12, 0.35, open)] };
    kit.pair(tube([[-0.8, 0, 0], [0.8, 0.15, 0.7], [2.6, 0, 1.2]], 0.75, 0.52, 6, 5), iron, swing);
    for (const x of [1.1, 2]) kit.pair(ring(0.66, 0.2, PI * 2, 5, 10).rotateY(1.3).translate(x, 0.1, x / 2), brass, swing);
    const [back, face, hot] = blade(
      [[1.6, 0, 1.9], [4.4, 0, 2.6], [7.2, 0, 1.3], [8.9, 0, -1.6], [9.1, 0, -5], [7.8, 0, -8.6]],
      [[1.8, 0, 0.4], [3.8, 0, 0.3], [5.4, 0, -0.7], [6.3, 0, -2.6], [7, 0, -5.2], [7.8, 0, -8.6]],
      0.7,
      20,
      open ? 0.8 : 0.3,
      true,
    );
    return [kit.pair(back, iron, swing).pair(face, steel, swing).pair(hot, EMBER, swing)];
  },
};

/** An upright bell with a fire in it, and lidded ports all round. */
const beater: Design = {
  radius: 11,
  lamp: [0, 0.5, -10.5],
  glow: [0.8, 3.6],
  muzzles: [[0, 0.4, -8], [-8, 0.4, 0], [8, 0.4, 0]],
  forge(open) {
    const kit = new Kit();
    const inside = [[0, 5.6], [3.4, 5], [4.7, 2.6], [5.4, -1], [6.6, -4.6], [8.4, -7.4], [9.5, -8.8]] as const;
    const outside = [[10.4, -8.9], [10.5, -8.2], [9.1, -6.3], [7.5, -3.6], [6.6, -0.8], [6.1, 1.8], [5.7, 4.2], [5, 5.9], [3.6, 7], [1.6, 7.5], [0, 7.6]] as const;
    kit.add(turned([...inside, ...outside], 28), iron, { turn: UP });
    kit.add(hoop(10.2, 0.6, -8.5), brass).add(hoop(7.5, 0.34, -3.4), brass).add(hoop(5.7, 0.34, 4.4), brass);
    kit.add(turned([[0, -0.6], [2.8, -0.4], [4.6, 0]], 16), EMBER, { at: [0, 1.6, 0], turn: UP }).add(ball(6.5 + open), HALO, { at: [0, -5, 0] });
    // The crown it hangs by.
    kit.spin(3, ring(1.6, 0.42, PI, 6, 14), iron, { at: [0, 7.3, 0] }, 'y').add(ring(1.5, 0.45, PI * 2, 6, 16), brass, { at: [0, 10, 0] });

    for (let i = 0; i < 8; i++) {
      const size = i === 0 ? 2 : 1.45;
      // Laid on the wall at the front, then carried round to its place.
      const port = (g: THREE.BufferGeometry, material: THREE.Material, up = 0, out = 0, tip = 0): Kit =>
        kit.add(g.rotateX(0.16 + tip).translate(0, 0.4 + up, -6.6 - out).rotateY((i / 4) * PI), material);
      port(ring(size, 0.32, PI * 2, 6, 18), brass);
      port(turned([[0, -size * 0.35], [size * 0.6, -size * 0.25], [size * 0.95, 0]], 14), EMBER);
      port(ball(size * (1.4 + open * 1.4)), HALO, 0, 0.3);
      // Only the shutters that face its prey lift. The one at the front never quite shuts.
      const lift = i > 2 && i < 6 ? 0 : (i === 0 ? 0.3 : 0.1) + open * 1.7;
      port(box(size * 1.1, 0.5, 0.7), iron, size + 0.15, 0.25);
      port(turned([[0, -0.55], [size * 0.6, -0.45], [size * 0.95, 0], [0, 0.1]], 14).translate(0, -size, 0), iron, size + 0.1, 0.5, lift);
      port(box(0.5, size * 1.5, 0.3).translate(0, -size * 0.75, -0.45), iron, size + 0.1, 0.5, lift);
    }

    // Swags of chain on the skirt, and hooks for the catch.
    const quarter: Place = { turn: [0, PI / 4, 0] };
    kit.spin(4, chain([[-5.6, -3.7, -5.6], [-3.6, -6.4, -8.4], [0, -7, -9.7], [3.6, -6.4, -8.4], [5.6, -3.7, -5.6]], 0.8), iron, quarter, 'y');
    kit.spin(4, chain([[0, -8.8, -10], [0, -12.6, -10]], 0.8), iron, quarter, 'y');
    kit.spin(4, tube([[0, -12.4, -10], [0, -13.4, -10], [0.8, -14.2, -10], [1.6, -13.3, -10]], 0.24, 0.03, 5, 8), iron, quarter, 'y');
    kit.spin(20, nail(0.32), iron, { at: [0, -5.6, -8.55], turn: [0.68, 0, 0] }, 'y');

    const clapper = new Kit().add(rod([0, 3, 0], [0, -9, 0], 0.4, 0.55, 8), iron).add(ball(1.9, 1), brass, { at: [0, -9.8, 0] });
    return [kit, clapper];
  },
  move([bell, clapper], time) {
    bell!.rotation.z = sin(time * 1.2) * 0.05;
    clapper!.rotation.z = sin(time * 1.2 - 0.6) * -0.2;
  },
};

/** A hooded eye with a very long gun: the barrel is its gaze. */
const fowler: Design = {
  radius: 6.5,
  lamp: [0, 0, -3.4],
  glow: [1, 3.2],
  muzzles: [[0, 0, -21]],
  engines: [[0, 0, 5]],
  forge(open) {
    const body = new Kit();
    body.add(loft([{ z: -0.4, w: 2.2, h: 2.4 }, { z: 1.5, w: 2.8, h: 3.6, y: 0.8 }, { z: 4.4, w: 1.4, h: 1.8, y: 0.2 }], 10), iron);
    // Pointed plates, one behind the other, make the hood and the hunched back.
    for (const [z, w, h, lean] of [[-0.3, 2.6, 3.4, 0], [0.9, 3, 5, 0.14], [2.1, 3.1, 6, 0.28], [3.3, 2.7, 5.2, 0.42], [4.5, 1.9, 3.6, 0.54]] as const) {
      const side = [[0.55, -0.5], [0.95, -0.25], [1, 0.15], [0.8, 0.5], [0.42, 0.8]].map(([x, y]) => [x! * w, y! * h] as const);
      const outline = [...side, [0, h] as const, ...side.map(([x, y]) => [-x, y] as const).reverse()];
      body.add(plate(outline, 0.6, 0.2), iron, { at: [0, 0, z], turn: [lean - PI / 2, 0, 0] });
      // Only the front one is trimmed. It catches the light of the eye, so the hood shows against a black sky.
      if (z < 0) body.add(tube(outline.map(([x, y]): V3 => [x, y, z - 0.3]), 0.2, 0.2, 5, 22), brass);
    }
    body.add(ball(1.75), EMBER).add(ball(4 + open * 4), HALO).add(ring(2, 0.36, PI * 2, 6, 20), brass, { at: [0, 0, -0.7] });
    // A cloak of iron feathers: closed while it waits, spread wide as the gun comes down. Their hot tips show it against a black sky.
    for (let i = 0; i < 4; i++) {
      const long = 6.6 - i * 0.6;
      const hang: Place = { at: [1.5 + i * 0.35, -1 + i * 0.5, 2.2 - i * 0.5], turn: [PI / 2 - 0.2, lerp(0.05 + i * 0.12, 0.45 + i * 0.42, open), 0] };
      body.pair(plate([[-0.8, 0], [0.8, 0], [1.05, long * 0.55], [0.15, long], [-0.65, long * 0.75]], 0.3), iron, hang);
      body.pair(plate([[0.75, long * 0.72], [0.15, long + 0.1], [-0.5, long * 0.8]], 0.38), EMBER, hang);
    }
    body.pair(turned([[0, -0.5], [0.7, -0.4], [0.95, 0.2], [0, 0.5]], 10), brass, { at: [2.7, 0.3, 0.1], turn: [0, -0.6, 0] });

    const gun = new Kit();
    gun.add(turned([[0, -19.6], [0.5, -19.8], [0.7, -21.3], [1.05, -21.3], [0.5, -19.4], [0.6, -13], [0.72, -5.6], [1.15, -5], [1.15, -1.4]], 10), iron);
    for (let i = 0; i < 7; i++) {
      gun.add(ring(0.92 - i * 0.05, 0.27, PI * 2, 5, 10), EMBER, { at: [0, 0, -4 - i * 2.4] });
      gun.add(ring(0.8 - i * 0.05, 0.17, PI * 2, 4, 10), brass, { at: [0, 0, -4.6 - i * 2.4] });
    }
    // The counterweight.
    gun.add(rod([0, 0, 0], [0, 0, 6], 0.45, 0.45, 6), iron).add(ring(1.8, 0.2, PI * 2, 5, 16), brass, { at: [0, 0, 7.1] });
    gun.add(turned([[0, 5.4], [0.7, 5.6], [1.7, 6.6], [1.8, 7.4], [1.2, 8.4], [0.4, 9.2], [0, 10.4]], 12), iron);
    return [body, gun];
  },
  move([, gun], time, charge, light) {
    // Carried upright, levelled at you to fire. The rings light from the breech to the muzzle.
    gun!.rotation.x = (1.3 + sin(time * 0.8) * 0.04) * (1 - Math.min(1, charge * 2.5)) ** 2;
    light.reach.value = 3 + charge * 18;
  },
};

/** A birdcage with a burning bird in it. */
const warden: Design = {
  radius: 8,
  lamp: [0, 0, 0],
  glow: [2.4, 3.8],
  forge(open) {
    const frame = new Kit();
    frame.add(turned([[0, -9], [0.5, -8], [1, -7.2], [4.6, -6.6], [5.8, -6.2], [5.9, -5.4], [5.2, -5], [0, -4.9]], 20), iron, { turn: UP });
    frame.add(turned([[1.5, 6], [1.2, 7], [0.5, 7.6], [0, 7.8]], 12), iron, { turn: UP });
    frame.add(tube([[0, 7.4, 0], [0, 8.6, 0], [1.3, 9.6, 0], [1.2, 11, 0], [-0.2, 11.6, 0], [-1.4, 10.7, 0], [-1.3, 9.6, 0]], 0.38, 0.2, 6, 14), iron);
    const bird = [
      { z: -2.2, w: 0.05, h: 0.05, y: 0.9 },
      { z: -1.8, w: 0.4, h: 0.4, y: 0.5 },
      { z: -1.2, w: 0.42, h: 0.42, y: 0.2 },
      { z: -0.1, w: 0.8, h: 0.75 },
      { z: 1.2, w: 0.4, h: 0.35 },
      { z: 3, w: 0.95, h: 0.1, y: 0.2 },
    ];
    frame.add(loft(bird, 8), EMBER, { turn: [PI / 2 - 0.3, 0, 0], scale: 1 + open * 0.2 }).add(ball(5.6 + open * 2), HALO);
    const wing = plate([[0.2, 0.5], [1.3, 1.5], [2.6, 2.2], [3.4, 1.9], [2.9, 1.3], [3.1, 0.7], [2.4, 0.6], [2.3, 0], [1.6, 0.1], [1.2, -0.5], [0.3, -0.7]], 0.16);

    // The bars bulge as the light swells.
    const belly = 5.2 + open * 1.4;
    const bar: V3[] = [[5.2, -5.2, 0], [belly - 0.1 - open * 0.3, -2.6, 0], [belly, 0.4, 0], [belly - 0.3 - open * 0.4, 3, 0], [3.4, 5.3, 0], [2, 6.2, 0], [0.9, 6.6, 0]];
    const cage = new Kit().spin(12, tube(bar, 0.22, 0.2, 5, 13), brass, {}, 'y').add(hoop(5.4, 0.26, -4.8), brass).add(hoop(belly, 0.2, 1), brass);
    return [frame, cage, new Kit().add(wing, EMBER, { turn: UP }), new Kit().add(wing, EMBER, { turn: UP, scale: [-1, 1, 1] })];
  },
  move([, cage, right, left], time) {
    cage!.rotation.y = time * 0.35;
    right!.rotation.y = 0.15 + sin(time * 9) * 0.65;
    left!.rotation.y = -right!.rotation.y;
  },
};

/** A hurricane lamp with a gun under the glass. */
const turret: Design = {
  radius: 6,
  lamp: [0, 0.8, 0],
  glow: [0.9, 3.6],
  muzzles: [[0, -3, -7.4]],
  forge(open) {
    const kit = new Kit();
    // Tank, canopy, glass and flame.
    kit.add(turned([[0, -6], [2, -5.9], [3.6, -5.4], [3.9, -4.4], [3.6, -3.2], [2.6, -2.5], [2.3, -1.9], [0, -1.8]], 18), iron, { turn: UP });
    kit.add(turned([[1.9, 3.2], [2.7, 3.3], [2.6, 3.8], [1.7, 4.4], [1.5, 5.3], [2.3, 5.5], [1.4, 6.3], [0, 6.6]], 18), iron, { turn: UP });
    kit.add(turned([[2, -1.6], [2.7, -0.4], [3, 0.8], [2.6, 2.2], [2, 3.3]], 18), GLASS, { turn: UP });
    const flame = [[0, -1.5], [0.6, -1.35], [1, -0.8], [1.1, -0.2], [0.95, 0.5], [0.62, 1.2], [0.34, 1.9], [0.14, 2.5], [0, 3]] as const;
    kit.add(turned(flame, 16), EMBER, { turn: UP, scale: open ? [1.5, 1.5, 1.3] : 1 }).add(ball(4 + open * 2), HALO, { at: [0, 0.8, 0] });
    // Air pipes, handle, guard wires, brass.
    kit.pair(tube([[1.5, 4.7, 0], [3.8, 4.5, 0], [4.9, 2.6, 0], [4.9, -1.6, 0], [4.5, -3.8, 0], [3.2, -4.7, 0]], 0.46, 0.46, 6, 14), iron);
    kit.add(ring(4.2, 0.18, PI, 5, 28), iron, { at: [0, 4.2, 0], scale: [1, 1.05, 1] });
    kit.spin(4, tube([[2, -1.6, 0], [3.1, 0, 0], [3.2, 1.2, 0], [2.4, 3.3, 0]], 0.13, 0.13, 4, 7), brass, { turn: [0, PI / 4, 0] }, 'y');
    kit.add(hoop(2.3, 0.3, -1.7, 20), brass).add(hoop(3.95, 0.2, -4.4, 20), brass).add(hoop(2.6, 0.2, 3.4, 20), brass);
    kit.add(rod([2, -1.8, 0], [3.4, -1.9, 0], 0.12, 0.12, 5), brass).add(rod([3.3, -1.9, 0], [3.5, -1.9, 0], 0.5, 0.5, 8), brass);
    kit.add(turned([[0.55, -0.4], [0.6, 0.2], [0.35, 0.35], [0, 0.35]], 10), brass, { at: [-2.5, -2.4, 0.9], turn: UP });
    // The gun runs out from under its hood.
    const barrel = [[0, 0.8], [0.6, 0.8], [0.7, 0], [1.15, 0], [0.9, 0.8], [0.8, 3.5], [1.1, 3.8], [1.1, 5.4], [0, 5.6]] as const;
    kit.add(turned(barrel, 12), brass, { at: [0, -3, -6.4 - open] });
    kit.add(ball(0.62, 1), EMBER, { at: [0, -3, -5.5 - open] }).add(ball(1.6 + open * 1.6), HALO, { at: [0, -3, -6.2 - open] });
    kit.add(plate([[-1.9, 0], [-1.5, -3.4], [0, -4.6], [1.5, -3.4], [1.9, 0]], 0.36), iron, { at: [0, -1.7, -2.6], turn: [0.08 + open * 0.25, 0, 0] });
    return [kit.add(chain([[0, -5.8, 0], [0.2, -8.4, 0], [0, -11, 0]], 0.7), iron)];
  },
};

/** A gin trap. The plate faces along the nose. */
const snare: Design = {
  radius: 3.6,
  lamp: [0, 0, -1.4],
  glow: [0.7, 3.2],
  forge(open) {
    const kit = new Kit();
    kit.add(turned([[0, -0.35], [0.9, -0.25], [1.2, 0], [0, 0.2]], 18), EMBER, { at: [0, 0, -0.1] }).add(ball(2.8 + open * 2), HALO, { at: [0, 0, -0.4] });
    kit.add(ring(1.25, 0.18, PI * 2, 6, 20), brass, { at: [0, 0, -0.1] });
    for (const side of [0, PI]) {
      const jaw = (g: THREE.BufferGeometry, metal: THREE.Material): Kit => kit.add(g.rotateX(open ? 0.05 : -0.85).rotateZ(side), metal);
      jaw(ring(3.1, 0.36, PI, 4, 32), iron);
      // Each tooth is steel with a hot tip, and the heat creeps down it.
      const cool = open ? 0.5 : 0.8;
      for (let i = 1; i < 7; i++) {
        for (const [from, to, metal] of [[0, cool, steel], [cool, 1, EMBER]] as const) {
          const tooth = new THREE.CylinderGeometry(0.44 * (1 - to), 0.44 * (1 - from), 1.5 * (to - from), 4, 1, true).scale(1, 1, 0.55);
          jaw(tooth.translate(0, 0.1 + 0.75 * (from + to), 0).rotateX(-0.5).rotateZ(PI).translate(0, 3.1, 0).rotateZ((i / 7 - 0.5) * PI), metal);
        }
      }
    }
    // Hinges, springs, the cross they are bolted to, and a chain to nowhere.
    kit.pair(box(0.8, 1.1, 1.1), iron, { at: [3.2, 0, 0.1] }).pair(rod([3.2, -0.9, -0.1], [3.2, 0.9, -0.1], 0.36, 0.36, 8), brass);
    for (const lean of [-1, 1]) kit.pair(plate([[0, -0.4], [2.3, -0.13], [2.3, 0.13], [0, 0.4]], 0.14), iron, { at: [3.4, 0, 0.1 + lean * 0.4], turn: [PI / 2, lean * 0.18, 0] });
    kit.pair(ring(0.36, 0.16, PI * 2, 5, 10), brass, { at: [5.7, 0, 0.1] });
    for (const [long, wide, turn] of [[3.4, 0.42, 0], [2.7, 0.36, PI / 2]] as const) {
      const half = [[-long, 0], [-long * 0.8, -wide], [-0.9, -wide], [0, -wide * 2], [0.9, -wide], [long * 0.8, -wide]] as const;
      kit.add(plate([...half, ...half.map(([x, z]) => [-x, -z] as const)], 0.35), iron, { at: [0, 0, 0.5], turn: [PI / 2, turn, 0] });
    }
    return [kit.add(chain([[0, 0, 0.6], [0.2, 0.1, 2.4], [0, -0.4, 4.6]], 0.6), iron)];
  },
};

/** The hub of a mill of light: a great lens between two rose windows that turn against each other, and six eyes on the rim. */
const lantern: Design = {
  radius: 12,
  lamp: [0, 0, 0],
  glow: [2, 3.6],
  forge(open) {
    const drum = new Kit();
    drum.add(turned([[8.8, -2], [9.6, -2.4], [10.4, -1.6], [10.4, 1.6], [9.6, 2.4], [8.8, 2], [8.6, 0], [8.8, -2]], 36), iron);
    for (const z of [-2.4, 2.4]) drum.add(ring(9.3, 0.36, PI * 2, 6, 36), brass, { at: [0, 0, z] });
    drum.add(ball(4.2 + open * 0.3, 3), EMBER).add(ball(9.4), HALO);
    // The eyes sit every 60 degrees from +X, each in an iron cup.
    const outward: V3 = [0, PI / 2, 0];
    drum.spin(6, turned([[0, -1.6], [1.2, -1.6], [1.7, -1], [1.9, 0.2], [1.4, 1.1]], 12), iron, { at: [11, 0, 0], turn: outward });
    drum.spin(6, ring(1.55, 0.28, PI * 2, 6, 16), brass, { at: [11.9, 0, 0], turn: outward });
    drum.spin(6, ball(1.45), EMBER, { at: [11.6 + open * 0.3, 0, 0] }).spin(6, ball(3.2 + open * 1.4), HALO, { at: [12, 0, 0] });
    drum.spin(12, new THREE.ConeGeometry(0.5, 1.6, 4).rotateZ(-PI / 2).translate(11, 0, 0), iron, { turn: [0, 0, PI / 12] });
    // Rows of lit windows give away how big it is.
    for (const z of [-0.9, 0.9]) drum.spin(48, nail(0.24), EMBER, { at: [10.4, 0, z], turn: [0, -PI / 2, 0] });

    const rose = (flip: number): Kit => {
      const [face, between] = [{ turn: [0, flip, 0] }, { turn: [0, flip, PI / 6] }] as const;
      const kit = new Kit().add(ring(4.7, 0.34, PI * 2, 6, 28).translate(0, 0, -2.4), iron, face);
      kit.spin(6, tube([[9, 0, -2], [6.6, 0, -4.2], [3.6, 0, -5.6], [0.8, 0, -6.4]], 0.55, 0.32, 6, 8), iron, face);
      for (const bend of [1, -1]) kit.spin(6, tube([[4.6, 0, -2.4], [6, bend * 1.9, -2.2], [7.6, bend * 2.3, -2], [8.9, bend * 1.6, -2]], 0.3, 0.3, 5, 6), iron, between);
      kit.spin(6, ring(1.5, 0.28, PI * 2, 5, 14).translate(7.1, 0, -2), brass, between);
      for (const a of [0.42, 0.8]) kit.add(ring(4.5 * sin(a), 0.22, PI * 2, 5, 22).translate(0, 0, -4.5 * cos(a)), brass, face);
      return kit.add(turned([[0, -10.4], [0.25, -9], [0.8, -8.2], [0.45, -7.6], [1.1, -6.9], [1.2, -6], [0, -5.6]], 10), brass, face);
    };
    return [drum, rose(0), rose(PI)];
  },
  move([, front, back], time) {
    front!.rotation.z = time * 0.2;
    back!.rotation.z = time * -0.2;
  },
};

const DESIGNS: Record<KeeperName, Design> = { mite, shrike, beater, fowler, warden, turret, snare, lantern };

const templates = new Map<KeeperName, THREE.Group>();

function template(name: KeeperName): THREE.Group {
  const made = templates.get(name);
  if (made) return made;
  const build = (open: 0 | 1): THREE.Group[] => DESIGNS[name].forge(open).map((kit) => kit.build());
  const [rest, wound] = [build(0), build(1)];
  rest.forEach((part, i) =>
    (part.children as THREE.Mesh[]).forEach((mesh, j) => {
      const { attributes } = (wound[i]!.children[j] as THREE.Mesh).geometry;
      dress(mesh.geometry);
      mesh.geometry.morphAttributes = { position: [attributes.position!], normal: [attributes.normal!] };
      mesh.updateMorphTargets();
    }),
  );
  const root = new THREE.Group().add(...rest);
  root.name = name;
  templates.set(name, root);
  return root;
}

/** Overshoots a little on the way from 0 to 1, like a sprung trap. */
const spring = (t: number): number => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

export function buildKeeper(name: KeeperName): Keeper {
  const { radius, lamp, glow, muzzles = [], engines = [], move } = DESIGNS[name];
  const { root, flash } = copy(template(name));
  const light: Light = { power: { value: 1 }, time: { value: 0 }, reach: { value: 1000 } };
  const meshes: THREE.Mesh[] = [];
  const own = new Map<THREE.Material, THREE.Material>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    meshes.push(o);
    const material = o.material as THREE.ShaderMaterial | THREE.MeshStandardMaterial;
    if (!own.has(material)) {
      if (material instanceof THREE.ShaderMaterial) {
        const mine = material.clone();
        Object.assign(mine.uniforms, light);
        own.set(material, mine);
      } else {
        shine(material, light, lamp); // Already this copy's own, see `copy`.
        own.set(material, material);
      }
    }
    o.material = own.get(material)!;
  });

  const offset = Math.random() * 100;
  let [last, wound] = [-Infinity, 0];
  return {
    root,
    flash,
    radius,
    muzzles: muzzles.map(vec),
    engines: engines.map(vec),
    pose(time, charge) {
      // Iron has weight: it takes a quarter of a second to open, even when the charge jumps.
      const step = Math.abs(time - last) * 4;
      wound += clamp(charge - wound, -step, step);
      last = time;
      const t = time + offset;
      light.time.value = t;
      light.power.value = lerp(...glow, wound * wound) * (1 + 0.08 * sin(t * 11) * sin(t * 7.3) + 0.05 * sin(t * 23));
      for (const mesh of meshes) mesh.morphTargetInfluences![0] = spring(wound) + 0.03 * sin(t * 2);
      move?.(root.children, t, wound, light);
    },
  };
}
