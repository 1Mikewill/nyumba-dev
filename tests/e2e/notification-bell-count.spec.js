import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Every bell shows how many notifications are unread as a readable number, in
// light and dark and on a phone, and nothing at all when there are none.

const PASSWORD = 'Omari9!Falcon2';
const BELLS = {
  buyer: ['notif-btn', 'notif-badge'],
  agent: ['agp-notif-btn', 'agp-notif-dot'],
  landlord: ['ldp-notif-btn', 'ldp-notif-dot'],
  host: ['hd-notif-btn', 'hd-notif-dot'],
  provider: ['pd-notif-btn', 'pd-notif-dot'],
  admin: ['ad-notif-btn', 'ad-notif-dot'],
};
let db;
test.beforeAll(() => { db = knex({ client: 'pg', connection: process.env.DATABASE_URL }); });
test.afterAll(async () => { await db.destroy(); });

async function userWithUnread(request, role, unread) {
  const email = `bell_${role}_${Date.now()}@example.com`;
  const reg = await request.post('/api/auth/register', {
    data: { name: `Bell ${role}`, email, password: PASSWORD, terms_accepted: true, phone: '0700111444', role: role === 'admin' ? 'buyer' : role },
  }).then(r => r.json());
  let token = reg.token;
  if (role === 'admin') {
    await db('users').where({ id: reg.user.id }).update({ role: 'admin' });
    token = (await request.post('/api/auth/login', { data: { email, password: PASSWORD } }).then(r => r.json())).token;
  }
  await db('notifications').insert(Array.from({ length: unread }, (_, n) => ({ user_id: reg.user.id, type: 'booking_confirmed', text: `Notice ${n}`, read: false })));
  return { id: reg.user.id, token };
}

// Signed in on the home page, then into the dashboard the way a person goes.
async function openDashboard(page, role, token, theme) {
  await page.goto('/');
  await page.evaluate(([t, th, r]) => {
    localStorage.setItem('omari_token', t); localStorage.setItem('omari_theme', th); localStorage.setItem('omari_help_guide_' + r, '1');
  }, [token, theme, role]);
  await page.goto('/');
  await page.waitForFunction(() => !!window.currentUser);
  await page.evaluate(() => window.SP('account'));
}

for (const [role, [btnId, badgeId]] of Object.entries(BELLS)) {
  test(`the ${role} dashboard's bell shows the unread number on a phone`, async ({ page, request }) => {
    const { token } = await userWithUnread(request, role, 3);
    await page.setViewportSize({ width: 320, height: 700 });
    await openDashboard(page, role, token, role === 'agent' ? 'light' : 'dark');
    const badge = page.locator(`#${badgeId}`);
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText('3');
    await expect(page.locator(`#${btnId}`)).toHaveAttribute('aria-label', 'Notifications, 3 unread');
    const box = await badge.boundingBox();
    expect(Math.round(box.height)).toBeGreaterThanOrEqual(18);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(await badge.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor])).toEqual(['rgb(255, 255, 255)', 'rgb(211, 47, 63)']);
    // The site's top bar still fits with the bell on it.
    if (role === 'buyer') expect(await page.locator('.hbg2').evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(320);
  });
}

test('more than 99 reads 99+, and marking all read removes the number', async ({ page, request }) => {
  const { id, token } = await userWithUnread(request, 'host', 120);
  await openDashboard(page, 'host', token, 'light');
  const badge = page.locator('#hd-notif-dot');
  await expect(badge).toHaveText('99+');
  await expect(page.locator('#hd-notif-btn')).toHaveAttribute('aria-label', 'Notifications, 120 unread');
  if (await page.locator('.help-guide-back:not([hidden])').count()) await page.locator('.help-guide-skip').click();
  await page.locator('#hd-notif-btn').click();
  await expect(page.locator('#hd-notif-list .notif-item')).toHaveCount(30);
  await page.locator('#hd-notif-panel .notif-clear').click();
  await expect(badge).toBeHidden();
  await expect(page.locator('#hd-notif-btn')).toHaveAttribute('aria-label', 'Notifications');
  await expect.poll(async () => Number((await db('notifications').where({ user_id: id, read: false }).count())[0].count)).toBe(0);
});

test('a guest has no bell on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#nav-account-btn')).toBeVisible();
  await expect(page.locator('#notif-btn')).toBeHidden();
});
