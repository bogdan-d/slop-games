import * as THREE from 'three';

const MAX_POINTS = 6000;

/**
 * Immediate-mode glowing lines: bolts' trails, lightning, beams, tethers, laser fences, aiming lines.
 * Call `line` every frame for everything that should be visible, then `flush` once before rendering.
 */
export class Lines {
  readonly mesh: THREE.Mesh;
  private readonly points = new Float32Array(MAX_POINTS * 2 * 3);
  private readonly tangents = new Float32Array(MAX_POINTS * 2 * 4);
  private readonly colors = new Float32Array(MAX_POINTS * 2 * 4);
  private readonly index = new Uint16Array(MAX_POINTS * 6);
  private readonly attributes: THREE.BufferAttribute[];
  private vertex = 0;
  private corner = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    this.attributes = [
      new THREE.BufferAttribute(this.points, 3),
      new THREE.BufferAttribute(this.tangents, 4),
      new THREE.BufferAttribute(this.colors, 4),
      new THREE.BufferAttribute(this.index, 1),
    ];
    for (const a of this.attributes) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.attributes[0]!);
    g.setAttribute('tangentSide', this.attributes[1]!);
    g.setAttribute('glow', this.attributes[2]!);
    g.setIndex(this.attributes[3]!);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 tangentSide;
        attribute vec4 glow;
        varying vec3 vColor;
        varying float vSide;
        void main() {
          vec4 mv = viewMatrix * vec4(position, 1.0);
          vec3 along = mat3(viewMatrix) * tangentSide.xyz;
          vec3 across = cross(along, mv.xyz);
          float len = length(across);
          across = len > 1e-5 ? across / len : vec3(1.0, 0.0, 0.0);
          // Never thinner than a couple of pixels: dim instead, so distant lines do not shimmer.
          float floorWidth = -mv.z * 0.0017;
          // Nor wider than a few degrees: a beam that starts beside your head must not fill the view.
          float width = min(max(glow.a, floorWidth), max(-mv.z, 0.0) * 0.02);
          mv.xyz += across * tangentSide.w * width;
          vColor = glow.rgb * sqrt(max(min(1.0, glow.a / floorWidth), 0.0));
          vSide = tangentSide.w;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vSide;
        void main() {
          float a = max(0.0, 1.0 - abs(vSide));
          gl_FragColor = vec4(vColor * (a * a * 0.55 + smoothstep(0.62, 1.0, a) * 1.4), 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /**
   * `width` is the half width in metres. `head` and `tail` scale brightness at the first and last point,
   * so a trail can fade out along its length.
   */
  line(path: readonly THREE.Vector3[], width: number, color: THREE.Color, head = 1, tail = 1): void {
    const n = path.length;
    if (n < 2 || this.vertex + n * 2 > MAX_POINTS * 2) return;
    for (let i = 0; i < n; i++) {
      const p = path[i]!;
      const before = path[Math.max(0, i - 1)]!;
      const after = path[Math.min(n - 1, i + 1)]!;
      const f = head + (tail - head) * (i / (n - 1));
      for (const side of [-1, 1]) {
        const v = this.vertex++;
        this.points.set([p.x, p.y, p.z], v * 3);
        this.tangents.set([after.x - before.x, after.y - before.y, after.z - before.z, side], v * 4);
        this.colors.set([color.r * f, color.g * f, color.b * f, width], v * 4);
      }
      if (i > 0) {
        const v = this.vertex;
        this.index.set([v - 4, v - 3, v - 2, v - 3, v - 1, v - 2], this.corner);
        this.corner += 6;
      }
    }
  }

  private readonly ends = [new THREE.Vector3(), new THREE.Vector3()];

  segment(a: THREE.Vector3, b: THREE.Vector3, width: number, color: THREE.Color, head = 1, tail = 1): void {
    this.ends[0]!.copy(a);
    this.ends[1]!.copy(b);
    this.line(this.ends, width, color, head, tail);
  }

  flush(): void {
    const sizes = [this.vertex * 3, this.vertex * 4, this.vertex * 4, this.corner];
    this.attributes.forEach((a, i) => {
      a.clearUpdateRanges();
      a.addUpdateRange(0, sizes[i]!);
      a.needsUpdate = true;
    });
    this.mesh.geometry.setDrawRange(0, this.corner);
    this.mesh.visible = this.corner > 0;
    this.vertex = this.corner = 0;
  }
}
