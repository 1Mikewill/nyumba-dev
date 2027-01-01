import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { lowContrastText } from './helpers/contrast.js';

// In dark mode every word has to be readable against what is behind it
// (WCAG AA), on public pages, pop-ups and every dashboard.

const PASSWORD = 'Omari9!Falcon2';
// Signs rather than sentences: a brand logo, the watermark behind the hero,
// the tick on a finished step, and initials across a gold-to-black tile.
const EXEMPT = /share-icon|\.hbg$|pd-step-mark|pro-tile/;
let db;
test.beforeAll(() => { db = knex({ client: 'pg', connection: process.env.DATABASE_URL }); });
test.afterAll(async () => { await db.destroy(); });

async function dark(page, token) {
  await page.addInitScript(t => {
    localStorage.setItem('omari_theme', 'dark');
    sessionStorage.setItem('omari_splash_shown', '1');
    if (t) localStorage.setItem('omari_token', t);
  }, token);
}
async function expectReadable(page, where) {
  await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
  await page.waitForTimeout(300);
  const low = (await page.evaluate(lowContrastText)).filter(x => !EXEMPT.test(x));
  expect(low, where).toEqual([]);
}

for (const width of [390, 1280]) {
  test(`public pages and pop-ups at ${width}px`, async ({ page }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width, height: 844 });
    await dark(page);
    for (const path of ['/', '/for-sale', '/stays', '/services', '/about', '/signin', '/signup', '/requests', '/list-property']) {
      await page.goto(path);
      await page.waitForTimeout(700);
      await expectReadable(page, path);
    }
    for (const id of ['m-mortg', 'm-share', 'm-request-service', 'm-stk']) {
      await page.evaluate(i => document.getElementById(i).classList.add('op'), id);
      await expectReadable(page, id);
      await page.evaluate(i => document.getElementById(i).classList.remove('op'), id);
    }
  });
}

for (const role of ['buyer', 'agent', 'landlord', 'host', 'provider', 'admin']) {
  test(`every section of the ${role} dashboard on a phone`, async ({ page, request }) => {
    test.setTimeout(120000);
    const email = `dark_${role}_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: `Dark ${role}`, email, password: PASSWORD, terms_accepted: true, phone: '0700111555', role: role === 'admin' ? 'buyer' : role },
    }).then(r => r.json());
    let token = reg.token;
    if (role === 'admin') {
      await db('users').where({ id: reg.user.id }).update({ role: 'admin' });
      token = (await request.post('/api/auth/login', { data: { email, password: PASSWORD } }).then(r => r.json())).token;
    }
    await db('notifications').insert({ user_id: reg.user.id, type: 'booking_confirmed', text: 'Your booking is confirmed', read: false });
    await page.setViewportSize({ width: 390, height: 844 });
    await dark(page, token);
    await page.goto(role === 'buyer' ? '/user-dashboard' : `/${role}-dashboard`);
    await expect(page.locator(role === 'buyer' ? '#user-dashboard' : `#${role}-portal`)).toBeVisible();
    await page.waitForTimeout(1200);
    await page.evaluate(() => document.querySelector('.help-guide-back:not([hidden]) .help-guide-skip')?.click());
    await expectReadable(page, 'opening section');
    const items = page.locator(`#${role}-portal .ldp-nav-item[onclick*="this"]`);
    for (let n = 0; n < await items.count(); n += 1) {
      const name = await items.nth(n).evaluate(el => { el.click(); return el.textContent.replace(/\s+/g, ' ').trim(); });
      await page.waitForTimeout(500);
      await expectReadable(page, name);
    }
    const bell = page.locator(`#${role}-portal [id$="-notif-btn"]`);
    if (await bell.count()) {
      await bell.click();
      await expect(page.locator(`#${role}-portal .notif-item.unread`).first()).toBeVisible();
      await expectReadable(page, 'notifications');
    }
  });
}
