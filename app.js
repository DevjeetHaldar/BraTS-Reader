{
const $ = id => document.getElementById(id), clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k.startsWith('--') ? e.style.setProperty(k, v) : k in e ? e[k] = v : e.setAttribute(k, v); e.append(...kids); return e; };
const fmt = x => !isFinite(x) ? '' : Number.isInteger(x) ? String(x) : String(+x.toFixed(Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : Math.abs(x) >= 1 ? 2 : 4));
const mL = x => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)) + ' mL';
const icon = (name, n = 16) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); s.setAttribute('width', n); s.setAttribute('height', n); u.setAttribute('href', '#i-' + name); s.append(u); return s; };
const press = (box, v) => { for (const b of $(box).children) b.setAttribute('aria-pressed', b.dataset.v === String(v)); };

/* Scan axes are 0: to the patient's right, 1: to the front, 2: up. Each plane names its across, up and through axes. */
const PLANES = { axial: { name: 'Axial', h: 0, v: 1, n: 2 }, coronal: { name: 'Coronal', h: 0, v: 2, n: 1 }, sagittal: { name: 'Sagittal', h: 1, v: 2, n: 0 } };
const ENDS = [['L', 'R'], ['P', 'A'], ['I', 'S']], FONT = '"Atkinson Hyperlegible Next","Atkinson Hyperlegible",system-ui,sans-serif';
/* Label value 1, 2, 3 and on. The first three are cyan, magenta and gold, checked for colour-blind separation. */
const INKS = ['#1fa9e8', '#e5429a', '#f2b705', '#46b86a', '#f07f2e', '#8f7df0', '#3cc8b4', '#c8c8c8'];
const inkOf = v => INKS[Math.min(Math.max(1, v), 8) - 1], rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
/* The names in the BRATS dataset.json, tidied. */
const TIDY = { 'edema': 'Edema', 'non-enhancing tumor': 'Non-enhancing tumour', 'enhancing tumour': 'Enhancing tumour', 't1gd': 'T1gd' };
const BRATS = { channels: ['FLAIR', 'T1w', 'T1gd', 'T2w'], labels: { 1: 'Edema', 2: 'Non-enhancing tumour', 3: 'Enhancing tumour' }, name: 'BRATS' };
const ABOUT = { flair: 'Fluid is dark, edema is bright', t1w: 'Anatomy; fluid is dark', t1gd: 'After contrast; enhancing tumour is bright', t2w: 'Fluid and edema are bright' };
const SURFACE = 0.05, VIEWS = ['axial', 'coronal', 'sagittal', '3d']; // the 3D brain is drawn at its outermost tissue

/* ---------- state ---------- */
const S = { layout: 'planes', plane: 'axial', over: 'axial', solo: null, from: null, ch: 2, pos: [0, 0, 0], view: {}, cam: { az: 2.5, el: 0.36, zoom: 1.16 }, look: 'glass', radio: true, cross: true, smooth: true, labels: true, style: 'fill', op: 0.42, map: 'grey', measure: false, lines: [], range: 'brain', kind: 'all', sort: 'name', rail: null };
let scan = null, cases = [], at = -1, want = -1, meta = null, missing = [], shelf = [], job = 0, dir = 1;
const KEEP = ['look', 'radio', 'cross', 'smooth', 'style', 'op', 'map'], STORE = 'brats-dataset-reader';
try { const p = JSON.parse(localStorage.getItem(STORE)); if (p) for (const k of KEEP) if (typeof p[k] === typeof S[k]) S[k] = p[k]; } catch {}
const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(KEEP.map(k => [k, S[k]])))); } catch {} };
const reader = new Reader(), helper = new Reader(), cache = new Map();

/* ---------- colour scales ---------- */
const STOPS = { grey: [[0, 0, 0], [255, 255, 255]], inv: [[255, 255, 255], [0, 0, 0]], hot: [[0, 0, 0], [170, 20, 0], [255, 150, 10], [255, 255, 255]], viridis: [[68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142], [38, 130, 142], [31, 158, 137], [53, 183, 121], [110, 206, 88], [181, 222, 43], [253, 231, 37]] };
const lut = new Uint32Array(256); let lutBytes, back = 0xff000000;
function setMap(name) {
  S.map = STOPS[name] ? name : 'grey'; const s = STOPS[S.map]; lutBytes = new Uint8Array(1024);
  for (let i = 0; i < 256; i++) { const t = i / 255 * (s.length - 1), k = Math.min(t | 0, s.length - 2), c = [0, 1, 2].map(j => Math.round(s[k][j] + (s[k + 1][j] - s[k][j]) * (t - k))); lutBytes.set([...c, 255], i * 4); lut[i] = (255 << 24 | c[2] << 16 | c[1] << 8 | c[0]) >>> 0; }
  back = S.map === 'inv' ? 0xffffffff : 0xff000000; $('map').value = S.map; document.querySelector('.viewer').classList.toggle('inv', S.map === 'inv');
}

/* ---------- messages ---------- */
const say = t => { $('say').hidden = false; $('say').firstElementChild.textContent = t; }, hush = () => $('say').hidden = true;
$('say').lastElementChild.onclick = hush;
let slow;
function busy(name, p) { // the old scan stays up, dimmed, until the new one is ready
  $('load').hidden = false; $('load').firstElementChild.style.width = p * 100 + '%'; $('load').lastElementChild.textContent = 'Opening ' + name; $('film').classList.add('busy');
}
const idle = () => { $('load').hidden = true; $('film').classList.remove('busy'); };

/* ---------- finding cases in a pile of files ---------- */
const NII = /\.nii(\.gz)?$/i, LAB = /[_-](seg|label|labels|mask|segmentation|gt)$/i, PRE = /^(seg|label|labels|mask|segmentation|gt)[_-]/i, SEQ = /[_-](flair|t1|t1w|t1ce|t1gd|t1c|t1n|t2|t2w|t2f|adc|dwi|swi)$|(?<=\d)_\d{4}$/i;
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const niftis = files => files.filter(f => NII.test(f.path) && !/(^|\/)\._/.test(f.path)); // names starting ._ are macOS leftovers, not scans
const baseOf = f => f.path.split('/').pop().replace(NII, ''), folderOf = f => f.path.split('/').at(-2) || '', PART = '([_-]?(tr|ts|val|train|test))?$';
const keyOf = f => baseOf(f).replace(LAB, '').replace(PRE, '').replace(SEQ, ''); // the subject's name, without what marks a label or a channel
const isLab = f => RegExp('^(labels?|masks?|segs?|segmentations?|annotations?|gt|ground[_-]?truth)' + PART, 'i').test(folderOf(f)) || LAB.test(baseOf(f)) || PRE.test(baseOf(f));
function group(files) {
  const all = new Map();
  for (const f of files) {
    const key = keyOf(f); if (!all.has(key)) all.set(key, { key, img: [], lab: null, test: false });
    const c = all.get(key);
    if (isLab(f)) c.lab = f; else { f.tag = (baseOf(f).match(SEQ) || [''])[0].slice(1); c.img.push(f); if (/^imagests$/i.test(folderOf(f))) c.test = true; }
  }
  const list = [...all.values()]; for (const c of list) c.img.sort((a, b) => natural(a.path, b.path));
  return list.sort((a, b) => natural(a.key, b.key));
}
const tidy = s => TIDY[String(s).trim().toLowerCase()] || String(s).trim().replace(/^./, c => c.toUpperCase());
function readMeta(j) {
  const c = j.channel_names || j.modality || {}, labels = {};
  for (const [k, v] of Object.entries(j.labels || {})) typeof v === 'number' ? labels[v] = tidy(k) : typeof v === 'string' ? labels[k] = tidy(v) : 0; // both ways round are in use
  const listed = (j.training || []).map(x => x?.image || x).concat(j.test || []).filter(x => typeof x === 'string').map(x => x.split('/').pop().replace(NII, ''));
  return { channels: Object.keys(c).sort((a, b) => a - b).map(k => tidy(c[k])), labels, name: j.name || '', listed };
}
const pick = list => [...list].map(file => ({ file, path: file.webkitRelativePath || file.name }));
async function metaOf(files) {
  const j = files.filter(f => /(^|\/)dataset\.json$/i.test(f.path)).sort((a, b) => a.path.length - b.path.length)[0];
  if (j) try { return readMeta(JSON.parse(await j.file.text())); } catch { say('dataset.json could not be read, so channels and labels may lack their names.'); } return null;
}
/* Scans, with their labels where those lie in the same folder. */
async function take(files, folder) {
  hush(); const nii = niftis(files); if (!nii.length) return say('No .nii or .nii.gz files there. Choose the folder that holds the scans, such as imagesTr, or the whole dataset.');
  const m = await metaOf(files), g = group(nii), withScans = g.filter(c => c.img.length); if (!withScans.length) return takeLabels(files);
  if (g.length === 1 && !folder) return openLoose(g[0], m);
  meta = m; stopCount(); cache.clear(); cases = withScans; const got = shelf.length ? hand(shelf).given.size : 0;
  const have = new Set(cases.map(c => c.key)); missing = (m?.listed || []).filter(k => !have.has(k)).sort(natural); if (missing.length === m?.listed.length) missing = [];
  S.kind = 'all'; S.sort = 'name'; at = want = -1; setRail(cases.length > 1 && innerWidth >= 900 || S.rail); listCases();
  await openCase(0); countVolumes(); if (got && scan) say('Labels added to ' + got + ' of ' + cases.length + ' scans.');
}

