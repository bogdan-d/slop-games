import * as THREE from 'three';

export type SkyId = 'sorrow' | 'mirth' | 'funeral' | 'birth' | 'heaven' | 'hell' | 'devil';

export interface Sky {
  /** Goes to scene.background. */
  background: THREE.CubeTexture;
  /** PMREM. Goes to scene.environment. */
  environment: THREE.Texture;
  /** Unit vector towards the main light. */
  sunDirection: THREE.Vector3;
  /** For a DirectionalLight of intensity 1: brightness is baked into the colour. */
  sunColor: THREE.Color;
  /** For a HemisphereLight of intensity 1. */
  ambient: { sky: THREE.Color; ground: THREE.Color };
  /** FogExp2 colour that distant rocks fade into. */
  haze: THREE.Color;
  /** Stars and everything that moves. The game keeps it centred on the camera. */
  root: THREE.Group;
  /** Seconds. */
  update(time: number): void;
  /** Frees everything it allocated. */
  dispose(): void;
}

/** A direction given in degrees right of and above the player's first view (-Z). */
const aim = (right: number, up: number): THREE.Vector3 =>
  new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - up), THREE.MathUtils.degToRad(180 - right));

const rgb = (hex: number, strength = 1): THREE.Color => new THREE.Color(hex).multiplyScalar(strength);

const COMMON = /* glsl */ `
  uniform vec3 sun;
  uniform float pixel;  // half the angle that a texel of the cube map covers, in radians
  varying vec3 vRay;

  const float DEG = 0.0174532925, PI = 3.14159265;

  vec3 aim(float right, float up) {
    right *= DEG; up *= DEG;
    return vec3(sin(right) * cos(up), sin(up), -cos(right) * cos(up));
  }

  // Integer hash: identical on every GPU, unlike the usual fract(sin()).
  vec3 hash3(vec3 cell) {
    uvec3 v = uvec3(ivec3(cell)) * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return vec3(v) / 4294967295.0;
  }

  float corner(vec3 cell, vec3 f) { return dot(hash3(cell) * 2.0 - 1.0, f); }

  // Gradient noise, about -0.8 to 0.8.
  float noise(vec3 p) {
    vec3 i = floor(p), f = p - i;
    vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 o = vec2(0.0, 1.0);
    return mix(
      mix(mix(corner(i, f), corner(i + o.yxx, f - o.yxx), u.x), mix(corner(i + o.xyx, f - o.xyx), corner(i + o.yyx, f - o.yyx), u.x), u.y),
      mix(mix(corner(i + o.xxy, f - o.xxy), corner(i + o.yxy, f - o.yxy), u.x), mix(corner(i + o.xyy, f - o.xyy), corner(i + 1.0, f - 1.0), u.x), u.y),
      u.z);
  }

  const mat3 TURN = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);

  float fbm(vec3 p, int octaves) {
    float sum = 0.0, a = 0.5;
    for (int i = 0; i < octaves; i++) {
      sum += a * noise(p);
      p = TURN * p * 2.03 + 17.1;
      a *= 0.5;
    }
    return sum;
  }

  // Thin bright creases, 0 to about 1. Each octave is strongest where the one before it is.
  float ridges(vec3 p, int octaves) {
    float sum = 0.0, a = 0.5, w = 1.0;
    for (int i = 0; i < octaves; i++) {
      float r = 1.0 - abs(noise(p)) * 1.9;
      r = max(r, 0.0); r *= r;
      sum += a * r * w;
      w = min(1.0, r * 1.5);
      p = TURN * p * 2.07 + 9.7;
      a *= 0.5;
    }
    return sum;
  }

  // Round heaps with dark creases between them, 0 to about 0.8.
  float puffs(vec3 p, int octaves) {
    float sum = 0.0, a = 0.6;
    for (int i = 0; i < octaves; i++) {
      sum += a * abs(noise(p)) * 1.6;
      p = TURN * p * 2.1 + 13.3;
      a *= 0.5;
    }
    return sum;
  }

  vec3 warp(vec3 p, float amount, int octaves) {
    return p + amount * vec3(fbm(p, octaves), fbm(p + 31.7, octaves), fbm(p - 57.3, octaves));
  }

  // Winds the sky up around a point, like a finger drawn through wet paint.
  vec3 twirl(vec3 d, vec3 at, float turn, float size) {
    float x = 1.0 - dot(d, at), a = turn * exp(-x / (size * size));
    return d * cos(a) + cross(at, d) * sin(a) + at * dot(at, d) * (1.0 - cos(a));
  }

  float angleTo(vec3 d, vec3 at) { return atan(length(cross(d, at)), dot(d, at)); }

  // A step across the sky towards a light. It shrinks to nothing next to the light and opposite it, where no way leads "towards".
  vec3 lightward(vec3 d, vec3 light) {
    vec3 v = light - d * dot(light, d);
    return v / max(length(v), 0.35);
  }

  // Antialiased step: 1 where x is below the limit. For x in radians on the sky.
  float below(float x, float limit) { return smoothstep(limit + pixel, limit - pixel, x); }

  // Columns: right, up and towards the viewer, for something hanging in the sky at "at".
  mat3 frame(vec3 at) {
    vec3 right = normalize(cross(at, vec3(0.0, 1.0, 0.0)));
    return mat3(right, cross(right, at), -at);
  }

  // Flat map around a direction: x right and y up, in radians.
  vec2 chart(vec3 d, vec3 at) {
    vec2 q = (d * frame(at)).xy;
    return q / max(length(q), 1e-5) * angleTo(d, at);
  }

  mat2 spin(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }

  // Distance along the ray to a unit ball at the origin, or -1 for a miss.
  float ball(vec3 eye, vec3 ray) {
    float b = dot(eye, ray), h = b * b - dot(eye, eye) + 1.0;
    return h < 0.0 ? -1.0 : -b - sqrt(max(h, 0.0));
  }

  // Which way the surface of a unit ball at "middle" faces where the ray meets it, or at the outline if the ray just misses.
  vec3 normalOf(vec3 ray, vec3 middle) {
    float t = ball(-middle, ray);
    return normalize(ray * (t > 0.0 ? t : dot(ray, middle)) - middle);
  }

  // 1 where a point p outside the unit ball stands in its shadow.
  float shadow(vec3 p, vec3 light) {
    float x = dot(p, light);
    return (1.0 - smoothstep(0.97, 1.03, length(p - light * x))) * (1.0 - smoothstep(-0.02, 0.02, x));
  }
`;

