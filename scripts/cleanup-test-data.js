#!/usr/bin/env node
// Removes e2e-test-fixture users (every @example.com account -- no real
// person registers with that domain; it's the IANA-reserved documentation
// domain, and every e2e spec in this repo uses it for throwaway users) and
// everything they own across every table that actually references a user,
// agent, property, listing, provider, or tenant id. Verified against the
// real schema and real row counts table by table before this was written --
// nothing here is guessed.
//
// Safe by default: runs the whole deletion inside one transaction and
// ROLLS BACK unless --confirm is passed, so a dry run shows exactly what
// would happen without committing anything.
//
// Deliberately does NOT `import { db } from '../server/db.js'` -- this
// project's standing rule (CLAUDE.md) is that one-off/maintenance scripts
// never import that module, since only tests/setup.js's DATABASE_URL swap
// makes it point at the test database, and a standalone `node` run never
// goes through that swap. This opens its own plain `pg` connection straight
// from DATABASE_URL and prints which database it landed on before touching
// anything.
//
// Usage:
//   node scripts/cleanup-test-data.js            dry run -- prints counts, rolls back
//   node scripts/cleanup-test-data.js --confirm   actually deletes, commits

import pg from 'pg';
import 'dotenv/config';

class CleanupError extends Error {}

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new CleanupError('DATABASE_URL is not set in this shell/environment.');
const CONFIRM = process.argv.includes('--confirm');