/* ---------- labels on their own: a folder for many subjects, or one file ---------- */
/* Which open scan a label file belongs to, by name. A file that is only a number goes to the one scan with that number. */
function finder() {
  const plain = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ''), last = s => (s.match(/\d+/g) || []).at(-1)?.replace(/^0+(?=\d)/, ''), by = new Map(), no = new Map();
  for (const c of cases) { by.set(plain(c.key), c); const n = last(c.key); if (n) no.set(n, no.has(n) ? null : c); }
  return f => { const k = plain(keyOf(f)); return by.get(k) || (/^\d+$/.test(k) && no.get(last(k))) || null; };
}
function hand(files) { const to = finder(), given = new Set(); let left = 0; for (const f of files) { const c = to(f); if (!c) left++; else if (!given.has(c)) { c.lab = f; c.vol = null; given.add(c); } } return { given, left }; }
async function takeLabels(files) {
  hush(); const nii = niftis(files), named = nii.filter(isLab), use = named.length ? named : nii.filter(f => !RegExp('^images?' + PART, 'i').test(folderOf(f)));
  if (!use.length) return say(nii.length ? 'Those look like scans, not labels. Choose the folder that holds the label files, such as labelsTr.' : 'No .nii or .nii.gz files there. Choose the folder that holds the label files, such as labelsTr.');
  const m = await metaOf(files); if (m && Object.keys(m.labels).length && !Object.keys(meta?.labels || {}).length) meta = meta ? { ...meta, labels: m.labels } : { ...m, channels: [], listed: [] };
  if (!cases.length) { shelf = use; return waitUi(); }
  if (use.length === 1) return oneLabel(use[0]);
  shelf = use; const { given, left } = hand(use);
  if (!given.size) return say('None of these ' + use.length + ' label files has the name of an open scan. The first is ' + baseOf(use[0]) + ', and the first scan is ' + cases[0].key + '.');
  stopCount(); if (flight) { reader.restart(); flight = null; } S.labels = true; const here = cases[at]; for (const c of given) if (c !== here) cache.delete(c.key);
  if (at !== want) await openCase(want); else if (given.has(here)) await relabel(here);
  listCases(true); countVolumes(); say('Labels added to ' + given.size + ' of ' + cases.length + ' scans.' + (left ? ' ' + left + (left === 1 ? ' label file matches' : ' label files match') + ' no open scan.' : ''));
}
/* One file goes to the scan of its name; any other name is laid over the scan on show. */
async function oneLabel(f) {
  const own = finder()(f), here = cases[at];
  if (own && own !== here) { own.lab = f; own.vol = null; cache.delete(own.key); S.labels = true; await openCase(cases.indexOf(own)); countVolumes(); if (scan?.name === own.key && scan.lab) say(f.file.name + ' belongs to ' + own.key + ', so that scan is open now.'); return; }
  if (here && await relabel(here, f) && !own) say(f.file.name + ' is now shown over ' + here.key + '.');
}
async function relabel(c, f = c.lab) { // reads a label file for the scan on show
  const me = ++job; busy(f.file.name, 0.3);
  try { const lab = await helper.ask({ do: 'label', file: f.file }); if (me !== job) return false; attach(scan, lab); c.lab = f; c.vol = null; S.labels = true; toTumour(); idle(); ui(); countVolumes(); return true; }
  catch (e) { if (me === job) { idle(); if (c.lab === f) { c.lab = null; listCases(true); } say(f.file.name + ' ' + e.message + '.'); } return false; }
}
const waitUi = () => { $('wait').hidden = !shelf.length; $('wait').textContent = shelf.length === 1 ? 'The label file ' + baseOf(shelf[0]) + ' is ready. Now open its scan.' : shelf.length + ' label files are ready. Now open their scans, and each gets its labels by name.'; };

/* One file on its own: a scan to show, or a segmentation for the scan already open. */
async function openLoose(c, m) {
  const me = ++job, f = c.lab || c.img[0]; if (flight) { reader.restart(); flight = null; } busy(f.file.name, 0);
  try {
    if (c.img.length && (c.lab || c.img.length > 1)) { meta = m || meta; const s = await fetchCase(c, p => me === job && busy(c.key, p)); if (me !== job) return; loose(c, s); return; }
    const out = await reader.ask({ do: 'either', file: f.file }, p => me === job && busy(f.file.name, p)); if (me !== job) return;
    if (out.isLabel) {
      if (!scan) { shelf = [...shelf, f]; idle(); return waitUi(); }
      if (scan.D.join() === out.label.D.join()) { attach(scan, out.label); S.labels = true; toTumour(); const h = cases[at]; if (h) { h.lab = f; h.vol = null; } idle(); ui(); countVolumes(); if (c.key !== scan.name) say(f.file.name + ' is now shown over ' + scan.name + '.'); return; }
      throw new Error('looks like a segmentation, and no open scan has its grid of ' + out.label.D.join(' × ') + ' voxels. Open its scan first');
    }
    meta = m; loose(c, build(c.key, out, c));
  } catch (e) { if (me === job) { idle(); say(f.file.name + ' ' + e.message + '.'); } }
}
function loose(c, s) { stopCount(); cases = [c]; at = want = 0; missing = []; idle(); show(s); setRail(false); countVolumes(); const f = !s.lab && shelf.find(finder()); if (f) relabel(c, f); }

/* ---------- loading one case ---------- */
function build(name, im, c) {
  const s = { ...im, name, test: !!c?.test }, known = /^BRATS_\d+$/.test(name) ? BRATS : null, m = meta?.channels.length === s.ch.length ? meta : known;
  s.names = s.ch.map((_, i) => m?.channels.length === s.ch.length ? m.channels[i] : c?.img?.[i]?.tag || (s.ch.length > 1 ? 'Channel ' + (i + 1) : 'Scan'));
  s.ch.forEach(fresh); return s;
}
const fresh = c => { if (c) { c.lo = c.lo0; c.hi = c.hi0; c.all ??= ease(c.bins); } };
function attach(s, lab) {
  if (lab.D.join() !== s.D.join()) throw new Error('covers ' + lab.D.join(' × ') + ' voxels but the scan has ' + s.D.join(' × ') + ', so it cannot be laid over it');
  const names = meta?.labels && Object.keys(meta.labels).length ? meta.labels : /^BRATS_/.test(s.name) ? BRATS.labels : {};
  for (const r of lab.vals) { r.ink = inkOf(r.v); r.name = names[r.v] || 'Label ' + r.v; r.short = r.name.replace(/\s+tumou?r$/i, ''); r.on = true; }
  s.lab = lab; s.ch.forEach(c => c && spread(s, c));
}
/* How brightness is spread inside each region, for the contrast graph. */
function spread(s, c) {
  const { lab, off, dim } = s; if (!lab?.vals.length) { c.reg = []; return; }
  const n = c.bins.length, w = n / ((c.x1 - c.x0) || 1), reg = lab.vals.map(() => new Float32Array(n)), [lx, ly, lz] = lab.dim;
  for (let z = 0, i = 0; z < lz; z++) for (let y = 0; y < ly; y++) for (let x = 0; x < lx; x++, i++) {
    const k = lab.data[i]; if (!k) continue; const a = lab.off[0] + x - off[0], b = lab.off[1] + y - off[1], d = lab.off[2] + z - off[2];
    if (a < 0 || b < 0 || d < 0 || a >= dim[0] || b >= dim[1] || d >= dim[2]) continue;
    const v = c.data[a + dim[0] * (b + dim[1] * d)]; if (v === c.bg) continue; reg[k - 1][clamp(((v * c.sl + c.it - c.x0) * w) | 0, 0, n - 1)]++;
  }
  c.reg = reg.map(ease); c.raw = reg;
}
const ease = h => { const o = h.map((v, i) => ((h[i - 2] || 0) + 2 * (h[i - 1] || 0) + 3 * v + 2 * (h[i + 1] || 0) + (h[i + 2] || 0)) / 9), top = Math.max(...o) || 1; return o.map(v => v / top); }; // lightly smoothed, tallest point at 1
/* Only one scan is read at a time. Asking for another drops the first; asking for the same one joins it. */
let flight = null;
function fetchCase(c, tell) {
  if (cache.has(c.key)) { const s = cache.get(c.key); cache.delete(c.key); cache.set(c.key, s); return Promise.resolve(s); }
  if (flight?.key === c.key) { flight.tell = tell; return flight.done; }
  if (flight) reader.restart();
  const f = flight = { key: c.key, tell }; f.done = readCase(c, p => f.tell?.(p)).finally(() => { if (flight === f) flight = null; }); return f.done;
}
async function readCase(c, tell) {
  const t1 = (meta?.channels || (/^BRATS_\d/.test(c.key) ? BRATS.channels : [])).findIndex(n => /^t1w?$/i.test(n)), tag = c.img.findIndex(f => /^t1w?$/i.test(f.tag));
  const [im, lab] = await Promise.all([
    reader.ask({ do: 'image', files: c.img.map(f => f.file), shapeFrom: t1 >= 0 ? t1 : tag >= 0 ? tag : undefined }, tell).catch(e => { throw new Error(c.img[0].file.name + ' ' + e.message + '.'); }),
    c.lab ? helper.ask({ do: 'label', file: c.lab.file }).catch(e => ({ fail: 'The label file for ' + c.key + ' ' + e.message + '.' })) : null
  ]);
  const s = build(c.key, im, c);
  if (lab && !lab.fail) try { attach(s, lab); } catch (e) { s.note = 'The label file for ' + c.key + ' ' + e.message + '.'; } else if (lab) s.note = lab.fail;
  cache.set(c.key, s); while (cache.size > 6) cache.delete(cache.keys().next().value);
  return s;
}
async function openCase(i, way = 1) {
  if (i < 0 || i >= cases.length) return;
  const c = cases[i], me = ++job; dir = way; want = i;
  if (!cache.has(c.key)) busy(c.key, 0);
  try { const s = await fetchCase(c, p => me === job && busy(c.key, p)); if (me !== job) return; at = i; idle(); hush(); show(s); if (s.note) say(s.note); ahead(i, me); }
  catch (e) { if (me !== job) return; want = at; idle(); say(e.message); if (!scan) $('none').hidden = false; }
}
/* Read the next case early, so stepping through the set feels instant. */
function ahead(i, me) { const l = shown(), n = l[l.findIndex(x => x.i === i) + dir]?.c; if (n && !cache.has(n.key)) setTimeout(() => { if (me === job) fetchCase(n).catch(() => {}); }, 250); }

/* ---------- no label file: estimate the tumour from the four channels ---------- */
const NEED = [/^(flair|t2f)$/i, /^(t1|t1w|t1n)$/i, /^(t1gd|t1ce|t1c)$/i, /^(t2|t2w)$/i]; let thinker = null, thinking = null;
const fourOf = s => { const k = NEED.map(r => s.names.findIndex(n => r.test(n))); return k.every(i => i >= 0 && s.ch[i]) && s.sp.every(v => v > 0.8 && v < 1.25) ? k : null; };
const found = s => s?.lab ? (s.lab.vals.length ? s.lab : null) : s?.est?.vals.length ? s.est : null; // the tumour that 3D shows: from the label file or, without one, the estimate
const estimated = () => !scan.lab && found(scan) ? 'Tumour estimated' + (scan.est.sure < MODEL.low ? ', low certainty' : '') : '';
async function guess(s) {
  const k = fourOf(s); if (s.lab || s.est || s.guessing || !k || typeof MODEL === 'undefined') return;
  if (thinking) { thinker.restart(); thinking.guessing = false; } // only the scan on show matters
  thinker ??= new Reader(); thinking = s; s.guessing = true; regionsUi(); const from = S.pos.join();
  let est = null; try { est = await thinker.ask({ do: 'estimate', model: MODEL, ch: k.map(i => s.ch[i].data), dim: s.dim, off: s.off, D: s.D, sp: s.sp }); } catch { if (thinking !== s) return; }
  s.guessing = false; thinking = null; if (s.lab) return; if (est) s.est = est; else s.noGuess = true;
  if (scan !== s) return; if (est?.vals.length && S.pos.join() === from) { S.pos = est.seat.slice(); faceTumour(); here(); } // move there, unless the person has already gone somewhere
  regionsUi(); need(5);
}

