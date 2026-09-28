import { Router } from 'express';
import { db } from '../db.js';
import { reportError } from '../errors.js';

const router = Router();

// GET /api/platform/stats — real, public platform counts.
//
// WI-22. The About page and the homepage used to display invented numbers
// ("3,200+ properties listed", "820+ verified agents", per-category counts of
// 1,240/980/340/640) under headings like "By the numbers — the data speaks for
// itself". None of them came from anywhere; they were typed into the markup.
//
// This returns only what the database can actually answer. Deliberately NOT
// here, because OMARI does not measure it and inventing a fresher number would
// be the same bug with new digits:
//   * monthly visitors / traffic  -- there is no analytics or pageview table
//   * market price index, YoY movement, per-area KES/m²
//     -- no market-data source exists (server/routes/admin/listings.js:87-93
//        already refuses to invent a benchmark for the same reason)
// The pages that used to show those now omit them rather than display a
// placeholder.
//
// Public and unauthenticated, like /api/services/market/stats, which this
// mirrors. Only aggregate counts of already-public live listings are exposed --
// no per-user, per-agent or revenue data.
router.get('/stats', async (_req, res) => {
  try {
    const [byType, agents, counties] = await Promise.all([
      // Only 'live' listings -- 'pending' ones are not visible to the public,
      // so counting them would overstate what a visitor can actually browse.
      db('listings').where({ status: 'live' }).select('type').count('* as count').groupBy('type'),
      db('agents').where({ verified: true }).count('id as count').first(),
      db('listings').where({ status: 'live' }).countDistinct('county as count').first(),
    ]);

    const listings_by_type = byType.reduce((acc, r) => {
      acc[r.type] = Number(r.count) || 0;
      return acc;
    }, {});

    res.json({
      listings_total: Object.values(listings_by_type).reduce((a, b) => a + b, 0),
      listings_by_type: {
        buy:  listings_by_type.buy  || 0,
        rent: listings_by_type.rent || 0,
        stay: listings_by_type.stay || 0,
        land: listings_by_type.land || 0,
      },
      verified_agents:   Number(agents && agents.count) || 0,
      counties_covered:  Number(counties && counties.count) || 0,
    });
  } catch (err) { reportError(err, { route: 'GET /api/platform/stats', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

export default router;
