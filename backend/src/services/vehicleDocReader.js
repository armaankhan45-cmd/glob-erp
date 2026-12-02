// Reads chassis no., engine no. and model from an uploaded vehicle document
// (RC, tax invoice, delivery challan, insurance, form 21/22 …).
//   PDF with a text layer  → text is read directly (exact)
//   Photo / scan           → page is straightened, each label ("Chassis No", "Engine No", "Model") is located,
//                            and the value next to / under it is cropped, enlarged and re-read several ways
//                            in a letters+digits-only mode; the readings are then voted on character by character.
//   GEMINI_API_KEY set     → Gemini vision reads photos first (best on phone pictures); OCR is the fallback.
const path = require('path');

const clean = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const VIN = /\b[A-HJ-NPR-Z0-9]{17}\b/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/;
const REGNO = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/;
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;

// An identifier-looking token (engine / chassis numbers have letters and digits; GSTIN, reg no, PAN do not count)
const idLike = (tok, min = 7) => {
  const c = clean(tok);
  return c.length >= min && c.length <= 25 && /\d/.test(c) && /[A-Z]/.test(c) && !GSTIN.test(c) && !REGNO.test(c) && !PAN.test(c);
};
const tokens = (s) => String(s || '').split(/[\s|,;]+/).filter(Boolean);

function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

// What kind of label is this word? (tolerant of OCR slips: "Chasis", "Chassls", "Engme" …)
function labelKind(word) {
  const a = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (a.length < 3) return null;
  if (a === 'vin') return 'chassis';
  if (a === 'ch' || a === 'chas') return 'chassis';
  if (a.length >= 5 && a.length <= 8 && lev(a, 'chassis') <= 2) return 'chassis';
  if (a === 'eng') return 'engine';
  if (a.length >= 5 && a.length <= 7 && lev(a, 'engine') <= 2) return 'engine';
  if (a === 'model' || a === 'models' || a === 'variant' || a === 'mode' || (a.length === 5 && lev(a, 'model') <= 1)) return 'model';
  return null;
}

