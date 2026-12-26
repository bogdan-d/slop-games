import * as THREE from 'three';
import { clamp, facing, rand } from '../core/math.ts';
import { type Gate, TUNNEL } from '../play/gates.ts';
import { Kit } from './kit.ts';
import { BLUE, BONE, EMBER, finish, glow, GOLD, hdr, TEAL, VIOLET } from './palette.ts';

const STEP = 5;

/** The feathers on the wall. One material serves every tunnel. */
const plumage = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  uniforms: { time: { value: 0 }, span: { value: 1 }, teal: { value: hdr(TEAL, 1) }, blue: { value: hdr(BLUE, 1) }, violet: { value: hdr(VIOLET, 1) } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vView;
    varying vec3 vNormal;
    void main() {
      vUv = uv;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vView = mv.xyz;
      vNormal = normalMatrix * normal;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `
    uniform float time, span;
    uniform vec3 teal, blue, violet;
    varying vec2 vUv;
    varying vec3 vView;
    varying vec3 vNormal;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    // One layer of overlapping feathers: returns height, edge light and barb pattern.
    vec3 feathers(vec2 p) {
      float row = floor(p.y);
      p.x += mod(row, 2.0) * 0.5;
      vec2 id = vec2(floor(p.x), row);
      vec2 f = vec2(abs(fract(p.x) - 0.5) * 2.0, fract(p.y));
      float tip = f.y + f.x * f.x * 0.55;
      float inside = step(tip, 1.0);
      float barbs = 0.5 + 0.5 * sin((f.y * 44.0 - f.x * 15.0 + hash(id) * 6.0) * 3.14159);
      float quill = 1.0 - smoothstep(0.0, 0.07, f.x);
      float rim = smoothstep(0.82, 1.0, tip) * inside;
      return vec3(mix(0.25, 1.0, tip) * inside + (1.0 - inside) * 0.12, rim + quill * 0.35, barbs);
    }
    void main() {
      float along = vUv.x * span;
      float dist = length(vView);
      vec3 f = feathers(vec2(vUv.y * 20.0, along / 52.0));
      float facingUs = abs(dot(normalize(vNormal), normalize(vView)));
      float hue = noise(vec2(vUv.y * 6.0, along / 160.0)) * 0.7 + facingUs * 1.1 + f.z * 0.12 + sin(along / 260.0) * 0.45 + 0.15;
      vec3 sheen = mix(teal, blue, smoothstep(0.35, 0.8, hue));
      sheen = mix(sheen, violet, smoothstep(0.8, 1.35, hue));
      float detail = 1.0 - smoothstep(60.0, 260.0, dist);
      // What rushes past the edge of the eye stays soft: bright bars at speed are hard on people.
      float beside = smoothstep(14.0, 90.0, dist);
      float body = f.x * (0.045 + 0.05 * mix(0.5, f.z, detail)) + f.y * mix(0.05, 0.24, beside);
      vec3 color = sheen * body;
      float streak = pow(max(noise(vec2(vUv.y * 170.0, along / 130.0 - time * 0.9)), 0.0), 9.0) * mix(0.8, 2.4, beside);
      color += mix(sheen, vec3(1.0), 0.4) * streak;
      float pulse = exp(-pow(abs(fract(along / 620.0 - time * 0.55) * 9.0 - 1.0), 2.0));
      color += sheen * pulse * f.y * 0.9;
      vec3 far = mix(teal, vec3(1.0), 0.55) * 0.75;
      color = mix(color, far, smoothstep(330.0, 1000.0, dist));
      gl_FragColor = vec4(color, 1.0);
    }`,
});

/** A winding tube lined with plumage. Its frames keep the horizon level, so the ride never rolls the player. */
export class Tunnel {
  readonly root = new THREE.Group();
  readonly length: number;
  private readonly points: THREE.Vector3[];
  private readonly headings: THREE.Quaternion[] = [];

  constructor(length: number) {
    this.length = length;
    const knots = [new THREE.Vector3()];
    const run = length + 1200;
    let [yaw, pitch, turn] = [0, 0, 0];
    for (let s = 0; s < run; s += 240) {
      const last = knots[knots.length - 1]!;
      if (s > 300) {
        turn = clamp(turn + rand(-0.3, 0.3), -0.3, 0.3);
        yaw += turn;
        pitch = clamp(pitch + rand(-0.22, 0.22), -0.35, 0.35);
      }
      knots.push(new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(240).add(last));
    }
    const curve = new THREE.CatmullRomCurve3(knots, false, 'centripetal');
    curve.arcLengthDivisions = 3000;
    const count = Math.floor(curve.getLength() / STEP);
    this.points = curve.getSpacedPoints(count);
    for (let i = 0; i < count; i++) this.headings.push(facing(this.points[i + 1]!.clone().sub(this.points[i]!), new THREE.Quaternion()));

    const tube = new THREE.TubeGeometry(curve, Math.floor(count / 2), TUNNEL + 4, 40);
    plumage.uniforms.span!.value = curve.getLength();
    this.root.add(new THREE.Mesh(tube, plumage));
  }

  /** World position of a point in the tunnel: `s` along it, x right and y up from the centre. */
  place(s: number, x: number, y: number, at: THREE.Vector3, heading: THREE.Quaternion): void {
    const k = clamp(s / STEP, 0, this.headings.length - 1.001);
    const i = Math.floor(k);
    heading.copy(this.headings[i]!).slerp(this.headings[Math.min(i + 1, this.headings.length - 1)]!, k - i);
    at.set(x, y, 0).applyQuaternion(heading);
    at.add(offset.lerpVectors(this.points[i]!, this.points[i + 1]!, k - i));
  }