/* ---------- the case list ---------- */
let counting = 0, pool = [];
function stopCount() { counting++; for (const r of pool) r.worker.terminate(); pool = []; }
function countVolumes() {
  const todo = cases.filter(c => c.lab && !c.vol), me = ++counting; let last = 0;
  if (!todo.length) return; pool = Array.from({ length: Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 2), todo.length) }, () => new Reader());
  const mine = pool; let live = mine.length;
  for (const r of mine) (async () => {
    while (todo.length && me === counting) { const c = todo.shift(); try { c.vol = await r.ask({ do: 'volumes', file: c.lab.file }); } catch { c.vol = []; } if (me !== counting) return; if (performance.now() - last > 350) { last = performance.now(); listCases(true); } }
    r.worker.terminate(); if (!--live && me === counting) listCases(true);
  })();
}
const total = c => (c.vol || []).reduce((t, x) => t + x[1], 0), core = c => (c.vol || []).reduce((t, x) => t + (x[0] > 1 ? x[1] : 0), 0);
function shown() {
  const q = $('q').value.trim().toLowerCase(), by = { big: (a, b) => total(b) - total(a), small: (a, b) => (total(a) || 1e9) - (total(b) || 1e9), core: (a, b) => core(b) - core(a) }[S.sort];
  const l = cases.map((c, i) => ({ c, i })).filter(({ c }) => (S.kind === 'all' || (S.kind === 'test' ? c.test || !c.lab : !!c.lab)) && (!q || c.key.toLowerCase().includes(q)));
  return by ? l.sort((a, b) => by(a.c, b.c)) : l;
}
function listCases(still) {
  const n = cases.length, lab = cases.filter(c => c.lab).length, done = cases.filter(c => c.vol).length, waiting = cases.filter(c => c.lab && !c.vol).length;
  $('find').hidden = n < 6; $('count').textContent = n + (n === 1 ? ' scan, ' : ' scans, ') + (lab === n ? (n === 1 ? 'labelled' : 'all labelled') : lab ? lab + ' labelled' : 'no labels');
  press('kind', S.kind); $('sort').value = S.sort;
  const top = Math.max(1e-9, ...cases.map(total)), list = shown(), f = document.createDocumentFragment(); let on = null;
  for (const { c, i } of list) {
    const t = total(c), b = el('button', { onclick: () => openCase(i) }, el('span', { textContent: c.key }), el('i', { textContent: c.vol ? mL(t) : c.lab ? '…' : c.test ? 'Test' : 'No labels' }));
    if (c.vol || c.lab) { const bar = el('span', { className: 'bar' }); for (const [v, m] of [...(c.vol || [])].sort((a, b) => a[0] - b[0])) { const s = el('span', { title: '' }); s.style.cssText = 'width:max(1px,' + m / top * 97 + '%);background:' + inkOf(v); bar.append(s); } b.append(bar); b.dataset.i = i; }
    if (i === at) { b.setAttribute('aria-current', 'true'); on = b; } f.append(b);
  }
  if (!list.length) f.append(el('p', { className: 'soft small', textContent: 'No case matches.', style: 'padding:8px' }));
  const keepAt = $('list').scrollTop; $('list').replaceChildren(f); if (still) $('list').scrollTop = keepAt; else if (on) on.scrollIntoView({ block: 'center' });
  const note = [];
  if (waiting) note.push(el('p', { textContent: 'Measuring tumours: ' + done + ' of ' + (done + waiting) }));
  if (missing.length) note.push(el('p', { textContent: missing.length + (missing.length > 1 ? ' scans' : ' scan') + ' listed in dataset.json ' + (missing.length > 1 ? 'are' : 'is') + ' not in this folder: ' + runs(missing) + '.' }));
  if (!waiting && done && saver) note.push(el('button', { className: 'b', textContent: 'Save volumes as CSV', onclick: saveCsv }));
  $('railN').hidden = !note.length; $('railN').replaceChildren(...note);
  const k = list.findIndex(x => x.i === want); $('prev').disabled = !list.length || k === 0; $('next').disabled = !list.length || k === list.length - 1;
}
/* BRATS_001, BRATS_002 ... as "BRATS_001 to BRATS_083" */
function runs(keys) {
  const no = k => +(k.match(/(\d+)$/) || [])[1], out = []; for (const k of keys) { const r = out.at(-1); if (r && no(k) === no(r[1]) + 1) r[1] = k; else out.push([k, k]); }
  const t = out.slice(0, 3).map(([a, b]) => a === b ? a : a + ' to ' + b); return t.join(', ') + (out.length > 3 ? ' and others' : '');
}
$('list').addEventListener('pointermove', e => {
  const b = e.target.closest('button[data-i]'), c = b && cases[b.dataset.i]; if (!c?.vol?.length || e.pointerType === 'touch') return tip();
  tip(e, c.key, c.vol.map(([v, m]) => [inkOf(v), mL(m), regionName(v)]));
});
$('list').addEventListener('pointerleave', () => tip());
const regionName = v => (meta?.labels?.[v]) || BRATS.labels[v] || 'Label ' + v;
function setRail(on) { S.rail = !!on; $('rail').hidden = !on; $('work').classList.toggle('rail', !!on); $('railB').setAttribute('aria-expanded', !!on); if (on) $('list').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }
$('railB').onclick = () => setRail(!S.rail); $('q').oninput = () => listCases(); $('sort').onchange = e => { S.sort = e.target.value; listCases(); $('list').scrollTop = 0; };
$('kind').onclick = e => { const v = e.target.dataset.v; if (v) { S.kind = v; listCases(); } };
/* Next and previous follow the order the list is showing. */
function stepCase(d) { const l = shown(), k = l.findIndex(x => x.i === want), n = k < 0 ? l[0] : l[k + d]; if (n) openCase(n.i, d); }
$('prev').onclick = () => stepCase(-1); $('next').onclick = () => stepCase(1);

/* ---------- panes ---------- */
const film = $('film'), panes = new Map(); let live = [];
const gl = el('canvas', { tabIndex: 0, 'aria-label': '3D view of the brain and tumour. Drag to turn.' }), over = el('canvas', { className: 'over', 'aria-hidden': 'true' }), solid = new View3D(gl);
const looks = el('div', { className: 'seg look', role: 'group', 'aria-label': '3D style' }, ...[['glass', 'Glass'], ['cutaway', 'Cutaway']].map(([v, t]) => el('button', { textContent: t, 'data-v': v, onclick: () => { S.look = v; lookUi(); keep(); need(4); } })));
const lookUi = () => { for (const b of looks.children) b.setAttribute('aria-pressed', b.dataset.v === S.look); };
function pane(id, make) {
  if (!panes.has(id)) {
    const box = el('figure', { className: 'pane' }), pic = el('div', { className: 'pic' }), p = { id, box, pic }; box.append(pic);
    p.grow = el('button', { className: 'b grow', onclick: () => enlarge(p) }, icon('big'));
    if (id === '3d') { p.cv = gl; box.classList.add('solid'); solid.gl ? pic.append(gl, over, looks) : pic.append(el('p', { className: 'nogl', textContent: 'The 3D view needs WebGL 2, which this browser has switched off.' })); turnable(p); }
    else { p.cv = el('canvas', { tabIndex: 0 }); p.x = p.cv.getContext('2d', { alpha: false }); p.img = el('canvas'); p.ink = el('canvas'); pic.append(p.cv); pointable(p); }
    pic.append(p.grow); panes.set(id, p); box.onpointerenter = () => { hover = id; aim(p); }; box.onpointerleave = () => hover = null; box.addEventListener('focusin', () => aim(p));
  }
  return Object.assign(panes.get(id), make);
}
const zoomer = el('div', { className: 'zoom' }, el('button', { className: 'b', textContent: '−', 'aria-label': 'Zoom out', onclick: () => zoomBy(1 / 1.4) }), el('button', { className: 'b', id: 'fit', textContent: 'Fit', title: 'Fit the brain to the view (0)', onclick: () => zoomTo(1) }), el('button', { className: 'b', textContent: '+', 'aria-label': 'Zoom in', onclick: () => zoomBy(1.4) }));
let hover = null; const lead = () => S.layout === 'planes' ? (PLANES[S.solo] ? S.solo : S.over) : S.plane; // the direction that keys and zoom act on
/* The slice view under the pointer, or the one with the focus, takes the keys and the zoom buttons. */
function aim(p) { if (S.layout !== 'planes' || !p.plane || S.over === p.plane) return; S.over = p.plane; placeZoom(); }
function placeZoom() { const p = S.layout === 'planes' && S.solo !== '3d' && live.find(p => p.plane === lead()); if (p) p.pic.append(zoomer); else zoomer.remove(); zoomUi(); }
/* One view alone, and back to where it was opened from. */
function enlarge(p) {
  if (S.layout === 'planes' && S.solo) { S.layout = S.from || 'planes'; S.solo = S.from = null; }
  else if (S.layout === 'planes') { S.solo = p.id; if (p.plane) S.over = p.plane; }
  else { S.from = S.layout; if (S.layout === 'channels') setCh(p.ch); S.layout = 'planes'; S.solo = S.over = S.plane; }
  arrange();
}
const solo = () => { const p = live.find(p => p.id === hover) || live.find(p => S.layout === 'channels' ? p.ch === S.ch : p.plane === lead()) || live[0]; if (p) enlarge(p); };
function arrange() {
  const n = scan?.ch.length || 0; if (S.layout === 'channels' && n < 2) S.layout = 'planes'; if (S.solo === '3d' && !solid.gl) S.solo = null;
  if (S.layout === 'channels') { const k = Math.min(n, 6), s = clamp(S.ch - 2, 0, n - k); live = Array.from({ length: k }, (_, i) => pane('ch' + i, { plane: S.plane, ch: s + i, small: false })); }
  else if (S.layout === 'sheet') live = [pane('sheet', { plane: S.plane, sheet: true })];
  else live = (S.solo ? [S.solo] : VIEWS).map(id => pane(id, { plane: PLANES[id] ? id : null, ch: null, small: !S.solo }));
  film.className = 'film' + (film.classList.contains('busy') ? ' busy' : ''); film.dataset.n = live.length;
  const same = film.children.length === live.length && live.every((p, i) => film.children[i] === p.box); if (!same) film.replaceChildren(...live.map(p => p.box));
  const back = { channels: 'Back to all channels', sheet: 'Back to the film sheet' }[S.from] || 'Back to the four views';
  for (const p of live) {
    const t = p.id === '3d' ? '3D' : S.layout === 'channels' ? scan.names[p.ch] : PLANES[p.plane].name, tell = S.solo ? back : 'Show ' + t + ' alone'; p.box.classList.toggle('small', !!p.small); p.grow.hidden = !!p.sheet; p.grow.replaceChildren(icon(S.solo ? 'small' : 'big')); p.grow.setAttribute('aria-label', tell); p.grow.title = tell + ' (F)';
    if (p.x) p.cv.setAttribute('aria-label', t + (p.sheet ? ' film sheet. Click a slice to go to it.' : ' slice. Click to move the crosshair.'));
  }
  press('layouts', S.layout); $('layouts').children[1].disabled = n < 2; press('dirs', S.plane); $('deck').hidden = S.layout === 'planes'; $('deck').classList.toggle('wide', S.layout === 'sheet'); placeZoom();
  $('measure').hidden = S.layout === 'sheet'; $('sheetR').hidden = S.layout !== 'sheet' || !scan?.lab?.vals.length; press('sheetR', S.range); tracksUi(); need(5);
}
$('dirs').onclick = e => { const v = e.target.dataset.v; if (v && scan) { S.plane = v; arrange(); } };
$('layouts').onclick = e => { const v = e.target.dataset.v; if (!v || !scan) return; if (PLANES[S.solo]) S.plane = S.solo; S.layout = v; S.solo = S.from = null; arrange(); };
$('sheetR').onclick = e => { const v = e.target.dataset.v; if (v) { S.range = v; press('sheetR', v); need(1); } };

