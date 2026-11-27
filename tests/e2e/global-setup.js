// Every spec in this directory already does this; global-setup.js was the one
// file that didn't, so DATABASE_URL was undefined here on a local run (where
// it lives in .env rather than the real environment) and setup died with
// "Unable to acquire a connection" before any spec ran. dotenv does not
// override variables that are already set, so CI -- which passes a real
// DATABASE_URL in the environment -- is unaffected.
import 'dotenv/config';
import knex from 'knex';

// CI's Playwright run points the real dev server at the same fresh,
// schema-only omari_test database Vitest uses (see .github/workflows/ci.yml's
// DATABASE_URL) -- unlike a human's local dev database, which accumulates
// real listings from ordinary manual testing over time, this starts with
// zero rows. A handful of specs (save-property.spec.js, and indirectly
// anything that browses /for-sale or /for-rent) silently assumed *some*
// live listing already exists, which was never true on a genuinely fresh
// database -- this just never surfaced until CI actually got far enough to
// run the Playwright suite at all. One real, live, minimal listing is
// inserted directly (bypassing signup/admin-approval, since that flow is
// covered by its own tests elsewhere) so those specs have something real to
// find regardless of execution order.
export default async function globalSetup() {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  try {
    const [{ database_name: databaseName }] = (await db.raw('SELECT current_database() AS database_name')).rows;
    console.log(`Playwright global setup is using database: ${databaseName}`);
    if (!/test/i.test(databaseName)) {
      throw new Error(`Refusing to seed non-test database "${databaseName}"`);
    }
    // Matches on type: 'buy' specifically, not just any live listing -- a
    // live 'stay' or 'rent' row left behind by an unrelated spec (this test
    // DB is shared across every Playwright run in a session, and nothing
    // truncates it between invocations the way vitest's beforeEach does)
    // would otherwise satisfy this check and silently skip seeding the one
    // thing /for-sale-browsing specs actually need to find.
    const existing = await db('listings').where({ status: 'live', type: 'buy' }).first();
    if (existing) return; // already seeded (e.g. a human's local dev DB) -- don't add a second one

    const [{ id: agentId }] = await db('users').insert({
      name: 'E2E Seed Agent', email: `e2e_seed_agent_${Date.now()}@example.com`,
      phone: '0700111222', password_hash: '$2a$04$SZMY8sr0qi1z19m1AfR0Mu1X63P2xbVJVp.wWpFX43vrzC1Oruyge', role: 'agent',
    }).returning('id');

    await db('listings').insert({
      slug: 'e2e-seed-listing-' + Date.now(), title: 'E2E Seed Listing - Kilimani',
      type: 'buy', property_type: 'Apartment', county: 'Nairobi', town: 'Kilimani',
      price: 8500000, price_unit: 'KES', bedrooms: 2, bathrooms: 2, size: '95 m²',
      description: 'Seeded once by tests/e2e/global-setup.js so specs that browse the public listings grid have real data to find on a fresh database.',
      features: JSON.stringify(['Backup Water', 'Generator']),
      agent_id: agentId, status: 'live', featured: false,
    });
  } finally {
    await db.destroy();
  }
}
