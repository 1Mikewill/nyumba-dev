import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

process.env.META_CAPI_DATASET_ID = '1234567890';
process.env.META_CAPI_TOKEN = 'vitest-capi-token';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { capiEventFor, processCapiQueue, setCapiSender, queueLeadStageEvent, CAPI_MAX_ATTEMPTS } = await import('../server/capi.js');
const { createExternalLead } = await import('../server/externalLeads.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => { await truncateAll(); });

let restore = null;
afterEach(() => { if (restore) { restore(); restore = null; } });

let sent;
function fakeSender({ fail = false } = {}) {
  sent = [];
  restore = setCapiSender(async args => {
    sent.push(args);
    if (fail) throw new Error('Invalid parameter');
    return { events_received: 1, fbtrace_id: 'TRACE1' };
  });
}

async function agentWithFormLead() {
  const agent = await makeAuthedUser({ role: 'agent' });
  const res = await createExternalLead(db, {
    agentId: agent.user.id, name: 'Brian Otieno', phone: '0723000118', source: 'facebook_form',
    metaLeadId: '1234567890123456', formId: '7001', notify: false,
  });
  return { agent, leadId: res.id };
}

describe('the events a lead reports to Meta', () => {
  it('form leads report each stage as a CRM event with Meta\'s lead id', () => {
    const ev = capiEventFor({ source: 'facebook_form', meta_lead_id: '1234567890123456' }, 'viewing_booked', { now: new Date(1765190000000) });
    expect(ev).toEqual({
      kind: 'crm',
      event_name: 'Viewing Booked',
      payload: {
        event_name: 'Viewing Booked', event_time: 1765190000, action_source: 'system_generated',
        user_data: { lead_id: 1234567890123456 },
        custom_data: { event_source: 'crm', lead_event_source: 'OMARI' },
      },
    });
  });

  it('Click-to-WhatsApp leads report Meta\'s business messaging events with the click id', () => {
    const lead = { source: 'whatsapp_ad', ctwa_clid: 'CLICK123' };
    expect(capiEventFor(lead, 'new_inquiry', { wabaId: '200300400' }).payload).toMatchObject({
      event_name: 'LeadSubmitted', action_source: 'business_messaging', messaging_channel: 'whatsapp',
      user_data: { ctwa_clid: 'CLICK123', whatsapp_business_account_id: '200300400' },
    });
    expect(capiEventFor(lead, 'offer_made').event_name).toBe('QualifiedLead');
    expect(capiEventFor(lead, 'lost')).toBeNull();
  });

  it('leads with nothing Meta can match on report nothing', () => {
    expect(capiEventFor({ source: 'direct' }, 'qualified')).toBeNull();
    expect(capiEventFor({ source: 'facebook_form', meta_lead_id: null }, 'qualified')).toBeNull();
  });
});

describe('queueing and sending', () => {
  it('a new form lead queues its first stage, and moving it queues the next', async () => {
    const { agent, leadId } = await agentWithFormLead();
    const res = await request(app).patch(`/api/crm/leads/${leadId}/stage`).set('Authorization', `Bearer ${agent.token}`).send({ stage: 'qualified' });
    expect(res.status).toBe(200);
    const queued = await db('capi_events').where({ lead_id: leadId }).orderBy('id');
    expect(queued.map(e => e.event_name)).toEqual(['New Inquiry', 'Qualified']);
    expect(queued.every(e => e.status === 'pending')).toBe(true);

    fakeSender();
    expect(await processCapiQueue(db)).toEqual({ sent: 2, failed: 0 });
    expect(sent[0]).toMatchObject({ datasetId: '1234567890', token: 'vitest-capi-token' });
    expect(sent[0].payload.data[0]).toMatchObject({ event_name: 'New Inquiry', user_data: { lead_id: 1234567890123456 } });
    const after = await db('capi_events').where({ lead_id: leadId });
    expect(after.every(e => e.status === 'sent' && e.fbtrace_id === 'TRACE1')).toBe(true);
  });

  it('booking and completing a viewing report those stages too', async () => {
    const { agent, leadId } = await agentWithFormLead();
    const [{ id: listingId }] = await db('listings').insert({
      title: 'Syokimau', type: 'buy', county: 'Machakos', town: 'Syokimau', price: 9800000, status: 'live', agent_id: agent.user.id,
    }).returning('id');
    const v = await request(app).post('/api/crm/viewings').set('Authorization', `Bearer ${agent.token}`)
      .send({ lead_id: leadId, listing_id: listingId, scheduled_at: '2027-01-10T10:00:00Z' });
    expect(v.status).toBe(201);
    await request(app).patch(`/api/crm/viewings/${v.body.id}`).set('Authorization', `Bearer ${agent.token}`).send({ status: 'completed' });
    const names = (await db('capi_events').where({ lead_id: leadId }).orderBy('id')).map(e => e.event_name);
    expect(names).toEqual(['New Inquiry', 'Viewing Booked', 'Viewed']);
  });

  it('moving a lead back and forth never reports the same step twice', async () => {
    const { agent, leadId } = await agentWithFormLead();
    for (const stage of ['qualified', 'new_inquiry', 'qualified']) {
      await request(app).patch(`/api/crm/leads/${leadId}/stage`).set('Authorization', `Bearer ${agent.token}`).send({ stage });
    }
    expect(await db('capi_events').where({ lead_id: leadId }).count('* as n').first()).toEqual({ n: '2' });
  });

  it('a lead typed in by the agent queues nothing', async () => {
    const agent = await makeAuthedUser({ role: 'agent' });
    const created = await request(app).post('/api/crm/leads').set('Authorization', `Bearer ${agent.token}`).send({ name: 'Walk-in', phone: '0700111222' });
    await request(app).patch(`/api/crm/leads/${created.body.id}/stage`).set('Authorization', `Bearer ${agent.token}`).send({ stage: 'qualified' });
    expect(await db('capi_events').count('* as n').first()).toEqual({ n: '0' });
  });

  it('a WhatsApp ad lead goes to the WhatsApp dataset when one is set', async () => {
    process.env.META_CAPI_WHATSAPP_DATASET_ID = '99887766';
    try {
      const agent = await makeAuthedUser({ role: 'agent' });
      await db('agent_whatsapp_connections').insert({ agent_id: agent.user.id, waba_id: '200300400', phone_number_id: '106540352242922', status: 'active' });
      await createExternalLead(db, { agentId: agent.user.id, name: 'Fatuma', phone: '0711000027', source: 'whatsapp_ad', ctwaClid: 'CLICK9', notify: false });
      fakeSender();
      await processCapiQueue(db);
      expect(sent[0].datasetId).toBe('99887766');
      expect(sent[0].payload.data[0]).toMatchObject({ event_name: 'LeadSubmitted', user_data: { ctwa_clid: 'CLICK9', whatsapp_business_account_id: '200300400' } });
    } finally { delete process.env.META_CAPI_WHATSAPP_DATASET_ID; }
  });

  it('a failed send is retried later, then marked failed after the last attempt', async () => {
    const { leadId } = await agentWithFormLead();
    fakeSender({ fail: true });
    await processCapiQueue(db);
    let row = await db('capi_events').where({ lead_id: leadId }).first();
    expect(row).toMatchObject({ status: 'retry', attempts: 1, last_error: 'Invalid parameter' });
    expect(row.next_attempt_at).not.toBeNull();
    // Not due yet: the next sweep leaves it alone.
    expect(await processCapiQueue(db)).toEqual({ sent: 0, failed: 0 });

    for (let i = 1; i < CAPI_MAX_ATTEMPTS; i += 1) {
      await db('capi_events').where({ id: row.id }).update({ next_attempt_at: null });
      await processCapiQueue(db);
    }
    row = await db('capi_events').where({ id: row.id }).first();
    expect(row).toMatchObject({ status: 'failed', attempts: CAPI_MAX_ATTEMPTS });
  });

  it('does nothing at all when the Conversions API isn\'t set up', async () => {
    const saved = process.env.META_CAPI_TOKEN;
    delete process.env.META_CAPI_TOKEN;
    try {
      const { leadId } = await agentWithFormLead();
      expect(await queueLeadStageEvent(db, leadId, 'qualified')).toBeNull();
      expect(await db('capi_events').count('* as n').first()).toEqual({ n: '0' });
      expect(await processCapiQueue(db)).toEqual({ sent: 0, failed: 0 });
    } finally { process.env.META_CAPI_TOKEN = saved; }
  });
});