/* ---------- drawing: 1 slices, 4 the 3D view ---------- */
let due = 0; const need = bits => { if (!due) requestAnimationFrame(paint); due |= bits; };
function paint() {
  const d = due; due = 0; if (!scan) return; const dpr = Math.min(devicePixelRatio || 1, 2.5);
  for (const p of live) if (p.x && d & 1) { const b = p.cv.getBoundingClientRect(); p.w = b.width; p.h = b.height; if (!b.width || !b.height) continue; size(p.cv, b, dpr); p.dpr = dpr; p.sheet ? drawSheet(p) : drawSlice(p); }
  if (d & 4 && live.some(p => p.id === '3d')) drawSolid(dpr);
}
function size(c, b, k) { const W = Math.max(1, Math.round(b.width * k)), H = Math.max(1, Math.round(b.height * k)); if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } }
const flipped = axis => axis === 1 || S.radio, fileAt = (a, i) => scan.sign[a] > 0 ? i : scan.D[a] - 1 - i;
const chOf = p => scan.ch[p.ch ?? S.ch];
/* The slice through n as pixels, in display order, on a small canvas. */
function pixels(p, c, P, n) {
  const { off, dim } = scan, z = n - off[P.n], W = dim[P.h], T = dim[P.v]; if (!c || z < 0 || z >= dim[P.n]) return false;
  if (p.img.width !== W || p.img.height !== T || !p.id2) { p.img.width = W; p.img.height = T; p.ix = p.img.getContext('2d'); p.id2 = p.ix.createImageData(W, T); p.px = new Uint32Array(p.id2.data.buffer); }
  const st = [1, dim[0], dim[0] * dim[1]], f = flipped(P.h), dx = f ? -st[P.h] : st[P.h], a = c.data, k = 255 / ((c.hi - c.lo) || 1e-9), m = c.sl * k, b = (c.it - c.lo) * k, bg = c.bg, px = p.px;
  for (let r = 0, w = 0; r < T; r++) { let i = z * st[P.n] + (T - 1 - r) * st[P.v] + (f ? (W - 1) * st[P.h] : 0); for (let q = 0; q < W; q++, i += dx) { const v = a[i], t = v * m + b; px[w++] = v === bg ? back : lut[t >= 255 ? 255 : t > 0 ? t | 0 : 0]; } }
  p.ix.putImageData(p.id2, 0, 0); return true;
}
function drawSlice(p) {
  const x = p.x, { w, h, dpr } = p, P = PLANES[p.plane], c = chOf(p), sp = scan.sp, V = S.view[p.plane], n = S.pos[P.n], tight = w < 330;
  const [side, head, foot] = p.small ? (tight ? [22, 22, 32] : [32, 26, 32]) : tight ? [30, 30, 34] : h < 520 ? [44, 32, 34] : [44, 46, 44], cy = (h + head - foot) / 2, W = scan.dim[P.h], T = scan.dim[P.v], fit = Math.min((w - 2 * side) / (W * sp[P.h]), (h - head - foot) / (T * sp[P.v])), s = Math.max(fit, 0.05) * V.z;
  const f = flipped(P.h), d = f ? -1 : 1, mh = scan.off[P.h] + (W - 1) / 2 + V.h, mv = scan.off[P.v] + (T - 1) / 2 + V.v, sx = sp[P.h] * s, sy = sp[P.v] * s, X = u => w / 2 + d * (u - mh) * sx, Y = u => cy - (u - mv) * sy;
  Object.assign(p, { X, Y, s, back: (a, b) => { const z = Math.max(fit, 0.05) * V.z; return [scan.off[P.h] + (W - 1) / 2 + V.h + d * (a - w / 2) / (sp[P.h] * z), scan.off[P.v] + (T - 1) / 2 + V.v - (b - cy) / (sp[P.v] * z)]; } }); // V is live, so quick zooming never drifts
  x.setTransform(dpr, 0, 0, dpr, 0, 0); x.globalAlpha = 1; x.fillStyle = S.map === 'inv' ? '#fff' : '#000'; x.fillRect(0, 0, w, h);
  if (pixels(p, c, P, n)) { x.imageSmoothingEnabled = S.smooth; x.imageSmoothingQuality = 'high'; x.drawImage(p.img, X(f ? scan.off[P.h] + W - 1 : scan.off[P.h]) - sx / 2, Y(scan.off[P.v] + T - 1) - sy / 2, W * sx, T * sy); }
  if (S.labels) drawInk(p, x, P, n, X, Y, sx, sy, p.small ? 1.2 : 1.5);
  if (S.cross && !S.measure) cross(x, X(S.pos[P.h]), Y(S.pos[P.v]), w, h, dpr, p.small ? 9 : 13);
  drawLines(p, x, P, n);
  const big = !p.small && !tight, z1 = big ? 20 : p.small && !tight ? 16 : 14, F = (k, z) => x.font = k + ' ' + z + 'px ' + FONT, L = ENDS[P.h], U = ENDS[P.v];
  F(800, z1); text(x, L[f ? 1 : 0], big ? 14 : 8, cy, 'left', 'middle'); text(x, L[f ? 0 : 1], w - (big ? 14 : 8), cy, 'right', 'middle'); if (w > 190) { text(x, U[1], w / 2, big ? 11 : 6, 'center', 'top'); text(x, U[0], w / 2, h - 9, 'center', 'alphabetic'); }
  const no = fileAt(P.n, n) + 1;
  if (S.layout === 'channels') { F(700, 17); text(x, scan.names[p.ch], 12, 11, 'left', 'top'); if (!c) { F(400, 14); text(x, 'Loading', 12, 33, 'left', 'top'); } }
  else if (p.small) { F(700, z1); const t = x.measureText(P.name).width; text(x, P.name, 10, 8, 'left', 'top'); F(400, z1); if (S.shot && 16 + t + x.measureText(no).width < w / 2 - 14) text(x, no, 16 + t, 8, 'left', 'top', '#d0d0d0'); }
  else { const r = w - (S.shot ? 14 : 48); F(700, tight ? 16 : 19); text(x, P.name, 14, 12, 'left', 'top'); text(x, scan.names[S.ch], r, 12, 'right', 'top'); F(400, 14.5); if (S.shot) text(x, 'Slice ' + no + ' of ' + scan.D[P.n], 14, tight ? 32 : 36, 'left', 'top', '#d0d0d0'); if (c) text(x, 'W ' + fmt(+(c.hi - c.lo).toPrecision(4)) + '  L ' + fmt(+((c.hi + c.lo) / 2).toPrecision(4)), r, tight ? 32 : 36, 'right', 'top', '#d0d0d0'); }
}
function text(x, t, a, b, al, ba, ink = '#fff') { const dark = S.map === 'inv'; x.textAlign = al; x.textBaseline = ba; x.lineJoin = 'round'; x.lineWidth = 4; x.strokeStyle = dark ? '#fffc' : '#000b'; x.strokeText(t, a, b); x.fillStyle = dark ? '#111' : ink; x.fillText(t, a, b); }
function cross(x, a, b, w, h, k, g) {
  const s = v => (Math.floor(v * k) + 0.5) / k; a = s(a); b = s(b); x.beginPath(); x.moveTo(0, b); x.lineTo(a - g, b); x.moveTo(a + g, b); x.lineTo(w, b); x.moveTo(a, 0); x.lineTo(a, b - g); x.moveTo(a, b + g); x.lineTo(a, h);
  x.lineCap = 'butt'; x.strokeStyle = '#0007'; x.lineWidth = 3; x.stroke(); x.strokeStyle = S.map === 'inv' ? '#444' : '#ffffffb8'; x.lineWidth = 1; x.stroke();
}

