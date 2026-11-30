import 'dotenv/config';
import { test, expect } from '@playwright/test';
import jwt from 'jsonwebtoken';

// Someone who continues with a Google account that has no OMARI account is
// taken to the normal Sign Up form: their Google name and email filled in
// (the email locked), no password field, a "Signing up with Google as ..."
// banner, and everything else the same as any other signup.
//
// A real Google credential can't be produced in a test, so POST
// /api/auth/google is answered with exactly what the server returns for an
// unknown Google identity -- a pending token signed with the same
// JWT_SECRET the test server uses. Everything after that, including
// POST /api/auth/google/complete creating the account, is real.

function stamp() { return `${Date.now()}_${Math.floor(Math.random() * 1e6)}`; }

async function arriveFromGoogle(page, { email, name }) {
  const pending_token = jwt.sign({ email, name, purpose: 'google_signup_pending' }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.route('**/api/auth/google', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ needs_setup: true, pending_token, name, email }),
  }));
  await page.goto('/signin');
  await expect(page.locator('#signin')).toHaveClass(/act/, { timeout: 10000 });
  await page.evaluate(() => window.handleGoogleCredential({ credential: 'test-google-credential' }));
}

test.describe('continuing with an unregistered Google account', () => {
  test('lands on Sign Up with the Google details filled in, and finishes creating the account there', async ({ page }) => {
    const email = `google_signup_${stamp()}@example.com`;
    await arriveFromGoogle(page, { email, name: 'Gwen Achieng' });

    await expect(page.locator('#signup')).toHaveClass(/act/);
    await expect(page.locator('#toast')).toHaveText(`No OMARI account uses ${email} yet. Finish signing up below.`);
    await expect(page.locator('#su-google-banner')).toBeVisible();
    await expect(page.locator('#su-google-email')).toHaveText(email);
    await expect(page.locator('#su-google-entry')).toBeHidden();
    await expect(page.locator('#su-name')).toHaveValue('Gwen Achieng');
    await expect(page.locator('#su-email')).toHaveValue(email);
    await expect(page.locator('#su-email')).toHaveAttribute('readonly', '');
    await expect(page.locator('#su-password-group')).toBeHidden();

    await page.locator('#su-role').selectOption('agent');
    await page.locator('#su-phone').fill('0712345678');
    await page.locator('#su-license').fill('EARB-778');
    await page.locator('#su-agency').fill('Achieng Homes');
    await page.locator('#su-agent-county').selectOption('Kiambu');
    await page.locator('#su-terms-accept').check();
    await page.getByRole('button', { name: 'Create Account' }).click();

    await expect(page.locator('#agent-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    const knexModule = await import('knex');
    const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
    try {
      const user = await db('users').where({ email }).first();
      expect(user.provider).toBe('google');
      expect(user.role).toBe('agent');
      expect(user.name).toBe('Gwen Achieng');
      const agent = await db('agents').where({ user_id: user.id }).first();
      expect(agent.location).toBe('Kiambu');
      expect(agent.license_number).toBe('EARB-778');
    } finally {
      await db.destroy();
    }
  });

  test('"Use email and password instead" gives the normal form back', async ({ page }) => {
    const email = `google_cancel_${stamp()}@example.com`;
    await arriveFromGoogle(page, { email, name: 'Otieno Brian' });
    await expect(page.locator('#su-google-banner')).toBeVisible();

    await page.getByRole('button', { name: 'Use email and password instead' }).click();

    await expect(page.locator('#su-google-banner')).toBeHidden();
    await expect(page.locator('#su-google-entry')).toBeVisible();
    await expect(page.locator('#su-password-group')).toBeVisible();
    await expect(page.locator('#su-email')).toHaveValue('');
    await expect(page.locator('#su-email')).not.toHaveAttribute('readonly', '');
  });
});
