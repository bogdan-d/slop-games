// Takes three flat canvases (paint, light, glow) and turns them into the final picture on the GPU.

const VERTEX = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = p * .5 + .5; gl_Position = vec4(p, 0, 1); }`

const HEAD = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
`

/** Paint times light, plus everything that shines by itself. */
const LIT = HEAD + `
uniform sampler2D paint, light, glow; uniform vec2 lightSize;
vec3 soft(vec2 p) {
  vec2 e = 1.3 / lightSize;
  return texture(light, p).rgb * .28
    + (texture(light, p + vec2(e.x, 0)).rgb + texture(light, p - vec2(e.x, 0)).rgb
    + texture(light, p + vec2(0, e.y)).rgb + texture(light, p - vec2(0, e.y)).rgb) * .12
    + (texture(light, p + e).rgb + texture(light, p - e).rgb
    + texture(light, p + vec2(e.x, -e.y)).rgb + texture(light, p + vec2(-e.x, e.y)).rgb) * .06;
}
void main() {
  vec3 l = soft(uv);
  vec3 c = pow(texture(paint, uv).rgb, vec3(2.2)) * (pow(l, vec3(1.6)) * 2.1 + .004);
  c += pow(texture(glow, uv).rgb, vec3(2.2)) * 1.6;
  o = vec4(c, 1);
}`

const BLUR = HEAD + `
uniform sampler2D src; uniform vec2 dir; uniform float cut;
void main() {
  float w[5] = float[](.227, .194, .121, .054, .016);
  vec3 c = vec3(0);
  for (int i = -4; i <= 4; i++) c += texture(src, uv + dir * float(i)).rgb * w[abs(i)];
  // Only what is bright glows, and it keeps its own colour.
  float peak = max(c.r, max(c.g, c.b));
  o = vec4(c * max(peak - cut, 0.) * (1. + cut) / max(peak, 1e-4), 1);
}`

const FINAL = HEAD + `
uniform sampler2D lit, bloom, wide, paint;
uniform vec2 size; uniform float time, tape, skip, fade, warmth, flash;
void main() {
  vec2 p = uv;
  // Tape: a cheap camera, and a worn cassette.
  float line = floor(p.y * 300.);
  if (tape > 0.) {
    float wobble = (hash(vec2(line, floor(time * 24.))) - .5) * .0022;
    float roll = smoothstep(.0, .06, abs(fract(p.y + time * .11) - .5) - .44);
    p.x += (wobble + roll * (hash(vec2(line, floor(time * 30.))) - .5) * .035) * tape;
    p = mix(p, (floor(p * vec2(size.x / size.y * 420., 420.)) + .5) / vec2(size.x / size.y * 420., 420.), step(.5, tape));
  }
  // Skip: the moment that did not happen tears.
  float band = hash(vec2(floor(p.y * 26.), floor(time * 40.)));
  p.x += (band - .5) * .09 * skip * step(.55, band);
  float split = .0012 + .012 * skip + .0025 * tape;
  vec2 c0 = (p - .5) * split;
  vec3 c = vec3(texture(lit, p + c0).r, texture(lit, p).g, texture(lit, p - c0).b);
  c += texture(bloom, p).rgb * .7 + texture(wide, p).rgb * .5;
  c = c * (1. + flash * 5.) + flash * vec3(1., .82, .6);
  c = 1. - exp(-c * 1.35);
  c = pow(c, vec3(1. / 2.2));
  c = mix(c, c * mix(vec3(.93, .98, 1.08), vec3(1.05, 1., .92), warmth), .8);
  vec2 v = (uv - .5) * vec2(1.02, 1.);
  c *= 1. - dot(v, v) * .85;
  if (tape > 0.) {
    float grey = dot(c, vec3(.35, .5, .15));
    // The camera sees in grey, except for one thing. Judged on the paint, before any light has touched it:
    // blood is the only strong red here with more blue in it than green.
    vec3 raw = texture(paint, p).rgb;
    float red = smoothstep(.12, .34, raw.r - raw.b * 2.05) * step(raw.g, raw.b);
    vec3 t = mix(vec3(.80, 1., .90) * (grey * 1.25 + .035), vec3(c.r * 1.25, c.g * .25, c.b * .3), red);
    t *= .86 + .14 * sin(uv.y * size.y * 3.14159 * .5);
    t += (hash(uv * size + fract(time) * 91.) - .5) * .16;
    c = mix(c, t, tape);
  }
  c += (hash(uv * size + fract(time * 1.7) * 57.) - .5) * .032;
  c = mix(c, vec3(dot(c, vec3(.33))), skip * .75);
  o = vec4(c * fade, 1);
}`