async function main() {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();

  const { rows: [{ current_database }] } = await client.query('SELECT current_database()');
  console.log(`[cleanup-test-data] connected to database: ${current_database}`);
  console.log(`[cleanup-test-data] mode: ${CONFIRM ? 'REAL RUN (will commit)' : 'DRY RUN (will roll back)'}`);
  console.log('');

  await client.query('BEGIN');
  try {
    const { rows: testUsers } = await client.query(`SELECT id, email FROM users WHERE email LIKE '%@example.com'`);
    const testUserIds = testUsers.map(u => u.id);
    if (testUserIds.length === 0) {
      console.log('[cleanup-test-data] No @example.com users found -- nothing to do.');
      await client.query('ROLLBACK');
      await client.end();
      return;
    }
    console.log(`[cleanup-test-data] ${testUserIds.length} @example.com users found.`);

    const idsOf = async (sql) => (await client.query(sql, [testUserIds])).rows.map(r => r.id);
    const testProviderIds = await idsOf(`SELECT id FROM service_providers WHERE user_id = ANY($1)`);
    const testListingIds  = await idsOf(`SELECT id FROM listings WHERE agent_id = ANY($1)`);
    const testTenantIds   = await idsOf(`SELECT id FROM tenants WHERE landlord_id = ANY($1)`);
    const testSvcBookingIds = (await client.query(
      `SELECT id FROM service_bookings WHERE customer_id = ANY($1) OR provider_id = ANY($2)`,
      [testUserIds, testProviderIds.length ? testProviderIds : [0]]
    )).rows.map(r => r.id);

    async function del(label, sql, params) {
      const res = await client.query(sql, params);
      console.log(`  ${label.padEnd(40)} ${res.rowCount}`);
    }

    console.log('');
    console.log('Deleting (children before parents):');
    await del('mpesa_transactions (service_bookings)',
      `DELETE FROM mpesa_transactions WHERE source_table = 'service_bookings' AND source_id = ANY($1)`,
      [testSvcBookingIds.length ? testSvcBookingIds : [0]]);
    await del('rent_payments', `DELETE FROM rent_payments WHERE tenant_id = ANY($1) OR landlord_id = ANY($2)`,
      [testTenantIds.length ? testTenantIds : [0], testUserIds]);
    await del('maintenance', `DELETE FROM maintenance WHERE landlord_id = ANY($1) OR listing_id = ANY($2) OR tenant_id = ANY($3)`,
      [testUserIds, testListingIds.length ? testListingIds : [0], testTenantIds.length ? testTenantIds : [0]]);
    await del('tenants', `DELETE FROM tenants WHERE landlord_id = ANY($1)`, [testUserIds]);
    await del('service_bookings', `DELETE FROM service_bookings WHERE customer_id = ANY($1) OR provider_id = ANY($2)`,
      [testUserIds, testProviderIds.length ? testProviderIds : [0]]);
    await del('provider_services', `DELETE FROM provider_services WHERE provider_id = ANY($1)`, [testProviderIds.length ? testProviderIds : [0]]);
    await del('provider_verifications', `DELETE FROM provider_verifications WHERE provider_id = ANY($1) OR submitted_by = ANY($2)`,
      [testProviderIds.length ? testProviderIds : [0], testUserIds]);
    await del('service_providers', `DELETE FROM service_providers WHERE user_id = ANY($1)`, [testUserIds]);
    await del('stays_listings', `DELETE FROM stays_listings WHERE listing_id = ANY($1)`, [testListingIds.length ? testListingIds : [0]]);
    await del('listing_verifications', `DELETE FROM listing_verifications WHERE listing_id = ANY($1) OR submitted_by = ANY($2)`,
      [testListingIds.length ? testListingIds : [0], testUserIds]);
    await del('listings', `DELETE FROM listings WHERE agent_id = ANY($1)`, [testUserIds]);
    await del('properties', `DELETE FROM properties WHERE agent_id = ANY($1)`, [testUserIds]);
    await del('agents', `DELETE FROM agents WHERE user_id = ANY($1)`, [testUserIds]);
    await del('agent_licences', `DELETE FROM agent_licences WHERE agent_id = ANY($1)`, [testUserIds]);
    await del('leads', `DELETE FROM leads WHERE agent_id = ANY($1)`, [testUserIds]);
    await del('viewings', `DELETE FROM viewings WHERE agent_id = ANY($1)`, [testUserIds]);
    await del('commissions', `DELETE FROM commissions WHERE agent_id = ANY($1)`, [testUserIds]);
    await del('saved_properties', `DELETE FROM saved_properties WHERE user_id = ANY($1)`, [testUserIds]);
    await del('recently_viewed', `DELETE FROM recently_viewed WHERE user_id = ANY($1)`, [testUserIds]);
    await del('alerts', `DELETE FROM alerts WHERE user_id = ANY($1)`, [testUserIds]);
    await del('enquiries', `DELETE FROM enquiries WHERE user_id = ANY($1)`, [testUserIds]);
    await del('requests', `DELETE FROM requests WHERE user_id = ANY($1)`, [testUserIds]);
    await del('messages', `DELETE FROM messages WHERE sender_id = ANY($1) OR recipient_id = ANY($2)`, [testUserIds, testUserIds]);
    await del('notifications', `DELETE FROM notifications WHERE user_id = ANY($1)`, [testUserIds]);
    await del('push_subscriptions', `DELETE FROM push_subscriptions WHERE user_id = ANY($1)`, [testUserIds]);
    await del('client_preferences', `DELETE FROM client_preferences WHERE user_id = ANY($1)`, [testUserIds]);
    await del('landlord_notification_preferences', `DELETE FROM landlord_notification_preferences WHERE user_id = ANY($1)`, [testUserIds]);
    await del('landlord_activity', `DELETE FROM landlord_activity WHERE landlord_id = ANY($1)`, [testUserIds]);
    await del('landlord_subscription_charges',
      `DELETE FROM landlord_subscription_charges WHERE subscription_id IN (SELECT id FROM landlord_subscriptions WHERE landlord_id = ANY($1))`,
      [testUserIds]);
    await del('landlord_subscriptions', `DELETE FROM landlord_subscriptions WHERE landlord_id = ANY($1)`, [testUserIds]);
    await del('documents', `DELETE FROM documents WHERE landlord_id = ANY($1) OR tenant_id = ANY($2)`,
      [testUserIds, testTenantIds.length ? testTenantIds : [0]]);
    await del('password_resets', `DELETE FROM password_resets WHERE user_id = ANY($1)`, [testUserIds]);
    await del('admin_audit_log', `DELETE FROM admin_audit_log WHERE admin_id = ANY($1)`, [testUserIds]);
    await del('bookings', `DELETE FROM bookings WHERE user_id = ANY($1)`, [testUserIds]);
    await del('ledger_accounts (owner_type=user)', `DELETE FROM ledger_accounts WHERE owner_type = 'user' AND owner_id = ANY($1)`, [testUserIds]);
    await del('payout_requests', `DELETE FROM payout_requests WHERE requested_by = ANY($1) OR approved_by = ANY($2)`, [testUserIds, testUserIds]);
    await del('users (+ avatar_reports/avatar_events via ON DELETE CASCADE)', `DELETE FROM users WHERE id = ANY($1)`, [testUserIds]);

    console.log('');
    if (CONFIRM) {
      await client.query('COMMIT');
      console.log('[cleanup-test-data] COMMITTED.');
    } else {
      await client.query('ROLLBACK');
      console.log('[cleanup-test-data] DRY RUN -- rolled back, nothing was actually deleted. Re-run with --confirm to commit.');
    }
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err instanceof CleanupError ? `[cleanup-test-data] ${err.message}` : `[cleanup-test-data] unexpected error: ${err.message}`);
  process.exitCode = 1;
});
