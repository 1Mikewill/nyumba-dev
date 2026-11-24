import { Router } from 'express';
import { db } from '../../db.js';
import { sendMail } from '../../mailer.js';
import { renderEmailHtml, escapeHtml } from '../../emailTemplates.js';
import { slugifyCounty } from '../../seo.js';
import { notifyUser } from '../../notify.js';
import { createLeadForAgent } from '../../leads.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { emitAdminDecision } from './realtime.js';

const router = Router();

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
    .select('a.id', 'a.user_id', 'a.name', 'a.notify_via', 'a.min_price', 'a.max_price', 'a.location', 'u.email', 'u.name as user_name');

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

    // A new LISTING going live against every already-saved ALERT, so the
    // agent gets a real Pipeline lead here too instead of only the buyer
    // ever finding out. createLeadForAgent already handles the safety rules
    // (no lead without a phone on file, no duplicate open lead for the same
    // agent+buyer, no self-lead) so this needs no extra guards of its own.
    await createLeadForAgent(db, {
      agentId: listing.agent_id, buyerId: alert.user_id, source: 'alert',
      propertyType: listing.property_type, preferredLocation: alert.location || listing.county,
      budgetMin: alert.min_price, budgetMax: alert.max_price,
      matchedListingId: listing.id,
      notes: `Saved an alert "${alert.name}" matching your new listing "${listing.title}".`,
    }).catch(err => console.error(`Failed to create lead for agent ${listing.agent_id} from alert match:`, err.message || err));

    // notify_via is a real Postgres json column -- the pg driver already
    // hands it back as a parsed array, not a string (learned the hard way
    // on admin_audit_log.details earlier this session; not repeating it here).
    const channels = Array.isArray(alert.notify_via) ? alert.notify_via : ['email'];
    if (!channels.includes('email')) continue; // only email is actually wired up today -- sms/whatsapp/push are UI-only
    try {
      const priceLabel = `KES ${Number(listing.price).toLocaleString()}`;
      const locationLabel = `${listing.town || listing.area || ''}, ${listing.county}`;
      await sendMail({
        to: alert.email,
        subject: `New match for your alert "${alert.name}"`,
        text: `Hi ${alert.user_name || ''},\n\nA new listing just went live that matches your alert "${alert.name}":\n\n${listing.title}\n${priceLabel} · ${locationLabel}\n\nSee it here: ${listingsUrl}\n\nManage or pause this alert anytime from your dashboard.`,
        html: renderEmailHtml({
          preheader: `New match for "${alert.name}": ${listing.title}`,
          heading: 'A new listing matches your alert',
          bodyHtml: `Hi ${escapeHtml(alert.user_name || '')},<br><br>A new listing just went live that matches your alert "${escapeHtml(alert.name)}":<br><br>`
            + `<strong>${escapeHtml(listing.title)}</strong><br>${escapeHtml(priceLabel)} &middot; ${escapeHtml(locationLabel)}<br><br>`
            + `Manage or pause this alert anytime from your dashboard.`,
          ctaText: 'View Listing',
          ctaUrl: listingsUrl,
        }),
      });
    } catch (err) {
      console.error(`Failed to send alert-match email for alert ${alert.id}:`, err.message || err);
    }
  }
}

// WI-13 (Property Alerts removal): the Alerts feature's own matching
// mechanism above (notifyMatchingAlerts) is the proven pattern -- this
// mirrors it against `requests` instead of `alerts`, so a buyer who posted
// an open Property Request gets the same notification a saved alert would
// have produced, without the separate Alerts feature existing at all.
// Same property_type exclusion as above, same reason (the column is never
// actually set on real listings). requests has no per-channel preference
// field the way alerts.notify_via does, so email is sent unconditionally
// here, matching the doc's own "email at minimum" requirement.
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
      .select('l.*', 'u.name as agent_name', 'u.email as agent_email', 'u.phone as agent_phone');

    // Fraud/plausibility signals -- computed fresh on every request, never
    // persisted (see docs/IMPLEMENTATION_PLAN.md: a stored flag would go stale as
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
    const wasLive = listing.status === 'live';
    await db('listings').where({ id: req.params.id }).update({ status, updated_at: new Date() });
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
    // Fire-and-forget: alert emails shouldn't make the admin's approve-click
    // wait on N SMTP round trips. Only on a genuine pending/rejected -> live
    // transition, so re-saving an already-live listing never re-notifies.
    if (status === 'live' && !wasLive) {
      const siteOrigin = `${req.protocol}://${req.get('host')}`;
      notifyMatchingAlerts({ ...listing, status }, siteOrigin).catch(err => console.error('notifyMatchingAlerts failed:', err.message || err));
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
    const { featured } = req.body;
    if (typeof featured !== 'boolean') {
      return res.status(400).json({ error: 'featured must be a boolean' });
    }
    const listing = await db('listings').where({ id: req.params.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    await db('listings').where({ id: req.params.id }).update({ featured, updated_at: new Date() });
    await logAdminAction(db, req.user.id, 'listing.featured', 'listing', listing.id, { from: listing.featured, to: featured });
    res.json({ message: featured ? 'Listing marked featured' : 'Listing removed from featured' });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/listings/:id/featured', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
