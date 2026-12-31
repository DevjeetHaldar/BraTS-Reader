/* The 3D pane: a WebGL 2 ray marcher over the softened shapes that reader.js prepares.
   Positions are in millimetres from the corner of the scan: x to the patient's right, y to the front, z up. */
class View3D {
  static vertex = `#version 300 es
out vec2 q; void main(){ q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1.; gl_Position = vec4(q, 0, 1); }`;

  static fragment = style => `#version 300 es
#define ${style}
precision highp float; precision highp int; precision highp sampler3D;
uniform sampler3D tScan, tShape, tRegion; uniform sampler2D tMap;
uniform vec3 eye, R, U, F, b0, b1, cut, scanA, scanB, shapeA, shapeB, regA, regB, ink[4];
uniform vec2 lens, win; uniform float thr, dt, vox, brain, px; uniform int fine; uniform vec4 show;
in vec2 q; out vec4 o;
const float EDGE = .42;
vec2 S(vec3 p){ return textureLod(tShape, p * shapeA + shapeB, 0.).rg; }     // tissue, outline
vec4 G(vec3 p){ return textureLod(tRegion, p * regA + regB, 0.); }           // up to four regions
vec3 nTissue(vec3 p, float e){ vec2 k = vec2(e, 0); return -normalize(vec3(S(p+k.xyy).r-S(p-k.xyy).r, S(p+k.yxy).r-S(p-k.yxy).r, S(p+k.yyx).r-S(p-k.yyx).r) + 1e-6); }
vec3 nHull(vec3 p, float e){ vec2 k = vec2(e, 0); return -normalize(vec3(S(p+k.xyy).g-S(p-k.xyy).g, S(p+k.yxy).g-S(p-k.yxy).g, S(p+k.yyx).g-S(p-k.yyx).g) + 1e-6); }
vec3 nRegion(vec3 p, vec4 m, float e){ vec2 k = vec2(e, 0); return -normalize(vec3(dot(G(p+k.xyy)-G(p-k.xyy), m), dot(G(p+k.yxy)-G(p-k.yxy), m), dot(G(p+k.yyx)-G(p-k.yyx), m)) + 1e-6); }
vec3 light(vec3 n, vec3 rd, vec3 c, float shine){
  vec3 key = normalize(U * .8 - F * .6 - R * .55), fill = normalize(R * .9 - F * .45 - U * .15);
  float d = max(dot(n, key), 0.), e = max(dot(n, fill), 0.), h = pow(max(dot(n, normalize(key - rd)), 0.), 40.);
  return c * (.17 + .76 * d + .2 * e) + h * shine;
}
void lay(inout vec4 a, vec3 c, float w){ a.rgb += (1. - a.a) * w * c; a.a += (1. - a.a) * w; }
void regions(vec3 p0, vec3 p1, vec4 a, vec4 b, vec3 rd, inout vec4 acc){ // a region is drawn where the ray enters it
  vec4 enter = step(vec4(.001), show) * step(a, vec4(EDGE)) * step(vec4(EDGE), b);
  if (dot(enter, vec4(1)) < .5) return;
  for (int i = 0; i < 4; i++) {
    vec4 m = vec4(i == 0, i == 1, i == 2, i == 3); if (dot(enter, m) < .5) continue;
    float a1 = dot(a, m), s = dot(show, m);
    vec3 p = mix(p0, p1, clamp((EDGE - a1) / max(dot(b, m) - a1, 1e-4), 0., 1.)), n = nRegion(p, m, 1.3 * vox);
    float w = clamp(s + pow(1. - abs(dot(n, rd)), 2.) * .35, 0., 1.);
    if (s < .6) { float deep = 0.; for (int k = 1; k < 5; k++) deep += dot(G(p + rd * float(k) * 1.6 * vox), m); w *= smoothstep(.9, 2.6, deep); } // a thin skin of a clear region hardly shows
    lay(acc, light(n, rd, ink[i], .28), w);
  }
}
void main(){
  vec3 rd = normalize(F + q.x * lens.x * R + q.y * lens.y * U), inv = 1. / (rd + vec3(equal(rd, vec3(0))) * 1e-7);
  vec3 x = (b0 - eye) * inv, y = (b1 - eye) * inv, lo = min(x, y), hi = max(x, y);
  float t0 = max(max(lo.x, lo.y), max(lo.z, 0.)), t1 = min(min(hi.x, hi.y), hi.z);
  vec4 acc = vec4(0); o = vec4(0, 0, 0, 1); if (t1 <= t0) return;
#ifdef GLASS // one skin only: the brain's own outline, bright where it curves away from the viewer
  vec3 p = eye + rd * t0; float s = 0.; vec4 g = vec4(0); int skins = 0;
  for (float t = t0; t < t1 + dt; t += dt) {
    vec3 p2 = eye + rd * t; float s2 = t < t1 ? S(p2).g : 0.; vec4 g2 = G(p2);
    if (s <= .5 && s2 > .5 && skins < 2) {
      vec3 h = mix(p, p2, (.5 - s) / (s2 - s)), n = nHull(h, 2.6 * vox); float rim = 1. - abs(dot(n, rd));
      if (skins == 0) {
        vec3 d = abs(h - cut) / max(vec3(.35), sqrt(1. - n * n)); float line = 1. - smoothstep(max(.35, .5 * px), max(.95, 1.3 * px), min(d.x, min(d.y, d.z))); // where the three slices meet the surface
        lay(acc, vec3(.86) * (.55 + .45 * max(dot(n, normalize(U - F - R * .5)), 0.)), max(.06 + .72 * pow(rim, 2.2), line * .5));
        vec3 m = normalize(nTissue(h, 2.4 * vox) + .5 * n); float r = 1. - abs(dot(m, rd)); lay(acc, light(m, rd, vec3(1.), .12), .15 + .3 * r * r);
      } else lay(acc, vec3(.86) * (.55 + .45 * max(dot(n, normalize(U - F - R * .5)), 0.)), .18 * pow(rim, 2.));
      skins++;
    }
    regions(p, p2, g, g2, rd, acc);
    if (s > .5 && s2 <= .5) { vec3 n = nHull(p2, 2.6 * vox); lay(acc, vec3(.6), .2 * pow(1. - abs(dot(n, rd)), 2.)); }
    if (acc.a > .985) break;
    p = p2; s = s2; g = g2;
  }
#else // CUTAWAY: the corner nearest the viewer is open down to the crosshair
  vec3 side = sign(eye - cut), c = (cut - eye) * inv, far = mix(vec3(1e6), c, step(rd * side, vec3(-1e-9)));
  float tc = min(far.x, min(far.y, far.z)), t = t0, open = min(tc, t1); vec3 face = vec3(far.x <= tc, far.y <= tc && far.x > tc, far.z <= tc && far.x > tc && far.y > tc);
  if (open > t0) {
    vec3 p = eye + rd * t0; vec4 g = vec4(0);
    for (t = t0; t < open; t += dt) { vec3 p2 = eye + rd * t; vec4 g2 = G(p2); regions(p, p2, g, g2, rd, acc); if (acc.a > .985) break; p = p2; g = g2; }
    t = open;
    vec3 f = eye + rd * (tc + .01);
    if (tc < t1 && S(f).g > .5 && acc.a < .985) {                     // a cut face shows the scan itself
      float v = textureLod(tScan, f * scanA + scanB, 0.).r; vec3 k = textureLod(tMap, vec2(clamp((v - win.x) / (win.y - win.x), 0., 1.) * .996 + .002, .5), 0.).rgb;
      vec4 r = G(f) * step(vec4(.001), show); float w = max(max(r.x, r.y), max(r.z, r.w));
      if (w > .3) { vec3 i = r.x == w ? ink[0] : r.y == w ? ink[1] : r.z == w ? ink[2] : ink[3]; k = mix(k, i, .5 * smoothstep(.34, .5, w)); }
      k *= dot(face, vec3(.8, .9, 1.));
      vec3 d = abs(f - cut) + face * 9.; k = mix(k, vec3(1), .5 * (1. - smoothstep(max(.25, .4 * px), max(.8, 1.1 * px), min(d.x, min(d.y, d.z)))));
      lay(acc, k, 1.);
    }
  }
  if (acc.a < .985) {
    float last = t; bool hit = false;
    for (; t < t1; t += dt) { if (S(eye + rd * t).r > thr) { hit = true; break; } last = t; }
    if (hit) {
      float a = last, b = t; for (int i = 0; i < 5; i++) { float m = (a + b) * .5; if (S(eye + rd * m).r > thr) b = m; else a = m; }
      vec3 p = eye + rd * b, n = nTissue(p, 1.3 * vox); float h = 0., sh = 1.;
      for (int i = 1; i < 6; i++) { float d = float(i) * 1.8 * vox; h += S(p + n * d).r * exp(-float(i) * .25); }
      if (fine == 1) { vec3 key = normalize(U * .8 - F * .6 - R * .55); float m = 0.; for (int i = 1; i < 16; i++) { vec3 w = p + n * 1.5 * vox + key * float(i) * 2.2 * vox; vec3 z = step(vec3(0), (w - cut) * side); m += max(S(w).r - thr * .8, 0.) * (1. - z.x * z.y * z.z); } sh = mix(.45, 1., exp(-m * .7)); }
      lay(acc, light(n, rd, vec3(brain), .05) * mix(.28, 1., exp(-h * .85)) * sh, 1.);
    }
  }
#endif
  o = vec4(acc.rgb, 1);
}`;

