// Benchmark for the vehicle document reader: renders varied document layouts, degrades them like phone photos,
// and reports how many chassis / engine / model values come back exactly right.   node e2e/ocr-bench.js [--keep dir]
const { chromium } = require('playwright');
const sharp = require('sharp');
const fs = require('fs'), path = require('path');
const { extractFromFile } = require('../src/services/vehicleDocReader');

const V = [
  { c: 'MAT566136T1H24001', e: 'B67B62320D14162H64616434', m: 'TATA SIGNA 4832 BSVI' },
  { c: 'MA1TA2GHXK2B12345', e: 'GN4C12345', m: 'MAHINDRA BOLERO PIKUP' },
  { c: 'MB1KA2CD4PR103922', e: 'F5EP0AJ0Q31187', m: 'ASHOK LEYLAND 1920 HE' },
  { c: 'MAT448089K2B09876', e: '697TC56EWZ654321', m: 'LPT 3118 CRC' },
  { c: 'MC2BDDRC0NA033781', e: 'D36FJ0W4012873', m: 'EICHER PRO 6031' },
];
const css = `body{margin:0;padding:34px;font-family:Arial,Helvetica,sans-serif;color:#111;background:#fff;width:900px}h2{margin:0 0 14px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #444;padding:7px 9px;font-size:15px;text-align:left}.s{font-size:13px}`;
const T = {
  invoiceTable: v => `<h2>TAX INVOICE</h2><p>Invoice No: 2024-25/118  Date: 12/03/2025</p><table><tr><th>S.No</th><th>Description</th><th>Chassis No</th><th>Engine No</th><th>Model</th></tr><tr><td>1</td><td>Truck chassis</td><td>${v.c}</td><td>${v.e}</td><td>${v.m}</td></tr></table>`,
  invoiceLines: v => `<h2>TAX INVOICE</h2><p>Buyer: RAVI TRANSPORT</p><p>Vehicle Model : ${v.m}</p><p>Chassis No. : ${v.c}</p><p>Engine No. : ${v.e}</p><p>Colour : WHITE</p>`,
  rcCard: v => `<div style="border:2px solid #345;padding:16px;width:760px"><b>CERTIFICATE OF REGISTRATION</b><table class="s"><tr><td>Regn. No.<br><b>MH12AB1234</b></td><td>Date of Regn.<br>10/04/2023</td></tr><tr><td>Chassis No.<br><b>${v.c}</b></td><td>Engine No.<br><b>${v.e}</b></td></tr><tr><td>Owner Name<br>RAVI TRANSPORT</td><td>Maker's Class / Model<br><b>${v.m}</b></td></tr></table></div>`,
  challanSlash: v => `<h2>DELIVERY CHALLAN</h2><p>Chassis / Engine No: ${v.c} / ${v.e}</p><p>Make / Model: ${v.m}</p>`,
  insurance: v => `<h2>Motor Insurance Policy Schedule</h2><table><tr><td>Make &amp; Model</td><td>${v.m}</td><td>Engine No</td><td>${v.e}</td></tr><tr><td>Chassis No</td><td>${v.c}</td><td>Reg. No</td><td>MH12AB1234</td></tr></table>`,
  form21: v => `<h2>FORM 21 — SALE CERTIFICATE</h2><p>Type of body: Chassis</p><p>1. Chassis number .......... <b>${v.c}</b></p><p>2. Engine number .......... <b>${v.e}</b></p><p>3. Model name ......... <b>${v.m}</b></p>`,
};
// Real phone photos are large (thousands of pixels wide), slightly tilted, a bit soft and unevenly lit.
const photo = (img) => img.rotate(2.5, { background: '#d8d8d8' }).blur(1.1).modulate({ brightness: 0.9 }).jpeg({ quality: 70 });
const DEG = {
  clean1x: [1, img => img.png()],
  clean2x: [2.2, img => img.jpeg({ quality: 85 })],
  photo: [2.2, photo],
  rot90: [2.2, img => photo(img.rotate(90, { background: '#fff' }))],
  rot180: [2.2, img => photo(img.rotate(180, { background: '#fff' }))],
  hard: [1, img => img.rotate(2.5, { background: '#e8e8e8' }).blur(0.7).modulate({ brightness: 0.88 }).jpeg({ quality: 45 })],
};

(async () => {
  const keep = process.argv.includes('--keep') ? process.argv[process.argv.indexOf('--keep') + 1] : null;
  if (keep) fs.mkdirSync(keep, { recursive: true });
  const browser = await chromium.launch();
  const ctxs = {};
  for (const sc of [1, 2.2]) ctxs[sc] = await (await browser.newContext({ viewport: { width: 1000, height: 600 }, deviceScaleFactor: sc })).newPage();
  const quick = process.argv.includes('--quick');
  const per = {}; let n = 0; const bad = [];
  for (const [tn, tf] of Object.entries(T)) for (const [vi, v] of V.entries()) {
    if (quick && vi > 1) continue;
    const shots = {};
    for (const sc of [1, 2.2]) { await ctxs[sc].setContent(`<style>${css}</style>${tf(v)}`); shots[sc] = await ctxs[sc].screenshot({ fullPage: true, type: 'png' }); }
    for (const [dn, [sc, df]] of Object.entries(DEG)) {
      if (quick && !['clean2x', 'photo', 'rot90'].includes(dn)) continue;
      const buf = await df(sharp(shots[sc])).toBuffer();
      if (keep) fs.writeFileSync(path.join(keep, `${tn}-${vi}-${dn}.jpg`), buf);
      const t0 = Date.now();
      let r; try { r = await extractFromFile(buf, 'image/jpeg'); } catch (e) { r = { chassis_no: '', engine_no: '', model: '', err: e.message }; }
      const c = r.chassis_no === v.c, e = r.engine_no === v.e, m = (r.model || '').replace(/\s/g, '').startsWith(v.m.replace(/\s/g, '').slice(0, Math.max(6, v.m.length - 2)));
      const P = per[dn] = per[dn] || { n: 0, c: 0, e: 0, m: 0, all: 0, ms: 0 };
      P.n++; P.c += c; P.e += e; P.m += m; P.all += c && e && m; P.ms += Date.now() - t0; n++;
      if (!(c && e && m)) bad.push(`${tn}/${vi}/${dn}: chassis=${r.chassis_no || '-'}${c ? '' : ' ✗'} engine=${r.engine_no || '-'}${e ? '' : ' ✗'} model=${r.model || '-'}${m ? '' : ' ✗'}`);
    }
  }
  await browser.close();
  const pct = (x, k) => (100 * x / k).toFixed(0).padStart(3) + '%';
  console.log('condition   cases  chassis engine model  all3   avg time');
  for (const [dn, P] of Object.entries(per)) console.log(dn.padEnd(11), String(P.n).padStart(5), pct(P.c, P.n).padStart(8), pct(P.e, P.n).padStart(6), pct(P.m, P.n).padStart(6), pct(P.all, P.n).padStart(6), (P.ms / P.n / 1000).toFixed(1) + 's');
  if (bad.length) console.log('misses:\n' + bad.slice(0, 40).join('\n'));
})();
