/* Estimates the tumour in a scan that has no label file, from its four channels (FLAIR, T1w, T1gd, T2w).
   Three small neural networks run one after the other. The first looks at every 2 mm of brain: brightness in each channel,
   the same smoothed over wider and wider areas, and how it differs from the other side of the head. The second looks again,
   knowing what the first one found nearby. The third redraws the edges at 1 mm. Their weights are in model.js.
   Everything inside estimator runs in the worker and may use nothing from outside it. */
function estimator() {
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

  /* ---------- small grid tools: d is [nx, ny, nz], w is how much brain each cell holds ---------- */
  function soft(a, d) { // [1 2 1] / 4 along each axis; outside counts as empty
    const st = [1, d[0], d[0] * d[1]]; let s = a;
    for (let ax = 0; ax < 3; ax++) {
      const o = new Float32Array(s.length), t = st[ax], n = d[ax], span = t * n;
      for (let b = 0; b < s.length; b += span) for (let r = 0; r < t; r++) {
        let i = b + r, before = 0;
        for (let c = 0; c < n; c++, i += t) { const v = s[i]; o[i] = 0.5 * v + 0.25 * (before + (c < n - 1 ? s[i + t] : 0)); before = v; }
      }
      s = o;
    }
    return s;
  }
  function half(a, d, D) { // sums 2 x 2 x 2 cells into one
    const o = new Float32Array(D[0] * D[1] * D[2]);
    for (let z = 0, i = 0; z < d[2]; z++) for (let y = 0; y < d[1]; y++) { const b = D[0] * ((y >> 1) + D[1] * (z >> 1)); for (let x = 0; x < d[0]; x++, i++) o[b + (x >> 1)] += a[i]; }
    return o;
  }
  function twice(a, d, D) { // back to a grid of twice the size, blending between cells
    const o = new Float32Array(D[0] * D[1] * D[2]), at = [0, 1, 2].map(k => { const lo = new Int32Array(D[k]), hi = new Int32Array(D[k]), f = new Float32Array(D[k]); for (let i = 0; i < D[k]; i++) { const p = clamp((i + 0.5) / 2 - 0.5, 0, d[k] - 1); lo[i] = p | 0; hi[i] = Math.min(d[k] - 1, lo[i] + 1); f[i] = p - lo[i]; } return { lo, hi, f }; });
    const [X, Y, Z] = at, nx = d[0], p = d[0] * d[1];
    for (let z = 0, i = 0; z < D[2]; z++) for (let y = 0; y < D[1]; y++) {
      const a00 = Z.lo[z] * p + Y.lo[y] * nx, a01 = Z.lo[z] * p + Y.hi[y] * nx, a10 = Z.hi[z] * p + Y.lo[y] * nx, a11 = Z.hi[z] * p + Y.hi[y] * nx, fy = Y.f[y], fz = Z.f[z], c00 = (1 - fz) * (1 - fy), c01 = (1 - fz) * fy, c10 = fz * (1 - fy), c11 = fz * fy;
      for (let x = 0; x < D[0]; x++, i++) { const l = X.lo[x], h = X.hi[x], g = X.f[x]; o[i] = (1 - g) * (c00 * a[a00 + l] + c01 * a[a01 + l] + c10 * a[a10 + l] + c11 * a[a11 + l]) + g * (c00 * a[a00 + h] + c01 * a[a01 + h] + c10 * a[a10 + h] + c11 * a[a11 + h]); }
    }
    return o;
  }
  const over = (a, w) => { const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = w[i] > 1e-3 ? a[i] / w[i] : 0; return o; };
  /* The brain's own weights at 2, 4, 8 and 16 mm, shared by every map that is smoothed. */
  function frame(w, d) {
    const L = [{ d, w }];
    for (let k = 0; k < 4; k++) { const l = L[k]; l.b = soft(soft(l.w, l.d), l.d); if (k < 3) { const D = l.d.map(n => (n + 1) >> 1); L.push({ d: D, w: half(l.b, l.d, D).map(v => v / 8) }); } }
    return L;
  }
  /* One map smoothed over about 2, 4, 8 and 16 mm of brain, all on the first grid. */
  function wider(v, L, from = 0, to = 3) {
    const out = []; let s = new Float32Array(v.length); for (let i = 0; i < v.length; i++) s[i] = v[i] * L[0].w[i];
    for (let k = 0; k <= to; k++) {
      s = soft(soft(s, L[k].d), L[k].d);
      if (k >= from) { let u = over(s, L[k].b); for (let j = k; j > 0; j--) u = twice(u, L[j].d, L[j - 1].d); out.push(u); }
      if (k < to) { s = half(s, L[k].d, L[k + 1].d); for (let i = 0; i < s.length; i++) s[i] /= 8; }
    }
    return out;
  }

  /* ---------- the scan, evened out ---------- */
  function levels(a, inside) { // a channel's middle and spread over the brain, so scanners can be compared
    let lo = Infinity, hi = -Infinity, n = 0; for (let i = 0; i < a.length; i++) if (inside[i]) { const v = a[i]; n++; if (v < lo) lo = v; if (v > hi) hi = v; }
    const whole = !(a instanceof Float32Array || a instanceof Float64Array) && hi - lo < 65536, k = whole ? 1 : 4095 / ((hi - lo) || 1), H = new Uint32Array(whole ? hi - lo + 1 : 4096);
    for (let i = 0; i < a.length; i++) if (inside[i]) H[Math.round((a[i] - lo) * k)]++;
    const at = q => { let t = q * n; for (let i = 0; i < H.length; i++) { if (t <= H[i]) return lo + (i - 0.5 + t / (H[i] || 1)) / k; t -= H[i]; } return hi; };
    return { mid: at(0.5), wide: Math.max((at(0.75) - at(0.25)) / 1.349, 1e-6 + (hi - lo) * 1e-4) };
  }
  function start(ch, dim) {
    const n = dim[0] * dim[1] * dim[2], inside = new Uint8Array(n); for (let i = 0; i < n; i++) inside[i] = (ch[0][i] !== 0) + (ch[1][i] !== 0) + (ch[2][i] !== 0) + (ch[3][i] !== 0) >= 3 ? 1 : 0;
    const norm = ch.map(a => levels(a, inside)), d = dim.map(v => (v + 1) >> 1), m = d[0] * d[1] * d[2], count = new Float32Array(m), z = ch.map(() => new Float32Array(m));
    for (let k = 0, i = 0; k < dim[2]; k++) for (let j = 0; j < dim[1]; j++) { const b = d[0] * ((j >> 1) + d[1] * (k >> 1)); for (let x = 0; x < dim[0]; x++, i++) if (inside[i]) { const c = b + (x >> 1); count[c]++; for (let q = 0; q < 4; q++) z[q][c] += clamp((ch[q][i] - norm[q].mid) / norm[q].wide, -6, 12); } }
    const w = new Float32Array(m), cells = []; for (let i = 0; i < m; i++) { w[i] = count[i] / 8; if (count[i]) for (let q = 0; q < 4; q++) z[q][i] /= count[i]; if (count[i] >= 4) cells.push(i); }
    return { dim, inside, norm, d, w, z, cells: Int32Array.from(cells) };
  }
  /* The plane between the two halves of the head: where the T1w picture best matches its mirror image. */
  function middle(t1, w, d) {
    let sum = 0, all = 0; for (let i = 0; i < w.length; i++) { sum += w[i] * (i % d[0]); all += w[i]; } const near = Math.round(2 * sum / all); let best = -Infinity, at = near;
    for (let c = near - 6; c <= near + 6; c++) {
      let sab = 0, sa = 0, sb = 0, saa = 0, sbb = 0, n = 0;
      for (let r = 0; r < w.length; r += d[0]) for (let x = Math.max(0, c - d[0] + 1); x < d[0] && x <= c; x++) { const i = r + x, j = r + c - x; if (w[i] < 0.5 || w[j] < 0.5) continue; const a = t1[i], b = t1[j]; n++; sa += a; sb += b; sab += a * b; saa += a * a; sbb += b * b; }
      const q = n > 1000 ? (sab - sa * sb / n) / Math.sqrt((saa - sa * sa / n) * (sbb - sb * sb / n) + 1e-9) : -1; if (q > best) { best = q; at = c; }
    }
    return at;
  }
  /* What the first network sees: 33 maps on the 2 mm grid. */
  function look(s) {
    const { d, w, z } = s, L = s.L = frame(w, d), F = [], first = [];
    for (let q = 0; q < 4; q++) { const [a, b, c, e] = wider(z[q], L); first.push([a, b]); F.push(z[q], a, b, c, e); }
    const c = s.mirror = middle(first[1][0], w, d);
    for (let q = 0; q < 4; q++) for (const a of first[q]) { const o = new Float32Array(a.length); for (let r = 0; r < a.length; r += d[0]) for (let x = 0; x < d[0]; x++) { const m = c - x; o[r + x] = m >= 0 && m < d[0] && w[r + m] > 0.2 ? a[r + x] - a[r + m] : 0; } F.push(o); }
    const lo = [1e9, 1e9, 1e9], hi = [-1, -1, -1]; for (const i of s.cells) { const p = [i % d[0], (i / d[0] | 0) % d[1], i / (d[0] * d[1]) | 0]; for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; } }
    const X = new Float32Array(w.length), Y = new Float32Array(w.length), Z = new Float32Array(w.length); for (const i of s.cells) { X[i] = Math.abs(i % d[0] - c / 2) / 35; Y[i] = ((i / d[0] | 0) % d[1] - lo[1]) / (hi[1] - lo[1] || 1); Z[i] = ((i / (d[0] * d[1]) | 0) - lo[2]) / (hi[2] - lo[2] || 1); }
    F.push(X, Y, Z); for (const k of [2, 3]) { let u = L[k].b; for (let j = k; j > 0; j--) u = twice(u, L[j].d, L[j - 1].d); F.push(u); } // how deep inside the brain
    return s.F = F;
  }
  /* ---------- a small network: standardise, two hidden layers, four probabilities ---------- */
  function think(net, F, cells) {
    const K = net.mean.length, n1 = net.b[0].length, n2 = net.b[1].length, f = a => Float64Array.from(a), turn = (W, r, c) => { const o = new Float64Array(r * c); for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) o[j * r + i] = W[i * c + j]; return o; };
    const A = f(net.W[0]), B = turn(net.W[1], n2, n1), C = turn(net.W[2], 4, n2), a0 = f(net.b[0]), b0 = f(net.b[1]), c0 = f(net.b[2]), mean = f(net.mean), scale = f(net.scale), out = new Float32Array(cells.length * 4), x = new Float64Array(K), g = new Float64Array(n2), o = new Float64Array(4), K4 = K & ~3;
    for (let q = 0; q < cells.length; q++) { // loops are unrolled by four, and a hidden unit that is off is skipped
      const i = cells[q]; for (let k = 0; k < K; k++) x[k] = (F[k][i] - mean[k]) * scale[k]; g.set(b0); o.set(c0);
      for (let j = 0, w = 0; j < n1; j++) {
        let t = a0[j], u = 0, v = 0, z = 0, k = 0; for (; k < K4; k += 4, w += 4) { t += A[w] * x[k]; u += A[w + 1] * x[k + 1]; v += A[w + 2] * x[k + 2]; z += A[w + 3] * x[k + 3]; } for (; k < K; k++, w++) t += A[w] * x[k]; t += u + v + z;
        if (t > 0) for (let m = 0, r = j * n2; m < n2; m += 4, r += 4) { g[m] += B[r] * t; g[m + 1] += B[r + 1] * t; g[m + 2] += B[r + 2] * t; g[m + 3] += B[r + 3] * t; }
      }
      for (let j = 0; j < n2; j++) { const t = g[j]; if (t > 0) { const r = 4 * j; o[0] += C[r] * t; o[1] += C[r + 1] * t; o[2] += C[r + 2] * t; o[3] += C[r + 3] * t; } }
      const top = Math.max(o[0], o[1], o[2], o[3]), e0 = Math.exp(o[0] - top), e1 = Math.exp(o[1] - top), e2 = Math.exp(o[2] - top), e3 = Math.exp(o[3] - top), s = 1 / (e0 + e1 + e2 + e3), r = 4 * q; out[r] = e0 * s; out[r + 1] = e1 * s; out[r + 2] = e2 * s; out[r + 3] = e3 * s;
    }
    return out;
  }
  const spread = (P, cells, n) => [0, 1, 2, 3].map(k => { const o = new Float32Array(n); if (!k) o.fill(1); for (let q = 0; q < cells.length; q++) o[cells[q]] = P[4 * q + k]; return o; });
  /* What the second network sees on top: the first one's answer here and around, and next to the strongest place in the scan. */
  function recall(s, P) {
    const p = spread(P, s.cells, s.w.length), whole = p[0].map(v => 1 - v), heart = p[2].map((v, i) => v + p[3][i]), F = [whole, heart, p[3]], around = [whole, heart, p[3]].map(m => wider(m, s.L)); for (const a of around) F.push(...a);
    const wide = around[0][2]; let top = 1e-6; for (const i of s.cells) if (wide[i] > top) top = wide[i]; F.push(wide.map(v => v / top)); return [...s.F, ...F];
  }
  /* What the third network sees, at 1 mm: raw and lightly smoothed brightness, the area around, and the second one's answer. */
  function close(s, ch, P) {
    const { dim, d, inside, norm } = s, n = inside.length, p = spread(P, s.cells, s.w.length).map(v => twice(v, d, dim)), near = [], F = [], zero = new Float32Array(n); for (let i = 0; i < n; i++) if (inside[i] && 1 - p[0][i] > 0.12) near.push(i);
    const w = Float32Array.from(inside), b = soft(w, dim);
    for (let q = 0; q < 4; q++) { const z = new Float32Array(n), { mid, wide } = norm[q], a = ch[q]; for (let i = 0; i < n; i++) if (inside[i]) z[i] = clamp((a[i] - mid) / wide, -6, 12); F.push(z, over(soft(z, dim), b), twice(s.F[5 * q + 1], d, dim), twice(s.F[5 * q + 2], d, dim)); }
    F.push(...p); return { F, cells: Int32Array.from(near) };
  }
  /* Connected pieces of a mask, largest first. */
  function pieces(m, d) {
    const st = [1, d[0], d[0] * d[1]], seen = new Uint8Array(m.length), out = [], q = new Int32Array(m.length);
    for (let s = 0; s < m.length; s++) {
      if (!m[s] || seen[s]) continue; let a = 0, b = 0; q[b++] = s; seen[s] = 1;
      while (a < b) { const i = q[a++], x = i % d[0], y = (i / d[0] | 0) % d[1], z = i / st[2] | 0; if (x && m[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; q[b++] = i - 1; } if (x < d[0] - 1 && m[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; q[b++] = i + 1; } if (y && m[i - st[1]] && !seen[i - st[1]]) { seen[i - st[1]] = 1; q[b++] = i - st[1]; } if (y < d[1] - 1 && m[i + st[1]] && !seen[i + st[1]]) { seen[i + st[1]] = 1; q[b++] = i + st[1]; } if (z && m[i - st[2]] && !seen[i - st[2]]) { seen[i - st[2]] = 1; q[b++] = i - st[2]; } if (z < d[2] - 1 && m[i + st[2]] && !seen[i + st[2]]) { seen[i + st[2]] = 1; q[b++] = i + st[2]; } }
      out.push(q.slice(0, b));
    }
    return out.sort((a, b) => b.length - a.length);
  }
  /* From probabilities to regions. Small stray pieces far weaker than the main one are dropped. */
  function settle(s, c, P, rule) {
    const { dim } = s, out = new Uint8Array(s.inside.length), sure = new Float32Array(out.length);
    for (let q = 0; q < c.cells.length; q++) { const i = c.cells[q], [a, b, e, f] = [P[4 * q], P[4 * q + 1], P[4 * q + 2], P[4 * q + 3]]; sure[i] = 1 - a; if (1 - a < rule.whole) continue; out[i] = e + f < rule.core * (b + e + f) ? 1 : f >= rule.enh * (e + f) ? 3 : 2; }
    const all = pieces(out, dim), keep = all.filter((p, i) => { if (p.length < rule.least) return false; if (!i) return true; let t = 0; for (const v of p) t += sure[v]; return p.length > rule.share * all[0].length && t / p.length > rule.sure; }), done = new Uint8Array(out.length); let n = 0, t = 0; for (const p of keep) for (const i of p) { done[i] = out[i]; n++; t += sure[i]; } done.sure = n ? t / n : 0; // how certain the networks are, on average, of what they mark
    return done;
  }
  /* ch: the four channels in the order FLAIR, T1w, T1gd, T2w; dim: their size. Gives 1 edema, 2 non-enhancing, 3 enhancing. */
  function run(ch, dim, model) {
    const s = start(ch, dim); look(s); const one = think(model.nets[0], s.F, s.cells), two = think(model.nets[1], recall(s, one), s.cells), c = close(s, ch, two), three = think(model.nets[2], c.F, c.cells);
    return settle(s, c, three, model.rule);
  }
  /* Weights travel as 16-bit whole numbers in text. */
  function unpack(m) {
    const read = (t, k) => { const b = atob(t), o = new Float32Array(b.length / 2); for (let i = 0; i < o.length; i++) { const v = b.charCodeAt(2 * i) | b.charCodeAt(2 * i + 1) << 8; o[i] = (v > 32767 ? v - 65536 : v) * k; } return o; };
    return { rule: m.rule, nets: m.nets.map(n => ({ mean: n.mean, scale: n.scale, W: n.W.map(([t, k]) => read(t, k)), b: n.b.map(([t, k]) => read(t, k)) })) };
  }
  return { start, look, think, recall, close, settle, run, unpack, pieces };
}
if (typeof module === 'object') module.exports = estimator;
