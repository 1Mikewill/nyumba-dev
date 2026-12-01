import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  DEFAULT_STAY_COMMISSION_RATE, STAY_GUEST_SERVICE_FEE_RATE, AIRBNB_BENCHMARK_RATE,
  commissionRateByBooking, totalCommission, bookingHostGross, bookingCommission,
} from '../commissionRates.js';
import {
  STAY_DEPOSIT_PERCENT_OPTIONS, MIN_STAY_DEPOSIT_PERCENT, STAY_FULL_PAYMENT_WITHIN_DAYS, isStayDepositPercent,
  nairobiDateString,
} from '../../shared/stay-pricing.js';
import { hostDepositPercent, setHostDepositPercent } from '../stayPayments.js';
import { notifyUser } from '../notify.js';
import { attachStayExtras, dealsForListing, validateDeal, MAX_LISTING_VIDEOS } from '../stayExtras.js';
import { parseVideoLinkFor, STAY_VIDEO_HOSTS } from '../videoLinks.js';
import { addDays } from '../../shared/plans.js';
import { ymdOf } from '../billing.js';
import { reportError } from '../errors.js';
import { getNotificationPreferences, setNotificationPreferences, HOST_PREFERENCE_KEYS } from '../notificationPreferences.js';

const router = Router();

// ── STAYS LISTINGS (EXTENDED) ──────────────────────────────────────────────