const SORROW = /* glsl */ `
  const float MOON = 12.0 * DEG;
  #define AT_MOON aim(25.0, 13.0)

  // The moon is a ball split into cells around these points. The first is the part that held together,
  // the next six have been driven apart, and the last four are the chunk that was torn out.
  const vec3 CELL[11] = vec3[](
    vec3(0.06, -0.06, 0.02),
    vec3(-1.02, 0.12, 0.16), vec3(-0.16, 1.06, 0.12), vec3(-0.70, 0.86, -0.34), vec3(-0.86, -0.20, 0.72), vec3(0.42, 0.90, 0.56), vec3(-0.42, 0.20, 1.02),
    vec3(-0.74, 0.70, 0.34), vec3(-0.42, 0.74, 0.70), vec3(-0.84, 0.36, 0.52), vec3(-0.44, 0.92, 0.18));
  const float PUSH[7] = float[](0.0, 0.42, 0.26, 0.10, 0.07, 0.05, 0.0);

  float moonShape(vec3 p) {
    float rough = 0.09 * fbm(p * 3.1, 4), best = 9.0;
    for (int i = 0; i < 7; i++) {
      vec3 q = p - CELL[i] * PUSH[i];
      float cell = length(q) - 1.0;
      for (int j = 0; j < 11; j++) if (j != i) cell = max(cell, dot(q - 0.5 * (CELL[i] + CELL[j]), normalize(CELL[j] - CELL[i])) + rough + 0.006);
      best = min(best, cell);
    }
    return best;
  }

  // Bowls with raised rims, scattered over three sizes.
  float craters(vec3 p, float scale) {
    p *= scale;
    vec3 cell = floor(p);
    float sum = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 c = cell + vec3(x, y, z), h = hash3(c);
      float size = 0.08 + 0.5 * h.x * h.y * h.z, r = length(p - c - h.zxy) / size;
      sum += size * (min(r * r - 1.0, 0.0) * 0.8 + 0.35 * exp(-9.0 * (r - 1.0) * (r - 1.0)));
    }
    return sum / scale;
  }
  float ground(vec3 p) { return craters(p, 2.7) + craters(p + 9.0, 6.1) + craters(p + 5.0, 13.0) + 0.012 * fbm(p * 9.0, 4); }

  vec4 moon(vec3 d) {
    mat3 f = frame(AT_MOON);
    vec3 ray = d * f, eye = vec3(0.0, 0.0, 1.0 / sin(MOON)), light = normalize(sun * f + vec3(0.0, 0.0, 0.95));
    // A ray that only just misses still counts in part, which keeps the outline smooth.
    float t = eye.z - 1.6, h = 1.0, brush = 9.0, at = t, texel = pixel * eye.z;
    for (int i = 0; i < 90 && h > 0.0006 && t < eye.z + 1.5; i++) {
      h = moonShape(eye + ray * t);
      if (h < brush) { brush = h; at = t; }
      t += h * 0.85;
    }
    if (brush > texel) return vec4(0.0);
    vec3 p = eye + ray * at;
    vec2 e = vec2(0.003, -0.003);
    vec3 n = normalize(e.xyy * moonShape(p + e.xyy) + e.yyx * moonShape(p + e.yyx) + e.yxy * moonShape(p + e.yxy) + e.xxx * moonShape(p + e.xxx));
    float crust = (1.0 - smoothstep(0.0, 0.03, 1.0 - dot(n, normalize(p))));
    vec3 bump = (ground(p + e.xyy) * e.xyy + ground(p + e.yyx) * e.yyx + ground(p + e.yxy) * e.yxy + ground(p + e.xxx) * e.xxx) / (4.0 * e.x * e.x);
    n = normalize(n - (bump - n * dot(bump, n)) * mix(0.25, 0.8, crust));
    float shade = 1.0, s = 0.02;
    for (int i = 0; i < 36 && s < 1.6; i++) {
      h = moonShape(p + n * 0.012 + light * s);
      shade = min(shade, 18.0 * h / s);
      s += clamp(h, 0.02, 0.15);
    }
    float day = max(dot(n, light), 0.0) * clamp(shade, 0.0, 1.0);
    vec3 rock = mix(vec3(0.17, 0.21, 0.28), vec3(0.60, 0.67, 0.74), smoothstep(-0.18, 0.2, fbm(p * 1.6 + 3.0, 5))) * (1.0 + 0.5 * fbm(p * 17.0, 3));
    vec3 inside = vec3(0.09, 0.115, 0.18) * (1.0 + 0.6 * noise(vec3(length(p) * 24.0, p.x * 2.0, p.y * 2.0)) + 0.5 * fbm(p * 9.0, 3));
    vec3 c = mix(inside, rock, crust) * (day * vec3(1.0, 1.12, 1.24) + vec3(0.024, 0.036, 0.066) * (0.7 + 0.5 * n.y) * mix(3.2, 1.0, crust));
    return vec4(c, 1.0 - brush / texel);
  }

  // What is left of the chunk is strung along a circle that leads from the wound over the sun.
  const float ARC = 46.0 * DEG;
  // x runs along the arc in radians: 0 at the top, positive towards the moon. y is the distance outside it.
  vec2 arc(vec3 d) {
    vec3 pole = aim(-8.0, -20.0), side = normalize(cross(pole, vec3(0.0, 1.0, 0.0)));
    return vec2(atan(dot(d, side), dot(d, cross(side, pole))) * sin(ARC), angleTo(d, pole) - ARC);
  }
  float crowd(float x) { return smoothstep(-1.15, 0.40, x) * (1.0 - smoothstep(0.40, 0.52, x)); }

  vec4 rubble(vec2 at, float spacing, float seed) {
    vec2 q = at / spacing, cell = floor(q);
    vec3 light = normalize(vec3(-0.75, 0.25, 0.6));
    vec4 result = vec4(0.0);
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
      vec2 c = cell + vec2(x, y);
      vec3 h = hash3(vec3(c, seed)), k = hash3(vec3(c, seed + 1.0));
      vec2 centre = c + 0.2 + 0.6 * h.xy;
      float full = crowd(centre.x * spacing), drift = centre.y * spacing / mix(0.012, 0.05, full);
      float size = 0.5 * k.x * k.x * mix(0.4, 1.0, full);
      vec2 o = (q - centre) / size;
      if (h.z > full * exp(-drift * drift) || dot(o, o) > 1.7) continue;
      // A convex stone: the part of the view ray that is inside every one of its planes.
      float near = 9.0, far = -9.0;
      vec3 n = vec3(0.0);
      for (int i = 0; i < 11; i++) {
        vec3 plane = normalize(hash3(vec3(c, float(i) + 20.0 + seed)) * 2.0 - 1.0);
        float z = (0.62 + 0.3 * k.z - dot(plane.xy, o)) / plane.z;
        if (plane.z > 0.0) { if (z < near) { near = z; n = plane; } } else far = max(far, z);
      }
      float edge = pixel / (size * spacing);
      vec3 stone = vec3(0.34, 0.39, 0.46) * (0.6 + 0.8 * k.y) * (max(dot(n, light), 0.0) * vec3(1.0, 1.12, 1.24) + vec3(0.03, 0.04, 0.07));
      result = mix(result, vec4(stone, 1.0), smoothstep(-edge, edge * 3.0, near - far));
    }
    return result;
  }

  float cloud(vec3 d) {
    vec3 w = warp(d * vec3(1.6, 3.2, 1.6) + 6.0, 0.7, 3);
    return 1.3 * fbm(w, 4) + 0.55 * puffs(w * 1.7, 5) - 0.02;
  }

  // Rain seen from far away: thin sheets that hang from the clouds and lean with one wind.
  // A sheet looks brightest where it folds and turns edge-on. Returns light and how much sky it hides.
  vec2 rain(vec3 d, float seed, float wide) {
    d.xy *= spin(-0.22);
    vec2 h = normalize(d.xz);
    float up = asin(clamp(d.y, -1.0, 1.0));
    float base = 0.42 + 0.26 * noise(vec3(h * wide * 0.5, seed + 9.0));
    float source = smoothstep(-0.30, 0.12, noise(vec3(h * wide * 0.8, seed + 4.0)));
    float sway = 0.35 * noise(vec3(h * wide * 0.7, seed + up * 0.9));
    float fold = noise(vec3(h * wide * 1.3 + sway, seed + up * 0.3));
    float sheet = 0.30 * exp(-abs(fold) * 13.0) + smoothstep(-0.04, 0.36, fold);
    float streak = noise(vec3(h * wide * 8.0 + sway * 5.0, seed + up * 0.7)) + 0.7 * noise(vec3(h * wide * 21.0 + sway * 9.0, seed + up * 1.1));
    float fall = base - up + 0.16 * streak;
    float hang = smoothstep(-0.05, 0.22, fall) * exp(-max(fall, 0.0) * (1.5 + 1.5 * noise(vec3(h * wide * 2.0, seed + 6.0)))) * smoothstep(-1.2, -0.5, up);
    return vec2(sheet * (1.0 + 0.55 * streak), 0.45 * sheet) * hang * source;
  }

  vec4 sky(vec3 d) {
    float away = angleTo(d, sun), glow = exp(-away * 2.1);
    float up = asin(clamp(d.y, -1.0, 1.0));
    vec3 side = lightward(d, sun);

    vec3 c = mix(vec3(0.0040, 0.0052, 0.0135), vec3(0.0130, 0.0190, 0.0420), smoothstep(-0.8, 0.4, up));
    // A pale strip of clear sky under the clouds, far off.
    float strip = exp(-pow(abs((up - 0.02 + 0.10 * noise(d * 2.5)) / 0.30), 2.0)) * (0.35 + 0.65 * smoothstep(-1.0, 0.8, dot(normalize(d.xz), normalize(sun.xz))));
    float mist = smoothstep(-0.35, 0.5, fbm(d * vec3(1.2, 3.6, 1.2) + 20.0, 4));
    c += vec3(0.048, 0.064, 0.098) * strip * (0.6 + 0.6 * mist) + vec3(0.016, 0.021, 0.040) * mist;
    c += vec3(0.50, 0.60, 0.72) * (0.20 * exp(-away * 9.0) + 0.085 * exp(-away * 2.6));

    vec2 far = rain(d, 17.0, 3.4), near = rain(d, 3.0, 1.9);
    c = c * (1.0 - far.y) + vec3(0.066, 0.070, 0.158) * far.x * (0.80 + 1.6 * glow);
    c = c * (1.0 - near.y) + vec3(0.094, 0.126, 0.186) * near.x * (0.85 + 1.8 * glow);
    c += vec3(7.0, 7.6, 8.2) * below(away, 0.85 * DEG);

    // The clouds it falls from: heavy and dark below, pale where the sun gets through.
    float roof = smoothstep(0.22, 0.58, up + 0.25 * noise(d * 2.0 + 3.0)) * (1.0 - smoothstep(1.05, 1.50, up));
    float n = cloud(d), bank = smoothstep(-0.06, 0.36, n - 0.6 * (1.0 - roof));
    if (bank > 0.0) {
      float lit = clamp(0.32 + 1.3 * (n - cloud(d + side * 0.10)) + 1.5 * (n - cloud(d + side * 0.03)), 0.0, 1.0);
      vec3 heap = vec3(0.017, 0.023, 0.044) + vec3(0.160, 0.205, 0.280) * lit * lit * (0.60 + 2.0 * glow);
      c = mix(c, heap, bank * 0.94);
    }

    float stars = (1.0 - bank) * (1.0 - smoothstep(0.0, 0.9, near.x + far.x)) * (0.25 + 0.75 * smoothstep(-0.2, 0.4, noise(d * 3.0)));
    vec2 at = arc(d);
    float full = crowd(at.x), spread = exp(-pow(max(abs(at.y) / mix(0.012, 0.045, full), 0.0), 1.4));
    float dust = full * smoothstep(0.02, 0.35, full) * spread * (0.7 + 0.8 * fbm(vec3(at * 14.0, 2.0), 4));
    c += vec3(0.085, 0.105, 0.135) * dust;
    stars = max(stars, dust * 1.5);
    if (abs(at.y) < 0.16) {
      vec4 small = rubble(at, 0.020, 3.0), large = rubble(at, 0.052, 8.0);
      small = mix(small, large, large.a);
      c = mix(c, small.rgb, small.a);
      stars *= 1.0 - small.a;
    }
    if (angleTo(d, AT_MOON) < MOON * 1.6) {
      vec4 m = moon(d);
      c = mix(c, m.rgb, m.a);
      stars *= 1.0 - m.a;
    }
    return vec4(c, stars);
  }
`;

