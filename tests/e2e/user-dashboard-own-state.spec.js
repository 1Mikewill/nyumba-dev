import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Regression coverage for WI-19 / Recommendation 1 of the User Dashboard UX
// benchmark: the buyer dashboard was "a browse page wearing a dashboard's
// title". Of the ~9 things on it, only a saved count and a viewed count
// reflected anything the signed-in user had actually done -- an unpaid
// booking had zero presence on the page a buyer lands on right after signing
// in, and the only "Pay via M-Pesa" button in the entire app lived one page
// deeper, on Bookings. Nothing was missing server-side: GET /api/bookings
// already returned payment_status, total_amount and the listing join; the
// dashboard simply never asked for it.

const AGENT_PASSWORD_HASH = '$2a$04$SZMY8sr0qi1z19m1AfR0Mu1X63P2xbVJVp.wWpFX43vrzC1Oruyge';

test.describe('buyer dashboard surfaces the signed-in user\'s own state', () => {
  test('an unpaid rent booking appears on the dashboard itself, with a Pay via M-Pesa button on the real STK flow', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();

    // Agent-owned specifically: agent ownership is what makes POST
    // /api/bookings add an agency fee on top of the deposit, so the figure the
    // dashboard renders is a real server-derived amount rather than an echo of
    // anything this test supplied.
    const [{ id: agentId }] = await db('users').insert({
      name: 'Dashboard Spec Agent', email: `dash_agent_${stamp}@example.com`,
      phone: '0700333111', password_hash: AGENT_PASSWORD_HASH, role: 'agent',
    }).returning('id');

    const listingTitle = `Dashboard Spec Rental ${stamp}`;
    const [{ id: listingId }] = await db('listings').insert({
      slug: `dash-spec-rent-${stamp}`, title: listingTitle,
      type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 30000, price_unit: 'KES', bedrooms: 2, bathrooms: 1,
      description: 'Seeded by tests/e2e/user-dashboard-own-state.spec.js.',
      features: JSON.stringify([]), agent_id: agentId, status: 'live',
    }).returning('id');

    const buyer = await request.post('/api/auth/register', {
      data: {
        name: 'Dashboard Spec Buyer', email: `dash_buyer_${stamp}@example.com`,
        password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700333222', role: 'buyer',
      },
    }).then(r => r.json());

    // Deposit (2x rent, since the listing sets no explicit deposit_amount)
    // plus agency fee (1x rent, agent-owned) = KES 90,000, all derived
    // server-side -- the client never sends an amount.
    const booking = await request.post('/api/bookings', {
      headers: { Authorization: `Bearer ${buyer.token}` },
      data: { listing_id: listingId, type: 'rent' },
    }).then(r => r.json());
    expect(booking.reference).toBeTruthy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), buyer.token);
    await page.goto('/user-dashboard');
    await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    // The whole point of the change: this is visible on the landing page, not
    // one navigation deeper.
    const panel = page.locator('#user-dashboard-bookings');
    await expect(panel).toContainText(listingTitle, { timeout: 10000 });
    await expect(panel).toContainText(booking.reference);
    await expect(panel).toContainText('Amount due');
    await expect(panel).toContainText('KES 90,000');
    await expect(panel).toContainText('1 booking awaiting payment');

    // The Pay button routes through resumeStkPayment() -- the same function
    // the Bookings page already used -- carrying the same server-derived
    // amount. Asserting on the modal rather than on Safaricom's reply keeps
    // this independent of the sandbox actually answering: startStkPayment()
    // opens #m-stk and fills #stk-amount before it makes any request.
    page.once('dialog', d => d.accept('254708374149'));
    await panel.locator(`button[data-pay-booking="${booking.id}"]`).click();
    await expect(page.locator('#m-stk')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#stk-amount')).toHaveText('KES 90,000');

    await db('mpesa_transactions').where({ booking_id: booking.id }).delete();
    await db('bookings').where({ id: booking.id }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('users').whereIn('id', [agentId, buyer.user.id]).delete();
    await db.destroy();
  });

  test('a buyer with no bookings gets OMARI\'s real empty-state component, not a header over nothing', async ({ page, request }) => {
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();

    const buyer = await request.post('/api/auth/register', {
      data: {
        name: 'Dashboard Empty Buyer', email: `dash_empty_${stamp}@example.com`,
        password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700333444', role: 'buyer',
      },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), buyer.token);
    await page.goto('/user-dashboard');
    await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    // .wle is the same empty-state component the Bookings page (#bk-emp) and
    // the Wishlist (#wl-emp) already use -- reused here rather than reinvented.
    const emptyState = page.locator('#user-dashboard-bookings .wle');
    await expect(emptyState).toBeVisible({ timeout: 10000 });
    await expect(emptyState).toContainText('No bookings yet');
    await expect(emptyState.getByRole('button', { name: 'Browse Properties' })).toBeVisible();

    await db('users').where({ id: buyer.user.id }).delete();
    await db.destroy();
  });
});

