import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Every dashboard explains itself: a guide that opens by itself on the
// first visit (once per device), "How it works" to open it again, "About
// this page" for the page that's showing, and an ⓘ beside key sections.
// Automated browsers don't get the guide unasked (it would sit over every
// other dashboard test), so these tests ask for it with omari_guide_autoopen.

async function register(request, role, extra = {}) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const data = { name: `Help ${role}`, email: `help_${role}_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700123987', ...extra };
  if (role !== 'buyer') data.role = role;
  return request.post('/api/auth/register', { data }).then(r => r.json());
}

async function openDashboard(page, token, path, { guide = false } = {}) {
  await page.goto('/');
  await page.evaluate(({ t, guide }) => {
    localStorage.setItem('omari_token', t);
    if (guide) localStorage.setItem('omari_guide_autoopen', '1');
  }, { t: token, guide });
  await page.goto(path);
  await page.waitForFunction(() => !!window.currentUser);
}

test('the guide opens by itself on the first visit, steps through, and not again', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const landlord = await register(request, 'landlord');
  try {
    await openDashboard(page, landlord.token, '/landlord-dashboard', { guide: true });
    const guide = page.locator('#help-guide');
    await expect(guide).toBeVisible({ timeout: 10000 });
    await expect(guide.locator('.help-guide-count')).toHaveText('Landlord Dashboard · 1 of 5');
    await expect(guide.locator('.help-guide-title')).toHaveText('Welcome to your Landlord Dashboard');
    await expect(guide.locator('.help-guide-prev')).toBeHidden();

    await guide.locator('.help-guide-next').click();
    await expect(guide.locator('.help-guide-count')).toHaveText('Landlord Dashboard · 2 of 5');
    await guide.locator('.help-guide-prev').click();
    await expect(guide.locator('.help-guide-count')).toHaveText('Landlord Dashboard · 1 of 5');
    for (let i = 0; i < 4; i++) await guide.locator('.help-guide-next').click();
    await expect(guide.locator('.help-guide-next')).toHaveText('Got it');
    await guide.locator('.help-guide-next').click();
    await expect(guide).toBeHidden();

    // Seen on this device: a reload doesn't bring it back...
    await page.reload();
    await page.waitForFunction(() => !!window.currentUser);
    await page.waitForTimeout(1200);
    await expect(guide).toBeHidden();
    // ...but How it works does.
    await page.locator('#landlord-portal .help-guide-btn').click();
    await expect(guide).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
  } finally {
    await db('users').where({ id: landlord.user.id }).delete();
    await db.destroy();
  }
});

test('About this page explains the page that is showing, and ⓘ explains a section', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const landlord = await register(request, 'landlord');
  try {
    await openDashboard(page, landlord.token, '/landlord-dashboard');
    const note = page.locator('#help-note');

    await page.locator('#landlord-portal .help-page-btn').click();
    await expect(note).toBeVisible();
    await expect(note.locator('.help-note-title')).toHaveText('Dashboard');
    await expect(note).toContainText('Record Payment');
    await page.keyboard.press('Escape');
    await expect(note).toBeHidden();

    await page.evaluate(() => window.ldpNav(null, 'ldp-rent'));
    await page.locator('#landlord-portal .help-page-btn').click();
    await expect(note.locator('.help-note-title')).toHaveText('Rent Collection');
    await expect(note).toContainText('Generate This Month');
    await expect(note).toContainText('Remind unpaid');

    await page.keyboard.press('Escape');
    // The ⓘ beside the Paybill card.
    const paybillInfo = page.locator('#ldp-rent .help-i[data-help-key="paybill"]');
    await expect(paybillInfo).toHaveAttribute('aria-label', 'What is Your M-Pesa Paybill?');
    await paybillInfo.click();
    await expect(note.locator('.help-note-title')).toHaveText('Your M-Pesa Paybill');
    await expect(note).toContainText('Consumer key and secret');
    await expect(paybillInfo).toHaveAttribute('aria-expanded', 'true');
    // A tap elsewhere closes it.
    await page.locator('#ldp-rent').click({ position: { x: 5, y: 5 } });
    await expect(note).toBeHidden();

    // Icon-only controls now say what they are.
    await expect(page.locator('#ldp-notif-btn')).toHaveAttribute('aria-label', 'Notifications');
    await expect(page.locator('#landlord-portal .ldp-hamburger')).toHaveAttribute('aria-label', 'Open menu');
  } finally {
    await db('users').where({ id: landlord.user.id }).delete();
    await db.destroy();
  }
});

for (const [role, path, root, firstPage, extra] of [
  ['host', '/host-dashboard', '#host-portal', 'Host Dashboard', {}],
  ['provider', '/provider-dashboard', '#provider-portal', 'Provider Dashboard', { skills: ['plumbing'], location: 'Kilimani' }],
  ['agent', '/agent-dashboard', '#agent-portal', 'Pipeline', {}],
  ['buyer', '/user-dashboard', '#user-dashboard', 'Your Dashboard', {}],
]) {
  test(`the ${role} dashboard has its own guide and page help`, async ({ page, request }) => {
    test.setTimeout(60000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const user = await register(request, role, extra);
    try {
      await openDashboard(page, user.token, path, { guide: true });
      const guide = page.locator('#help-guide');
      await expect(guide).toBeVisible({ timeout: 10000 });
      await guide.locator('.help-guide-skip').click();
      await expect(guide).toBeHidden();

      await page.locator(`${root} .help-page-btn`).click();
      await expect(page.locator('#help-note .help-note-title')).toHaveText(firstPage);
    } finally {
      if (role === 'provider') await db('service_providers').where({ user_id: user.user.id }).delete();
      await db('users').where({ id: user.user.id }).delete();
      await db.destroy();
    }
  });
}

test('on a phone the note is a sheet along the bottom', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const host = await register(request, 'host');
  try {
    await page.setViewportSize({ width: 390, height: 780 });
    await openDashboard(page, host.token, '/host-dashboard');
    await page.locator('#host-portal .help-page-btn').click();
    const box = await page.locator('#help-note').boundingBox();
    expect(Math.round(box.x)).toBe(0);
    expect(Math.round(box.width)).toBe(390);
    expect(Math.round(box.y + box.height)).toBe(780);
  } finally {
    await db('users').where({ id: host.user.id }).delete();
    await db.destroy();
  }
});
