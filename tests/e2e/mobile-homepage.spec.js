import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';
import { giveAgentId } from './helpers/agent-id.js';

// The phone homepage and what hangs off it: swiping cards, the bottom bar,
// property tours, sharing and rating agents, and the Account page. Photos are
// files that ship in public/, so nothing here needs an outside service.

test.use({ viewport: { width: 390, height: 844 } });

const stamp = () => `${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
async function withDb(fn) {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  try { return await fn(db); } finally { await db.destroy(); }
}
async function register(request, role, name) {
  const res = await request.post('/api/auth/register', {
    data: { name, email: `mh_${role}_${stamp()}@example.com`, password: 'Omari9!Falcon2', phone: '0700222444', role, terms_accepted: true },
  });
  expect(res.ok()).toBeTruthy();
  return res.json();
}
async function signIn(page, reg) {
  await page.goto('/');
  await page.evaluate(t => localStorage.setItem('omari_token', t), reg.token);
  await page.goto('/');
  await page.waitForFunction(() => !!window.currentUser);
}
const listing = (agent, extra) => withDb(async db => (await db('listings').insert({
  slug: `mh-${stamp()}`, title: 'Tour Test Home', type: 'rent', county: 'Nairobi', town: `Mh${Date.now()}`, price: 40000,
  agent_id: agent.user.id, status: 'live', cover_photo: '/persona-buyer.jpg', photos: JSON.stringify(['/persona-buyer.jpg']), ...extra,
}).returning('*'))[0]);
const TOUR = JSON.stringify([
  { stop: 'gate', label: 'Gate', url: '/category-rent.jpg' },
  { stop: 'living', label: 'Table room', url: '/category-stay.jpg' },
  { stop: 'extra-1', label: 'Kitchen', url: '/category-buy.jpg' },
]);

test('listings swipe with a count and arrows, and the page itself never scrolls sideways', async ({ page, request }) => {
  const agent = await register(request, 'agent', 'Swipe Agent');
  const town = `Sw${Date.now()}`;
  for (const n of [1, 2, 3]) await listing(agent, { title: `Swipe ${n}`, town });
  await page.goto('/');
  await page.locator('#hs-tabs').getByRole('button', { name: 'Rent' }).click();
  await page.fill('#hs', town);
  await expect(page.locator('#hs-go')).toHaveText('Show 3 rentals');
  await page.locator('#hs-go').click();
  await expect(page.locator('#g-home .pc')).toHaveCount(3);
  const count = page.locator('#g-home-nav .swipe-count');
  await expect(count).toHaveText('1 of 3');
  await page.getByRole('button', { name: 'Next listing' }).click();
  await expect(count).toHaveText('2 of 3');
  await page.locator('#g-home').evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await expect(count).toHaveText('3 of 3');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  // The original card, with buttons big enough to tap.
  const buttons = page.locator('#g-home .pc').first().locator('.pf-btns > :not(template)');
  await expect(buttons).toHaveText(['Contact ▾', 'Enquire', 'View']);
  const boxes = await Promise.all((await buttons.all()).map(b => b.boundingBox()));
  for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(44);
  expect(new Set(boxes.map(b => Math.round(b.y))).size).toBe(1); // one row of buttons
  const card = await page.locator('#g-home .pc').first().boundingBox();
  expect(card.width).toBeGreaterThan(330); // broad: nearly the full 390px

  // Contact opens both ways to reach the lister, on screen, and closes again.
  const contact = buttons.first();
  const menu = page.locator('.pcontact-menu');
  await contact.click();
  await expect(menu.locator('> *')).toHaveText(['Message', 'WhatsApp']);
  await expect(menu.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/254700222444\?text=/);
  const box = await menu.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('#bnav').boundingBox()).y);
  await expect(page.locator('#m-real-view')).toBeHidden(); // the listing didn't open behind it
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(contact).toBeFocused();
  await contact.click();
  await page.locator('#g-home-title').click();
  await expect(menu).toHaveCount(0);
  await contact.click();
  await page.locator('#g-home').evaluate(el => { el.scrollLeft = el.scrollWidth; }); // swiped away
  await expect(menu).toHaveCount(0);
});

test('a listing with a tour opens it stop by stop; one without shows its photo and no tour button', async ({ page, request }) => {
  const agent = await register(request, 'agent', 'Walk Agent');
  const town = `Tr${Date.now()}`;
  const toured = await listing(agent, { town, title: 'Toured', tour_photos: TOUR });
  const plain = await listing(agent, { town, title: 'Plain' });
  await page.goto('/');
  await page.locator('#hs-tabs').getByRole('button', { name: 'Rent' }).click();
  await page.fill('#hs', town);
  const plainCard = page.locator(`#g-home .pc[data-pid="${plain.id}"]`);
  await expect(plainCard.locator('.pi img')).toHaveAttribute('src', '/persona-buyer.jpg');
  await expect(plainCard.locator('.ptour')).toHaveCount(0);
  await expect(plainCard).not.toContainText(/tour|not added/i);

  await page.locator(`#g-home .pc[data-pid="${toured.id}"]`).getByRole('button', { name: 'Property tour' }).click();
  const tour = page.locator('#m-tour');
  await expect(tour.locator('.tour-name')).toHaveText('Gate1 of 3');
  await tour.getByRole('button', { name: 'Next: Table room' }).click();
  await expect(tour.locator('.tour-photo img')).toHaveAttribute('src', '/category-stay.jpg');
  await tour.locator('.tour-stops').getByRole('button', { name: 'Kitchen' }).click();
  await expect(tour.locator('.tour-name')).toHaveText('Kitchen3 of 3');
  await tour.getByRole('button', { name: 'Finish' }).click();
  await expect(tour).toBeHidden();
  await expect(page.locator('#m-real-view')).toBeHidden(); // opening the tour didn't also open the listing
});

