import 'dotenv/config';
import { test, expect } from '@playwright/test';

// New in-app messages show as a red count on the Messages button (and on the
// phone menu's Messages item, with a red dot on the menu button), not as a
// notification in the bell. Reading the conversation clears the count.

function stamp() { return `${Date.now()}_${Math.floor(Math.random() * 1e6)}`; }

async function agentWithUnreadMessages(request, count) {
  const s = stamp();
  const agent = await request.post('/api/auth/register', {
    data: { name: 'Badge Agent', email: `badge_agent_${s}@example.com`, password: 'Omari9!Falcon2', phone: '0700888111', role: 'agent', terms_accepted: true },
  }).then(r => r.json());
  const buyer = await request.post('/api/auth/register', {
    data: { name: 'Badge Buyer', email: `badge_buyer_${s}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true },
  }).then(r => r.json());
  const knexModule = await import('knex');
  const db = knexModule.default({ client: 'pg', connection: process.env.DATABASE_URL });
  let listingId;
  try {
    [{ id: listingId }] = await db('listings').insert({
      slug: `badge-listing-${s}`, title: `Badge Listing ${s}`, type: 'rent', county: 'Nairobi', town: 'Kilimani',
      price: 55000, agent_id: agent.user.id, status: 'live',
    }).returning('id');
  } finally {
    await db.destroy();
  }
  for (let i = 1; i <= count; i++) {
    const res = await request.post('/api/messages', {
      headers: { Authorization: `Bearer ${buyer.token}` },
      data: { recipient_id: agent.user.id, listing_id: listingId, body: `Question ${i} about the flat` },
    });
    expect(res.status()).toBe(201);
  }
  return agent;
}

async function signIn(page, token) {
  await page.goto('/');
  await page.evaluate(t => localStorage.setItem('omari_token', t), token);
  await page.goto('/');
  await page.waitForFunction(() => !!window.currentUser, null, { timeout: 10000 });
}

test.describe('unread messages badge', () => {
  test('the Messages button shows the unread count in red, the bell stays empty, and reading clears it', async ({ page, request }) => {
    const agent = await agentWithUnreadMessages(request, 2);
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, agent.token);

    const badge = page.locator('#nav-messages-badge');
    await expect(badge).toBeVisible({ timeout: 10000 });
    await expect(badge).toHaveText('2');
    expect(await badge.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(230, 57, 70)');
    await expect(page.locator('#nav-messages-btn')).toHaveAttribute('aria-label', 'Messages, 2 unread');
    // Nothing about the messages in the bell.
    await expect(page.locator('#notif-badge')).toBeHidden();

    await page.locator('#nav-messages-btn').click();
    await expect(page.locator('#messages')).toHaveClass(/act/, { timeout: 10000 });
    await expect(badge).toBeHidden({ timeout: 10000 });
    await expect(page.locator('#nav-messages-btn')).toHaveAttribute('aria-label', 'Messages');
  });

  test('on a phone, the menu button gets a red dot and the menu\'s Messages item carries the count', async ({ page, request }) => {
    const agent = await agentWithUnreadMessages(request, 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, agent.token);

    await expect(page.locator('#nav-menu-msg-dot')).toBeVisible({ timeout: 10000 });
    await page.locator('.hbg2').click();
    const item = page.locator('#nav-messages-btn-mobile');
    await expect(item).toBeVisible();
    await expect(page.locator('#nav-messages-badge-mobile')).toHaveText('1');
  });

  test('a guest sees no Messages count or phone menu item', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.locator('.hbg2').click();
    await expect(page.locator('#nav-messages-btn-mobile')).toBeHidden();
    await expect(page.locator('#nav-menu-msg-dot')).toBeHidden();
  });
});
