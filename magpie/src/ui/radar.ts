import * as THREE from 'three';
import { BONE, EMBER, GOLD, hdr, TEAL } from '../art/palette.ts';
import { Lines } from '../fx/lines.ts';

const SIZE = 0.145;
const RANGE = 420;
const BLIPS = 96;

export type BlipKind = 'foe' | 'goal' | 'loot' | 'shot';
const LOOK: Record<BlipKind, { color: THREE.Color; size: number }> = {
  foe: { color: hdr(EMBER, 2.4), size: 0.0045 },
  shot: { color: hdr(EMBER, 1.2), size: 0.0018 },
  loot: { color: hdr(GOLD, 1.6), size: 0.0028 },
  goal: { color: hdr(BONE, 2.2), size: 0.006 },
};
const STALK: Record<BlipKind, THREE.Color> = { foe: hdr(EMBER, 0.7), shot: hdr(EMBER, 0), loot: hdr(GOLD, 0.35), goal: hdr(BONE, 0.8) };

/** A small hologram of the space around the ship. Forward is away from the pilot; stalks show height. */
export class Radar {
  readonly root = new THREE.Group();
  /** Drawn in world orientation, so it lives beside the cockpit rather than inside it. */
  readonly stalks = new Lines();
  private readonly blips: THREE.InstancedMesh;
  private readonly mount: THREE.Object3D;
  private count = 0;

  constructor(mount: THREE.Object3D) {
    this.mount = mount;
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(SIZE * 2.1, SIZE * 2.1).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        forceSinglePass: true,
        blending: THREE.AdditiveBlending,
        uniforms: { tint: { value: hdr(TEAL, 0.5) } },
        vertexShader: 'varying vec2 p; void main() { p = position.xz / ' + SIZE.toFixed(4) + '; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform vec3 tint;
          varying vec2 p;
          float ring(float r, float at) { float w = fwidth(r) * 1.2; return 1.0 - smoothstep(0.0, w, abs(r - at)); }
          void main() {
            float r = length(p);
            if (r > 1.03) discard;
            float a = ring(r, 1.0) + ring(r, 0.5) * 0.45;
            // The wedge ahead matches the view.
            float ahead = smoothstep(0.02, -0.02, abs(p.x) + p.y * 1.15) * (1.0 - r) * 0.5;
            float ticks = ring(p.x, 0.0) * step(0.93, r) + ring(p.y, 0.0) * step(0.93, r);
            gl_FragColor = vec4(tint * (a + ahead + ticks + 0.05 * (1.0 - r)), 1.0);
          }`,
      }),
    );
    this.blips = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), BLIPS);
    this.blips.frustumCulled = false;
    this.blips.setColorAt(0, new THREE.Color());
    const own = new THREE.Mesh(new THREE.ConeGeometry(0.004, 0.014, 4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: hdr(TEAL, 2) }));
    this.root.add(disc, this.blips, own);
    mount.add(this.root);
  }

  private readonly m = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();
  private readonly foot = new THREE.Vector3();

  /** `offset` is the contact's position relative to the ship, already turned into the ship's frame. */
  add(offset: THREE.Vector3, kind: BlipKind): void {
    if (this.count >= BLIPS) return;
    const { color, size } = LOOK[kind];
    // Near contacts spread out, far ones press against the rim instead of vanishing.
    const d = offset.length();
    const v = this.v.copy(offset).multiplyScalar((SIZE * Math.min(1, Math.sqrt(d / RANGE))) / (d || 1));
    v.y *= 0.62;
    this.m.makeScale(size, size, size).setPosition(v);
    this.blips.setMatrixAt(this.count, this.m);
    this.blips.setColorAt(this.count, color);
    this.count++;
    this.foot.set(v.x, 0, v.z);
    this.stalks.segment(this.mount.localToWorld(v), this.mount.localToWorld(this.foot), 0.0007, STALK[kind], 1, 0.3);
  }

  flush(): void {
    this.blips.count = this.count;
    this.blips.instanceMatrix.needsUpdate = true;
    if (this.blips.instanceColor) this.blips.instanceColor.needsUpdate = true;
    this.count = 0;
    this.stalks.flush();
  }
}
