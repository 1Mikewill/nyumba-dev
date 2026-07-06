import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

// ── STAYS LISTINGS (EXTENDED) ──────────────────────────────────────────────

// GET /api/stays/ext/listings — with medium-term filter
router.get('/listings', async (req, res) => {
  try {
    const { category, location, min_nights, max_price, target_guest,
            verification_tier, limit = 30, offset = 0 } = req.query;

    let query = db('stays_listings as sl')
      .join('listings as l', 'sl.listing_id', 'l.id')
      .where('l.status', 'live')
      .select(
        'l.*',
        'sl.stay_category', 'sl.weekly_rate', 'sl.monthly_rate',
        'sl.target_guest', 'sl.min_nights', 'sl.max_nights',
        'sl.wifi_speed_mbps', 'sl.no_cleaning_fee_monthly',
        'sl.verification_tier', 'sl.direct_booking_link'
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

    res.json({ total: Number(total?.n || 0), data: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/stays/ext/listings/:listing_id — add stay metadata to a listing
router.post('/listings/:listing_id', requireAuth, requireRole('agent','landlord','admin'), async (req, res) => {
  try {
    const { stay_category = 'short', weekly_rate, monthly_rate, target_guest,
            min_nights = 1, max_nights = 90, wifi_speed_mbps,
            no_cleaning_fee_monthly = true } = req.body;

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
  } catch (err) { res.status(500).json({ error: err.message }); }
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
    const savings_vs_airbnb_annual = monthly_potential * 12 * 0.08; // 8% saved vs Airbnb 18%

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
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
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

// GET /api/stays/ext/kra-report — host annual tax export
router.get('/kra-report', requireAuth, async (req, res) => {
  try {
    const { year = new Date().getFullYear() } = req.query;
    const start = `${year}-01-01`;
    const end   = `${year}-12-31`;

    const bookings = await db('bookings')
      .where({ user_id: req.user.id, type: 'stay', payment_status: 'paid' })
      .whereBetween('check_in', [start, end])
      .orderBy('check_in', 'asc');

    const gross_income = bookings.reduce((s, b) => s + Number(b.total_amount || 0), 0);
    const platform_commission = gross_income * 0.09; // avg 9%
    const net_income = gross_income - platform_commission;

    // Simple monthly breakdown
    const monthly = {};
    for (let m = 1; m <= 12; m++) {
      const key = `${year}-${String(m).padStart(2,'0')}`;
      monthly[key] = { bookings: 0, gross: 0, net: 0 };
    }
    bookings.forEach(b => {
      if (!b.check_in) return;
      const key = b.check_in.substring(0, 7);
      if (monthly[key]) {
        monthly[key].bookings++;
        monthly[key].gross += Number(b.total_amount || 0);
        monthly[key].net   += Number(b.total_amount || 0) * 0.91;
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
      kra_note: 'Rental income is subject to Withholding Tax (10%) or rental income tax. ' +
                'Hosts earning above KES 5M annually must register for VAT. ' +
                'Consult a certified public accountant for your specific situation.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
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

    const gross_month = monthBookings.reduce((s, b) => s + Number(b.total_amount || 0), 0);
    const gross_ytd   = ytdBookings.reduce((s, b) => s + Number(b.total_amount || 0), 0);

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
        net_month:   Math.round(gross_month * 0.91),
        net_ytd:     Math.round(gross_ytd * 0.91),
        bookings_month: monthBookings.length,
        nights_booked:  Math.round(nights_booked),
        occupancy_pct,
      },
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