  /** Where a world position is in tunnel terms. `hint` is the last known distance along it. */
  locate(at: THREE.Vector3, hint: number): { s: number; x: number; y: number } {
    let i = Math.round(clamp(hint / STEP, 0, this.headings.length - 1));
    const gap = (k: number): number => this.points[k]!.distanceToSquared(at);
    while (i < this.headings.length - 1 && gap(i + 1) < gap(i)) i++;
    while (i > 0 && gap(i - 1) < gap(i)) i--;
    local.subVectors(at, this.points[i]!).applyQuaternion(inverse.copy(this.headings[i]!).invert());
    return { s: i * STEP - local.z, x: local.x, y: local.y };
  }

  /** Which way the tunnel runs at `s`, as the ship's yaw and pitch. */
  heading(s: number): { yaw: number; pitch: number } {
    const k = clamp(s / STEP, 0, this.headings.length - 1.001);
    const i = Math.floor(k);
    local.set(0, 0, -1).applyQuaternion(inverse.copy(this.headings[i]!).slerp(this.headings[i + 1] ?? this.headings[i]!, k - i));
    return { yaw: Math.atan2(-local.x, -local.z), pitch: Math.asin(local.y) };
  }

  update(time: number): void {
    plumage.uniforms.time!.value = time;
  }

  dispose(): void {
    this.root.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
  }
}
const offset = new THREE.Vector3();
const local = new THREE.Vector3();
const inverse = new THREE.Quaternion();

const arc = (from: number, to: number, r: number): THREE.Vector2[] =>
  Array.from({ length: 33 }, (_, i) => new THREE.Vector2(Math.cos(from + ((to - from) * i) / 32) * r, Math.sin(from + ((to - from) * i) / 32) * r));
const slab = (shape: THREE.Shape, depth: number): THREE.BufferGeometry =>
  new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, -depth / 2);

/** The visible barrier for a gate, matching `solid` in gates.ts. Danger edges burn ember; glass is ringed in gold. */
export function buildGate(gate: Gate): THREE.Group {
  const R = TUNNEL + 5;
  const kit = new Kit(9);
  const arms: THREE.Group[] = [];
  const lamp = glow(EMBER, 3.4);
  if (gate.kind === 'bars') {
    for (let i = 0; i < gate.count; i++) {
      const arm = new Kit(9)
        .add(new THREE.BoxGeometry(R * 2, gate.size * 1.7, 5), finish('iron'))
        .add(new THREE.BoxGeometry(R * 2, gate.size * 0.5, 6.4), finish('brass'))
        .add(new THREE.BoxGeometry(R * 2, 0.45, 5.4), lamp, { at: [0, gate.size, 0] })
        .add(new THREE.BoxGeometry(R * 2, 0.45, 5.4), lamp, { at: [0, -gate.size, 0] })
        .build();
      arm.rotation.z = (i * Math.PI) / gate.count;
      arms.push(arm);
    }
    kit.add(new THREE.CylinderGeometry(gate.size * 1.6, gate.size * 1.9, 9, 12).rotateX(Math.PI / 2), finish('brass'));
  } else if (gate.kind === 'half') {
    const a = Math.acos(clamp(gate.offset / R, -1, 1));
    const cut = Math.sin(a) * R;
    kit
      .add(slab(new THREE.Shape(arc(-a, a, R)), 5), finish('iron'))
      .add(new THREE.BoxGeometry(2.6, cut * 2, 7), finish('brass'), { at: [gate.offset + 1.6, 0, 0] })
      .add(new THREE.BoxGeometry(0.6, cut * 2, 5.4), lamp, { at: [gate.offset, 0, 0] });
  } else if (gate.kind === 'iris') {
    const shape = new THREE.Shape(arc(0, Math.PI * 2, R));
    shape.holes.push(new THREE.Path(arc(0, Math.PI * 2, gate.size).map((p) => p.add(new THREE.Vector2(gate.x, gate.y)))));
    kit
      .add(slab(shape, 4), finish('iron'))
      .add(new THREE.TorusGeometry(gate.size + 1.6, 1.3, 10, 48), finish('brass'), { at: [gate.x, gate.y, 0] })
      .add(new THREE.TorusGeometry(gate.size, 0.4, 8, 64), lamp, { at: [gate.x, gate.y, 2.4] });
  } else {
    kit.add(new THREE.TorusGeometry(TUNNEL - 1, 1.4, 10, 64), finish('gold'));
  }
  const group = kit.build();
  if (arms.length) group.add(...arms);
  if (gate.kind === 'pane') group.add(new THREE.Mesh(new THREE.CircleGeometry(TUNNEL, 48), glass()));
  return group;
}

let glassMaterial: THREE.ShaderMaterial | null = null;
/** Leaded glass: obviously breakable, obviously in the way. */
const glass = (): THREE.ShaderMaterial =>
  (glassMaterial ??= new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    uniforms: { gold: { value: hdr(GOLD, 1.6) }, pale: { value: hdr(BONE, 0.5) } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform vec3 gold, pale;
      varying vec2 vUv;
      void main() {
        float r = length(vUv);
        float a = atan(vUv.y, vUv.x);
        float petals = abs(sin(a * 4.0)) * 0.55 + 0.2;
        float lead = 1.0 - smoothstep(0.008, 0.02, abs(r - petals));
        lead = max(lead, 1.0 - smoothstep(0.008, 0.02, abs(r - 0.86)));
        lead = max(lead, (1.0 - smoothstep(0.0, 0.02, abs(sin(a * 8.0)) * r)) * step(0.75, r));
        float wash = 0.16 + 0.14 * sin(a * 8.0) * step(petals, r) + 0.1 * step(r, petals);
        gl_FragColor = vec4(mix(pale, gold, lead), wash + lead * 0.8);
      }`,
  }));
