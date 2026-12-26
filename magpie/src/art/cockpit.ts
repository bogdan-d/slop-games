import * as THREE from 'three';
import { clamp, smooth } from '../core/math.ts';
import { box, Kit, ring, rod, tube, turned, type V3 } from './kit.ts';
import { curve, gloss, panel, sheen, Skin, variant, type Surface } from './magpie.ts';
import { BLUE, EMBER, finish, hdr, INK, TEAL, VIOLET } from './palette.ts';

export interface CockpitState {
  /** 0 stopped, 1 cruise, about 2.7 at full boost. */
  speed: number;
  /** 0 to 1 while boosting. */
  boost: number;
  /** 0 to 1, rail charging. */
  charge: number;
  /** 0 to 1. */
  energy: number;
  /** 0 to 1, spikes on damage and decays. */
  hurt: number;
  /** 0 to 1 while the gravity tether holds something. */
  talon: number;
}

export interface Cockpit {
  /** Origin is the pilot's eye, looking along -Z, metres. */
  root: THREE.Group;
  /** Empty group on the dash for a round hologram 0.30 m wide. Its XZ plane is the disc, +Y points up out of it. */
  radar: THREE.Group;
  /** Left and right gun muzzle in root space, for the current weapon. Follows recoil, swaps and the screen's shape. */
  muzzles: [THREE.Vector3, THREE.Vector3];
  /** Pulse, scatter, arc, rail. Starts the swap animation. */
  setWeapon(index: 0 | 1 | 2 | 3): void;
  /** Recoil on the left (0), right (1) or both (2). `kick` is 0 to 1. */
  fire(side: 0 | 1 | 2, kick: number): void;
  update(dt: number, state: CockpitState): void;
}

const { PI } = Math;

// The cockpit is composed as a picture. Positions are screen fractions (-1 to 1) of a 16:9 view at 75 degrees, plus a depth in metres.
const TAN_Y = Math.tan((37.5 * PI) / 180);
const TAN_X = (TAN_Y * 16) / 9;
const view = (x: number, y: number, depth: number): V3 => [x * TAN_X * depth, y * TAN_Y * depth, -depth];

type Bar = (readonly [t: number, x: number, y: number, depth: number, halfWidth: number, halfThick: number, roll: number])[];
/**
 * Dash blades from the radar outwards, then the canopy strut from the bottom up. Right side only.
 * They run on past the edge of the screen, so no end shows when the cockpit sways.
 */
const FAR: Bar = [
  [0, 0.06, -0.86, 1.02, 0.03, 0.012, 0.7],
  [0.3, 0.3, -0.72, 1.02, 0.07, 0.02, 0.8],
  [0.65, 0.6, -0.765, 0.94, 0.07, 0.018, 0.8],
  [1, 1, -0.82, 0.8, 0.06, 0.012, 0.8],
  [1.3, 1.4, -0.86, 0.66, 0.05, 0.012, 0.8],
];
const WHITE: Bar = [
  [0, 0.08, -0.95, 0.9, 0.03, 0.012, 0.7],
  [0.35, 0.3, -0.86, 0.9, 0.05, 0.016, 0.8],
  [1, 0.68, -0.9, 0.84, 0.012, 0.006, 0.8],
];
const NEAR: Bar = [
  [0, 0.05, -1.15, 0.78, 0.1, 0.02, 0.7],
  [0.4, 0.4, -1.06, 0.8, 0.145, 0.025, 0.8],
  [1, 1, -1.07, 0.72, 0.13, 0.02, 0.8],
  [1.3, 1.4, -1.07, 0.62, 0.12, 0.02, 0.8],
];
const STRUT: Bar = [
  [0, 0.985, -0.7, 1.15, 0.016, 0.006, 0.4],
  [0.25, 0.94, -0.3, 1.15, 0.015, 0.006, 0.4],
  [0.5, 0.93, 0.1, 1.1, 0.014, 0.006, 0.4],
  [0.75, 0.955, 0.6, 1, 0.013, 0.006, 0.4],
  [1, 1.04, 1.2, 0.8, 0.013, 0.006, 0.4],
  [1.15, 1.13, 1.6, 0.7, 0.013, 0.006, 0.4],
];
/** A lens-shaped bar along a path, its face turned to the eye and then rolled. `a` crosses the face from 0 (left of travel) to pi. */
function bar(rows: Bar): Surface {
  const path = curve<[number, number, number, number, number, number]>(rows);
  const point = (t: number): THREE.Vector3 => {
    const [x, y, depth] = path(t);
    return new THREE.Vector3(...view(x, y, depth));
  };
  return (t, a) => {
    const [, , , halfWidth, halfThick, roll] = path(t);
    const p = point(t);
    const along = point(t + 1e-3).sub(p).normalize();
    const face = p.clone().negate().normalize();
    const across = new THREE.Vector3().crossVectors(face, along).normalize().applyAxisAngle(along, roll);
    face.crossVectors(along, across);
    return p.addScaledVector(across, Math.cos(a) * halfWidth).addScaledVector(face, Math.sin(a) * halfThick);
  };
}

