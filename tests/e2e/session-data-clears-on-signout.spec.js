import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Regression test for a real bug found while reviewing the AI assistant's data
// access: Landlord Portal / Agent CRM data (LDP_TENANTS, LDP_RENT, CRM_LEADS,
// etc.) is fetched once per session into module-level globals guarded by a
// LDP_LOADED/CRM_LOADED fetch-once flag -- neither was ever cleared on sign-out
// or re-login. On a shared tab, a landlord's real tenant names and overdue-rent
// status stayed in memory after they signed out, readable by the next person
// on that tab via the AI chat widget (which needs no auth to open) asking
// something as ordinary as "who is overdue on rent". Fixed by resetting all of
// it in a new resetSessionScopedCaches(), called from both handleSignOut() and
// persistAuthSession() -- the two chokepoints every session starts/ends through.
test('signing out clears cached landlord data so the AI assistant cannot leak it to whoever uses the tab next', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

  const email = `leak_check_${Date.now()}@example.com`;
  const reg = await request.post('/api/auth/register', {
    data: { name: 'Leak Check Landlord', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700111222', role: 'landlord' },
  }).then(r => r.json());

  const [{ id: listingId }] = await db('listings').insert({
    title: 'Leak Test Listing', type: 'rent', county: 'Nairobi', town: 'Kilimani',
    price: 45000, status: 'live', agent_id: reg.user.id,
  }).returning('id');

  const tenantRes = await request.post('/api/landlord/tenants', {
    headers: { Authorization: `Bearer ${reg.token}` },
    data: { listing_id: listingId, name: 'Zzyx Confidential Tenant', phone: '0722999888', monthly_rent: 45000 },
  }).then(r => r.json());

  await db('rent_payments').insert({
    tenant_id: tenantRes.id, landlord_id: reg.user.id, amount: 45000,
    due_date: '2026-07-01', period: '2026-07', status: 'overdue',
  });

  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  await page.goto('/landlord-dashboard');
  await page.waitForTimeout(800);

  // Populate the module-level LDP_* caches with this landlord's real data --
  // this is the state the "Fixed" resetSessionScopedCaches() edit needs to clear.
  await page.evaluate(() => window.openLandlordPortal());
  await page.waitForTimeout(800);

  // Sign out on the same tab, no reload -- exactly the scenario the bug affected.
  await page.evaluate(() => window.handleSignOut());
  await page.waitForTimeout(500);

  // Open the AI assistant, now unauthenticated, and ask the question whose
  // reply branch (the TENANTS section of src/js/ai-assistant.js) prints real
  // tenant names for overdue rent out of the LDP_RENT/LDP_TENANTS globals.
  await page.evaluate(() => window.openAIChat());
  await page.locator('#ai-input').fill('who is overdue on rent');
  await page.getByRole('button', { name: 'Send' }).click();
  // The chat UI has a real setTimeout("thinking...", 900ms) before the reply
  // renders -- wait for the actual reply text, not a fixed sleep guess.
  //
  // WI-22 note: this used to wait for 'Manage tenants', because a signed-out
  // visitor still got the full tenant-overview *shape* back (just with the
  // caches emptied). The assistant now refuses on role before it looks at any
  // data, so the expected reply is the refusal. That is strictly stronger --
  // the two defences are independent, and this test still pins the one it was
  // written for: even if the role gate were removed tomorrow, the assertions
  // below would catch the cached name coming back.
  await expect(page.locator('#ai-msgs')).toContainText('signed-out visitor', { timeout: 5000 });

  const chatText = await page.locator('#ai-msgs').innerText();
  expect(chatText).not.toContain('Zzyx Confidential Tenant');
  expect(chatText).not.toMatch(/Tenant Overview/);

  await db('rent_payments').where({ tenant_id: tenantRes.id }).delete();
  await db('tenants').where({ id: tenantRes.id }).delete();
  await db('listings').where({ id: listingId }).delete();
  await db('users').where({ id: reg.user.id }).delete();
  await db.destroy();
});

// The bell is the same kind of per-person data: signing out on a shared screen
// must not leave the last person's notifications for the next one.
test('signing out empties the notification list and bell, even for a list still on its way', async ({ page, request }) => {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  try {
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Bell Leak Buyer', email: `bell_leak_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700111333', role: 'buyer' },
    }).then(r => r.json());
    await db('notifications').insert({ user_id: reg.user.id, type: 'inspection_request', text: 'Zzyx private notice', read: false });

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/');
    await expect(page.locator('#notif-badge')).toHaveText('1');
    await page.evaluate(() => window.loadNotifications().then(window.renderNotifList));
    await expect(page.locator('#notif-list')).toContainText('Zzyx private notice');

    // A slow reload is still on its way when they sign out.
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/notifications', async route => { await held; await route.continue(); });
    await page.evaluate(() => { window.__late = window.loadNotifications(); });
    await page.evaluate(() => window.handleSignOut());
    release();
    await page.evaluate(() => window.__late);
    await page.evaluate(() => window.renderNotifList());

    await expect(page.locator('#notif-list')).not.toContainText('Zzyx private notice');
    await expect(page.locator('#notif-badge')).toBeHidden();
  } finally {
    await db.destroy();
  }
});