/* ---------- tumour labels on a slice ---------- */
function regionSlice(P, n) {
  const L = scan.lab; if (!L?.vals.length) return null; const z = n - L.off[P.n]; if (z < 0 || z >= L.dim[P.n]) return null;
  const W = L.dim[P.h], T = L.dim[P.v], st = [1, L.dim[0], L.dim[0] * L.dim[1]], f = flipped(P.h), m = new Uint8Array(W * T), seen = new Set(), dx = f ? -st[P.h] : st[P.h];
  for (let r = 0, w = 0; r < T; r++) { let i = z * st[P.n] + (T - 1 - r) * st[P.v] + (f ? (W - 1) * st[P.h] : 0); for (let q = 0; q < W; q++, w++, i += dx) { const k = L.data[i]; if (k) { m[w] = k; seen.add(k); } } }
  return seen.size ? { m, W, T, ids: [...seen].sort((a, b) => a - b), left: f ? L.off[P.h] + W - 1 : L.off[P.h], top: L.off[P.v] + T - 1 } : null;
}
/* Regions are layered: everything from label k up is painted in k's ink, then k+1 over it, so neighbours never leave gaps. */
function drawInk(p, x, P, n, X, Y, sx, sy, line, small) {
  const r = regionSlice(P, n); if (!r) return; const k = p.dpr, W = p.cv.width, H = p.cv.height, x0 = X(r.left), y0 = Y(r.top), vals = scan.lab.vals;
  const paths = r.ids.map(id => ({ v: vals[id - 1], ...(S.smooth ? rounded(r, id, x0, y0, sx, sy) : exact(r, id, x0, y0, sx, sy, k)) }));
  if (S.style === 'fill') {
    if (p.ink.width !== W || p.ink.height !== H) { p.ink.width = W; p.ink.height = H; } const i = p.ink.getContext('2d'); i.setTransform(1, 0, 0, 1, 0, 0); i.globalCompositeOperation = 'source-over'; i.clearRect(0, 0, W, H); i.setTransform(k, 0, 0, k, 0, 0);
    for (const a of paths) { i.globalCompositeOperation = a.v.on ? 'source-over' : 'destination-out'; i.fillStyle = a.v.ink; i.fill(a.area, 'evenodd'); }
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = S.op; x.drawImage(p.ink, 0, 0); x.restore();
  }
  x.lineJoin = 'round'; x.lineCap = 'round'; x.globalAlpha = S.style === 'fill' ? Math.min(1, S.op + 0.45) : Math.min(1, S.op + 0.58); x.lineWidth = S.style === 'fill' ? line * 0.85 : line * 1.35;
  for (const a of paths) if (a.v.on) { x.strokeStyle = a.v.ink; x.stroke(a.edge); } x.globalAlpha = 1;
}
/* A smooth outline through the midpoints between inside and outside voxels. */
function rounded(r, id, x0, y0, sx, sy) {
  const { m, W, T } = r, Q = W + 2, next = new Int32Array(2 * Q * (T + 2)).fill(-1), P = new Path2D(), on = (x, y) => x >= 0 && y >= 0 && x < W && y < T && m[y * W + x] >= id;
  for (let y = -1; y < T; y++) for (let x = -1; x < W; x++) {
    const c = (on(x, y) ? 1 : 0) | (on(x + 1, y) ? 2 : 0) | (on(x + 1, y + 1) ? 4 : 0) | (on(x, y + 1) ? 8 : 0); if (!c || c === 15) continue;
    const b = (y + 1) * Q + x + 1, t = 2 * b, o = 2 * (b + Q), l = t + 1, g = t + 3; // top, bottom, left, right edge of this cell
    switch (c) { case 1: next[l] = t; break; case 2: next[t] = g; break; case 4: next[g] = o; break; case 8: next[o] = l; break; case 3: next[l] = g; break; case 6: next[t] = o; break; case 12: next[g] = l; break; case 9: next[o] = t; break; case 7: next[l] = o; break; case 14: next[t] = l; break; case 13: next[g] = t; break; case 11: next[o] = g; break; case 5: next[l] = t; next[g] = o; break; case 10: next[t] = g; next[o] = l; break; }
  }
  const px = k => { const b = k >> 1, cx = b % Q - 1, cy = (b / Q | 0) - 1; return k & 1 ? [x0 + cx * sx, y0 + (cy + 0.5) * sy] : [x0 + (cx + 0.5) * sx, y0 + cy * sy]; };
  for (let s = 0; s < next.length; s++) {
    if (next[s] < 0) continue; const pts = []; for (let k = s; next[k] >= 0;) { pts.push(px(k)); const q = next[k]; next[k] = -1; k = q; } if (pts.length < 3) continue;
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], a = mid(pts.at(-1), pts[0]); P.moveTo(a[0], a[1]); pts.forEach((q, i) => { const e = mid(q, pts[(i + 1) % pts.length]); P.quadraticCurveTo(q[0], q[1], e[0], e[1]); }); P.closePath();
  }
  return { area: P, edge: P };
}
/* The exact voxel edges, for checking a segmentation voxel by voxel. */
function exact(r, id, x0, y0, sx, sy, k) {
  const { m, W, T } = r, area = new Path2D(), edge = new Path2D(), sn = v => Math.round(v * k) / k, gx = i => sn(x0 + (i - 0.5) * sx), gy = i => sn(y0 + (i - 0.5) * sy), on = (x, y) => x >= 0 && y >= 0 && x < W && y < T && m[y * W + x] >= id;
  for (let y = 0; y < T; y++) for (let x = 0; x < W; x++) {
    if (!on(x, y)) continue; if (!on(x - 1, y)) { let e = x; while (on(e, y)) e++; area.rect(gx(x), gy(y), gx(e) - gx(x), gy(y + 1) - gy(y)); edge.moveTo(gx(x), gy(y)); edge.lineTo(gx(x), gy(y + 1)); }
    if (!on(x + 1, y)) { edge.moveTo(gx(x + 1), gy(y)); edge.lineTo(gx(x + 1), gy(y + 1)); } if (!on(x, y - 1)) { edge.moveTo(gx(x), gy(y)); edge.lineTo(gx(x + 1), gy(y)); } if (!on(x, y + 1)) { edge.moveTo(gx(x), gy(y + 1)); edge.lineTo(gx(x + 1), gy(y + 1)); }
  }
  return { area, edge };
}

/* ---------- film sheet ---------- */
function span(a) { // first and last slice that hold any of the head, or of the tumour
  const o = scan.outline[a], top = Math.max(...o) * 0.06, full = [o.findIndex(v => v > top), o.findLastIndex(v => v > top)], L = scan.lab;
  return S.layout === 'sheet' && S.range === 'tumour' && L?.vals.length ? [L.off[a], L.off[a] + L.dim[a] - 1] : full;
}
function drawSheet(p) {
  const x = p.x, { w, dpr } = p, h = p.h - $('deck').offsetHeight - 8, P = PLANES[p.plane], c = chOf(p), sp = scan.sp, W = scan.dim[P.h] * sp[P.h], T = scan.dim[P.v] * sp[P.v], [a, z] = span(P.n), len = z - a + 1;
  let best = null; for (let cols = 2; cols <= 9; cols++) { const cw = w / cols, rows = Math.max(1, Math.round(h / (cw * (T + 10) / (W + 8)))), n = cols * rows, step = Math.max(1, Math.ceil(len / n)), used = Math.ceil(len / step), sc = Math.min((cw - 8) / W, (h / rows - 8) / T), score = sc * sc * used * (cw >= 96 ? 1 : 0.4) - Math.abs(used - 24) * 0.02 * sc * sc * used; if (!best || score > best.score) best = { cols, rows, step, used, sc, score }; }
  const { cols, rows, step, used, sc } = best, cw = w / cols, ch = h / rows, start = a + Math.floor((len - 1 - (used - 1) * step) / 2), f = flipped(P.h), d = f ? -1 : 1; p.cells = [];
  x.setTransform(dpr, 0, 0, dpr, 0, 0); x.globalAlpha = 1; x.fillStyle = S.map === 'inv' ? '#fff' : '#000'; x.fillRect(0, 0, w, p.h);
  let near = null; const now = S.pos[P.n];
  for (let i = 0; i < used; i++) {
    const n = start + i * step, l = (i % cols) * cw, t = (i / cols | 0) * ch, mx = l + cw / 2, my = t + ch / 2, sx = sp[P.h] * sc, sy = sp[P.v] * sc, X = u => mx + d * (u - scan.off[P.h] - (scan.dim[P.h] - 1) / 2) * sx, Y = u => my - (u - scan.off[P.v] - (scan.dim[P.v] - 1) / 2) * sy;
    if (pixels(p, c, P, n)) { x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(p.img, mx - W * sc / 2, my - T * sc / 2, W * sc, T * sc); }
    if (S.labels) drawInk(p, x, P, n, X, Y, sx, sy, 0.8); p.cells.push({ n, l, t }); if (near === null || Math.abs(n - now) < Math.abs(p.cells[near].n - now)) near = i;
    x.font = '400 13px ' + FONT; text(x, fileAt(P.n, n) + 1, l + 7, t + 6, 'left', 'top', '#d6d6d6');
  }
  x.strokeStyle = S.map === 'inv' ? '#ccc' : '#2d2d2d'; x.lineWidth = 1; x.beginPath(); for (let i = 1; i < cols; i++) { x.moveTo(i * cw, 0); x.lineTo(i * cw, h); } for (let i = 1; i < rows; i++) { x.moveTo(0, i * ch); x.lineTo(w, i * ch); } x.stroke();
  if (near !== null) { const q = p.cells[near]; x.strokeStyle = S.map === 'inv' ? '#111' : '#fff'; x.lineWidth = 2; x.strokeRect(q.l + 1, q.t + 1, cw - 2, ch - 2); } p.cw = cw; p.ch2 = ch;
}

/* ---------- measuring ---------- */
function drawLines(p, x, P, n) {
  const all = S.lines.filter(l => l.plane === p.plane && l.n === n).concat(S.draft && S.draft.plane === p.plane && S.draft.n === n ? [S.draft] : []);
  for (const l of all) {
    const a = [p.X(l.a[0]), p.Y(l.a[1])], b = [p.X(l.b[0]), p.Y(l.b[1])], u = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / u * 6, ny = (b[0] - a[0]) / u * 6;
    x.beginPath(); x.moveTo(...a); x.lineTo(...b); for (const q of [a, b]) { x.moveTo(q[0] - nx, q[1] - ny); x.lineTo(q[0] + nx, q[1] + ny); } x.lineCap = 'round'; x.strokeStyle = '#000b'; x.lineWidth = 5; x.stroke(); x.strokeStyle = '#fff'; x.lineWidth = 2; x.stroke();
    const e = b[0] >= a[0] ? b : a; x.font = '700 16px ' + FONT; const t = l.mm.toFixed(1) + ' mm', wide = x.measureText(t).width, right = e[0] + 12 + wide < p.w - 6; text(x, t, right ? e[0] + 12 : Math.min(a[0], b[0]) - 12, right ? e[1] : (a[0] < b[0] ? a : b)[1], right ? 'left' : 'right', 'middle');
  }
}
const setMeasure = on => { S.measure = on; $('measure').setAttribute('aria-pressed', on); linesUi(); need(1); }, linesUi = () => $('unmeasure').hidden = !S.lines.length;
$('measure').onclick = () => { if (!S.measure && (S.layout === 'sheet' || S.solo === '3d')) { S.layout = 'planes'; S.solo = S.from = null; arrange(); } setMeasure(!S.measure); }; $('unmeasure').onclick = () => { S.lines = []; linesUi(); need(1); };

