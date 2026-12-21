import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Owner's request 2026-12-21: the assistant answers dashboard and platform
// questions, takes people where they ask to go, shows only its round icon
// (no homepage card) and is reachable inside the dashboards.

async function ask(page, text) {
  await page.locator('#ai-input').fill(text);
  await page.locator('#ai-input').press('Enter');
}

test('asking for agents takes a visitor to the Agents page', async ({ page }) => {
  await page.goto('/');
  await page.locator('.ai-chat-fab').click();
  await expect(page.locator('#ai-welcome')).toBeVisible();
  await expect(page.locator('#ai-msgs')).not.toContainText('I answer from real listings');
  await ask(page, 'agents');
  await expect(page.locator('#ai-msgs')).toContainText('Taking you to Agents', { timeout: 5000 });
  await expect(page).toHaveURL(/\/agents$/, { timeout: 5000 });
  await expect(page.locator('#m-ai')).not.toHaveClass(/op/);
});

test('a how-to question gets an answer and a button, not a jump', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.openAIChat());
  await ask(page, 'How do I book a stay?');
  await expect(page.locator('#ai-msgs')).toContainText('M-Pesa', { timeout: 5000 });
  await expect(page).toHaveURL(/\/$/);
  await page.locator('#ai-msgs .ai-action-btn', { hasText: 'Open BnB & Stays' }).click();
  await expect(page).toHaveURL(/\/stays$/);
});

test('inside the landlord dashboard the icon shows and opens the right page', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  let userId;
  try {
    const reg = await request.post('/api/auth/register', {
      data: { name: `Assistant Landlord ${stamp}`, email: `assistant_ll_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '07' + String(stamp).slice(-8), role: 'landlord' },
    }).then(r => r.json());
    userId = reg.user.id;
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), reg.token);
    await page.goto('/landlord-dashboard');
    await expect(page.locator('#landlord-portal')).toHaveClass(/open/, { timeout: 10000 });
    // Dismiss the first-visit guide if it opened.
    const skip = page.locator('#help-guide:not([hidden]) .help-guide-skip');
    if (await skip.isVisible().catch(() => false)) await skip.click();

    const fab = page.locator('.ai-chat-fab');
    await expect(fab).toBeVisible();
    await fab.click();
    await expect(page.locator('#ai-welcome')).toContainText('Landlord Dashboard');
    await ask(page, 'how do I add a tenant');
    const btn = page.locator('#ai-msgs .ai-action-btn').last();
    await expect(btn).toHaveText(/Open Tenants/, { timeout: 5000 });
    await btn.click();
    await expect(page.locator('#ldp-tenants')).toHaveClass(/active/);
    await expect(page.locator('#landlord-portal .ldp-nav-item.ldp-active')).toContainText('Tenants');
  } finally {
    if (userId) await db('users').where({ id: userId }).delete().catch(() => {});
    await db.destroy();
  }
});
