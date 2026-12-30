import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

// WI-27. Service-provider verification used to be a pure admin boolean
// toggle with zero evidentiary trail. This is now a real submission-and-review
// pipeline (provider_verifications table), copying the listing_verifications
// pattern: a provider uploads a document from their own dashboard, and an
// admin reviews it from a real queue instead of just flipping a switch.

test.describe('Provider verification: real document upload and admin review', () => {
  test('a provider uploads an ID and a certificate from their own dashboard and both wait for review', async ({ page, request }) => {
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

    const status = page.locator('#pd-verification-status');
    await expect(status.locator('#pd-doc-identity')).toContainText('Not uploaded');
    await expect(status.locator('#pd-doc-trade')).toContainText('Not uploaded');

    // The ID: two photos (front and back).
    await page.setInputFiles('#pd-doc-identity-files', [
      { name: 'id-front.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex') },
      { name: 'id-back.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex') },
    ]);
    await page.click('#pd-doc-identity-btn');
    await expect(status.locator('#pd-doc-identity')).toContainText('Waiting for review', { timeout: 10000 });
    await expect(status.locator('#pd-doc-identity')).toContainText('View id-back.png');

    // A certificate in place of a trade permit needs the issuing institution.
    await page.selectOption('#pd-doc-trade-type', 'certification');
    await page.setInputFiles('#pd-doc-trade-files', { name: 'cert.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-fake-cert') });
    await page.click('#pd-doc-trade-btn');
    await expect(page.locator('#pd-doc-trade-error')).toContainText('Name the institution');
    await page.fill('#pd-doc-trade-issuer', 'National Industrial Training Authority');
    await page.click('#pd-doc-trade-btn');
    await expect(status.locator('#pd-doc-trade')).toContainText('Certificate from National Industrial Training Authority', { timeout: 10000 });

    const rows = await db('provider_verifications').where({ provider_id: providerId }).orderBy('slot');
    expect(rows.map(r => [r.slot, r.document_type, r.status])).toEqual([['identity', 'id_document', 'pending'], ['trade', 'certification', 'pending']]);
    expect(JSON.parse(rows[0].files)).toHaveLength(2);
    expect((await db('service_providers').where({ id: providerId }).first()).verified).toBe(false);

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
      filename: 'id.pdf', file_path: 'data/uploads/provider-verifications/x/id.pdf', status: 'pending',
    }).returning('id');
    // The trade permit is already verified; approving the ID completes the pair.
    await db('provider_verifications').insert({
      provider_id: providerId, submitted_by: providerUser.user.id, document_type: 'business_permit', slot: 'trade',
      filename: 'permit.pdf', file_path: 'data/uploads/provider-verifications/x/permit.pdf', status: 'verified',
    });

    // The public register endpoint rejects role: 'admin' outright
    // (allowedRoles in server/routes/auth.js) -- there is no self-serve path
    // to admin, by design (see dashboard-route-gating.spec.js). Register a
    // plain user, then promote directly in the DB, same as that spec does.
    const adminEmail = `pv_admin_${Date.now()}@example.com`;
    const adminPassword = 'Omari9!Falcon2';
    const adminReg = await request.post('/api/auth/register', {
      data: { name: 'Verify Review Admin', email: adminEmail, password: adminPassword, terms_accepted: true, phone: '0700333333' },
    }).then(r => r.json());
    await db('users').where({ id: adminReg.user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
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
    await expect(page.locator('#ad-provider-verifications')).toContainText('Trade permit or certificate: verified');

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
