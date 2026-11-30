#!/usr/bin/env node
// One-time migration for WI-13's Property Alerts retirement. Every alert
// that was actually still matching (active, not paused) becomes a real,
// equivalent Property Request, so nobody's existing search silently stops
// working just because the standalone Alerts page is gone.
//
// A paused or deactivated alert is deliberately NOT migrated -- the owner
// already turned its matching off themselves, and requests.status has no
// "paused" equivalent (it is only ever 'open' today), so reviving it as an
// open request would override a choice the user actually made. Those rows
// are left untouched in the (now otherwise-unused) alerts table.
//
// `migrateAlertsToRequests(db, { commit })` is the testable core -- a
// vitest test imports this directly, which is safe because tests/setup.js
// has already swapped DATABASE_URL to the test database before this
// file's own imports resolve. The CLI block below, which actually touches
// a real database, only runs when this file is executed directly with
// `node scripts/migrate-alerts-to-requests.js`.

export async function migrateAlertsToRequests(db, { commit = false } = {}) {
  const alerts = await db('alerts as a')
    .join('users as u', 'a.user_id', 'u.id')
    .where('a.active', true)
    .where(function () { this.where('a.paused', false).orWhereNull('a.paused'); })
    .select('a.id', 'a.user_id', 'a.name', 'a.transaction_type', 'a.property_type',
      'a.min_bedrooms', 'a.min_price', 'a.max_price', 'a.location',
      'u.name as owner_name', 'u.phone as owner_phone');

  const migrated = [];
  const skipped = [];
  for (const alert of alerts) {
    if (!alert.owner_phone) {
      // requests.contact_phone is NOT NULL -- an alert's owner may never
      // have given a phone number (alerts never required one), so this
      // one genuinely cannot become a request without inventing data.
      skipped.push({ alertId: alert.id, reason: 'no phone on file' });
      continue;
    }
    const requestRow = {
      user_id: alert.user_id,
      req_type: alert.transaction_type,
      property_type: alert.property_type,
      min_bedrooms: alert.min_bedrooms,
      budget_min: alert.min_price,
      budget_max: alert.max_price,
      location: alert.location,
      contact_name: alert.owner_name || 'OMARI user',
      contact_phone: alert.owner_phone,
      notes: `Migrated from a saved alert named "${alert.name}" when Property Alerts was retired.`,
      status: 'open',
    };
    if (commit) {
      const [{ id }] = await db('requests').insert(requestRow).returning('id');
      migrated.push({ alertId: alert.id, requestId: id });
    } else {
      migrated.push({ alertId: alert.id, requestId: null });
    }
  }
  return { migrated, skipped, totalAlertsConsidered: alerts.length };
}

const isMainModule = process.argv[1] && import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}`;
if (isMainModule) {
  const { db } = await import('../server/db.js');
  const [{ current_database: dbName }] = await db.raw('select current_database()').then(r => r.rows);
  console.log(`[migrate-alerts-to-requests] Connected to database: ${dbName}`);

  const commit = process.env.CONFIRM_MIGRATION === 'yes';
  console.log(commit ? '[migrate-alerts-to-requests] CONFIRM_MIGRATION=yes -- this WILL write new rows.' : '[migrate-alerts-to-requests] Dry run (set CONFIRM_MIGRATION=yes to actually write).');

  const result = await migrateAlertsToRequests(db, { commit });
  console.log(`[migrate-alerts-to-requests] ${commit ? 'Migrated' : 'Would migrate'} ${result.migrated.length} of ${result.totalAlertsConsidered} active, non-paused alert(s).`);
  for (const row of result.migrated) console.log(`  - alert ${row.alertId} -> request ${row.requestId ?? '(dry run)'}`);
  if (result.skipped.length) {
    console.log(`[migrate-alerts-to-requests] Skipped ${result.skipped.length} (no phone on file):`);
    for (const row of result.skipped) console.log(`  - alert ${row.alertId}: ${row.reason}`);
  }
  await db.destroy();
}
