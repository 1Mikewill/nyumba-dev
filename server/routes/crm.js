import { Router } from 'express';
import { featuringStatusForUser } from '../featuring.js';
import { db } from '../db.js';
import { requirePermission } from '../owner.js';
import { requireAgentPro } from '../billing.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { csvRow, sendCsv } from '../csv.js';
import { queueLeadStageEvent } from '../capi.js';
import { isCompanyAgent } from '../companyAgents.js';

const router = Router();

// Agent Pro features (shared/plans.js): managing the CRM pipeline, the viewing
// scheduler and listing stats. Reading leads and viewings stays open, so an
// agent whose free period has ended never loses sight of their own data --
// they just can't change it, or see listing stats, until they subscribe.
// Inert during the launch free period and each agent's trial.
const agentPro = requireAgentPro(db);

// ── LEADS ──────────────────────────────────────────────────────────────────

// GET /api/crm/leads — agent's leads, optionally filtered by stage
router.get('/leads', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { stage, q, limit = 100 } = req.query;
    let query = db('leads')
      .where({ agent_id: req.user.id, archived: false })
      .orderBy('updated_at', 'desc')
      .limit(Number(limit));
    if (stage) query = query.where({ stage });
    if (q) {
      const s = `%${q}%`;
      query = query.where(b => b.whereLike('name', s).orWhereLike('phone', s).orWhereLike('email', s));
    }
    res.json(await query);
  } catch (err) { reportError(err, { route: 'GET /api/crm/leads', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/crm/leads/pipeline — kanban view grouped by stage
router.get('/leads/pipeline', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const stages = ['new_inquiry','qualified','viewing_booked','viewed','offer_made','closed','lost'];
    const leads = await db('leads')
      .where({ agent_id: req.user.id, archived: false })
      .orderBy('updated_at', 'desc');
    const pipeline = {};
    stages.forEach(s => { pipeline[s] = leads.filter(l => l.stage === s); });
    res.json({ pipeline, stages, total: leads.length });
  } catch (err) { reportError(err, { route: 'GET /api/crm/leads/pipeline', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/crm/leads — create a new lead
router.post('/leads', requireAuth, requireRole('agent', 'admin'), agentPro, async (req, res) => {
  try {
    const { name, phone, email, source = 'direct', stage = 'new_inquiry',
            property_type, preferred_location, budget_min, budget_max, notes } = req.body;
    if (!name || !phone) return res.status(400).json({ error: 'name and phone required' });
    const [{ id }] = await db('leads').insert({
      agent_id: req.user.id, name, phone, email, source, stage,
      property_type, preferred_location, budget_min, budget_max, notes,
    }).returning('id');
    res.status(201).json({ id, message: 'Lead created' });
  } catch (err) { reportError(err, { route: 'POST /api/crm/leads', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/crm/leads/:id/stage — move lead in pipeline
router.patch('/leads/:id/stage', requireAuth, requireRole('agent', 'admin'), agentPro, async (req, res) => {
  try {
    const { stage } = req.body;
    const valid = ['new_inquiry','qualified','viewing_booked','viewed','offer_made','closed','lost'];
    if (!valid.includes(stage)) return res.status(400).json({ error: 'Invalid stage' });
    const lead = await db('leads').where({ id: req.params.id, agent_id: req.user.id }).first();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    await db('leads').where({ id: req.params.id }).update({ stage, updated_at: new Date() });
    // Tells Meta how far an ad's lead got (off unless set up; never fails the request).
    await queueLeadStageEvent(db, { ...lead, stage }, stage);
    res.json({ message: 'Stage updated', stage });
  } catch (err) { reportError(err, { route: 'PATCH /api/crm/leads/:id/stage', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PUT /api/crm/leads/:id — update lead details
router.put('/leads/:id', requireAuth, requireRole('agent', 'admin'), agentPro, async (req, res) => {
  try {
    const lead = await db('leads').where({ id: req.params.id, agent_id: req.user.id }).first();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    const allowed = ['name','phone','email','source','stage','property_type',
                     'preferred_location','budget_min','budget_max','notes','matched_listing_id'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    update.updated_at = new Date();
    await db('leads').where({ id: req.params.id }).update(update);
    if (update.stage && update.stage !== lead.stage) await queueLeadStageEvent(db, { ...lead, ...update }, update.stage);
    res.json({ message: 'Lead updated' });
  } catch (err) { reportError(err, { route: 'PUT /api/crm/leads/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// DELETE /api/crm/leads/:id — archive a lead
router.delete('/leads/:id', requireAuth, requireRole('agent', 'admin'), agentPro, async (req, res) => {
  try {
    await db('leads').where({ id: req.params.id, agent_id: req.user.id })
      .update({ archived: true, updated_at: new Date() });
    res.json({ message: 'Lead archived' });
  } catch (err) { reportError(err, { route: 'DELETE /api/crm/leads/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── CLIENT PREFERENCES ─────────────────────────────────────────────────────

// GET /api/crm/matches — smart property matching for agent's leads
router.get('/matches', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { listing_id } = req.query;
    if (!listing_id) return res.status(400).json({ error: 'listing_id required' });
    const listing = await db('listings').where({ id: listing_id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });

    // Find leads that match this listing
    const leads = await db('leads')
      .where({ agent_id: req.user.id, archived: false })
      .whereNotIn('stage', ['closed', 'lost']);

    // node-postgres returns DECIMAL columns as STRINGS (to avoid silent
    // precision loss), so listings.price and leads.budget_min/max all arrive
    // here as strings. Comparing them with >= / <= directly compared them
    // LEXICOGRAPHICALLY: "10000000.00" >= "5000000.00" is false because "1"
    // sorts before "5", while "10000000.00" <= "2000000.00" is true. The
    // budget filter was therefore close to inverted -- it hid leads who could
    // afford the property and surfaced leads who could not. Coerce first.
    const price = Number(listing.price);
    const matches = leads.filter(lead => {
      const budgetMin = lead.budget_min == null ? null : Number(lead.budget_min);
      const budgetMax = lead.budget_max == null ? null : Number(lead.budget_max);
      const inBudget = (!budgetMin || price >= budgetMin) &&
                       (!budgetMax || price <= budgetMax);
      const locationMatch = !lead.preferred_location ||
        listing.town?.toLowerCase().includes(lead.preferred_location.toLowerCase()) ||
        listing.area?.toLowerCase().includes(lead.preferred_location.toLowerCase());
      const typeMatch = !lead.property_type ||
        listing.property_type?.toLowerCase() === lead.property_type.toLowerCase();
      return inBudget && locationMatch;
    });

    res.json({ listing, matches, count: matches.length });
  } catch (err) { reportError(err, { route: 'GET /api/crm/matches', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── VIEWINGS ───────────────────────────────────────────────────────────────

// GET /api/crm/viewings
router.get('/viewings', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const viewings = await db('viewings')
      .where({ agent_id: req.user.id })
      .orderBy('scheduled_at', 'asc');
    res.json(viewings);
  } catch (err) { reportError(err, { route: 'GET /api/crm/viewings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/crm/viewings — schedule a viewing
router.post('/viewings', requireAuth, requireRole('agent', 'admin'), agentPro, async (req, res) => {
  try {
    const { lead_id, listing_id, scheduled_at, deposit_amount = 500 } = req.body;
    if (!lead_id || !listing_id || !scheduled_at) {
      return res.status(400).json({ error: 'lead_id, listing_id, scheduled_at required' });
    }
    const lead = await db('leads').where({ id: lead_id, agent_id: req.user.id }).first();
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    // The form picks from the agent's listings, but the API still takes an id:
    // a viewing for a listing that doesn't exist is never useful.
    const listingId = Number(listing_id);
    const listing = Number.isSafeInteger(listingId) && listingId > 0 && listingId <= 2147483647
      ? await db('listings').where({ id: listingId }).first('id') : null;
    if (!listing) return res.status(404).json({ error: 'That listing doesn\u2019t exist. Choose one of your listings.' });
    const [{ id }] = await db('viewings').insert({
      lead_id, listing_id, agent_id: req.user.id,
      scheduled_at, deposit_amount, status: 'pending',
    }).returning('id');
    // Also move lead to 'viewing_booked' stage
    await db('leads').where({ id: lead_id }).update({ stage: 'viewing_booked', updated_at: new Date() });
    await queueLeadStageEvent(db, lead_id, 'viewing_booked');
    res.status(201).json({ id, message: 'Viewing scheduled' });
  } catch (err) { reportError(err, { route: 'POST /api/crm/viewings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/crm/viewings/:id — update status (confirmed, completed, ghosted)
router.patch('/viewings/:id', requireAuth, requireRole('agent', 'admin'), agentPro, async (req, res) => {
  try {
    const { status, feedback } = req.body;
    const viewing = await db('viewings').where({ id: req.params.id, agent_id: req.user.id }).first();
    if (!viewing) return res.status(404).json({ error: 'Viewing not found' });
    const update = { updated_at: new Date() };
    if (status) update.status = status;
    if (feedback) update.feedback = feedback;
    await db('viewings').where({ id: req.params.id }).update(update);

    // If completed, move lead to 'viewed'
    if (status === 'completed' && viewing.lead_id) {
      await db('leads').where({ id: viewing.lead_id }).update({ stage: 'viewed', updated_at: new Date() });
      await queueLeadStageEvent(db, viewing.lead_id, 'viewed');
    }
    res.json({ message: 'Viewing updated' });
  } catch (err) { reportError(err, { route: 'PATCH /api/crm/viewings/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── COMMISSIONS ────────────────────────────────────────────────────────────

// GET /api/crm/commissions
router.get('/commissions', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const rows = await db('commissions')
      .where({ agent_id: req.user.id })
      .orderBy('created_at', 'desc');

    const stats = {
      earned_this_month: 0,
      pending_total: 0,
      pipeline_value: 0,
      paid_ytd: 0,
      tracked_total: 0,
    };
    const now = new Date();
    rows.forEach(r => {
      // 'verified' is the real terminal paid-equivalent state now -- an admin
      // checked the deal and posted a real ledger credit (see
      // PATCH /api/admin/commissions/:id/status), not the agent self-reporting.
      if (r.status === 'verified') {
        const verifiedOn = new Date(r.paid_date || r.updated_at);
        stats.paid_ytd += Number(r.commission_amount);
        if (verifiedOn.getMonth() === now.getMonth() && verifiedOn.getFullYear() === now.getFullYear()) {
          stats.earned_this_month += Number(r.commission_amount);
        }
      }
      // A company agent's 'pending' deals are their expected income from
      // OMARI; an independent agent's 'tracked' ones are what their own
      // clients owe them (server/companyAgents.js).
      if (r.status === 'pending') stats.pending_total += Number(r.commission_amount);
      if (r.status === 'tracked') stats.tracked_total += Number(r.commission_amount);
    });

    const user = await db('users').where({ id: req.user.id }).first('id', 'role', 'email');
    res.json({ commissions: rows, stats, company_agent: isCompanyAgent(user) });
  } catch (err) { reportError(err, { route: 'GET /api/crm/commissions', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/crm/commissions.csv — WI-47, same shape as the Landlord Income
// Statement export: the same rows GET /commissions already computes, written
// out as a real downloadable file instead of only ever showing on screen.
router.get('/commissions.csv', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const rows = await db('commissions').where({ agent_id: req.user.id }).orderBy('created_at', 'desc');
    const lines = [
      csvRow(['Date', 'Listing ID', 'Deal Type', 'Property Price', 'Commission Rate', 'Commission Amount', 'Status', 'Expected Date', 'Paid Date']),
      ...rows.map(r => csvRow([
        new Date(r.created_at).toISOString().slice(0, 10), r.listing_id ?? '', r.deal_type,
        r.property_price, r.commission_rate, r.commission_amount, r.status,
        r.expected_date ? new Date(r.expected_date).toISOString().slice(0, 10) : '',
        r.paid_date ? new Date(r.paid_date).toISOString().slice(0, 10) : '',
      ])),
    ];
    sendCsv(res, `omari-commissions-${new Date().getFullYear()}.csv`, lines);
  } catch (err) { reportError(err, { route: 'GET /api/crm/commissions.csv', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/crm/commissions — record a deal
router.post('/commissions', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { listing_id, lead_id, deal_type = 'sale', property_price,
            commission_rate, expected_date, notes } = req.body;
    if (!property_price || !commission_rate) {
      return res.status(400).json({ error: 'property_price and commission_rate required' });
    }
    // Truthiness alone lets a negative property_price/commission_rate through
    // (a negative number is truthy) -- this value becomes a real ledger
    // credit once an admin verifies it, so it needs real bounds, not just a
    // presence check. Bounds are deliberately generous (not a business-rule
    // guess at real commission norms) -- this exists to catch fat-finger and
    // malformed-input cases, not to enforce a specific rate policy.
    if (!(property_price > 0) || property_price > 1e11) {
      return res.status(400).json({ error: 'property_price must be a positive, realistic amount' });
    }
    if (!(commission_rate > 0) || commission_rate > 1) {
      return res.status(400).json({ error: 'commission_rate must be a positive fraction between 0 and 1 (e.g. 0.03 for 3%)' });
    }
    const commission_amount = property_price * commission_rate;
    // Only an Agora Prasis Group agent's deal is commission OMARI pays, so
    // only theirs waits for an admin as expected income. Anyone else's is a
    // record for their own tracking (server/companyAgents.js).
    const user = await db('users').where({ id: req.user.id }).first('id', 'role', 'email');
    const company = isCompanyAgent(user);
    const status = company ? 'pending' : 'tracked';
    const [{ id }] = await db('commissions').insert({
      agent_id: req.user.id, listing_id, lead_id, deal_type,
      property_price, commission_rate, commission_amount,
      expected_date, notes, status,
    }).returning('id');
    res.status(201).json({
      id, commission_amount, status, company_agent: company,
      message: company ? 'Commission recorded. OMARI will check it before it can be withdrawn.' : 'Deal recorded',
    });
  } catch (err) { reportError(err, { route: 'POST /api/crm/commissions', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── EARB LICENCE ───────────────────────────────────────────────────────────

// GET /api/crm/licence
router.get('/licence', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const agent = await db('agents').where({ user_id: req.user.id }).first();
    if (!agent) return res.status(404).json({ error: 'Agent profile not found' });
    const licence = await db('agent_licences').where({ agent_id: agent.id }).first();
    // Whether the agent is a featured agent (shared/featuring.js), so the
    // EARB tab can tell them plainly.
    const f = await featuringStatusForUser(db, req.user.id);
    const featuring = { featured_agent: f.earbVerified || f.agentOverride, approved_by_admin: f.agentOverride, earb_verified: f.earbVerified };
    res.json({ ...(licence || { status: 'not_registered' }), featuring });
  } catch (err) { reportError(err, { route: 'GET /api/crm/licence', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/crm/licence — submit EARB licence
router.post('/licence', requireAuth, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { earb_number, issue_date, expiry_date } = req.body;
    if (!earb_number) return res.status(400).json({ error: 'earb_number required' });
    const agent = await db('agents').where({ user_id: req.user.id }).first();
    if (!agent) return res.status(404).json({ error: 'Agent profile not found' });

    const existing = await db('agent_licences').where({ agent_id: agent.id }).first();
    if (existing) {
      await db('agent_licences').where({ agent_id: agent.id })
        .update({ earb_number, issue_date, expiry_date, status: 'pending', updated_at: new Date() });
    } else {
      await db('agent_licences').insert({ agent_id: agent.id, earb_number, issue_date, expiry_date });
    }
    res.json({ message: 'Licence submitted for verification' });
  } catch (err) { reportError(err, { route: 'POST /api/crm/licence', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── PERFORMANCE DASHBOARD ──────────────────────────────────────────────────

// GET /api/crm/performance
router.get('/performance', requireAuth, requireRole('agent', 'admin'), agentPro, async (req, res) => {
  try {
    const agentId = req.user.id;
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [totalLeads, monthLeads, viewings, closedDeals, commData] = await Promise.all([
      db('leads').where({ agent_id: agentId, archived: false }).count('id as n').first(),
      db('leads').where({ agent_id: agentId, archived: false }).where('created_at', '>=', monthStart).count('id as n').first(),
      db('viewings').where({ agent_id: agentId }).count('id as n').first(),
      db('leads').where({ agent_id: agentId, stage: 'closed' }).count('id as n').first(),
      db('commissions').where({ agent_id: agentId, status: 'verified' }).sum('commission_amount as total').first(),
    ]);

    const leadsBySource = await db('leads')
      .where({ agent_id: agentId })
      .groupBy('source')
      .select('source', db.raw('count(*) as count'));

    const totalLeadsN = Number(totalLeads.n) || 0;
    const closedN = Number(closedDeals.n) || 0;

    res.json({
      total_leads: totalLeadsN,
      leads_this_month: Number(monthLeads.n) || 0,
      total_viewings: Number(viewings.n) || 0,
      closed_deals: closedN,
      conversion_rate: totalLeadsN > 0 ? ((closedN / totalLeadsN) * 100).toFixed(1) : '0.0',
      commission_earned_kes: Number(commData.total) || 0,
      leads_by_source: leadsBySource,
    });
  } catch (err) { reportError(err, { route: 'GET /api/crm/performance', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── MARKET INTELLIGENCE ────────────────────────────────────────────────────

// GET /api/crm/market — CMA data for a location
router.get('/market', requireAuth, async (req, res) => {
  try {
    const { location } = req.query;
    let query = db('market_data').orderBy('period', 'desc').limit(20);
    if (location) query = query.where('location', location);
    const data = await query;

    // Also fetch comparable listings
    let comparables = db('listings').where({ status: 'live' }).limit(5);
    if (location) comparables = comparables.where('town', location);
    const comps = await comparables;

    res.json({ market_data: data, comparables: comps });
  } catch (err) { reportError(err, { route: 'GET /api/crm/market', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/crm/market — admin seeds market data
router.post('/market', requireAuth, requirePermission('owner'), async (req, res) => {
  try {
    const { location, property_type, avg_price_psm, avg_rent, avg_nightly_rate,
            occupancy_rate, price_change_pct, trend, period } = req.body;
    const [{ id }] = await db('market_data').insert({
      location, property_type, avg_price_psm, avg_rent, avg_nightly_rate,
      occupancy_rate, price_change_pct, trend, period,
    }).returning('id');
    res.status(201).json({ id });
  } catch (err) { reportError(err, { route: 'POST /api/crm/market', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
