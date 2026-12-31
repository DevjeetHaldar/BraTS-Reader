/* Reads NIfTI scans (.nii, .nii.gz) in a background worker, so the page never freezes.
   Everything inside readerCore runs in the worker and may use nothing from outside it. */
function readerCore() {
  const TYPES = {
    2: ['uint8', Uint8Array], 4: ['int16', Int16Array], 8: ['int32', Int32Array], 16: ['float32', Float32Array],
    64: ['float64', Float64Array], 256: ['int8', Int8Array], 512: ['uint16', Uint16Array], 768: ['uint32', Uint32Array],
    1024: ['int64', BigInt64Array], 1280: ['uint64', BigUint64Array]
  };
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

  /* ---------- header ---------- */
  function readHeader(u8) {
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let le = true, two = false;
    if (v.getInt32(0, true) === 348) { /* NIfTI-1, little-endian */ }
    else if (v.getInt32(0, true) === 540) two = true;
    else if (v.getInt32(0) === 348) le = false;
    else if (v.getInt32(0) === 540) { two = true; le = false; }
    else throw new Error('is not a NIfTI file');
    const i2 = o => v.getInt16(o, le), i4 = o => v.getInt32(o, le), f4 = o => v.getFloat32(o, le), f8 = o => v.getFloat64(o, le);
    const i8 = o => Number(v.getBigInt64(o, le));
    const run = (n, f) => Array.from({ length: n }, (_, i) => f(i));
    const text = (o, n) => String.fromCharCode(...u8.subarray(o, o + n)).split('\0')[0].trim();
    const h = two
      ? { dim: run(8, i => i8(16 + 8 * i)), type: i2(12), pix: run(8, i => f8(104 + 8 * i)), at: i8(168), sl: f8(176), it: f8(184), note: text(240, 80), q: i4(344), s: i4(348), quat: run(3, i => f8(352 + 8 * i)), shift: run(3, i => f8(376 + 8 * i)), rows: run(12, i => f8(400 + 8 * i)), units: i4(500) & 7 }
      : { dim: run(8, i => i2(40 + 2 * i)), type: i2(70), pix: run(8, i => f4(76 + 4 * i)), at: f4(108), sl: f4(112), it: f4(116), note: text(148, 80), q: i2(252), s: i2(254), quat: run(3, i => f4(256 + 4 * i)), shift: run(3, i => f4(268 + 4 * i)), rows: run(12, i => f4(280 + 4 * i)), units: v.getUint8(123) & 7, magic: text(344, 4) };
    if (h.magic === 'ni1') throw new Error('holds only a header; its image data is in a separate .img file');
    if (!TYPES[h.type]) throw new Error('stores its values as type ' + h.type + ', which this reader cannot open');
    const n = clamp(h.dim[0], 1, 7);
    h.dims = run(3, i => i < n ? Math.max(1, h.dim[i + 1]) : 1);
    h.nt = 1; for (let i = 4; i <= n; i++) h.nt *= Math.max(1, h.dim[i]);
    h.count = h.dims[0] * h.dims[1] * h.dims[2] * h.nt;
    h.bytes = h.count * TYPES[h.type][1].BYTES_PER_ELEMENT;
    h.le = le; h.version = two ? 2 : 1; h.typeName = TYPES[h.type][0];
    if (!isFinite(h.sl) || h.sl === 0) { h.sl = 1; h.it = 0; }
    if (!isFinite(h.it)) h.it = 0;
    // The affine: sform first, then qform, then plain spacing.
    const k = h.units === 1 ? 1000 : h.units === 3 ? 0.001 : 1, p = run(3, i => Math.abs(h.pix[i + 1]) || 1);
    let M;
    if (h.s > 0) { M = [h.rows.slice(0, 4), h.rows.slice(4, 8), h.rows.slice(8, 12)]; h.from = 'sform'; }
    else if (h.q > 0) {
      const [b, c, d] = h.quat, a = Math.sqrt(Math.max(0, 1 - b * b - c * c - d * d)), f = h.pix[0] < 0 ? -1 : 1;
      M = [[a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c)],
           [2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b)],
           [2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - b * b - c * c]]
        .map((r, i) => [r[0] * p[0], r[1] * p[1], r[2] * p[2] * f, h.shift[i]]);
      h.from = 'qform';
    } else { M = [[p[0], 0, 0, 0], [0, p[1], 0, 0], [0, 0, p[2], 0]]; h.from = ''; }
    h.M = M.map(r => r.map(x => x * k));
    return h;
  }

  /* Which file axis runs to the right, front and top of the head, and whether it runs backwards. */
  function orient(h) {
    const M = h.M, len = [0, 1, 2].map(c => Math.hypot(M[0][c], M[1][c], M[2][c]) || 1);
    let best = -1, perm = [0, 1, 2];
    for (const p of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const s = p.reduce((t, c, r) => t + Math.abs(M[r][c]) / len[c], 0);
      if (s > best + 1e-6) { best = s; perm = p; }
    }
    const fs = [1, h.dims[0], h.dims[0] * h.dims[1]], sign = perm.map((c, r) => M[r][c] < 0 ? -1 : 1), D = perm.map(c => h.dims[c]);
    return {
      perm, sign, D, sp: perm.map(c => len[c]),
      step: perm.map((c, r) => sign[r] * fs[c]),
      base: perm.reduce((t, c, r) => t + (sign[r] < 0 ? (D[r] - 1) * fs[c] : 0), 0)
    };
  }
  const brief = h => ({ dims: h.dims, nt: h.nt, M: h.M, typeName: h.typeName, version: h.version, le: h.le, sl: h.sl, it: h.it, from: h.from, note: h.note });

  /* ---------- decompress ---------- */
  async function load(file, tell) {
    const first = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    let s = file.stream();
    if (first[0] === 31 && first[1] === 139) s = s.pipeThrough(new DecompressionStream('gzip'));
    const rd = s.getReader();
    let early = [], n = 0, h = null, buf = null, at = 0, told = 0;
    const begin = () => {
      const all = new Uint8Array(n); let o = 0;
      for (const c of early) { all.set(c, o); o += c.length; }
      if (n < 348) throw new Error('is too short to be a NIfTI file');
      h = readHeader(all);
      buf = new Uint8Array(h.at + h.bytes);
      const c = all.subarray(0, buf.length); buf.set(c); at = c.length; early = null;
    };
    try {
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        if (!buf) { early.push(value); n += value.length; if (n >= 560) begin(); }
        else { const c = value.length > buf.length - at ? value.subarray(0, buf.length - at) : value; buf.set(c, at); at += c.length; }
        if (buf) {
          if (at >= buf.length) { rd.cancel().catch(() => {}); break; }
          if (at / buf.length - told > 0.04) { told = at / buf.length; tell(told); }
        }
      }
      if (!buf) begin();
    } catch (e) {
      if (buf && !(e instanceof RangeError)) throw new Error('is damaged or incomplete: only ' + Math.floor(at / buf.length * 100) + '% of it could be read');
      throw e;
    }
    if (at < buf.length) throw new Error('stops early: only ' + Math.floor(at / buf.length * 100) + '% of its image data is there');
    const T = TYPES[h.type][1], z = T.BYTES_PER_ELEMENT;
    if (!h.le && z > 1) for (let i = h.at; i + z <= buf.length; i += z) for (let a = i, b = i + z - 1; a < b; a++, b--) { const t = buf[a]; buf[a] = buf[b]; buf[b] = t; }
    let arr = h.at % z ? new T(buf.slice(h.at).buffer, 0, h.count) : new T(buf.buffer, h.at, h.count);
    if (z === 8 && typeof arr[0] === 'bigint') arr = Float64Array.from(arr, Number);
    return { h, arr };
  }

  /* ---------- image: crop to the head, keep exact values, measure each channel ---------- */
  function image(h, arr) {
    const o = orient(h), [n0, n1, n2] = h.dims, nv = n0 * n1 * n2, lo = [n0, n1, n2], hi = [-1, -1, -1], found = [];
    const corners = [0, n0 - 1, n0 * (n1 - 1), n0 * n1 - 1].flatMap(c => [c, c + n0 * n1 * (n2 - 1)]);
    let cropped = true;
    for (let t = 0; t < h.nt; t++) {
      const a = arr.subarray(t * nv, (t + 1) * nv), bg = a[0], same = corners.every(c => a[c] === bg);
      let mn = Infinity, mx = -Infinity, whole = true, held = 0;
      for (let k = 0, i = 0; k < n2; k++) for (let j = 0; j < n1; j++) {
        let l = -1, r = -1;
        for (let x = 0; x < n0; x++, i++) {
          const v = a[i];
          if (v === bg) continue;
          if (v !== v) { whole = false; continue; }
          if (l < 0) l = x; r = x; held++;
          if (v < mn) mn = v; if (v > mx) mx = v;
          if (whole && v !== Math.round(v)) whole = false;
        }
        if (l >= 0) {
          if (l < lo[0]) lo[0] = l; if (r > hi[0]) hi[0] = r;
          if (j < lo[1]) lo[1] = j; if (j > hi[1]) hi[1] = j;
          if (k < lo[2]) lo[2] = k; if (k > hi[2]) hi[2] = k;
        }
      }
      if (!held) { mn = mx = bg === bg ? bg : 0; }
      const empty = same && held < nv * 0.85 && bg <= mn; // a plain backdrop fills the corners
      if (!empty) { cropped = false; if (bg === bg) { mn = Math.min(mn, bg); mx = Math.max(mx, bg); if (bg !== Math.round(bg)) whole = false; } }
      found.push({ a, bg: empty ? bg : null, mn, mx, whole });
    }
    if (!cropped || hi[0] < 0) { lo.fill(0); hi[0] = n0 - 1; hi[1] = n1 - 1; hi[2] = n2 - 1; }
    // The same box along right, front and top.
    const off = [], dim = [];
    o.perm.forEach((c, r) => { const a = o.sign[r] > 0 ? lo[c] : h.dims[c] - 1 - hi[c]; off[r] = a; dim[r] = hi[c] - lo[c] + 1; });
    const ch = found.map(f => {
      const low = f.bg == null ? f.mn : Math.min(f.mn, f.bg);
      const T = f.whole && low >= 0 && f.mx <= 65535 ? Uint16Array : f.whole && low >= -32768 && f.mx <= 32767 ? Int16Array : Float32Array;
      const out = new T(dim[0] * dim[1] * dim[2]), hole = f.bg == null ? f.mn : f.bg;
      let w = 0;
      for (let z = 0; z < dim[2]; z++) for (let y = 0; y < dim[1]; y++) {
        let i = o.base + off[0] * o.step[0] + (off[1] + y) * o.step[1] + (off[2] + z) * o.step[2];
        for (let x = 0; x < dim[0]; x++, i += o.step[0]) { const v = f.a[i]; out[w++] = v === v ? v : hole; }
      }
      return measure(out, f.bg, h.sl, h.it);
    });
    return { head: brief(h), D: o.D, sp: o.sp, perm: o.perm, sign: o.sign, off, dim, ch };
  }

  function measure(a, bg, sl, it) {
    let mn = Infinity, mx = -Infinity, whole = !(a instanceof Float32Array), n = 0;
    for (let i = 0; i < a.length; i++) { const v = a[i]; if (v === bg) continue; n++; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (!n) { mn = bg || 0; mx = mn + 1; }
    const N = whole && mx - mn < 65536 ? mx - mn + 1 : 8192, k = N > 1 ? (N - 1) / ((mx - mn) || 1) : 1, H = new Uint32Array(N);
    for (let i = 0; i < a.length; i++) { const v = a[i]; if (v !== bg) H[Math.round((v - mn) * k)]++; }
    const at = q => { let t = q * n; for (let i = 0; i < N; i++) { t -= H[i]; if (t <= 0) return mn + i / k; } return mx; };
    const real = x => x * sl + it, order = (x, y) => x < y ? [x, y] : [y, x];
    const [min, max] = order(real(mn), real(mx));
    let [lo0, hi0] = order(real(at(0.01)), real(at(0.995)));
    if (!(hi0 > lo0)) { lo0 = min; hi0 = max > min ? max : min + 1; }
    const far = order(real(at(0.0005)), real(at(0.9995)));
    const x0 = bg == null ? min : Math.min(real(bg), min), end = Math.max(hi0, Math.min(max, far[1] + (far[1] - x0) * 0.06));
    // About 150 bars. For whole numbers each bar spans the same count of values, or false spikes appear.
    const unit = Math.abs(sl) || 1; let w = (end - x0) / 150 || 1;
    if (whole) w = Math.max(1, Math.ceil(w / unit)) * unit;
    const nb = Math.max(1, Math.ceil((end - x0) / w)), x1 = x0 + nb * w, bins = new Float32Array(nb);
    for (let i = 0; i < N; i++) if (H[i]) { const b = Math.floor((real(mn + i / k) - x0) / w + 1e-6); if (b >= 0 && b < nb) bins[b] += H[i]; else if (b === nb) bins[nb - 1] += H[i]; }
    return { data: a, bg, sl, it, min, max, lo0, hi0, mid: real(at(0.5)), x0, x1, bins, n };
  }

  /* ---------- shapes for the 3D view ---------- */
  function blur5(a, d) { // a small Gaussian along each axis
    const [nx, ny, nz] = d, p = nx * ny; let s = a, o = new Uint8Array(a.length);
    for (let i = 2, n = a.length - 2; i < n; i++) o[i] = (s[i - 2] + s[i + 2] + 4 * (s[i - 1] + s[i + 1]) + 6 * s[i] + 8) >> 4;
    s = o; o = new Uint8Array(a.length);
    for (let i = 2 * nx, n = a.length - 2 * nx; i < n; i++) o[i] = (s[i - 2 * nx] + s[i + 2 * nx] + 4 * (s[i - nx] + s[i + nx]) + 6 * s[i] + 8) >> 4;
    s = o; o = new Uint8Array(a.length);
    for (let i = 2 * p, n = a.length - 2 * p; i < n; i++) o[i] = (s[i - 2 * p] + s[i + 2 * p] + 4 * (s[i - p] + s[i + p]) + 6 * s[i] + 8) >> 4;
    return o;
  }
  function shape(ch, dim) { // red: tissue brightness, green: the head's outline, both softened, with an empty margin
    const k = dim.map(n => Math.ceil(n / 256)), m = 4, d = dim.map((n, i) => Math.ceil(n / k[i]) + 2 * m), n = d[0] * d[1] * d[2];
    let t = new Uint8Array(n), s = new Uint8Array(n);
    const { data: a, bg, sl, it } = ch, lo = ch.lo0, g = 255 / (((ch.mid - lo) || (ch.hi0 - lo) || 1) * 1.6);
    for (let z = m; z < d[2] - m; z++) for (let y = m; y < d[1] - m; y++) {
      let w = m + d[0] * (y + d[1] * z), i = dim[0] * ((y - m) * k[1] + dim[1] * (z - m) * k[2]);
      for (let x = m; x < d[0] - m; x++, w++, i += k[0]) { const v = a[i]; if (v === bg) continue; const q = (v * sl + it - lo) * g; t[w] = q > 255 ? 255 : q > 0 ? q : 0; s[w] = bg == null ? (q > 70 ? 255 : 0) : 255; }
    }
    t = blur5(t, d); s = blur5(blur5(blur5(s, d), d), d);
    const data = new Uint8Array(2 * n);
    for (let i = 0; i < n; i++) { data[2 * i] = t[i]; data[2 * i + 1] = s[i]; }
    return { data, dim: d, k, m };
  }
  function outline(ch, D, off, dim) { // how many head voxels each slice holds, along each axis
    const out = D.map(n => new Uint32Array(n)), a = ch.data; let i = 0;
    for (let z = 0; z < dim[2]; z++) for (let y = 0; y < dim[1]; y++) for (let x = 0; x < dim[0]; x++, i++)
      if (a[i] !== ch.bg) { out[0][off[0] + x]++; out[1][off[1] + y]++; out[2][off[2] + z]++; }
    return out;
  }

  /* ---------- segmentation ---------- */
  function regions(at, dims, sp, head) { // at(x, y, z) yields the label value; dims is right, front, top
    const [nx, ny, nz] = dims, lo = [nx, ny, nz], hi = [-1, -1, -1], seen = new Map();
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
      const row = at(y, z);
      for (let x = 0; x < nx; x++) {
        const v = row(x); if (!v) continue;
        seen.set(v, (seen.get(v) || 0) + 1);
        if (x < lo[0]) lo[0] = x; if (x > hi[0]) hi[0] = x; if (y < lo[1]) lo[1] = y; if (y > hi[1]) hi[1] = y; if (z < lo[2]) lo[2] = z; if (z > hi[2]) hi[2] = z;
      }
    }
    if (seen.size > 250) throw new Error('has ' + seen.size + ' different values, so it looks like a scan rather than a segmentation');
    const vals = [...seen.keys()].sort((a, b) => a - b), K = vals.length, id = new Map(vals.map((v, i) => [v, i + 1])), ml = sp[0] * sp[1] * sp[2] / 1000;
    if (!K) return { vals: [], off: [0, 0, 0], dim: [1, 1, 1], data: new Uint8Array(1), D: dims, sp, head };
    const dim = lo.map((l, i) => hi[i] - l + 1), data = new Uint8Array(dim[0] * dim[1] * dim[2]);
    for (let z = 0, w = 0; z < dim[2]; z++) for (let y = 0; y < dim[1]; y++) {
      const row = at(lo[1] + y, lo[2] + z);
      for (let x = 0; x < dim[0]; x++, w++) {
        const v = row(lo[0] + x); if (!v) continue;
        data[w] = id.get(v);
      }
    }
    // Where to send the crosshair: the largest axial slice, then the voxel nearest the middle of it.
    const seat = inside => {
      let bz = 0, most = -1; const p = dim[0] * dim[1];
      for (let z = 0; z < dim[2]; z++) { let c = 0; for (let i = z * p; i < (z + 1) * p; i++) if (inside(data[i])) c++; if (c > most) { most = c; bz = z; } }
      let sx = 0, sy = 0, c = 0;
      for (let y = 0, i = bz * p; y < dim[1]; y++) for (let x = 0; x < dim[0]; x++, i++) if (inside(data[i])) { sx += x; sy += y; c++; }
      sx /= c; sy /= c; let near = Infinity, got = [0, 0, 0];
      for (let y = 0, i = bz * p; y < dim[1]; y++) for (let x = 0; x < dim[0]; x++, i++) if (inside(data[i])) { const d = (x - sx) ** 2 + (y - sy) ** 2; if (d < near) { near = d; got = [lo[0] + x, lo[1] + y, lo[2] + bz]; } }
      return got;
    };
    const list = vals.map((v, i) => ({ v, n: seen.get(v), ml: seen.get(v) * ml, at: seat(k => k === i + 1) }));
    // Softened shapes of up to four regions, for the 3D view.
    const st = dim.map(n => Math.ceil(n / 192)), m = 4, d = dim.map((n, i) => Math.ceil(n / st[i]) + 2 * m), fields = new Uint8Array(4 * d[0] * d[1] * d[2]);
    for (let c = 0; c < Math.min(4, K); c++) {
      let f = new Uint8Array(d[0] * d[1] * d[2]);
      for (let z = m; z < d[2] - m; z++) for (let y = m; y < d[1] - m; y++) for (let x = m; x < d[0] - m; x++)
        if (data[Math.min(dim[0] - 1, (x - m) * st[0]) + dim[0] * (Math.min(dim[1] - 1, (y - m) * st[1]) + dim[1] * Math.min(dim[2] - 1, (z - m) * st[2]))] === c + 1) f[x + d[0] * (y + d[1] * z)] = 255;
      f = blur5(f, d);
      for (let i = 0; i < f.length; i++) fields[4 * i + c] = f[i];
    }
    return { vals: list, off: lo, dim, data, D: dims, sp, head, seat: seat(k => k > (K > 1 ? 1 : 0)), fields: { data: fields, dim: d, k: st, m } };
  }
  function labels(h, arr) {
    const o = orient(h);
    return regions((y, z) => { const b = o.base + y * o.step[1] + z * o.step[2], s = o.step[0]; return x => { const v = arr[b + x * s]; return v === v ? Math.round(v * h.sl + h.it) : 0; }; }, o.D, o.sp, brief(h));
  }

  /* Volumes only, for the case list. Label files are tiny on disk, so hundreds take seconds. */
  async function volumes(file) {
    const { h, arr } = await load(file, () => {}), n = new Map(), a = arr, ml = [0, 1, 2].reduce((t, c) => t * Math.hypot(h.M[0][c], h.M[1][c], h.M[2][c]), 1) / 1000;
    let last = 0, run = 0;
    const put = () => { if (last && run) { const v = Math.round(last * h.sl + h.it); if (v) n.set(v, (n.get(v) || 0) + run); } };
    for (let i = 0; i < a.length; i++) { const v = a[i]; if (v === last) run++; else { put(); last = v; run = 1; } }
    put();
    return [...n].map(([v, c]) => [v, c * ml]);
  }

  function whole(h, arr, shapeFrom = h.nt === 4 ? 1 : 0) { // T1w, where there is one, shows the folds of the brain best
    const im = image(h, arr);
    im.outline = outline(im.ch[0], im.D, im.off, im.dim);
    im.shape = shape(im.ch[Math.min(shapeFrom, im.ch.length - 1)], im.dim);
    return im;
  }

  /* ---------- requests from the page ---------- */
  let engine, brainwork;
  const work = {
    async image(m, tell) { // one 4D file, or one file per channel
      const got = [];
      for (const [i, f] of m.files.entries()) got.push(await load(f, p => tell((i + p) / m.files.length)));
      let { h, arr } = got[0];
      if (got.length > 1) {
        const odd = got.findIndex(g => g.h.dims.join() !== h.dims.join());
        if (odd > 0) throw new Error('has a different grid from ' + m.files[odd].name + ', so the two cannot be shown as one scan');
        const all = new Float32Array(got.reduce((t, g) => t + g.arr.length, 0)); let o = 0, nt = 0;
        for (const g of got) { for (let i = 0; i < g.arr.length; i++) all[o + i] = g.arr[i] * g.h.sl + g.h.it; o += g.arr.length; nt += g.h.nt; }
        h = { ...h, nt, sl: 1, it: 0 }; arr = all;
      }
      return whole(h, arr, m.shapeFrom);
    },
    async either(m, tell) { // a lone file may be a scan or a segmentation
      const { h, arr } = await load(m.file, tell);
      let few = h.nt === 1;
      if (few) { const s = new Set(); let last = NaN; for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (v === last) continue; last = v; if (v < 0 || v !== Math.round(v)) { few = false; break; } s.add(v); if (s.size > 40) { few = false; break; } } few = few && s.size > 1; }
      if (few) return { isLabel: true, label: labels(h, arr) };
      return whole(h, arr);
    },
    async label(m, tell) { const { h, arr } = await load(m.file, tell); return labels(h, arr); },
    async volumes(m) { return volumes(m.file); },
    async estimate(m) { // no label file: work the tumour out from the four channels, as one shape
      engine ??= estimator(); brainwork ??= engine.unpack(m.model);
      const a = engine.run(m.ch, m.dim, brainwork), [ox, oy, oz] = m.off, [dx, dy, dz] = m.dim;
      const r = regions((y, z) => { const j = y - oy, k = z - oz, b = dx * (j + dy * k) - ox, ok = j >= 0 && j < dy && k >= 0 && k < dz; return x => ok && x >= ox && x < ox + dx ? a[b + x] : 0; }, m.D, m.sp, null), f = r.fields?.data;
      if (f) for (let i = 0; i < f.length; i += 4) { f[i] = Math.min(255, f[i] + f[i + 1] + f[i + 2]); f[i + 1] = f[i + 2] = 0; } // its parts only serve to find the middle of the core
      if (f) r.vals = [{ v: 1, n: r.vals.reduce((t, v) => t + v.n, 0), ml: r.vals.reduce((t, v) => t + v.ml, 0), at: r.seat }];
      r.sure = a.sure; return r;
    }
  };
  self.onmessage = async e => {
    const m = e.data;
    try {
      const out = await work[m.do](m, p => self.postMessage({ id: m.id, p })), move = new Set();
      (function find(x) { if (!x || typeof x !== 'object') return; if (ArrayBuffer.isView(x)) { if (x.byteOffset === 0 && x.byteLength === x.buffer.byteLength) move.add(x.buffer); return; } for (const y of Object.values(x)) find(y); })(out);
      self.postMessage({ id: m.id, out }, [...move]);
    } catch (err) {
      const big = err instanceof RangeError;
      self.postMessage({ id: m.id, fail: big ? 'is too large for this tab to hold' : /^(is|holds|stores|stops|has) /.test(err?.message) ? err.message : 'could not be read; it may be damaged or not a NIfTI file' });
    }
  };
}

/* The page's side: one worker that answers one request at a time. */
class Reader {
  static url = URL.createObjectURL(new Blob([estimator + '\n(' + readerCore + ')()'], { type: 'text/javascript' }));
  constructor() { this.n = 0; this.open = new Map(); this.start(); }
  start() {
    this.worker = new Worker(Reader.url);
    this.worker.onmessage = e => {
      const { id, p, out, fail } = e.data, r = this.open.get(id); if (!r) return;
      if (p !== undefined) return r.tell?.(p);
      this.open.delete(id); fail ? r.no(new Error(fail)) : r.yes(out);
    };
  }
  /* Drops whatever is being read, so a newer request need not wait behind it. */
  restart() { this.worker.terminate(); const old = [...this.open.values()]; this.open.clear(); this.start(); for (const r of old) r.no(new Error('was set aside')); }
  ask(job, tell, move = []) {
    return new Promise((yes, no) => { const id = ++this.n; this.open.set(id, { yes, no, tell }); this.worker.postMessage({ ...job, id }, move); });
  }
}