// ── Text parsing ───────────────────────────────────────────────────────
const LABELS = {
  chassis: /(?:chass?is|chasis|chas|ch\.?)\s*(?:no|number|num|#)?\.?|\bvin\b(?:\s*(?:no|number))?/i,
  engine: /(?:engine|eng|motor)\s*(?:no|number|num|#)?\.?/i,
  model: /(?:vehicle\s+)?(?:model|variant|maker'?s?\s*(?:class|model)|mfg\.?\s*model|make\s*(?:&|and|\/)?\s*model|description\s+of\s+(?:goods|vehicle))\s*(?:name|no|number)?\.?/i,
};
const afterLabel = (lines, i, label) => {
  const m = lines[i].match(label);
  if (!m) return null;
  let rest = lines[i].slice(m.index + m[0].length).replace(/^[\s:.\-–=|]+/, '');
  if (!rest.trim() && lines[i + 1]) rest = lines[i + 1].replace(/^[\s:.\-–=|]+/, '');
  return rest;
};
const MODEL_STOP = /\b(?:chass?is|engine|colou?r|fuel|date|year|class|seating|weight|reg(?:n|istration)?|owner|body|type)\b.*$/i;

function parseVehicleText(raw) {
  const text = String(raw || '').replace(/\r/g, '');
  const lines = text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const found = {};
  const cleanId = (t) => clean(t);

  // "Chassis / Engine No: X / Y" on one line
  for (let i = 0; i < lines.length && !found.chassis; i++) {
    const m = lines[i].match(/chass?is\s*(?:no\.?|number)?\s*(?:\/|&|,|and)\s*engine\s*(?:no\.?|number)?\s*[:.\-=]*\s*(.*)$/i);
    if (!m) continue;
    const ids = (m[1].trim() ? m[1] : (lines[i + 1] || '')).split(/\s*[\/,&]\s*|\s+/).filter(t => idLike(t, 6));
    if (ids[0]) found.chassis = cleanId(ids[0]);
    if (ids[1]) found.engine = cleanId(ids[1]);
  }

  for (let i = 0; i < lines.length; i++) {
    if (!found.chassis && LABELS.chassis.test(lines[i])) {
      const rest = afterLabel(lines, i, LABELS.chassis);
      const tok = tokens(rest).map(cleanId).find(t => t.length >= 9 && /\d/.test(t) && /[A-Z]/.test(t) && !GSTIN.test(t));
      if (tok) found.chassis = tok;
    }
    if (!found.engine && LABELS.engine.test(lines[i]) && !/capacity|cc\b|power|type|cylinder|stroke/i.test(lines[i].replace(LABELS.engine, ''))) {
      const rest = afterLabel(lines, i, LABELS.engine);
      const toks = tokens(rest).map(cleanId);
      let tok = toks.find(t => t.length >= 6 && /\d/.test(t));
      if (tok && toks[1] && toks[0] === tok && tok.length < 12 && /^[A-Z0-9]{3,}$/.test(toks[1]) && /\d/.test(toks[1]) && !/^(MODEL|MAKE|DATE|COLOUR|COLOR|FUEL|YEAR)$/.test(toks[1])) tok += toks[1];
      if (tok) found.engine = tok;
    }
    if (!found.model && LABELS.model.test(lines[i])) {
      let rest0 = (afterLabel(lines, i, LABELS.model) || '').replace(/^[\s\/:.\-–=|]*(?:(?:model|class)\b[\s\/:.\-–=|]*)*/i, '');
      if (!rest0.trim() && lines[i + 1] && !LABELS.chassis.test(lines[i + 1]) && !LABELS.engine.test(lines[i + 1])) rest0 = lines[i + 1];
      const rest = rest0.replace(MODEL_STOP, '').trim();
      const m = rest.replace(/[^A-Za-z0-9 .\-\/()+&]/g, ' ').replace(/\s+/g, ' ').trim();
      if (m.length >= 3 && /[A-Za-z]/.test(m) && !/^(no|name|of|the)$/i.test(m)) found.model = m.toUpperCase().slice(0, 80);
    }
  }

  // Table with the labels in a header row and the values on the row below
  if (!found.chassis || !found.engine) {
    for (let i = 0; i < lines.length - 1; i++) {
      const ws = tokens(lines[i]);
      const kinds = ws.map(labelKind).filter(Boolean);
      if (kinds.length < 2 || ws.some(w => idLike(w))) continue;
      const order = ws.map(labelKind).filter(k => k === 'chassis' || k === 'engine');
      const ids = tokens(lines[i + 1]).filter(t => idLike(t, 6));
      order.forEach((k, n) => { if (ids[n] && !found[k]) found[k] = cleanId(ids[n]); });
      if (!found.model && ws.map(labelKind).pop() === 'model' && ids.length) {
        const row = lines[i + 1]; const last = ids[ids.length - 1];
        const after = row.slice(row.lastIndexOf(last) + last.length).replace(MODEL_STOP, '').trim();
        if (/[A-Za-z]/.test(after) && after.length >= 3) found.model = after.toUpperCase().slice(0, 80);
      }
      if (found.chassis && found.engine) break;
    }
  }

  const allUpper = text.toUpperCase().replace(/[^A-Z0-9\n ]/g, ' ');
  let chassisGuess = false;
  if (!found.chassis) {
    const v = allUpper.match(VIN);
    if (v && /\d/.test(v[0]) && /[A-Z]/.test(v[0])) { found.chassis = v[0]; chassisGuess = true; }
  }

  const out = { chassis_no: found.chassis || '', engine_no: found.engine || '', model: found.model || '' };
  out.found = ['chassis_no', 'engine_no', 'model'].filter(k => out[k]);
  out.guessed = chassisGuess ? ['chassis_no'] : [];
  const seen = new Set();
  out.candidates = tokens(text.replace(/[^A-Za-z0-9\s]/g, ' ')).map(clean).filter(t => idLike(t, 8) && !seen.has(t) && seen.add(t)).slice(0, 8);
  return out;
}

// ── PDF with a text layer ──────────────────────────────────────────────
async function textFromPdf(buf) {
  const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, verbosity: 0 }).promise;
  let text = '';
  for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    let y = null;
    for (const it of content.items) { // rebuild lines from text positions
      if (y !== null) text += Math.abs(it.transform[5] - y) > 2 ? '\n' : ' ';
      text += it.str; y = it.transform[5];
    }
    text += '\n';
  }
  await doc.destroy().catch(() => {});
  return text;
}

// ── OCR engine (one shared Tesseract worker, one job at a time) ────────
let workerP = null, chain = Promise.resolve(), idleTimer = null;
async function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      const { createWorker } = require('tesseract.js');
      const langPath = path.dirname(require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'));
      return createWorker('eng', 1, { langPath, cachePath: require('os').tmpdir(), gzip: true });
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}
async function resetWorker() {
  const p = workerP; workerP = null;
  try { (await p)?.terminate(); } catch { /* ignore */ }
}
function withWorker(fn) {
  const run = chain.then(async () => {
    clearTimeout(idleTimer);
    try { return await fn(await getWorker()); }
    catch (e) { await resetWorker(); throw e; }
    finally { idleTimer = setTimeout(resetWorker, 120000); idleTimer.unref?.(); } // free memory when idle
  });
  chain = run.catch(() => {});
  return run;
}

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
async function setMode(w, psm, whitelist = '') {
  await w.setParameters({ tessedit_pageseg_mode: String(psm), tessedit_char_whitelist: whitelist, user_defined_dpi: '300', preserve_interword_spaces: '1' });
}