/** A thin tube laid along a surface. */
const thread = (surface: Surface, a: number, from: number, to: number, radius: number): THREE.BufferGeometry =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({ length: 16 }, (_, i) => surface(from + ((to - from) * i) / 15, a))), 64, radius, 6);

/** Light for threads: it fades out at both ends and carries pulses along as `phase` turns from 0 to 1. */
class VeinMaterial extends THREE.ShaderMaterial {
  readonly color = new THREE.Color();
  readonly phase = { value: 0 };
  readonly flow = { value: 0 };

  constructor() {
    super({
      vertexShader: 'varying float along; void main() { along = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        uniform float phase, flow;
        varying float along;
        void main() {
          float ends = smoothstep(0.0, 0.1, along) * (1.0 - smoothstep(0.6, 1.0, along));
          float pulse = pow(abs(0.5 + 0.5 * cos((along * 2.0 - phase) * 6.2832)), 10.0);
          gl_FragColor = vec4(color * ends * (1.0 + flow * pulse), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.uniforms = { color: { value: this.color }, phase: this.phase, flow: this.flow };
  }
}

const lamp = (): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial();
/** Everything the cockpit is made of. The lamps' colours follow the ship's state. */
const materials = () => ({
  gloss: gloss(hdr(TEAL, 0.35), hdr(BLUE, 0.35), 2.8, { iridescence: 0.7 }),
  film: sheen(120),
  graphite: finish('graphite'),
  // Duller than on the hull: this close to the eye, glints and white panels must not dazzle.
  gold: variant(finish('gold'), { color: new THREE.Color(0xb58a3a), roughness: 0.4 }),
  bone: variant(finish('bone'), { color: new THREE.Color(0xa4adb8), roughness: 0.6 }),
  // Under the HUD's text: dark and quiet under any sun.
  satin: new THREE.MeshStandardMaterial({ color: 0x0c0e14, roughness: 0.62 }),
  // Under the hologram: no reflections at all.
  ink: new THREE.MeshBasicMaterial({ color: INK }),
  vein: new VeinMaterial(),
  feed: lamp(),
  bore: lamp(),
  grip: lamp(),
  charge: lamp(),
  spark: lamp(),
});
type Materials = ReturnType<typeof materials>;

/**
 * Each gun is built along -Z from its breech; `tip` is its muzzle. The eye sees it from behind on its -X side,
 * so that is where the detail goes, and the outline does the rest.
 */
const GUNS: { tip: number; build(kit: Kit, m: Materials): Kit }[] = [
  {
    // Pulse: two slim barrels.
    tip: -0.255,
    build(kit, { gloss, graphite, gold, bone, feed, bore }) {
      kit
        .add(box(0.034, 0.09, 0.08, 0.01), gloss, { at: [0, 0, -0.03] })
        .add(box(0.006, 0.003, 0.07, 0.001), feed, { at: [-0.0162, 0, -0.034] })
        .add(box(0.006, 0.05, 0.02, 0.002), graphite, { at: [0, 0, -0.16] });
      const core = turned([[0.0045, -0.255], [0.01, -0.255], [0.0115, -0.25], [0.0115, -0.236], [0.0075, -0.23], [0.0065, -0.17], [0.0065, -0.06]], 20);
      const sleeve = turned([[0.0066, -0.172], [0.0125, -0.165], [0.0125, -0.15], [0.01, -0.147], [0.0125, -0.144], [0.0125, -0.128], [0.01, -0.125], [0.0125, -0.122], [0.0135, -0.06]], 20);
      for (const s of [1, -1]) {
        kit
          .add(box(0.006, 0.034, 0.066, 0.0025), bone, { at: [-0.0165, s * 0.023, -0.032] })
          .add(core, graphite, { at: [0, s * 0.027, 0] })
          .add(sleeve, gloss, { at: [0, s * 0.027, 0] })
          .add(ring(0.0085, 0.002, PI * 2, 8, 24), bore, { at: [0, s * 0.027, -0.228] })
          .add(ring(0.0132, 0.0016, PI * 2, 8, 24), gold, { at: [0, s * 0.027, -0.168] });
      }
      return kit;
    },
  },
  {
    // Scatter: a fat cluster of short bores.
    tip: -0.135,
    build(kit, { gloss, graphite, gold, bone, feed, bore }) {
      const barrel = turned([[0.0125, -0.115], [0.0125, -0.135], [0.0185, -0.135], [0.0195, -0.127], [0.0168, -0.118], [0.0168, 0]], 20);
      return kit
        .add(barrel, graphite)
        .spin(6, barrel, graphite, { at: [0, 0.038, 0.006] })
        .spin(6, ring(0.0178, 0.0013, PI * 2, 6, 20), bore, { at: [0, 0.038, -0.106] })
        .add(turned([[0.05, -0.078], [0.063, -0.076], [0.066, -0.07], [0.066, -0.03], [0.062, -0.024], [0.057, -0.024]], 48), bone)
        .add(turned([[0.058, -0.026], [0, -0.026]], 48), gloss)
        .add(ring(0.0665, 0.0016, PI * 2, 8, 64), gold, { at: [0, 0, -0.063] })
        .add(ring(0.0665, 0.0014, PI * 2, 8, 64), feed, { at: [0, 0, -0.034] });
    },
  },
  {
    // Arc: a tuning fork around a coil.
    tip: -0.225,
    build(kit, { gloss, graphite, gold, bone, feed, bore, spark }) {
      kit
        .add(box(0.034, 0.06, 0.05, 0.01), gloss, { at: [0, 0, -0.012] })
        .add(box(0.036, 0.066, 0.012, 0.003), bone, { at: [0, 0, -0.034] })
        .add(rod([0, 0, -0.03], [0, 0, -0.13], 0.0105, 0.008), bore)
        .add(tube([[0, 0.044, 0], [0.004, 0.03, 0.007], [-0.005, 0.018, -0.003], [0.005, 0.004, 0.005], [-0.003, -0.012, -0.006], [0.005, -0.027, 0.004], [0, -0.044, 0]], 0.0011, 0.0011, 5), spark, { at: [0, 0, -0.222] });
      for (let i = 0; i < 6; i++) kit.add(ring(0.021 - i * 0.0012, 0.0022, PI * 2, 8, 28), gold, { at: [0, 0, -0.049 - i * 0.0145] });
      for (const s of [1, -1]) {
        kit
          .add(tube([[0, s * 0.012, -0.03], [0, s * 0.04, -0.05], [0, s * 0.05, -0.085], [0, s * 0.05, -0.14], [0, s * 0.045, -0.225]], 0.0105, 0.0055, 12, 40), graphite)
          .add(tube([[-0.006, s * 0.044, -0.09], [-0.005, s * 0.045, -0.14], [-0.003, s * 0.0415, -0.215]], 0.0016, 0.0012, 6), feed)
          .add(new THREE.SphereGeometry(0.0055, 12, 8), bore, { at: [0, s * 0.0445, -0.226] });
      }
      return kit;
    },
  },
  {
    // Rail: two long rails with a gap for the charge.
    tip: -0.262,
    build(kit, { gloss, graphite, gold, bone, feed, charge }) {
      kit.add(box(0.036, 0.1, 0.05, 0.01), gloss, { at: [0, 0, -0.01] }).add(box(0.002, 0.02, 0.26, 0.0005), charge, { at: [0, 0, -0.13] });
      for (const z of [-0.07, -0.135, -0.2]) kit.add(box(0.012, 0.09, 0.016, 0.003), graphite, { at: [0.014, 0, z] });
      for (const s of [1, -1]) {
        kit
          .add(box(0.024, 0.022, 0.25, 0.004), graphite, { at: [0, s * 0.032, -0.137] })
          .add(box(0.005, 0.01, 0.17, 0.002), bone, { at: [-0.0115, s * 0.0365, -0.115] })
          .add(box(0.026, 0.0024, 0.215, 0.0008), feed, { at: [0, s * 0.0242, -0.145] });
        for (const z of [-0.07, -0.135, -0.2]) kit.add(box(0.027, 0.0245, 0.006, 0.002), gold, { at: [0, s * 0.032, z] });
      }
      return kit;
    },
  },
];

/** Blades that fold away to both sides like the ship's own wings seen from behind, and the canopy struts. */
function buildDash({ gloss, film, gold, bone, satin, vein }: Materials): THREE.Group {
  const [far, white, near, strut] = [FAR, WHITE, NEAR, STRUT].map(bar) as [Surface, Surface, Surface, Surface];
  const skin = new Skin();
  // The far blade is lapped plates: swept ends, each lifting a little towards its tip.
  const laps = [0.04, 0.2, 0.36, 0.54, 0.74, 0.96, 1.26];
  for (let i = 1; i < laps.length; i++) {
    const [from, to] = [laps[i - 1]!, laps[i]!];
    const plate: Surface = (t, a) => far(t + 0.035 * Math.cos(a), a).add(new THREE.Vector3(0, (0.005 * (t - from)) / (to - from), 0));
    skin.pair(gloss, panel(plate, { u: [from, to], v: [0, PI * 0.56], n: [70, 8], rim: 0.0035 }));
  }
  return skin
    .pair(film, panel((t, s) => far(t, PI * (0.775 + 0.225 * s)), { u: [0, 1.3], v: [-1, 1], n: [70, 5], rim: 0.003 }))
    .pair(bone, panel(white, { u: [0, 0.8], v: [0, PI * 0.42], n: [60, 6], rim: 0.0025 }), panel(white, { u: [0, 0.8], v: [PI * 0.42, PI], n: [60, 6], rim: 0.0025 }))
    .pair(satin, panel(white, { u: [0.8, 1], v: [0, PI], n: [40, 6], rim: 0.002 }), panel(near, { u: [0, 0.42, 0.7, 1.3], v: [0, PI], n: [50, 12], rim: 0.006 }))
    .pair(gloss, panel(strut, { u: [0, 1.15], v: [0, PI], n: [60, 8], rim: 0.002 }))
    .pair(gold, thread(white, 0.02, 0.02, 0.97, 0.0011))
    .pair(vein, thread(far, PI * 0.97, 0.1, 0.72, 0.0014), thread(strut, 0.25, 0.05, 1, 0.0012))
    .addTo(new THREE.Group());
}

/** The radar's well, inside a collar of lapped plates. Built facing +Z. */
function buildMount({ gloss, graphite, gold, ink, grip }: Materials): THREE.Group {
  const collar = new Skin();
  const plates = 22;
  for (let i = 0; i < plates; i++) {
    const [from, to] = [i, i + 1].map((k) => (k / plates) * PI * 2) as [number, number];
    const plate: Surface = (a, v) => {
      const swept = a + 0.16 * v;
      const r = 0.174 + 0.052 * v;
      return new THREE.Vector3(Math.cos(swept) * r, Math.sin(swept) * r, 0.004 - 0.05 * v ** 1.6 + (0.005 * (a - from)) / (to - from));
    };
    collar.add(gloss, panel(plate, { u: [from, to], v: [0, 1], n: [22, 6], rim: 0.0018 }));
  }
  return collar.addTo(
    new Kit(0.4)
      .add(turned([[0.178, -0.004], [0.176, 0.007], [0.171, 0.0095], [0.163, 0.008], [0.158, 0]], 72), gloss)
      .add(turned([[0.23, -0.062], [0.2, -0.024], [0.17, -0.004]], 72), ink)
      .add(turned([[0.158, 0], [0, -0.008]], 72), ink)
      .add(ring(0.17, 0.0016, PI * 2, 8, 96), gold, { at: [0, 0, 0.0095] })
      .add(ring(0.158, 0.0012, PI * 2, 6, 96), grip, { at: [0, 0, 0.003] })
      .spin(24, box(0.0016, 0.006, 0.0016, 0.0004), graphite, { at: [0, 0.149, 0] })
      .spin(4, box(0.0024, 0.013, 0.002, 0.0006), gold, { at: [0, 0.146, 0] })
      .build(),
  );
}

/** The drum the guns turn on. */
const buildDrum = ({ gloss, graphite, gold }: Materials): THREE.Group =>
  new Kit(0.4)
    .add(turned([[0, 0.002], [0.06, 0.002], [0.066, 0.006], [0.07, 0.014], [0.07, 0.3], [0, 0.3]], 40), graphite)
    .spin(12, box(0.006, 0.01, 0.05, 0.002), gloss, { at: [0, 0.07, 0.04] })
    .add(ring(0.069, 0.0018, PI * 2, 8, 64), gold, { at: [0, 0, 0.012] })
    .build();

/** The cowl over the drum, swept back on the inside like an eyelid. */
function buildCowl({ gloss, bone }: Materials): THREE.Group {
  const cowl: Surface = (a, v) => {
    const front = 0.035 - 0.055 * Math.cos(a - 1.1);
    const r = 0.074 + 0.022 * Math.sin(Math.min(1, v * 2.2) * PI * 0.5);
    return new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, front + v * (0.34 - front));
  };
  return new Skin()
    .add(gloss, panel(cowl, { u: [0, PI * 2], v: [1, 0], n: [10, 14], rim: 0.003 }))
    .add(bone, panel(cowl, { u: [1.3, 2.4], v: [0.62, 0.05], n: [12, 10], rim: 0.0025, lift: 0.002 }))
    .addTo(new THREE.Group());
}

export function buildCockpit(): Cockpit {
  const m = materials();
  const root = new THREE.Group();
  const rig = new THREE.Group();
  const dash = buildDash(m);
  root.add(rig.add(dash));

  const mount = buildMount(m);
  mount.rotation.x = -PI / 2;
  // The hologram's glow on the dash. High enough that its own mirror image misses the lacquer in view.
  const spill = new THREE.PointLight(TEAL, 0.06, 1);
  spill.position.y = 0.18;
  const radar = new THREE.Group();
  const well = new THREE.Group();
  well.position.set(...view(0, -0.79, 0.85));
  well.rotation.x = 0.17;
  rig.add(well.add(mount, spill, radar));

  // One pod is modelled, the other is its mirror image.
  const PIVOT = view(0.955, -0.665, 0.66);
  const [cowl, drumModel, gunModels] = [buildCowl(m), buildDrum(m), GUNS.map((g) => g.build(new Kit(0.25, 0.7), m).build())];
  const pods = [-1, 1].map((sign) => {
    const pod = new THREE.Group();
    pod.position.set(...PIVOT);
    pod.rotation.z = -0.35;
    const drum = drumModel.clone();
    const guns = gunModels.map((g) => g.clone());
    const part = (gun: number, of: THREE.Material): THREE.Object3D => guns[gun]!.children.find((c) => c instanceof THREE.Mesh && c.material === of)!;
    const side = new THREE.Group();
    side.scale.x = sign;
    rig.add(side.add(pod.add(cowl.clone(), drum, ...guns)));
    return { pod, drum, guns, spark: part(2, m.spark), charge: part(3, m.charge), recoil: 0 };
  });

  // The composition holds on every screen: blades and pods follow the sides of the frame, and the rig is squashed in
  // depth by as much as a boost widens the view, which looks exactly like not zooming at all.
  let [stretch, squash] = [1, 1];
  dash.children[0]!.onBeforeRender = (_renderer, _scene, { projectionMatrix: { elements } }) => {
    stretch = ((elements[5]! / elements[0]!) * 9) / 16;
    squash = elements[5]! * TAN_Y;
  };

  const [teal, violet, ember] = [new THREE.Color(TEAL), new THREE.Color(VIOLET), new THREE.Color(EMBER)];
  const muzzles: Cockpit['muzzles'] = [new THREE.Vector3(), new THREE.Vector3()];
  let [shown, wanted, out, turn, time] = [0, 0, 1, 0, 0];

  const cockpit: Cockpit = {
    root,
    radar,
    muzzles,
    setWeapon(index) {
      wanted = index;
    },
    fire(side, kick) {
      pods.forEach((p, i) => {
        if (side === 2 || side === i) p.recoil = Math.min(1, p.recoil + kick);
      });
    },
    update(dt, { speed, boost, charge, energy, hurt, talon }) {
      time += dt;
      rig.scale.z = squash;
      dash.scale.x = stretch;

      // Swap: the old gun slides in, the drum gives a quarter turn, the new gun slides out.
      out = clamp(out + (shown === wanted ? dt / 0.17 : -dt / 0.1), 0, 1);
      if (out === 0 && shown !== wanted) [shown, turn] = [wanted, turn - PI / 2];
      turn *= Math.exp(-dt / 0.045);
      pods.forEach((p, i) => {
        p.recoil *= Math.exp(-dt / 0.08);
        p.pod.position.x = PIVOT[0] * stretch;
        p.pod.position.z = PIVOT[2] + boost * 0.02;
        p.pod.rotation.x = p.recoil * 0.03;
        p.guns.forEach((g, k) => (g.visible = k === shown));
        const gun = p.guns[shown]!;
        gun.rotation.z = p.drum.rotation.z = turn;
        gun.position.z = (1 - smooth(out)) * 0.29 + p.recoil * 0.035;
        root.worldToLocal(gun.localToWorld(muzzles[i]!.set(0, 0, GUNS[shown]!.tip)));
        // Lightning between the prongs: the same crooked line, bent anew 24 times a second.
        const bend = Math.sin(Math.floor(time * 24) * 12.9 + i * 4);
        p.spark.visible = Math.abs(bend) > 0.3;
        p.spark.scale.x = bend * 1.5;
        p.charge.scale.z = Math.max(0.001, charge);
      });

      const heat = Math.max(...pods.map((p) => p.recoil));
      const flicker = 1 - hurt * 0.3 * (1 + Math.sin(time * 70));
      const light = (color: THREE.Color, calm: THREE.Color, strength: number): void => void color.lerpColors(calm, ember, hurt).multiplyScalar(strength * flicker);
      light(m.vein.color, teal, 0.75 + boost * 0.5);
      m.vein.phase.value = (m.vein.phase.value + dt * speed * 0.6) % 1;
      m.vein.flow.value = 1 + boost;
      light(m.feed.color, violet, 0.2 + energy * 0.6);
      light(m.bore.color, teal, 1 + heat * 4);
      light(m.spark.color, violet, 1.5 + energy * 1.5);
      m.charge.color.copy(teal).multiplyScalar(0.9 + charge * 0.9);
      spill.color.lerpColors(teal, violet, talon).lerp(ember, hurt);
      m.grip.color.copy(spill.color).multiplyScalar(0.9 + talon * (0.9 + 0.4 * Math.sin(time * 9)));
    },
  };
  // Settle everything once, so the first frame is already right.
  cockpit.update(0, { speed: 0, boost: 0, charge: 0, energy: 1, hurt: 0, talon: 0 });
  return cockpit;
}