/* ---------- the 3D view ---------- */
let busy3 = 0, settle, drawn3 = false; const quality = { fast: 0.6, fine: 1, slow: false, set: false };
const moving = () => { busy3 = 1; clearTimeout(settle); settle = setTimeout(() => { busy3 = 0; need(4); }, 170); };
function drawSolid(dpr) {
  if (!solid.gl || !scan.shape) return; if (busy3 && quality.slow) return;
  const c = scan.ch[S.ch] || scan.ch.find(Boolean), b = gl.getBoundingClientRect(); if (!b.width || !c) return;
  const k = dpr * (busy3 ? quality.fast : quality.fine), max = Math.sqrt(3.2e6 / (b.width * b.height * k * k)), s = k * Math.min(1, max), tumour = found(scan), vals = scan.lab?.vals || [], on = i => vals[i]?.on && S.labels;
  const t = performance.now(), ok = solid.draw(scan, c, { ...S.cam, mode: S.look, cut: S.pos.map((v, i) => (v + 0.5) * scan.sp[i]), surface: SURFACE, map: lutBytes, tumour, white: !scan.lab && !!tumour, inks: [0, 1, 2, 3].map(i => vals[i] ? rgb(vals[i].ink).map(v => v / 255) : [1, 1, 1]), show: !scan.lab && tumour ? [1, 0, 0, 0] : [0, 1, 2, 3].map(i => on(i) ? (i === 0 && vals.length > 1 ? 0.3 : 0.88) : 0) }, Math.round(b.width * s), Math.round(b.height * s), !busy3);
  if (ok) { solid.finish(); const ms = performance.now() - t; if (busy3) { if (ms > 45) quality.fast = Math.max(0.22, quality.fast * 0.8); else if (ms < 14) quality.fast = Math.min(0.9, quality.fast * 1.1); if (ms > 260 && quality.fast < 0.25) quality.slow = true; } else if (ms > 280) { quality.fine = Math.max(0.5, quality.fine * 0.7); quality.set = true; } else if (ms < 60 && !quality.set) { quality.fine = 1.5; quality.set = true; need(4); } }
  size(over, b, dpr); const x = over.getContext('2d'), w = b.width, h = b.height, main = S.solo === '3d', z1 = main ? 20 : w < 330 ? 14 : 16; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h); if (!solid.axes) return;
  if (!ok && !drawn3) { x.font = '400 14px ' + FONT; text(x, 'Preparing 3D', w / 2, h / 2, 'center', 'middle', '#d0d0d0'); return; } drawn3 ||= ok;
  const side = (v, s) => { const l = [0, 1, 2].map(i => [Math.abs(v[i]), ENDS[i][v[i] * s > 0 ? 1 : 0]]).sort((a, b) => b[0] - a[0]); return l[0][1] + (l[1][0] > 0.5 * l[0][0] ? l[1][1] : ''); }, { R, U } = solid.axes, map = S.map; S.map = 'grey';
  x.font = '700 ' + (main ? 19 : z1) + 'px ' + FONT; text(x, '3D', main ? 14 : 10, main ? 12 : 8, 'left', 'top'); if (estimated() && w > 250) { x.font = '400 ' + (main ? 14.5 : 13.5) + 'px ' + FONT; text(x, estimated(), main ? 14 : 10, main ? 36 : 29, 'left', 'top', '#d0d0d0'); } x.font = '800 ' + z1 + 'px ' + FONT; text(x, side(R, -1), main ? 14 : 8, h / 2, 'left', 'middle'); text(x, side(R, 1), w - (main ? 14 : 8), h / 2, 'right', 'middle'); if (w > 190) text(x, side(U, 1), w / 2, main ? 11 : 6, 'center', 'top'); S.map = map;
}
solid.onready = () => need(4); solid.onfail = () => { const p = panes.get('3d'); p.pic.replaceChildren(el('p', { className: 'nogl', textContent: 'The 3D view could not start on this graphics card. The slices are not affected.' }), p.grow); };
function turnable(p) {
  let m = null; const stopTurn = () => m = null;
  gl.onpointerdown = e => { m = { x: e.clientX, y: e.clientY, az: S.cam.az, el: S.cam.el }; gl.setPointerCapture(e.pointerId); };
  gl.onpointermove = e => { if (!m) return; moving(); S.cam.az = m.az - (e.clientX - m.x) * 0.009; S.cam.el = clamp(m.el + (e.clientY - m.y) * 0.009, -1.5, 1.5); need(4); };
  gl.onpointerup = gl.onpointercancel = stopTurn; gl.ondblclick = () => enlarge(p);
  gl.addEventListener('wheel', e => { e.preventDefault(); moving(); S.cam.zoom = clamp(S.cam.zoom * Math.exp(-e.deltaY * 0.0014), 0.6, 6); need(4); }, { passive: false });
  gl.onkeydown = e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); moving(); S.cam.az += d[0] * 0.15; S.cam.el = clamp(S.cam.el + d[1] * 0.15, -1.5, 1.5); need(4); };
}

/* Turns a wheel or a trackpad into whole slices: one for each notch. */
function roller() { let roll = 0; return (d, lines) => { roll += d * (lines ? 30 : 1); const big = Math.abs(d) >= 60 || lines, n = big ? Math.sign(d) : Math.trunc(roll / 26); if (n) roll = big ? 0 : roll - n * 26; return n; }; }

/* ---------- pointer on slices ---------- */
function pointable(p) {
  const c = p.cv, touch = new Map(), roll = roller(); let m = null, pinch = null;
  const spot = e => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const goTo = e => { const P = PLANES[p.plane], [u, v] = p.back(...spot(e)), q = S.pos.slice(); q[P.h] = u; q[P.v] = v; go(q); };
  c.oncontextmenu = e => e.preventDefault();
  c.onpointerdown = e => {
    if (!scan || !p.w) return; touch.set(e.pointerId, spot(e));
    if (touch.size === 2 && !p.sheet) { const [a, b] = [...touch.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: S.view[p.plane].z }; m = null; return; }
    if (p.sheet) { const [a, b] = spot(e), q = p.cells?.find(q => a >= q.l && a < q.l + p.cw && b >= q.t && b < q.t + p.ch2); if (q && e.button === 0) { const s = S.pos.slice(); s[PLANES[p.plane].n] = q.n; go(s); } if (e.button !== 2) return; }
    const ch = chOf(p), P = PLANES[p.plane], kind = e.button === 2 ? 'contrast' : e.button === 1 || e.shiftKey ? 'pan' : S.measure && !p.sheet ? 'measure' : 'go'; if (!ch) return; if (e.button === 1) e.preventDefault();
    m = { kind, x: e.clientX, y: e.clientY, ch, lo: ch.lo, hi: ch.hi, view: { ...S.view[p.plane] } }; c.setPointerCapture(e.pointerId);
    if (kind === 'go') goTo(e); if (kind === 'measure') { const q = p.back(...spot(e)); S.draft = { plane: p.plane, n: S.pos[P.n], a: q, b: q, mm: 0 }; }
  };
  c.onpointermove = e => {
    if (touch.has(e.pointerId)) touch.set(e.pointerId, spot(e));
    if (pinch && touch.size === 2) { const [a, b] = [...touch.values()]; zoomTo(pinch.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d, p, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); return; }
    if (!m) return; const dx = e.clientX - m.x, dy = e.clientY - m.y, P = PLANES[p.plane];
    if (m.kind === 'go') goTo(e);
    else if (m.kind === 'pan' && !p.sheet) { const a = p.back(0, 0), b = p.back(1, 1), V = S.view[p.plane]; V.h = m.view.h - (b[0] - a[0]) * dx; V.v = m.view.v - (b[1] - a[1]) * dy; need(1); }
    else if (m.kind === 'measure' && S.draft) { S.draft.b = p.back(...spot(e)); S.draft.mm = Math.hypot((S.draft.b[0] - S.draft.a[0]) * scan.sp[P.h], (S.draft.b[1] - S.draft.a[1]) * scan.sp[P.v]); need(1); }
    else if (m.kind === 'contrast') { const u = (m.ch.hi0 - m.ch.lo0) / 260, w = Math.max(u, m.hi - m.lo + dx * u), mid = (m.hi + m.lo) / 2 + dy * u; setWindow(m.ch, mid - w / 2, mid + w / 2); }
  };
  c.onpointerup = c.onpointercancel = e => { touch.delete(e.pointerId); if (touch.size < 2) pinch = null; if (m?.kind === 'measure' && S.draft) { if (S.draft.mm > 0.5 && e.type === 'pointerup') S.lines.push(S.draft); S.draft = null; linesUi(); need(1); } m = null; };
  c.ondblclick = () => { if (!S.measure) enlarge(p); };
  c.addEventListener('wheel', e => {
    if (!scan) return; e.preventDefault(); if (e.ctrlKey || e.metaKey) { if (!p.sheet) { const [a, b] = spot(e); zoomTo(S.view[p.plane].z * Math.exp(-e.deltaY * (Math.abs(e.deltaY) < 40 ? 0.012 : 0.0022)), p, a, b); } return; }
    const n = roll(e.deltaY, e.deltaMode); if (n) move(PLANES[p.plane].n, -n);
  }, { passive: false });
}
function zoomTo(z, p = live.find(q => q.x && !q.sheet && q.plane === lead()), a, b) {
  if (!scan || !p) return; z = clamp(z, 1, 12); const V = S.view[p.plane], P = PLANES[p.plane];
  if (z === 1) Object.assign(V, { z, h: 0, v: 0 }); else { const mid = [scan.off[P.h] + (scan.dim[P.h] - 1) / 2, scan.off[P.v] + (scan.dim[P.v] - 1) / 2], [u, v] = a === undefined ? [S.pos[P.h], S.pos[P.v]] : p.back(a, b), f = V.z / z; V.h = u + (mid[0] + V.h - u) * f - mid[0]; V.v = v + (mid[1] + V.v - v) * f - mid[1]; V.z = z; }
  zoomUi(); need(1);
}
const zoomBy = f => zoomTo((S.view[lead()]?.z || 1) * f), zoomUi = () => { const z = S.view[lead()]?.z || 1; if ($('fit')) $('fit').textContent = z === 1 ? 'Fit' : Math.round(z * 100) + '%'; };

/* ---------- the crosshair ---------- */
function go(q) { S.pos = q.map((v, i) => clamp(Math.round(v), 0, scan.D[i] - 1)); moving(); here(); need(5); }
function move(axis, n) { const q = S.pos.slice(); q[axis] += n; go(q); }
function here() {
  const { pos } = S, { off, dim, lab } = scan, i = pos.map((v, k) => v - off[k]), inside = i.every((v, k) => v >= 0 && v < dim[k]), at = i[0] + dim[0] * (i[1] + dim[1] * i[2]);
  const f = [0, 0, 0]; scan.perm.forEach((c, r) => f[c] = fileAt(r, pos[r])); const w = scan.head.M.map(r => r[0] * f[0] + r[1] * f[1] + r[2] * f[2] + r[3]);
  const value = c => !c ? '' : !inside ? fmt(c.bg == null ? NaN : c.bg * c.sl + c.it) : fmt(c.data[at] * c.sl + c.it); if ($('chs').hidden) $('volAt').textContent = value(scan.ch[S.ch]); else [...$('chs').children].forEach((b, i) => b.lastChild.textContent = value(scan.ch[i]));
  let r = null; if (lab?.vals.length) { const j = pos.map((v, k) => v - lab.off[k]); if (j.every((v, k) => v >= 0 && v < lab.dim[k])) r = lab.vals[lab.data[j[0] + lab.dim[0] * (j[1] + lab.dim[1] * j[2])] - 1]; }
  $('where').replaceChildren(...(r ? [el('i', { style: 'background:' + r.ink }), r.short] : lab ? ['No label'] : []));
  $('vox').textContent = f.join(', '); $('mm').textContent = w.map((v, k) => ENDS[k][v < 0 ? 0 : 1] + ' ' + +Math.abs(v).toFixed(1)).join(', ') + ' mm';
  for (const t of tracks) { t.input.value = pos[t.a]; const n = fileAt(t.a, pos[t.a]) + 1; t.out.firstChild.textContent = n; t.out.lastChild.textContent = ' of ' + scan.D[t.a]; t.input.setAttribute('aria-valuetext', 'Slice ' + n + ' of ' + scan.D[t.a]); }
}