const union = (bs) => ({ x0: Math.min(...bs.map(b => b.x0)), y0: Math.min(...bs.map(b => b.y0)), x1: Math.max(...bs.map(b => b.x1)), y1: Math.max(...bs.map(b => b.y1)) });
const NOISE = /^[|\[\]\-_=—–~.,:;'"`\\\/()]+$/;

async function pagePass(w, img, psm = 6) {
  await setMode(w, psm);
  const { data } = await w.recognize(img, {}, { blocks: true });
  const words = [];
  for (const l of data.lines || []) for (const x of l.words || []) {
    const t = String(x.text || '').trim();
    if (t && !NOISE.test(t)) words.push({ t, c: x.confidence, b: x.bbox });
  }
  const lines = (data.lines || []).map(l => ({
    bbox: l.bbox, text: l.text,
    words: (l.words || []).filter(x => String(x.text).trim() && !NOISE.test(String(x.text).trim()))
      .map(x => ({ t: String(x.text).trim(), c: x.confidence, b: x.bbox })).sort((p, q) => p.b.x0 - q.b.x0),
  })).filter(l => l.words.length);
  const hits = new Set(words.map(x => labelKind(x.t)).filter(Boolean));
  return { text: data.text || '', conf: data.confidence || 0, lines, words, hits: hits.size, psm };
}
// Different layout modes suit different pictures (6 = plain block, 11 = scattered text, 3 = auto columns/tables).
async function bestPass(w, img, ok) {
  let best = null;
  for (const psm of [6, 11, 3]) {
    if (best && (best.hits >= 3 || !ok())) break;
    const r = await pagePass(w, img, psm);
    const score = r => r.hits * 1000 + Math.min(r.words.length, 200) + r.conf;
    if (!best || score(r) > score(best)) best = r;
  }
  return best;
}

function estimateSkew(lines) {
  const angles = [];
  for (const l of lines) {
    if (l.words.length < 3) continue;
    const a = l.words[0].b, b = l.words[l.words.length - 1].b;
    const dx = (b.x0 + b.x1) / 2 - (a.x0 + a.x1) / 2;
    if (dx < 300) continue;
    angles.push(Math.atan2((b.y0 + b.y1) / 2 - (a.y0 + a.y1) / 2, dx) * 180 / Math.PI);
  }
  if (angles.length < 2) return 0;
  angles.sort((x, y) => x - y);
  const med = angles[Math.floor(angles.length / 2)];
  return Math.abs(med) > 0.8 && Math.abs(med) < 12 ? med : 0;
}

// Crop one line of text, enlarge it and read it a few different ways.
async function readRegion(w, sharp, page, bb, { ids, set = 'a' }) {
  const meta = await sharp(page).metadata();
  const h = Math.max(8, bb.y1 - bb.y0);
  const padX = Math.round(h * 0.3), padY = Math.round(h * 0.18);
  const x0 = Math.max(0, Math.floor(bb.x0 - padX)), y0 = Math.max(0, Math.floor(bb.y0 - padY));
  const x1 = Math.min(meta.width, Math.ceil(bb.x1 + padX)), y1 = Math.min(meta.height, Math.ceil(bb.y1 + padY));
  if (x1 - x0 < 10 || y1 - y0 < 8) return [];
  const scale = Math.max(1, Math.min(5, 80 / (y1 - y0)));
  const base = () => sharp(page).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
    .resize({ width: Math.round((x1 - x0) * scale), kernel: 'lanczos3' }).grayscale().normalize();
  const w0 = Math.round((x1 - x0) * scale);
  const mean = (await base().stats()).channels[0].mean;
  const at = (k) => sharp(page).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 }).resize({ width: Math.round(w0 * k), kernel: 'lanczos3' }).grayscale().normalize();
  const thr = Math.max(90, Math.min(175, Math.round(mean * 0.78)));
  const variants = [
    base(),
    base().sharpen({ sigma: 1.2 }).gamma(1.3),
    base().threshold(thr),
    at(1.4),
    at(0.75).sharpen({ sigma: 1 }),
    at(1.2).median(3).threshold(Math.min(185, thr + 15)),
  ];
  const chosen = set === 'a' ? variants.slice(0, 3) : variants.slice(3);
  const out = [];
  await setMode(w, 7, ids ? ID_CHARS + '/' : '');
  for (const v of chosen) {
    const img = await v.extend({ top: 18, bottom: 18, left: 24, right: 24, background: '#ffffff' }).png().toBuffer();
    const { data } = await w.recognize(img);
    const t = String(data.text || '').trim();
    if (t) out.push({ text: t, conf: (data.confidence || 0) / 100 });
  }
  return out;
}

