import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { notifyUser } from '../notify.js';

const router = Router();

// GET /api/requests — was a public feed with no auth at all, exposing every
// requester's real name and phone to anyone, signed in or not. Requests are
// meant for agents to act on ("let agents bring it to you"), not a public
// directory, so this now requires auth and branches on who's asking: an
// agent gets the full open pool (their actual lead source), everyone else
// gets only their own submitted requests (their own data, no privacy issue
// showing it back to them). Row-filtered rather than field-stripped -- one
// query shape per caller type, nothing to remember to redact.
router.get('/', requireAuth, async (req, res) => {
  try {
    const q = db('requests').where({ status: 'open' }).orderBy('created_at', 'desc').limit(50);
    if (req.user.role !== 'agent') q.andWhere({ user_id: req.user.id });
    const rows = await q;
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/requests', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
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
        userId: agentId, type: 'property_request', link: 'requests',
        text: `New ${req_type} request${location ? ' in ' + location : ''} from ${contact_name}`,
      })));
    } catch (notifyErr) { reportError(notifyErr, { route: 'POST /api/requests (notify agents)', userId: req.user.id }); }
  } catch (err) { reportError(err, { route: 'POST /api/requests', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
