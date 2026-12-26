import * as THREE from 'three';
import { BLUE, hdr, TEAL } from '../art/palette.ts';
import { SECTOR } from '../play/world.ts';

const MOTES = 900;
const BOX = 240;

/** Motes that hang in space around the ship and stretch as it moves. Without them there is no sense of speed. */
export class Dust {
  readonly mesh: THREE.LineSegments;
  private readonly uniforms = { eye: { value: new THREE.Vector3() }, streak: { value: new THREE.Vector3() }, tint: { value: new THREE.Color(0.5, 0.56, 0.66) } };

  constructor() {
    const base = new Float32Array(MOTES * 6);
    const end = new Float32Array(MOTES * 2);
    for (let i = 0; i < MOTES; i++) {
      const p = [Math.random() * BOX, Math.random() * BOX, Math.random() * BOX];
      base.set([...p, ...p], i * 6);
      end[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(base, 3));
    g.setAttribute('end', new THREE.BufferAttribute(end, 1));
    this.mesh = new THREE.LineSegments(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute float end;
          uniform vec3 eye, streak;
          varying float vFade;
          void main() {
            // Each mote belongs to a lattice of boxes: always show the copy nearest the ship.
            vec3 p = mod(position - eye, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};
            float d = length(p);
            vFade = (1.0 - smoothstep(${(BOX * 0.25).toFixed(1)}, ${(BOX * 0.5).toFixed(1)}, d)) * smoothstep(3.0, 14.0, d) * (1.0 - end * 0.85);
            gl_Position = projectionMatrix * viewMatrix * vec4(eye + p - streak * end, 1.0);
          }`,
        fragmentShader: 'uniform vec3 tint; varying float vFade; void main() { gl_FragColor = vec4(tint * vFade, 1.0); }',
      }),
    );
    this.mesh.frustumCulled = false;
  }

  update(eye: THREE.Vector3, velocity: THREE.Vector3): void {
    this.uniforms.eye.value.copy(eye);
    // A resting mote is a dot, never nothing.
    this.uniforms.streak.value.copy(velocity).multiplyScalar(0.022).addScalar(0.12);
  }
}

/** The edge of the sector. Invisible until you come near, so it is never a surprise and never in the way. */
export class Wall {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { eye: { value: new THREE.Vector3() }, time: { value: 0 }, near: { value: hdr(TEAL, 1.5) }, far: { value: hdr(BLUE, 0.8) } };

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(SECTOR + 14, 24),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: 'varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform vec3 eye, near, far;
          uniform float time;
          varying vec3 p;
          float hex(vec2 q) {
            q = abs(q);
            return max(dot(q, vec2(0.5, 0.8660254)), q.x);
          }
          void main() {
            float d = distance(p, eye);
            float show = 1.0 - smoothstep(30.0, 190.0, d);
            if (show <= 0.0) discard;
            vec3 n = normalize(p);
            vec2 q = vec2(atan(n.z, n.x) * 42.0, asin(n.y) * 42.0 / 1.0);
            vec2 s = vec2(1.0, 1.7320508);
            vec2 a = mod(q, s) - s * 0.5, b = mod(q - s * 0.5, s) - s * 0.5;
            float h = hex(dot(a, a) < dot(b, b) ? a : b);
            float line = smoothstep(0.42, 0.49, h);
            float wave = 0.6 + 0.4 * sin(d * 0.12 - time * 4.0);
            gl_FragColor = vec4(mix(far, near, show) * (line * wave + 0.05) * show, 1.0);
          }`,
      }),
    );
  }

  update(eye: THREE.Vector3, time: number): void {
    this.uniforms.eye.value.copy(eye);
    this.uniforms.time.value = time;
  }
}