// Recommendation 3 and Bug B of the same benchmark.
test.describe('buyer dashboard renders real listing data, not placeholders', () => {
  test('a featured listing with a cover photo renders the real photo, not the hardcoded house emoji', async ({ page, request }) => {
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();
    const coverPhoto = `https://res.cloudinary.com/dkj2zsvav/image/upload/omari-spec-${stamp}.jpg`;

    const [{ id: agentId }] = await db('users').insert({
      name: 'Photo Spec Agent', email: `photo_agent_${stamp}@example.com`,
      phone: '0700444111', password_hash: AGENT_PASSWORD_HASH, role: 'agent',
    }).returning('id');

    // featured: true so it lands in the dashboard's ?featured=true strip, and
    // newest-first ordering puts it on the first page of 4.
    const [{ id: listingId }] = await db('listings').insert({
      slug: `photo-spec-${stamp}`, title: `Photo Spec Listing ${stamp}`,
      type: 'buy', county: 'Nairobi', town: 'Karen',
      price: 12000000, price_unit: 'KES', bedrooms: 3, bathrooms: 2,
      description: 'Seeded by tests/e2e/user-dashboard-own-state.spec.js.',
      features: JSON.stringify([]), agent_id: agentId, status: 'live',
      // featured_override: an unverified agent's listing is featured only with an admin's approval.
      featured: true, featured_override: true, cover_photo: coverPhoto, photos: JSON.stringify([coverPhoto]),
    }).returning('id');

    const buyer = await request.post('/api/auth/register', {
      data: {
        name: 'Photo Spec Buyer', email: `photo_buyer_${stamp}@example.com`,
        password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700444222', role: 'buyer',
      },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), buyer.token);
    await page.goto('/user-dashboard');
    await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });

    const card = page.locator(`#user-dashboard-recommendations img[src="${coverPhoto}"]`);
    await expect(card).toHaveCount(1, { timeout: 10000 });

    await db('listings').where({ id: listingId }).delete();
    await db('users').whereIn('id', [agentId, buyer.user.id]).delete();
    await db.destroy();
  });

  test('Recently Viewed fills on the dashboard and on home, and falls back to the real empty-state component', async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const stamp = Date.now();

    const [{ id: agentId }] = await db('users').insert({
      name: 'RV Spec Agent', email: `rv_agent_${stamp}@example.com`,
      phone: '0700555111', password_hash: AGENT_PASSWORD_HASH, role: 'agent',
    }).returning('id');

    const listingTitle = `RV Spec Listing ${stamp}`;
    const [{ id: listingId }] = await db('listings').insert({
      slug: `rv-spec-${stamp}`, title: listingTitle,
      type: 'buy', county: 'Nairobi', town: 'Lavington',
      price: 9500000, price_unit: 'KES', bedrooms: 3, bathrooms: 2,
      description: 'Seeded by tests/e2e/user-dashboard-own-state.spec.js.',
      features: JSON.stringify([]), agent_id: agentId, status: 'live',
    }).returning('id');

    const buyer = await request.post('/api/auth/register', {
      data: {
        name: 'RV Spec Buyer', email: `rv_buyer_${stamp}@example.com`,
        password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555222', role: 'buyer',
      },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), buyer.token);

    // ── Nothing viewed yet: the panel shows the real .wle empty state rather
    // than a "Recently Viewed" header sitting over an empty strip. ──
    await page.goto('/user-dashboard');
    await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    const rvSection = page.locator('#ud-rv-section');
    await expect(rvSection.locator('[data-rv-empty]')).toBeVisible({ timeout: 10000 });
    await expect(rvSection).toContainText('Nothing viewed yet');
    await expect(rvSection.locator('#ud-rv-strip')).toBeHidden();
    // The "Clear" control would be meaningless with nothing to clear.
    await expect(rvSection.locator('[data-rv-filled]')).toBeHidden();

    // ── After viewing a listing the dashboard strip actually fills. This is
    // the half that was silently broken for every user, not just new ones:
    // home.js and user-dashboard.js both emitted id="rv-strip", so the
    // getElementById lookup always resolved home's copy. ──
    await request.post('/api/recently-viewed', {
      headers: { Authorization: `Bearer ${buyer.token}` },
      data: { listing_id: listingId },
    });

    await page.goto('/user-dashboard');
    await expect(page.locator('#user-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#ud-rv-strip')).toContainText(listingTitle, { timeout: 10000 });
    await expect(page.locator('#ud-rv-section [data-rv-empty]')).toBeHidden();
    await expect(page.locator('#ud-rv-section [data-rv-filled]')).toBeVisible();

    // ── The home page's own strip, which did work before, still works: the
    // section has no empty-state block so it stays hidden/shown wholesale. ──
    await page.goto('/');
    await expect(page.locator('#home')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#rv-section')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#rv-strip')).toContainText(listingTitle);

    await db('recently_viewed').where({ user_id: buyer.user.id }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('users').whereIn('id', [agentId, buyer.user.id]).delete();
    await db.destroy();
  });
});