const MIRTH = /* glsl */ `
  const float GIANT = 12.5 * DEG;
  #define AT_GIANT aim(-25.0, 12.0)
  const vec3 CREAM = vec3(0.86, 0.70, 0.52), ROSE = vec3(0.80, 0.115, 0.22), TANGERINE = vec3(0.90, 0.29, 0.055);
  const vec3 GOLD = vec3(0.92, 0.52, 0.12), TURQUOISE = vec3(0.05, 0.50, 0.47);

  vec3 sweet(float i) {
    float h = hash3(vec3(i, 3.0, 8.0)).x;
    return h < 0.30 ? CREAM : h < 0.56 ? ROSE : h < 0.76 ? TANGERINE : h < 0.88 ? GOLD : TURQUOISE;
  }

  vec3 stripes(float x) { return mix(sweet(floor(x)), sweet(floor(x) + 1.0), smoothstep(0.40, 0.60, fract(x))); }

  // Colour and opacity of the rings at r planet radii. "blur" is the width of a texel there.
  vec4 ring(float r, float blur) {
    float body = smoothstep(1.34, 1.36 + blur, r) * smoothstep(2.42 + blur, 2.40, r);
    body *= 1.0 - 0.94 * smoothstep(0.035 + blur, 0.02, abs(r - 1.97));
    float fine = noise(vec3(r * 21.0, 0.0, 4.0)) + 0.8 * noise(vec3(r * 57.0, 0.0, 6.0)) * (1.0 - smoothstep(0.006, 0.02, blur));
    vec3 c = mix(stripes(r * 8.0 + 31.0), CREAM, 0.35) * (1.0 + 0.5 * fine);
    return vec4(c, body * clamp(0.80 + 0.5 * fine, 0.12, 1.0));
  }

  void giant(vec3 d, inout vec3 c, inout float stars) {
    mat3 f = frame(AT_GIANT);
    vec3 eye = vec3(0.0, 0.0, 1.0 / sin(GIANT)), ray = d * f, light = sun * f;
    vec3 pole = normalize(vec3(-0.40, 0.90, 0.33));
    float t = ball(eye, ray), away = angleTo(d, AT_GIANT);

    float across = dot(ray, pole), flight = -dot(eye, pole) / across;
    vec3 q = eye + ray * flight;
    float r = length(q);
    vec4 band = ring(r, pixel * eye.z / abs(across)) * step(0.0, flight);
    band.rgb *= (0.62 + 0.38 * abs(dot(light, pole))) * mix(1.0, 0.035, shadow(q, light));
    if (t < 0.0 || flight > t) { c = mix(c, band.rgb, band.a); stars *= 1.0 - band.a; }

    float day = dot(normalize(d - AT_GIANT * dot(d, AT_GIANT)), sun);
    c += vec3(0.80, 0.30, 0.22) * 0.30 * exp(-max(away - GIANT, 0.0) / 0.012) * smoothstep(-0.5, 0.9, day);
    float disc = below(away, GIANT);
    if (disc > 0.0) {
      vec3 n = normalOf(ray, -eye);
      vec3 side = normalize(cross(pole, vec3(0.0, 0.0, 1.0))), ahead = cross(side, pole);
      vec3 m = vec3(dot(n, side), dot(n, pole), dot(n, ahead));          // planet axes: y is the pole
      float lat = asin(m.y);
      vec3 flow = vec3(m.x * 3.0, lat * 9.0, m.z * 3.0);
      float curl = fbm(warp(flow, 0.9, 3), 5);
      // One storm, wound up like a lollipop.
      vec2 eyeOf = vec2(atan(m.x, m.z) - 0.62, (lat - 0.34) * 1.6);
      float core = length(eyeOf), storm = (1.0 - smoothstep(0.24, 0.34, core));
      float x = lat * 7.5 + 0.55 * curl + 40.0;
      vec3 skin = mix(stripes(x), mix(ROSE, CREAM, smoothstep(-0.25, 0.25, sin(2.0 * atan(eyeOf.y, eyeOf.x) + 26.0 * core))), storm);
      skin *= 1.0 + 0.22 * noise(vec3(lat * 46.0 + curl * 2.0, 1.0, 1.0)) + 0.30 * curl;
      float lit = dot(n, light), view = max(n.z, 0.0);
      float slope = dot(light, pole), reach = -dot(n, pole) / slope;
      vec3 shade = n + light * reach;
      float veil = reach > 0.0 ? ring(length(shade), 0.012).a : 0.0;
      float sunlit = smoothstep(-0.10, 0.95, lit) * (1.0 - 0.72 * veil);
      vec3 surface = skin * (sunlit * vec3(1.05, 0.98, 0.90) + vec3(0.070, 0.032, 0.095));
      surface += vec3(1.0, 0.92, 0.80) * 0.16 * pow(max(dot(normalize(light + vec3(0.0, 0.0, 1.0)), n), 0.0), 26.0);
      surface += vec3(0.95, 0.42, 0.30) * pow(abs(1.0 - view), 4.0) * smoothstep(-0.25, 0.7, lit) * 0.55;
      c = mix(c, surface, disc);
      stars *= 1.0 - disc;
    }
    if (t > 0.0 && flight < t) c = mix(c, band.rgb, band.a);
  }

  // Streamers of spun sugar, wound up here and there. Positive inside.
  float plume(vec3 d) {
    d = twirl(d, aim(38.0, -6.0), 3.0, 0.42);
    d = twirl(d, aim(120.0, 14.0), -2.8, 0.50);
    d = twirl(d, aim(-115.0, 2.0), 3.2, 0.48);
    d = twirl(d, aim(178.0, -12.0), -2.6, 0.45);
    d = twirl(d, aim(-20.0, 66.0), 2.4, 0.50);
    d = twirl(d, aim(20.0, -62.0), -2.8, 0.50);
    vec3 w = warp(d * vec3(1.3, 1.9, 1.3) + vec3(4.0, 1.0, 9.0), 0.55, 3);
    return 1.5 * fbm(w, 3) + 0.42 * puffs(w * 2.4 + 5.0, 5) - 0.12;
  }

  vec4 sky(vec3 d) {
    float away = angleTo(d, sun);
    vec3 side = lightward(d, sun);
    float n = plume(d), body = smoothstep(-0.04, 0.34, n), lit = 0.0;
    if (body > 0.0) lit = clamp(0.36 + 1.5 * (n - plume(normalize(d + side * 0.10))) + 1.6 * (n - plume(normalize(d + side * 0.03))), 0.0, 1.0);
    // Each quarter of the sky has its own sweet, so a glance tells you which way you face.
    float drift = 0.5 * fbm(d * 1.6 + 30.0, 3);
    vec4 share = exp(3.4 * vec4(dot(d, aim(28.0, -4.0)) + drift, dot(d, aim(86.0, 12.0)) + drift, dot(d, aim(-98.0, 0.0)) - drift, dot(d, aim(172.0, 8.0)) - drift));
    share /= dot(share, vec4(1.0));
    // Rose, tangerine, turquoise, plum: in shadow, in half light, in full light.
    vec3 dark = mat4x3(vec3(0.050, 0.003, 0.040), vec3(0.070, 0.008, 0.022), vec3(0.002, 0.014, 0.046), vec3(0.022, 0.004, 0.052)) * share;
    vec3 mid = mat4x3(vec3(0.330, 0.018, 0.090), vec3(0.400, 0.055, 0.020), vec3(0.006, 0.130, 0.150), vec3(0.190, 0.014, 0.170)) * share;
    vec3 full = mat4x3(vec3(0.900, 0.230, 0.160), vec3(0.950, 0.420, 0.060), vec3(0.160, 0.560, 0.420), vec3(0.720, 0.140, 0.260)) * share;
    vec3 heap = mix(dark, mid * 0.85, smoothstep(0.08, 0.50, lit));
    heap = mix(heap, full * 0.52, smoothstep(0.45, 1.0, lit));
    // Fainter ribbons further off keep the gaps from going black.
    float ribbon = plume(d.zxy * vec3(1.0, 1.0, -1.0));
    vec3 c = dark * 0.35 + vec3(0.004, 0.0022, 0.010) + mix(dark, mid, 0.35) * 0.42 * smoothstep(-0.15, 0.50, ribbon);
    c = mix(c, heap, body);

    c += vec3(1.0, 0.62, 0.30) * (0.30 * exp(-away * 9.0) + 0.09 * exp(-away * 2.8));
    c += vec3(12.0, 9.0, 5.6) * below(away, 1.3 * DEG);
    float stars = (0.4 + 0.6 * smoothstep(-0.1, 0.5, noise(d * 4.0))) * (1.0 - body);
    if (angleTo(d, AT_GIANT) < GIANT * 2.7) giant(d, c, stars);
    return vec4(c, stars);
  }
`;

