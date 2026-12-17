import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Listing cards ask the image host for a card-sized copy, not the stored
// original (which was several megabytes on the live homepage), and the header
// logo is the small one.

const ORIGINAL = 'https://res.cloudinary.com/omari-test/image/upload/v1700000000/listings/1/big-photo.jpg';

test('a listing card loads a resized photo, lazily, and the page uses the small logo', async ({ page, request }) => {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const stamp = Date.now();
  const title = `Card Image Home ${stamp}`;
  try {
    const agent = await request.post('/api/auth/register', {
      data: { name: 'Card Image Agent', email: `card_image_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555444', role: 'agent' },
    }).then(r => r.json());
    await db('listings').insert({
      slug: `card-image-${stamp}`, title, type: 'buy', county: 'Nairobi', town: 'Karen', price: 9000000,
      agent_id: agent.user.id, status: 'live', cover_photo: ORIGINAL,
    });

    const asked = [];
    await page.route('https://res.cloudinary.com/**', route => { asked.push(route.request().url()); return route.abort(); });
    await page.goto('/for-sale');

    const card = page.locator('#g-props .pc', { hasText: title });
    const photo = card.locator('.pi > img');
    await expect(photo).toHaveAttribute('src', ORIGINAL.replace('/upload/', '/upload/c_limit,w_800,q_auto,f_auto/'), { timeout: 15000 });
    await expect(photo).toHaveAttribute('loading', 'lazy');
    await card.scrollIntoViewIfNeeded();
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    expect(asked).not.toContain(ORIGINAL);

    const logo = page.locator('a.logo img').first();
    await expect(logo).toHaveAttribute('src', '/omari-logo-small.webp');
    await expect.poll(() => logo.evaluate(img => img.naturalHeight)).toBe(108);
  } finally {
    await db('listings').where({ slug: `card-image-${stamp}` }).delete();
    await db.destroy();
  }
});