function vote(items, { prefer17 = false } = {}) {
  items = items.filter(i => i.s && i.s.length >= 4);
  if (!items.length) return null;
  const byLen = new Map();
  for (const it of items) { const g = byLen.get(it.s.length) || { w: 0, items: [] }; g.w += it.w; g.items.push(it); byLen.set(it.s.length, g); }
  let best = null;
  for (const [len, g] of byLen) { const sc = g.w * (prefer17 && len === 17 && g.items.length >= 2 ? 8 : prefer17 && len === 17 ? 3 : 1); if (!best || sc > best.sc) best = { len, g, sc }; }
  const { len, g } = best; let s = '';
  for (let i = 0; i < len; i++) {
    const t = {}; for (const it of g.items) t[it.s[i]] = (t[it.s[i]] || 0) + it.w;
    s += Object.entries(t).sort((a, b) => b[1] - a[1])[0][0];
  }
  const total = items.reduce((a, b) => a + b.w, 0);
  const agree = g.items.filter(it => it.s === s).reduce((a, b) => a + b.w, 0);
  return { s, conf: Math.min(1, (g.w / total) * (0.45 + 0.55 * agree / g.w)) };
}

// India's VINs are 17 characters and never contain I, O or Q (OCR confuses them with 1 and 0)
const DIGIT_OF = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6' };
const fixVin = (s) => {
  const c = clean(s);
  if (c.length !== 17) return c;
  // I, O, Q never occur in a VIN; the last four characters are always digits
  const head = c.slice(0, 13).replace(/[I]/g, '1').replace(/[OQ]/g, '0');
  const tail = c.slice(13).replace(/[A-Z]/g, ch => DIGIT_OF[ch] || ch);
  let out = head + tail;
  // Tata commercial vehicles: "MAT" followed by six digits
  if (out.startsWith('MAT')) out = 'MAT' + out.slice(3, 9).replace(/[A-Z]/g, ch => DIGIT_OF[ch] || ch) + out.slice(9);
  return out;
};
const CONFUSABLE = [['5', 'S'], ['8', 'B'], ['0', 'D'], ['0', 'O'], ['1', 'I'], ['2', 'Z'], ['6', 'G'], ['7', 'T'], ['1', 'L'], ['4', 'A']];
const confusable = (x, y) => x === y || CONFUSABLE.some(([p, q]) => (x === p && y === q) || (x === q && y === p));
// Manufacturer codes (first three characters of a chassis number) seen on Indian vehicles
const WMI = new Set('MA1 MA3 MA6 MA7 MAJ MAK MAL MAT MBH MB1 MBJ MBL MBR MB8 MC2 MCA MD2 MD6 MDH MDG ME1 ME3 ME4 MEX MEE MM8 MMB MMM MNB MNT MP1 MPA MRH MZB MAB MAN MAS MAU MAV MAW MAX MAY MAZ MBA MBB MBC MBD MBE MBF MBG MBK MBM MBN MBP MBS MBT MBU MBV MBW MBX MBY MBZ'.split(' '));
// An 18-character reading with one stray look-alike character (L, I, 1, T, S, 5, 0, O) that becomes a valid 17-character number by deleting it
function repairLength(s) {
  if (s.length !== 18) return s;
  for (let i = 0; i < 18; i++) {
    if (!/[LI1TS50O]/.test(s[i])) continue;
    const t = s.slice(0, i) + s.slice(i + 1);
    if (WMI.has(t.slice(0, 3))) return fixVin(t);
  }
  return s;
}
// Learn from the business's own past vehicles: snap a reading onto a known number prefix when it only differs by look-alike characters
function snapToKnown(s, known, n) {
  if (!s || s.length < n || !known?.length) return s;
  const head = s.slice(0, n);
  for (const k of known) {
    const kh = k.slice(0, n); if (kh.length < n || kh === head) { if (kh === head) return s; continue; }
    let ok = true; for (let i = 0; i < n; i++) if (!confusable(head[i], kh[i])) { ok = false; break; }
    if (ok) return kh + s.slice(n);
  }
  return s;
}
const WORDS = ['TATA', 'MAHINDRA', 'ASHOK', 'LEYLAND', 'EICHER', 'BHARATBENZ', 'FORCE', 'ISUZU', 'SIGNA', 'PRIMA', 'ULTRA', 'BOLERO', 'PIKUP', 'BSVI', 'BSIV', 'TIPPER', 'TRUCK', 'CHASSIS', 'TRACTOR', 'DUMPER', 'CARGO', 'MARUTI', 'SUZUKI', 'EECO', 'SUPER', 'CARRY', 'ACE', 'MAXX', 'JEETO', 'PROFESSIONAL', 'BOSS', 'DOST', 'PARTNER', 'COMET', 'VOLVO', 'SCANIA', 'TRAILER', 'TANKER'];
function fixModelWords(m, known = []) {
  const kn = known.find(k => k && lev(k.replace(/\s/g, ''), m.replace(/\s/g, '')) <= Math.max(1, Math.floor(k.length * 0.08)));
  if (kn) return kn;
  return m.replace(/BS\s*[VW][1IL]\b/g, 'BSVI').split(' ').map(t => {
    if (t.length < 3 || /\d/.test(t)) return t;
    const w = WORDS.find(x => x !== t && lev(x, t) === 1 && Math.abs(x.length - t.length) <= 1); return w || t;
  }).join(' ');
}

