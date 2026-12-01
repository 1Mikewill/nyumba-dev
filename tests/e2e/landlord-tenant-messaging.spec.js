import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// The Landlord Portal's tenant messages and rent reminders, driven through
// the real UI: the Messages view's Tenants folder (one tenant, templates,
// rent reminder, WhatsApp for a tenant with no email, adding an email), the
// "Message all tenants" panel, and the Rent view's bulk reminder and
// automatic-reminder switch. The API has its own coverage
// (tests/tenant-messaging.test.js); this checks what a landlord actually
// sees, including that the portal never claims an email was sent when the
// server only logged it.
//
// Same rule as landlord-document-broadcast.spec.js: the server only really
// emails when SMTP credentials are configured. Without them (CI, and any
// local run with no SMTP in .env) sendMail() logs the message, the portal
// must say "logged only", and a logged-only reminder must not show as
// "Reminded" on the rent row.
const MAIL_CONFIGURED = !!(process.env.SMTP_USER && process.env.SMTP_PASS);

async function seedLandlord(request, db, stamp, label) {
  const reg = await request.post('/api/auth/register', {
    data: {
      name: 'Grace Wanjiku', email: `tm_${label}_${stamp}@example.com`, password: 'Omari9!Falcon2',
      terms_accepted: true, phone: '0700500001', role: 'landlord',
    },
  }).then(r => r.json());
  const [{ id: listingId }] = await db('listings').insert({
    slug: `tm-${label}-${stamp}`, title: 'Riverside Court', type: 'rent', county: 'Nairobi', town: 'Kilimani',
    price: 25000, agent_id: reg.user.id, status: 'live',
  }).returning('id');
  const tenants = await db('tenants').insert([
    { landlord_id: reg.user.id, listing_id: listingId, name: 'Jane Wanjiru', phone: '0712345601', email: `jane_${stamp}@example.com`, unit_label: '3A', monthly_rent: 25000, status: 'active' },
    { landlord_id: reg.user.id, listing_id: listingId, name: 'Peter Otieno', phone: '0712345602', email: null, unit_label: '4B', monthly_rent: 20000, status: 'active' },
  ]).returning(['id', 'name']);
  const byName = Object.fromEntries(tenants.map(t => [t.name, t.id]));
  // Due long ago, so both charges are overdue whatever day this runs.
  await db('rent_payments').insert([
    { tenant_id: byName['Jane Wanjiru'], landlord_id: reg.user.id, amount: 25000, status: 'pending', period: '2026-01', due_date: '2026-01-01', payment_reference: `RPJ${stamp}` },
    { tenant_id: byName['Peter Otieno'], landlord_id: reg.user.id, amount: 20000, status: 'pending', period: '2026-01', due_date: '2026-01-01', payment_reference: `RPP${stamp}` },
  ]);
  return { reg, listingId, janeId: byName['Jane Wanjiru'], peterId: byName['Peter Otieno'] };
}

async function openPortal(page, token, view) {
  await page.goto('/');
  await page.evaluate(t => localStorage.setItem('omari_token', t), token);
  await page.goto('/landlord-dashboard');
  await page.waitForTimeout(800);
  await page.evaluate(() => window.openLandlordPortal(true));
  await page.waitForTimeout(500);
  await page.evaluate(v => window.ldpNav(null, v), view);
  await page.waitForTimeout(300);
  // WhatsApp opens a new tab in real life; here every window.open is
  // recorded instead so the test can check the link it was given.
  await page.evaluate(() => { window.__opened = []; window.open = url => { window.__opened.push(url); return null; }; });
}

