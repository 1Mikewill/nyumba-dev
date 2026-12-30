import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// On a phone, the admin Users page must not slide sideways: nothing on it may
// be wider than the screen, and the role buttons wrap onto more lines instead
// of scrolling in a strip.

test.use({ viewport: { width: 390, height: 844 } });

test('the admin Users page never scrolls sideways on a phone, and the role buttons wrap', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const email = 'owner-playwright@example.com';
  try {
    await db('users').where({ email }).delete();
    const password = 'Omari9!Falcon2';
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Phone Admin', email, password, terms_accepted: true, phone: '0700555889', role: 'buyer' },
    }).then(r => r.json());
    await db('users').where({ id: reg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
    const login = await request.post('/api/auth/login', { data: { email, password } }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), login.token);
    await page.goto('/admin-dashboard');
    // Opening a section before the dashboard has started puts it back on Overview.
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 15000 });
    await page.evaluate(() => window.adminOpenSection('users'));
    await expect(page.locator('.adu-chip').first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.adu-row').first()).toBeVisible({ timeout: 15000 });

    // Every element that sticks out past the right edge of the screen, and
    // every box that can be scrolled sideways.
    const report = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const wide = [];
      const scrollers = [];
      for (const el of document.querySelectorAll('#admin-portal *')) {
        if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.right > vw + 1) wide.push(`${el.tagName.toLowerCase()}#${el.id}.${String(el.className).slice(0, 40)} right=${Math.round(r.right)}`);
        const cs = getComputedStyle(el);
        if (el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(cs.overflowX)) scrollers.push(`${el.tagName.toLowerCase()}#${el.id}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      }
      return { vw, doc: document.documentElement.scrollWidth, wide: wide.slice(0, 15), scrollers };
    });
    console.log(JSON.stringify(report, null, 1));

    expect(report.doc).toBeLessThanOrEqual(report.vw);
    expect(report.scrollers).toEqual([]);
    expect(report.wide).toEqual([]);

    // The role buttons wrap onto more than one line rather than scrolling.
    const tops = await page.locator('.adu-chip').evaluateAll(els => [...new Set(els.map(e => Math.round(e.getBoundingClientRect().top)))]);
    expect(tops.length).toBeGreaterThan(1);
  } finally {
    await db('users').where({ email }).delete();
    await db.destroy();
  }
});