const FILLER_L = new Set(['vehicle', "maker's", 'makers', 'maker', 'class', 'make', 'of', 'mfg', 'mfg.', '/', '&', 'and', 'description', 'goods']);
const MODEL_END = /^(chass?is|chasis|engine|colou?r|color|fuel|date|year|seating|weight|reg|regn|owner|body|type|mfg|cc|gvw)\b/i;

// Find where each label's value sits (to its right, or directly beneath it) from the word positions on the page.
const cyOf = (x) => (x.b.y0 + x.b.y1) / 2;
const FILLER_R2 = /^(no|number|num|nu|#|n0|name)$/i;
function locateValues(pass) {
  const W = pass.words.slice().sort((p, q) => cyOf(p) - cyOf(q) || p.b.x0 - q.b.x0);
  const isLab = (x) => !!labelKind(x.t);
  const out = { chassis: [], engine: [], model: [] };
  const sameRow = (x, ref, h) => Math.abs(cyOf(x) - ref) < h * 0.6;
  for (const lw of W.filter(isLab)) {
    const kind = labelKind(lw.t);
    const h0 = Math.max(12, lw.b.y1 - lw.b.y0), cy = cyOf(lw);
    const row = W.filter(x => sameRow(x, cy, h0)).sort((p, q) => p.b.x0 - q.b.x0);
    let a = row.indexOf(lw), b = a, strong = 0;
    const base = (x) => x.t.replace(/[:.]+$/, '');
    while (row[b + 1] && FILLER_R2.test(base(row[b + 1])) && row[b + 1].b.x0 - row[b].b.x1 < h0 * 2) { b++; strong = 1; }
    if (/:$/.test(row[b].t)) strong = 1;
    if (row[b + 1] && /^[:=\-]$/.test(row[b + 1].t) && row[b + 1].b.x0 - row[b].b.x1 < h0 * 2) { b++; strong = 1; }
    if (kind === 'model') while (a > 0 && FILLER_L.has(row[a - 1].t.toLowerCase()) && row[a].b.x0 - row[a - 1].b.x1 < h0 * 2.2) a--;
    let combined = false;
    // "Chassis / Engine No: X / Y" — the slash is dropped by the OCR filter, so just look for the two labels side by side
    {
      let j = b + 1; if (row[j] && /^(and|[\/&,])$/i.test(row[j].t)) j++;
      if (kind === 'chassis' && row[j] && labelKind(row[j].t) === 'engine' && row[j].b.x0 - row[b].b.x1 < h0 * 3) {
        combined = true; b = j;
        while (row[b + 1] && (FILLER_R2.test(base(row[b + 1])) || /^[:=\-]$/.test(row[b + 1].t))) { b++; strong = 1; }
      }
    }
    if (kind === 'engine' && a > 0 && (labelKind(row[a - 1].t) === 'chassis' || (a > 1 && /^[\/&,]$/.test(row[a - 1].t) && labelKind(row[a - 2].t) === 'chassis'))) continue; // covered by the chassis label
    const box = union(row.slice(a, b + 1).map(x => x.b));
    const h = Math.max(12, box.y1 - box.y0);
    const nextLab = row.findIndex((x, i) => i > b && isLab(x));
    const boundX = nextLab < 0 ? Infinity : row[nextLab].b.x0 - 4;
    const regions = [];
    // 1) to the right on the same row
    const rightAll = row.slice(b + 1, nextLab < 0 ? undefined : nextLab).filter(x => !/^[:=\-.]+$/.test(x.t) && !FILLER_R2.test(base(x)));
    if (rightAll.length) {
      const maxGap = kind === 'model' ? h * 2.5 : combined ? h * 3 : h * 0.8;
      const grp = [rightAll[0]];
      for (let i = 1; i < rightAll.length; i++) { if (rightAll[i].b.x0 - grp[grp.length - 1].b.x1 < maxGap) grp.push(rightAll[i]); else break; }
      if (grp.some(x => /[A-Za-z0-9]{3,}/.test(x.t))) regions.push({ side: 'right', words: grp });
    }
    // 2) directly beneath (table header / card layouts)
    const cand = W.filter(x => cyOf(x) > box.y1 + h * 0.1 && cyOf(x) < box.y1 + h * 3.4 && x.b.x0 >= box.x0 - h && x.b.x1 <= boundX + h * 1.5);
    if (cand.length) {
      const top = Math.min(...cand.map(cyOf));
      const rowB = cand.filter(x => Math.abs(cyOf(x) - top) < h * 0.7).sort((p, q) => p.b.x0 - q.b.x0);
      if (!rowB.some(isLab)) {
        const maxGap = kind === 'model' ? h * 2 : h * 0.8;
        const grp = [rowB[0]];
        for (let i = 1; i < rowB.length; i++) { if (rowB[i].b.x0 - grp[grp.length - 1].b.x1 < maxGap) grp.push(rowB[i]); else break; }
        regions.push({ side: 'below', words: grp });
      }
    }
    if (regions.length) out[kind].push({ strong, combined, regions, h, y: cy });
  }
  for (const k of Object.keys(out)) out[k].sort((x, y) => y.strong - x.strong || x.y - y.y);
  return out;
}

// Table borders and underlines make Tesseract chop or merge words next to them: paint thin long lines white.
async function stripRules(sharp, buf) {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, ch = info.channels, T = 120;
  const dark = (x, y) => data[(y * W + x) * ch] < T;
  const out = Buffer.from(data);
  const white = (x, y) => { for (let c = 0; c < ch; c++) out[(y * W + x) * ch + c] = 255; };
  const frac = (x0, x1, y, vertical) => { let n = 0, t = 0; for (let i = x0; i < x1; i += 3) { t++; if (vertical ? dark(y, i) : dark(i, y)) n++; } return t ? n / t : 0; };
  const minRunX = Math.max(120, Math.round(W * 0.12)), minRunY = Math.max(120, Math.round(H * 0.12));
  for (let y = 0; y < H; y++) {
    let x = 0;
    while (x < W) {
      if (!dark(x, y)) { x++; continue; }
      let e = x; while (e < W && dark(e, y)) e++;
      if (e - x >= minRunX && frac(x, e, Math.max(0, y - 6), false) < 0.35 && frac(x, e, Math.min(H - 1, y + 6), false) < 0.35)
        for (let k = x; k < e; k++) { white(k, y); if (y > 0) white(k, y - 1); if (y < H - 1) white(k, y + 1); }
      x = e;
    }
  }
  for (let x = 0; x < W; x++) {
    let y = 0;
    while (y < H) {
      if (!dark(x, y)) { y++; continue; }
      let e = y; while (e < H && dark(x, e)) e++;
      if (e - y >= minRunY && frac(y, e, Math.max(0, x - 6), true) < 0.35 && frac(y, e, Math.min(W - 1, x + 6), true) < 0.35)
        for (let k = y; k < e; k++) { white(x, k); if (x > 0) white(x - 1, k); if (x < W - 1) white(x + 1, k); }
      y = e;
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: ch } }).png().toBuffer();
}

