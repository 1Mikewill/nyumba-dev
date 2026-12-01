import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { migrateAlertsToRequests } from '../scripts/migrate-alerts-to-requests.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';

// WI-13 -- this imports the migration script's own exported function
// directly, which is safe against the test database: tests/setup.js
// already swapped DATABASE_URL to TEST_DATABASE_URL before this file's own
// imports resolved, same as every other test. The script's CLI entry
// point (which touches whatever database DATABASE_URL really points to)
// only runs when the file is executed directly with `node`, never here --
// see the file's own isMainModule guard.

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

async function makeAlert(userId, overrides = {}) {
  const [{ id }] = await db('alerts').insert({
    user_id: userId, name: 'My Alert', transaction_type: 'buy',
    active: true, paused: false, notify_via: JSON.stringify(['email']), ...overrides,
  }).returning('id');
  return id;
}

describe('migrateAlertsToRequests', () => {
  it('migrates an active, non-paused alert into an equivalent open request (dry run makes no change)', async () => {
    const user = await makeAuthedUser({ role: 'buyer', phone: '0711222333' });
    await makeAlert(user.user.id, { location: 'Nairobi', min_price: 1000000, max_price: 5000000, min_bedrooms: 2 });

    const dryRun = await migrateAlertsToRequests(db, { commit: false });
    expect(dryRun.migrated.length).toBe(1);
    expect(await db('requests').count('id as n').first()).toMatchObject({ n: '0' });

    const real = await migrateAlertsToRequests(db, { commit: true });
    expect(real.migrated.length).toBe(1);
    const row = await db('requests').where({ id: real.migrated[0].requestId }).first();
    expect(row).toBeTruthy();
    expect(row.user_id).toBe(user.user.id);
    expect(row.req_type).toBe('buy');
    expect(Number(row.budget_min)).toBe(1000000);
    expect(Number(row.budget_max)).toBe(5000000);
    expect(row.min_bedrooms).toBe(2);
    expect(row.location).toBe('Nairobi');
    expect(row.contact_phone).toBe('0711222333');
    expect(row.status).toBe('open');
    expect(row.notes).toContain('My Alert');
  });

  it('does not migrate a paused alert', async () => {
    const user = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(user.user.id, { paused: true });

    const result = await migrateAlertsToRequests(db, { commit: true });
    expect(result.migrated.length).toBe(0);
    expect(await db('requests').count('id as n').first()).toMatchObject({ n: '0' });
  });

  it('does not migrate a deactivated alert', async () => {
    const user = await makeAuthedUser({ role: 'buyer' });
    await makeAlert(user.user.id, { active: false });

    const result = await migrateAlertsToRequests(db, { commit: true });
    expect(result.migrated.length).toBe(0);
  });

  it('skips, rather than invents data for, an alert whose owner has no phone on file', async () => {
    const user = await makeAuthedUser({ role: 'buyer' });
    await db('users').where({ id: user.user.id }).update({ phone: null });
    await makeAlert(user.user.id);

    const result = await migrateAlertsToRequests(db, { commit: true });
    expect(result.migrated.length).toBe(0);
    expect(result.skipped).toEqual([{ alertId: expect.any(Number), reason: 'no phone on file' }]);
    expect(await db('requests').count('id as n').first()).toMatchObject({ n: '0' });
  });
});
