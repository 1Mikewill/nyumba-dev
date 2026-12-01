import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { notifyUser } from '../notify.js';
import { planForUser, requestRepliesThisMonth } from '../billing.js';
import { FREE_AGENT_REQUEST_REPLIES_PER_MONTH } from '../../shared/plans.js';

const router = Router();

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
//
// Claiming is how an agent replies to a Property Request (it reveals the
// requester's number and opens a conversation), and replies are what Agent
// Pro sells: a free agent gets 3 a month (shared/plans.js). Every claim is
// logged in agent_request_claims, so releasing and reclaiming doesn't reset
// the count, and reclaiming a request already counted is free. The count and
// the claim run in one transaction under a per-agent advisory lock, so two
// claims at once can't both squeeze under the limit.
router.post('/:id/claim', requireAuth, requireRole('agent'), async (req, res) => {
  try {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId) || requestId <= 0) return res.status(404).json({ error: 'Request not found' });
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
        .whereNull('claimed_by_agent_id')
        .update({ claimed_by_agent_id: req.user.id, claimed_at: new Date(), updated_at: new Date() });
      if (updated) {
        await trx('agent_request_claims')
          .insert({ agent_id: req.user.id, request_id: requestId })
          .onConflict(['agent_id', 'request_id']).ignore();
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
    if (updated) return res.json({ message: 'Request released' });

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
    const [{ id }] = await db('requests').insert({
      user_id: req.user.id, req_type, property_type, min_bedrooms,
      budget_min, budget_max, location, features, contact_name, contact_phone, notes,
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