const FUNERAL = /* glsl */ `
  const float SHUT = 11.5 * DEG;  // the planet that covers the sun

  // Folds of mourning cloth, heaviest below the horizon. Positive inside.
  float shroud(vec3 d) {
    vec3 w = warp(d * vec3(0.9, 2.2, 0.9) + vec3(5.0, 3.0, 8.0), 0.75, 3);
    float drape = ridges(w * vec3(1.5, 2.6, 1.5) + 3.0, 3) + 0.4 * ridges(w * vec3(3.4, 5.2, 3.4), 2);
    return 1.3 * fbm(w, 4) + 0.42 * drape - 0.17 - 0.75 * d.y - 0.5 * smoothstep(2.6 * SHUT, SHUT, angleTo(d, sun));
  }

  // The same cloth without its detail, for the shadows it throws.
  float shroudBlurred(vec3 d) { return 1.3 * fbm(d * vec3(0.9, 2.2, 0.9) + vec3(5.0, 3.0, 8.0), 3) - 0.04 - 0.75 * d.y; }

  // Light at r planet radii (1 is the limb) and angle a around the dark disc.
  // Only the thin rim goes above 1: more would bloom over the disc and turn it grey.
  vec3 corona(float r, float a) {
    float x = max(r - 1.0, 0.0);
    vec2 u = vec2(cos(a), sin(a));
    float bent = a + 0.10 * noise(vec3(u * 1.7, r * 0.3)) * min(x, 1.0);
    u = vec2(cos(bent), sin(bent));
    float thread = ridges(vec3(u * 8.0, r * 0.16), 3), hair = ridges(vec3(u * 27.0, r * 0.3 + 4.0), 2);
    float weave = 0.22 + 1.2 * thread * thread + 0.8 * hair * thread;
    float light = 0.35 * exp(-x * 10.0) + 0.75 * exp(-x * 4.0) * (0.35 + weave) + 0.21 * exp(-x * 1.5) * weave;
    // Long thin streamers that taper as they leave.
    for (int i = 0; i < 11; i++) {
      vec3 h = hash3(vec3(float(i), 5.0, 2.0));
      float off = abs(mod(a - (float(i) + 0.8 * h.x) * 0.5712 + PI, 2.0 * PI) - PI), far = mix(0.35, 1.4, h.z * h.z);
      float wide = mix(0.05, 0.15, h.y) / (1.0 + 2.6 * x / far) + 0.006;
      light += (0.25 + 0.4 * h.z) * exp(-off * off / (wide * wide)) * exp(-x / far) * smoothstep(0.0, 0.2, x) * (0.4 + weave);
    }
    light = min(light, 0.97);
    return light * mix(vec3(0.58, 0.50, 0.96), vec3(1.0, 0.97, 1.03), smoothstep(0.02, 0.6, light)) + 1.2 * exp(-x * 150.0);
  }

  vec4 sky(vec3 d) {
    float away = angleTo(d, sun), r = away / SHUT;
    vec2 q = chart(d, sun);
    float n = shroud(d), cloth = smoothstep(0.0, 0.26, n), lit = 0.0;
    vec3 side = lightward(d, sun);
    if (cloth > 0.0) lit = clamp(0.26 + 0.9 * (n - shroud(normalize(d + side * 0.10))) + 1.5 * (n - shroud(normalize(d + side * 0.03))), 0.0, 1.0);
    // Shafts: whatever hangs between here and the eclipse takes some of its light.
    float open = 1.0;
    for (int i = 1; i <= 6; i++) open *= 1.0 - 0.26 * smoothstep(0.02, 0.35, shroudBlurred(normalize(mix(d, sun, float(i) / 7.0))));
    float reach = exp(-away * 1.05);

    float dust = smoothstep(-0.25, 0.5, fbm(warp(d * 1.3 + 40.0, 0.8, 3), 4));
    vec3 c = vec3(0.0085, 0.0068, 0.0175) + vec3(0.040, 0.032, 0.078) * reach * open + vec3(0.052, 0.040, 0.088) * dust * dust;
    c += corona(r, atan(q.y, q.x)) * (1.0 - 0.9 * cloth);
    vec3 fold = vec3(0.0100, 0.0078, 0.0190) + vec3(0.200, 0.168, 0.300) * lit * lit * (0.42 + 1.1 * reach) + vec3(0.62, 0.56, 0.74) * pow(max(lit, 0.0), 5.0) * reach * reach;
    c = mix(c, fold, cloth * 0.94);

    // Far behind us a procession carries its lights the other way.
    for (int i = 0; i < 11; i++) {
      float x = float(i), off = angleTo(d, aim(146.0 + 5.2 * x + 1.4 * sin(x * 2.3), 13.0 - 0.09 * (x - 4.0) * (x - 4.0) + 0.8 * sin(x * 1.7)));
      c += vec3(1.0, 0.94, 1.0) * (2.2 * exp(-pow(abs(off / (0.11 * DEG)), 2.0)) + 0.10 * exp(-off / (0.55 * DEG)) + 0.012 * exp(-off / (3.0 * DEG)));
    }

    float stars = (0.10 + 0.25 * smoothstep(0.1, 0.5, noise(d * 3.0))) * (1.0 - cloth) * smoothstep(1.5, 4.0, r);
    float disc = below(away, SHUT);
    c = mix(c, vec3(0.0006, 0.0005, 0.0012), disc);
    return vec4(c, stars * (1.0 - disc));
  }
`;

const BIRTH = /* glsl */ `
  const float EGG = 25.5 * DEG, DISC = 11.0 * DEG;
  #define AT_STAR aim(20.0, 11.0)

  // Columns of dust that grow from below, thin at the neck and round at the head. Positive inside.
  float pillars(vec3 d, float count, float low, float high) {
    float up = asin(clamp(d.y, -1.0, 1.0));
    if (up > high + 0.1) return -1.0;
    vec3 p = d * vec3(5.0, 3.2, 5.0) + count;
    vec2 bend = vec2(fbm(p, 6), fbm(p + 23.0, 4));
    up += 0.10 * bend.y;
    float cell = atan(d.x, -d.z) / (2.0 * PI) * count + 0.60 * bend.x + 0.25 * up, best = -1.0;
    for (int i = -1; i <= 1; i++) {
      float id = floor(cell) + float(i);
      vec3 h = hash3(vec3(mod(id, count), 4.0, count));
      float top = mix(low, high, h.x), x = abs(cell - id - 0.3 - 0.4 * h.y), drop = top - up;
      float neck = mix(0.12, 0.29, h.z) * (0.8 + 0.6 * noise(vec3(up * 7.0, id, 2.0)) + 1.1 * smoothstep(0.15, 0.9, drop)) + 0.10 * exp(-pow(abs((drop - 0.09) / 0.06), 2.0));
      best = max(best, neck * sqrt(max(drop / 0.13, 0.0)) - x);
    }
    return best;
  }

  // The young star's disc: gold rings with dark gaps, seen almost from the side. rgb is light, a is dust.
  vec4 cradle(vec3 d, out float jets) {
    mat3 f = frame(AT_STAR);
    vec3 eye = vec3(0.0, 0.0, 1.0 / sin(DISC)), ray = d * f, axis = normalize(vec3(-0.42, 0.86, 0.29));
    // Closest approach of the ray to the axis gives the jets.
    vec3 m = cross(ray, axis);
    float gap = abs(dot(eye, m)) / length(m);
    float along = dot(eye + ray * dot(-eye, ray), axis);
    float far = abs(along), knots = 0.55 + 0.9 * smoothstep(0.0, 0.5, noise(vec3(along * 2.6 - 0.4 * sign(along), 1.0, sign(along))));
    float wide = 0.020 + 0.016 * far;
    jets = (exp(-gap * gap / (wide * wide)) * 1.7 + 0.10 * exp(-gap / 0.11)) * knots * (1.0 - smoothstep(1.2, 3.0, far)) * smoothstep(0.02, 0.25, far) / (0.6 + far);

    float t = -dot(eye, axis) / dot(ray, axis);
    if (t < 0.0) return vec4(0.0);
    vec3 p = eye + ray * t;
    float r = length(p);
    vec3 x = normalize(cross(axis, vec3(0.0, 0.0, 1.0)));
    float a = atan(dot(p, cross(axis, x)), dot(p, x));
    float swirl = noise(vec3(cos(a + r * 5.0), sin(a + r * 5.0), r * 7.0)) * 0.5 + noise(vec3(cos(a) * 2.0, sin(a) * 2.0, r * 24.0)) * 0.5;
    float body = (1.0 - smoothstep(0.72, 1.0, r + 0.10 * swirl)) * smoothstep(0.045, 0.10, r);
    float gaps = 1.0 - 0.75 * exp(-pow(abs((r - 0.34) / 0.022), 2.0)) - 0.65 * exp(-pow(abs((r - 0.56) / 0.030), 2.0)) - 0.5 * exp(-pow(abs((r - 0.76) / 0.026), 2.0));
    vec3 heat = mix(vec3(1.0, 0.86, 0.60), vec3(0.95, 0.46, 0.10), smoothstep(0.05, 0.45, r));
    heat = mix(heat, vec3(0.34, 0.20, 0.05), smoothstep(0.4, 1.0, r));
    float light = 0.10 / (r * r + 0.030) * (1.0 + 0.7 * swirl) * gaps;
    return vec4(heat * light, 0.9) * body;
  }

  vec4 sky(vec3 d) {
    float away = angleTo(d, AT_STAR);
    vec2 q = spin(0.24) * chart(d, aim(19.0, 8.0)) / EGG;
    vec2 k = vec2(q.x / (0.80 - 0.16 * q.y), q.y);
    float e = length(k) + 0.16 * fbm(vec3(q * 1.7, 3.0), 4);
    float z = sqrt(max(1.0 - e * e, 0.0)), inside = (1.0 - smoothstep(0.95, 1.02, e)), outside = max(e - 1.0, 0.0);
    // The shell is a real surface held up to a lamp: threads on its far side, dark patches on its near side.
    float cover = 0.0, vein = 0.0, thread = 0.0;
    if (e < 1.5) {
      vec3 front = warp(vec3(k, z) * 1.7, 0.7, 4), back = warp(vec3(k, -z) * 1.7 + 11.0, 0.5, 3);
      cover = smoothstep(-0.12, 0.42, fbm(front, 5));
      vein = ridges(front * 1.5 + 3.0, 4);
      thread = ridges(back * 1.6, 4);
    }
    float lamp = 1.0 / (1.0 + 16.0 * away * away);

    float mist = smoothstep(-0.3, 0.5, fbm(warp(d * vec3(1.3, 1.9, 1.3) + 50.0, 0.9, 3), 4));
    vec3 c = vec3(0.0035, 0.0078, 0.0052) + vec3(0.032, 0.056, 0.018) * mist * mist + vec3(0.034, 0.044, 0.009) * mist * exp(-away * 0.9);
    c += vec3(0.05, 0.12, 0.030) * exp(-outside * 3.4) * (1.0 - inside) * (0.4 + mist);
    c += vec3(0.42, 0.62, 0.12) * exp(-outside / 0.045) * (1.0 - inside) * (0.35 + vein);

    vec3 yolk = mix(vec3(0.10, 0.125, 0.018), vec3(0.72, 0.42, 0.085), smoothstep(0.03, 0.75, lamp)) * (0.10 + 0.80 * lamp);
    yolk += vec3(0.62, 0.50, 0.10) * thread * thread * (0.10 + 0.55 * lamp);
    yolk *= mix(1.0, 0.20, cover * smoothstep(0.02, 0.35, away));
    yolk += vec3(0.50, 0.52, 0.10) * vein * vein * (0.06 + 0.42 * lamp) * (0.4 + cover);
    yolk += vec3(0.34, 0.48, 0.09) * 0.16 / (0.10 + z * z) * (0.25 + vein);
    c = mix(c, yolk * 0.78, inside);

    float jets;
    vec4 disc = cradle(d, jets);
    c += vec3(0.95, 1.0, 0.72) * jets * inside;
    c = c * (1.0 - disc.a * 0.85) + disc.rgb;
    c += vec3(1.0, 0.88, 0.62) * (9.0 * exp(-pow(abs(away / (0.8 * DEG)), 2.0)) + 0.30 * exp(-away / (1.6 * DEG)));

    // Two ranks of pillars: the far one half lost in the mist, the near one dark with burning edges.
    vec3 up = lightward(d, AT_STAR), veil = c * 0.05 + vec3(0.010, 0.022, 0.010) * (0.5 + mist);
    float warm = exp(-away * 1.9), sunk = (1.0 - smoothstep(-0.75, 0.05, d.y));
    float n = pillars(d, 23.0, -0.50, 0.24), solid = smoothstep(0.0, 0.05, n);
    float edge = clamp((n - pillars(normalize(d + up * 0.022), 23.0, -0.50, 0.24)) * 5.0, 0.0, 1.0) * (1.0 - smoothstep(0.0, 0.20, n));
    c = mix(c, veil + vec3(0.15, 0.15, 0.035) * edge * (0.12 + warm), solid * 0.95);
    float stop = solid;
    n = pillars(d, 13.0, -0.62, 0.42); solid = smoothstep(0.0, 0.035, n);
    edge = clamp((n - pillars(normalize(d + up * 0.018), 13.0, -0.62, 0.42)) * 7.0, 0.0, 1.0) * (1.0 - smoothstep(0.0, 0.13, n));
    float side = clamp((n - pillars(normalize(d + up * 0.07), 13.0, -0.62, 0.42)) * 2.2, 0.0, 1.0);
    vec3 dust = vec3(0.0030, 0.0046, 0.0030) + vec3(0.034, 0.030, 0.0090) * side * (0.55 + 1.8 * warm) + vec3(0.52, 0.41, 0.085) * edge * (0.13 + 0.80 * warm);
    c = mix(c, mix(dust, veil * 0.8, sunk), solid * 0.97);
    solid = max(stop, solid);

    float stars = (0.45 * (1.0 - mist) + 0.25) * (1.0 - inside) * (1.0 - solid);
    return vec4(c, stars);
  }
`;

