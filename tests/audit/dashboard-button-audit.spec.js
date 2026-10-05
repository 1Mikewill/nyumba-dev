import { test } from '@playwright/test';
import fs from 'fs';
import path from 'path';

// Clicks through every visible button on each role's dashboard, one at a time, and records
// what happened: an error, a failed request, a slow response, nothing at all, or a normal change.
//
// This is an audit tool, not a regression test. It is skipped unless AUDIT_OUT is set, so the
// normal CI browser run never clicks through it. Nothing secret is written to this file:
//   AUDIT_OUT             folder where the JSON results are written
//   TEST_DEV_PASSWORD     password of the buyer, agent, provider and landlord test accounts
//   TEST_ADMIN_EMAIL      the local admin account
//   TEST_ADMIN_PASSWORD   that admin's password
// Confirm dialogs are accepted, so destructive actions run on the local dev database.

const OUT = process.env.AUDIT_OUT;
const ROLES = [
  { role: 'buyer', email: 'testbuyer@gmail.com', page: 'user-dashboard', root: '#user-dashboard', pwVar: 'TEST_DEV_PASSWORD' },
  { role: 'agent', email: 'testagent@gmail.com', page: 'agent-dashboard', root: '#agent-portal', pwVar: 'TEST_DEV_PASSWORD' },
  { role: 'provider', email: 'testprovider@gmail.com', page: 'provider-dashboard', root: '#provider-portal', pwVar: 'TEST_DEV_PASSWORD' },
  { role: 'landlord', email: 'testlandlord@gmail.com', page: 'landlord-dashboard', root: '#landlord-portal', pwVar: 'TEST_DEV_PASSWORD' },
  { role: 'admin', email: process.env.TEST_ADMIN_EMAIL, page: 'admin-dashboard', root: '#admin-portal', pwVar: 'TEST_ADMIN_PASSWORD' },
];

async function loginAs(page, email, password) {
  const res = await page.request.post('/api/auth/login', { data: { email, password } });
  if (!res.ok()) throw new Error(`login failed for ${email}: HTTP ${res.status()}`);
  const { token } = await res.json();
  await page.addInitScript(t => localStorage.setItem('omari_token', t), token);
  await page.goto('/');
  await page.waitForFunction(() => window.currentUser && window.currentUser.email, null, { timeout: 15000 });
}

async function openDashboard(page, cfg) {
  await page.evaluate(p => window.SP(p), cfg.page);
  await page.locator(cfg.root).first().waitFor({ state: 'visible', timeout: 10000 });
}

function clickable(page, root) {
  return page.locator(`${root} button:not(.ldp-nav-item), ${root} [onclick]:not(.ldp-nav-item)`).filter({ visible: true });
}

function closeOpenModals(page) {
  return page.evaluate(() => {
    document.querySelectorAll('.mo.op').forEach(m => m.classList.remove('op'));
    document.body.style.overflow = '';
  });
}

for (const cfg of ROLES) {
  test(`audit ${cfg.role} dashboard buttons`, async ({ page, context }) => {
    test.skip(!OUT, 'set AUDIT_OUT to run the button audit');
    test.skip(!cfg.email || !process.env[cfg.pwVar], `set ${cfg.pwVar}${cfg.role === 'admin' ? ' and TEST_ADMIN_EMAIL' : ''} to audit the ${cfg.role} dashboard`);
    test.setTimeout(60 * 60 * 1000);

    const results = [];
    let jsErrors = [];
    let failedResponses = [];
    let apiRequests = 0;
    let sectionName = 'start';

    page.on('pageerror', e => jsErrors.push('pageerror: ' + e.message.slice(0, 200)));
    page.on('console', m => { if (m.type() === 'error') jsErrors.push('console: ' + m.text().slice(0, 200)); });
    page.on('request', r => { if (r.url().includes('/api/')) apiRequests += 1; });
    page.on('response', r => { if (r.status() >= 400 && r.url().includes('/api/')) failedResponses.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    page.on('dialog', d => { results.push({ section: sectionName, event: 'dialog-accepted', text: d.message().slice(0, 120) }); d.accept(); });
    context.on('page', p => { if (p !== page) p.close().catch(() => {}); }); // external links open in new tabs; close them

    const password = process.env[cfg.pwVar];
    await loginAs(page, cfg.email, password);
    await openDashboard(page, cfg);

    async function auditSection(label) {
      sectionName = label;
      const count = await clickable(page, cfg.root).count();
      for (let j = 0; j < count; j++) {
        // Re-find the element each time, because the page re-renders after every click.
        if (!(await page.locator(cfg.root).first().isVisible().catch(() => false))) {
          await openDashboard(page, cfg);
        }
        const target = clickable(page, cfg.root).nth(j);
        const name = ((await target.innerText().catch(() => '')) || (await target.getAttribute('title')) || (await target.getAttribute('onclick')) || '').replace(/\s+/g, ' ').trim().slice(0, 70);
        const beforeHtml = await page.evaluate(() => document.body.innerHTML.length);
        const beforeErrs = jsErrors.length;
        const beforeFails = failedResponses.length;
        const beforeApi = apiRequests;
        const t0 = Date.now();
        try {
          await target.click({ timeout: 5000 });
        } catch (e) {
          results.push({ section: label, button: name, verdict: 'not-clickable', detail: e.message.split('\n')[0].slice(0, 160) });
          continue;
        }
        await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
        const ms = Date.now() - t0;
        const afterHtml = await page.evaluate(() => document.body.innerHTML.length);
        const newErrs = jsErrors.slice(beforeErrs);
        const newFails = failedResponses.slice(beforeFails);
        const apiCalls = apiRequests - beforeApi;
        const signedOut = await page.evaluate(() => !window.currentUser);

        let verdict;
        if (newErrs.length) verdict = 'js-error';
        else if (newFails.length) verdict = 'http-error';
        else if (ms > 2000) verdict = 'slow';
        else if (apiCalls === 0 && afterHtml === beforeHtml) verdict = 'no-op';
        else verdict = 'ok';
        if (signedOut) verdict = 'signed-out';

        results.push({ section: label, button: name, verdict, ms, apiCalls, detail: (newErrs.concat(newFails)).slice(0, 3).join(' | ') });
        // Progress is written as it happens, so a stuck run shows where it stopped.
        if (OUT) {
          fs.mkdirSync(OUT, { recursive: true });
          fs.appendFileSync(path.join(OUT, `progress-${cfg.role}.log`), `${new Date().toISOString()} ${verdict} ${ms}ms [${label}] ${name}\n`);
        }

        await closeOpenModals(page);
        if (signedOut) {
          await loginAs(page, cfg.email, password);
          await openDashboard(page, cfg);
        }
      }
    }

    await auditSection('initial view');
    const navCount = await page.locator(`${cfg.root} .ldp-nav-item`).count();
    for (let i = 0; i < navCount; i++) {
      await openDashboard(page, cfg);
      const nav = page.locator(`${cfg.root} .ldp-nav-item`).nth(i);
      const navName = (await nav.innerText().catch(() => `section ${i}`)).replace(/\s+/g, ' ').trim().slice(0, 50);
      await nav.click({ timeout: 5000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await auditSection(`nav: ${navName}`);
    }

    if (OUT) {
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, `button-audit-${cfg.role}.json`), JSON.stringify(results, null, 2));
    }
    const summary = {};
    for (const r of results) summary[r.verdict || r.event] = (summary[r.verdict || r.event] || 0) + 1;
    console.log(`[${cfg.role}] ${results.length} entries:`, JSON.stringify(summary));
  });
}