/* ---------- one slider for each direction: drag it, scroll over it or use the arrow keys ---------- */
const tracks = ['axial', 'coronal', 'sagittal'].map(id => {
  const P = PLANES[id], t = { id, a: P.n }; t.input = el('input', { type: 'range', min: 0, id: 'slice-' + id, 'aria-label': P.name + ' slice', oninput: e => { const q = S.pos.slice(); q[t.a] = +e.target.value; go(q); } }); t.out = el('output', {}, el('b'), el('span'));
  t.row = el('div', { className: 'track' }, t.input, t.out); const roll = roller();
  t.row.addEventListener('wheel', e => { if (!scan || e.ctrlKey || e.metaKey) return; e.preventDefault(); const n = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? roll(e.deltaX, e.deltaMode) : -roll(e.deltaY, e.deltaMode); if (n) move(t.a, n); }, { passive: false }); return t;
});
function tracksUi() {
  for (const t of tracks) {
    const home = S.layout === 'planes' ? live.find(p => p.id === t.id)?.pic : S.plane === t.id ? $('deck') : null;
    if (!home) t.row.remove(); else if (t.row.parentElement !== home) home.append(t.row); if (scan) t.input.max = scan.D[t.a] - 1;
  }
}
function tip(e, head, rows, top, foot) {
  const t = $('tip'); if (!e) { t.hidden = true; return; } t.replaceChildren(el('b', { textContent: head }), ...rows.map(([c, v, n]) => el('div', {}, el('span', { style: 'background:' + c }), el('strong', { textContent: v }), el('span', { textContent: n }))), ...(foot ? [el('p', { textContent: foot })] : [])); t.hidden = false;
  const b = t.getBoundingClientRect(); t.style.left = clamp(e.clientX - b.width / 2, 6, innerWidth - b.width - 6) + 'px'; const y = (top ?? e.clientY) - b.height - 10; t.style.top = (y < 4 ? e.clientY + 20 : y) + 'px';
}

/* ---------- side panel ---------- */
function tabs() { // each channel's button also shows its value at the crosshair; the space for it is fixed, so the bar never shifts
  const n = scan.ch.length, many = n > 6; $('chs').hidden = many; $('volPick').hidden = !many; $('vol').max = n - 1; $('vol').value = S.ch; $('volOut').textContent = (S.ch + 1) + ' of ' + n;
  if (!many) $('chs').replaceChildren(...scan.names.map((t, i) => { const c = scan.ch[i], room = c ? Math.min(7, Math.max(fmt(c.max).length, fmt(c.min).length, Number.isInteger(c.max) ? 1 : 4)) : 1; return el('button', { 'data-v': i, disabled: !c, title: [ABOUT[t.toLowerCase()], 'The number is the value at the crosshair.'].filter(Boolean).join(' '), 'aria-pressed': i === S.ch, onclick: () => setCh(i) }, el('span', { textContent: t }), el('b', { style: 'min-width:' + room + 'ch' })); }));
}
function setCh(i) { if (!scan?.ch[i]) return; S.ch = i; tabs(); here(); contrast(); need(5); }
$('vol').oninput = e => setCh(+e.target.value);
function regionsUi() {
  const L = scan.lab, has = !!L?.vals.length, E = !L && found(scan); $('noLab').hidden = has; $('hasLab').hidden = !has; $('labW').hidden = !has; $('labels').checked = S.labels; $('estV').hidden = $('acc').hidden = !E;
  if (!has) { // an estimate is only told about here: it is always shown in 3D, so there is nothing to switch
    $('regT').textContent = E ? 'Estimated tumour' : 'Tumour regions'; $('noLabT').textContent = E ? MODEL.note + (E.sure < MODEL.low ? ' ' + MODEL.doubt : '') : scan.guessing ? 'No label file, so the tumour is being estimated from the four channels.' : scan.est ? 'No label file, and the estimate found no tumour in this scan.' : L ? 'The label file for this scan marks no tumour.' : scan.noGuess ? 'No label file, and the tumour could not be estimated from this scan.' : fourOf(scan) ? 'No label file open for this scan.' : 'No label file open for this scan. The tumour can be estimated only when FLAIR, T1w, T1gd and T2w are all there, at about 1 mm.';
    if (E) { $('estML').textContent = about(E.vals[0].ml); $('estGo').onclick = () => go(E.seat); $('accT').textContent = MODEL.score; } return;
  }
  const v = L.vals, sum = v.reduce((t, r) => t + r.ml, 0), brats = v.every(r => r.v >= 1 && r.v <= 3) && v.some(r => /enhancing/i.test(r.name)); $('regT').textContent = brats ? 'Tumour regions' : 'Regions';
  $('share').replaceChildren(...v.map(r => { const s = el('span'); s.style.cssText = 'flex:' + r.ml + ' 1 0;background:' + r.ink + ';opacity:' + (r.on ? 1 : 0.25); return s; })); $('share').setAttribute('aria-label', v.map(r => r.name + ' ' + Math.round(r.ml / sum * 100) + '%').join(', '));
  const rows = v.map(r => el('li', {}, el('label', { '--c': r.ink }, el('input', { type: 'checkbox', checked: r.on, onchange: e => { r.on = e.target.checked; regionsUi(); contrast(); need(5); } }), brats ? r.short : r.name), el('b', { textContent: mL(r.ml) }), el('button', { className: 'b', title: 'Go to ' + r.name.toLowerCase(), 'aria-label': 'Go to ' + r.name.toLowerCase(), onclick: () => go(r.at) }, icon('go'))));
  const line = (t, x) => el('li', { className: 'sum' }, t, el('b', { textContent: mL(x) }));
  if (v.length > 1) rows.push(line(brats ? 'Whole tumour' : 'All regions', sum)); if (brats && v.length > 1) rows.push(line('Tumour core', v.reduce((t, r) => t + (r.v > 1 ? r.ml : 0), 0))); $('regs').replaceChildren(...rows);
}
const about = x => (x >= 10 ? x.toFixed(0) : x.toFixed(1)) + ' mL'; // an estimate does not deserve decimals
const styleUi = () => { for (const b of $('style').firstElementChild.children) b.setAttribute('aria-pressed', b.dataset.v === S.style); $('op').value = S.op; };
const setLabels = on => { S.labels = on; $('labels').checked = on; need(5); }, setStyle = v => { S.style = v; styleUi(); keep(); need(1); };
$('labels').onchange = e => setLabels(e.target.checked); $('style').firstElementChild.onclick = e => { if (e.target.dataset.v) setStyle(e.target.dataset.v); }; $('op').oninput = e => { S.op = +e.target.value; keep(); need(1); };

function setWindow(c, lo, hi) { const g = ((c.max - c.min) || 1) / 2000; if (!(hi > lo + g)) hi = lo + g; c.lo = lo; c.hi = hi; if (c === scan.ch[S.ch]) contrast(); if (S.look === 'cutaway') { moving(); need(5); } else need(1); }
function contrast() {
  const c = scan.ch[S.ch]; if (!c) return; $('conN').textContent = scan.names[S.ch]; const f = v => clamp((v - c.x0) / ((c.x1 - c.x0) || 1), 0, 1); $('loR').value = f(c.lo) * 1000; $('hiR').value = f(c.hi) * 1000;
  for (const [i, v] of [['lo', c.lo], ['hi', c.hi]]) if (document.activeElement !== $(i)) $(i).value = fmt(+v.toPrecision(4));
  const cv = $('hist'), b = cv.getBoundingClientRect(); if (!b.width) return; const k = Math.min(devicePixelRatio || 1, 2.5); size(cv, b, k); const x = cv.getContext('2d'), w = b.width, h = b.height, base = h - 17, pad = 6.5, X = t => pad + (w - 2 * pad) * t, n = c.bins.length; x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, w, h);
  x.beginPath(); x.moveTo(X(0), base); for (let i = 0; i < n; i++) { const y = base - c.all[i] * (base - 7); x.lineTo(X(i / n), y); x.lineTo(X((i + 1) / n), y); } x.lineTo(X(1), base); x.fillStyle = '#7a7a7a'; x.fill();
  x.fillStyle = '#0009'; x.fillRect(0, 0, X(f(c.lo)), base); x.fillRect(X(f(c.hi)), 0, w - X(f(c.hi)), base);
  (c.reg || []).forEach((r, i) => { const v = scan.lab.vals[i]; if (!v?.on) return; x.beginPath(); r.forEach((q, j) => x.lineTo(X((j + 0.5) / n), base - q * (base - 7) * 0.96)); x.strokeStyle = '#000a'; x.lineWidth = 4; x.lineJoin = 'round'; x.stroke(); x.strokeStyle = v.ink; x.lineWidth = 2; x.stroke(); });
  const g = x.createLinearGradient(X(f(c.lo)), 0, Math.max(X(f(c.lo)) + 1, X(f(c.hi))), 0); for (let i = 0; i <= 8; i++) { const j = Math.round(i / 8 * 255) * 4; g.addColorStop(i / 8, 'rgb(' + lutBytes.slice(j, j + 3).join() + ')'); } x.fillStyle = g; x.fillRect(0, base + 3, w, h - base - 3); x.strokeStyle = '#555'; x.lineWidth = 1; x.strokeRect(0.5, base + 3.5, w - 1, h - base - 4);
}
$('hist').parentElement.onpointermove = e => {
  const c = scan?.ch[S.ch]; if (!c || e.pointerType === 'touch' || e.buttons) return tip(); const b = $('hist').getBoundingClientRect(), n = c.bins.length, w = (c.x1 - c.x0) / n, i = clamp(Math.floor((e.clientX - b.left - 6.5) / (b.width - 13) * n), 0, n - 1), pc = h => { const t = h.reduce((a, v) => a + v, 0); return (t ? h[i] / t * 100 : 0).toFixed(1) + '%'; };
  const on = (scan.lab?.vals || []).map((v, k) => [v, c.raw?.[k]]).filter(([v, h]) => v.on && h); tip(e, scan.names[S.ch] + ' ' + fmt(+(c.x0 + i * w).toPrecision(5)) + ' to ' + fmt(+(c.x0 + (i + 1) * w).toPrecision(5)), [['#8a8a8a', pc(c.bins), 'of the whole scan'], ...on.map(([v, h]) => [v.ink, pc(h), 'of ' + v.name.toLowerCase()])], b.top, on.length ? 'Each curve is drawn to its own peak.' : '');
};
$('hist').parentElement.onpointerleave = () => tip();
{ const act = f => () => { const c = scan?.ch[S.ch]; if (c) f(c, x => c.x0 + x / 1000 * (c.x1 - c.x0), (c.x1 - c.x0) * 0.004); };
  $('loR').oninput = act((c, v, g) => setWindow(c, Math.min(v(+$('loR').value), c.hi - g), c.hi)); $('hiR').oninput = act((c, v, g) => setWindow(c, c.lo, Math.max(v(+$('hiR').value), c.lo + g)));
  $('lo').onchange = act(c => { const v = parseFloat($('lo').value.replace(',', '.')); if (isFinite(v) && v < c.hi) setWindow(c, v, c.hi); $('lo').value = fmt(+c.lo.toPrecision(4)); }); $('hi').onchange = act(c => { const v = parseFloat($('hi').value.replace(',', '.')); if (isFinite(v) && v > c.lo) setWindow(c, c.lo, v); $('hi').value = fmt(+c.hi.toPrecision(4)); });
  $('auto').onclick = act(c => setWindow(c, c.lo0, c.hi0)); $('full').onclick = act(c => setWindow(c, c.min, c.max)); $('map').onchange = e => { setMap(e.target.value); keep(); contrast(); need(5); }; }
