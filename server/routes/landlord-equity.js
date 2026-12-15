import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logLandlordActivity } from '../landlordActivity.js';
import { equityRentEnabled, newNoticeLogin, passwordDigest } from '../jengaNotices.js';

// A landlord's Equity (Jenga) notice address. The landlord enters it, with its
// username and password, in their own Jenga account. OMARI holds none of their
// bank keys and cannot move their money. Payments, the review queue and manual
// matching are the existing /api/landlord/mpesa routes.

const router = Router();
router.use(requireAuth, requireRole('landlord', 'admin'));

const landlordOnly = (req, res, next) =>
  req.user.role === 'landlord' ? next() : res.status(403).json({ error: 'Landlord access required' });
const whenEnabled = (_req, res, next) =>
  equityRentEnabled() ? next() : res.status(404).json({ error: 'Equity rent notices are not switched on' });

function noticeUrl(req, publicKey) {
  const origin = process.env.PAYBILL_PUBLIC_ORIGIN || `${req.protocol}://${req.get('host')}`;
  return `${origin.replace(/\/+$/, '')}/api/jenga/ipn/${publicKey}`;
}

function view(req, account) {
  if (!account) return null;
  return {
    id: account.id,
    url: noticeUrl(req, account.public_key),
    username: account.username,
    verification_state: account.verification_state,
    auto_allocate_enabled: account.auto_allocate_enabled,
    last_notice_at: account.last_notice_at,
  };
}

const fail = (res, err, where, message) => {
  console.error(`[${where}]`, err.message);
  res.status(500).json({ error: message });
};

router.get('/account', landlordOnly, async (req, res) => {
  try {
    if (!equityRentEnabled()) return res.json({ enabled: false, account: null });
    const account = await db('landlord_equity_accounts').where({ landlord_id: req.user.id }).first();
    res.json({ enabled: true, account: view(req, account) });
  } catch (err) { fail(res, err, 'GET /api/landlord/equity/account', 'Could not load your Equity setup'); }
});

// Creates the address, or issues a new password for it. The password is in this
// one response and is never readable again.
router.post('/account', landlordOnly, whenEnabled, async (req, res) => {
  try {
    const login = newNoticeLogin();
    const existing = await db('landlord_equity_accounts').where({ landlord_id: req.user.id }).first();
    if (existing) {
      await db('landlord_equity_accounts').where({ id: existing.id })
        .update({ password_hash: passwordDigest(login.password), updated_at: new Date() });
    } else {
      try {
        await db('landlord_equity_accounts').insert({
          landlord_id: req.user.id, public_key: login.publicKey, username: login.username,
          password_hash: passwordDigest(login.password),
        });
      } catch (err) {
        if (err.code !== '23505') throw err;
        return res.status(409).json({ error: 'This is already being set up. Refresh the page.' });
      }
    }
    const account = await db('landlord_equity_accounts').where({ landlord_id: req.user.id }).first();
    res.status(existing ? 200 : 201).json({ account: view(req, account), password: login.password });
  } catch (err) { fail(res, err, 'POST /api/landlord/equity/account', 'Could not set up Equity notices'); }
});

// Turning it off stops new notices. Payments already received are kept.
router.delete('/account', landlordOnly, async (req, res) => {
  try {
    await db('landlord_equity_accounts').where({ landlord_id: req.user.id }).delete();
    res.json({ message: 'Equity notices are off' });
  } catch (err) { fail(res, err, 'DELETE /api/landlord/equity/account', 'Could not turn that off'); }
});

router.post('/account/auto-allocate', landlordOnly, whenEnabled, async (req, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean' });
  try {
    const account = await db('landlord_equity_accounts').where({ landlord_id: req.user.id }).first();
    if (!account) return res.status(404).json({ error: 'Set up Equity notices first' });
    if (enabled && account.verification_state !== 'verified') {
      return res.status(409).json({ error: 'Automatic matching needs OMARI to check this account first' });
    }
    await db('landlord_equity_accounts').where({ id: account.id }).update({ auto_allocate_enabled: enabled, updated_at: new Date() });
    res.json({ auto_allocate_enabled: enabled });
  } catch (err) { fail(res, err, 'POST /api/landlord/equity/account/auto-allocate', 'Could not update that setting'); }
});

router.get('/admin/accounts', requireRole('admin'), async (_req, res) => {
  try {
    const accounts = await db('landlord_equity_accounts as a')
      .join('users as u', 'u.id', 'a.landlord_id')
      .select('a.id', 'a.landlord_id', 'a.verification_state', 'a.auto_allocate_enabled', 'a.last_notice_at',
        'u.name as landlord_name', 'u.email as landlord_email')
      .orderBy('a.created_at', 'desc');
    res.json({ accounts });
  } catch (err) { fail(res, err, 'GET /api/landlord/equity/admin/accounts', 'Could not load Equity accounts'); }
});

router.post('/admin/accounts/:landlordId/verify', requireRole('admin'), async (req, res) => {
  const evidence = typeof req.body?.evidence === 'string' ? req.body.evidence.trim().slice(0, 1000) : '';
  if (evidence.length < 8) return res.status(400).json({ error: 'Provide a statement/evidence note of at least 8 characters' });
  try {
    const landlordId = Number(req.params.landlordId);
    const account = Number.isInteger(landlordId)
      ? await db('landlord_equity_accounts').where({ landlord_id: landlordId }).first() : null;
    if (!account) return res.status(404).json({ error: 'Equity account not found' });
    await db.transaction(async trx => {
      await trx('landlord_equity_accounts').where({ id: account.id }).update({
        verification_state: 'verified', verification_admin_id: req.user.id, verification_note: evidence, updated_at: new Date(),
      });
      await logLandlordActivity(trx, account.landlord_id, 'equity_account_verified', { admin_id: req.user.id });
    });
    res.json({ verification_state: 'verified' });
  } catch (err) { fail(res, err, 'POST /api/landlord/equity/admin/accounts/:landlordId/verify', 'Could not verify that account'); }
});

export default router;