async function readImage(buf, deadline, hints = {}) {
  const sharp = require('sharp');
  const ok = () => Date.now() < deadline;
  const meta0 = await sharp(buf, { failOn: 'none' }).rotate().metadata();
  const longEdge = Math.max(meta0.width, meta0.height);
  let pipeline = sharp(buf, { failOn: 'none' }).rotate();
  const wide = meta0.width >= meta0.height;
  if (longEdge > 2400) pipeline = pipeline.resize({ width: wide ? 2400 : undefined, height: wide ? undefined : 2400 });
  else if (longEdge < 1100) pipeline = pipeline.resize({ width: wide ? 1300 : undefined, height: wide ? undefined : 1300, kernel: 'lanczos3' }).sharpen({ sigma: 1.5 });
  let page = await pipeline.grayscale().normalize().png().toBuffer();
  try { page = await stripRules(sharp, page); } catch { /* keep original */ }
  const scoreOf = (r) => r.hits * 1000 + Math.min(r.words.length, 150) * 2 + r.conf;

  return withWorker(async (w) => {
    // Try the page as-is, then other scales / orientations until the three labels are recognisable
    let pass = null, allText = '';
    const base = page;
    for (const { deg, k } of [{ deg: 0, k: 1 }, { deg: 0, k: 1.4 }, { deg: 90, k: 1 }, { deg: 270, k: 1 }, { deg: 180, k: 1 }, { deg: 0, k: 0.75 }, { deg: 0, k: 1.9 }]) {
      if (pass && (pass.hits >= 3 || !ok())) break;
      let img = sharp(base); if (deg) img = img.rotate(deg);
      if (k !== 1) { const m = await sharp(base).metadata(); img = img.resize({ width: Math.round((deg === 90 || deg === 270 ? m.height : m.width) * k), kernel: 'lanczos3' }).sharpen({ sigma: 1.2 }); }
      const buf2 = await img.png().toBuffer();
      const r = await bestPass(w, buf2, ok);
      allText += '\n' + r.text;
      if (!pass || scoreOf(r) > scoreOf(pass)) { pass = r; page = buf2; }
    }
    // slightly tilted photo? straighten and read again
    const skew = estimateSkew(pass.lines);
    if (skew && ok()) {
      const p = await sharp(page).rotate(-skew, { background: '#ffffff' }).png().toBuffer();
      const r = await bestPass(w, p, ok);
      if (scoreOf(r) >= scoreOf(pass) - 20) { pass = r; page = p; }
    }

    const text = pass.text;
    if (process.env.DEBUG_OCR) console.log('[ocr] hits', pass.hits, 'psm', pass.psm, 'words', pass.words.length, 'skew', skew, JSON.stringify(text.slice(0, 200)));
    const parsed = parseVehicleText(allText || text);
    const loc = locateValues(pass);
    if (process.env.DEBUG_OCR) console.log('[ocr] loc', JSON.stringify(Object.fromEntries(Object.entries(loc).map(([k, v]) => [k, v.map(l => ({ s: l.strong, r: l.regions.map(r => r.side + ':' + r.words.map(w => w.t).join(' ')) }))]))));
    const result = { chassis_no: '', engine_no: '', model: '' };
    const confidence = {};

    // Chassis & engine
    for (const kind of ['chassis', 'engine']) {
      const key = kind === 'chassis' ? 'chassis_no' : 'engine_no';
      const items = [];
      const labs = (loc[kind].length ? loc[kind] : loc.chassis.filter(l => l.combined)).slice(0, 3);
      for (const lab of labs) {
        if (!ok()) break;
        for (const reg of lab.regions.slice(0, 2)) {
          if (!reg.words.some(x => /\d/.test(x.t))) continue;
          let rw = reg.words;
          if (lab.combined) { const idw = rw.filter(x => /\d/.test(x.t)); rw = [kind === 'chassis' ? idw[0] : idw[1]].filter(Boolean); if (!rw.length) continue; }
          const bb = union(rw.map(x => x.b));
          let reads = await readRegion(w, sharp, page, bb, { ids: true, set: 'a' });
          const quick = vote(reads.map(r => ({ s: kind === 'chassis' ? fixVin(r.text) : clean(r.text), w: 1 })), { prefer17: kind === 'chassis' });
          if ((!quick || quick.conf < 0.9) && ok()) reads = reads.concat(await readRegion(w, sharp, page, bb, { ids: true, set: 'b' }));
          for (const r of reads) {
            let toks = r.text.split(/\s+/).filter(Boolean);
            const joined = clean(toks.join(''));
            const s = kind === 'chassis' ? fixVin(joined) : joined;
            if (s.length >= (kind === 'chassis' ? 9 : 5) && /\d/.test(s)) items.push({ s, w: r.conf + 0.3 + (lab.strong ? 0.2 : 0) + (reg.side === 'right' ? 0.05 : 0) });
          }
          // the page-level reading of the same words is one more (weaker) vote
          const pageRead = clean(rw.map(x => x.t).join(''));
          if (pageRead.length >= 5 && /\d/.test(pageRead)) items.push({ s: kind === 'chassis' ? fixVin(pageRead) : pageRead, w: 0.35 });
        }
        { const q = vote(items, { prefer17: kind === 'chassis' }); if (q && q.conf >= 0.85 && items.length >= 3) break; }
      }
      const v = vote(items, { prefer17: kind === 'chassis' });
      if (v) {
        v.s = kind === 'chassis' ? snapToKnown(repairLength(v.s), hints.chassis, 9) : snapToKnown(v.s, hints.engine, 6); result[key] = v.s; confidence[key] = Number(v.conf.toFixed(2)); }
    }

    // Model
    for (const lab of loc.model.slice(0, 3)) {
      if (result.model || !ok()) break;
      for (const reg of lab.regions) {
        const ws = reg.words; const cut = ws.findIndex(x => MODEL_END.test(x.t));
        const use = cut < 0 ? ws : ws.slice(0, cut);
        if (!use.length) continue;
        const bb = union(use.map(x => x.b));
        const reads = await readRegion(w, sharp, page, bb, { ids: false });
        const fromPage = use.map(x => x.t).join(' ');
        const cands = [...reads.map(r => ({ t: r.text, c: r.conf })), { t: fromPage, c: use.reduce((a, x) => a + x.c, 0) / use.length / 100 - 0.05 }];
        cands.sort((a, b) => b.c * Math.log(2 + b.t.length) - a.c * Math.log(2 + a.t.length));
        const m = cands[0].t.replace(/[^A-Za-z0-9 .\-\/()+&]/g, ' ').replace(/\s+/g, ' ').replace(MODEL_STOP, '').replace(/^[^A-Za-z0-9(]+/, '').trim().toUpperCase();
        if (m.length >= 3 && /[A-Z]/.test(m)) { result.model = fixModelWords(m.slice(0, 80), hints.models); confidence.model = Number(Math.max(0.2, Math.min(1, cands[0].c)).toFixed(2)); break; }
      }
    }

    // Anything the geometry missed: fall back to the plain-text reading of the whole page
    for (const k of ['chassis_no', 'engine_no', 'model']) if (!result[k] && parsed[k]) { result[k] = k === 'chassis_no' ? fixVin(parsed[k]) : parsed[k]; confidence[k] = 0.4; }
    // Reading order on the paper is almost always chassis → engine: use the next number seen after the chassis as the engine
    if (!result.engine_no && parsed.candidates.length) {
      const ci = parsed.candidates.findIndex(c => c === result.chassis_no || (result.chassis_no && lev(c, result.chassis_no) <= 2));
      const pick = parsed.candidates.slice(ci + 1).find(c => c.length >= 6 && c.length !== 17) || parsed.candidates.find(c => c !== result.chassis_no && lev(c, result.chassis_no || '') > 3 && c.length !== 17);
      if (pick) { result.engine_no = pick; confidence.engine_no = 0.4; }
    }
    if (!result.chassis_no) {
      const vin = parsed.candidates.find(c => c.length === 17);
      if (vin) { result.chassis_no = fixVin(vin); confidence.chassis_no = 0.4; }
    }
    if (result.chassis_no && result.engine_no && result.engine_no.includes(result.chassis_no)) result.engine_no = result.engine_no.replace(result.chassis_no, '');
    if (result.chassis_no && result.engine_no && result.chassis_no === result.engine_no) result.engine_no = parsed.engine_no && parsed.engine_no !== result.chassis_no ? parsed.engine_no : '';
    for (const k of Object.keys(result)) if (!result[k]) delete confidence[k];

    const candidates = parsed.candidates.filter(c => c !== result.chassis_no && c !== result.engine_no);
    return { ...result, found: ['chassis_no', 'engine_no', 'model'].filter(k => result[k]), guessed: [], confidence, candidates, rotated: skew ? Number(skew.toFixed(1)) : 0 };
  });
}

// ── Gemini (optional) ──────────────────────────────────────────────────
async function geminiRead(buf, mime) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_VISION_MODEL || 'gemini-2.0-flash'}:generateContent?key=${key}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mime, data: buf.toString('base64') } },
        { text: 'This is an Indian vehicle document (RC, invoice, challan, insurance or form). Return ONLY JSON: {"chassis_no":"","engine_no":"","model":""}. Copy the numbers exactly, no spaces. Use "" if not visible.' }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    }),
  });
  if (!res.ok) return null;
  const j = await res.json();
  const o = JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text);
  return { chassis_no: clean(o.chassis_no), engine_no: clean(o.engine_no), model: String(o.model || '').toUpperCase().trim() };
}