  constructor(canvas) {
    this.canvas = canvas; this.sig = {};
    const g = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!g) return;
    this.setUp();
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.sig = {}; this.setUp(); this.onready?.(); });
  }
  setUp() {
    const g = this.gl; g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    this.programs = {}; this.later = g.getExtension('KHR_parallel_shader_compile');
    this.tex = ['tScan', 'tShape', 'tRegion', 'tMap'].map(() => g.createTexture());
    this.fill3(2, new Uint8Array(4), [1, 1, 1], 4);
  }
  /* Compiled on first use, off the main thread where the browser can. Null until it is ready; onready then asks for another frame. */
  program(style) {
    const g = this.gl; let p = this.programs[style];
    if (!p) {
      const make = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); return s; };
      p = this.programs[style] = { id: g.createProgram(), at: {}, ok: false, f: make(g.FRAGMENT_SHADER, View3D.fragment(style.toUpperCase())) };
      g.attachShader(p.id, make(g.VERTEX_SHADER, View3D.vertex)); g.attachShader(p.id, p.f); g.linkProgram(p.id);
    }
    if (!p.ok) {
      if (this.later && !g.getProgramParameter(p.id, this.later.COMPLETION_STATUS_KHR)) { clearTimeout(this.again); this.again = setTimeout(() => this.onready?.(), 60); return null; }
      if (!g.getProgramParameter(p.id, g.LINK_STATUS)) { if (!g.isContextLost()) { console.error(g.getShaderInfoLog(p.f) || g.getProgramInfoLog(p.id)); this.gl = null; this.onfail?.(); } return null; }
      p.ok = true; g.useProgram(p.id); ['tScan', 'tShape', 'tRegion', 'tMap'].forEach((n, i) => g.uniform1i(g.getUniformLocation(p.id, n), i));
    }
    g.useProgram(p.id); return p;
  }
  fill3(slot, data, d, bands) {
    const g = this.gl, T = g.TEXTURE_3D, [inner, fmt] = { 1: [g.R8, g.RED], 2: [g.RG8, g.RG], 4: [g.RGBA8, g.RGBA] }[bands];
    g.activeTexture(g.TEXTURE0 + slot); g.bindTexture(T, this.tex[slot]);
    for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(T, k, g.LINEAR);
    for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T, g.TEXTURE_WRAP_R]) g.texParameteri(T, k, g.CLAMP_TO_EDGE);
    g.texImage3D(T, 0, inner, d[0], d[1], d[2], 0, fmt, g.UNSIGNED_BYTE, data);
  }
  /* The channel shown on the cut faces, as 8 bits over its useful range. */
  scanTexture(scan, ch) {
    const { dim } = scan, k = dim.map(n => Math.ceil(n / 256)), d = dim.map((n, i) => Math.ceil(n / k[i])), out = new Uint8Array(d[0] * d[1] * d[2]);
    const a = ch.data, m = 255 / ((ch.x1 - ch.x0) || 1); let w = 0;
    for (let z = 0; z < d[2]; z++) for (let y = 0; y < d[1]; y++) { let i = dim[0] * (y * k[1] + dim[1] * z * k[2]); for (let x = 0; x < d[0]; x++, i += k[0]) { const v = (a[i] * ch.sl + ch.it - ch.x0) * m; out[w++] = v > 255 ? 255 : v > 0 ? v : 0; } }
    this.fill3(0, out, d, 1); this.scanDim = d; this.scanK = k;
  }
  /* view: az, el, zoom, mode, cut, surface, map, tumour, white, inks, show; px: width and height to draw at */
  draw(scan, ch, view, W, H, fine) {
    const g = this.gl; if (!g || this.lost || !scan.shape) return false;
    const ce = Math.cos(view.el), se = Math.sin(view.el), ca = Math.cos(view.az), sa = Math.sin(view.az), dir = [ce * ca, ce * sa, se], tan = 0.24;
    const R = [-sa, ca, 0], F = dir.map(x => -x), U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]]; this.axes = { R, U };
    const p = this.program(view.mode); if (!p) return false;
    const { canvas } = this, sp = scan.sp, u = n => p.at[n] ??= g.getUniformLocation(p.id, n), v3 = (n, a) => g.uniform3f(u(n), a[0], a[1], a[2]);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    g.viewport(0, 0, W, H);
    if (view.mode === 'cutaway' && this.sig.scan !== ch) { this.scanTexture(scan, ch); this.sig.scan = ch; }
    if (this.sig.shape !== scan.shape) { this.fill3(1, scan.shape.data, scan.shape.dim, 2); this.sig.shape = scan.shape; }
    const f = view.tumour?.fields || null;
    if (this.sig.fields !== f) { f ? this.fill3(2, f.data, f.dim, 4) : this.fill3(2, new Uint8Array(4), [1, 1, 1], 4); this.sig.fields = f; }
    if (this.sig.map !== view.map) {
      g.activeTexture(g.TEXTURE3); g.bindTexture(g.TEXTURE_2D, this.tex[3]);
      for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, g.LINEAR);
      for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 256, 1, 0, g.RGBA, g.UNSIGNED_BYTE, view.map); this.sig.map = view.map;
    }
    // Where each texture sits in the scan: texture = millimetres * A + B.
    const frame = (n, off, dim, k, m) => { v3(n + 'A', dim.map((d, i) => 1 / (sp[i] * k[i] * d))); v3(n + 'B', dim.map((d, i) => ((-0.5 - off[i]) / k[i] + m + 0.5) / d)); };
    frame('shape', scan.off, scan.shape.dim, scan.shape.k, scan.shape.m);
    if (this.scanDim) frame('scan', scan.off, this.scanDim, this.scanK, 0);
    if (f) frame('reg', view.tumour.off, f.dim, f.k, f.m); else { v3('regA', [0, 0, 0]); v3('regB', [0.5, 0.5, 0.5]); }
    const b0 = scan.off.map((o, i) => (o - 2) * sp[i]), b1 = scan.off.map((o, i) => (o + scan.dim[i] + 2) * sp[i]), mid = b0.map((a, i) => (a + b1[i]) / 2);
    const rad = Math.hypot(...b1.map((x, i) => x - b0[i])) / 2 * 0.78, far = rad / tan, s = Math.min(W, H);
    v3('eye', mid.map((m, i) => m + dir[i] * far)); v3('R', R); v3('U', U); v3('F', F); v3('b0', b0); v3('b1', b1); v3('cut', view.cut);
    g.uniform2f(u('lens'), tan / view.zoom * W / s, tan / view.zoom * H / s);
    const n = x => (x - ch.x0) / ((ch.x1 - ch.x0) || 1); g.uniform2f(u('win'), n(ch.lo), n(ch.hi) + 1e-5);
    const vox = Math.min(...sp.map((x, i) => x * scan.shape.k[i]));
    g.uniform1f(u('thr'), view.surface); g.uniform1f(u('dt'), vox * (fine ? 0.65 : 1.3)); g.uniform1f(u('vox'), vox); g.uniform1f(u('px'), 2 * rad / (view.zoom * s)); g.uniform1f(u('brain'), view.white ? 0.5 : 0.9); // a darker brain sets off a white tumour
    g.uniform1i(u('fine'), fine ? 1 : 0);
    g.uniform4f(u('show'), ...view.show); g.uniform3fv(u('ink'), new Float32Array(view.inks.flat()));
    g.drawArrays(g.TRIANGLES, 0, 3);
    return true;
  }
  /* Waits for the last frame and says how long it took, so the page can pick a comfortable size. */
  finish() { const g = this.gl; g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4)); }
}
