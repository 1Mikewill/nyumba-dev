import 'dotenv/config';
import { test, expect } from '@playwright/test';
import knex from 'knex';

// Two previously-open QA findings, each fixed and verified here against the
// real running app: a role-gate race on a hard refresh of List a Property,
// and Map Search's dead action button. (A third, a duplicate photo-upload
// listener bug, protected a form that no longer exists -- see the comment
// below where that test used to be.)

test('an agent hard-navigating directly to List a Property sees the real form, not the permission gate', async ({ page, request }) => {
  test.setTimeout(60000);
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  const email = `qa_fix_agent_${Date.now()}@example.com`;
  const reg = await request.post('/api/auth/register', {
    data: { name: 'QA Fix Agent', email, password: 'Omari9!Falcon2', phone: '0700333222', role: 'agent' },
  }).then(r => r.json());

  await page.goto('/');
  await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
  // A direct navigation, not an in-app link click -- this is exactly the hard
  // refresh / deep-link scenario the original bug only affected.
  await page.goto('/list-property');

  await expect(page.locator('#lp-form-wrap')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#lp-role-gate')).toBeHidden();

  await db('users').where({ id: reg.user.id }).delete();
  await db.destroy();
});

// The duplicate-photo-listener test that used to live here is gone, not
// just updated: it protected initPhotoUpload()'s re-wiring guard on the old
// "+ Add to OMARI" form's own drag-and-drop uploader
// (#photo-input/#photo-drop-zone/#photo-preview/#photo-count). That form, and
// that uploader, were deleted outright when "Add a Building" was made a full
// replacement for it (single unit type = a plain standalone listing, no
// building wrapper) -- see submitBuilding()/abHandlePhotos() in app.js. The
// Add a Building modal's own per-unit photo picker (abRenderUnitTypes()) is
// a plain re-rendered <input type="file">, not a persistent drag-zone with
// its own listener-stacking risk, so there's no equivalent bug surface left
// to test here.

test('Map Search\'s primary action button opens the real booking/enquiry flow for a real listing', async ({ page }) => {
  test.setTimeout(30000);
  await page.goto('/map-search');
  // Map Search now renders from real, geocoded listings (loadMapListings(),
  // GET /api/listings) rather than the old hardcoded PROPS/PROP_COORDS demo
  // set -- but in normal page flow that fetch, like the panel render itself,
  // only happens from inside initOmariMap()'s callback, which only fires
  // once Google's real Maps JS API script has finished loading over the
  // network. That's an external, third-party dependency this test was never
  // actually about (its own name is about the button's dispatch, not
  // Google's script availability or LocationIQ's), and it's not just slow in
  // a CI environment -- a real run here once waited the full 60s budget and
  // never got a single card, consistent with GitHub Actions' shared runner
  // IPs hitting some restriction on the Maps API key, not ordinary cold-start
  // latency. Seeding MAP_LISTINGS/REAL_PROPERTIES_CACHE directly and calling
  // renderMapPanel() sidesteps that real network dependency (and the
  // LocationIQ one) entirely, testing exactly what this test is meant to
  // test regardless of whether either service is reachable in whatever
  // environment this runs in.
  await page.evaluate(() => {
    const row = { id: 999001, type: 'buy', title: 'Test Villa', price: 15000000, lat: -1.29, lng: 36.82, town: 'Karen', county: 'Nairobi' };
    window.REAL_PROPERTIES_CACHE[row.id] = row;
    // Clears whatever loadMapListings() already fetched from the real
    // GET /api/listings before this ran -- the dev/CI database can genuinely
    // have other live, geocoded listings in it (this suite's own earlier
    // tests create plenty), and .first() below needs to mean this seeded
    // row, not whichever real one happens to sort first.
    window.MAP_LISTINGS.length = 0;
    window.MAP_LISTINGS.push(row);
    window.renderMapPanel('all');
  });

  const card = page.locator('#map-list .map-panel-card').first();
  await expect(card).toBeVisible({ timeout: 10000 });
  await expect(card).toContainText('Test Villa');
  const primaryBtn = card.locator('button').first();
  await primaryBtn.click();

  // Not signed in -- OBuy() (the real handler mapPanelAction now dispatches
  // straight to) should refuse and redirect to sign-in. That's proof the
  // button reaches the real booking flow instead of doing nothing: T()
  // renders its toast into #toast-container (or similar), so this asserts on
  // the actual message text rather than a specific container selector.
  await expect(page.getByText('Please sign in to schedule a viewing', { exact: false })).toBeVisible({ timeout: 5000 });
});