async function extractFromFile(buf, mime, { budgetMs = 60000, hints = {} } = {}) {
  const isPdf = mime === 'application/pdf' || buf.slice(0, 5).toString() === '%PDF-';
  if (isPdf) {
    let text;
    try { text = await textFromPdf(buf); } catch { throw Object.assign(new Error('Could not open this PDF. Try a photo or screenshot (JPG/PNG) of the page.'), { status: 422 }); }
    if (text.replace(/\s/g, '').length < 30) throw Object.assign(new Error('This PDF is a scan with no readable text. Please upload a photo or screenshot (JPG/PNG) of the page instead.'), { status: 422 });
    return { ...parseVehicleText(text), method: 'text', confidence: {} };
  }
  let g = null;
  try { g = await geminiRead(buf, mime || 'image/jpeg'); } catch { g = null; }
  if (g && (g.chassis_no || g.engine_no)) {
    return { ...g, found: ['chassis_no', 'engine_no', 'model'].filter(k => g[k]), guessed: [], candidates: [], confidence: {}, method: 'ai' };
  }
  const r = await readImage(buf, Date.now() + budgetMs, hints);
  return { ...r, method: 'ocr' };
}

module.exports = { repairLength, _dbg: { pagePass, bestPass, locateValues, withWorker }, snapToKnown, fixModelWords, parseVehicleText, extractFromFile, clean, labelKind, fixVin, vote };
