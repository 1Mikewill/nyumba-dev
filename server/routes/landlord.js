import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { LANDLORD_MONTHLY_PREMIUM_KES } from './mpesa.js';
import { logLandlordActivity } from '../landlordActivity.js';
import { getNotificationPreferences, setNotificationPreferences } from '../notificationPreferences.js';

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

    const [totalProperties, occupiedUnits, monthIncome, outstanding, trend] = await Promise.all([
      db('listings').where({ agent_id: landlordId }).count('id as n').first(),
      db('tenants').where({ landlord_id: landlordId, status: 'active' }).count('id as n').first(),
      db('rent_payments').where({ landlord_id: landlordId, status: 'paid', period: currentPeriod }).sum('amount as total').first(),
      db('rent_payments').where({ landlord_id: landlordId }).whereIn('status', ['pending', 'overdue']).sum('amount as total').first(),
      db('rent_payments').where({ landlord_id: landlordId, status: 'paid' })
        .groupBy('period').orderBy('period', 'desc').limit(8).select('period', db.raw('sum(amount) as total')),
    ]);

    res.json({
      total_properties: Number(totalProperties.n) || 0,
      occupied_units: Number(occupiedUnits.n) || 0,
      monthly_income: Number(monthIncome.total) || 0,
      outstanding: Number(outstanding.total) || 0,
      income_trend: trend.reverse().map(r => ({ period: r.period, total: Number(r.total) })),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── TENANTS ──────────────────────────────────────────────────────────────────
router.get('/tenants', async (req, res) => {
  try {
    const rows = await db('tenants').where({ landlord_id: req.user.id }).orderBy('created_at', 'desc');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/tenants', async (req, res) => {
  try {
    const { listing_id, name, phone, email, unit_label, monthly_rent, lease_start, lease_end } = req.body;
    if (!listing_id || !name || !phone || !monthly_rent) {
      return res.status(400).json({ error: 'listing_id, name, phone and monthly_rent are required' });
    }
    const listing = await db('listings').where({ id: listing_id, agent_id: req.user.id }).first();
    if (!listing) return res.status(404).json({ error: 'Listing not found' });
    const [{ id }] = await db('tenants').insert({
      landlord_id: req.user.id, listing_id, name, phone, email, unit_label,
      monthly_rent, lease_start, lease_end,
    }).returning('id');
    await logLandlordActivity(db, req.user.id, 'tenant_added', { tenant_id: id, name, listing_id, monthly_rent });
    res.status(201).json({ id, message: 'Tenant added' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/tenants/:id', async (req, res) => {
  try {
    const tenant = await db('tenants').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
    const allowed = ['name', 'phone', 'email', 'unit_label', 'monthly_rent', 'lease_start', 'lease_end', 'status'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    update.updated_at = new Date();
    await db('tenants').where({ id: req.params.id }).update(update);
    await logLandlordActivity(db, req.user.id, 'tenant_updated', {
      tenant_id: tenant.id, name: tenant.name, changed_fields: Object.keys(update).filter(k => k !== 'updated_at'),
    });
    res.json({ message: 'Tenant updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/tenants/:id', async (req, res) => {
  try {
    const tenant = await db('tenants').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!tenant) return res.status(404).json({ error: 'Tenant not found' });
    await db('tenants').where({ id: req.params.id }).update({ status: 'ended', updated_at: new Date() });
    await logLandlordActivity(db, req.user.id, 'tenant_ended', { tenant_id: tenant.id, name: tenant.name });
    res.json({ message: 'Tenant marked as ended' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── RENT COLLECTION ───────────────────────────────────────────────────────────
router.get('/rent', async (req, res) => {
  try {
    const rows = await db('rent_payments as rp')
      .join('tenants as t', 'rp.tenant_id', 't.id')
      .select('rp.*', 't.name as tenant_name', 't.unit_label', 't.phone as tenant_phone')
      .where('rp.landlord_id', req.user.id)
      .orderBy('rp.due_date', 'desc');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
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
      await db('rent_payments').insert({
        tenant_id: t.id, landlord_id: req.user.id, amount: t.monthly_rent,
        due_date: `${period}-01`, period, status: 'pending',
      });
      created++;
    }
    // Only a real event when it actually created something -- a re-run for a
    // period already generated (the idempotency test below) creates zero
    // charges and would otherwise pad the feed with empty no-op entries.
    if (created > 0) await logLandlordActivity(db, req.user.id, 'rent_charged', { period, created });
    res.status(201).json({ message: `Generated ${created} rent charge(s) for ${period}`, created });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.patch('/rent/:id/paid', async (req, res) => {
  try {
    const row = await db('rent_payments').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!row) return res.status(404).json({ error: 'Rent payment not found' });
    const { mpesa_ref } = req.body;
    await db('rent_payments').where({ id: req.params.id }).update({
      status: 'paid', paid_date: new Date().toISOString().split('T')[0],
      mpesa_ref: mpesa_ref || null, updated_at: new Date(),
    });
    await logLandlordActivity(db, req.user.id, 'rent_paid', {
      rent_payment_id: row.id, tenant_id: row.tenant_id, amount: Number(row.amount), period: row.period, mpesa_ref: mpesa_ref || null,
    });
    res.json({ message: 'Marked as paid' });
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/subscription/cancel', async (req, res) => {
  try {
    const existing = await db('landlord_subscriptions').where({ landlord_id: req.user.id, status: 'active' }).first();
    if (!existing) return res.status(404).json({ error: 'No active subscription' });
    await db('landlord_subscriptions').where({ id: existing.id }).update({ status: 'lapsed', updated_at: new Date() });
    res.json({ message: 'Subscription cancelled' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── DOCUMENTS ──────────────────────────────────────────────────────────────
router.get('/documents', async (req, res) => {
  try {
    const rows = await db('documents').where({ landlord_id: req.user.id })
      .orderBy('created_at', 'desc')
      .select('id', 'category', 'filename', 'file_size', 'tenant_id', 'listing_id', 'created_at');
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/documents/:id/file', async (req, res) => {
  try {
    const doc = await db('documents').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const absPath = path.join(ROOT, doc.file_path);
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'File missing on server' });
    res.download(absPath, doc.filename);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/documents/:id', async (req, res) => {
  try {
    const doc = await db('documents').where({ id: req.params.id, landlord_id: req.user.id }).first();
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const absPath = path.join(ROOT, doc.file_path);
    fs.unlink(absPath, () => {});
    await db('documents').where({ id: req.params.id }).delete();
    res.json({ message: 'Document deleted' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── NOTIFICATION PREFERENCES ────────────────────────────────────────────────
// Settings > Notifications in the portal. See server/notificationPreferences.js
// for the defaults and for shouldNotify(), which every gated notifyUser() call
// site checks before firing.
router.get('/notification-preferences', async (req, res) => {
  try {
    res.json(await getNotificationPreferences(db, req.user.id));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/notification-preferences', async (req, res) => {
  try {
    res.json(await setNotificationPreferences(db, req.user.id, req.body || {}));
  } catch (err) { res.status(500).json({ error: err.message }); }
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
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
