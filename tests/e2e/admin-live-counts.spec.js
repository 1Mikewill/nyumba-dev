import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

test('admin badges show waiting work on opening and pick up new work within a minute', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const password = 'Omari9!Falcon2';
  const userIds = [];

  const register = async (name, email, phone) => {
    const body = await request.post('/api/auth/register', {
      data: { name, email, password, phone, terms_accepted: true },
    }).then(response => response.json());
    userIds.push(body.user.id);
    return body.user.id;
  };

  try {
    const adminEmail = `counts_admin_${stamp}@example.com`;
    const adminId = await register('E2E Counts Admin', adminEmail, '0700666031');
    await db('users').where({ id: adminId }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
    const reportedOne = await register('E2E Counts Reported One', `counts_one_${stamp}@example.com`, '0700666032');
    const reportedTwo = await register('E2E Counts Reported Two', `counts_two_${stamp}@example.com`, '0700666033');
    await db('avatar_reports').insert({ owner_user_id: reportedOne, reporter_id: adminId });

    const { token } = await request.post('/api/auth/login', {
      data: { email: adminEmail, password },
    }).then(response => response.json());
    // The shared test database may already hold other reports.
    const waiting = async () => (await request.get('/api/admin/pending-counts', {
      headers: { Authorization: `Bearer ${token}` },
    }).then(response => response.json())).avatar_reports;

    await page.clock.install();
    await page.addInitScript(value => localStorage.setItem('omari_token', value), token);
    await page.goto('/admin-dashboard');
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    // Without clicking into Profile Photos, which used to show 0 until then.
    // The Moderation group starts closed: its heading carries the total until
    // it is opened, then the badges inside take over.
    const groupTotal = page.locator('#ad-moderation-total');
    await page.clock.runFor(1000);
    await expect(groupTotal).toBeVisible();
    await page.locator('#admin-portal .ldp-nav-label', { hasText: 'Moderation' }).click();
    await expect(groupTotal).toBeHidden();
    const badge = page.locator('#ad-avatar-report-count');
    const before = await waiting();
    await page.clock.runFor(1000);
    await expect(badge).toHaveText(String(before));
    await expect(badge).toBeVisible();

    await db('avatar_reports').insert({ owner_user_id: reportedTwo, reporter_id: adminId });
    await page.clock.runFor(61000);
    await expect(badge).toHaveText(String(before + 1));
  } finally {
    if (userIds.length) await db('users').whereIn('id', userIds).del();
    await db.destroy();
  }
});
