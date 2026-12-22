import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import rateLimit from 'express-rate-limit';
import { fileURLToPath } from 'url';
import { db } from '../db.js';
import { planForUser } from '../billing.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { LANDLORD_MONTHLY_PREMIUM_KES } from './mpesa.js';
import { logLandlordActivity } from '../landlordActivity.js';
import { csvRow, sendCsv } from '../csv.js';
import { getNotificationPreferences, setNotificationPreferences, LANDLORD_PREFERENCE_KEYS } from '../notificationPreferences.js';
import { reportError } from '../errors.js';
import { addRentBalances, rentPaymentReference } from '../rentPayments.js';
import { cleanRentCode, currentTenantUsingCode, releaseRentCodes, suggestedRentCode } from '../rentCodes.js';
import { sendMail } from '../mailer.js';
import { notifyUser } from '../notify.js';
import { cleanTenantEmail, dateOnly, nairobiDate } from '../tenantMessaging.js';
import { createTenantInvite, sendTenantInviteEmail } from '../tenantInvites.js';

const router = Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const UPLOAD_DIR = path.join(ROOT, 'data', 'uploads', 'documents');

const ALLOWED_MIME = new Set([
  'application/pdf', 'image/jpeg', 'image/png',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const dir = path.join(UPLOAD_DIR, String(req.user.id));
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}-${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) return cb(new Error('Unsupported file type'));
    cb(null, true);
  },
});

router.use(requireAuth, requireRole('landlord', 'admin'));

