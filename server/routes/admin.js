import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { sendMail } from '../mailer.js';
import { slugifyCounty } from '../seo.js';
import { LANDLORD_MONTHLY_PREMIUM_KES } from './mpesa.js';
import { reverseLedgerTransaction, postLedgerTransaction } from '../ledger.js';
import { notifyUser } from '../notify.js';
import { initiateB2C } from '../mpesaB2C.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');

router.use(requireAuth, requireRole('admin'));

async function countByColumn(table, column = 'status') {
  const rows = await db(table).select(column).count('* as count').groupBy(column);
  return rows.reduce((acc, r) => { acc[r[column]] = Number(r.count); return acc; }, {});
}

// Adds a `summary` object to any admin list route: one or more category
// breakdowns (status, role, action type...), an optional realized-revenue
// total, and a zero-filled 30-day daily volume trend -- always scoped to the
// SAME filters already applied to `baseQuery`, so the summary a search/filter
// narrows down always matches what's actually on screen, not the whole
// table. `baseQuery` must be a knex query builder with filters applied but
// .select()/.orderBy()/.limit() not yet called -- every aggregate here runs
// against its own .clone(), so the caller's own query is never mutated or
// consumed by this call.
async function computeListSummary(baseQuery, { breakdowns = [], revenue = null, dateColumn = 'created_at' } = {}) {
  const summary = {};
  for (const { column, label } of breakdowns) {
    const rows = await baseQuery.clone().select(column).count('* as count').groupBy(column);
    summary[label || column] = rows.reduce((acc, r) => {
      const key = r[column] === null || r[column] === undefined ? 'none' : String(r[column]);
      acc[key] = Number(r.count);
      return acc;
    }, {});
  }
  if (revenue) {
    let q = baseQuery.clone();
    if (revenue.apply) q = revenue.apply(q);
    const total = await q.sum(`${revenue.column} as total`).first();
    summary.revenue = Number(total.total) || 0;
  }
  if (dateColumn) {
    const trendRows = await baseQuery.clone()
      .where(dateColumn, '>=', db.raw("now() - interval '30 days'"))
      .select(db.raw(`to_char(date_trunc('day', ${dateColumn}), 'YYYY-MM-DD') as day`))
      .count('* as count')
      .groupBy('day');
    const byDay = trendRows.reduce((acc, r) => { acc[r.day] = Number(r.count); return acc; }, {});
    const trend = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - i);
      const key = d.toISOString().slice(0, 10);
      trend.push({ day: key, count: byDay[key] || 0 });
    }
    summary.trend = trend;
  }
  return summary;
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
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'a.action', label: 'action' }], dateColumn: 'a.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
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
    .select('a.id', 'a.user_id', 'a.name', 'a.notify_via', 'u.email', 'u.name as user_name');

  if (!alerts.length) return;

  const modePath = listing.type === 'rent' ? 'for-rent' : 'for-sale';
  const countyPath = listing.county ? `/${slugifyCounty(listing.county)}` : '';
  const listingsUrl = `${siteOrigin}/${modePath}${countyPath}`;

  for (const alert of alerts) {
    // In-app is always on -- unlike email, there's no opt-out preference for
    // it today, and surfacing a match in the bell icon costs the user
    // nothing the way an unwanted email would.
    await notifyUser(db, {
      userId: alert.user_id, type: 'alert_match', link: 'alerts',
      text: `New match for your alert "${alert.name}": ${listing.title}`,
    }).catch(err => console.error(`Failed to create alert-match notification for alert ${alert.id}:`, err.message || err));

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

function median(nums) {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Flags a pending listing's price as implausible against OTHER real live
// listings in the same county/type/currency -- never an external benchmark,
// since no real market-data source exists in this app yet. Silent (null)
// below a 5-comparable minimum: too small a sample for a median to mean
// anything. Threshold is a multiplier of the median rather than a stddev --
// comparable groups here are small (tens, not thousands), so a z-score is
// unstable and assumes a normality this data doesn't have.
function computePriceFlag(listing, liveListings) {
  const comparables = liveListings.filter(l =>
    l.id !== listing.id && l.county === listing.county && l.type === listing.type && l.price_unit === listing.price_unit
  );
  if (comparables.length < 5) return null;
  const comparableMedian = median(comparables.map(l => Number(l.price)));
  if (!comparableMedian) return null;
  const ratio = Number(listing.price) / comparableMedian;
  if (ratio <= 3 && ratio >= 1 / 3) return null;
  return { comparableMedian, comparableCount: comparables.length, ratio: Number(ratio.toFixed(2)), direction: ratio > 3 ? 'high' : 'low' };
}

function normalizeWords(text) {
  return new Set(String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean));
}

function jaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const x of setA) if (setB.has(x)) intersection++;
  const union = setA.size + setB.size - intersection;
  return union ? intersection / union : 0;
}

