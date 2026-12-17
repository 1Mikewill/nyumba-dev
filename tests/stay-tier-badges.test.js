import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { stayTierBadgeHtml, stayTierOf, stayTierRank, normalizeStayTier, stayTierMessage } = await import('../shared/stay-tiers.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

// Stay badges (owner request 2026-12-17): Listed (no badge), Verified (OMARI
// inspected it) and Select (OMARI's top stays, shown first and featured).
async function setup() {
  const host = await makeAuthedUser({ role: 'host', name: 'Wanjiku Host' });
  const admin = await makeAuthedUser({ role: 'admin' });
  const stay = (title, extra = {}) => db('listings')
    .insert({ title, type: 'stay', county: 'Nakuru', town: 'Naivasha', price: 6000, nightly_rate: 6000, agent_id: host.user.id, status: 'live', ...extra })
    .returning('id').then(r => r[0].id);
  const cabin = await stay('Lake Cabin');
  const [{ id: rentId }] = await db('listings').insert({ title: 'Flat', type: 'rent', county: 'Nairobi', town: 'Kilimani', price: 50000, agent_id: host.user.id, status: 'live' }).returning('id');
  return { host, admin, stay, cabin, rentId };
}
const inspected = listingId => db('stay_inspection_requests').insert({ host_id: db('listings').where({ id: listingId }).select('agent_id'), listing_id: listingId, status: 'done' }).returning('id').then(r => r[0].id);
const setTier = (who, id, tier) => request(app).patch(`/api/admin/stays/${id}/tier`).set('Authorization', `Bearer ${who.token}`).send({ tier });

describe('the badge rules', () => {
  it('every stay starts Listed, and only stays have a tier', async () => {
    const { cabin, rentId } = await setup();
    expect((await db('listings').where({ id: cabin }).first()).stay_tier).toBe('listed');
    expect(stayTierOf({ type: 'stay', stay_tier: 'select' })).toBe('select');
    expect(stayTierOf({ type: 'rent', stay_tier: 'select' })).toBe(null);
    expect(normalizeStayTier('gold')).toBe('listed');
    expect(stayTierRank('select')).toBeGreaterThan(stayTierRank('verified'));
    expect(rentId).toBeTruthy();
  });

  it('a card shows Verified or Select, and nothing for Listed', () => {
    expect(stayTierBadgeHtml({ type: 'stay', stay_tier: 'listed' })).toBe('');
    expect(stayTierBadgeHtml({ type: 'rent', stay_tier: 'verified' })).toBe('');
    expect(stayTierBadgeHtml({ type: 'stay', stay_tier: 'verified' })).toContain('stay-tier-verified');
    expect(stayTierBadgeHtml({ type: 'stay', stay_tier: 'verified' })).toContain('✓ OMARI Verified');
    expect(stayTierBadgeHtml({ type: 'stay', stay_tier: 'select' })).toContain('★ OMARI Select');
  });
});

describe('an admin awarding a badge', () => {
  it('needs a finished inspection before Verified or Select', async () => {
    const { admin, cabin } = await setup();
    const res = await setTier(admin, cabin, 'verified');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Inspect this stay first: a badge needs a finished OMARI inspection.');
    expect((await db('listings').where({ id: cabin }).first()).stay_tier).toBe('listed');
  });

  it('sets the tier, logs it, and tells the host', async () => {
    const { admin, host, cabin } = await setup();
    await inspected(cabin);
    const res = await setTier(admin, cabin, 'select');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'Stay is now OMARI Select', tier: 'select' });
    expect((await db('listings').where({ id: cabin }).first()).stay_tier).toBe('select');
    const notes = await db('notifications').where({ user_id: host.user.id, type: 'stay_tier' });
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe(stayTierMessage('select', 'Lake Cabin'));
    const log = await db('admin_audit_log').where({ action: 'listing.stay_tier', target_id: cabin }).first();
    expect(log).toBeTruthy();
  });

  it('refuses a non-stay, an unknown tier, a missing stay and a non-admin', async () => {
    const { admin, host, cabin, rentId } = await setup();
    expect((await setTier(admin, rentId, 'listed')).status).toBe(400);
    expect((await setTier(admin, cabin, 'gold')).status).toBe(400);
    expect((await setTier(admin, 999999, 'listed')).status).toBe(404);
    expect((await setTier(host, cabin, 'listed')).status).toBe(403);
  });

  it('drops the badge when the only finished inspection is moved back', async () => {
    const { admin, cabin } = await setup();
    const requestId = await inspected(cabin);
    await setTier(admin, cabin, 'verified');
    const res = await request(app).patch(`/api/admin/inspection-requests/${requestId}`).set('Authorization', `Bearer ${admin.token}`).send({ status: 'pending' });
    expect(res.status).toBe(200);
    expect((await db('listings').where({ id: cabin }).first()).stay_tier).toBe('listed');
  });

  it('shows each inspected stay’s badge in the admin queue', async () => {
    const { admin, cabin } = await setup();
    await inspected(cabin);
    await setTier(admin, cabin, 'verified');
    const res = await request(app).get('/api/admin/inspection-requests?status=done').set('Authorization', `Bearer ${admin.token}`);
    expect(res.body.data[0]).toMatchObject({ listing_id: cabin, stay_tier: 'verified' });
  });
});

describe('where the badges put a stay', () => {
  it('lists Select first, then Verified, then the rest', async () => {
    const { stay } = await setup();
    const plain = await stay('Plain Room');
    const verified = await stay('Checked Room', { stay_tier: 'verified' });
    const select = await stay('Top Room', { stay_tier: 'select' });
    const res = await request(app).get('/api/listings?type=stay');
    const ids = res.body.data.map(r => r.id);
    expect(ids.indexOf(select)).toBe(0);
    expect(ids.indexOf(verified)).toBe(1);
    expect(ids).toContain(plain);
    expect(res.body.data[0].stay_tier).toBe('select');
  });

  it('counts a Select stay as featured automatically', async () => {
    const { stay, cabin } = await setup();
    const select = await stay('Top Room', { stay_tier: 'select' });
    const res = await request(app).get('/api/listings?featured=true');
    const ids = res.body.data.map(r => r.id);
    expect(ids).toContain(select);
    expect(ids).not.toContain(cabin);
  });
});