test.describe('Landlord Portal -- tenant messages and rent reminders', () => {
  test('messages one tenant, sends a rent reminder, and falls back to WhatsApp for a tenant with no email', async ({ page, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const { reg, peterId } = await seedLandlord(request, db, stamp, 'one');
    await openPortal(page, reg.token, 'ldp-messages-v');

    const threads = page.locator('#ldp-msg-threads');
    await expect(threads).toContainText('Jane Wanjiru');
    await expect(threads).toContainText('Peter Otieno');
    await expect(threads).toContainText('Overdue KES 25,000');

    // Jane (has an email) opens first: names come before anyone messaged.
    const head = page.locator('#ldp-msg-head');
    await expect(head).toContainText('Jane Wanjiru');
    await expect(head).toContainText(`jane_${stamp}@example.com`);
    await expect(head).toContainText('Overdue KES 25,000');

    await page.locator('#ldp-msg-templates').getByRole('button', { name: 'Maintenance visit' }).click();
    await expect(page.locator('#ldp-msg-input')).toHaveValue(/^Hi Jane, we need to arrange a maintenance visit at Riverside Court · 3A\./);
    await page.locator('#ldp-msg-send').click();
    const body = page.locator('#ldp-msg-body');
    // MAIL_CONFIGURED means a real SMTP send, not the instant logged-only
    // path -- same reason landlord-document-broadcast.spec.js extends its
    // own first post-send wait.
    await expect(body).toContainText('we need to arrange a maintenance visit', { timeout: 10000 });
    if (MAIL_CONFIGURED) {
      await expect(page.locator('#toast')).toContainText('Emailed Jane');
      await expect(body).toContainText('Emailed');
    } else {
      await expect(page.locator('#toast')).toContainText('Logged only');
      await expect(body).toContainText('Email logged only, not sent');
      await expect(body.locator('.ldp-chan', { hasText: /^Emailed$/ })).toHaveCount(0);
    }
    await expect(page.locator('#ldp-msg-input')).toHaveValue('');

    // Rent reminder: the server writes the text from the real balance.
    await head.getByRole('button', { name: '🔔 Rent reminder' }).click();
    await expect(page.locator('#ldp-msg-input')).toHaveValue(/Balance: KES 25,000/);
    await expect(page.locator('#ldp-msg-input')).toHaveValue(/January 2026: KES 25,000, overdue since 1 Jan 2026/);
    await expect(page.locator('#ldp-msg-mode')).toContainText('Rent reminder for KES 25,000');
    await page.locator('#ldp-msg-send').click();
    await expect(body.locator('.ldp-bubble-tag', { hasText: 'Rent reminder' })).toHaveCount(1, { timeout: 10000 });
    await expect(page.locator('#ldp-msg-mode')).toBeEmpty();

    // Peter has no email: OMARI can't send for him, WhatsApp can.
    await threads.getByText('Peter Otieno').click();
    await expect(head).toContainText('No email on file');
    await expect(page.locator('#ldp-msg-send')).toBeDisabled();
    await expect(page.locator('#ldp-msg-hint')).toContainText('No email on file for Peter');
    await page.locator('#ldp-msg-input').fill('Hi Peter, the plumber comes tomorrow at 10.');
    await page.locator('#ldp-msg-wa').click();
    await expect(page.locator('#toast')).toContainText('Saved. Finish sending it in WhatsApp');
    const opened = await page.evaluate(() => window.__opened);
    expect(opened).toEqual(['https://wa.me/254712345602?text=' + encodeURIComponent('Hi Peter, the plumber comes tomorrow at 10.')]);
    await expect(body).toContainText('Opened in WhatsApp');
    const saved = await db('tenant_messages').where({ tenant_id: peterId });
    expect(saved).toHaveLength(1);
    expect(saved[0].channels).toEqual({ whatsapp: 'opened' });

    // Adding an email turns OMARI sending on for him.
    await head.getByRole('button', { name: '＋ Add email' }).click();
    await page.locator('#ldp-msg-email-input').fill(`Peter_${stamp}@Example.com`);
    await head.getByRole('button', { name: 'Save' }).click();
    await expect(head).toContainText(`peter_${stamp}@example.com`);
    await expect(page.locator('#ldp-msg-send')).toBeEnabled();
    expect((await db('tenants').where({ id: peterId }).first()).email).toBe(`peter_${stamp}@example.com`);

    await db.destroy();
  });

  test('messages all tenants, reminds every unpaid tenant in bulk, and keeps the automatic-reminder setting', async ({ page, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const { reg, janeId } = await seedLandlord(request, db, stamp, 'bulk');
    await openPortal(page, reg.token, 'ldp-messages-v');

    // Message all tenants: Jane by email, Peter offered WhatsApp afterwards.
    await page.locator('#ldp-msg-broadcast-btn').click();
    await expect(page.locator('#ldp-msg-head')).toContainText('Message all tenants');
    await expect(page.locator('#ldp-msg-body')).toContainText('2 current tenants · 1 reachable by email or OMARI · 1 with no email');
    await page.locator('#ldp-msg-templates').getByRole('button', { name: 'Maintenance notice' }).click();
    await expect(page.locator('#ldp-msg-input')).toHaveValue(/^Dear tenants, maintenance work is planned/);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#ldp-msg-send').click();
    const result = page.locator('#ldp-bc-result');
    await expect(result).toContainText('Sent to 1 tenant', { timeout: 10000 });
    await expect(result).toContainText(MAIL_CONFIGURED ? '1 emailed' : '1 logged only');
    await expect(result).toContainText('Peter Otieno');
    await result.getByRole('button', { name: 'WhatsApp' }).click();
    await expect(result).toContainText('Opened in WhatsApp');
    expect((await page.evaluate(() => window.__opened))[0]).toMatch(/^https:\/\/wa\.me\/254712345602\?text=Dear%20tenants%2C%20maintenance/);

    // Rent view: bulk reminder reaches Jane, lists Peter for WhatsApp.
    await page.evaluate(() => window.ldpNav(null, 'ldp-rent'));
    await expect(page.locator('#ldp-rent-full')).toContainText('Overdue');
    await expect(page.locator('#ldp-rent-full').getByRole('button', { name: '🔔 Remind' })).toHaveCount(2);
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#ldp-rent-remind-all').click();
    const remindResult = page.locator('#ldp-rent-remind-result');
    await expect(remindResult).toContainText('Reminded 1 tenant', { timeout: 10000 });
    await expect(remindResult).toContainText('Peter Otieno has no email on file');
    const reminders = await db('tenant_messages').where({ tenant_id: janeId, kind: 'rent_reminder' });
    expect(reminders).toHaveLength(1);
    if (MAIL_CONFIGURED) await expect(page.locator('#ldp-rent-full')).toContainText('Reminded just now', { timeout: 10000 });
    else await expect(page.locator('#ldp-rent-full')).not.toContainText('Reminded just now');

    // Peter's "Remind by WhatsApp or SMS" opens his thread with the reminder ready.
    await remindResult.getByRole('button', { name: 'Remind by WhatsApp or SMS' }).click();
    await expect(page.locator('#ldp-messages-v')).toBeVisible();
    await expect(page.locator('#ldp-msg-head')).toContainText('Peter Otieno');
    await expect(page.locator('#ldp-msg-input')).toHaveValue(/Hi Peter, this is a rent reminder from Grace Wanjiku for Riverside Court \(4B\)\./);

    // Automatic reminders: off by default, saved when switched on.
    await page.evaluate(() => window.ldpNav(null, 'ldp-rent'));
    await expect(page.locator('#ldp-auto-remind')).not.toBeChecked();
    await page.locator('#ldp-auto-remind').check();
    await expect(page.locator('#toast')).toContainText('Automatic rent reminders are on');
    await page.evaluate(() => window.openLandlordPortal(true));
    await expect(page.locator('#ldp-auto-remind')).toBeChecked();
    expect((await db('landlord_reminder_settings').where({ landlord_id: reg.user.id }).first()).auto_remind).toBe(true);

    await db.destroy();
  });
});