test('a lister adds tour photos in any order and can skip the rest', async ({ page, request }) => {
  const landlord = await register(request, 'landlord', 'Tour Landlord');
  const row = await listing(landlord, {});
  // The upload itself is covered in tests/listing-filters-and-tours.test.js.
  let saved = [];
  await page.route(`**/api/listings/${row.id}/tour/*`, route => {
    const stop = route.request().url().split('/').pop();
    saved = route.request().method() === 'DELETE' ? saved.filter(p => p.stop !== stop) : [...saved, { stop, label: stop, url: '/category-rent.jpg' }];
    return route.fulfill({ json: { tour_photos: saved } });
  });
  await signIn(page, landlord);
  await page.locator('#bnav').getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: /Property tours/ }).click();
  await page.locator('#tour-pick').getByRole('button', { name: /Tour Test Home/ }).click();
  const form = page.locator('#m-tour-edit');
  await expect(form.locator('.tour-row strong')).toHaveText(['1. Gate or front door', '2. Table room', '3. Dining room', '4. Bathroom', '5. Bedroom']);
  await expect(form.getByRole('button', { name: 'Skip for now' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Preview tour' })).toBeDisabled();
  await form.locator('[data-file="living"]').setInputFiles('public/category-rent.jpg');
  await expect(form.locator('.tour-count')).toHaveText('1 of 5 photos added');
  await form.getByRole('button', { name: 'Preview tour' }).click();
  await expect(page.locator('#m-tour .tour-name')).toHaveText('Table room1 of 1');
  await page.locator('#m-tour').getByRole('button', { name: 'Close tour' }).click();
  await form.getByRole('button', { name: /Remove photo/ }).click();
  await expect(form.locator('.tour-count')).toHaveText('0 of 5 photos added');
  await form.getByRole('button', { name: 'Skip for now' }).click();
  await expect(form).toBeHidden();
});

test('the bottom bar moves between pages, shows unread messages and hides behind a dashboard', async ({ page, request }) => {
  await page.goto('/');
  const bar = page.locator('#bnav');
  await expect(bar.getByRole('button')).toHaveText(['Home', 'Map', 'Saved', 'Messages', 'Account']);
  // The assistant floats just above the bar.
  const ask = page.getByRole('button', { name: /^Ask OMARI/ });
  const askBox = await ask.boundingBox();
  expect(askBox.y + askBox.height).toBeLessThan((await bar.boundingBox()).y);
  await bar.getByRole('button', { name: 'Saved' }).click();
  await expect(page.locator('#wishlist')).toHaveClass(/act/);
  await expect(bar.locator('[aria-current]')).toHaveText('Saved');
  await bar.getByRole('button', { name: 'Account' }).click();
  await expect(page.locator('#signin')).toHaveClass(/act/);

  await ask.click();
  await expect(page.locator('#m-ai')).toBeVisible();

  const agent = await register(request, 'agent', 'Bar Agent');
  const buyer = await register(request, 'buyer', 'Bar Buyer');
  await withDb(db => db('messages').insert({ sender_id: buyer.user.id, recipient_id: agent.user.id, body: 'Hello' }));
  await signIn(page, agent);
  await expect(page.locator('#bnav-messages-badge')).toHaveText('1');
  await bar.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: /My dashboard/ }).click();
  await expect(page.locator('#agent-dashboard')).toHaveClass(/act/);
  await expect(bar).toBeHidden();
  // It floats over the dashboard too, and opens there.
  await ask.click();
  await expect(page.locator('#m-ai')).toBeVisible();
});

