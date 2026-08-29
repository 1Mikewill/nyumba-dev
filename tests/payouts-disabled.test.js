import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

// Deliberately does NOT set PAYOUTS_ENABLED -- this proves the real shipped
// default (unset) keeps the entire payout path inert, mirroring every other
// "safe default, configure later" flag in this codebase.
const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { postLedgerTransaction } = await import('../server/ledger.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

describe('payouts with PAYOUTS_ENABLED unset (the real default)', () => {
  it('refuses to create a payout even for a fully-funded user', async () => {
    const { user, token } = await makeAuthedUser();
    await postLedgerTransaction(db, {
      type: 'commission', sourceTable: 'test_seed', sourceId: 1, amount: 5000,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: 5000 },
        { ownerType: 'user', ownerId: user.id, direction: 'credit', amount: 5000 },
      ],
    });

    const res = await request(app).post('/api/payouts').set('Authorization', `Bearer ${token}`).send({ amount: 2000 });
    expect(res.status).toBe(503);

    const account = await db('ledger_accounts').where({ owner_type: 'user', owner_id: user.id }).first();
    expect(Number(account.available_balance)).toBe(5000); // untouched
    expect(await db('payout_requests')).toHaveLength(0);
  });

  it('still lets a user check their own balance', async () => {
    const { token } = await makeAuthedUser();
    const res = await request(app).get('/api/payouts/balance').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });
});
