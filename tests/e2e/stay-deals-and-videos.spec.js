import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// A host runs a seasonal deal and adds a video link from the Host Dashboard;
// the public listing shows the old price struck through, the deal's note
// and a link to the video, and the booking modal takes the deal off.

function ymdPlus(days) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

test('a host runs a deal and adds a video, and guests see both', async ({ page, browser, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const host = await request.post('/api/auth/register', {
    data: { name: 'Deal Host', email: `deal_host_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666777', role: 'host' },
  }).then(r => r.json());
  const title = `Deal Villa ${stamp}`;
  const [{ id: listingId }] = await db('listings').insert({
    slug: `deal-villa-${stamp}`, title, type: 'stay', county: 'Kwale', town: 'Diani',
    price: 8000, nightly_rate: 8000, cleaning_fee: 0, agent_id: host.user.id, status: 'live',
    // Guests only see videos on an ownership-verified listing.
    verified: true,
  }).returning('id');

  try {
    await page.goto('/');
    await page.evaluate(t => localStorage.setItem('omari_token', t), host.token);
    await page.goto('/host-dashboard');
    await expect(page.locator('#host-dashboard')).toHaveClass(/act/, { timeout: 10000 });
    await page.locator('#host-portal .ldp-nav-label:has-text("Business")').click();
    await page.locator('#host-portal .ldp-nav-item:has-text("Deals & Videos")').click();
    await expect(page.locator('#hd-promote')).toHaveClass(/active/);

    // The deal: 20% off from yesterday to a week from now, on this villa.
    await expect(page.locator(`#hd-deal-listing option[value="${listingId}"]`)).toHaveCount(1, { timeout: 10000 });
    await page.locator('#hd-deal-listing').selectOption(String(listingId));
    await page.locator('#hd-deal-name').fill('Festive Week');
    await page.locator('#hd-deal-start').fill(ymdPlus(-1));
    await page.locator('#hd-deal-end').fill(ymdPlus(7));
    await page.locator('#hd-deal-value').fill('20');
    await page.locator('#hd-deal-add').click();
    await expect(page.locator('#hd-deals-list')).toContainText('Festive Week', { timeout: 10000 });
    await expect(page.locator('#hd-deals-list')).toContainText('Live now');
    await expect(page.locator('#hd-deals-list')).toContainText('20% off');

    // A deal price that isn't lower than the normal rate is refused.
    await page.locator('#hd-deal-name').fill('Not a deal');
    await page.locator('#hd-deal-start').fill(ymdPlus(10));
    await page.locator('#hd-deal-end').fill(ymdPlus(12));
    await page.locator('#hd-deal-type').selectOption('price');
    await page.locator('#hd-deal-value').fill('9000');
    await page.locator('#hd-deal-add').click();
    await expect(page.locator('#hd-deals-list')).not.toContainText('Not a deal');

    // The video.
    await page.locator('#hd-video-listing').selectOption(String(listingId));
    await page.locator('#hd-video-url').fill('https://www.youtube.com/watch?v=omari123');
    await page.locator('#hd-video-caption').fill('Pool at sunset');
    await page.locator('#hd-video-consent').check();
    await page.locator('#hd-video-add').click();
    await expect(page.locator('#hd-videos-list')).toContainText('YouTube · Pool at sunset', { timeout: 10000 });

    // A guest: the card on the home page's stays grid (newest first).
    const guest = await browser.newPage();
    await guest.goto('/');
    const card = guest.locator(`#g-home-stays .pc[data-pid="${listingId}"]`);
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card.locator('.pdeal')).toHaveText('Festive Week · 20% off');
    await expect(card.locator('.pp')).toContainText('KES 6,400');
    await expect(card.locator('.pp-was')).toHaveText('KES 8,000');
    await expect(card.locator('.pdeal-note')).toContainText('Festive Week: KES 6,400 a night until');
    await expect(card.locator('.pvid')).toBeVisible();

    // On a phone the whole offer shows, clear of everything else on the photo.
    await guest.setViewportSize({ width: 375, height: 812 });
    const offer = await card.locator('.pdeal').boundingBox();
    expect(await card.locator('.pdeal').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    for (const other of ['.pfv', '.pbdg', '.pvid', '.plbl', '.pgal']) {
      const box = await card.locator(other).boundingBox();
      expect(box.y + box.height <= offer.y || box.y >= offer.y + offer.height, `offer is clear of ${other}`).toBe(true);
    }
    await guest.setViewportSize({ width: 1280, height: 720 });

    // The quick view: the deal and the video link.
    await card.locator('.pvid').click();
    await expect(guest.locator('#rv-deal')).toContainText('Festive Week', { timeout: 10000 });
    const video = guest.locator('#rv-videos a.rv-video');
    await expect(video).toHaveText('▶ Watch on YouTube · Pool at sunset');
    await expect(video).toHaveAttribute('href', 'https://www.youtube.com/watch?v=omari123');
    await expect(video).toHaveAttribute('target', '_blank');
    await guest.close();

    // The booking modal takes the deal off the covered nights.
    const guestUser = await request.post('/api/auth/register', {
      data: { name: 'Deal Guest', email: `deal_guest_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700666778' },
    }).then(r => r.json());
    const booker = await browser.newPage();
    await booker.goto('/');
    await booker.evaluate(t => localStorage.setItem('omari_token', t), guestUser.token);
    await booker.goto('/');
    await booker.waitForFunction(() => !!window.currentUser, null, { timeout: 10000 });
    await booker.evaluate(({ id, t }) => {
      window.REAL_PROPERTIES_CACHE[id] = { id, type: 'stay', title: t, town: 'Diani', county: 'Kwale', price: 8000, nightly_rate: 8000, cleaning_fee: 0 };
      window.OS_stay(id);
    }, { id: listingId, t: title });
    await booker.fill('#bks-in', ymdPlus(6));
    await booker.fill('#bks-out', ymdPlus(9)); // 3 nights: the 6th and 7th are in the deal, the 8th isn't
    await expect(booker.locator('#bks-deal-row')).toBeVisible({ timeout: 10000 });
    await expect(booker.locator('#bks-deal-label')).toHaveText('Festive Week');
    await expect(booker.locator('#bks-deal')).toHaveText('−KES 3,200');
    await expect(booker.locator('#bks-l1v')).toHaveText('KES 24,000');
    // 24,000 − 3,200 = 20,800, + 4% guest fee (832) = 21,632.
    await expect(booker.locator('#bks-tot')).toHaveText('KES 21,632');
    await booker.close();
    await db('users').where({ id: guestUser.user.id }).delete();
  } finally {
    await db('listing_videos').where({ listing_id: listingId }).delete();
    await db('stay_deals').where({ host_id: host.user.id }).delete();
    await db('listings').where({ id: listingId }).delete();
    await db('users').where({ id: host.user.id }).delete();
    await db.destroy();
  }
});