// Flags photo/description overlap with a DIFFERENT agent's listing -- the
// copy-paste scam pattern. Same-agent reuse (shared building photos, a
// relist) is normal and deliberately not flagged. Checked against listings
// of any status, not just live, since a copy could be submitted while both
// are still pending.
function computeDuplicateFlags(listing, allListings) {
  const others = allListings.filter(l => l.id !== listing.id && l.agent_id !== listing.agent_id);
  const myPhotos = new Set([listing.cover_photo, ...(Array.isArray(listing.photos) ? listing.photos : [])].filter(Boolean));

  let duplicatePhotos = null;
  if (myPhotos.size) {
    for (const other of others) {
      const otherPhotos = [other.cover_photo, ...(Array.isArray(other.photos) ? other.photos : [])].filter(Boolean);
      const shared = otherPhotos.filter(p => myPhotos.has(p));
      if (shared.length) { duplicatePhotos = { listingId: other.id, listingTitle: other.title, sharedCount: shared.length }; break; }
    }
  }

  let duplicateDescription = null;
  const myDesc = String(listing.description || '');
  if (myDesc.length >= 30) {
    const myWords = normalizeWords(myDesc);
    for (const other of others) {
      const otherDesc = String(other.description || '');
      if (otherDesc.length < 30) continue;
      const similarity = jaccard(myWords, normalizeWords(otherDesc));
      if (similarity >= 0.6) { duplicateDescription = { listingId: other.id, listingTitle: other.title, similarity: Number(similarity.toFixed(2)) }; break; }
    }
  }

  return { duplicatePhotos, duplicateDescription };
}