const HEAVEN = /* glsl */ `
  const float GIANT = 27.0 * DEG;
  #define AT_GIANT aim(26.0, 8.0)
  // We float a little above the plane of the rings, which passes through the middle of the planet.
  const vec3 AXIS = vec3(-0.2257, 0.9644, 0.1377);

  // Deep azure overhead, milk-white along the plane of the rings.
  vec3 air(vec3 d) {
    float high = dot(d, AXIS);
    vec3 c = mix(vec3(0.270, 0.345, 0.430), vec3(0.095, 0.185, 0.330), smoothstep(-0.02, 0.42, high));
    c = mix(c, vec3(0.026, 0.078, 0.205), smoothstep(0.35, 1.0, high));
    return mix(c, vec3(0.070, 0.130, 0.225), (1.0 - smoothstep(-0.5, 0.0, high)));
  }

  float bank(vec3 d) {
    vec3 w = warp(d * vec3(1.3, 2.3, 1.3) + 8.0, 0.8, 3);
    return fbm(w, 4) + 0.55 * puffs(w * 1.5, 4) - 0.22;
  }

  // Brightness and opacity of the rings r planet radii out. Detail finer than "blur" is left out.
  vec2 band(float r, float blur) {
    float sum = 0.0, a = 0.5, f = 3.7;
    for (int i = 0; i < 7; i++) {
      sum += a * noise(vec3(r * f, float(i) * 7.0, 1.0)) * (1.0 - smoothstep(0.15, 0.5, blur * f));
      a *= 0.78; f *= 2.13;
    }
    float body = smoothstep(1.24, 1.27, r) * (1.0 - smoothstep(3.55, 3.70, r));
    body *= 1.0 - 0.92 * smoothstep(0.040 + blur, 0.028, abs(r - 1.93)) - 0.75 * smoothstep(0.022 + blur, 0.012, abs(r - 2.72));
    return vec2(0.55 + 0.75 * sum, clamp(0.90 + 1.1 * min(sum, 0.0), 0.05, 0.97) * body);
  }

  // A small far moon, half sunk in the haze.
  void moon(vec3 d, vec3 at, float size, vec3 haze, inout vec3 c) {
    float off = angleTo(d, at);
    if (off > size * 1.2) return;
    vec3 n = normalOf(d, at / sin(size));
    vec3 dust = vec3(0.70, 0.66, 0.60) * (0.85 + 0.7 * fbm(n * 2.6 + at * 9.0, 4));
    c = mix(c, mix(haze * 0.80, dust, 0.12 + 0.80 * smoothstep(-0.08, 0.85, dot(n, sun))), below(off, size));
  }

  vec4 sky(vec3 d) {
    float away = angleTo(d, sun), high = dot(d, AXIS);
    vec3 middle = AT_GIANT / sin(GIANT), side = lightward(d, sun);
    vec3 haze = air(d) + vec3(0.34, 0.245, 0.125) * (0.55 * exp(-away * 1.7) + 0.5 * exp(-away * 6.0)), c = haze;

    moon(d, aim(-23.0, 17.0), 2.3 * DEG, haze, c);
    moon(d, aim(-9.0, 26.0), 0.9 * DEG, haze, c);
    moon(d, aim(163.0, 21.0), 4.2 * DEG, haze, c);

    // Banks of bright vapour, lit from the sun's side.
    float n = bank(d), cloud = smoothstep(-0.02, 0.50, n) * smoothstep(-0.02, 0.20, high) * (1.0 - smoothstep(0.45, 1.0, high));
    if (cloud > 0.0) {
      float puff = clamp(0.40 + 1.1 * (n - bank(normalize(d + side * 0.12))) + 1.0 * (n - bank(normalize(d + side * 0.04))), 0.0, 1.0);
      c = mix(c, mix(haze * vec3(0.92, 0.95, 1.02), haze * 1.25 + vec3(0.17, 0.155, 0.125), puff), cloud * 0.75);
    }

    // The planet.
    float t = ball(-middle, d), off = angleTo(d, AT_GIANT), rim = smoothstep(-0.7, 0.8, dot(normalize(d - AT_GIANT * dot(d, AT_GIANT)), sun));
    c = mix(c, vec3(0.42, 0.42, 0.41), 0.65 * exp(-max(off - GIANT, 0.0) / 0.030) * rim);
    float disc = below(off, GIANT);
    if (disc > 0.0) {
      vec3 n = normalOf(d, middle);
      float lat = asin(dot(n, AXIS));
      vec3 east = normalize(cross(AXIS, vec3(0.0, 0.0, 1.0))), ahead = cross(east, AXIS);
      float curl = fbm(warp(vec3(dot(n, east) * 2.4, lat * 11.0, dot(n, ahead) * 2.4), 0.9, 3), 5);
      float x = lat * 6.0 + 0.36 * curl;
      float tone = 0.5 + 0.60 * noise(vec3(x * 1.3, 2.0, 2.0)) + 0.60 * noise(vec3(x * 3.7, 5.0, 2.0)) + 0.40 * curl;
      vec3 skin = mix(vec3(0.46, 0.265, 0.105), vec3(0.72, 0.62, 0.46), smoothstep(0.0, 0.85, tone));
      skin = mix(skin, vec3(0.44, 0.47, 0.50), smoothstep(0.6, 1.3, abs(lat)));
      float reach = -dot(n, AXIS) / dot(sun, AXIS), veil = reach > 0.0 ? band(length(n + sun * reach), 0.01).y : 0.0;
      float day = smoothstep(-0.24, 0.95, dot(n, sun)) * (1.0 - 0.6 * veil), facing = max(-dot(n, d), 0.0);
      vec3 surface = skin * mix(vec3(0.150, 0.200, 0.310), vec3(1.02, 0.96, 0.86), day);
      surface = mix(surface, mix(vec3(0.075, 0.115, 0.200), vec3(0.52, 0.53, 0.52), smoothstep(-0.35, 0.6, dot(n, sun))), pow(max(1.0 - facing, 0.0), 3.0) * 0.85);
      c = mix(c, surface, disc);
    }

    // The rings, a floor that runs off to every side. Here and there a piece of ice catches the light.
    float flight = dot(middle, AXIS) / high, glint = 0.0;
    if (flight > 0.0) {
      vec3 p = d * flight - middle;
      float r = length(p);
      vec2 b = band(r, pixel * flight / abs(high));
      float drift = fbm(vec3(p.x, p.z, r * 3.0) * 1.6, 4), dim = shadow(p, sun);
      vec3 ice = mix(vec3(0.165, 0.160, 0.180), vec3(0.54, 0.445, 0.300), smoothstep(0.10, 1.0, b.x + 0.30 * drift));
      ice = mix(ice, vec3(0.57, 0.56, 0.54), smoothstep(0.75, 1.15, b.x));
      ice *= mix(vec3(1.0), vec3(0.20, 0.27, 0.42), dim);
      float far = 1.0 - exp(-flight * 0.17);
      ice = mix(ice, haze, far);
      c = mix(c, ice, b.y * (t > 0.0 && flight > t ? 1.0 - disc : 1.0));
      glint = 0.16 * b.y * (1.0 - dim) * (1.0 - disc);
    }

    c += vec3(1.0, 0.86, 0.62) * 0.35 * exp(-away * 9.0) + vec3(8.0, 7.2, 5.8) * below(away, 1.2 * DEG);
    return vec4(c, max(glint, 0.22 * smoothstep(0.30, 0.9, high) * (1.0 - disc) * (1.0 - cloud)));
  }
`;