export type Mood = { time: number; tape: number; skip: number; fade: number; warmth: number; flash: number }

export const createPost = (canvas: HTMLCanvasElement) => {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' })
  if (!gl) throw new Error('This game needs WebGL 2.')
  const float = gl.getExtension('EXT_color_buffer_float') !== null

  const compile = (source: string) => {
    const program = gl.createProgram()
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, text)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader')
      gl.attachShader(program, shader)
    }
    gl.bindAttribLocation(program, 0, 'p')
    gl.linkProgram(program)
    const at = new Map<string, WebGLUniformLocation | null>()
    return { program, at: (name: string) => at.get(name) ?? at.set(name, gl.getUniformLocation(program, name)).get(name)! }
  }
  const lit = compile(LIT), blur = compile(BLUR), final = compile(FINAL)

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)

  const texture = () => {
    const t = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, t)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
    return t
  }
  type Target = { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }
  const target = (): Target => {
    const tex = texture(), fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    return { tex, fbo, w: 0, h: 0 }
  }
  const fit = (t: Target, w: number, h: number) => {
    if (t.w === w && t.h === h) return
    t.w = w; t.h = h
    gl.bindTexture(gl.TEXTURE_2D, t.tex)
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  }
  const inputs = [texture(), texture(), texture()]
  const full = target(), near = [target(), target()], far = [target(), target()]

  const bind = (unit: number, tex: WebGLTexture) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex) }
  const draw = (to: Target | null) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fbo ?? null)
    gl.viewport(0, 0, to?.w ?? canvas.width, to?.h ?? canvas.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  return (paint: HTMLCanvasElement, light: HTMLCanvasElement, glow: HTMLCanvasElement, mood: Mood) => {
    const w = paint.width, h = paint.height
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    fit(full, w, h)
    for (const t of near) fit(t, w >> 2, h >> 2)
    for (const t of far) fit(t, w >> 4, h >> 4)

    ;[paint, light, glow].forEach((source, i) => {
      bind(i, inputs[i])
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    })
    gl.useProgram(lit.program)
    gl.uniform1i(lit.at('paint'), 0); gl.uniform1i(lit.at('light'), 1); gl.uniform1i(lit.at('glow'), 2)
    gl.uniform2f(lit.at('lightSize'), light.width, light.height)
    draw(full)

    gl.useProgram(blur.program)
    gl.uniform1i(blur.at('src'), 0)
    const pass = (from: Target, to: Target, dx: number, dy: number, cut: number) => {
      bind(0, from.tex)
      gl.uniform2f(blur.at('dir'), dx / to.w, dy / to.h)
      gl.uniform1f(blur.at('cut'), cut)
      draw(to)
    }
    pass(full, near[0], 1, 0, 0.75); pass(near[0], near[1], 0, 1, 0)
    pass(near[1], far[0], 1, 0, 0); pass(far[0], far[1], 0, 1, 0)
    pass(far[1], far[0], 2, 0, 0); pass(far[0], far[1], 0, 2, 0)

    gl.useProgram(final.program)
    bind(0, full.tex); bind(1, near[1].tex); bind(2, far[1].tex); bind(3, inputs[0])
    gl.uniform1i(final.at('lit'), 0); gl.uniform1i(final.at('bloom'), 1); gl.uniform1i(final.at('wide'), 2); gl.uniform1i(final.at('paint'), 3)
    gl.uniform2f(final.at('size'), w, h)
    for (const k of ['time', 'tape', 'skip', 'fade', 'warmth', 'flash'] as const) gl.uniform1f(final.at(k), mood[k])
    draw(null)
  }
}
