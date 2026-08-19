import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { sendMail } from '../mailer.js';
import { slugifyCounty } from '../seo.js';

const router = Router();

router.use(requireAuth, requireRole('admin'));

async function countByColumn(table, column = 'status') {
  const rows = await db(table).select(column).count('* as count').groupBy(column);
  return rows.reduce((acc, r) => { acc[r[column]] = Number(r.count); return acc; }, {});
}

// req.user.id was already available at every mutating call site below; it
// just never got written down anywhere, so "which admin approved this
// listing" was unanswerable. dbOrTrx lets callers pass a transaction so the
// log entry commits atomically with the action it's recording.
async function logAdminAction(dbOrTrx, adminId, action, targetType, targetId, details = null) {
  await dbOrTrx('admin_audit_log').insert({
    admin_id: adminId, action, target_type: targetType, target_id: targetId,
    details: details ? JSON.stringify(details) : null,
  });
}

// GET /api/admin/audit-log?admin_id=&action=&target_type=&limit=&offset= —
// read-only, same as the bookings/M-Pesa oversight above. No mutation route
// exists for this table, by design -- an editable audit log isn't one.
router.get('/audit-log', async (req, res) => {
  try {
    const { admin_id, action, target_type, limit = 50, offset = 0 } = req.query;
    let query = db('admin_audit_log as a').leftJoin('users as u', 'a.admin_id', 'u.id');
    if (admin_id) query = query.where('a.admin_id', admin_id);
    if (action) query = query.where('a.action', action);
    if (target_type) query = query.where('a.target_type', target_type);
    const total = await query.clone().count('a.id as count').first();
    const rows = await query.clone()
      .orderBy('a.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('a.*', 'u.name as admin_name', 'u.email as admin_email');
    res.json({ total: Number(total.count), data: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Zero-fills the last N days so the trend chart never has a gap where a day
// simply had no bookings -- a missing bar reads as "no data", not "zero".
async function bookingsPerDayLast30() {
  const rows = await db('bookings')
    .where('created_at', '>=', db.raw("now() - interval '30 days'"))
    .select(db.raw("to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day"))
    .count('* as count')
    .groupBy('day');
  const byDay = rows.reduce((acc, r) => { acc[r.day] = Number(r.count); return acc; }, {});
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    days.push({ day: key, count: byDay[key] || 0 });
  }
  return days;
}

// Returns the top 10 (chart stays legible) plus the real total county count,
// so the UI can say "+N more" instead of silently capping the picture --
// a bare top-10 with no indicator would look complete when it isn't.
async function listingsByCountyTop10() {
  const rows = await db('listings').where({ status: 'live' })
    .select('county').count('* as count').groupBy('county')
    .orderBy('count', 'desc');
  return { data: rows.slice(0, 10).map(r => ({ county: r.county, count: Number(r.count) })), total: rows.length };
}

// GET /api/admin/overview — platform-health summary for the dashboard landing view.
// Read-only aggregates across existing tables; adds no new schema.
router.get('/overview', async (req, res) => {
  try {
    const [
      usersByRole, suspendedCount, totalUsers,
      listingsByStatus, licencesByStatus,
      bookingsByStatus, bookingsRevenue,
      mpesaByStatus, mpesaSuccessAmount,
      serviceBookingsByStatus,
      providersTotal, providersUnverified,
      bookingsTrend, listingsByCounty,
    ] = await Promise.all([
      countByColumn('users', 'role'),
      db('users').where({ suspended: true }).count('id as count').first(),
      db('users').count('id as count').first(),
      countByColumn('listings'),
      countByColumn('agent_licences'),
      countByColumn('bookings'),
      db('bookings').where({ payment_status: 'paid' }).sum('total_amount as total').first(),
      countByColumn('mpesa_transactions'),
      db('mpesa_transactions').where({ status: 'success' }).sum('amount as total').first(),
      countByColumn('service_bookings'),
      db('service_providers').count('id as count').first(),
      db('service_providers').where({ verified: false }).count('id as count').first(),
      bookingsPerDayLast30(),
      listingsByCountyTop10(),
    ]);

    res.json({
      users: { total: Number(totalUsers.count), byRole: usersByRole, suspended: Number(suspendedCount.count) },
      listings: { byStatus: listingsByStatus },
      agentLicences: { byStatus: licencesByStatus },
      bookings: { byStatus: bookingsByStatus, paidRevenue: Number(bookingsRevenue.total || 0) },
      mpesa: { byStatus: mpesaByStatus, successAmount: Number(mpesaSuccessAmount.total || 0) },
      serviceBookings: { byStatus: serviceBookingsByStatus },
      serviceProviders: { total: Number(providersTotal.count), unverified: Number(providersUnverified.count) },
      bookingsTrend, listingsByCounty,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Emails every active, non-paused alert whose criteria match a listing that
// just went live. `alerts.property_type` is deliberately NOT part of the
// match: POST /api/listings never actually captures that field (the column
// exists but nothing sets it, so it's always null on real listings) --
// matching on it would mean anyone who picked a specific type in their alert
// gets zero notifications, ever, which is worse than not filtering on it.
// Matches on the fields that are reliably populated: transaction type,
// price range, minimum bedrooms, and county.
async function notifyMatchingAlerts(listing, siteOrigin) {
  const alerts = await db('alerts as a')
    .join('users as u', 'a.user_id', 'u.id')
    .where('a.active', true)
    .where(function () { this.where('a.paused', false).orWhereNull('a.paused'); })
    .where('a.transaction_type', listing.type)
    .where(function () { this.whereNull('a.min_price').orWhere('a.min_price', '<=', listing.price); })
    .where(function () { this.whereNull('a.max_price').orWhere('a.max_price', '>=', listing.price); })
    .where(function () { this.whereNull('a.min_bedrooms').orWhere('a.min_bedrooms', '<=', listing.bedrooms || 0); })
    .where(function () { this.whereNull('a.location').orWhereRaw('a.location ILIKE ?', [listing.county]); })
    .select('a.id', 'a.name', 'a.notify_via', 'u.email', 'u.name as user_name');

  if (!alerts.length) return;

  const modePath = listing.type === 'rent' ? 'for-rent' : 'for-sale';
  const countyPath = listing.county ? `/${slugifyCounty(listing.county)}` : '';
  const listingsUrl = `${siteOrigin}/${modePath}${countyPath}`;

  for (const alert of alerts) {
    // notify_via is a real Postgres json column -- the pg driver already
    // hands it back as a parsed array, not a string (learned the hard way
    // on admin_audit_log.details earlier this session; not repeating it here).
    const channels = Array.isArray(alert.notify_via) ? alert.notify_via : ['email'];
    if (!channels.includes('email')) continue; // only email is actually wired up today -- sms/whatsapp/push are UI-only
    try {
      await sendMail({
        to: alert.email,
        subject: `New match for your alert "${alert.name}"`,
        text: `Hi ${alert.user_name || ''},\n\nA new listing just went live that matches your alert "${alert.name}":\n\n${listing.title}\nKES ${Number(listing.price).toLocaleString()} · ${listing.town || listing.area || ''}, ${listing.county}\n\nSee it here: ${listingsUrl}\n\nManage or pause this alert anytime from your dashboard.`,
      });
    } catch (err) {
      console.error(`Failed to send alert-match email for alert ${alert.id}:`, err.message || err);
    }
  }
}

const VALID_STATUSES = ['pending', 'live', 'rejected'];

// GET /api/admin/listings?status=pending — moderation queue
router.get('/listings', async (req, res) => {
  try {
    const status = VALID_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const rows = await db('listings as l')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('l.status', status)
      .orderBy('l.created_at', 'asc')
      .select('l.*', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/listings/:id/status — approve or reject
router.patch('/listings/:id/status', async (req, res) => {
  try {
    const { status } = req.body;
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
    }
    const listing = await db('listings').where({ id: req.params.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    const wasLive = listing.status === 'live';
    await db('listings').where({ id: req.params.id }).update({ status, updated_at: new Date() });
    await logAdminAction(db, req.user.id, 'listing.status', 'listing', listing.id, { from: listing.status, to: status });
    // Fire-and-forget: alert emails shouldn't make the admin's approve-click
    // wait on N SMTP round trips. Only on a genuine pending/rejected -> live
    // transition, so re-saving an already-live listing never re-notifies.
    if (status === 'live' && !wasLive) {
      const siteOrigin = `${req.protocol}://${req.get('host')}`;
      notifyMatchingAlerts({ ...listing, status }, siteOrigin).catch(err => console.error('notifyMatchingAlerts failed:', err.message || err));
    }
    res.json({ message: `Listing marked ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const LICENCE_STATUSES = ['pending', 'verified', 'rejected', 'expired'];

// GET /api/admin/agent-licences?status=pending — EARB verification queue
router.get('/agent-licences', async (req, res) => {
  try {
    const status = LICENCE_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const rows = await db('agent_licences as al')
      .join('agents as a', 'al.agent_id', 'a.id')
      .join('users as u', 'a.user_id', 'u.id')
      .where('al.status', status)
      .orderBy('al.created_at', 'asc')
      .select('al.*', 'a.agency_name', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/agent-licences/:id/status — approve or reject an EARB submission
router.patch('/agent-licences/:id/status', async (req, res) => {
  try {
    const { status, rejection_reason } = req.body;
    if (!LICENCE_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${LICENCE_STATUSES.join(', ')}` });
    }
    const licence = await db('agent_licences').where({ id: req.params.id }).first();
    if (!licence) return res.status(404).json({ error: 'Licence not found' });

    // agents.verified must move in lockstep with agent_licences.status -- a crash
    // between the two writes would otherwise leave them inconsistent, so both
    // updates happen inside one transaction rather than as two separate awaits.
    await db.transaction(async trx => {
      await trx('agent_licences').where({ id: req.params.id }).update({
        status,
        rejection_reason: status === 'rejected' ? (rejection_reason || null) : null,
        updated_at: new Date(),
      });
      await trx('agents').where({ id: licence.agent_id }).update({ verified: status === 'verified' });
      await logAdminAction(trx, req.user.id, 'agent_licence.status', 'agent_licence', licence.id, { from: licence.status, to: status, rejection_reason: rejection_reason || null });
    });
    res.json({ message: `Licence marked ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/admin/bookings?status=&payment_status=&search=&limit=&offset= — cross-user oversight.
// Deliberately read-only: no PATCH here. Letting admins directly flip
// payment_status/status would be a real fraud lever (fake a "paid" booking
// without an actual M-Pesa transaction); the safe primitives already exist
// (mpesa.js's /callback and /query), so this is visibility only for now.
router.get('/bookings', async (req, res) => {
  try {
    const { status, payment_status, search, limit = 50, offset = 0 } = req.query;
    let query = db('bookings as b')
      .leftJoin('users as u', 'b.user_id', 'u.id')
      .leftJoin('listings as l', 'b.listing_id', 'l.id');
    if (status) query = query.where('b.status', status);
    if (payment_status) query = query.where('b.payment_status', payment_status);
    if (search) {
      const s = `%${search}%`;
      query = query.where(w => w.whereILike('b.reference', s).orWhereILike('u.email', s).orWhereILike('u.name', s).orWhereILike('l.title', s));
    }
    const total = await query.clone().count('b.id as count').first();
    const rows = await query.clone()
      .orderBy('b.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('b.*', 'u.name as user_name', 'u.email as user_email', 'l.title as listing_title');
    res.json({ total: Number(total.count), data: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/admin/mpesa-transactions?status=&search=&limit=&offset= — cross-user oversight.
// Also read-only -- same reasoning as bookings above, and mpesa_transactions
// is meant to mirror Safaricom's own record of what happened, which an admin
// editing it would undermine.
router.get('/mpesa-transactions', async (req, res) => {
  try {
    const { status, search, limit = 50, offset = 0 } = req.query;
    let query = db('mpesa_transactions as m').leftJoin('bookings as b', 'm.booking_id', 'b.id');
    if (status) query = query.where('m.status', status);
    if (search) {
      const s = `%${search}%`;
      query = query.where(w => w.whereILike('m.phone', s).orWhereILike('m.mpesa_receipt', s).orWhereILike('m.checkout_request_id', s).orWhereILike('b.reference', s));
    }
    const total = await query.clone().count('m.id as count').first();
    const rows = await query.clone()
      .orderBy('m.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('m.*', 'b.reference as booking_reference');
    res.json({ total: Number(total.count), data: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/admin/service-providers?verified=&search=&limit=&offset= — verification queue.
// Unlike agent licences, providers have no separate submission/document table --
// POST /api/services/market/providers already leaves verified:false with no
// way to ever flip it, so this is a straight boolean toggle, not a status workflow.
router.get('/service-providers', async (req, res) => {
  try {
    const { search, verified, limit = 50, offset = 0 } = req.query;
    let query = db('service_providers as sp').join('users as u', 'sp.user_id', 'u.id');
    if (search) {
      const s = `%${search}%`;
      query = query.where(b => b.whereILike('sp.name', s).orWhereILike('u.email', s).orWhereILike('sp.location', s));
    }
    if (verified === 'true' || verified === 'false') query = query.where('sp.verified', verified === 'true');

    const total = await query.clone().count('sp.id as count').first();
    const rows = await query.clone()
      .orderBy('sp.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('sp.*', 'u.email as user_email');
    res.json({ total: Number(total.count), data: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/service-providers/:id/verify — body: { verified: boolean }
router.patch('/service-providers/:id/verify', async (req, res) => {
  try {
    const { verified } = req.body;
    if (typeof verified !== 'boolean') return res.status(400).json({ error: 'verified must be a boolean' });
    const provider = await db('service_providers').where({ id: req.params.id }).first();
    if (!provider) return res.status(404).json({ error: 'Service provider not found' });
    await db('service_providers').where({ id: req.params.id }).update({ verified });
    await logAdminAction(db, req.user.id, 'service_provider.verify', 'service_provider', provider.id, { from: provider.verified, to: verified });
    res.json({ message: verified ? 'Provider verified' : 'Provider verification revoked' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const USER_ROLES = ['buyer', 'agent', 'landlord', 'provider', 'admin'];

// GET /api/admin/users?search=&role=&suspended=&limit=&offset= — user directory
router.get('/users', async (req, res) => {
  try {
    const { search, role, suspended, limit = 50, offset = 0 } = req.query;
    let query = db('users');
    if (search) {
      const s = `%${search}%`;
      query = query.where(b => b.whereILike('name', s).orWhereILike('email', s));
    }
    if (role && USER_ROLES.includes(role)) query = query.where({ role });
    if (suspended === 'true' || suspended === 'false') query = query.where({ suspended: suspended === 'true' });

    const total = await query.clone().count('id as count').first();
    const rows = await query.clone()
      .orderBy('created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('id', 'name', 'email', 'phone', 'role', 'provider', 'verified', 'suspended', 'created_at');
    res.json({ total: Number(total.count), data: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/users/:id/suspend — body: { suspended: boolean }
router.patch('/users/:id/suspend', async (req, res) => {
  try {
    const { suspended } = req.body;
    if (typeof suspended !== 'boolean') return res.status(400).json({ error: 'suspended must be a boolean' });
    if (Number(req.params.id) === req.user.id) {
      return res.status(400).json({ error: 'You cannot suspend your own account' });
    }
    const user = await db('users').where({ id: req.params.id }).first();
    if (!user) return res.status(404).json({ error: 'User not found' });

    // No token_version bump needed here -- requireAuth already re-reads
    // `suspended` fresh from the DB on every request, so this alone kills an
    // active session immediately. Bumping token_version too would make
    // requireAuth's stale-token_version check fire first, masking the specific
    // "suspended" error behind a generic "invalid token" 401.
    await db('users').where({ id: req.params.id }).update({ suspended });
    await logAdminAction(db, req.user.id, 'user.suspend', 'user', user.id, { from: user.suspended, to: suspended });
    res.json({ message: suspended ? 'User suspended' : 'User reactivated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/users/:id/role — body: { role }
router.patch('/users/:id/role', async (req, res) => {
  try {
    const { role } = req.body;
    if (!USER_ROLES.includes(role)) return res.status(400).json({ error: `role must be one of: ${USER_ROLES.join(', ')}` });
    if (Number(req.params.id) === req.user.id) {
      return res.status(400).json({ error: 'You cannot change your own role' });
    }
    const user = await db('users').where({ id: req.params.id }).first();
    if (!user) return res.status(404).json({ error: 'User not found' });

    // Bump token_version so a role change takes effect immediately -- an
    // already-issued token still carries the old role in its JWT payload
    // otherwise, until it naturally expires.
    await db('users').where({ id: req.params.id }).update({ role, token_version: db.raw('token_version + 1') });
    await logAdminAction(db, req.user.id, 'user.role', 'user', user.id, { from: user.role, to: role });
    res.json({ message: `Role changed to ${role}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
