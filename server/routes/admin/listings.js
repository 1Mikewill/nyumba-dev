import { Router } from 'express';
import { db } from '../../db.js';
import { sendMail } from '../../mailer.js';
import { renderEmailHtml, escapeHtml } from '../../emailTemplates.js';
import { slugifyCounty } from '../../seo.js';
import { notifyUser } from '../../notify.js';
import { featuringStatusByUser, listingFeaturingDecision } from '../../featuring.js';
import { featuringAllowed, FEATURING_ADMIN_BLOCKED_MESSAGE } from '../../../shared/featuring.js';
import { createLeadForAgent } from '../../leads.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { emitAdminDecision } from './realtime.js';

const router = Router();

// WI-13 (Property Alerts removal): this mirrors the old Alerts feature's
// matching mechanism against `requests` instead of `alerts` -- a buyer who
// posted an open Property Request gets the same notification a saved alert
// would have produced. WI-13 had already written this replacement but left
// the old matcher (`notifyMatchingAlerts`, against the `alerts` table)
// running side by side with it indefinitely -- still emailing real users
// about a feature with no surviving UI. That old matcher is now removed
// and every existing alert row has been migrated into an equivalent
// `requests` row instead (see scripts/migrate-alerts-to-requests.js). The
// `alerts` table itself is left in place, unused, for now -- dropping it
// is a separate decision.
// Same property_type exclusion as the old matcher had, same reason (the
// column is never actually set on real listings). requests has no
// per-channel preference field the way alerts.notify_via did, so email is
// sent unconditionally here, matching the doc's own "email at minimum"
// requirement.
async function notifyMatchingRequests(listing, siteOrigin) {
  const requests = await db('requests as r')
    .join('users as u', 'r.user_id', 'u.id')
    .where('r.status', 'open')
    .where('r.req_type', listing.type)
    .where(function () { this.whereNull('r.budget_min').orWhere('r.budget_min', '<=', listing.price); })
    .where(function () { this.whereNull('r.budget_max').orWhere('r.budget_max', '>=', listing.price); })
    .where(function () { this.whereNull('r.min_bedrooms').orWhere('r.min_bedrooms', '<=', listing.bedrooms || 0); })
    .where(function () { this.whereNull('r.location').orWhereRaw('r.location ILIKE ?', [listing.county]); })
    .select('r.id', 'r.user_id', 'r.req_type', 'r.budget_min', 'r.budget_max', 'r.location', 'u.email', 'u.name as user_name');

  if (!requests.length) return;

  const modePath = listing.type === 'rent' ? 'for-rent' : 'for-sale';
  const countyPath = listing.county ? `/${slugifyCounty(listing.county)}` : '';
  const listingsUrl = `${siteOrigin}/${modePath}${countyPath}`;

  for (const request of requests) {
    await notifyUser(db, {
      userId: request.user_id, type: 'request_match', link: 'requests',
      text: `New match for your property request: ${listing.title}`,
    }).catch(err => console.error(`Failed to create request-match notification for request ${request.id}:`, err.message || err));

    await createLeadForAgent(db, {
      agentId: listing.agent_id, buyerId: request.user_id, source: 'request',
      propertyType: listing.property_type, preferredLocation: request.location || listing.county,
      budgetMin: request.budget_min, budgetMax: request.budget_max,
      matchedListingId: listing.id,
      notes: `Posted a property request matching your new listing "${listing.title}".`,
    }).catch(err => console.error(`Failed to create lead for agent ${listing.agent_id} from request match:`, err.message || err));

    if (!request.email) continue;
    try {
      const priceLabel = `KES ${Number(listing.price).toLocaleString()}`;
      const locationLabel = `${listing.town || listing.area || ''}, ${listing.county}`;
      await sendMail({
        to: request.email,
        subject: 'New match for your property request',
        text: `Hi ${request.user_name || ''},\n\nA new listing just went live that matches your property request:\n\n${listing.title}\n${priceLabel} · ${locationLabel}\n\nSee it here: ${listingsUrl}`,
        html: renderEmailHtml({
          preheader: `New match: ${listing.title}`,
          heading: 'A new listing matches your property request',
          bodyHtml: `Hi ${escapeHtml(request.user_name || '')},<br><br>A new listing just went live that matches your property request:<br><br>`
            + `<strong>${escapeHtml(listing.title)}</strong><br>${escapeHtml(priceLabel)} &middot; ${escapeHtml(locationLabel)}<br><br>`
            + `See your full request and this match from your dashboard.`,
          ctaText: 'View Listing',
          ctaUrl: listingsUrl,
        }),
      });
    } catch (err) {
      console.error(`Failed to send request-match email for request ${request.id}:`, err.message || err);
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
      .select('l.*', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone', 'u.role as agent_role');

    // Any type of listing can be featured. An agent's listing needs their
    // EARB licence verified, or an admin's approval (shared/featuring.js), so
    // the admin sees the licence status and whether featuring is approved
    // for that agent.
    const agentUserIds = [...new Set(rows.filter(r => r.agent_role === 'agent').map(r => r.agent_id))];
    if (agentUserIds.length) {
      const statuses = await featuringStatusByUser(db, agentUserIds);
      for (const row of rows) {
        const s = row.agent_role === 'agent' && statuses.get(row.agent_id);
        if (!s) continue;
        row.agent_earb_status = s.earbStatus;
        row.agent_featuring_override = s.agentOverride;
        row.featuring_allowed = featuringAllowed({ ...s, listingOverride: !!row.featured_override });
      }
    }

    // Fraud/plausibility signals -- computed fresh on every request, never
    // persisted (see docs/IMPLEMENTATION_PLAN.md: a stored flag would go stale as
    // comparables change, and could wrongly collide with real document
    // verification later). Only worth computing for the pending queue, which
    // is the only place an admin acts on them.
    if (status === 'pending' && rows.length) {
      const [liveListings, allListings] = await Promise.all([
        db('listings').where({ status: 'live' }).select('id', 'county', 'type', 'price', 'price_unit'),
        db('listings').whereIn('status', VALID_STATUSES)
          .select('id', 'title', 'agent_id', 'cover_photo', 'photos', 'description').orderBy('id', 'asc'),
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
  } catch (err) { reportError(err, { route: 'GET /api/admin/listings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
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
    if (!VALID_STATUSES.includes(listing.status)) {
      return res.status(409).json({ error: 'This listing is not submitted for review' });
    }
    const wasLive = listing.status === 'live';
    const updated = await db('listings').where({ id: req.params.id, status: listing.status }).update({ status, updated_at: new Date() });
    if (!updated) return res.status(409).json({ error: 'Listing status changed; refresh and try again' });
    await logAdminAction(db, req.user.id, 'listing.status', 'listing', listing.id, { from: listing.status, to: status });
    if (status !== listing.status) {
      emitAdminDecision(listing.agent_id, 'listing', listing.id, status);
      await notifyUser(db, {
        // 'my-dashboard' -- the owner may be an agent or a landlord, and only
        // the client knows which of its own two dashboards that resolves to.
        userId: listing.agent_id, type: 'listing_status', link: 'my-dashboard',
        text: `Your listing "${listing.title}" was marked ${status}${status === 'rejected' ? ' — check it for details' : ''}.`,
      });
    }
    // Fire-and-forget: match emails shouldn't make the admin's approve-click
    // wait on N SMTP round trips. Only on a genuine pending/rejected -> live
    // transition, so re-saving an already-live listing never re-notifies.
    if (status === 'live' && !wasLive) {
      const siteOrigin = `${req.protocol}://${req.get('host')}`;
      notifyMatchingRequests({ ...listing, status }, siteOrigin).catch(err => console.error('notifyMatchingRequests failed:', err.message || err));
    }
    res.json({ message: `Listing marked ${status}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/listings/:id/status', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/listings/:id/featured — toggle homepage/search "Featured"
// placement. `listings.featured` (default false) has existed since the
// schema was first written and is already read by GET /api/listings'
// ?featured=true filter, the stays sort order, and the user dashboard's
// featured strip -- but nothing ever set it to true. Not a bug in any of
// those readers; the write side was simply never built.
router.patch('/listings/:id/featured', async (req, res) => {
  try {
    const { featured, approve_without_earb: approve } = req.body;
    if (typeof featured !== 'boolean') {
      return res.status(400).json({ error: 'featured must be a boolean' });
    }
    const listing = await db('listings').where({ id: req.params.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    // An agent's listing is featured only with a verified EARB licence or an
    // admin's approval. Featuring it here IS the admin approving, but it has
    // to be deliberate: without approve_without_earb the admin gets a 409 and
    // the screen asks them to confirm. The approval is stored on the listing
    // and in the audit log.
    let listingOverride = false;
    if (featured) {
      const decision = await listingFeaturingDecision(db, { ...listing, featured_override: false });
      if (!decision.allowed) {
        if (approve !== true) {
          return res.status(409).json({ error: FEATURING_ADMIN_BLOCKED_MESSAGE, code: 'earb_required', earb_status: decision.earbStatus });
        }
        listingOverride = true;
      }
    }
    await db('listings').where({ id: req.params.id })
      .update({ featured, featured_override: featured ? listingOverride : false, updated_at: new Date() });
    await logAdminAction(db, req.user.id, 'listing.featured', 'listing', listing.id,
      { from: listing.featured, to: featured, ...(listingOverride ? { approved_without_earb: true } : {}) });
    res.json({ message: featured ? (listingOverride ? 'Listing featured with your approval (agent not EARB-verified)' : 'Listing marked featured') : 'Listing removed from featured' });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/listings/:id/featured', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PUT /api/admin/agents/:userId/featuring-approval {approved}: lets an
// agent's listings be featured without a verified EARB licence, or takes
// that back. Audit-logged; the agent is told either way.
router.put('/agents/:userId/featuring-approval', async (req, res) => {
  try {
    const { approved } = req.body;
    if (typeof approved !== 'boolean') return res.status(400).json({ error: 'approved must be true or false' });
    const userId = Number(req.params.userId);
    const user = Number.isSafeInteger(userId) ? await db('users').where({ id: userId }).first('id', 'role', 'name') : null;
    if (!user) return res.status(404).json({ error: 'Agent not found' });
    if (user.role !== 'agent') return res.status(400).json({ error: 'Only agents need featuring approval. Landlords’ and hosts’ listings can be featured as they are.' });
    const had = !!(await db('featuring_overrides').where({ user_id: userId }).first());
    if (approved && !had) await db('featuring_overrides').insert({ user_id: userId, granted_by: req.user.id });
    if (!approved && had) await db('featuring_overrides').where({ user_id: userId }).delete();
    if (approved !== had) {
      await logAdminAction(db, req.user.id, 'agent.featuring_approval', 'user', userId, { from: had, to: approved });
      await notifyUser(db, {
        userId, type: 'featuring_approval', link: 'my-dashboard',
        text: approved
          ? 'OMARI admin has approved featuring for your listings.'
          : 'OMARI admin has withdrawn featuring approval. Your listings can be featured again once your EARB licence is verified.',
      });
    }
    res.json({ message: approved ? `Featuring approved for ${user.name}` : `Featuring approval withdrawn for ${user.name}` });
  } catch (err) { reportError(err, { route: 'PUT /api/admin/agents/:userId/featuring-approval', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
