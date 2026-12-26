import * as THREE from 'three';

const CAPACITY = 12000;
const STRIDE = 20;

/** What a particle looks like. Define these once as constants and reuse them. */
export interface Puff {
  /** 'glow' soft dot, 'spark' streak along its motion, 'fire' burning billow that turns to smoke, 'ring' expanding shock ring, 'glint' four-pointed star. */
  kind: 'glow' | 'spark' | 'fire' | 'ring' | 'glint';
  color: THREE.Color;
  life: number;
  /** Diameter in metres at birth and at death. */
  size: number;
  end?: number;
  /** Higher slows it down sooner. */
  drag?: number;
  /** Seconds of motion a spark's streak covers. */
  stretch?: number;
  /** 0 adds light, 1 blocks it. Smoke needs some. */
  opacity?: number;
}

const KINDS = { glow: 0, spark: 1, fire: 2, ring: 3, glint: 4 };

/** One pool of particles animated entirely on the GPU. The CPU only writes each particle once, at birth. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private readonly buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(CAPACITY * STRIDE), STRIDE);
  private readonly time = { value: 0 };
  private next = 0;

  constructor() {
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = CAPACITY;
    ['birth', 'motion', 'tint', 'shape', 'extra'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    // Dead until written: a birth time in the far past.
    for (let i = 0; i < CAPACITY; i++) this.buffer.array[i * STRIDE + 3] = -1e4;

    const material = new THREE.ShaderMaterial({
      uniforms: { time: this.time },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      // Premultiplied: alpha 0 adds light, alpha 1 covers what is behind.
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: /* glsl */ `
        attribute vec4 birth;   // position, time
        attribute vec4 motion;  // velocity, life
        attribute vec4 tint;    // colour, opacity
        attribute vec4 shape;   // start size, end size, drag, stretch
        attribute vec4 extra;   // kind, angle, spin, seed
        uniform float time;
        varying vec2 vUv;
        varying vec4 vTint;
        varying vec3 vInfo;     // kind, age 0..1, seed
        void main() {
          float t = time - birth.w;
          float age = t / motion.w;
          if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float slow = shape.z > 0.0 ? (1.0 - exp(-shape.z * t)) / shape.z : t;
          vec4 mv = viewMatrix * vec4(birth.xyz + motion.xyz * slow, 1.0);
          float grow = 1.0 - (1.0 - age) * (1.0 - age);
          float size = mix(shape.x, shape.y, grow) * 0.5;
          vec2 corner = position.xy;
          if (extra.x == 1.0) {
            vec3 v = mat3(viewMatrix) * motion.xyz * exp(-shape.z * t);
            vec3 across = cross(v, mv.xyz);
            across = length(across) > 1e-5 ? normalize(across) : vec3(0.0, 1.0, 0.0);
            float thin = min(max(size, -mv.z * 0.0009), -mv.z * 0.006);
            mv.xyz += v * shape.w * (corner.x * 0.5 - 0.5) + across * corner.y * thin;
          } else {
            float a = extra.y + extra.z * t;
            mv.xy += mat2(cos(a), sin(a), -sin(a), cos(a)) * corner * size;
          }
          vUv = corner;
          // A billow that would fill the view thins out instead of blinding the pilot.
          float reach = size / max(0.1, -mv.z);
          vTint = tint * (extra.x == 1.0 ? 1.0 : 1.0 - smoothstep(0.16, 0.75, reach) * 0.95);
          vInfo = vec3(extra.x, age, extra.w);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec4 vTint;
        varying vec3 vInfo;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        void main() {
          float r = length(vUv);
          float age = vInfo.y, fade = 1.0 - age;
          vec3 color = vTint.rgb;
          float a;
          // Thresholds, not equality: interpolation can turn a constant 3.0 into 2.9999998.
          if (vInfo.x < 0.5) {
            a = exp(-r * r * 5.0) * (1.0 - smoothstep(0.6, 1.0, r)) * fade;
          } else if (vInfo.x < 1.5) {
            a = max(0.0, 1.0 - abs(vUv.y)) * smoothstep(-1.0, 0.8, vUv.x) * fade;
          } else if (vInfo.x < 2.5) {
            vec2 p = vUv * 2.2 + vInfo.z * 40.0;
            float n = noise(p) * 0.6 + noise(p * 2.3 + age * 2.0) * 0.4;
            float body = (1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * 0.9)) * (1.0 - smoothstep(0.8, 1.0, r));
            a = body * smoothstep(age * 1.15 - 0.25, age * 1.15 + 0.1, n) * min(1.0, fade * 2.0);
            // Burns white-hot, cools through its own colour, ends as dark smoke.
            float heat = max(0.0, 1.0 - age * 2.4) + (n - 0.5) * 0.5 * fade;
            color = mix(vec3(0.03, 0.028, 0.035), mix(color, color + dot(color, vec3(0.5)), clamp(heat * 1.5 - 0.6, 0.0, 1.0)), clamp(heat * 2.0 + 0.1, 0.0, 1.0));
          } else if (vInfo.x < 3.5) {
            float w = mix(0.16, 0.03, age);
            a = (1.0 - smoothstep(0.0, w, abs(r - (1.0 - w)))) * fade * fade;
          } else {
            vec2 q = abs(vUv);
            vec2 arm = 0.018 / (q + 0.02) * (1.0 - smoothstep(0.0, 0.25, q)) * (1.0 - smoothstep(0.0, 1.0, q.yx));
            a = (arm.x + arm.y) * fade;
          }
          if (a < 0.002) discard;
          gl_FragColor = vec4(color * a, a * vTint.a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  emit(at: THREE.Vector3, velocity: THREE.Vector3, puff: Puff, scale = 1): void {
    const { kind, color, life, size, end = size * 0.2, drag = 0, stretch = 0.05, opacity = 0 } = puff;
    const i = this.next;
    this.next = (i + 1) % CAPACITY;
    const vary = 0.75 + Math.random() * 0.5;
    this.buffer.array.set(
      [
        at.x, at.y, at.z, this.time.value,
        velocity.x, velocity.y, velocity.z, kind === 'ring' ? life : life * vary,
        color.r, color.g, color.b, opacity,
        size * scale, end * scale, drag, stretch,
        KINDS[kind], kind === 'glint' ? 0 : Math.random() * 6.283, kind === 'fire' ? Math.random() * 1.2 - 0.6 : 0, Math.random(),
      ],
      i * STRIDE,
    );
    this.buffer.addUpdateRange(i * STRIDE, STRIDE);
    this.buffer.needsUpdate = true;
  }

  /** Advance to the given time. It runs with the world, so slow motion slows particles too. */
  update(clock: number): void {
    this.time.value = clock;
  }
}
