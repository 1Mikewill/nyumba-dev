import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// restoreSession() used to treat every non-2xx response from /api/auth/me
// identically -- a genuinely invalid token and a one-off transient 429/500
// both immediately wiped the session, with no retry at all. That meant a
// single momentary server hiccup could permanently strand every role-
// dependent check on the page (e.g. List a Property's role gate) in the
// wrong state for the rest of that page view. Fixed to retry transient
// failures while still logging out immediately on a genuine 401/403.

test('a transient 500 on the first /api/auth/me check is retried, not treated as a logout', async ({ page, request }) => {
  test.setTimeout(30000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const email = `restore_retry_${Date.now()}@example.com`;
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Restore Retry User', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555111', role: 'agent' },
  }).then(r => r.json());

  let meCallCount = 0;
  await page.route('**/api/auth/me', route => {
    meCallCount++;
    if (meCallCount === 1) {
      // Simulate exactly the observed failure mode: a real, transient
      // non-auth error on the very first attempt.
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'temporary' }) });
    }
    return route.continue();
  });

  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  await page.goto('/list-property');

  // The first /api/auth/me attempt fails; the retry (real, unmocked) should
  // still land the agent on the real form well within the retry+backoff window.
  await expect(page.locator('#lp-form-wrap')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#lp-role-gate')).toBeHidden();
  expect(meCallCount).toBeGreaterThanOrEqual(2);

  await db('users').where({ id: reg.user.id }).delete();
  await db.destroy();
});

test('a suspended account is logged out immediately on session restore, not retried', async ({ page, request }) => {
  test.setTimeout(30000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const email = `restore_suspended_${Date.now()}@example.com`;
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Restore Suspended User', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555222', role: 'buyer' },
  }).then(r => r.json());
  await db('users').where({ id: reg.user.id }).update({ suspended: true });

  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  await page.reload();

  await expect(page.locator('#nav-account-btn')).toHaveText(/Login/, { timeout: 8000 });
  const tokenAfter = await page.evaluate(() => localStorage.getItem('omari_token'));
  expect(tokenAfter).toBeNull();

  await db('users').where({ id: reg.user.id }).delete();
  await db.destroy();
});