const HELL = /* glsl */ `
  const float GIANT = 54.0 * DEG;
  #define AT_GIANT aim(40.0, -15.0)

  // Boiling cells: x is 0 in the lanes between them and 1 in their middles, y is a number of their own.
  vec2 cells(vec3 p) {
    vec3 cell = floor(p);
    float near = 9.0, next = 9.0, id = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 c = cell + vec3(x, y, z), h = hash3(c), o = p - c - h;
      float l = dot(o, o);
      if (l < near) { next = near; near = l; id = h.x; } else next = min(next, l);
    }
    return vec2(sqrt(max(next, 0.0)) - sqrt(max(near, 0.0)), id);
  }

  vec3 surface(vec3 n, float facing) {
    vec3 w = warp(n * 17.0, 0.5, 3);
    vec2 big = cells(w * 1.9), small = cells(w * 6.3 + 7.0);
    float heat = 0.22 + smoothstep(0.0, 0.75, big.x) * (0.36 + 0.26 * big.y) + 0.13 * smoothstep(0.0, 0.6, small.x) + 0.75 * fbm(w * 0.20 + 3.0, 4);
    // Dark spots in families, each with a frayed collar.
    vec3 seat = n * 5.5 + 0.10 * vec3(noise(w * 1.4), noise(w * 1.4 + 9.0), noise(w * 1.4 - 9.0)), cell = floor(seat);
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 h = hash3(cell + vec3(x, y, z) + 50.0);
      float r = length(seat - cell - vec3(x, y, z) - h) / mix(0.10, 0.30, h.y * h.z);
      if (h.x < 0.34) heat *= 0.10 + 0.45 * smoothstep(0.45, 0.65, r) + 0.45 * smoothstep(0.85, 1.25, r);
    }
    heat *= 0.45 + 0.65 * sqrt(max(facing, 0.0));
    vec3 c = mix(vec3(0.022, 0.0018, 0.0010), vec3(0.125, 0.0090, 0.0022), smoothstep(0.02, 0.45, heat));
    c = mix(c, vec3(0.290, 0.0380, 0.0055), smoothstep(0.35, 0.95, heat));
    return mix(c, vec3(0.75, 0.180, 0.0250), smoothstep(0.85, 1.35, heat));
  }

  vec2 shake(vec2 p, float scale) { return vec2(noise(vec3(p, 0.1) * scale), noise(vec3(p, 0.3) * scale)); }

  // Loops of fire that stand on the edge of the star. x runs along the edge, y is height, both in radians.
  vec3 loops(vec2 q) {
    float light = 0.0;
    for (int i = 0; i < 10; i++) {
      vec3 h = hash3(vec3(float(i), 8.0, 3.0));
      float at = (float(i) + 0.7 * h.x) * 0.6283 - PI, wide = mix(0.05, 0.19, h.y * h.y), x = (mod(q.x - at + PI, 2.0 * PI) - PI) * sin(GIANT);
      if (abs(x) > wide * 1.7) continue;
      vec2 p = vec2(x, q.y);
      p += wide * (0.16 * shake(p, 22.0) + 0.03 * shake(p, 75.0));
      for (int k = 0; k < 7; k++) {
        vec3 j = hash3(vec3(float(i), float(k), 6.0));
        vec2 size = wide * vec2(0.45 + 0.55 * j.x, (0.5 + 0.8 * j.y) * mix(0.8, 1.7, h.z));
        vec2 e = (p - vec2(wide * 0.45 * (j.z - 0.5) + p.y * (h.x - 0.5) * 0.8, 0.0)) / size;
        float r = length(e), off = abs(r - 1.0) * min(size.x, size.y) / 0.0030;
        light += ((0.35 + 0.75 * j.z) * exp(-off) * (0.7 + 0.6 * noise(vec3(e * 4.0, float(k)))) + 0.05 * exp(-off * 0.12)) * (1.0 - smoothstep(1.2, 1.7, abs(x) / wide));
      }
    }
    return vec3(1.9, 0.33, 0.045) * light + vec3(1.0, 0.55, 0.16) * light * light * 0.30;
  }

  float smoke(vec3 d) {
    vec3 w = warp(d * vec3(1.5, 1.9, 1.5) + 21.0, 1.0, 4);
    return 1.2 * fbm(w, 4) + 0.55 * puffs(w * 1.7, 5) - 0.10;
  }

  vec4 sky(vec3 d) {
    float off = angleTo(d, AT_GIANT), high = off - GIANT;
    float disc = below(off, GIANT);

    vec3 c = vec3(0.0140, 0.0036, 0.0028) + vec3(0.130, 0.0160, 0.0050) * exp(-max(high, 0.0) / 0.50) + vec3(0.50, 0.075, 0.014) * exp(-max(high, 0.0) / 0.050);
    if (disc > 0.0) {
      vec3 n = normalOf(d, AT_GIANT / sin(GIANT));
      float facing = max(-dot(n, d), 0.0);
      c = mix(c, surface(n, facing) + vec3(0.55, 0.080, 0.013) * pow(abs(1.0 - facing), 6.0), disc);
    }
    if (high > -0.01 && high < 0.45) {
      vec2 q = chart(d, AT_GIANT);
      c += loops(vec2(atan(q.y, q.x), max(high, 0.0))) * smoothstep(-0.004, 0.004, high) + vec3(1.5, 0.30, 0.05) * exp(-abs(high) / 0.0035);
    }

    float n = smoke(d), side = dot(d, AT_GIANT);
    vec3 toward = lightward(d, AT_GIANT);
    float cover = smoothstep(-0.12, 0.42, n + 0.30 * (1.0 - smoothstep(-0.2, 0.75, side)) - 0.04 * smoothstep(0.5, 1.0, side));
    float lit = clamp(0.28 + 1.2 * (n - smoke(normalize(d + toward * 0.09))) + 1.4 * (n - smoke(normalize(d + toward * 0.03))), 0.0, 1.0);
    vec3 soot = vec3(0.0110, 0.0086, 0.0088) + vec3(0.080, 0.062, 0.060) * lit * lit + vec3(0.260, 0.048, 0.015) * lit * lit * lit * smoothstep(-0.8, 0.7, side);
    c = mix(c, soot, cover * 0.95);
    return vec4(c, 0.12 + 0.55 * smoothstep(0.0, 0.5, noise(d * 2.2 + 3.0)));
  }
`;

// The black hole. Lengths are in units of its own radius.
const HOLE = aim(-21, 12);
const HOLE_RANGE = 23.5;
/** The axis of its disc: leans to the right, and tips towards us so that we look a little down on the gas. */
const DISC_AXIS = new THREE.Vector3(Math.sin(0.24) * Math.cos(0.2), Math.cos(0.24) * Math.cos(0.2), Math.sin(0.2)).transformDirection(
  new THREE.Matrix4().lookAt(new THREE.Vector3(), HOLE, new THREE.Vector3(0, 1, 0)),
);
const DISC_IN = 2.7;
const DISC_OUT = 10.5;

const DEVIL = /* glsl */ `
  const vec3 HOLE = vec3(${HOLE.toArray().map((x) => x.toFixed(5)).join(', ')});

  // Follows a ray of light past the hole. Returns where it came from, or zero if it was swallowed.
  // u is 1/distance, v its change with the angle a travelled around the hole.
  vec3 bend(vec3 d) {
    float x = angleTo(d, HOLE), u = 1.0 / ${HOLE_RANGE.toFixed(1)}, b = sin(x) / (u * sqrt(max(1.0 - u, 0.0)));
    vec3 side = normalize(d - HOLE * dot(d, HOLE) + 1e-6);
    float v = sqrt(max(1.0 / (b * b) - u * u * (1.0 - u), 0.0)) * (x < 0.5 * PI ? 1.0 : -1.0), a = 0.0;
    const float h = 0.03;
    for (int i = 0; i < 420; i++) {
      v += h * u * (1.5 * u - 1.0);
      u += h * v;
      a += h;
      if (u > 1.0) return vec3(0.0);
      if (u < 0.0) { a -= u / v; break; }
    }
    return side * sin(a) - HOLE * cos(a);
  }

  // Stars painted into the sky itself, so the hole can stretch them into arcs.
  float pinpricks(vec3 d, float scale, float size) {
    vec3 p = d * scale, cell = floor(p);
    float light = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 c = cell + vec3(x, y, z), h = hash3(c), k = hash3(c + 91.0);
      float off = angleTo(d, normalize(c + h)) / size;
      if (k.x < 0.30 && abs(length(c + h) - scale) < 0.5) light += exp(-off * off) * (0.25 + 2.6 * k.y * k.y * k.y * k.y);
    }
    return light;
  }

  vec4 sky(vec3 d) {
    vec3 s = bend(d);
    if (s == vec3(0.0)) return vec4(0.0);
    // A river of old stars that passes almost straight behind the hole.
    vec3 pole = normalize(vec3(0.62, 0.36, -0.42));
    float across = dot(s, pole) + 0.14 * fbm(s * 1.7, 4), bed = exp(-across * across * 16.0);
    vec3 w = warp(s * 2.0 + 5.0, 0.8, 4);
    float n = fbm(w, 5), lanes = smoothstep(0.10, 0.75, ridges(w * 1.6 + 2.0, 4) * exp(-across * across * 30.0) + 0.35 * n);
    float veil = smoothstep(-0.35, 0.5, fbm(warp(s * 1.3 + 30.0, 1.1, 3), 5));
    vec3 c = vec3(0.0050, 0.0051, 0.0056) + vec3(0.0560, 0.0555, 0.0580) * veil * veil;
    c += vec3(0.150, 0.143, 0.136) * bed * (0.45 + 1.1 * n) * (1.0 - 0.80 * lanes) + vec3(0.070, 0.066, 0.062) * exp(-across * across * 90.0) * (1.0 - lanes);
    float close = smoothstep(40.0 * DEG, 28.0 * DEG, angleTo(d, HOLE));
    float crowd = (0.22 + 0.78 * bed) * (1.0 - 0.8 * lanes * bed);
    c += vec3(1.0, 0.97, 0.93) * close * crowd * (pinpricks(s, 34.0, 0.0016) + 0.6 * pinpricks(s, 71.0, 0.0011));
    return vec4(c, crowd * (1.0 - close));
  }
`;