for (const k of ['radio', 'cross', 'smooth']) { $(k).checked = S[k]; $(k).onchange = e => { S[k] = e.target.checked; keep(); need(1); }; }
const faceTumour = () => { const x = found(scan) ? found(scan).seat[0] - scan.off[0] - scan.dim[0] / 2 : 1; S.cam = { az: x >= 0 ? 0.62 : 2.52, el: 0.34, zoom: 1.16 }; };
const toTumour = () => { if (found(scan)) { S.pos = found(scan).seat.slice(); faceTumour(); } };
function resetView() { for (const k in PLANES) S.view[k] = { z: 1, h: 0, v: 0 }; faceTumour(); zoomUi(); }
$('reset').onclick = () => { if (!scan) return; resetView(); S.solo = S.from = null; scan.ch.forEach(fresh); if (found(scan)) S.pos = found(scan).seat.slice(); contrast(); here(); arrange(); };

function show(s) {
  scan = s; $('none').hidden = true; document.body.classList.remove('empty'); if (S.ch >= s.ch.length || !s.ch[S.ch]) S.ch = Math.max(0, s.ch.findIndex(Boolean)); S.lines = []; S.draft = null; linesUi();
  S.pos = found(s)?.seat.slice() ?? s.off.map((o, i) => o + (s.dim[i] >> 1)); resetView();
  moving(); ui(); guess(s);
}
function ui() {
  const h = scan.head, r2 = v => +v.toFixed(2); $('name').textContent = scan.name;
  $('what').textContent = (scan.lab ? 'Labelled' : (scan.test ? 'Test scan, no' : 'No') + ' labels') + ', ' + h.dims.join(' × '); document.title = scan.name + ', BRATS dataset reader';
  const sp = [0, 0, 0]; scan.perm.forEach((c, r) => sp[c] = r2(scan.sp[r])); const run = [0, 1, 2].map(c => { const r = scan.perm.indexOf(c); return { R: 'right', L: 'left', A: 'front', P: 'back', S: 'top', I: 'bottom' }[ENDS[r][scan.sign[r] > 0 ? 1 : 0]]; });
  const rows = [['Format', 'NIfTI-' + h.version + ', ' + h.typeName + (h.le ? '' : ', big-endian')], ['Array', h.dims.concat(h.nt > 1 ? h.nt : []).join(' × ')], ['Voxel size', sp.join(' × ') + ' mm'], ['Axes run to', run.join(', ') + (h.from ? ' (' + h.from + ')' : ' (assumed; the header gives none)')], ['Affine', h.M.map(r => r.map(v => +v.toFixed(3)).join(' ')).join(' / ')], ['Scaling', h.sl === 1 && !h.it ? 'None' : '× ' + fmt(h.sl) + ' + ' + fmt(h.it)], ['Range', scan.ch.map((c, i) => c && scan.names[i] + ' ' + fmt(c.min) + ' to ' + fmt(c.max)).filter(Boolean).slice(0, 8).join('; ')], ['Note', h.note || 'None']];
  $('file').replaceChildren(...rows.flatMap(([a, b]) => [el('dt', { textContent: a }), el('dd', { textContent: b })])); tabs(); regionsUi(); styleUi(); lookUi(); listCases(true); $('list').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); arrange(); here(); contrast();
}

/* ---------- keys, files, drops ---------- */
addEventListener('click', e => { if (e.detail) e.target.closest?.('button')?.blur(); }); // after a mouse click the keys go back to the scan
addEventListener('keydown', e => {
  if (!scan || e.ctrlKey || e.metaKey || e.altKey) return; const t = e.target, typing = t.matches?.('input:not([type=range]):not([type=checkbox]),select,textarea'), k = e.key.toLowerCase(); if (typing) return; const axis = PLANES[lead()].n, slide = { arrowup: 1, arrowdown: -1, pageup: 10, pagedown: -10 }[k];
  if (slide && !t.matches?.('input')) { e.preventDefault(); move(axis, slide); } else if (/^[1-9]$/.test(k)) setCh(k - 1); else if (k === 'n') stepCase(1); else if (k === 'p') stepCase(-1); else if (k === 'l' && scan.lab) setLabels(!S.labels); else if (k === 'o') setStyle(S.style === 'fill' ? 'line' : 'fill'); else if (k === 'm') $('measure').click(); else if (k === 'c') $('cross').click(); else if (k === 'f') solo();
  else if (k === '+' || k === '=') zoomBy(1.4); else if (k === '-') zoomBy(1 / 1.4); else if (k === '0') zoomTo(1); else if (k === 'escape') { if (S.measure) setMeasure(false); else if (S.solo) solo(); }
});
/* Four ways in: scans or labels, each as a folder or as files. The start screen and the side panel have the same buttons. */
const canFolder = 'webkitdirectory' in $('inD'); for (const b of document.querySelectorAll('[data-open]')) { if (/D$/.test(b.dataset.open) && !canFolder) b.hidden = true; b.onclick = () => $(b.dataset.open).click(); }
for (const [i, go] of [['inD', l => take(l, true)], ['inF', l => take(l, false)], ['inLD', takeLabels], ['inL', takeLabels]]) $(i).onchange = e => { const l = pick(e.target.files); e.target.value = ''; if (l.length) go(l); };
async function walk(entry, path, out) { if (entry.isFile) out.push({ file: await new Promise((y, n) => entry.file(y, n)), path: path + entry.name }); else { const rd = entry.createReader(); for (;;) { const l = await new Promise((y, n) => rd.readEntries(y, n)); if (!l.length) break; await Promise.all(l.map(e => walk(e, path + entry.name + '/', out))); } } }
let deep = 0; const hasFiles = e => [...e.dataTransfer?.types || []].includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { deep++; $('drop').hidden = false; } }); addEventListener('dragleave', e => { if (hasFiles(e) && --deep <= 0) { deep = 0; $('drop').hidden = true; } }); addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => { e.preventDefault(); deep = 0; $('drop').hidden = true; const plain = pick(e.dataTransfer.files), en = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean), out = [], folder = en.some(x => x.isDirectory); if (folder) { busy('the folder', 0.1); try { for (const x of en) await walk(x, '', out); } catch {} idle(); } const l = out.length ? out : plain; if (l.length) take(l, folder); });
new ResizeObserver(() => { need(5); if (scan) contrast(); }).observe(film);

/* ---------- saving ---------- */
let saver = null;
(async () => { const d = window.claude?.use ? await window.claude.use('downloads').catch(() => null) : null;
  saver = d ? (filename, data) => d.save({ filename, data }) : window.claude ? null : async (name, data) => { const a = el('a', { href: URL.createObjectURL(new Blob([data])), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  $('save').hidden = !saver; if (saver && scan) listCases(true); })();
const saved = p => p.catch(e => { if (e?.code !== 'declined') say('The file could not be saved here. Try again, or open the reader in a browser.'); });
$('save').onclick = async () => {
  if (!scan || !saver) return; busy3 = 0; S.shot = true; due = 5; paint(); const f = film.getBoundingClientRect(), k = Math.max(2, Math.min(devicePixelRatio || 1, 3)), foot = 46, o = el('canvas', { width: Math.round(f.width * k), height: Math.round((f.height + foot) * k) }), x = o.getContext('2d'); x.scale(k, k); x.fillStyle = '#1d2732'; x.fillRect(0, 0, f.width, f.height + foot);
  for (const p of live) for (const c of p.id === '3d' ? [gl, over] : [p.cv]) { const b = c.getBoundingClientRect(); if (b.width) x.drawImage(c, b.left - f.left, b.top - f.top, b.width, b.height); }
  S.shot = false; need(5); // back to the working view before the browser draws again
  // The line under the picture: scan, channel and what the colours mean, in type small enough to fit.
  const solid3 = live.some(p => p.id === '3d') && estimated(), items = [[scan.name, 700, '#fff'], [scan.names[S.ch], 400, '#d0d0d0'], ...(S.labels ? scan.lab?.vals || [] : []).filter(r => r.on).map(r => [r.name + ' ' + mL(r.ml), 400, '#f5f5f5', r.ink]), ...(solid3 ? [[solid3 + ', about ' + about(scan.est.vals[0].ml) + ', no label file', 400, '#f5f5f5', '#fff']] : [])];
  let px = 15; const face = w => x.font = w + ' ' + px + 'px ' + FONT, wide = () => items.reduce((t, [s, w, , ink]) => { face(w); return t + x.measureText(s).width + px * (ink ? 2.3 : 1.1); }, 12); while (px > 10 && wide() > f.width - 6) px -= 0.5;
  let a = 12; const y = f.height + foot / 2 + 1; x.textBaseline = 'middle'; x.textAlign = 'left'; for (const [s, w, c, ink] of items) { if (ink) { x.fillStyle = ink; x.fillRect(a, y - px * 0.45, px * 0.8, px * 0.8); a += px * 1.2; } face(w); x.fillStyle = c; x.fillText(s, a, y); a += x.measureText(s).width + px * 1.1; }
  const data = await new Promise(r => o.toBlob(r)); saved(saver(scan.name.replace(/[^\w.-]+/g, '_') + '_' + scan.names[S.ch].replace(/\W+/g, '') + '.png', data));
};
function saveCsv() {
  const ids = [...new Set(cases.flatMap(c => (c.vol || []).map(v => v[0])))].sort((a, b) => a - b), q = s => /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  const rows = [['case', ...ids.map(v => regionName(v) + ' (mL)'), 'Total (mL)'], ...cases.filter(c => c.vol).map(c => { const m = new Map(c.vol); return [c.key, ...ids.map(v => (m.get(v) || 0).toFixed(3)), total(c).toFixed(3)]; })]; saved(saver('tumour_volumes.csv', rows.map(r => r.map(q).join(',')).join('\n') + '\n'));
}

/* ---------- start ---------- */
setMap(S.map); lookUi(); styleUi(); resetView(); listCases(); setRail(false);
document.fonts?.load?.('800 20px "Atkinson Hyperlegible Next"').then(() => need(1)).catch(() => {}); document.fonts?.ready?.then(() => { need(5); });
}