// GET /api/admin/listings?status=pending — moderation queue
router.get('/listings', async (req, res) => {
  try {
    const status = VALID_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('listings as l').join('users as u', 'l.agent_id', 'u.id').where('l.status', status);
    const total = await query.clone().count('l.id as count').first();
    const rows = await query.clone()
      .orderBy('l.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('l.*', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');

    // Fraud/plausibility signals -- computed fresh on every request, never
    // persisted (see IMPLEMENTATION_PLAN.md: a stored flag would go stale as
    // comparables change, and could wrongly collide with real document
    // verification later). Only worth computing for the pending queue, which
    // is the only place an admin acts on them.
    if (status === 'pending' && rows.length) {
      const [liveListings, allListings] = await Promise.all([
        db('listings').where({ status: 'live' }).select('id', 'county', 'type', 'price', 'price_unit'),
        db('listings').select('id', 'title', 'agent_id', 'cover_photo', 'photos', 'description').orderBy('id', 'asc'),
      ]);
      for (const row of rows) {
        const { duplicatePhotos, duplicateDescription } = computeDuplicateFlags(row, allListings);
        row.flags = { price: computePriceFlag(row, liveListings), duplicatePhotos, duplicateDescription };
      }
    }

    // Breakdown deliberately comes from the UNFILTERED table, not the current
    // status filter -- for a one-status-at-a-time queue like this, "100% of
    // what I'm looking at is 'pending'" is a useless breakdown; "23 pending,
    // 340 live, 12 rejected" (the real distribution across every status) is
    // what actually helps an admin gauge queue size at a glance.
    const summary = await computeListSummary(db('listings'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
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
    if (status !== listing.status) {
      await notifyUser(db, {
        // 'my-dashboard' -- the owner may be an agent or a landlord, and only
        // the client knows which of its own two dashboards that resolves to.
        userId: listing.agent_id, type: 'listing_status', link: 'my-dashboard',
        text: `Your listing "${listing.title}" was marked ${status}${status === 'rejected' ? ' — check it for details' : ''}.`,
      });
    }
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

// GET /api/admin/commissions?status=pending — commission verification queue.
// Verifying is the only thing that ever moves real money here (an immediate
// ledger credit to the agent, per HOLD_POLICY) -- replacing the old agent
// self-service PATCH /api/crm/commissions/:id/paid, which required nothing
// to actually be checked before an agent marked their own deal paid.
const COMMISSION_STATUSES = ['pending', 'verified', 'rejected'];

router.get('/commissions', async (req, res) => {
  try {
    const status = COMMISSION_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('commissions as c').join('users as u', 'c.agent_id', 'u.id').where('c.status', status);
    const total = await query.clone().count('c.id as count').first();
    const rows = await query.clone()
      .orderBy('c.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('c.*', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    const summary = await computeListSummary(db('commissions'), {
      breakdowns: [{ column: 'status', label: 'status' }],
      revenue: { column: 'commission_amount', apply: q => q.where('status', 'verified') },
      dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/commissions/:id/status — verify or reject a self-reported
// commission deal. A verified commission is terminal here: unwinding a
// posted ledger credit needs a real reversal, not a plain status flip (the
// unique(source_table,source_id,type) constraint would otherwise silently
// no-op a later re-verification attempt without ever re-crediting the
// agent), so that path isn't exposed as a simple PATCH like the
// licence/verification queues allow.
router.patch('/commissions/:id/status', async (req, res) => {
  try {
    const { status, rejection_reason } = req.body;
    if (!COMMISSION_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${COMMISSION_STATUSES.join(', ')}` });
    }
    const commission = await db('commissions').where({ id: req.params.id }).first();
    if (!commission) return res.status(404).json({ error: 'Commission not found' });
    if (commission.status === 'verified') {
      return res.status(409).json({ error: 'A verified commission cannot be changed here' });
    }

    if (status === 'verified') {
      await db.transaction(async trx => {
        await trx('commissions').where({ id: commission.id }).update({
          status: 'verified', paid_date: new Date(), rejection_reason: null, updated_at: new Date(),
        });
        // Counterparty is 'platform', not 'mpesa_suspense' -- unlike a booking
        // or service job, there's no real M-Pesa collection backing this
        // credit (the underlying sale may have closed entirely off-platform).
        // The platform account absorbing the debit is what makes this a real,
        // auditable liability the business owes the agent, not phantom money.
        await postLedgerTransaction(trx, {
          type: 'commission', sourceTable: 'commissions', sourceId: commission.id,
          amount: commission.commission_amount, commissionRate: commission.commission_rate,
          entries: [
            { ownerType: 'platform', ownerId: null, direction: 'debit', amount: commission.commission_amount },
            { ownerType: 'user', ownerId: commission.agent_id, direction: 'credit', amount: commission.commission_amount },
          ],
        });
        await logAdminAction(trx, req.user.id, 'commission.verify', 'commission', commission.id, { amount: commission.commission_amount });
        await notifyUser(trx, {
          userId: commission.agent_id, type: 'commission_status', link: 'agent-dashboard',
          text: `Your ${commission.deal_type} commission was verified and credited to your balance.`,
        });
      });
      return res.json({ message: "Commission verified and credited to the agent's balance" });
    }

    // 'pending' or 'rejected' -- neither ever touches the ledger.
    await db('commissions').where({ id: commission.id }).update({
      status, rejection_reason: status === 'rejected' ? (rejection_reason || null) : null, updated_at: new Date(),
    });
    await logAdminAction(db, req.user.id, 'commission.status', 'commission', commission.id, { from: commission.status, to: status, rejection_reason: rejection_reason || null });
    if (status === 'rejected') {
      await notifyUser(db, {
        userId: commission.agent_id, type: 'commission_status', link: 'agent-dashboard',
        text: `Your ${commission.deal_type} commission submission was rejected — check it for details.`,
      });
    }
    res.json({ message: `Commission marked ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const LICENCE_STATUSES = ['pending', 'verified', 'rejected', 'expired'];

// GET /api/admin/agent-licences?status=pending — EARB verification queue
router.get('/agent-licences', async (req, res) => {
  try {
    const status = LICENCE_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('agent_licences as al')
      .join('agents as a', 'al.agent_id', 'a.id')
      .join('users as u', 'a.user_id', 'u.id')
      .where('al.status', status);
    const total = await query.clone().count('al.id as count').first();
    const rows = await query.clone()
      .orderBy('al.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('al.*', 'a.agency_name', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    const summary = await computeListSummary(db('agent_licences'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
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
      const agent = await trx('agents').where({ id: licence.agent_id }).first();
      await notifyUser(trx, {
        userId: agent?.user_id, type: 'agent_licence_status', link: 'agent-dashboard',
        text: `Your EARB licence submission was marked ${status}${status === 'rejected' ? ' — check it for details' : ''}.`,
      });
    });
    res.json({ message: `Licence marked ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const LISTING_VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'];

// GET /api/admin/listing-verifications?status=pending — ownership-proof review queue
router.get('/listing-verifications', async (req, res) => {
  try {
    const status = LISTING_VERIFICATION_STATUSES.includes(req.query.status) ? req.query.status : 'pending';
    const { limit = 50, offset = 0 } = req.query;
    let query = db('listing_verifications as lv')
      .join('listings as l', 'lv.listing_id', 'l.id')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('lv.status', status);
    const total = await query.clone().count('lv.id as count').first();
    const rows = await query.clone()
      .orderBy('lv.created_at', 'asc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('lv.*', 'l.title as listing_title', 'l.county', 'l.town', 'l.price',
        'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');
    const summary = await computeListSummary(db('listing_verifications'), {
      breakdowns: [{ column: 'status', label: 'status' }], dateColumn: 'created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/listing-verifications/:id/status — approve or reject an
// ownership-document submission. Extends the agent_licences/agents.verified
// lockstep pattern to three columns: the verification row itself, plus
// listings.verified and listings.verification_tier, all in one transaction.
router.patch('/listing-verifications/:id/status', async (req, res) => {
  try {
    const { status, rejection_reason } = req.body;
    if (!LISTING_VERIFICATION_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${LISTING_VERIFICATION_STATUSES.join(', ')}` });
    }
    const verification = await db('listing_verifications').where({ id: req.params.id }).first();
    if (!verification) return res.status(404).json({ error: 'Verification submission not found' });

    await db.transaction(async trx => {
      await trx('listing_verifications').where({ id: req.params.id }).update({
        status,
        rejection_reason: status === 'rejected' ? (rejection_reason || null) : null,
        reviewed_by: req.user.id,
        reviewed_at: new Date(),
        updated_at: new Date(),
      });
      await trx('listings').where({ id: verification.listing_id }).update({
        verified: status === 'verified',
        verification_tier: status,
      });
      await logAdminAction(trx, req.user.id, 'listing_verification.status', 'listing_verification', verification.id, { from: verification.status, to: status, rejection_reason: rejection_reason || null });
      await notifyUser(trx, {
        userId: verification.submitted_by, type: 'listing_verification_status', link: 'my-dashboard',
        text: `Your ownership document submission was marked ${status}${status === 'rejected' ? ' — check it for details' : ''}.`,
      });
    });
    res.json({ message: `Verification marked ${status}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/admin/listing-verifications/:id/file — admin document download.
// Deliberately no submitted_by/landlord_id filter on the query: this is the
// fix for a real bug found in server/routes/landlord.js's equivalent route,
// where filtering by the caller's own id means an admin can never open a
// document submitted by someone else. This route is already admin-only via
// the router-level requireRole('admin') above, so no such filter is needed.
router.get('/listing-verifications/:id/file', async (req, res) => {
  try {
    const doc = await db('listing_verifications').where({ id: req.params.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const absPath = path.join(ROOT, doc.file_path);
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'File missing on server' });
    res.download(absPath, doc.filename);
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
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'b.status', label: 'status' }, { column: 'b.payment_status', label: 'payment_status' }],
      revenue: { column: 'b.total_amount', apply: q => q.where('b.payment_status', 'paid') },
      dateColumn: 'b.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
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
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'm.status', label: 'status' }],
      revenue: { column: 'm.amount', apply: q => q.where('m.status', 'success') },
      dateColumn: 'm.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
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
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'sp.verified', label: 'verified' }],
      dateColumn: 'sp.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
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
    await notifyUser(db, {
      userId: provider.user_id, type: 'service_provider_verify', link: 'provider-dashboard',
      text: verified ? 'You are now a verified provider and visible in the marketplace.' : 'Your provider verification was revoked.',
    });
    res.json({ message: verified ? 'Provider verified' : 'Provider verification revoked' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/landlords/:userId/subscription — body: { active: boolean }
// Admin-side half of subscription enrollment -- the landlord's own self-serve
// toggle lives at POST /api/landlord/subscription/subscribe|cancel, and both
// land on the exact same landlord_subscriptions row (unique on landlord_id).
router.patch('/landlords/:userId/subscription', async (req, res) => {
  try {
    const { active } = req.body;
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'active must be a boolean' });
    const landlord = await db('users').where({ id: req.params.userId, role: 'landlord' }).first();
    if (!landlord) return res.status(404).json({ error: 'Landlord not found' });

    if (active) {
      if (!LANDLORD_MONTHLY_PREMIUM_KES) return res.status(400).json({ error: 'Rent collection premium is not yet configured' });
      const existing = await db('landlord_subscriptions').where({ landlord_id: landlord.id }).first();
      if (existing) {
        await db('landlord_subscriptions').where({ id: existing.id }).update({
          status: 'active', amount: LANDLORD_MONTHLY_PREMIUM_KES,
          next_charge_at: db.raw("now() + interval '1 month'"), updated_at: new Date(),
        });
      } else {
        await db('landlord_subscriptions').insert({
          landlord_id: landlord.id, amount: LANDLORD_MONTHLY_PREMIUM_KES, status: 'active',
          next_charge_at: db.raw("now() + interval '1 month'"),
        });
      }
    } else {
      await db('landlord_subscriptions').where({ landlord_id: landlord.id }).update({ status: 'lapsed', updated_at: new Date() });
    }
    await logAdminAction(db, req.user.id, 'landlord_subscription.set', 'user', landlord.id, { active });
    res.json({ message: active ? 'Landlord subscription activated' : 'Landlord subscription deactivated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/admin/payouts?status=pending_approval — same list/paginate idiom
// as the other oversight lists in this file (see /mpesa-transactions-style
// routes above).
router.get('/payouts', async (req, res) => {
  try {
    const { status, limit = 50, offset = 0 } = req.query;
    let query = db('payout_requests as p').join('users as u', 'p.requested_by', 'u.id');
    if (status) query = query.where('p.status', status);
    const total = await query.clone().count('p.id as count').first();
    const rows = await query.clone()
      .orderBy('p.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('p.*', 'u.name as requester_name', 'u.email as requester_email');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'p.status', label: 'status' }],
      revenue: { column: 'p.amount', apply: q => q.where('p.status', 'completed') },
      dateColumn: 'p.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/payouts/:id/approve — fires the real B2C request. The
// ledger debit already happened at request time (see POST /api/payouts), so
// this only ever moves money that's already reserved -- approval can never
// itself create a double-spend.
router.patch('/payouts/:id/approve', async (req, res) => {
  try {
    const payout = await db('payout_requests').where({ id: req.params.id }).first();
    if (!payout) return res.status(404).json({ error: 'Payout request not found' });
    if (payout.status !== 'pending_approval') return res.status(409).json({ error: `Cannot approve a payout in status '${payout.status}'` });

    await db('payout_requests').where({ id: payout.id }).update({ status: 'processing', approved_by: req.user.id, approved_at: new Date() });
    try {
      const result = await initiateB2C({ amount: payout.amount, phone: payout.destination_phone, remarks: 'OMARI payout', occasionRef: `PAYOUT-${payout.id}` });
      await db('payout_requests').where({ id: payout.id }).update({
        mpesa_conversation_id: result.ConversationID, mpesa_originator_conversation_id: result.OriginatorConversationID,
      });
    } catch (err) {
      await reverseLedgerTransaction(db, payout.ledger_transaction_id, { createdBy: req.user.id, notes: 'B2C initiation failed after approval' });
      await db('payout_requests').where({ id: payout.id }).update({ status: 'failed', failure_reason: err.message });
      await logAdminAction(db, req.user.id, 'payout.approve_failed', 'payout_request', payout.id, { error: err.message });
      await notifyUser(db, {
        userId: payout.requested_by, type: 'payout_status', link: 'my-dashboard',
        text: `Your KES ${Number(payout.amount).toLocaleString()} payout failed to send and the funds were released back to your balance.`,
      });
      return res.status(502).json({ error: 'Approved, but B2C initiation failed -- funds released back to the requester', details: err.message });
    }
    await logAdminAction(db, req.user.id, 'payout.approve', 'payout_request', payout.id, { amount: payout.amount });
    await notifyUser(db, {
      userId: payout.requested_by, type: 'payout_status', link: 'my-dashboard',
      text: `Your KES ${Number(payout.amount).toLocaleString()} payout was approved and is on its way.`,
    });
    res.json({ message: 'Payout approved and initiated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/payouts/:id/reject — releases the reserved funds back to
// the requester's available balance via a ledger reversal, same as a failed
// B2C attempt would.
router.patch('/payouts/:id/reject', async (req, res) => {
  try {
    const payout = await db('payout_requests').where({ id: req.params.id }).first();
    if (!payout) return res.status(404).json({ error: 'Payout request not found' });
    if (payout.status !== 'pending_approval') return res.status(409).json({ error: `Cannot reject a payout in status '${payout.status}'` });

    const reason = req.body?.reason || 'Rejected by admin';
    await db('payout_requests').where({ id: payout.id }).update({ status: 'rejected', failure_reason: reason });
    await reverseLedgerTransaction(db, payout.ledger_transaction_id, { createdBy: req.user.id, notes: reason });
    await logAdminAction(db, req.user.id, 'payout.reject', 'payout_request', payout.id, { reason });
    await notifyUser(db, {
      userId: payout.requested_by, type: 'payout_status', link: 'my-dashboard',
      text: `Your KES ${Number(payout.amount).toLocaleString()} payout was rejected and the funds were released back to your balance.`,
    });
    res.json({ message: 'Payout rejected and funds released' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/admin/ledger/accounts — read-only reconciliation view. Same
// "no PATCH, ever" philosophy as the rest of this file's oversight routes: a
// posted ledger entry is never directly editable, only reversible.
router.get('/ledger/accounts', async (req, res) => {
  try {
    const { owner_type, limit = 50, offset = 0 } = req.query;
    let query = db('ledger_accounts as la')
      .leftJoin('users as u', function () { this.on('la.owner_id', '=', 'u.id').andOnVal('la.owner_type', '=', 'user'); });
    if (owner_type) query = query.where('la.owner_type', owner_type);
    const total = await query.clone().count('la.id as count').first();
    const rows = await query.clone()
      .orderBy('la.id').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('la.*', 'u.name as owner_name', 'u.email as owner_email');
    // No dateColumn -- accounts aren't created on any meaningful cadence, so a
    // "volume over time" trend for this one wouldn't mean anything.
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'la.owner_type', label: 'owner_type' }],
      dateColumn: null,
    });
    const balanceTotals = await query.clone()
      .sum({ available: 'la.available_balance', pending: 'la.pending_balance' }).first();
    summary.totalAvailable = Number(balanceTotals.available) || 0;
    summary.totalPending = Number(balanceTotals.pending) || 0;
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/admin/ledger/transactions — read-only reconciliation view.
router.get('/ledger/transactions', async (req, res) => {
  try {
    const { type, status, source_table, limit = 50, offset = 0 } = req.query;
    let query = db('ledger_transactions');
    if (type) query = query.where({ type });
    if (status) query = query.where({ status });
    if (source_table) query = query.where({ source_table });
    const total = await query.clone().count('id as count').first();
    const rows = await query.clone()
      .orderBy('created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0);
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'type', label: 'type' }, { column: 'status', label: 'status' }],
      revenue: { column: 'amount', apply: q => q.where('status', 'posted') },
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/admin/ledger/reconcile — recomputes real sums straight from
// ledger_entries and diffs them against the materialized available_balance/
// pending_balance columns on each account. A standing safety net against the
// cached columns and the append-only entry history ever silently drifting
// apart, given this is money-critical cached state.
router.get('/ledger/reconcile', async (req, res) => {
  try {
    const accounts = await db('ledger_accounts');
    const drifted = [];
    for (const account of accounts) {
      const sums = await db('ledger_entries')
        .where({ account_id: account.id })
        .select('balance_state', db.raw("sum(case when direction = 'credit' then amount else -amount end) as net"))
        .groupBy('balance_state');
      const computed = { available: 0, pending: 0 };
      for (const s of sums) computed[s.balance_state] = Number(s.net) || 0;
      const actual = { available: Number(account.available_balance), pending: Number(account.pending_balance) };
      if (Math.abs(computed.available - actual.available) > 0.01 || Math.abs(computed.pending - actual.pending) > 0.01) {
        drifted.push({ account_id: account.id, owner_type: account.owner_type, owner_id: account.owner_id, computed, actual });
      }
    }
    res.json({ checked: accounts.length, drifted_count: drifted.length, drifted });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

const USER_ROLES = ['buyer', 'agent', 'landlord', 'provider', 'admin'];

// GET /api/admin/users?search=&role=&suspended=&limit=&offset= — user directory
router.get('/users', async (req, res) => {
  try {
    const { search, role, suspended, limit = 50, offset = 0 } = req.query;
    let query = db('users as u');
    if (search) {
      const s = `%${search}%`;
      query = query.where(b => b.whereILike('u.name', s).orWhereILike('u.email', s));
    }
    if (role && USER_ROLES.includes(role)) query = query.where({ 'u.role': role });
    if (suspended === 'true' || suspended === 'false') query = query.where({ 'u.suspended': suspended === 'true' });

    const total = await query.clone().count('u.id as count').first();
    const rows = await query.clone()
      // Left join only matters for landlord rows -- everyone else's subscription_status
      // comes back null, which the frontend already treats as "not subscribed".
      .leftJoin('landlord_subscriptions as ls', 'u.id', 'ls.landlord_id')
      .orderBy('u.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('u.id', 'u.name', 'u.email', 'u.phone', 'u.role', 'u.provider', 'u.verified', 'u.suspended', 'u.created_at', 'ls.status as subscription_status');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'u.role', label: 'role' }, { column: 'u.suspended', label: 'suspended' }],
      dateColumn: 'u.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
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
