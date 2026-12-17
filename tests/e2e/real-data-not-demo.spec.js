import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { giveAgentId } from './helpers/agent-id.js';

// Three real, live bugs found while investigating why the hero search's
// live-typing dropdown was still fake (raised directly by the user): the
// same hardcoded demo property list (PROPS) it read from also fed the
// Compare feature, the Recently Viewed strip, and (as a dead-end click
// target) the overlay's own suggestions. All three are fixed here with real
// data instead; a much bigger piece of the same system -- the entire Map
// Search page, also built on PROPS -- is a separate, later phase, not this
// pass.
test.describe('Real data instead of the legacy PROPS demo list', () => {
  test('Compare Saved uses real saved properties, not the disconnected legacy wishlist', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Cmp${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });

    const email = `compare_test_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Compare Test', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700999444' },
    }).then(r => r.json());

    const agentEmail = `compare_agent_${Date.now()}@example.com`;
    const agentReg = await request.post('/api/auth/register', {
      data: { name: 'Compare Agent', email: agentEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700999555', role: 'agent' },
    }).then(r => r.json());
    await giveAgentId(agentReg.user.id);
    const listingA = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Villa A`, type: 'buy', county: 'Nairobi', town: 'Karen', price: 30000000, bedrooms: 4, bathrooms: 3 },
    }).then(r => r.json());
    const listingB = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Villa B`, type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 180000, bedrooms: 3, bathrooms: 2 },
    }).then(r => r.json());
    await db('listings').whereIn('id', [listingA.id, listingB.id]).update({ status: 'live' });

    // Real saves, through the real endpoint the heart icon itself calls --
    // not the legacy wishlist the bug was reading from.
    await request.post('/api/saved-properties', {
      headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
      data: { listing_id: listingA.id },
    });
    await request.post('/api/saved-properties', {
      headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json' },
      data: { listing_id: listingB.id },
    });
    await db.destroy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/properties');
    await page.waitForTimeout(300); // lets the toolbar-injection IIFE run

    await page.locator('button:has-text("Compare Saved")').click();
    // The old bug: this always claimed nothing was saved, regardless of real
    // saves, because it read a disconnected legacy counter. The real proof
    // it's fixed is that the compare modal actually opens with real content,
    // not the "save 2 first" bounce.
    await expect(page.locator('#m-compare')).toHaveClass(/op/, { timeout: 10000 });
    await expect(page.locator('#compare-content')).toContainText(`${marker} Villa A`);
    await expect(page.locator('#compare-content')).toContainText(`${marker} Villa B`);
    await expect(page.locator('#compare-content')).toContainText('30,000,000');

    // "View Details" opens the real quick-view, not the old fake modal.
    await page.locator('#compare-content button:has-text("View Details")').first().click();
    await expect(page.locator('#m-real-view')).toHaveClass(/op/, { timeout: 5000 });
  });

  test('Saved Properties page never shows a fabricated entry', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `saved_honest_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Saved Honest Test', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700999666' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/wishlist');
    // Nothing real saved -- must show the honest empty state, not a demo card.
    await expect(page.locator('#wl-emp')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#g-wish')).toBeEmpty();
  });

  test('the search box live-dropdown shows a real suggestion and opens the real listing', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `Overlay${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const agentEmail = `overlay_agent_${Date.now()}@example.com`;
    const agentReg = await request.post('/api/auth/register', {
      data: { name: 'Overlay Agent', email: agentEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700999777', role: 'agent' },
    }).then(r => r.json());
    await giveAgentId(agentReg.user.id);
    const listing = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Garden Flat`, type: 'rent', county: 'Nairobi', town: 'Lavington', price: 95000 },
    }).then(r => r.json());
    await db('listings').where({ id: listing.id }).update({ status: 'live' });
    await db.destroy();

    await page.goto('/');
    // initSearchOverlay() (ui-utility.js) wires its 'input' listener on #hs
    // from a deliberate setTimeout(…, 300) in app.js's boot sequence, not at
    // page render -- filling the box before that timer fires sends the one
    // 'input' event this test triggers into the void, and nothing fires a
    // second one to retry. Real users never hit this (nobody types within
    // 300ms of a page appearing), but an automated fill() can race it either
    // way depending on machine speed, which is exactly what made this test
    // reliable locally and consistently fail in CI. Waiting for the listener
    // to actually be attached removes the race without touching boot order.
    await page.waitForFunction(() => document.getElementById('hs')?.dataset.overlayInit === '1');
    await page.fill('#hs', marker);
    await expect(page.locator('#search-overlay')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#search-overlay')).toContainText(`${marker} Garden Flat`);
    await expect(page.locator('#search-overlay')).toContainText('95,000');

    await page.locator('#search-overlay').getByText(`${marker} Garden Flat`).click();
    await expect(page.locator('#m-real-view')).toHaveClass(/op/, { timeout: 5000 });
    await expect(page.locator('#m-real-view')).toContainText(`${marker} Garden Flat`);
  });

  test('Recently Viewed shows no fake entries after viewing a real listing', async ({ page, request }) => {
    test.setTimeout(60000);
    const marker = `RV${Date.now()}`;
    const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
    const email = `rv_honest_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'RV Honest Test', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700999888' },
    }).then(r => r.json());
    const agentEmail = `rv_agent_${Date.now()}@example.com`;
    const agentReg = await request.post('/api/auth/register', {
      data: { name: 'RV Agent', email: agentEmail, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700999222', role: 'agent' },
    }).then(r => r.json());
    await giveAgentId(agentReg.user.id);
    const listing = await request.post('/api/listings', {
      headers: { Authorization: `Bearer ${agentReg.token}` },
      data: { title: `${marker} Riverside House`, type: 'buy', county: 'Nairobi', town: 'Riverside', price: 55000000 },
    }).then(r => r.json());
    await db('listings').where({ id: listing.id }).update({ status: 'live' });
    await db.destroy();

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/');
    await page.evaluate(id => window.showRealListingQuickView && window.showRealListingQuickView(id), listing.id);
    await expect(page.locator('#m-real-view')).toHaveClass(/op/, { timeout: 10000 });
    await page.locator('#m-real-view .mx').click();

    await page.goto('/');
    await expect(page.locator('#home .rv-section .rv-chip')).toContainText(`${marker} Riverside House`, { timeout: 10000 });
    // Exactly one real chip -- no padding entries alongside it.
    await expect(page.locator('#home .rv-section .rv-chip')).toHaveCount(1);
  });
});