test('Account shows only the tools for that person', async ({ page, request }) => {
  for (const [role, has, hasNot] of [
    ['agent', ['Agent dashboard', 'Edit my agent card', 'Property tours', 'List a property'], ['Landlord tools', 'Host tools', 'Provider tools']],
    ['landlord', ['Landlord tools', 'Property tours'], ['Edit my agent card', 'Host tools']],
    ['buyer', ['My enquiries', 'My bookings'], ['Property tours', 'List a property', 'Landlord tools']],
  ]) {
    await signIn(page, await register(request, role, `Acct ${role}`));
    await page.locator('#bnav').getByRole('button', { name: 'Account' }).click();
    const box = page.locator('#my-account');
    for (const t of ['My dashboard', 'Profile and security', 'Appearance', 'Sign out', ...has]) await expect(box.getByText(t, { exact: true })).toBeVisible();
    for (const t of hasNot) await expect(box.getByText(t, { exact: true })).toHaveCount(0);
  }
  // A refresh on the page keeps it.
  await page.reload();
  await expect(page.locator('#my-account')).toContainText('Acct buyer');
});

test('an agent enters sales, shares the card, and only a real client can rate it', async ({ page, request, browser }) => {
  test.setTimeout(60000);
  const name = `Card Agent ${stamp()}`;
  const agent = await register(request, 'agent', name);
  const client = await register(request, 'buyer', 'Card Client');
  const agentId = await withDb(async db => {
    await db('agents').where({ user_id: agent.user.id }).update({ verified: true });
    return (await db('agents').where({ user_id: agent.user.id }).first()).id;
  });
  await signIn(page, agent);
  await page.locator('#bnav').getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: /Edit my agent card/ }).click();
  const editor = page.locator('#m-agent-edit');
  await expect(editor.locator('#agent-preview')).toContainText('Sales not added yet');
  await expect(editor.locator('#agent-preview')).toContainText('New, no ratings yet');
  await editor.getByLabel('Properties sold').fill('12');
  await expect(editor.locator('#agent-preview')).toContainText('12 properties sold, reported by agent');
  await editor.getByRole('button', { name: 'Save card' }).click();
  await expect(page.locator('#toast')).toHaveText('Card saved ✓');
  await expect(editor.getByRole('link', { name: 'Ask on WhatsApp' })).toHaveAttribute('href', new RegExp(encodeURIComponent(`/agent/${agentId}?rate=1`)));

  // Anyone can open the shared link, signed out.
  const guest = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await guest.goto(`/agent/${agentId}?rate=1`);
  const card = guest.locator('#m-agent-page');
  await expect(card).toContainText(name);
  await expect(card).toContainText('12 properties sold, reported by agent');
  await expect(card.getByRole('button', { name: /Tour/ })).toHaveCount(0);
  await card.getByRole('button', { name: new RegExp(`Share ${name}`) }).click();
  await expect(guest.locator('#m-agent-share .share-url')).toHaveText(new RegExp(`/agent/${agentId}$`));
  await expect(guest.locator('#m-agent-share').getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=/);
  await guest.locator('#m-agent-share').getByRole('button', { name: 'Close' }).click();

  // Signing in to rate comes straight back to the agent.
  await card.getByRole('button', { name: 'Sign in to rate' }).click();
  await guest.locator('#si-email').fill(client.user.email);
  await guest.locator('#si-password').fill('Omari9!Falcon2');
  await guest.locator('#signin').getByRole('button', { name: /^Sign In/ }).click();
  await expect(card).toContainText('Message this agent on OMARI first');

  await withDb(db => db('messages').insert([
    { sender_id: client.user.id, recipient_id: agent.user.id, body: 'Hi' }, { sender_id: agent.user.id, recipient_id: client.user.id, body: 'Hello' },
  ]));
  await guest.goto(`/agent/${agentId}?rate=1`);
  await card.getByRole('button', { name: '4 stars' }).click();
  await expect(card).toContainText('4.0 from 1 client');
  await guest.close();
});

test('adding a stay asks how many it sleeps, then offers a tour', async ({ page, request }) => {
  const host = await register(request, 'host', 'Tour Host');
  await giveAgentId(host.user.id);
  await signIn(page, host);
  await page.evaluate(() => { window.SP('list-property'); window.openAddBuildingModal(); });
  const form = page.locator('#m-add-building');
  await expect(form).toBeVisible();
  await form.locator('#ab-title').fill('Guest Limit Stay');
  await page.locator('#ab-county').evaluate(el => { el.value = 'Kilifi'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await form.locator('#ab-town').fill('Watamu');
  await form.locator('#ab-addunit-btn').click();
  await form.getByPlaceholder('e.g. 12000').fill('7000');
  await form.getByPlaceholder('e.g. 4', { exact: true }).fill('6');
  await page.locator('#ab-submit-btn').click();
  const prompt = page.locator('#tour-prompt');
  await expect(prompt).toContainText('Add a property tour?');
  const row = await withDb(db => db('listings').where({ agent_id: host.user.id }).first());
  expect(row.max_guests).toBe(6);
  await prompt.getByRole('button', { name: 'Add photos' }).click();
  await expect(page.locator('#m-tour-edit')).toContainText('Guest Limit Stay');
});
