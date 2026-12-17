import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// An agent with no ID on file is asked for one before the listing form opens,
// uploads it, is reminded about EARB for featuring, and goes straight on to
// the form. The EARB Licence tab shows the ID's status afterwards.

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

test('an agent uploads an ID before their first listing', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  let userId;
  try {
    const reg = await request.post('/api/auth/register', {
      data: { name: `ID Agent ${stamp}`, email: `id_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '07' + String(stamp).slice(-8), role: 'agent' },
    }).then(r => r.json());
    userId = reg.user.id;

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/agent-dashboard');
    await page.waitForFunction(() => !!window.currentUser && typeof window.openAddBuildingModal === 'function');

    await page.evaluate(() => window.openAddBuildingModal());
    const step = page.locator('#m-agent-id');
    await expect(step).toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#m-add-building')).not.toHaveClass(/op/);
    await expect(step).toContainText('Before you list, upload your national ID or passport');

    // Nothing chosen yet: told so, in the form.
    await step.locator('#agent-id-step-btn').click();
    await expect(page.locator('#agent-id-step-error')).toHaveText('Choose a photo or scan of your ID first.');

    await page.locator('#agent-id-step-type').selectOption('passport');
    await page.locator('#agent-id-step-files').setInputFiles({ name: 'passport.png', mimeType: 'image/png', buffer: PNG });
    await step.locator('#agent-id-step-btn').click();

    await expect(page.locator('#toast')).toContainText('You can list now while OMARI reviews it.');
    await expect(page.locator('#toast')).toContainText('Add your EARB registration number');
    await expect(page.locator('#toast')).toContainText('A verified EARB licence makes you a featured agent on OMARI, unless OMARI admin approves featuring for you');
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
    await expect(step).not.toHaveClass(/op/);
    expect(await db('agent_id_documents').where({ user_id: userId }).first()).toMatchObject({ document_type: 'passport', status: 'pending' });

    // The EARB Licence tab shows the ID waiting for review.
    await page.evaluate(() => window.CM('m-add-building'));
    await page.evaluate(() => window.setCRMTab('earb'));
    await expect(page.locator('#agent-id-card')).toContainText('Passport: Waiting for review');
    await expect(page.locator('#agent-id-card button', { hasText: 'View passport.png' })).toBeVisible();

    // With an ID on file, the listing form opens straight away.
    await page.evaluate(() => window.openAddBuildingModal());
    await expect(page.locator('#m-add-building')).toHaveClass(/op/);
  } finally {
    if (userId) await db('users').where({ id: userId }).delete();
    await db.destroy();
  }
});
