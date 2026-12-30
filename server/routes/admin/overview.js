import { Router } from 'express';
import { db } from '../../db.js';
import { countByColumn } from './helpers.js';
import { reportError } from '../../errors.js';
import { can } from '../../owner.js';

const router = Router();

// Zero-fills the last N days so the trend chart never has a gap where a day
// simply had no bookings -- a missing bar reads as "no data", not "zero".
async function bookingsPerDayLast30() {
  const rows = await db('bookings')
    .where('created_at', '>=', db.raw("timezone('utc', now()) - interval '30 days'"))
    .select(db.raw("to_char(date_trunc('day', timezone('utc', created_at)), 'YYYY-MM-DD') as day"))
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

// Confirmed M-Pesa money per day, zero-filled like the bookings trend.
async function revenuePerDayLast30() {
  const rows = await db('mpesa_transactions')
    .where({ status: 'success' })
    .where('created_at', '>=', db.raw("timezone('utc', now()) - interval '30 days'"))
    .select(db.raw("to_char(date_trunc('day', timezone('utc', created_at)), 'YYYY-MM-DD') as day"))
    .sum('amount as total')
    .groupBy('day');
  const byDay = rows.reduce((acc, r) => { acc[r.day] = Number(r.total); return acc; }, {});
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    days.push({ day: key, amount: byDay[key] || 0 });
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
      bookingsTrend, listingsByCounty, revenueTrend,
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
      revenuePerDayLast30(),
    ]);

    // Each part is sent only to an admin who may open the section it comes from.
    const may = key => can(req.user, key);
    res.json({
      ...(may('users.view') && { users: { total: Number(totalUsers.count), byRole: usersByRole, suspended: Number(suspendedCount.count) } }),
      ...(may('listings.view') && { listings: { byStatus: listingsByStatus }, listingsByCounty }),
      ...(may('verification.view') && {
        agentLicences: { byStatus: licencesByStatus },
        serviceProviders: { total: Number(providersTotal.count), unverified: Number(providersUnverified.count) },
      }),
      ...(may('bookings.view') && { bookings: { byStatus: bookingsByStatus, paidRevenue: may('money.view') ? Number(bookingsRevenue.total || 0) : null }, bookingsTrend }),
      ...(may('money.view') && { mpesa: { byStatus: mpesaByStatus, successAmount: Number(mpesaSuccessAmount.total || 0) }, revenueTrend }),
      ...(may('services.view') && { serviceBookings: { byStatus: serviceBookingsByStatus } }),
    });
  } catch (err) { reportError(err, { route: 'GET /api/admin/overview', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
