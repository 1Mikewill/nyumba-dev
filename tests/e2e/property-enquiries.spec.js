import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

test.describe('property enquiries inbox', () => {
  test('sends a free rental enquiry to the listing contact and opens its conversation', async ({ page, browser, request }) => {
    test.setTimeout(90000);
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const [{ database_name: databaseName }] = (await db.raw('SELECT current_database() AS database_name')).rows;
    console.log(`Property enquiry browser test is using database: ${databaseName}`);
    if (!/test/i.test(databaseName)) {
      await db.destroy();
      throw new Error(`Refusing to mutate non-test database "${databaseName}"`);
    }

    const stamp = Date.now();
    let listingId;
    let renterId;
    let contactId;
    let contactContext;

    try {
      const renterResponse = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Enquiry Renter',
          email: `enquiry_renter_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666011',
        },
      });
      expect(renterResponse.ok()).toBeTruthy();
      const renter = await renterResponse.json();
      renterId = renter.user.id;

      const contactResponse = await request.post('/api/auth/register', {
        data: {
          name: 'E2E Enquiry Landlord',
          email: `enquiry_contact_${stamp}@example.com`,
          password: 'Omari9!Falcon2', terms_accepted: true,
          phone: '0700666012',
          role: 'landlord',
        },
      });
      expect(contactResponse.ok()).toBeTruthy();
      const contact = await contactResponse.json();
      contactId = contact.user.id;

      const [{ id }] = await db('listings').insert({
        slug: `property-enquiry-e2e-${stamp}`,
        title: 'E2E Enquiry Rental',
        type: 'rent',
        county: 'Nairobi',
        town: 'Westlands',
        price: 50000,
        agent_id: contactId,
        status: 'live',
      }).returning('id');
      listingId = id;

      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(token => localStorage.setItem('omari_token', token), renter.token);
      await page.goto('/for-rent');
      const card = page.locator(`#g-props .pc[data-pid="${listingId}"]`);
      await expect(card).toContainText('E2E Enquiry Rental');
      await card.getByRole('button', { name: /Enquire/ }).click();
      await expect(page.locator('#m-book-rent')).toHaveClass(/op/);
      await expect(page.locator('#rent-cost')).toHaveCount(0);
      await expect(page.locator('#bkr-submit-btn')).toHaveText('Send Enquiry');
      await page.locator('#bkr-movein').fill('2027-01-15');
      await page.locator('#bkr-dur').selectOption('12');
      await page.locator('#bkr-ph').fill('07001234567');
      await page.locator('#bkr-notes').fill('Could I view this weekend?');
      await page.locator('#bkr-submit-btn').click();
      await expect(page.locator('#toast')).toContainText('My Enquiries');

      expect(await db('property_enquiries').where({ listing_id: listingId }).count('id as count').first())
        .toMatchObject({ count: '1' });
      expect(await db('bookings').where({ listing_id: listingId }).count('id as count').first())
        .toMatchObject({ count: '0' });

      await page.evaluate(() => window.SP('property-enquiries'));
      await page.getByRole('button', { name: 'Sent' }).click();
      await expect(page.locator('#property-enquiry-list')).toContainText('E2E Enquiry Rental');
      await page.getByRole('button', { name: 'Open conversation' }).click();
      await expect(page.locator('#messages')).toHaveClass(/act/);
      await expect(page.locator('#msg-chat')).toContainText('Could I view this weekend?');

      contactContext = await browser.newContext();
      const contactPage = await contactContext.newPage();
      await contactPage.setViewportSize({ width: 390, height: 844 });
      await contactPage.addInitScript(token => localStorage.setItem('omari_token', token), contact.token);
      await contactPage.goto('/');
      await expect.poll(() => contactPage.evaluate(() => window.currentUser?.id)).toBe(contactId);
      await contactPage.evaluate(() => window.SP('property-enquiries'));
      await contactPage.getByRole('button', { name: 'Received' }).click();
      await expect(contactPage.locator('#property-enquiry-list')).toContainText('E2E Enquiry Renter');
      await contactPage.getByRole('button', { name: 'Open conversation' }).click();
      await expect(contactPage.locator('#messages')).toHaveClass(/act/);
      await expect(contactPage.locator('#msg-chat')).toContainText('Could I view this weekend?');
    } finally {
      if (contactContext) await contactContext.close();
      if (listingId) {
        await db('property_enquiries').where({ listing_id: listingId }).delete();
        await db('messages').where({ listing_id: listingId }).delete();
        await db('listings').where({ id: listingId }).delete();
      }
      if (renterId || contactId) {
        const userIds = [renterId, contactId].filter(Boolean);
        await db('notifications').whereIn('user_id', userIds).delete();
        if (contactId) await db('leads').where({ agent_id: contactId }).delete();
        await db('users').whereIn('id', userIds).delete();
      }
      await db.destroy();
    }
  });
});
