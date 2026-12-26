import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export type Quality = 'low' | 'medium' | 'high';
/** `lines` is the height of the glow. It does not follow the scene, so glow keeps its size when the resolution drops. */
const QUALITY: Record<Quality, { samples: number; maxPixels: number; lines: number }> = {
  low: { samples: 0, maxPixels: 1280 * 720, lines: 720 },
  medium: { samples: 4, maxPixels: 1920 * 1080, lines: 1080 },
  high: { samples: 4, maxPixels: 2560 * 1440, lines: 1440 },
};
/** The world and the cockpit share one target. Its depth is never read, so it is never copied out. */
const makeTarget = (samples: number): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, resolveDepthBuffer: false });

/**
 * Owns the renderer and the frame: world, then cockpit on top with its own depth range, then bloom,
 * then one final pass for every full-screen effect. The game sets `fx` each frame and calls `render`.
 */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly world = new THREE.Scene();
  readonly cockpit = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(75, 1, 1, 12000);
  /** Shares the world camera's orientation and sits at the origin of the cockpit scene. */
  readonly cockpitCamera = new THREE.PerspectiveCamera(75, 1, 0.01, 30);

  readonly fx = {
    /** 0 to 1. Red edges when hit. */
    hurt: { value: 0 },
    /** 0 to 1. Speed: colour fringes at the edges. */
    rush: { value: 0 },
    /** 0 to 1. Slow motion drains the colour. */
    hush: { value: 0 },
    /** 0 to 1. Whole screen towards white. */
    flash: { value: 0 },
    /** Fade to black. */
    dark: { value: 0 },
    /** Black hole: screen x, y (0 to 1), radius of its edge (fraction of height), strength 0 to 1. */
    lens: { value: new THREE.Vector4(0.5, 0.5, 0.1, 0) },
    /** Shock ring in the same units. */
    ripple: { value: new THREE.Vector4(0.5, 0.5, 0, 0) },
  };

  private readonly bloom: UnrealBloomPass;
  private readonly final: FullScreenQuad;
  private readonly shared = { frame: { value: null as THREE.Texture | null }, aspect: { value: 1 }, seed: { value: 0 } };
  private target = makeTarget(4);
  quality: Quality = 'high';
  private slow = 0;
  private scale = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    // Checking makes the browser wait for every shader. It is only worth it while developing.
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.35, 0, 0.7);
    // Measure brightness on the strongest channel instead of luminance, or violet, blue and ember would never glow.
    const pick = this.bloom.materialHighPassFilter;
    pick.fragmentShader = pick.fragmentShader.replace('luminance( texel.xyz )', 'max( texel.r, max( texel.g, texel.b ) )');
    pick.uniforms.smoothWidth!.value = 0.6;
    // Weights of the five blurs, narrow to wide. The stock ones hang a veil over the whole view.
    this.bloom.compositeMaterial.uniforms.bloomFactors!.value = [1, 0.7, 0.45, 0.16, 0.04];
    this.final = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { ...this.fx, ...this.shared },
        depthTest: false,
        depthWrite: false,
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: /* glsl */ `
          uniform sampler2D frame;
          uniform float hurt, rush, hush, flash, dark, aspect, seed;
          uniform vec4 lens, ripple;
          varying vec2 vUv;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
          // The ACES curve on the strongest channel only. Plain ACES bends ember towards gold and violet towards
          // pink as they get brighter, and colour is how a pilot tells danger from treasure.
          vec3 tone(vec3 c) {
            float p = max(max(c.r, max(c.g, c.b)), 1e-5), x = p / 0.6;
            float q = clamp((x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081), 0.0, 1.0);
            return mix(c * (q / p), vec3(q), 1.0 - 1.0 / (0.06 * max(p - q, 0.0) + 1.0));
          }
          void main() {
            vec2 uv = vUv;
            vec2 sq = vec2(aspect, 1.0);
            // How far out from the hole this pixel is, where 1 is its edge.
            float out1 = 99.0;
            if (lens.w > 0.0) {
              vec2 d = (uv - lens.xy) * sq;
              float r = max(length(d), 1e-4);
              out1 = r / lens.z;
              uv -= d / r / sq * lens.w * 2.0 * lens.z / out1 * (1.0 - smoothstep(1.0, 4.5, out1));
            }
            if (ripple.w > 0.0) {
              vec2 d = (uv - ripple.xy) * sq;
              float r = max(length(d), 1e-4);
              float band = (r - ripple.z) / 0.05;
              uv -= d / r / sq * ripple.w * exp(-band * band);
            }
            uv = clamp(uv, 0.002, 0.998);
            vec2 out2 = uv - 0.5;
            float edge = dot(out2 * sq, out2 * sq) / (0.25 * (1.0 + aspect * aspect));
            vec2 fringe = out2 * edge * (0.002 + rush * 0.012 + hurt * 0.01 + hush * 0.008);
            vec3 c = vec3(texture2D(frame, uv + fringe).r, texture2D(frame, uv).g, texture2D(frame, uv - fringe).b);
            // Further in, the bend would show the far side the wrong way round. No light leaves the hole.
            c *= smoothstep(1.3, 1.4, out1 / max(sqrt(lens.w), 0.01));
            float grey = dot(c, vec3(0.3, 0.59, 0.11));
            c = mix(c, mix(vec3(grey), vec3(0.55, 0.85, 1.25) * grey, 0.8) + max(c - 1.0, 0.0), hush * 0.72);
            c *= 1.0 - edge * 0.42;
            c = mix(c, vec3(0.8, 0.05, 0.02), hurt * smoothstep(0.35, 1.1, edge) * 0.6);
            c += flash * vec3(2.6, 2.7, 3.0);
            c *= 1.0 - dark;
            gl_FragColor = vec4(tone(c), 1.0);
            #include <colorspace_fragment>
            gl_FragColor.rgb += (hash(gl_FragCoord.xy + 0.5) - 0.5) / 160.0;
          }`,
      }),
    );
    addEventListener('resize', () => {
      this.resize();
      // Resizing wipes the canvas, and a paused game would leave it black.
      this.render();
    });
    this.setQuality('high');
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    this.scale = 1;
    this.target.dispose();
    this.target = makeTarget(QUALITY[quality].samples);
    this.shared.frame.value = this.target.texture;
    this.resize();
  }

  private resize(): void {
    const [w, h] = [innerWidth, innerHeight];
    const ratio = Math.min(devicePixelRatio, Math.sqrt(QUALITY[this.quality].maxPixels / (w * h)));
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    // Only the scene is rendered smaller when the GPU struggles. The canvas never changes size, so nothing flickers.
    const [tw, th] = [Math.max(1, Math.round(w * ratio * this.scale)), Math.max(1, Math.round(h * ratio * this.scale))];
    this.target.setSize(tw, th);
    const { lines } = QUALITY[this.quality];
    this.bloom.setSize(Math.round((lines * w) / h), lines);
    this.shared.aspect.value = this.camera.aspect = this.cockpitCamera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.cockpitCamera.updateProjectionMatrix();
  }

  /** Lowers the scene resolution after a sustained stretch below 50 fps. `ms` is the real time since the last frame. */
  watchSpeed(ms: number): void {
    if (ms > 250) return;
    this.slow = Math.max(0, this.slow + (ms > 20 ? 1 : -1));
    if (this.slow < 90 || this.scale < 0.55) return;
    this.slow = 0;
    this.scale *= 0.85;
    this.resize();
  }

  render(): void {
    const r = this.renderer;
    this.cockpitCamera.quaternion.copy(this.camera.quaternion);
    if (this.cockpitCamera.fov !== this.camera.fov) {
      this.cockpitCamera.fov = this.camera.fov;
      this.cockpitCamera.updateProjectionMatrix();
    }
    this.shared.seed.value = Math.random() * 10;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(this.world, this.camera);
    r.clearDepth();
    r.render(this.cockpit, this.cockpitCamera);
    this.bloom.render(r, this.target, this.target, 0, false);
    r.setRenderTarget(null);
    this.final.render(r);
  }

  /** Projects a world point to screen fractions (0 to 1, y up). Returns false when it is behind the camera. */
  project(point: THREE.Vector3, out: THREE.Vector3): boolean {
    out.copy(point).applyMatrix4(this.camera.matrixWorldInverse);
    const front = out.z < -0.1;
    out.applyMatrix4(this.camera.projectionMatrix);
    out.set(out.x * 0.5 + 0.5, out.y * 0.5 + 0.5, out.z);
    return front;
  }
}
