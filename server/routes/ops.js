import { Router } from 'express';
import { db } from '../db.js';
import { requirePermission } from '../owner.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';

// Internal project/task tracker for OMARI itself (the "ops dashboard") --
// not a customer-facing feature, so the whole router is admin-only. See
// docs/omari-ops-dashboard-roadmap.md for the full plan this implements step 2 of.
const router = Router();
let io = null; // set by setOpsSocketIO() from server/index.js once Socket.IO is up

export function setOpsSocketIO(socketIO) { io = socketIO; }

const STATUSES = ['backlog', 'in_progress', 'blocked', 'done'];
const KINDS = ['feature', 'bug', 'chore'];

// Shared-secret ingestion path documented in CLAUDE.md / docs/omari-ops-dashboard-roadmap.md
// and already assumed by scripts/ops-log.js and githooks/post-commit (both send
// X-Ops-Token), but never actually implemented here -- every route below was gated
// with plain requireAuth+requireRole('admin') only, so a request carrying just
// X-Ops-Token got "No token provided" from requireAuth before this file ever saw it.
// This restores the documented behavior: a request whose X-Ops-Token matches a
// configured, non-empty OPS_INGEST_SECRET skips the JWT/admin check entirely (a git
// hook or an agent session has no admin login to present); anything else falls
// through to the normal logged-in-admin path unchanged.
function requireOpsAccess(req, res, next) {
  const token = req.headers['x-ops-token'];
  const secret = process.env.OPS_INGEST_SECRET;
  if (secret && token === secret) return next();
  return requireAuth(req, res, () => requireRole('admin')(req, res, () => requirePermission('ops.use')(req, res, next)));
}

// Broadcasts a work item change to every connected admin ops-room socket.
// No-op until setOpsSocketIO() has run (e.g. mid-boot), same defensive
// pattern as services_market.js's setBookingSocketIO usage.
function emitOpsUpdate(event, payload) {
  if (io) io.to('ops').emit(event, payload);
}

// GET /api/ops/zones — the fixed list of OMARI modules, seeded in db.js
router.get('/zones', requireOpsAccess, async (_req, res) => {
  try {
    res.json(await db('zones').orderBy('id'));
  } catch (err) { reportError(err, { route: 'GET /api/ops/zones', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/ops/work-items — list, optionally filtered by zone/status;
// includes each item's zone slug/name (so the client doesn't need a second
// round trip to label a card) and its latest event timestamp/type (so a
// flat list can still show "Working, just now" without loading full history).
router.get('/work-items', requireOpsAccess, async (req, res) => {
  try {
    const { zone, status, kind } = req.query;
    let query = db('work_items as wi')
      .join('zones as z', 'z.id', 'wi.zone_id')
      .leftJoin(
        db('work_item_events')
          .select('work_item_id')
          .max('created_at as last_event_at')
          .groupBy('work_item_id')
          .as('le'),
        'le.work_item_id', 'wi.id'
      )
      .select(
        'wi.*', 'z.name as zone_name', 'z.slug as zone_slug', 'le.last_event_at'
      )
      .orderBy('wi.updated_at', 'desc');
    if (zone) query = query.where('z.slug', zone);
    if (status) query = query.where('wi.status', status);
    if (kind) query = query.where('wi.kind', kind);
    res.json(await query);
  } catch (err) { reportError(err, { route: 'GET /api/ops/work-items', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/ops/work-items/:id/events — full timeline for one item, oldest first
router.get('/work-items/:id/events', requireOpsAccess, async (req, res) => {
  try {
    const item = await db('work_items').where({ id: req.params.id }).first();
    if (!item) return res.status(404).json({ error: 'Work item not found' });
    const events = await db('work_item_events')
      .where({ work_item_id: req.params.id })
      .orderBy('created_at', 'asc');
    res.json({ item, events });
  } catch (err) { reportError(err, { route: 'GET /api/ops/work-items/:id/events', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/ops/work-items — create a work item. Also writes the opening
// status_change event so the timeline never starts empty.
router.post('/work-items', requireOpsAccess, async (req, res) => {
  try {
    const { zone, title, kind = 'feature', owner, source = 'manual', external_ref } = req.body;
    if (!zone || !title) return res.status(400).json({ error: 'zone and title required' });
    if (!KINDS.includes(kind)) return res.status(400).json({ error: `kind must be one of ${KINDS.join(', ')}` });
    const zoneRow = await db('zones').where({ slug: zone }).first();
    if (!zoneRow) return res.status(400).json({ error: `Unknown zone '${zone}'` });

    const [{ id }] = await db('work_items').insert({
      zone_id: zoneRow.id, title, kind, owner, source, external_ref,
      status: 'backlog',
    }).returning('id');
    await db('work_item_events').insert({
      work_item_id: id, type: 'status_change', payload: { from: null, to: 'backlog' },
    });

    const item = await db('work_items').where({ id }).first();
    emitOpsUpdate('workitem:update', item);
    res.status(201).json(item);
  } catch (err) { reportError(err, { route: 'POST /api/ops/work-items', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/ops/work-items/:id — update status (and/or other fields).
// A status change writes an event and stamps started_at/completed_at, so
// those timestamps never have to be set by hand from the client.
router.patch('/work-items/:id', requireOpsAccess, async (req, res) => {
  try {
    const item = await db('work_items').where({ id: req.params.id }).first();
    if (!item) return res.status(404).json({ error: 'Work item not found' });

    const { status, title, owner, external_ref } = req.body;
    const update = { updated_at: new Date() };
    if (title !== undefined) update.title = title;
    if (owner !== undefined) update.owner = owner;
    if (external_ref !== undefined) update.external_ref = external_ref;

    if (status !== undefined && status !== item.status) {
      if (!STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
      update.status = status;
      if (status === 'in_progress' && !item.started_at) update.started_at = new Date();
      if (status === 'done') update.completed_at = new Date();
      await db('work_item_events').insert({
        work_item_id: item.id, type: 'status_change', payload: { from: item.status, to: status },
      });
    }

    await db('work_items').where({ id: item.id }).update(update);
    const updated = await db('work_items').where({ id: item.id }).first();
    emitOpsUpdate('workitem:update', updated);
    res.json(updated);
  } catch (err) { reportError(err, { route: 'PATCH /api/ops/work-items/:id', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/ops/work-items/:id/events — attach a comment/commit event
// without changing status. This is the endpoint a git hook, webhook, or a
// Claude Code session posts to directly (V2/V3 in the roadmap).
router.post('/work-items/:id/events', requireOpsAccess, async (req, res) => {
  try {
    const item = await db('work_items').where({ id: req.params.id }).first();
    if (!item) return res.status(404).json({ error: 'Work item not found' });
    const { type, payload } = req.body;
    if (!type) return res.status(400).json({ error: 'type required' });
    const [{ id }] = await db('work_item_events').insert({
      work_item_id: item.id, type, payload,
    }).returning('id');
    const event = await db('work_item_events').where({ id }).first();
    emitOpsUpdate('workitem:event', { work_item_id: item.id, event });
    res.status(201).json(event);
  } catch (err) { reportError(err, { route: 'POST /api/ops/work-items/:id/events', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

export default router;
