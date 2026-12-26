import * as THREE from 'three';

export const INK = 0x050609;
export const BONE = 0xeef3f7;
export const TEAL = 0x2be3c4;
export const BLUE = 0x3a7bff;
export const VIOLET = 0x9a5cff;
export const GOLD = 0xffc531;
export const SILVER = 0xdfe9f2;
export const EMBER = 0xff4b2e;

/** An HDR colour. Channels above 1 bloom. */
export const hdr = (hex: number, strength: number): THREE.Color => new THREE.Color(hex).multiplyScalar(strength);

type HeightFn = (x: number, y: number) => number;

/** Tileable normal map from a height function sampled on a wrapping grid. */
function normalMap(size: number, strength: number, height: HeightFn): THREE.DataTexture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / size);
  const at = (x: number, y: number): number => h[((y + size) % size) * size + ((x + size) % size)]!;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const inv = 127.5 / Math.hypot(dx, dy, 1);
      data.set([127.5 + dx * inv, 127.5 + dy * inv, 127.5 + inv, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** Fine machined seams with a few fasteners: the Magpie's skin. */
function seams(): THREE.DataTexture {
  const cells: [number, number, number, number][] = [];
  let seed = 7;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const split = (x: number, y: number, w: number, h: number, depth: number): void => {
    if (depth === 0 || (depth < 3 && rnd() < 0.25)) return void cells.push([x, y, w, h]);
    const k = 0.3 + rnd() * 0.4;
    if (w > h) {
      split(x, y, w * k, h, depth - 1);
      split(x + w * k, y, w * (1 - k), h, depth - 1);
    } else {
      split(x, y, w, h * k, depth - 1);
      split(x, y + h * k, w, h * (1 - k), depth - 1);
    }
  };
  split(0, 0, 1, 1, 5);
  return normalMap(512, 2.2, (x, y) => {
    const cell = cells.find(([cx, cy, w, h]) => x >= cx && x < cx + w && y >= cy && y < cy + h);
    if (!cell) return 1;
    const [cx, cy, w, h] = cell;
    const edge = Math.min(x - cx, cx + w - x, y - cy, cy + h - y);
    const bolt = Math.hypot(Math.min(x - cx, cx + w - x) - 0.014, Math.min(y - cy, cy + h - y) - 0.014);
    return Math.min(1, edge / 0.004) - (bolt < 0.0045 ? 0.5 : 0);
  });
}

/** Hammer dents: the Keepers' forged iron. */
function dents(): THREE.DataTexture {
  const n = 9;
  let seed = 11;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const centres = Array.from({ length: n * n }, (_, i) => [((i % n) + rnd()) / n, (Math.floor(i / n) + rnd()) / n] as const);
  const wrap = (d: number): number => Math.min(Math.abs(d), 1 - Math.abs(d));
  return normalMap(256, 7, (x, y) => {
    let nearest = 1;
    for (const [cx, cy] of centres) nearest = Math.min(nearest, Math.hypot(wrap(x - cx), wrap(y - cy)));
    return Math.min(1, nearest * n) * 0.5;
  });
}

/**
 * Adds a view-angle glow that runs from `inner` (facing you) to `outer` (edge on).
 * On lacquer it reads as a magpie's wing sheen; on iron it lifts the silhouette off a dark sky.
 */
function withRim<M extends THREE.MeshStandardMaterial>(material: M, inner: THREE.Color, outer: THREE.Color, power: number): M {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.rimInner = { value: inner };
    shader.uniforms.rimOuter = { value: outer };
    shader.uniforms.rimPower = { value: power };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimInner;\nuniform vec3 rimOuter;\nuniform float rimPower;')
      .replace(
        '#include <opaque_fragment>',
        `float rimF = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );
        outgoingLight += mix( rimInner, rimOuter, rimF ) * pow(max(rimF, 0.0), rimPower );
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'rim';
  return material;
}

export type Finish = 'lacquer' | 'bone' | 'graphite' | 'iron' | 'brass' | 'shell' | 'gold' | 'silver';

const once = <K, V>(make: (key: K) => V): ((key: K) => V) => {
  const cache = new Map<K, V>();
  return (key) => cache.get(key) ?? (cache.set(key, make(key)), cache.get(key)!);
};

const texture = once((name: 'seams' | 'dents') => (name === 'seams' ? seams() : dents()));

/** The shared surface materials. Lacquer, bone and graphite are the Magpie's; iron, brass and shell are the Keepers'. */
export const finish = once((name: Finish): THREE.MeshStandardMaterial => {
  switch (name) {
    case 'lacquer':
      return withRim(
        new THREE.MeshPhysicalMaterial({
          color: 0x050507,
          roughness: 0.18,
          // Measured: teal face on, blue at 40 degrees, violet at the edge. A clear coat would wash it out.
          iridescence: 1,
          iridescenceIOR: 2,
          iridescenceThicknessMaximum: 310,
          normalMap: texture('seams'),
          normalScale: new THREE.Vector2(0.35, 0.35),
        }),
        hdr(TEAL, 0.35),
        hdr(VIOLET, 0.6),
        3.2,
      );
    case 'bone':
      return new THREE.MeshStandardMaterial({ color: 0xdfe6ec, roughness: 0.42, metalness: 0.1, normalMap: texture('seams'), normalScale: new THREE.Vector2(0.7, 0.7) });
    case 'graphite':
      return new THREE.MeshStandardMaterial({ color: 0x2b2f37, roughness: 0.48, metalness: 0.85, normalMap: texture('seams') });
    case 'iron':
      return withRim(
        new THREE.MeshStandardMaterial({ color: 0x4a403c, roughness: 0.62, metalness: 0.8, normalMap: texture('dents') }),
        hdr(0x3a0d05, 0.3),
        hdr(EMBER, 0.4),
        4.5,
      );
    case 'brass':
      return new THREE.MeshStandardMaterial({ color: 0xc08a3a, roughness: 0.36, metalness: 1, normalMap: texture('dents'), normalScale: new THREE.Vector2(0.5, 0.5) });
    case 'shell':
      return new THREE.MeshPhysicalMaterial({ color: 0xe6dcc6, roughness: 0.34, clearcoat: 0.8, clearcoatRoughness: 0.2, normalMap: texture('dents'), normalScale: new THREE.Vector2(0.25, 0.25) });
    case 'gold':
      return new THREE.MeshStandardMaterial({ color: 0xffb938, roughness: 0.2, metalness: 1, emissive: 0x4a2a00, emissiveIntensity: 0.8 });
    case 'silver':
      return new THREE.MeshStandardMaterial({ color: 0xe8f0f8, roughness: 0.16, metalness: 1, emissive: 0x1c2630, emissiveIntensity: 0.8 });
  }
});

const glowOf = once((key: string): THREE.MeshBasicMaterial => {
  const [hex, strength] = key.split('/').map(Number) as [number, number];
  return new THREE.MeshBasicMaterial({ color: hdr(hex, strength) });
});

/** Unlit light source. Strength 1.5 to 4 blooms softly, above 6 it burns white in the middle. */
export const glow = (hex: number, strength = 3): THREE.MeshBasicMaterial => glowOf(`${hex}/${strength}`);
