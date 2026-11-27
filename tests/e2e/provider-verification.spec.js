import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// WI-27. Service-provider verification used to be a pure admin boolean
// toggle with zero evidentiary trail. This is now a real submission-and-review
// pipeline (provider_verifications table), copying the listing_verifications
// pattern: a provider uploads a document from their own dashboard, and an
// admin reviews it from a real queue instead of just flipping a switch.

test.describe('Provider verification: real document upload and admin review', () => {
  test('a provider uploads a verification document from their own dashboard and sees Pending Review', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `pv_upload_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Verify Upload Provider', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700333111', role: 'provider' },
    }).then(r => r.json());
    // Registering with role: 'provider' already auto-creates the
    // service_providers row (server/routes/auth.js) -- fetch its real id
    // rather than inserting a second, disconnected row.
    const { id: providerId } = await db('service_providers').where({ user_id: reg.user.id }).first();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/provider-dashboard');
    await page.waitForTimeout(800);
    await page.evaluate(() => window.pdNav(null, 'pd-availability'));
    await page.waitForTimeout(500);

    await expect(page.locator('#pd-verification-status')).toContainText('Not submitted');

    await page.setInputFiles('#pd-verify-file-input', {
      name: 'national-id.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-fake-id-content'),
    });
    await page.waitForTimeout(800);

    await expect(page.locator('#pd-verification-status')).toContainText('Pending Review');

    const row = await db('provider_verifications').where({ provider_id: providerId }).first();
    expect(row).toBeTruthy();
    expect(row.status).toBe('pending');
    expect(row.filename).toBe('national-id.pdf');

    await db('provider_verifications').where({ provider_id: providerId }).delete();
    await db('service_providers').where({ id: providerId }).delete();
    await db('users').where({ id: reg.user.id }).delete();
    await db.destroy();
  });

  test('an admin approves a pending provider verification through the real review queue, flipping the provider verified badge', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const providerUser = await request.post('/api/auth/register', {
      data: { name: 'Verify Review Provider', email: `pv_review_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700333222', role: 'provider' },
    }).then(r => r.json());
    // Registering with role: 'provider' already auto-creates the
    // service_providers row (server/routes/auth.js) -- fetch its real id
    // rather than inserting a second, disconnected row.
    const { id: providerId } = await db('service_providers').where({ user_id: providerUser.user.id }).first();
    const [{ id: verificationId }] = await db('provider_verifications').insert({
      provider_id: providerId, submitted_by: providerUser.user.id, document_type: 'id_document',
      filename: 'permit.pdf', file_path: 'data/uploads/provider-verifications/x/permit.pdf', status: 'pending',
    }).returning('id');

    // The public register endpoint rejects role: 'admin' outright
    // (allowedRoles in server/routes/auth.js) -- there is no self-serve path
    // to admin, by design (see dashboard-route-gating.spec.js). Register a
    // plain user, then promote directly in the DB, same as that spec does.
    const adminEmail = `pv_admin_${Date.now()}@example.com`;
    const adminPassword = 'Omari9!Falcon2';
    const adminReg = await request.post('/api/auth/register', {
      data: { name: 'Verify Review Admin', email: adminEmail, password: adminPassword, terms_accepted: true, phone: '0700333333' },
    }).then(r => r.json());
    await db('users').where({ id: adminReg.user.id }).update({ role: 'admin' });
    // requireAuth trusts the role embedded in the JWT payload at issue time
    // (server/middleware/auth.js sets req.user = payload directly, with no
    // DB re-check of role) -- adminReg.token still claims role: 'buyer' from
    // before the promotion above, so an admin-only PATCH below would 403 on
    // it. Logging in again re-issues a token off the now-current DB role.
    const adminLogin = await request.post('/api/auth/login', {
      data: { email: adminEmail, password: adminPassword },
    }).then(r => r.json());
    const admin = { user: { id: adminReg.user.id }, token: adminLogin.token };

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), admin.token);
    await page.goto('/admin-dashboard');
    await expect(page.locator('#admin-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.evaluate(() => window.adminSetSection('providers', null));
    await page.waitForTimeout(800);

    await expect(page.locator('#ad-provider-verifications')).toContainText('Verify Review Provider');

    page.once('dialog', dialog => dialog.dismiss()); // in case a stray confirm/prompt fires
    await page.evaluate(id => window.adminSetProviderVerificationStatus(id, 'verified'), verificationId);
    await page.waitForTimeout(800);

    const verification = await db('provider_verifications').where({ id: verificationId }).first();
    const sp = await db('service_providers').where({ id: providerId }).first();
    expect(verification.status).toBe('verified');
    expect(sp.verified).toBe(true);

    const publicList = await request.get('/api/services/market/providers');
    const publicBody = await publicList.json();
    expect(publicBody.some(p => p.id === providerId)).toBe(true);

    await db('provider_verifications').where({ provider_id: providerId }).delete();
    await db('service_providers').where({ id: providerId }).delete();
    await db('users').where({ id: providerUser.user.id }).delete();
    await db('users').where({ id: admin.user.id }).delete();
    await db.destroy();
  });
});