// ── OVERVIEW (dashboard tab stats) ──────────────────────────────────────────
router.get('/overview', async (req, res) => {
  try {
    const landlordId = req.user.id;
    const currentPeriod = new Date().toISOString().slice(0, 7);

    const [totalProperties, totalUnits, occupiedUnits, rentRows] = await Promise.all([
      db('listings').where({ agent_id: landlordId }).count('id as n').first(),
      // Capacity across a landlord's listings -- a standalone listing (no
      // unit_count) is one unit; a multi-unit-type listing counts its own
      // unit_count. Distinct from total_properties, which is a row count.
      db('listings').where({ agent_id: landlordId }).select(db.raw('sum(coalesce(unit_count, 1)) as n')).first(),
      db('tenants').where({ landlord_id: landlordId, status: 'active' }).count('id as n').first(),
      db('rent_payments').where({ landlord_id: landlordId }).select('id', 'amount', 'status', 'period', 'due_date'),
    ]);
    const rentBalances = await addRentBalances(rentRows);
    const monthIncome = rentBalances
      .filter(row => row.period === currentPeriod)
      .reduce((sum, row) => sum + row.recognized_income, 0);
    const outstanding = rentBalances.reduce((sum, row) => sum + row.remaining_balance, 0);
    const trendByPeriod = new Map();
    rentBalances.forEach(row => {
      if (row.recognized_income > 0 && row.period) {
        trendByPeriod.set(row.period, (trendByPeriod.get(row.period) || 0) + row.recognized_income);
      }
    });
    const trend = [...trendByPeriod.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 8)
      .reverse()
      .map(([period, total]) => ({ period, total }));

    res.json({
      total_properties: Number(totalProperties.n) || 0,
      total_units: Number(totalUnits.n) || 0,
      occupied_units: Number(occupiedUnits.n) || 0,
      monthly_income: monthIncome,
      outstanding,
      income_trend: trend,
    });
  } catch (err) { reportError(err, { route: 'GET /api/landlord/overview', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── TENANTS ──────────────────────────────────────────────────────────────────
const RENT_CODE_INDEX = 'tenants_current_rent_code_unique';
const codeTaken = (res, code) => res.status(409).json({
  error: `Another tenant already uses ${code ? 'the payment code ' + code : 'that payment code'}. Choose a different one, such as A-B4.`,
});

router.get('/tenants', async (req, res) => {
  try {
    const rows = await db('tenants').where({ landlord_id: req.user.id }).orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/landlord/tenants', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/tenants', async (req, res) => {
  try {
    const { listing_id, name, phone, unit_label, monthly_rent, lease_start, lease_end } = req.body;
    if (!listing_id || !name || !phone || !monthly_rent) {
      return res.status(400).json({ error: 'listing_id, name, phone and monthly_rent are required' });
    }
    // Messages and rent reminders are emailed to this address
    // (server/tenantMessaging.js), so it's checked and normalized here.
    const email = cleanTenantEmail(req.body.email);
    if (!email.ok) return res.status(400).json({ error: 'Enter a valid email address, or leave it blank' });
    const listing = await db('listings').where({ id: listing_id, agent_id: req.user.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    // Landlord plan (shared/plans.js): once the free period and the trial are
    // over, a landlord with more than one unit who hasn't paid can keep
    // running the tenants they already have, but can't add new ones until
    // the plan is paid. A one-unit landlord is free for good.
    const plan = await planForUser(db, req.user);
    if (plan && !plan.active) {
      return res.status(402).json({
        code: 'landlord_plan_due',
        error: `Your landlord plan is due: ${plan.units} units at KES ${plan.price_month.toLocaleString()} a month. Pay from Settings to add tenants.`,
      });
    }
    let rentCode;
    if (String(req.body.rent_code || '').trim()) {
      rentCode = cleanRentCode(req.body.rent_code);
      if (!rentCode.ok) return res.status(400).json({ error: rentCode.error });
      if (await currentTenantUsingCode(db, req.user.id, rentCode.key)) return codeTaken(res, rentCode.code);
    } else {
      rentCode = await suggestedRentCode(db, req.user.id, unit_label);
    }
    const [{ id }] = await db('tenants').insert({
      landlord_id: req.user.id, listing_id, name, phone, email: email.email, unit_label,
      monthly_rent, lease_start, lease_end,
      rent_code: rentCode?.code || null, rent_code_key: rentCode?.key || null,
    }).returning('id');
    await logLandlordActivity(db, req.user.id, 'tenant_added', { tenant_id: id, name, listing_id, monthly_rent });
    res.status(201).json({ id, rent_code: rentCode?.code || null, message: 'Tenant added' });
  } catch (err) {
    if (err.constraint === RENT_CODE_INDEX) return codeTaken(res);
    reportError(err, { route: 'POST /api/landlord/tenants', userId: req.user.id }); res.status(500).json({ error: err.message });
  }
});

router.put('/tenants/:id', async (req, res) => {
  try {
    const tenant = await db('tenants').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
    const allowed = ['name', 'phone', 'email', 'unit_label', 'monthly_rent', 'lease_start', 'lease_end', 'status'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    if (update.email !== undefined) {
      const email = cleanTenantEmail(update.email);
      if (!email.ok) return res.status(400).json({ error: 'Enter a valid email address, or leave it blank' });
      update.email = email.email;
    }
    if (req.body.rent_code !== undefined) {
      if (!String(req.body.rent_code || '').trim()) {
        Object.assign(update, { rent_code: null, rent_code_key: null });
      } else {
        const rentCode = cleanRentCode(req.body.rent_code);
        if (!rentCode.ok) return res.status(400).json({ error: rentCode.error });
        if (await currentTenantUsingCode(db, req.user.id, rentCode.key, tenant.id)) return codeTaken(res, rentCode.code);
        Object.assign(update, { rent_code: rentCode.code, rent_code_key: rentCode.key });
      }
    }
    update.updated_at = new Date();
    const released = [];
    if (update.status === 'ended' && tenant.status !== 'ended') released.push(tenant.rent_code, tenant.unit_label);
    if (update.rent_code_key !== undefined && update.rent_code_key !== tenant.rent_code_key) released.push(tenant.rent_code);
    if (update.unit_label !== undefined && update.unit_label !== tenant.unit_label) released.push(tenant.unit_label);
    await db.transaction(async trx => {
      await trx('tenants').where({ id: tenant.id }).update(update);
      await releaseRentCodes(trx, tenant, released);
    });
    await logLandlordActivity(db, req.user.id, 'tenant_updated', {
      tenant_id: tenant.id, name: tenant.name, listing_id: tenant.listing_id,
      changed_fields: Object.keys(update).filter(k => k !== 'updated_at' && k !== 'rent_code_key'),
    });
    res.json({ message: 'Tenant updated' });
  } catch (err) {
    if (err.constraint === RENT_CODE_INDEX) return codeTaken(res);
    reportError(err, { route: 'PUT /api/landlord/tenants/:id', userId: req.user.id }); res.status(500).json({ error: err.message });
  }
});

router.delete('/tenants/:id', async (req, res) => {
  try {
    const tenant = await db('tenants').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
    await db.transaction(async trx => {
      await trx('tenants').where({ id: tenant.id }).update({ status: 'ended', updated_at: new Date() });
      if (tenant.status !== 'ended') await releaseRentCodes(trx, tenant, [tenant.rent_code, tenant.unit_label]);
    });
    await logLandlordActivity(db, req.user.id, 'tenant_ended', { tenant_id: tenant.id, name: tenant.name, listing_id: tenant.listing_id });
    res.json({ message: 'Tenant marked as ended' });
  } catch (err) { reportError(err, { route: 'DELETE /api/landlord/tenants/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// Lower-frequency, higher-stakes than a routine tenant message (it's what
// unlocks in-app delivery for that tenant), so its own tighter bucket
// rather than reusing tenant-messages.js's 60/15min sendLimit.
const inviteLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.TENANT_INVITE_RATE_LIMIT_MAX) || 20,
  keyGenerator: req => String(req.user.id),
  message: { error: 'Too many invites sent. Please try again later.' },
});

// POST /api/landlord/tenants/:id/invite -- emails the tenant a one-time
// link to connect their own OMARI account to this record (see
// server/tenantInvites.js). Sending a new one invalidates any unclaimed
// invite already out for this tenant.
router.post('/tenants/:id/invite', inviteLimit, async (req, res) => {
  try {
    const prepared = await db.transaction(async trx => {
      const tenant = await trx('tenants').where({ id: req.params.id, landlord_id: req.user.id }).forUpdate().first();
      if (!tenant) return { status: 404, error: 'Tenant not found' };
      if (!tenant.email) return { status: 400, error: 'Add an email for this tenant before inviting them' };
      if (tenant.linked_user_id) return { status: 409, error: 'This tenant is already connected to an OMARI account' };
      const rawToken = await createTenantInvite({ tenantId: tenant.id, landlordId: req.user.id, email: tenant.email }, trx);
      return { tenant, rawToken };
    });
    if (prepared.error) return res.status(prepared.status).json({ error: prepared.error });
    const { tenant, rawToken } = prepared;
    const [landlord, listing] = await Promise.all([
      db('users').where({ id: req.user.id }).select('name').first(),
      db('listings').where({ id: tenant.listing_id }).select('title').first(),
    ]);
    const delivery = await sendTenantInviteEmail({ landlord, tenant, property: listing?.title, rawToken });
    if (delivery?.devMode) return res.status(503).json({ error: 'Email is not configured; the invite was not sent.' });
    await logLandlordActivity(db, req.user.id, 'tenant_invited', { tenant_id: tenant.id, name: tenant.name, listing_id: tenant.listing_id });
    res.status(201).json({ message: 'Invite sent' });
  } catch (err) {
    reportError(err, { route: 'POST /api/landlord/tenants/:id/invite', userId: req.user.id, smtpResponse: err.smtpResponse });
    res.status(err.status || 500).json({ error: err.message, ...(err.code === 'email_sending_blocked' || err.code === 'email_rejected' ? { code: err.code } : {}) });
  }
});

// POST /api/landlord/tenants/:id/unlink -- disconnects the tenant's OMARI
// account from this record (e.g. they moved out). Does not touch the
// tenant_invites history; a fresh invite can be sent to re-link afterward.
router.post('/tenants/:id/unlink', async (req, res) => {
  try {
    const tenant = await db('tenants').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
    if (!tenant.linked_user_id) return res.status(409).json({ error: 'This tenant is not connected to an OMARI account' });
    await db.transaction(async trx => {
      await trx('tenants').where({ id: tenant.id }).update({ linked_user_id: null, updated_at: new Date() });
      await trx('tenant_document_shares').where({ tenant_id: tenant.id }).delete();
    });
    await logLandlordActivity(db, req.user.id, 'tenant_unlinked', { tenant_id: tenant.id, name: tenant.name, listing_id: tenant.listing_id });
    res.json({ message: 'Unlinked' });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/tenants/:id/unlink', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── RENT COLLECTION ───────────────────────────────────────────────────────────
router.get('/rent', async (req, res) => {
  try {
    const rows = await db('rent_payments as rp')
      .join('tenants as t', 'rp.tenant_id', 't.id')
      .select('rp.*', 't.name as tenant_name', 't.unit_label', 't.phone as tenant_phone')
      .where('rp.landlord_id', req.user.id)
      .orderBy('rp.due_date', 'desc');
    const balances = await addRentBalances(rows);
    // due_date arrives as a JS Date (a DATE column), so it has to be turned
    // back into 'YYYY-MM-DD' before comparing: comparing the Date itself
    // with a string was always false, and no charge was ever shown overdue.
    // "Today" is Kenya's date, not the server's (see nairobiDate()).
    const today = nairobiDate();
    res.json(balances.map(row => ({
      ...row,
      display_status: row.display_status === 'pending' && dateOnly(row.due_date) < today ? 'overdue' : row.display_status,
    })));
  } catch (err) { reportError(err, { route: 'GET /api/landlord/rent', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/rent/generate', async (req, res) => {
  try {
    const { period } = req.body;
    if (!period) return res.status(400).json({ error: 'period required, e.g. 2026-07' });
    const tenants = await db('tenants').where({ landlord_id: req.user.id, status: 'active' });
    let created = 0;
    for (const t of tenants) {
      const existing = await db('rent_payments').where({ tenant_id: t.id, period }).first();
      if (existing) continue;
      const [rent] = await db('rent_payments').insert({
        tenant_id: t.id, landlord_id: req.user.id, amount: t.monthly_rent,
        due_date: `${period}-01`, period, status: 'pending',
      }).returning('id');
      await db('rent_payments').where({ id: rent.id }).update({
        payment_reference: rentPaymentReference(rent.id),
      });
      created++;
    }
    // Only a real event when it actually created something -- a re-run for a
    // period already generated (the idempotency test below) creates zero
    // charges and would otherwise pad the feed with empty no-op entries.
    if (created > 0) await logLandlordActivity(db, req.user.id, 'rent_charged', { period, created });
    res.status(201).json({ message: `Generated ${created} rent charge(s) for ${period}`, created });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/rent/generate', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.patch('/rent/:id/paid', async (req, res) => {
  try {
    const row = await db('rent_payments').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!row) return res.status(404).json({ error: 'Rent payment not found' });
    const allocations = await db('landlord_receipt_allocations')
      .where({ rent_payment_id: row.id })
      .count('id as count')
      .first();
    if (Number(allocations.count) > 0) {
      return res.status(409).json({ error: 'This invoice has Paybill receipt allocations; settle it through the receipt allocation workflow.' });
    }
    const { mpesa_ref } = req.body;
    await db('rent_payments').where({ id: req.params.id }).update({
      status: 'paid', paid_date: new Date().toISOString().split('T')[0],
      mpesa_ref: mpesa_ref || null, updated_at: new Date(),
    });
    // rent_payments itself has no listing_id -- one extra, indexed-PK lookup
    // on the tenant it already knows about, so the activity feed can show a
    // real photo for this row too.
    const payingTenant = await db('tenants').where({ id: row.tenant_id }).first();
    await logLandlordActivity(db, req.user.id, 'rent_paid', {
      rent_payment_id: row.id, tenant_id: row.tenant_id, listing_id: payingTenant?.listing_id,
      amount: Number(row.amount), period: row.period, mpesa_ref: mpesa_ref || null,
    });
    res.json({ message: 'Marked as paid' });
  } catch (err) { reportError(err, { route: 'PATCH /api/landlord/rent/:id/paid', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── SUBSCRIPTION (rent-collection premium) ────────────────────────────────
// Self-serve half of enrollment -- an admin can also activate/deactivate a
// landlord's subscription from the Admin dashboard (PATCH
// /api/admin/landlords/:userId/subscription), landing on this exact same row.
router.get('/subscription', async (req, res) => {
  try {
    const sub = await db('landlord_subscriptions').where({ landlord_id: req.user.id }).first();
    res.json({
      active: sub?.status === 'active',
      amount: sub ? Number(sub.amount) : null,
      next_charge_at: sub?.next_charge_at || null,
      last_charged_at: sub?.last_charged_at || null,
    });
  } catch (err) { reportError(err, { route: 'GET /api/landlord/subscription', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/subscription/subscribe', async (req, res) => {
  try {
    if (!LANDLORD_MONTHLY_PREMIUM_KES) return res.status(400).json({ error: 'Rent collection premium is not yet configured' });
    const existing = await db('landlord_subscriptions').where({ landlord_id: req.user.id }).first();
    if (existing?.status === 'active') return res.status(409).json({ error: 'Already subscribed' });

    if (existing) {
      await db('landlord_subscriptions').where({ id: existing.id }).update({
        status: 'active', amount: LANDLORD_MONTHLY_PREMIUM_KES,
        next_charge_at: db.raw("now() + interval '1 month'"), updated_at: new Date(),
      });
    } else {
      await db('landlord_subscriptions').insert({
        landlord_id: req.user.id, amount: LANDLORD_MONTHLY_PREMIUM_KES, status: 'active',
        next_charge_at: db.raw("now() + interval '1 month'"),
      });
    }
    res.status(201).json({ message: 'Subscribed to the rent collection premium' });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/subscription/subscribe', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/subscription/cancel', async (req, res) => {
  try {
    const existing = await db('landlord_subscriptions').where({ landlord_id: req.user.id, status: 'active' }).first();
    if (!existing) return res.status(404).json({ error: 'No active subscription' });
    await db('landlord_subscriptions').where({ id: existing.id }).update({ status: 'lapsed', updated_at: new Date() });
    res.json({ message: 'Subscription cancelled' });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/subscription/cancel', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── INCOME STATEMENT (WI-35) ─────────────────────────────────────────────
// A landlord's own monthly P&L: rent actually collected against real costs
// actually incurred. Modeled directly on GET /api/stays/ext/kra-report's
// shape and rigor (server/routes/stays_ext.js) -- same
// { year, summary, monthly_breakdown } envelope, same "pre-seed every month
// so a quiet one is a real zero, not a missing key" approach -- with a
// per_property breakdown added, since (unlike that report, which rolls every
// stay listing into one number) a landlord genuinely wants to know which
// building is or isn't paying for itself.
//
// Same local-date subtlety as yearMonth() there: a DATE column and a
// TIMESTAMP WITHOUT TIME ZONE column (maintenance.created_at is the latter --
// see server/db.js's `t.timestamps(true, true)` on that table) both come
// back from node-postgres as a JS Date built from the raw wall-clock digits
// Postgres stored (see node_modules/postgres-date -- it only takes the
// UTC-offset branch when the source text actually carries a zone, which a
// bare `timestamp` column's text never does). Reading either with LOCAL
// getters recovers exactly the stored value; UTC getters would re-apply this
// process's own timezone on top of it and can misfile the boundary day
// (Kenya is UTC+3). rent_payments.period and landlord_subscription_charges
// .period are already plain 'YYYY-MM' strings -- no Date parsing at all -- so
// only the maintenance side needs this function.
function yearMonth(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 7);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
}

async function buildIncomeStatement(landlordId, year, propertyId) {
  const yearStr = String(year);

  // Income: rent actually collected. Unlike Stays bookings, rent_payments
  // carries zero commission split -- a landlord keeps 100% of every rent
  // payment (server/routes/mpesa.js's postRentPaymentLedger) -- so gross and
  // net are the same figure here; there is no rate to derive. rent_payments
  // itself has no listing_id column, so it's joined to tenants for one, the
  // same join GET /api/landlord/rent above already uses (rp.tenant_id ->
  // t.id), just also selecting t.listing_id for the per-property split below.
  let rentQuery = db('rent_payments as rp')
    .join('tenants as t', 'rp.tenant_id', 't.id')
    .where('rp.landlord_id', landlordId)
    .where('rp.period', 'like', `${yearStr}-%`)
    .select('rp.id', 'rp.amount', 'rp.status', 'rp.period', 't.listing_id');
  if (propertyId) rentQuery = rentQuery.where('t.listing_id', propertyId);
  const rentRows = (await addRentBalances(await rentQuery)).filter(row => row.recognized_income > 0);

  // Expenses, side 1: maintenance actually costed. `cost` can be set by PATCH
  // /api/maintenance/:id alongside any status, not only a terminal one, and
  // there's no separate "resolved_at" column -- so any row with a real cost
  // value is counted as a real incurred expense, dated by created_at (when it
  // was logged). Year-scoped at the SQL level (both bounds are bare
  // 'YYYY-MM-DD HH:MM:SS' literals compared against a column of the same
  // timestamp-without-tz type, so this comparison happens entirely inside
  // Postgres against its own stored wall-clock value -- no JS Date, no
  // timezone question, unlike the month-bucketing below which does need one).
  // 2026-12-21: a repair booked through OMARI (server/maintenanceBookings.js)
  // gets its cost and completed_at when the job completes, so it's dated by
  // when it was finished; older rows with no completed_at keep created_at.
  let maintQuery = db('maintenance')
    .where({ landlord_id: landlordId })
    .whereNotNull('cost')
    .whereRaw('coalesce(completed_at, created_at) between ? and ?', [`${yearStr}-01-01 00:00:00`, `${yearStr}-12-31 23:59:59.999999`])
    .select('cost', 'listing_id', db.raw('coalesce(completed_at, created_at) as created_at'));
  if (propertyId) maintQuery = maintQuery.where('listing_id', propertyId);
  const maintRows = await maintQuery;

  // Expenses, side 2: the landlord's own OMARI subscription premium
  // (server/routes/mpesa.js's chargeLandlordSubscriptions()). This is real
  // money leaving the landlord, but it's billed once per landlord, platform-
  // wide -- never per property -- so it's left out entirely when a single
  // property is requested (there is no such thing as "this property's share"
  // of it) and never joined into per_property below either; it only ever
  // appears as its own named summary/monthly line.
  const subChargeRows = propertyId ? [] : await db('landlord_subscription_charges')
    .where({ landlord_id: landlordId, status: 'paid' })
    .where('period', 'like', `${yearStr}-%`)
    .select('amount', 'period');

  // Pre-seed every month so a quiet one reports a real zero, not a missing
  // key -- same reason the KRA report pre-seeds all 12 months.
  const monthly = {};
  for (let m = 1; m <= 12; m++) {
    const key = `${yearStr}-${String(m).padStart(2, '0')}`;
    monthly[key] = { income: 0, maintenance_expense: 0, subscription_expense: 0, expenses: 0, net: 0 };
  }
  rentRows.forEach(r => { if (monthly[r.period]) monthly[r.period].income += Number(r.recognized_income || 0); });
  maintRows.forEach(m => {
    const key = yearMonth(m.created_at);
    if (monthly[key]) monthly[key].maintenance_expense += Number(m.cost || 0);
  });
  subChargeRows.forEach(s => { if (monthly[s.period]) monthly[s.period].subscription_expense += Number(s.amount || 0); });
  Object.values(monthly).forEach(row => {
    row.expenses = row.maintenance_expense + row.subscription_expense;
    row.net = row.income - row.expenses;
  });

  const total_income = rentRows.reduce((s, r) => s + Number(r.recognized_income || 0), 0);
  const total_maintenance_expense = maintRows.reduce((s, m) => s + Number(m.cost || 0), 0);
  const total_subscription_expense = subChargeRows.reduce((s, c) => s + Number(c.amount || 0), 0);
  const total_expenses = total_maintenance_expense + total_subscription_expense;

  // Per-property breakdown. The subscription premium is deliberately absent
  // from every row here -- see the comment above where it's queried.
  const propertyIds = [...new Set([
    ...rentRows.map(r => r.listing_id).filter(Boolean),
    ...maintRows.map(m => m.listing_id).filter(Boolean),
  ])];
  let per_property = [];
  if (propertyIds.length) {
    const listings = await db('listings').whereIn('id', propertyIds).select('id', 'title');
    const titleById = new Map(listings.map(l => [l.id, l.title]));
    per_property = propertyIds.map(id => {
      const income = rentRows.filter(r => r.listing_id === id).reduce((s, r) => s + Number(r.recognized_income || 0), 0);
      const maintenance_expense = maintRows.filter(m => m.listing_id === id).reduce((s, m) => s + Number(m.cost || 0), 0);
      return {
        property_id: id,
        title: titleById.get(id) || `Listing #${id}`,
        income, maintenance_expense,
        expenses: maintenance_expense,
        net: income - maintenance_expense,
      };
    }).sort((a, b) => b.income - a.income);
  }

  return {
    year: Number(year),
    property_id: propertyId || null,
    summary: {
      income: Math.round(total_income),
      maintenance_expense: Math.round(total_maintenance_expense),
      subscription_expense: Math.round(total_subscription_expense),
      expenses: Math.round(total_expenses),
      net: Math.round(total_income - total_expenses),
    },
    monthly_breakdown: monthly,
    per_property,
  };
}

// Shared by both routes below: resolves year/property_id, checks ownership of
// an explicit property_id (never trusting it blindly the way listing_id is
// never trusted elsewhere in this file), and on any problem sends the error
// response itself and returns null so the caller just bails out.
async function resolveIncomeStatement(req, res) {
  const year = Number(req.query.year) || new Date().getFullYear();
  let propertyId = null;
  if (req.query.property_id !== undefined && req.query.property_id !== '') {
    propertyId = Number(req.query.property_id);
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      res.status(400).json({ error: 'property_id must be a positive integer' });
      return null;
    }
    const owns = await db('listings').where({ id: propertyId, agent_id: req.user.id }).first();
    if (!owns) { res.status(404).json({ error: 'Property not found' }); return null; }
  }
  return buildIncomeStatement(req.user.id, year, propertyId);
}

router.get('/income-statement', async (req, res) => {
  try {
    const statement = await resolveIncomeStatement(req, res);
    if (!statement) return; // resolveIncomeStatement already sent 400/404
    res.json(statement);
  } catch (err) { reportError(err, { route: 'GET /api/landlord/income-statement', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.get('/income-statement.csv', async (req, res) => {
  try {
    const statement = await resolveIncomeStatement(req, res);
    if (!statement) return;

    const lines = [
      csvRow(['OMARI Income Statement', statement.year, statement.property_id ? `Property #${statement.property_id}` : 'All properties']),
      '',
      csvRow(['Month', 'Income', 'Maintenance Expense', 'Subscription Expense', 'Total Expenses', 'Net']),
      ...Object.keys(statement.monthly_breakdown).sort().map(period => {
        const m = statement.monthly_breakdown[period];
        return csvRow([period, m.income, m.maintenance_expense, m.subscription_expense, m.expenses, m.net]);
      }),
      '',
      csvRow(['TOTAL', statement.summary.income, statement.summary.maintenance_expense, statement.summary.subscription_expense, statement.summary.expenses, statement.summary.net]),
      '',
      csvRow(['Per-Property Breakdown (subscription premium excluded -- billed platform-wide, not per property)']),
      csvRow(['Property', 'Income', 'Maintenance Expense', 'Net']),
      ...statement.per_property.map(p => csvRow([p.title, p.income, p.maintenance_expense, p.net])),
    ];

    const filename = `omari-income-statement-${statement.year}${statement.property_id ? '-property-' + statement.property_id : ''}.csv`;
    sendCsv(res, filename, lines);
  } catch (err) { reportError(err, { route: 'GET /api/landlord/income-statement.csv', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── DOCUMENTS ──────────────────────────────────────────────────────────────
router.get('/documents', async (req, res) => {
  try {
    const rows = await db('documents').where({ landlord_id: req.user.id })
      .orderBy('created_at', 'desc')
      .select('id', 'category', 'filename', 'file_size', 'tenant_id', 'listing_id', 'created_at', 'last_broadcast_at');
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/landlord/documents', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.post('/documents', (req, res, next) => {
  upload.single('file')(req, res, err => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'file is required' });
    const { category, tenant_id, listing_id } = req.body;
    const relPath = path.relative(ROOT, req.file.path);
    const [{ id }] = await db('documents').insert({
      landlord_id: req.user.id,
      tenant_id: tenant_id || null,
      listing_id: listing_id || null,
      category: category || 'other',
      filename: req.file.originalname,
      file_path: relPath,
      file_size: req.file.size,
    }).returning('id');
    res.status(201).json({ id, filename: req.file.originalname, message: 'Document uploaded' });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/documents', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.get('/documents/:id/file', async (req, res) => {
  try {
    const doc = await db('documents').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const absPath = path.join(ROOT, doc.file_path);
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'File missing on server' });
    res.download(absPath, doc.filename);
  } catch (err) { reportError(err, { route: 'GET /api/landlord/documents/:id/file', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/landlord/documents/:id/send — email this document to active
// tenants, either across every property (scope: 'all') or one listing
// (scope: 'listing', listing_id required). Phase 1 is deliberately
// fire-and-forget: no per-tenant delivery tracking, just the aggregate
// counts the caller needs to show an honest result instead of a blind
// "sent" toast. Tenants who never gave an email are skipped, not failed.
// Free-tier guardrail against runaway sends damaging OMARI's own sender
// reputation (every broadcast email goes out from OMARI's address, not the
// landlord's) -- see ops board WI-72 for the real premium-gate decision
// this is deliberately standing in for, not built yet.
const BROADCAST_RECIPIENT_CAP = 20;
// Categories/documents meant for exactly one tenant (a lease, an ID copy,
// a receipt) must never go out to everyone -- the UI never sets tenant_id
// or these categories today, but the upload endpoint accepts both, so this
// has to be enforced here, not assumed from how the UI currently behaves.
const SINGLE_TENANT_DOC_CATEGORIES = new Set(['lease', 'id', 'receipt']);

router.post('/documents/:id/send', async (req, res) => {
  try {
    const doc = await db('documents').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    if (doc.tenant_id || SINGLE_TENANT_DOC_CATEGORIES.has(doc.category)) {
      return res.status(400).json({ error: 'This document is tied to one tenant and cannot be broadcast to everyone' });
    }
    const absPath = path.join(ROOT, doc.file_path);
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'File missing on server' });

    const { scope, listing_id } = req.body;
    if (scope !== 'all' && scope !== 'listing') {
      return res.status(400).json({ error: 'scope must be "all" or "listing"' });
    }

    // A tenant on notice is still living in the unit -- a memo or a
    // maintenance notice still applies to them, unlike one who's already
    // ended their lease.
    let tenantsQuery = db('tenants').where({ landlord_id: req.user.id }).whereIn('status', ['active', 'notice']);
    if (scope === 'listing') {
      const listingId = Number(listing_id);
      if (!Number.isInteger(listingId)) return res.status(400).json({ error: 'listing_id is required for scope "listing"' });
      const owns = await db('listings').where({ id: listingId, agent_id: req.user.id }).first();
      if (!owns) return res.status(403).json({ error: 'Not your property' });
      tenantsQuery = tenantsQuery.where({ listing_id: listingId });
    }
    const tenants = await tenantsQuery;
    const landlord = await db('users').where({ id: req.user.id }).first();
    const landlordName = landlord?.name || 'Your landlord';

    // Resolve the real, deduped recipient list before sending anything --
    // the cap has to apply to actual emails that would go out, and a
    // tenant whose email happens to match another tenant's must not be
    // billed against the cap or mailed twice.
    const seenEmails = new Set();
    const recipients = [];
    let skipped = 0;
    for (const tenant of tenants) {
      const email = tenant.email ? tenant.email.trim().toLowerCase() : '';
      if (!email || seenEmails.has(email)) { skipped++; continue; }
      seenEmails.add(email);
      recipients.push({ ...tenant, email });
    }
    if (recipients.length > BROADCAST_RECIPIENT_CAP) {
      return res.status(400).json({
        error: `This would reach ${recipients.length} tenants, but sends are capped at ${BROADCAST_RECIPIENT_CAP} for now. Contact support if you need a higher limit.`,
      });
    }

    if (tenants.length) {
      await db('tenant_document_shares')
        .insert(tenants.map(tenant => ({ document_id: doc.id, tenant_id: tenant.id })))
        .onConflict(['document_id', 'tenant_id']).ignore();
      const users = [...new Set(tenants.map(tenant => tenant.linked_user_id).filter(Boolean))];
      for (const userId of users) {
        try {
          await notifyUser(db, { userId, type: 'tenant_documents_available',
            text: 'Your landlord shared a document with you', link: 'my-tenancy' });
        } catch (err) {
          reportError(err, { route: 'landlord document share notification', userId });
        }
      }
    }

    let sent = 0, devMode = 0, failed = 0;
    for (const tenant of recipients) {
      try {
        const result = await sendMail({
          to: tenant.email,
          subject: `${landlordName} shared a document with you: ${doc.filename}`,
          text: `${landlordName} has shared a document with you via OMARI: ${doc.filename}. It's attached to this email.`,
          attachments: [{ filename: doc.filename, path: absPath }],
          replyTo: landlord?.email || undefined,
        });
        if (result?.devMode) devMode++; else sent++;
      } catch (sendErr) {
        failed++;
        reportError(sendErr, { route: 'POST /api/landlord/documents/:id/send', userId: req.user.id, detail: `tenant ${tenant.id}` });
      }
    }
    // Only a real send should claim "Sent <date>" on the document -- a
    // broadcast where every recipient was skipped or failed never actually
    // reached anyone.
    if (sent > 0) await db('documents').where({ id: doc.id }).update({ last_broadcast_at: new Date() });
    await logLandlordActivity(db, req.user.id, 'document_broadcast', {
      document_id: doc.id, filename: doc.filename, scope, listing_id: scope === 'listing' ? Number(listing_id) : null,
      sent, skipped, failed, dev_mode: devMode,
    });
    res.json({ sent, skipped, failed, devMode, shared: tenants.length });
  } catch (err) { reportError(err, { route: 'POST /api/landlord/documents/:id/send', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.delete('/documents/:id', async (req, res) => {
  try {
    const doc = await db('documents').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const absPath = path.join(ROOT, doc.file_path);
    fs.unlink(absPath, () => {});
    await db('documents').where({ id: req.params.id }).delete();
    res.json({ message: 'Document deleted' });
  } catch (err) { reportError(err, { route: 'DELETE /api/landlord/documents/:id', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── NOTIFICATION PREFERENCES ────────────────────────────────────────────────
// Settings > Notifications in the portal. See server/notificationPreferences.js
// for the defaults and for shouldNotify(), which every gated notifyUser() call
// site checks before firing.
router.get('/notification-preferences', async (req, res) => {
  try {
    res.json(await getNotificationPreferences(db, req.user.id, LANDLORD_PREFERENCE_KEYS));
  } catch (err) { reportError(err, { route: 'GET /api/landlord/notification-preferences', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

router.put('/notification-preferences', async (req, res) => {
  try {
    res.json(await setNotificationPreferences(db, req.user.id, req.body || {}, LANDLORD_PREFERENCE_KEYS));
  } catch (err) { reportError(err, { route: 'PUT /api/landlord/notification-preferences', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// ── RECENT ACTIVITY ──────────────────────────────────────────────────────────
// Feeds the dashboard's "Recent Activity" card. Rows are written by
// logLandlordActivity() from the rent/maintenance/tenant write paths above and
// in server/routes/maintenance.js -- this route only ever reads them back,
// most-recent-first, scoped to the caller's own landlord_id.
router.get('/activity', async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const [data, total] = await Promise.all([
      db('landlord_activity').where({ landlord_id: req.user.id })
        .orderBy('created_at', 'desc').limit(limit).offset(offset),
      db('landlord_activity').where({ landlord_id: req.user.id }).count('id as n').first(),
    ]);
    res.json({ data, total: Number(total.n) });
  } catch (err) { reportError(err, { route: 'GET /api/landlord/activity', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
