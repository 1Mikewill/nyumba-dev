import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

test('an admin finds a work item by number, reads its notes, and unfolds finished work', async ({ page, request }) => {
  test.setTimeout(90000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const email = `ops_notes_${stamp}@example.com`;
  const password = 'Omari9!Falcon2';
  const itemIds = [];
  let adminId;

  try {
    const registered = await request.post('/api/auth/register', {
      data: { name: 'E2E Ops Admin', email, password, phone: '0700666041', terms_accepted: true },
    }).then(r => r.json());
    adminId = registered.user.id;
    await db('users').where({ id: adminId }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
    const { token } = await request.post('/api/auth/login', { data: { email, password } }).then(r => r.json());
    const headers = { Authorization: `Bearer ${token}` };

    const create = async title => {
      const item = await request.post('/api/ops/work-items', { headers, data: { zone: 'platform', title } }).then(r => r.json());
      itemIds.push(item.id);
      return item.id;
    };
    const openId = await create(`E2E open item ${stamp}`);
    const doneId = await create(`E2E finished item ${stamp}`);
    await request.patch(`/api/ops/work-items/${doneId}`, { headers, data: { status: 'done' } });
    await request.post(`/api/ops/work-items/${openId}/events`, {
      headers, data: { type: 'comment', payload: { message: `Reasoning to keep ${stamp}` } },
    });

    await page.addInitScript(value => localStorage.setItem('omari_token', value), token);
    await page.goto('/admin-dashboard');
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.locator('#admin-portal .ldp-nav-label', { hasText: 'System' }).click();
    await page.locator('#admin-portal .ldp-nav-item', { hasText: 'Ops Board' }).click();

    const board = page.locator('#ops-board');
    await expect(board.locator(`[data-item="${openId}"] .ops-card-id`)).toHaveText(`WI-${openId}`, { timeout: 10000 });
    await expect(board.locator(`[data-item="${doneId}"]`)).toHaveCount(0);

    await board.locator(`[data-item="${openId}"] .ops-notes-btn`).click();
    await expect(board.locator(`[data-item="${openId}"] .ops-notes`)).toContainText(`Reasoning to keep ${stamp}`);

    await page.locator('#ops-search').fill(`WI-${doneId}`);
    await expect(board.locator(`[data-item="${doneId}"]`)).toBeVisible();
    await expect(board.locator(`[data-item="${openId}"]`)).toHaveCount(0);

    await page.locator('#ops-search').fill('');
    await board.locator('.ops-fold-btn').click();
    await expect(board.locator(`[data-item="${doneId}"]`)).toBeVisible();
  } finally {
    if (itemIds.length) {
      await db('work_item_events').whereIn('work_item_id', itemIds).del();
      await db('work_items').whereIn('id', itemIds).del();
    }
    if (adminId) await db('users').where({ id: adminId }).del();
    await db.destroy();
  }
});