// GET /api/stays/ext/listings — with medium-term filter
router.get('/listings', async (req, res) => {
  try {
    const { category, location, min_nights, max_price, target_guest,
            verification_tier, limit = 30, offset = 0 } = req.query;

    // Joined to users, same as GET /api/listings -- without this, every row
    // here was missing agent_name/agent_phone entirely, which silently drops
    // the real card's WhatsApp button and agent footer (found while wiring
    // the Monthly Stays tab to this endpoint for the first time; nothing had
    // ever rendered this route's rows through the real card before).
    let query = db('stays_listings as sl')
      .join('listings as l', 'sl.listing_id', 'l.id')
      .join('users as u', 'l.agent_id', 'u.id')
      .where('l.status', 'live')
      // sl.verification_tier is deliberately left out of this select: it's a
      // separate, older concept (stays_listings' own 'listed'/'verified'/
      // 'select' tier, never actually populated by anything) that shares a
      // column name with the real listing verification system (l.verification_tier,
      // written by real admin review, 'none'/'verified'/etc.). Selecting both
      // under l.* plus an explicit sl.verification_tier silently let the dead
      // stays-only value overwrite the real one in every row this route
      // returns -- a real listing's actual ✓ Verified badge would never have
      // shown correctly for anything fetched through this endpoint.
      .select(
        'l.*', 'u.name as agent_name', 'u.phone as agent_phone', 'u.role as agent_role', 'u.avatar_url as agent_avatar_url',
        'sl.stay_category', 'sl.weekly_rate', 'sl.monthly_rate',
        'sl.target_guest', 'sl.min_nights', 'sl.max_nights',
        'sl.wifi_speed_mbps', 'sl.no_cleaning_fee_monthly',
        'sl.direct_booking_link'
      )
      .orderBy('l.featured', 'desc')
      .orderBy('l.views', 'desc')
      .limit(Number(limit))
      .offset(Number(offset));

    if (category)          query = query.where('sl.stay_category', category);
    if (target_guest)      query = query.where('sl.target_guest', target_guest);
    if (verification_tier) query = query.where('sl.verification_tier', verification_tier);
    if (min_nights)        query = query.where('sl.min_nights', '<=', Number(min_nights));
    if (max_price)         query = query.where('l.nightly_rate', '<=', Number(max_price));
    if (location) {
      query = query.where(b =>
        b.whereLike('l.town', `%${location}%`)
          .orWhereLike('l.area', `%${location}%`)
          .orWhereLike('l.county', `%${location}%`)
      );
    }

    const [total, rows] = await Promise.all([
      query.clone().clearSelect().clearOrder().count('l.id as n').first(),
      query,
    ]);

    await attachStayExtras(db, rows);
    res.json({ total: Number(total?.n || 0), data: rows });
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/listings', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/stays/ext/listings/:listing_id — add stay metadata to a listing
router.post('/listings/:listing_id', requireAuth, requireRole('agent','landlord','host','admin'), async (req, res) => {
  try {
    const { weekly_rate, monthly_rate, target_guest,
            min_nights = 1, max_nights = 90, wifi_speed_mbps,
            no_cleaning_fee_monthly = true } = req.body;
    // Derived from the host's own min/max-nights policy rather than a
    // separate self-picked label -- the two could otherwise disagree (e.g.
    // "short" picked while max_nights is still the 90-day default).
    const stay_category = max_nights <= 6 ? 'short' : max_nights <= 30 ? 'medium' : 'long';

    const listing = await db('listings').where({ id: req.params.listing_id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    if (listing.agent_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not your listing' });
    }

    const existing = await db('stays_listings').where({ listing_id: req.params.listing_id }).first();
    const slug = (listing.title || 'stay').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const direct_booking_link = `omari.co.ke/stay/${slug}-${req.params.listing_id}`;

    if (existing) {
      await db('stays_listings').where({ listing_id: req.params.listing_id }).update({
        stay_category, weekly_rate, monthly_rate, target_guest,
        min_nights, max_nights, wifi_speed_mbps, no_cleaning_fee_monthly,
        direct_booking_link, updated_at: new Date(),
      });
    } else {
      await db('stays_listings').insert({
        listing_id: req.params.listing_id, stay_category, weekly_rate, monthly_rate,
        target_guest, min_nights, max_nights, wifi_speed_mbps,
        no_cleaning_fee_monthly, direct_booking_link,
      });
    }

    // Set listing type to 'stay'
    await db('listings').where({ id: req.params.listing_id }).update({ type: 'stay' });

    res.json({ message: 'Stay listing configured', direct_booking_link });
  } catch (err) { reportError(err, { route: 'POST /api/stays/ext/listings/:listing_id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── DYNAMIC PRICING ────────────────────────────────────────────────────────

// GET /api/stays/ext/pricing-suggestion/:listing_id
router.get('/pricing-suggestion/:listing_id', requireAuth, async (req, res) => {
  try {
    const listing = await db('listings').where({ id: req.params.listing_id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });

    // Get comparable listings in same area
    const comparables = await db('listings')
      .where({ status: 'live', type: 'stay', town: listing.town })
      .whereNot({ id: listing.id })
      .avg('nightly_rate as avg')
      .first();

    const market_avg = Number(comparables?.avg || 0);
    const your_rate = Number(listing.nightly_rate || 0);
    const suggested_rate = market_avg > 0
      ? Math.round(market_avg * 0.95)  // 5% below market average
      : your_rate;

    const monthly_potential = suggested_rate * 30 * 0.42; // 42% avg occupancy

    // "What you save versus Airbnb" is by definition (Airbnb's rate - OMARI's
    // rate), so it has to use THIS listing's real rate. It previously hardcoded
    // 0.08, implying OMARI takes 10% -- a fourth number disagreeing with the
    // 3% the ledger actually charges (M6). Quoting a saving the host does not
    // actually receive is the one version of this bug that is a promise.
    const staysRow = await db('stays_listings').where({ listing_id: listing.id }).first();
    const omariRate = staysRow?.direct_booking_rate != null
      ? Number(staysRow.direct_booking_rate)
      : DEFAULT_STAY_COMMISSION_RATE;
    // AIRBNB_BENCHMARK_RATE is Airbnb's combined host + guest take, so it is
    // compared with OMARI's combined take: this listing's commission plus the
    // guest service fee, which OMARI now keeps in full.
    const savings_vs_airbnb_annual = monthly_potential * 12
      * Math.max(0, AIRBNB_BENCHMARK_RATE - (omariRate + STAY_GUEST_SERVICE_FEE_RATE));

    res.json({
      your_rate,
      market_avg: Math.round(market_avg),
      suggested_rate,
      monthly_potential: Math.round(monthly_potential),
      savings_vs_airbnb_annual: Math.round(savings_vs_airbnb_annual),
      insights: {
        below_market: your_rate < market_avg,
        pct_diff: market_avg > 0 ? (((your_rate - market_avg) / market_avg) * 100).toFixed(1) : '0',
      },
    });
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/pricing-suggestion/:listing_id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── CORPORATE ACCOUNTS ─────────────────────────────────────────────────────

// GET /api/stays/ext/corporate
router.get('/corporate', requireAuth, async (req, res) => {
  try {
    const account = await db('corporate_accounts')
      .where('contact_email', req.user.email)
      .first();
    if (!account) return res.status(404).json({ error: 'No corporate account found' });
    // Get all bookings for this account
    const bookings = await db('bookings')
      .where({ user_id: req.user.id, type: 'stay' })
      .orderBy('created_at', 'desc')
      .limit(50);
    res.json({ account, bookings });
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/corporate', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/stays/ext/corporate — register corporate account
router.post('/corporate', requireAuth, async (req, res) => {
  try {
    const { company_name, kra_pin, contact_email, contact_phone } = req.body;
    if (!company_name) return res.status(400).json({ error: 'company_name required' });
    const [{ id }] = await db('corporate_accounts').insert({
      company_name, kra_pin,
      contact_email: contact_email || req.user.email,
      contact_phone,
    }).returning('id');
    res.status(201).json({ id, message: 'Corporate account created. KES 5,000/month billed monthly.' });
  } catch (err) { reportError(err, { route: 'POST /api/stays/ext/corporate', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── DESTINATIONS ───────────────────────────────────────────────────────────

// GET /api/stays/ext/destinations — curated destination data
router.get('/destinations', async (_req, res) => {
  res.json([
    {
      id: 'diani',
      name: 'Diani Beach',
      county: 'Kwale',
      tagline: 'White sand, coral reefs & luxury beachfront stays',
      icon: '🏖️',
      avg_nightly: 15000,
      peak_months: ['Dec', 'Jan', 'Jul', 'Aug'],
      activities: ['Snorkelling', 'Kite surfing', 'Dolphin tours', 'Forest walks'],
      domestic_drive: '5-6 hrs from Nairobi or fly to Ukunda',
      listings_count: 0,
    },
    {
      id: 'watamu',
      name: 'Watamu',
      county: 'Kilifi',
      tagline: 'Marine park, turtles & laid-back coastal charm',
      icon: '🐢',
      avg_nightly: 9500,
      peak_months: ['Dec', 'Jan', 'Feb', 'Aug'],
      activities: ['Deep sea fishing', 'Turtle watching', 'Snorkelling', 'Cycling'],
      domestic_drive: '4.5 hrs from Nairobi or bus via Mombasa',
      listings_count: 0,
    },
    {
      id: 'lamu',
      name: 'Lamu Island',
      county: 'Lamu',
      tagline: 'UNESCO heritage town, dhow culture & car-free paradise',
      icon: '⛵',
      avg_nightly: 12000,
      peak_months: ['Dec', 'Jan', 'Jun', 'Jul'],
      activities: ['Dhow sailing', 'Old Town walks', 'Beach hopping', 'Swahili cuisine'],
      domestic_drive: 'Fly from Wilson Airport (~1 hr)',
      listings_count: 0,
    },
    {
      id: 'nanyuki',
      name: 'Nanyuki',
      county: 'Laikipia',
      tagline: 'Mt. Kenya foothills, wildlife conservancies & cool air',
      icon: '🦁',
      avg_nightly: 9500,
      peak_months: ['Jul', 'Aug', 'Jan', 'Feb'],
      activities: ['Game drives', 'Horse riding', 'Mt. Kenya trekking', 'Camel safaris'],
      domestic_drive: '3 hrs from Nairobi on A2',
      listings_count: 0,
    },
    {
      id: 'naivasha',
      name: 'Naivasha',
      county: 'Nakuru',
      tagline: 'Lake views, hippos & the perfect Nairobi weekend escape',
      icon: '🦛',
      avg_nightly: 11000,
      peak_months: ['All year', 'Peak: Dec & Aug'],
      activities: ['Boat rides', 'Cycling in Hells Gate', 'Hippo spotting', 'Horse riding'],
      domestic_drive: '1.5 hrs from Nairobi on A104',
      listings_count: 0,
    },
    {
      id: 'nakuru',
      name: 'Nakuru',
      county: 'Nakuru',
      tagline: 'Flamingos, rhinos & growing weekend getaway hub',
      icon: '🦩',
      avg_nightly: 7000,
      peak_months: ['Jun', 'Jul', 'Aug', 'Dec'],
      activities: ['Nakuru NP game drives', 'Lake Elementaita walks', 'Flamingo viewing'],
      domestic_drive: '2 hrs from Nairobi on A104',
      listings_count: 0,
    },
    {
      id: 'kisumu',
      name: 'Kisumu',
      county: 'Kisumu',
      tagline: 'Lake Victoria sunsets, fresh fish & rising tourism',
      icon: '🌅',
      avg_nightly: 6500,
      peak_months: ['Dec', 'Jan', 'Jun', 'Jul'],
      activities: ['Boat trips on Lake Victoria', 'Impala Sanctuary', 'Ndere Island', 'Fishing'],
      domestic_drive: '6 hrs from Nairobi or fly via Wilson',
      listings_count: 0,
    },
  ]);
});

// ── KRA TAX REPORT ─────────────────────────────────────────────────────────

// 'YYYY-MM' for a bookings.check_in value, which node-postgres hands back as a
// JS Date (a DATE column), not a string. The old code called .substring(0, 7)
// on it directly, so this route threw "b.check_in.substring is not a function"
// and returned a 500 for ANY caller who actually had matching bookings -- the
// report was not merely reporting the wrong user's rows (H5), it could not
// render at all once it found any.
//
// Uses the LOCAL date getters on purpose: pg builds a DATE as local midnight,
// so in any timezone ahead of UTC (Kenya is UTC+3) the UTC getters would read
// back the previous day and file, say, 1 March's income under February.
function yearMonth(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 7);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
}

// GET /api/stays/ext/kra-report — host annual tax export
router.get('/kra-report', requireAuth, async (req, res) => {
  try {
    const { year = new Date().getFullYear() } = req.query;
    const start = `${year}-01-01`;
    const end   = `${year}-12-31`;

    // H5 (backend architecture audit): this used to filter bookings.user_id,
    // which is the GUEST who made the booking -- so a host opening their own
    // annual tax export got a report of their personal travel SPENDING
    // presented as rental INCOME. The host is the listing's owner
    // (listings.agent_id), exactly as the host-dashboard route below already
    // had it right.
    //
    // Deliberately NOT filtered to status 'live' (unlike the host dashboard,
    // which is about current inventory): income earned this tax year from a
    // listing since delisted, paused or sold is still income the host has to
    // declare. Scoping a tax report to currently-live listings would quietly
    // under-report it.
    const listingIds = await db('listings').where({ agent_id: req.user.id }).pluck('id');
    const bookings = listingIds.length
      ? await db('bookings')
        .whereIn('listing_id', listingIds)
        .where({ type: 'stay', payment_status: 'paid' })
        .whereBetween('check_in', [start, end])
        .orderBy('check_in', 'asc')
      : [];

    // Derived from what the ledger actually charged each booking, not a
    // hardcoded "avg 9%" that never matched the real 3% split. This figure
    // goes onto a tax filing -- see server/commissionRates.js (M6).
    // Gross is the host's rental income: the stay price, never the guest
    // service fee OMARI charges on top (bookingHostGross). The full stay
    // price counts even when part of it is a balance paid to the host in
    // person at check-in -- it's income the host declares either way.
    const rates = await commissionRateByBooking(db, bookings);
    const gross_income = bookings.reduce((s, b) => s + bookingHostGross(b), 0);
    const platform_commission = totalCommission(bookings, rates);
    const net_income = gross_income - platform_commission;

    // Simple monthly breakdown
    const monthly = {};
    for (let m = 1; m <= 12; m++) {
      const key = `${year}-${String(m).padStart(2,'0')}`;
      monthly[key] = { bookings: 0, gross: 0, net: 0 };
    }
    bookings.forEach(b => {
      if (!b.check_in) return;
      const key = yearMonth(b.check_in);
      if (monthly[key]) {
        const gross = bookingHostGross(b);
        monthly[key].bookings++;
        monthly[key].gross += gross;
        monthly[key].net   += gross - bookingCommission(b, rates);
      }
    });

    const vat_threshold = 5000000; // KES 5M VAT registration threshold
    const approaching_vat = gross_income > vat_threshold * 0.8;

    res.json({
      year: Number(year),
      summary: {
        total_bookings: bookings.length,
        gross_income: Math.round(gross_income),
        platform_commission: Math.round(platform_commission),
        net_income: Math.round(net_income),
        approaching_vat_threshold: approaching_vat,
        vat_threshold,
      },
      monthly_breakdown: monthly,
      bookings,
      // Monthly Rental Income (MRI) tax was cut from 10% to 7.5% of gross
      // income, effective January 2024 -- this used to quote the old rate,
      // real guidance going onto a real host's real tax filing.
      kra_note: 'Residential rental income is subject to Monthly Rental Income (MRI) tax at 7.5% of gross income. ' +
                'Hosts earning above KES 5M annually must register for VAT. ' +
                'Consult a certified public accountant for your specific situation.',
    });
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/kra-report', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── HOST DASHBOARD ─────────────────────────────────────────────────────────

// GET /api/stays/ext/host-dashboard
router.get('/host-dashboard', requireAuth, async (req, res) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const yearStart  = new Date(now.getFullYear(), 0, 1);

    // Get host's stay listings
    const listings = await db('listings')
      .where({ agent_id: req.user.id, type: 'stay', status: 'live' });

    const listingIds = listings.map(l => l.id);

    if (!listingIds.length) {
      return res.json({ listings: [], stats: { gross_month: 0, gross_ytd: 0, bookings_month: 0, occupancy_pct: 0 } });
    }

    const [monthBookings, ytdBookings] = await Promise.all([
      db('bookings')
        .whereIn('listing_id', listingIds)
        .where('payment_status', 'paid')
        .where('check_in', '>=', monthStart.toISOString().split('T')[0]),
      db('bookings')
        .whereIn('listing_id', listingIds)
        .where('payment_status', 'paid')
        .where('check_in', '>=', yearStart.toISOString().split('T')[0]),
    ]);

    const gross_month = monthBookings.reduce((s, b) => s + bookingHostGross(b), 0);
    const gross_ytd   = ytdBookings.reduce((s, b) => s + bookingHostGross(b), 0);

    // Same real-rate derivation as the KRA report -- these two surfaces used
    // to share a hardcoded 0.91 that disagreed with the ledger (M6).
    const [monthRates, ytdRates] = await Promise.all([
      commissionRateByBooking(db, monthBookings),
      commissionRateByBooking(db, ytdBookings),
    ]);
    const net_month = gross_month - totalCommission(monthBookings, monthRates);
    const net_ytd   = gross_ytd - totalCommission(ytdBookings, ytdRates);

    // Nights booked this month / total nights available
    const nights_booked = monthBookings.reduce((s, b) => {
      if (!b.check_in || !b.check_out) return s;
      const diff = (new Date(b.check_out) - new Date(b.check_in)) / (1000 * 60 * 60 * 24);
      return s + Math.abs(diff);
    }, 0);
    const days_in_month = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const occupancy_pct = listingIds.length > 0
      ? Math.round((nights_booked / (listingIds.length * days_in_month)) * 100)
      : 0;

    res.json({
      listings,
      stats: {
        gross_month: Math.round(gross_month),
        gross_ytd:   Math.round(gross_ytd),
        net_month:   Math.round(net_month),
        net_ytd:     Math.round(net_ytd),
        bookings_month: monthBookings.length,
        nights_booked:  Math.round(nights_booked),
        occupancy_pct,
      },
    });
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/host-dashboard', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/stays/ext/host-dashboard/bookings — WI-42. The dashboard stats
// above only ever counted paid bookings (an income figure, deliberately);
// this is pipeline visibility instead, so every status is included, and --
// same reasoning as the KRA report above -- not filtered to listings.status
// = 'live' either, since a booking against a listing the host has since
// paused or delisted is still a real booking they need to see.
router.get('/host-dashboard/bookings', requireAuth, async (req, res) => {
  try {
    const listingIds = await db('listings').where({ agent_id: req.user.id, type: 'stay' }).pluck('id');
    const bookings = listingIds.length
      ? await db('bookings as b')
        .join('listings as l', 'b.listing_id', 'l.id')
        .join('users as u', 'b.user_id', 'u.id')
        .whereIn('b.listing_id', listingIds)
        .orderBy('b.created_at', 'desc')
        .select('b.id', 'b.reference', 'b.check_in', 'b.check_out', 'b.guests',
          'b.status', 'b.payment_status', 'b.total_amount', 'b.created_at',
          'b.subtotal_amount', 'b.service_fee_amount', 'b.commission_amount', 'b.deposit_percent',
          'b.upfront_amount', 'b.balance_amount', 'b.balance_status', 'b.balance_paid_at',
          'b.discount_amount', 'b.deal_summary',
          'l.title as listing_title', 'u.name as guest_name', 'u.phone as guest_phone')
      : [];
    res.json(bookings);
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/host-dashboard/bookings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/stays/ext/booking-terms/:listing_id — public. What a guest will
// be asked to pay when booking this stay: the host's deposit setting and
// OMARI's guest service fee. The booking modal prices its live preview with
// these (shared/stay-pricing.js); POST /api/bookings re-reads both itself
// and never trusts the client's copy.
router.get('/booking-terms/:listing_id', async (req, res) => {
  try {
    const listing = await db('listings').where({ id: req.params.listing_id }).first('id', 'agent_id');
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    // Every seasonal deal on this stay from today on, so the preview can
    // price a stay night by night the way POST /api/bookings does.
    const today = nairobiDateString();
    res.json({
      deposit_percent: await hostDepositPercent(db, listing.agent_id),
      service_fee_rate: STAY_GUEST_SERVICE_FEE_RATE,
      full_payment_within_days: STAY_FULL_PAYMENT_WITHIN_DAYS,
      deals: await dealsForListing(db, listing, today, addDays(today, 730)),
    });
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/booking-terms/:listing_id', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

// GET/PUT /api/stays/ext/host-dashboard/booking-settings — how much the
// host's guests pay to book. Role-agnostic like the rest of the host
// dashboard routes: a "host" is anyone with a stay listing. Only the fixed
// options are accepted; changing the setting affects new bookings only.
function bookingSettingsBody(depositPercent) {
  return {
    deposit_percent: depositPercent,
    options: STAY_DEPOSIT_PERCENT_OPTIONS,
    min_deposit_percent: MIN_STAY_DEPOSIT_PERCENT,
    full_payment_within_days: STAY_FULL_PAYMENT_WITHIN_DAYS,
    commission_rate: DEFAULT_STAY_COMMISSION_RATE,
    service_fee_rate: STAY_GUEST_SERVICE_FEE_RATE,
  };
}
router.get('/host-dashboard/booking-settings', requireAuth, async (req, res) => {
  try {
    res.json(bookingSettingsBody(await hostDepositPercent(db, req.user.id)));
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/host-dashboard/booking-settings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});
router.put('/host-dashboard/booking-settings', requireAuth, async (req, res) => {
  try {
    const value = req.body?.deposit_percent;
    if (!isStayDepositPercent(value)) {
      return res.status(400).json({ error: `deposit_percent must be one of ${STAY_DEPOSIT_PERCENT_OPTIONS.join(', ')}` });
    }
    await setHostDepositPercent(db, req.user.id, Number(value));
    res.json(bookingSettingsBody(Number(value)));
  } catch (err) { reportError(err, { route: 'PUT /api/stays/ext/host-dashboard/booking-settings', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/stays/ext/host-dashboard/bookings/:id/balance-received — the
// guest paid the balance to the host in person (cash, or M-Pesa straight to
// the host). That money never passes through OMARI, so nothing is posted to
// the ledger; the booking just stops showing a balance due, and the guest
// stops being asked to pay it in the app. Only the listing's own host can
// mark it, and only on a deposit-paid, uncancelled booking whose balance is
// still due.
router.patch('/host-dashboard/bookings/:id/balance-received', requireAuth, async (req, res) => {
  try {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId) || bookingId <= 0) return res.status(400).json({ error: 'Invalid booking id' });
    let booking;
    await db.transaction(async trx => {
      // Same row lock applyPaymentSuccess takes for an in-app balance
      // payment, so the two can't both settle one balance.
      booking = await trx('bookings as b')
        .join('listings as l', 'b.listing_id', 'l.id')
        .where('b.id', bookingId)
        .forUpdate('b')
        .first('b.*', 'l.agent_id as host_id');
      if (!booking || booking.host_id !== req.user.id || booking.type !== 'stay') {
        throw Object.assign(new Error('Booking not found'), { status: 404 });
      }
      if (booking.status === 'cancelled') throw Object.assign(new Error('This booking was cancelled'), { status: 409 });
      if (booking.payment_status !== 'paid') throw Object.assign(new Error('The guest has not paid the deposit yet'), { status: 409 });
      if (booking.balance_status === 'paid') throw Object.assign(new Error('The guest already paid the balance in the app'), { status: 409 });
      if (booking.balance_status !== 'due') throw Object.assign(new Error('There is no balance due on this booking'), { status: 409 });
      // An M-Pesa prompt for the balance that went out in the last few
      // minutes may still be completed on the guest's phone; marking the
      // balance received now could charge them twice.
      const inFlight = await trx('mpesa_transactions')
        .where({ source_table: 'booking_balances', source_id: bookingId, status: 'pending' })
        .where('created_at', '>', trx.raw("now() - interval '3 minutes'"))
        .first('id');
      if (inFlight) {
        throw Object.assign(new Error('The guest is paying the balance in the app right now. Check again in a few minutes.'), { status: 409 });
      }
      await trx('bookings').where({ id: bookingId }).update({
        balance_status: 'paid_to_host', balance_paid_at: new Date(), balance_marked_by: req.user.id, updated_at: new Date(),
      });
    });
    await notifyUser(db, {
      userId: booking.user_id, type: 'booking_balance_received', link: 'bookings',
      text: `Your host confirmed receiving the balance for booking ${booking.reference}. You're paid in full.`,
    }).catch(err => console.error('Failed to notify guest of balance received:', err.message || err));
    res.json({ id: bookingId, balance_status: 'paid_to_host' });
  } catch (err) {
    if (!err.status) reportError(err, { route: 'PATCH /api/stays/ext/host-dashboard/bookings/:id/balance-received', userId: req.user.id });
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ── Seasonal deals (server/stayExtras.js) ──────────────────────────────────
// A host's own deals: a name, the first and last nights, and either a
// percentage off or a lower nightly price, for one stay listing or (for a
// percentage) all of them. Deals whose last night has passed drop off the
// list; deleting one never changes a booking already made with it.
async function hostStayListing(hostId, listingId) {
  const listing = await db('listings').where({ id: listingId, agent_id: hostId, type: 'stay' }).first();
  return listing || null;
}

router.get('/host-dashboard/deals', requireAuth, async (req, res) => {
  try {
    const rows = await db('stay_deals as d')
      .leftJoin('listings as l', 'd.listing_id', 'l.id')
      .where('d.host_id', req.user.id)
      .where('d.ends_on', '>=', nairobiDateString())
      .orderBy('d.starts_on', 'asc')
      .select('d.*', 'l.title as listing_title', db.raw('coalesce(l.nightly_rate, l.price) as base_rate'));
    res.json(rows.map(r => ({
      id: r.id, name: r.name, listing_id: r.listing_id, listing_title: r.listing_title || null,
      starts_on: ymdOf(r.starts_on), ends_on: ymdOf(r.ends_on), discount_type: r.discount_type,
      percent_off: r.percent_off != null ? Number(r.percent_off) : null,
      deal_price: r.deal_price != null ? Number(r.deal_price) : null,
      base_rate: r.base_rate != null ? Number(r.base_rate) : null,
    })));
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/host-dashboard/deals', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/host-dashboard/deals', requireAuth, async (req, res) => {
  try {
    const listingId = req.body?.listing_id == null || req.body.listing_id === '' ? null : Number(req.body.listing_id);
    let listing = null;
    if (listingId !== null) {
      listing = Number.isInteger(listingId) ? await hostStayListing(req.user.id, listingId) : null;
      if (!listing) return res.status(404).json({ error: 'Stay listing not found' });
    } else {
      const any = await db('listings').where({ agent_id: req.user.id, type: 'stay' }).first('id');
      if (!any) return res.status(400).json({ error: 'List a stay before adding a deal' });
    }
    const checked = validateDeal(req.body, listing);
    if (checked.error) return res.status(400).json({ error: checked.error });
    const [{ id }] = await db('stay_deals').insert({ host_id: req.user.id, listing_id: listingId, ...checked.deal }).returning('id');
    res.status(201).json({ id, ...checked.deal, listing_id: listingId });
  } catch (err) { reportError(err, { route: 'POST /api/stays/ext/host-dashboard/deals', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.delete('/host-dashboard/deals/:id', requireAuth, async (req, res) => {
  try {
    const removed = await db('stay_deals').where({ id: Number(req.params.id) || 0, host_id: req.user.id }).delete();
    if (!removed) return res.status(404).json({ error: 'Deal not found' });
    res.json({ message: 'Deal removed' });
  } catch (err) { reportError(err, { route: 'DELETE /api/stays/ext/host-dashboard/deals/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── Video links (server/videoLinks.js) ──────────────────────────────────────
// Links to a host's own videos of a stay on YouTube, TikTok, Instagram or
// Facebook, up to MAX_LISTING_VIDEOS per listing.
router.get('/host-dashboard/videos', requireAuth, async (req, res) => {
  try {
    const rows = await db('listing_videos as v')
      .join('listings as l', 'v.listing_id', 'l.id')
      .where('l.agent_id', req.user.id)
      .orderBy('v.created_at', 'asc')
      .select('v.id', 'v.listing_id', 'v.url', 'v.platform', 'v.caption', 'l.title as listing_title');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/host-dashboard/videos', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/host-dashboard/videos', requireAuth, async (req, res) => {
  try {
    const listing = await hostStayListing(req.user.id, Number(req.body?.listing_id) || 0);
    if (!listing) return res.status(404).json({ error: 'Stay listing not found' });
    const link = parseVideoLinkFor(STAY_VIDEO_HOSTS, req.body?.url);
    if (!link) return res.status(400).json({ error: 'Paste a link to one of your videos on YouTube, TikTok, Instagram or Facebook.' });
    const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim().slice(0, 120) : '';
    const [{ count }] = await db('listing_videos').where({ listing_id: listing.id }).count('* as count');
    if (Number(count) >= MAX_LISTING_VIDEOS) {
      return res.status(400).json({ error: `This listing already has ${MAX_LISTING_VIDEOS} videos. Remove one to add another.` });
    }
    const inserted = await db('listing_videos')
      .insert({ listing_id: listing.id, url: link.url, platform: link.platform, caption: caption || null })
      .onConflict(['listing_id', 'url']).ignore()
      .returning('id');
    if (!inserted.length) return res.status(409).json({ error: 'That video is already on this listing.' });
    res.status(201).json({ id: inserted[0].id, listing_id: listing.id, ...link, caption });
  } catch (err) { reportError(err, { route: 'POST /api/stays/ext/host-dashboard/videos', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.delete('/host-dashboard/videos/:id', requireAuth, async (req, res) => {
  try {
    const video = await db('listing_videos as v')
      .join('listings as l', 'v.listing_id', 'l.id')
      .where({ 'v.id': Number(req.params.id) || 0, 'l.agent_id': req.user.id })
      .first('v.id');
    if (!video) return res.status(404).json({ error: 'Video not found' });
    await db('listing_videos').where({ id: video.id }).delete();
    res.json({ message: 'Video removed' });
  } catch (err) { reportError(err, { route: 'DELETE /api/stays/ext/host-dashboard/videos/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET/PUT /api/stays/ext/host-dashboard/notification-preferences — WI-42.
// Same getNotificationPreferences()/setNotificationPreferences() helpers the
// Landlord Portal's own Settings > Notifications already uses
// (server/routes/landlord.js) -- added here rather than there because that
// whole router sits behind a blanket requireRole('landlord','admin') gate
// (landlord.js:45) a host would fail, and carving a role-based exception out
// of a blanket router.use() is messier than one small role-agnostic pair of
// routes reusing the same, already-role-agnostic helpers.
router.get('/host-dashboard/notification-preferences', requireAuth, async (req, res) => {
  try {
    res.json(await getNotificationPreferences(db, req.user.id, HOST_PREFERENCE_KEYS));
  } catch (err) { reportError(err, { route: 'GET /api/stays/ext/host-dashboard/notification-preferences', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});
router.put('/host-dashboard/notification-preferences', requireAuth, async (req, res) => {
  try {
    res.json(await setNotificationPreferences(db, req.user.id, req.body || {}, HOST_PREFERENCE_KEYS));
  } catch (err) { reportError(err, { route: 'PUT /api/stays/ext/host-dashboard/notification-preferences', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
