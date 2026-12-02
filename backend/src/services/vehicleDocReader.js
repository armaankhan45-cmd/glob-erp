// Reads chassis no., engine no. and model from an uploaded vehicle document
// (RC, tax invoice, delivery challan, insurance, form 21/22 …).
//   PDF with a text layer → text is read directly (exact)
//   Photo / scan (JPG, PNG, WEBP) → cleaned up and OCR'd with Tesseract (bundled English data)
// If GEMINI_API_KEY is set, images are read by Gemini first (better on phone photos) and OCR is the fallback.
const path = require('path');

const clean = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const VIN = /\b[A-HJ-NPR-Z0-9]{17}\b/;

// ── Parsing ────────────────────────────────────────────────────────────
// Labels as they appear on Indian vehicle papers. Value = the token(s) after the label,
// on the same line or (for table layouts) on the next line.
const LABELS = {
  chassis: /(?:chass?is|chasis|chas|ch\.?)\s*(?:no|number|num|#)?\.?|\bvin\b(?:\s*(?:no|number))?/i,
  engine: /(?:engine|eng|motor)\s*(?:no|number|num|#)?\.?/i,
  model: /(?:vehicle\s+)?(?:model|variant|maker'?s?\s*(?:class|model)|mfg\.?\s*model|make\s*(?:&|and)?\s*model|description\s+of\s+(?:goods|vehicle))\s*(?:name|no|number)?\.?/i,
};

function afterLabel(lines, i, label, { maxTokens = 1, minLen = 5, charset = /[A-Z0-9\-\/]/ } = {}) {
  const m = lines[i].match(label);
  if (!m) return null;
  let rest = lines[i].slice(m.index + m[0].length).replace(/^[\s:.\-–=|]+/, '');
  if (!rest.trim() && lines[i + 1]) rest = lines[i + 1].replace(/^[\s:.\-–=|]+/, '');
  return rest;
}

const tokenize = (rest) => rest.split(/[\s|,;]+/).filter(Boolean);
const looksLikeId = (t, minLen = 6) => { const c = clean(t); return c.length >= minLen && /\d/.test(c) && /[A-Z]/.test(c) || (c.length >= 8 && /^\d+$/.test(c) === false && /\d/.test(c)); };

function parseVehicleText(raw) {
  const text = String(raw || '').replace(/\r/g, '');
  const lines = text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out = { chassis_no: '', engine_no: '', model: '', found: [] };
  const found = {};

  for (let i = 0; i < lines.length; i++) {
    if (!found.chassis && LABELS.chassis.test(lines[i])) {
      const rest = afterLabel(lines, i, LABELS.chassis);
      const tok = tokenize(rest || '').map(clean).find(t => t.length >= 10 && /\d/.test(t) && /[A-Z]/.test(t));
      if (tok) found.chassis = tok;
    }
    if (!found.engine && LABELS.engine.test(lines[i]) && !/capacity|cc\b|power|type|cylinder|stroke/i.test(lines[i].replace(LABELS.engine, ''))) {
      const rest = afterLabel(lines, i, LABELS.engine);
      const toks = tokenize(rest || '').map(clean);
      // engine numbers are often 8–25 chars; take the first token that looks like an id (may be split by a space in OCR → join two)
      let tok = toks.find(t => t.length >= 6 && /\d/.test(t));
      if (tok && toks[1] && toks[0] === tok && tok.length < 12 && /^[A-Z0-9]{3,}$/.test(toks[1]) && /\d/.test(toks[1]) && !/^(MODEL|MAKE|DATE|COLOUR|COLOR|FUEL|YEAR)$/.test(toks[1])) tok += toks[1];
      if (tok) found.engine = tok;
    }
    if (!found.model && LABELS.model.test(lines[i])) {
      let rest0 = (afterLabel(lines, i, LABELS.model) || '').replace(/^[\s\/:.\-–=|]*(?:(?:model|class)\b[\s\/:.\-–=|]*)*/i, '');
      if (!rest0.trim() && lines[i + 1] && !LABELS.chassis.test(lines[i + 1]) && !LABELS.engine.test(lines[i + 1])) rest0 = lines[i + 1];
      const rest = rest0.replace(/\b(?:chass?is|engine|colou?r|fuel|date|year|class|seating|weight)\b.*$/i, '').trim();
      const m = rest.replace(/[^A-Za-z0-9 .\-\/()+&]/g, ' ').replace(/\s+/g, ' ').trim();
      if (m.length >= 3 && /[A-Za-z]/.test(m) && !/^(no|name|of|the)$/i.test(m)) found.model = m.toUpperCase().slice(0, 80);
    }
  }

  // Fallbacks when a label was not readable
  if (!found.chassis) {
    const all = text.toUpperCase().replace(/[^A-Z0-9\n ]/g, ' ');
    const v = all.match(VIN);
    if (v && /\d/.test(v[0]) && /[A-Z]/.test(v[0])) { found.chassis = v[0]; found.chassisGuess = true; }
  }

  out.chassis_no = found.chassis || '';
  out.engine_no = found.engine || '';
  out.model = found.model || '';
  out.found = ['chassis_no', 'engine_no', 'model'].filter(k => out[k]);
  out.guessed = found.chassisGuess ? ['chassis_no'] : [];
  return out;
}

// ── Reading files ──────────────────────────────────────────────────────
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

async function preprocess(buf) {
  const sharp = require('sharp');
  return sharp(buf, { failOn: 'none' }).rotate().resize({ width: 2200, withoutEnlargement: false }).grayscale().normalize().sharpen().png().toBuffer();
}

async function ocr(buf) {
  const { createWorker } = require('tesseract.js');
  const langPath = path.dirname(require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'));
  const worker = await createWorker('eng', 1, { langPath, cachePath: require('os').tmpdir(), gzip: true });
  try {
    const img = await preprocess(buf);
    let { data } = await worker.recognize(img);
    let text = data.text;
    if (parseVehicleText(text).found.length < 2) { // second pass for scattered layouts
      await worker.setParameters({ tessedit_pageseg_mode: '11' });
      text += '\n' + (await worker.recognize(img)).data.text;
    }
    return text;
  } finally { await worker.terminate().catch(() => {}); }
}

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
  const t = j.candidates?.[0]?.content?.parts?.[0]?.text;
  const o = JSON.parse(t);
  return { chassis_no: clean(o.chassis_no), engine_no: clean(o.engine_no), model: String(o.model || '').toUpperCase().trim() };
}

async function extractFromFile(buf, mime) {
  const isPdf = mime === 'application/pdf' || buf.slice(0, 5).toString() === '%PDF-';
  let method = 'text', result;
  if (isPdf) {
    let text;
    try { text = await textFromPdf(buf); } catch { const e = new Error('Could not open this PDF. Try a photo or screenshot (JPG/PNG) of the page.'); e.status = 422; throw e; }
    if (text.replace(/\s/g, '').length < 30) {
      const e = new Error('This PDF is a scan with no readable text. Please upload a photo or screenshot (JPG/PNG) of the page instead.');
      e.status = 422; throw e;
    }
    result = parseVehicleText(text);
  } else {
    let g = null;
    try { g = await geminiRead(buf, mime || 'image/jpeg'); } catch { g = null; }
    if (g && (g.chassis_no || g.engine_no)) {
      method = 'ai';
      result = { ...g, found: ['chassis_no', 'engine_no', 'model'].filter(k => g[k]), guessed: [] };
    } else {
      method = 'ocr';
      result = parseVehicleText(await ocr(buf));
    }
  }
  return { ...result, method };
}

module.exports = { parseVehicleText, extractFromFile, clean };
