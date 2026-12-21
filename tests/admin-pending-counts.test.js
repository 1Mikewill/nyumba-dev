import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { app } from './helpers/app.js';
import { ensureTestSchema, truncateAll, db } from './helpers/db.js';
import { makeAuthedUser } from './helpers/auth.js';
import { applyAdminCounts } from '../src/js/admin-counts.js';

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });
afterEach(() => { vi.unstubAllGlobals(); });

const get = token => request(app).get('/api/admin/pending-counts').set('Authorization', `Bearer ${token}`);

describe('GET /api/admin/pending-counts', () => {
  it('is for admins only', async () => {
    const { token } = await makeAuthedUser({ role: 'agent' });
    expect((await get(token)).status).toBe(403);
  });

  it('is all zeros when nothing is waiting', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const res = await get(token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      listings: 0, properties: 0, avatar_reports: 0, licences: 0, listing_verifications: 0,
      provider_verifications: 0, service_disputes: 0, service_items: 0, agent_ids: 0, inspection_requests: 0, commissions: 0, video_reports: 0, payouts: 0, paybill_payments: 0,
    });
  });

  it('counts only what is waiting, one per reported person, and agrees with the lists', async () => {
    const { token } = await makeAuthedUser({ role: 'admin' });
    const agent = await makeAuthedUser({ role: 'agent' });
    const reporter = await makeAuthedUser({ role: 'buyer' });
    const second = await makeAuthedUser({ role: 'buyer' });

    await db('listings').insert(['pending', 'pending', 'live', 'draft'].map((status, i) => ({
      slug: `count-${i}`, title: 'Home ' + i, type: 'buy', county: 'Nairobi', town: 'CBD',
      price: 1000000, agent_id: agent.user.id, status,
    })));
    await db('avatar_reports').insert([
      { owner_user_id: agent.user.id, reporter_id: reporter.user.id },
      { owner_user_id: agent.user.id, reporter_id: second.user.id },
      { owner_user_id: reporter.user.id, reporter_id: second.user.id, status: 'dismissed' },
    ]);
    const receipt = (n, extra) => ({ shortcode: '600100', receipt_number: 'CNT' + n, amount: 100, ...extra });
    await db('landlord_mpesa_receipts').insert([
      receipt(1, {}),
      receipt(2, { status: 'quarantined_shortcode' }),
      receipt(3, { verification_state: 'verified' }),
    ]);

    const [{ id: stayId }] = await db('listings').where({ slug: 'count-2' }).select('id');
    await db('stay_inspection_requests').insert([
      { host_id: agent.user.id, listing_id: stayId },
      { host_id: agent.user.id, listing_id: stayId, status: 'done' },
    ]);

    const counts = (await get(token)).body;
    expect(counts.inspection_requests).toBe(1);
    expect(counts.listings).toBe(2);
    expect(counts.avatar_reports).toBe(1);
    expect(counts.paybill_payments).toBe(2);

    const auth = { Authorization: `Bearer ${token}` };
    expect((await request(app).get('/api/admin/listings?status=pending').set(auth)).body.total).toBe(counts.listings);
    expect((await request(app).get('/api/admin/avatar-reports').set(auth)).body).toHaveLength(counts.avatar_reports);
  });
});

describe('admin sidebar badges', () => {
  it('hide at zero, show a number otherwise, and add disputes to Service Providers', () => {
    const elements = new Map();
    vi.stubGlobal('document', {
      getElementById: id => {
        if (!elements.has(id)) elements.set(id, { textContent: '', style: {} });
        return elements.get(id);
      },
    });
    applyAdminCounts({ listings: 0, avatar_reports: 3, provider_verifications: 1, service_disputes: 2 });

    expect(elements.get('ad-listing-pending-count').style.display).toBe('none');
    expect(elements.get('ad-avatar-report-count')).toMatchObject({ textContent: 3, style: { display: '' } });
    expect(elements.get('ad-provider-verification-pending-count').textContent).toBe(3);
    expect(elements.get('ad-pending-count').textContent).toBe(0);
    // Closed-group headings add up the badges inside them.
    expect(elements.get('ad-moderation-total')).toMatchObject({ textContent: 6, style: { display: '' } });
    expect(elements.get('ad-finance-total').style.display).toBe('none');
  });
});