/**
 * The glowing disc around the hole, drawn where bent light shows it: the near side crosses in front, the far side
 * arches over the top, and its underside curls back below. Bending depends only on how far from the hole a ray
 * passes, so one path per ring of the mesh is enough. Each vertex keeps the two places where its ray meets the disc.
 */
function makeDisc(renderer: THREE.WebGLRenderer, clock: { value: number }): { mesh: THREE.Mesh; dispose(): void } {
  const grain = new THREE.WebGLRenderTarget(1024, 256, {
    format: THREE.RGFormat,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    wrapS: THREE.RepeatWrapping,
    anisotropy: 8,
  });
  const sheet = new THREE.Mesh(
    new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 2, 0, 0, 0, 2, 0], 3))
      .setAttribute('screen', new THREE.Float32BufferAttribute([-1, -1, 3, -1, -1, 3], 2)),
    paint(GRAIN),
  );
  draw(renderer, sheet, grain);
  sheet.geometry.dispose();
  sheet.material.dispose();

  const RINGS = 130;
  const SPOKES = 180;
  const STEP = 0.01;
  const toViewer = HOLE.clone().negate();
  const right = new THREE.Vector3().crossVectors(DISC_AXIS, toViewer).normalize();
  const up = new THREE.Vector3().crossVectors(toViewer, right);
  const back = new THREE.Vector3().crossVectors(DISC_AXIS, right);
  const [side, at, along, photon] = Array.from({ length: 4 }, () => new THREE.Vector3()) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];

  const position: number[] = [];
  const impacts: number[] = [];
  const hits: [number[], number[]] = [[], []];
  const index: number[] = [];
  for (let ring = 0; ring <= RINGS; ring++) {
    // Rings crowd together at the edge of the shadow (impact 2.598), where one hair's breadth changes everything.
    const t = ring / RINGS;
    const impact = t < 0.3 ? 2.598 * (1 - (1 - t / 0.3) ** 2) + 1e-3 : 2.6 + 11.4 * ((t - 0.3) / 0.7) ** 2.6;
    const angle = Math.asin((impact * Math.sqrt(1 - 1 / HOLE_RANGE)) / HOLE_RANGE);
    const path: number[] = [];
    let u = 1 / HOLE_RANGE;
    let v = Math.sqrt(1 / impact ** 2 - u * u * (1 - u));
    for (let i = 0; i < 640; i++) {
      path.push(u);
      if (u <= 1.05 && u > 0.015) {
        v += STEP * u * (1.5 * u - 1);
        u += STEP * v;
      }
    }
    for (let spoke = 0; spoke <= SPOKES; spoke++) {
      const a = (spoke / SPOKES) * Math.PI * 2;
      side.copy(right).multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      at.copy(HOLE).multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle));
      position.push(at.x, at.y, at.z);
      impacts.push(impact);
      const first = Math.atan2(toViewer.dot(DISC_AXIS), -side.dot(DISC_AXIS));
      hits.forEach((list, k) => {
        const turn = first + k * Math.PI;
        const i = Math.min(Math.round(turn / STEP), 638);
        const [here, next] = [path[i]!, path[i + 1]!];
        const r = 1 / (here + (next - here) * (turn / STEP - i));
        at.copy(toViewer).multiplyScalar(Math.cos(turn)).addScaledVector(side, Math.sin(turn));
        // The gas orbits at up to half the speed of light: brighter where it comes at you, dimmer where it leaves.
        along.crossVectors(DISC_AXIS, at);
        photon.copy(toViewer).multiplyScalar(r * Math.sin(turn)).addScaledVector(side, -r * Math.cos(turn));
        photon.addScaledVector(at, (next - here) / STEP / here ** 2).normalize();
        const speed = Math.sqrt(0.5 / Math.max(r - 1, 1));
        const shift = (Math.sqrt(Math.max(1 - 1 / r, 0)) * Math.sqrt(1 - speed * speed)) / (1 - speed * photon.dot(along));
        list.push(at.dot(right) * r, at.dot(back) * r, shift);
      });
      if (ring < RINGS && spoke < SPOKES) {
        const c = ring * (SPOKES + 1) + spoke;
        index.push(c, c + SPOKES + 1, c + 1, c + 1, c + SPOKES + 1, c + SPOKES + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    .setAttribute('impact', new THREE.Float32BufferAttribute(impacts, 1))
    .setAttribute('first', new THREE.Float32BufferAttribute(hits[0], 3))
    .setAttribute('second', new THREE.Float32BufferAttribute(hits[1], 3))
    .setIndex(index);
  const material = new THREE.ShaderMaterial({
    uniforms: { grain: { value: grain.texture }, time: clock },
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: /* glsl */ `
      attribute vec3 first, second;
      attribute float impact;
      varying vec3 vFirst, vSecond;
      varying float vImpact;
      void main() {
        vImpact = impact;
        vFirst = first;
        vSecond = second;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position * 8000.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D grain;
      uniform float time;
      varying vec3 vFirst, vSecond;
      varying float vImpact;
      const float IN = ${DISC_IN.toFixed(1)}, OUT = ${DISC_OUT.toFixed(1)};

      vec4 gas(vec3 hit) {
        vec2 p = hit.xy, dx = dFdx(p), dy = dFdy(p);
        float r = length(p), turn = atan(p.y, p.x) / 6.2831853;
        vec2 across = vec2(-p.y, p.x) / (r * r * 6.2831853), out_ = p / (r * (OUT - IN));
        vec2 uv = vec2(turn, (r - IN) / (OUT - IN));
        vec2 gx = vec2(dot(across, dx), dot(out_, dx)), gy = vec2(dot(across, dy), dot(out_, dy));
        // Inner gas laps outer gas. Two copies take turns, each fading out before it is wound too tight.
        float speed = 0.045 * pow(max(IN / r, 0.0), 1.5);
        vec2 age = fract(time / 40.0 + vec2(0.0, 0.5));
        float a = textureGrad(grain, uv - vec2(speed * age.x * 40.0, 0.0), gx, gy).r;
        float b = textureGrad(grain, uv - vec2(speed * age.y * 40.0 + 0.37, 0.0), gx, gy).g;
        float n = mix(a, b, abs(2.0 * age.x - 1.0));
        float body = smoothstep(0.0, 0.05, uv.y) * (1.0 - smoothstep(0.25, 1.0, uv.y + 0.55 * (0.5 - n)));
        float heat = pow(max(IN / r, 0.0), 1.8) * pow(max(hit.z, 0.0), 1.9) * (0.12 + 2.4 * n * n * n);
        vec3 tint = mix(vec3(0.92, 0.55, 0.26), vec3(1.0, 0.90, 0.74), smoothstep(0.02, 0.40, heat));
        // Levels off near 4: the streaks stay visible on the bright side, and the bloom does not fill the shadow.
        float light = 5.2 * heat / (1.0 + 1.3 * heat);
        return vec4(tint * light, 0.25 + 0.7 * n) * body;
      }

      void main() {
        // Close to the shadow the second image is squeezed below a pixel. There it fades into the ring of trapped light.
        float squeeze = (1.0 - smoothstep(1.0, 3.0, length(fwidth(vSecond.xy))));
        float off = (vImpact - 2.62) / max(fwidth(vImpact) * 1.3, 0.016);
        vec4 front = gas(vFirst), behind = gas(vSecond) * squeeze;
        behind.rgb += vec3(1.0, 0.86, 0.66) * exp(-off * off) * 0.75 * vSecond.z * vSecond.z;
        gl_FragColor = front + behind * (1.0 - front.a);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    dispose() {
      for (const owned of [grain, geometry, material]) owned.dispose();
    },
  };
}

const GRAIN = /* glsl */ `
  // Streaks of gas on a map of the disc: x is once around, y is from the inner edge to the outer one.
  void main() {
    vec3 p = vec3(vec2(cos(vRay.x * 2.0 * PI), sin(vRay.x * 2.0 * PI)) * 1.6, vRay.y * 9.0);
    p.z += 0.5 * noise(vec3(p.xy, vRay.y * 3.0));
    float a = 0.5 + 0.55 * fbm(p, 3) + 0.75 * fbm(vec3(p.xy * 1.3, p.z * 4.1), 4), b = 0.5 + 0.55 * fbm(p + 40.0, 3) + 0.75 * fbm(vec3(p.xy * 1.3, p.z * 4.1) + 60.0, 4);
    gl_FragColor = vec4(a, b, 0.0, 1.0);
  }
`;

interface Look {
  /** GLSL for vec4 sky(vec3 d): colour, and how many of the stars show there (0 to 1). */
  sky: string;
  /** Star colours, picked at random. */
  stars: THREE.Color[];
  sun: THREE.Vector3;
  sunColor: THREE.Color;
  ambient: Sky['ambient'];
  haze: THREE.Color;
  /** The stars are sparks in the smoke: bigger, and slowly on the move. */
  embers?: true;
}

const LOOKS: Record<SkyId, () => Look> = {
  sorrow: () => ({
    sky: SORROW,
    stars: [rgb(0xcfe0ff), rgb(0xe8f0ff), rgb(0xa9c0ff), rgb(0xfff0dc)],
    sun: aim(-33, 12),
    sunColor: rgb(0xdce8f4, 3.2),
    ambient: { sky: rgb(0x8ea4cf, 1.1), ground: rgb(0x2a3158, 1.0) },
    haze: rgb(0x35405a),
  }),
  mirth: () => ({
    sky: MIRTH,
    stars: [rgb(0xfff4e4), rgb(0xffb9c8), rgb(0xffd48a), rgb(0x9af0e6)],
    sun: aim(78, 26),
    sunColor: rgb(0xffdcb0, 3.4),
    ambient: { sky: rgb(0xd07aa8, 0.6), ground: rgb(0x2a4a60, 0.6) },
    haze: rgb(0x3a2036),
  }),
  funeral: () => ({
    sky: FUNERAL,
    stars: [rgb(0xe9e4ff), rgb(0xc8bfff)],
    sun: aim(0, 16),
    sunColor: rgb(0xf0ecff, 4.2),
    ambient: { sky: rgb(0x8f7fc8, 1.1), ground: rgb(0x3a3060, 1.1) },
    haze: rgb(0x2b263d),
  }),
  birth: () => ({
    sky: BIRTH,
    stars: [rgb(0xfff3cf), rgb(0xe6ffd6), rgb(0xffffff)],
    sun: aim(20, 11),
    sunColor: rgb(0xffe6a8, 3.6),
    ambient: { sky: rgb(0xc6cf9c, 1.0), ground: rgb(0x66744a, 0.9) },
    haze: rgb(0x1c2716),
  }),
  heaven: () => ({
    sky: HEAVEN,
    stars: [rgb(0xffffff)],
    sun: aim(-72, 14),
    sunColor: rgb(0xfff2d8, 3.6),
    ambient: { sky: rgb(0xbfd6f0, 0.9), ground: rgb(0xe8d6b4, 0.6) },
    haze: rgb(0x8994a2),
  }),
  hell: () => ({
    sky: HELL,
    stars: [rgb(0xff7a2a), rgb(0xff4a18), rgb(0xffb050)],
    sun: aim(40, -15),
    sunColor: rgb(0xff8a50, 4.2),
    ambient: { sky: rgb(0xa88a86, 0.9), ground: rgb(0xb04428, 1.0) },
    haze: rgb(0x371a16),
    embers: true,
  }),
  devil: () => ({
    sky: DEVIL,
    stars: [rgb(0xffffff), rgb(0xf2ede4), rgb(0xdfe4ea)],
    sun: aim(-36, 24),
    sunColor: rgb(0xffeccd, 4.0),
    ambient: { sky: rgb(0xb9b6b0, 0.7), ground: rgb(0x55524e, 0.7) },
    haze: rgb(0x1f1f21),
  }),
};

// Rays through the corners of a triangle that covers each cube face, in the order and orientation WebGL stores them.
const FACES: [right: number[], up: number[], out: number[]][] = [
  [[0, 0, -1], [0, -1, 0], [1, 0, 0]],
  [[0, 0, 1], [0, -1, 0], [-1, 0, 0]],
  [[1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[1, 0, 0], [0, 0, -1], [0, -1, 0]],
  [[1, 0, 0], [0, -1, 0], [0, 0, 1]],
  [[-1, 0, 0], [0, -1, 0], [0, 0, -1]],
];

function faceTriangles(): THREE.BufferGeometry {
  const rays: number[] = [];
  const screen: number[] = [];
  for (const [right, up, out] of FACES) {
    for (const [x, y] of [[-1, -1], [3, -1], [-1, 3]] as const) {
      rays.push(...out.map((o, i) => o + x * right[i]! + y * up[i]!));
      screen.push(x, y);
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(rays, 3))
    .setAttribute('screen', new THREE.Float32BufferAttribute(screen, 2));
}

/** A material that fills whatever the "screen" attribute covers. "position" is what the shader gets to look at. */
const paint = (fragment: string, uniforms: Record<string, THREE.IUniform> = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec2 screen;
      varying vec3 vRay;
      void main() { vRay = position; gl_Position = vec4(screen, 0.0, 1.0); gl_PointSize = 1.0; }`,
    fragmentShader: COMMON + fragment,
  });

const FLAT = new THREE.Camera();

function draw(renderer: THREE.WebGLRenderer, object: THREE.Object3D, target: THREE.WebGLRenderTarget, face = 0): void {
  const before = renderer.getRenderTarget();
  object.frustumCulled = false;
  renderer.setRenderTarget(target, face);
  renderer.render(object, FLAT);
  renderer.setRenderTarget(before);
}

type Points = THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

/** Offers thousands of random stars to the painted sky, which decides how many show in each place. */
async function makeStars(renderer: THREE.WebGLRenderer, painter: THREE.ShaderMaterial, { stars: colors, embers }: Look): Promise<Points> {
  const [w, h] = [256, 64];
  let seed = 4711;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const directions = Array.from({ length: w * h }, () => new THREE.Vector3().setFromSphericalCoords(1, Math.acos(random() * 2 - 1), random() * Math.PI * 2));
  const seats = directions.flatMap((_, i) => [(((i % w) + 0.5) / w) * 2 - 1, ((Math.floor(i / w) + 0.5) / h) * 2 - 1]);
  const candidates = new THREE.BufferGeometry().setFromPoints(directions).setAttribute('screen', new THREE.Float32BufferAttribute(seats, 2));
  const survey = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
  draw(renderer, new THREE.Points(candidates, painter), survey);
  const seen = new Uint8Array(w * h * 4);
  await renderer.readRenderTargetPixelsAsync(survey, 0, 0, w, h, seen);
  survey.dispose();
  candidates.dispose();

  const [position, color, size]: [number[], number[], number[]] = [[], [], []];
  directions.forEach((direction, i) => {
    if (random() * 255 > seen[i * 4 + 3]!) return;
    // A few bright ones, many faint ones.
    const power = 0.14 / (random() + 0.012) ** 0.85;
    const tint = colors[Math.floor(random() * colors.length)]!;
    position.push(...direction.multiplyScalar(9000));
    size.push((embers ? 0.0013 : 0.00052) * (1 + 0.24 * power));
    color.push(...tint.toArray().map((channel) => channel * (0.12 + power)));
  });
  const height = { value: 1 };
  const viewport = new THREE.Vector4();
  const stars: Points = new THREE.Points(
    new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
      .setAttribute('size', new THREE.Float32BufferAttribute(size, 1)),
    new THREE.ShaderMaterial({
      uniforms: { height },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float height;
        attribute vec3 color;
        attribute float size;
        varying vec3 vColor;
        varying float vBlur;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          float wide = size * projectionMatrix[1][1] * height * 0.5;
          // Never narrower than a pixel can show: dimmer instead, so stars do not flicker as you turn.
          vBlur = max(wide, 0.62);
          vColor = color * min(1.0, wide * wide / (vBlur * vBlur));
          gl_PointSize = ceil(vBlur * 6.0) + 1.0;
          vBlur = gl_PointSize / vBlur;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vBlur;
        void main() {
          vec2 q = (gl_PointCoord - 0.5) * vBlur;
          gl_FragColor = vec4(vColor * exp(-0.5 * dot(q, q)), 1.0);
        }`,
    }),
  );
  stars.onBeforeRender = (r) => void (height.value = r.getCurrentViewport(viewport).w);
  return stars;
}

/** Paints a sky into a cube map, one face per animation frame, and builds what hangs in front of it. */
export async function makeSky(renderer: THREE.WebGLRenderer, id: SkyId, faceSize = 2048): Promise<Sky> {
  const look = LOOKS[id]();
  const painter = paint(
    `
    ${look.sky}
    void main() {
      vec4 c = sky(normalize(vRay));
      // One bad texel would spread over the whole environment map.
      if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0);
      // The cube stores 6, 6 and 5 bits of precision. One step of noise hides the bands.
      vec3 unit = exp2(floor(log2(max(c.rgb, 1e-5)))) / vec3(64.0, 64.0, 32.0);
      c.rgb += (hash3(vec3(gl_FragCoord.xy, 5.0)) - 0.5) * unit;
      gl_FragColor = max(c, 0.0);
    }`,
    { sun: { value: look.sun }, pixel: { value: 1 / faceSize } },
  );
  const faces = new THREE.Mesh(faceTriangles(), painter);
  const cube = new THREE.WebGLCubeRenderTarget(faceSize, { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type, depthBuffer: false });
  if (renderer.extensions.has('KHR_parallel_shader_compile')) {
    // The program depends on where it draws, so the target has to be in place while it is requested.
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(cube);
    const compiled = renderer.compileAsync(faces, FLAT);
    renderer.setRenderTarget(before);
    await compiled;
  }

  const stars = await makeStars(renderer, painter, look);
  for (let i = 0; i < 6; i++) {
    await new Promise((done) => requestAnimationFrame(done));
    faces.geometry.setDrawRange(i * 3, 3);
    draw(renderer, faces, cube, i);
  }
  faces.geometry.dispose();
  painter.dispose();

  const clock = { value: 0 };
  const disc = id === 'devil' ? makeDisc(renderer, clock) : undefined;
  const surroundings = new THREE.Scene();
  surroundings.background = cube.texture;
  if (disc) surroundings.add(disc.mesh);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(surroundings, 0, 1, 10000);
  pmrem.dispose();

  // Behind everything else that is see-through.
  stars.renderOrder = -2;
  const root = new THREE.Group().add(stars);
  if (disc) {
    disc.mesh.renderOrder = -1;
    root.add(disc.mesh);
  }

  return {
    background: cube.texture,
    environment: environment.texture,
    sunDirection: look.sun,
    sunColor: look.sunColor,
    ambient: look.ambient,
    haze: look.haze,
    root,
    update(time) {
      clock.value = time;
      if (look.embers) stars.rotation.y = time * 0.004;
    },
    dispose() {
      for (const owned of [cube, environment, stars.geometry, stars.material, disc]) owned?.dispose();
    },
  };
}
