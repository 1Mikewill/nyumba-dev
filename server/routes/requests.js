import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { notifyUser } from '../notify.js';
import { REQUEST_LAYOUT, cleanRequestDetails } from '../../shared/request-options.js';
import { planForUser, requestRepliesThisMonth } from '../billing.js';
import { FREE_AGENT_REQUEST_REPLIES_PER_MONTH } from '../../shared/plans.js';

const router = Router();

// A claim's own age limit -- a request an agent claimed and then never
// acted on for this long becomes claimable by someone else again, rather
// than staying locked to an inactive agent forever.
const CLAIM_STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
// How many claim attempts one agent can make in a rolling hour. The
// verified-agent check below is the real fix for the phone-harvesting
// issue this closes; this is the defense-in-depth layer for a verified
// account that's been compromised or is running a script.
const CLAIM_RATE_LIMIT = 20;
const CLAIM_RATE_WINDOW_MS = 60 * 60 * 1000;

// Claiming used to only check requireRole('agent') -- but that role is
// self-selectable at signup (server/routes/auth.js), with no verification
// step of any kind. That meant any throwaway account could claim a
// request (revealing the requester's real phone number), release it, and
// repeat for every open request on the platform. agent_licences is the
// real verification record here: an admin has to have actually checked
// the agent against the EARB public directory for its status to be
// 'verified' (see server/db.js's own comment on that column).
async function requireVerifiedAgent(req, res, next) {
  try {
    // agent_licences.agent_id is a foreign key to agents.id, NOT users.id --
    // a real, separate auto-increment sequence (server/db.js's own 'agents'
    // table has its own 'id', with 'user_id' as the link back). Querying
    // agent_licences directly with req.user.id (a users.id) would compare
    // the wrong ID space entirely: found during /security-review, before
    // this branch shipped. Same resolution as server/routes/crm.js's own
    // GET /licence.
    const agent = await db('agents').where({ user_id: req.user.id }).first();
    const licence = agent && await db('agent_licences').where({ agent_id: agent.id }).first();
    if (licence?.status !== 'verified') {
      return res.status(403).json({ error: 'Only verified agents can claim property requests' });
    }
    next();
  } catch (err) { reportError(err, { route: 'requireVerifiedAgent', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
}

async function enforceClaimRateLimit(req, res, next) {
  try {
    const since = new Date(Date.now() - CLAIM_RATE_WINDOW_MS);
    const { count } = await db('request_claim_events')
      .where({ agent_id: req.user.id, action: 'claim' })
      .where('created_at', '>=', since)
      .count('id as count')
      .first();
    if (Number(count) >= CLAIM_RATE_LIMIT) {
      return res.status(429).json({ error: 'Too many claims in a short period -- try again later' });
    }
    next();
  } catch (err) { reportError(err, { route: 'enforceClaimRateLimit', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
}

// GET /api/requests — was a public feed with no auth at all, exposing every
// requester's real name and phone to anyone, signed in or not. Requests are
// meant for agents to act on ("let agents bring it to you"), not a public
// directory, so this now requires auth and branches on who's asking: an
// agent gets the full open pool (their actual lead source), everyone else
// gets only their own submitted requests (their own data, no privacy issue
// showing it back to them). Row-filtered by caller type, plus one field-level
// redaction within the agent pool itself: contact_phone is stripped unless
// the agent has actually claimed that request, so browsing the open pool
// doesn't leak a requester's number before an agent commits to it.
router.get('/', requireAuth, async (req, res) => {
  try {
    const q = db('requests').where({ status: 'open' }).orderBy('created_at', 'desc').limit(50);
    if (req.user.role !== 'agent') q.andWhere({ user_id: req.user.id });
    const rows = await q;
    res.json(req.user.role === 'agent'
      ? rows.map(row => Number(row.claimed_by_agent_id) === Number(req.user.id) ? row : { ...row, contact_phone: null })
      : rows);
  } catch (err) { reportError(err, { route: 'GET /api/requests', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// Claiming is atomic so two agents cannot both take the same open request.
// A claim is also up for grabs again once it's gone stale (see
// CLAIM_STALE_AFTER_MS) -- the WHERE clause itself allows re-claiming it,
// not a separate cleanup step, so this stays correct under concurrency.
//
// Claiming is also how an agent replies to a Property Request (it reveals
// the requester's number and opens a conversation), and replies are what
// Agent Pro sells: a free agent gets 3 a month (shared/plans.js). Every
// claim is logged in agent_request_claims, so releasing and reclaiming
// doesn't reset the count, and reclaiming a request already counted is
// free. The count and the claim run in one transaction under a per-agent
// advisory lock, so two claims at once can't both squeeze under the limit.
router.post('/:id/claim', requireAuth, requireRole('agent'), requireVerifiedAgent, enforceClaimRateLimit, async (req, res) => {
  try {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) return res.status(404).json({ error: 'Request not found' });
    const staleCutoff = new Date(Date.now() - CLAIM_STALE_AFTER_MS);
    const state = await planForUser(db, req.user);
    const limited = !!state && !state.active;
    let blocked = false;
    let updated = 0;
    await db.transaction(async trx => {
      if (limited) {
        await trx.raw('SELECT pg_advisory_xact_lock(?, ?)', [726101, req.user.id]);
        const counted = await trx('agent_request_claims').where({ agent_id: req.user.id, request_id: requestId }).first('id');
        if (!counted && await requestRepliesThisMonth(trx, req.user.id) >= FREE_AGENT_REQUEST_REPLIES_PER_MONTH) {
          blocked = true;
          return;
        }
      }
      updated = await trx('requests')
        .where({ id: requestId, status: 'open' })
        .where(function () { this.whereNull('claimed_by_agent_id').orWhere('claimed_at', '<', staleCutoff); })
        .update({ claimed_by_agent_id: req.user.id, claimed_at: new Date(), updated_at: new Date() });
      if (updated) {
        await trx('agent_request_claims')
          .insert({ agent_id: req.user.id, request_id: requestId })
          .onConflict(['agent_id', 'request_id']).ignore();
        await trx('request_claim_events').insert({ request_id: requestId, agent_id: req.user.id, action: 'claim' });
      }
    });
    if (blocked) {
      return res.status(402).json({
        code: 'agent_pro_required',
        error: `Free agents can reply to ${FREE_AGENT_REQUEST_REPLIES_PER_MONTH} Property Requests a month. Upgrade to Agent Pro for unlimited replies.`,
      });
    }
    if (updated) return res.json({ message: 'Request claimed' });

    const row = await db('requests').where({ id: requestId }).first();
    if (!row) return res.status(404).json({ error: 'Request not found' });
    if (row.status !== 'open') return res.status(409).json({ error: 'This request is no longer open' });
    if (Number(row.claimed_by_agent_id) === Number(req.user.id)) {
      return res.json({ message: 'You already claimed this request' });
    }
    return res.status(409).json({ error: 'This request has already been claimed by another agent' });
  } catch (err) { reportError(err, { route: 'POST /api/requests/:id/claim', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.delete('/:id/claim', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const updated = await db('requests')
      .where({ id: req.params.id, status: 'open', claimed_by_agent_id: Number(req.user.id) })
      .update({ claimed_by_agent_id: null, claimed_at: null, updated_at: new Date() });
    if (updated) {
      await db('request_claim_events').insert({ request_id: req.params.id, agent_id: req.user.id, action: 'release' });
      return res.json({ message: 'Request released' });
    }

    const row = await db('requests').where({ id: req.params.id }).first();
    if (!row) return res.status(404).json({ error: 'Request not found' });
    if (Number(row.claimed_by_agent_id) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'You can only release a request you claimed' });
    }
    return res.status(409).json({ error: 'This request is no longer open' });
  } catch (err) { reportError(err, { route: 'DELETE /api/requests/:id/claim', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/requests
router.post('/', requireAuth, async (req, res) => {
  try {
    const { req_type, property_type, min_bedrooms, budget_min, budget_max,
            location, features, contact_name, contact_phone, notes } = req.body;
    if (!req_type || !contact_name || !contact_phone) {
      return res.status(400).json({ error: 'req_type, contact_name and contact_phone required' });
    }
    // The request form follows the Add a Property form's choices for each
    // kind of request; anything outside them is refused rather than stored
    // under a label no listing uses (shared/request-options.js).
    const cleaned = cleanRequestDetails(req_type, req.body.details);
    if (cleaned.error) return res.status(400).json({ error: cleaned.error });
    const layout = REQUEST_LAYOUT[req_type];
    if (property_type && !(layout.ptypes || []).includes(property_type)) {
      return res.status(400).json({ error: `property_type for a ${req_type} request must be one of: ${(layout.ptypes || []).join(', ') || 'none'}` });
    }
    const [{ id }] = await db('requests').insert({
      user_id: req.user.id, req_type, property_type: property_type || null,
      min_bedrooms: layout.bedrooms ? min_bedrooms : null,
      budget_min, budget_max, location, features, contact_name, contact_phone, notes,
      details: JSON.stringify(cleaned.details),
      status: 'open',
    }).returning('id');
    res.status(201).json({ id, message: 'Request submitted' });

    // Best-effort fan-out to every agent, not the requester's own response --
    // the request itself already succeeded and was already answered above;
    // a notification problem (no agents yet, a push failure) must never turn
    // a successful submission into an error for the person who just submitted it.
    try {
      const agentIds = await db('users').where({ role: 'agent' }).pluck('id');
      await Promise.all(agentIds.map(agentId => notifyUser(db, {
        userId: agentId, type: 'property_request', link: 'agent-requests',
        text: `New ${req_type} request${location ? ' in ' + location : ''} from ${contact_name}`,
      })));
    } catch (notifyErr) { reportError(notifyErr, { route: 'POST /api/requests (notify agents)', userId: req.user.id }); }
  } catch (err) { reportError(err, { route: 'POST /api/requests', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
