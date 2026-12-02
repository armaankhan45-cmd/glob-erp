// Clicks through the main daily flows in a real browser against a running backend:
// add customer → create invoice → record part + full payment → check list totals.
//   API=http://localhost:5055 WEB=http://localhost:4173 node e2e/ui-flows.js
const { chromium } = require('playwright');
const API = process.env.API || 'http://localhost:5055';
const WEB = process.env.WEB || 'http://localhost:4173';
const fails = [];
const ok = (cond, label) => { if (!cond) fails.push(label); console.log((cond ? '  ✓ ' : '  ✗ ') + label) };

(async () => {
  const email = `flow${Date.now()}@test.in`;
  const reg = await (await fetch(API + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orgName: 'Flow Works', gstin: '27ABCDE1234F1Z5', state: 'Maharashtra', state_code: '27', city: 'Pune', email, password: 'Test@12345', name: 'Flow Admin', phone: '9876543210' }) })).json();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  await ctx.route('**/api/**', async route => { const u = new URL(route.request().url()); if (u.origin === API) return route.continue();
    if (u.pathname.endsWith('/vehicle-papers/extract')) { // multipart bodies don't survive Playwright's re-fetch, so forward the real file ourselves
      const fd = new FormData(); fd.append('file', new Blob([require('fs').readFileSync(require('os').tmpdir() + '/e2e-rc.png')], { type: 'image/png' }), 'rc.png');
      const r = await fetch(API + u.pathname, { method: 'POST', headers: { Authorization: route.request().headers()['authorization'] }, body: fd });
      return route.fulfill({ status: r.status, contentType: 'application/json', body: await r.text() });
    } try { route.fulfill({ response: await route.fetch({ url: API + u.pathname + u.search, postData: route.request().postDataBuffer() || undefined }) }) } catch { route.abort() } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const page = await ctx.newPage();
  const crashes = []; page.on('pageerror', e => crashes.push(e.message));
  page.on('dialog', d => d.accept());

  // Log in through the real login form
  await page.goto(WEB + '/login');
  await page.fill('input[type=email]', email);
  await page.fill('input[type=password]', 'Test@12345');
  await page.click('button[type=submit]');
  await page.waitForURL(/\/app/, { timeout: 15000 }).catch(() => {});
  ok(page.url().includes('/app'), 'logs in with email + password');

  // Add a customer through the form
  await page.goto(WEB + '/app/customers/new'); await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Basic Info' }).click();
  await page.fill('input[placeholder="Sharma Steel Works"]', 'Ravi Transport');
  await page.getByRole('button', { name: 'Contact' }).click();
  await page.fill('input[placeholder="9876543210"]', '9820012345');
  await page.click('button[type=submit]');
  await page.waitForTimeout(2500);
  await page.goto(WEB + '/app/customers'); await page.waitForTimeout(2000);
  ok(await page.getByText('Ravi Transport').first().isVisible(), 'new customer appears in the list');

  // Create an invoice through the new form (2 items, Enter adds a row)
  await page.goto(WEB + '/app/invoices/new'); await page.waitForTimeout(2500);
  const custSelect = page.locator('select').first();
  const optVal = await custSelect.locator('option', { hasText: 'Ravi Transport' }).getAttribute('value');
  await custSelect.selectOption(optVal);
  const rows = page.locator('.inv-row:not(.inv-head)');
  await rows.nth(0).locator('input').nth(0).fill('Body building work');
  await rows.nth(0).locator('input[aria-label=Rate]').fill('10000');
  await rows.nth(0).locator('input[aria-label=Rate]').press('Enter');
  await page.waitForTimeout(300);
  ok(await rows.count() === 2, 'Enter in Rate adds a new item row');
  await rows.nth(1).locator('input').nth(0).fill('Paint');
  await rows.nth(1).locator('input[aria-label=Rate]').fill('2000');
  const total = await page.locator('.inv-total b').innerText();
  ok(total.includes('14,160'), `live total is ₹14,160 (shows ${total})`);
  await page.keyboard.press('Control+s');
  await page.waitForURL(/\/app\/invoices$/, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2000);
  ok(await page.getByText('Ravi Transport').first().isVisible(), 'Ctrl+S saves and the invoice shows in the list');

  // Open it and record payments
  await page.getByText('Ravi Transport').first().click();
  await page.waitForTimeout(3000);
  const panel = page.locator('section', { hasText: 'Balance due' });
  await panel.locator('input[type=number]').fill('5000');
  await panel.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForTimeout(2500);
  ok(await panel.getByText('Partial').first().isVisible(), 'part payment marks the invoice Partial');
  ok((await panel.innerText()).includes('9,160.00'), 'balance due drops to ₹9,160');
  await panel.getByRole('button', { name: 'Record payment' }).click(); // amount pre-filled with balance
  await page.waitForTimeout(2500);
  ok(await panel.getByText('Paid').first().isVisible(), 'paying the balance marks it Paid');

  await page.goto(WEB + '/app/invoices'); await page.waitForTimeout(2000);
  await page.getByRole('tab', { name: /Paid/ }).click();
  ok(await page.getByText('Ravi Transport').first().isVisible(), 'invoice shows under the Paid filter');

  // Backups: back up, delete the customer's invoice, restore, invoice is back
  await page.goto(WEB + '/app/settings?tab=backups'); await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Back up now' }).click();
  await page.waitForTimeout(2500);
  ok(await page.getByText(/Backup saved/).isVisible(), 'Back up now saves a backup');
  await page.screenshot({ path: process.env.SHOTS ? process.env.SHOTS + '/settings-backups.png' : '/dev/null' });
  await page.goto(WEB + '/app/invoices'); await page.waitForTimeout(2000);
  await page.locator('button[title=Delete]').first().click();
  await page.waitForTimeout(2000);
  ok(!(await page.getByText('Ravi Transport').first().isVisible().catch(() => false)), 'invoice deleted (it had payments)');
  await page.goto(WEB + '/app/settings?tab=backups'); await page.waitForTimeout(2500);
  await page.locator('tr', { hasText: 'Manual' }).first().locator('button[title="Restore this backup"]').click();
  await page.waitForTimeout(4000);
  ok(await page.getByText(/Restored \d+ records/).isVisible(), 'one-click restore reports success');
  await page.goto(WEB + '/app/invoices'); await page.waitForTimeout(2000);
  ok(await page.getByText('Ravi Transport').first().isVisible(), 'deleted invoice is back after restore');

  // Vehicle papers: upload a document → chassis / engine / model are filled in; manual typing still works
  {
    const fs = require('fs'), sharp = require('sharp');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="400"><rect width="100%" height="100%" fill="white"/><g font-family="DejaVu Sans, Arial, sans-serif" font-size="30"><text x="40" y="70">Model: TATA SIGNA 4832 BSVI</text><text x="40" y="150">Chassis No: MAT566136T1H24001</text><text x="40" y="230">Engine No: B67B62320D14162H64616434</text></g></svg>`;
    const file = require('os').tmpdir() + '/e2e-rc.png';
    fs.writeFileSync(file, await sharp(Buffer.from(svg)).png().toBuffer());
    await page.goto(WEB + '/app/vehicle-papers'); await page.waitForTimeout(2000);
    await page.getByText(/New paper|Create papers|Start/i).first().click().catch(() => {});
    await page.waitForTimeout(500);
    await page.locator('input[list="vp-parties"]').fill('UPLOAD TEST PARTY');
    await page.getByRole('button', { name: /next/i }).first().click();
    await page.waitForTimeout(500);
    await page.setInputFiles('[data-testid=doc-upload]', file);
    await page.waitForFunction(() => document.querySelector('input[placeholder="MAT566136T1H24001"]')?.value, null, { timeout: 60000 }).catch(() => {});
    ok(await page.inputValue('input[placeholder="MAT566136T1H24001"]') === 'MAT566136T1H24001', 'uploaded document fills the chassis number');
    ok(await page.inputValue('input[placeholder="B6.7B62320D14162H64616434"]') === 'B67B62320D14162H64616434', 'uploaded document fills the engine number');
    ok((await page.inputValue('input[placeholder="TATA SIGNA 4832 BSVI 10X2"]')).startsWith('TATA SIGNA'), 'uploaded document fills the model');
    await page.fill('input[placeholder="MAT566136T1H24001"]', 'MANUALCHASSIS12345');
    ok(await page.inputValue('input[placeholder="MAT566136T1H24001"]') === 'MANUALCHASSIS12345', 'detected values can still be edited by hand');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/vehicle-upload.png` });
  }

  for (const [path, name] of [['reports', 'reports'], ['gst', 'gst'], ['vehicle-papers', 'vehicle-papers'], ['settings', 'settings']]) {
    if (!process.env.SHOTS) break;
    await page.goto(WEB + '/app/' + path); await page.waitForTimeout(3000);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  }

  await page.goto(WEB + '/app/dashboard'); await page.waitForTimeout(3000);
  ok(crashes.length === 0, 'no crashes during the flow' + (crashes.length ? ': ' + crashes[0] : ''));
  await browser.close();
  console.log(fails.length ? `❌ ${fails.length} flow checks failed` : '✅ all flow checks passed');
  process.exit(fails.length ? 1 : 0);
})();
