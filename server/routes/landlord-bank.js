import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { requirePermission } from '../owner.js';
import { hideContacts } from '../mask.js';
import { logLandlordActivity } from '../landlordActivity.js';
import { BANKS, bankRentEnabled, isBankProvider, newNoticeLogin, passwordDigest } from '../bankNotices.js';

// A landlord's bank-notice address, for rent paid into their OWN bank account
// (Equity through Jenga, KCB through Buni). The landlord gives the bank the
// address (Equity also takes a username and password). OMARI holds none of
// their bank keys and cannot move their money. Payments, the review queue and
// manual matching are the existing /api/landlord/mpesa routes.

const router = Router();
router.use(requireAuth, requireRole('landlord', 'admin'));

const NOTICE_PATH = { equity: '/api/jenga/ipn/', kcb: '/api/kcb/ipn/' };

const landlordOnly = (req, res, next) =>
  req.user.role === 'landlord' ? next() : res.status(403).json({ error: 'Landlord access required' });

// Every bank route past this point is for one known bank that is switched on.
function bank(req, res, next) {
  const { provider } = req.params;
  if (!isBankProvider(provider)) return res.status(404).json({ error: 'Unknown bank' });
  if (!bankRentEnabled(provider)) return res.status(404).json({ error: `${BANKS[provider].label} rent notices are not switched on` });
  req.provider = provider;
  next();
}

function noticeUrl(req, provider, publicKey) {
  const origin = process.env.PAYBILL_PUBLIC_ORIGIN || `${req.protocol}://${req.get('host')}`;
  return `${origin.replace(/\/+$/, '')}${NOTICE_PATH[provider]}${publicKey}`;
}

function view(req, account) {
  if (!account) return null;
  return {
    id: account.id,
    provider: account.provider,
    url: noticeUrl(req, account.provider, account.public_key),
    username: account.username || null,
    verification_state: account.verification_state,
    auto_allocate_enabled: account.auto_allocate_enabled,
    last_notice_at: account.last_notice_at,
  };
}

const fail = (res, err, where, message) => {
  console.error(`[${where}]`, err.message);
  res.status(500).json({ error: message });
};

// Which banks are on for this landlord, and their setup if any.
router.get('/accounts', landlordOnly, async (req, res) => {
  try {
    const providers = Object.keys(BANKS).filter(bankRentEnabled);
    const rows = providers.length
      ? await db('landlord_bank_accounts').where({ landlord_id: req.user.id }).whereIn('provider', providers) : [];
    res.json({
      banks: providers.map(provider => ({
        provider,
        label: BANKS[provider].label,
        uses_login: BANKS[provider].usesLogin,
        account: view(req, rows.find(row => row.provider === provider)),
      })),
    });
  } catch (err) { fail(res, err, 'GET /api/landlord/bank/accounts', 'Could not load your bank setup'); }
});

// Creates the address, or issues a new password for it (Equity). The password is
// in this one response and is never readable again.
router.post('/:provider/account', landlordOnly, bank, async (req, res) => {
  const { provider } = req;
  try {
    const login = newNoticeLogin();
    const usesLogin = BANKS[provider].usesLogin;
    const existing = await db('landlord_bank_accounts').where({ landlord_id: req.user.id, provider }).first();
    if (existing) {
      if (usesLogin) {
        await db('landlord_bank_accounts').where({ id: existing.id }).update({ password_hash: passwordDigest(login.password), updated_at: new Date() });
      }
    } else {
      try {
        await db('landlord_bank_accounts').insert({
          landlord_id: req.user.id, provider, public_key: login.publicKey,
          username: usesLogin ? login.username : null,
          password_hash: usesLogin ? passwordDigest(login.password) : null,
        });
      } catch (err) {
        if (err.code !== '23505') throw err;
        return res.status(409).json({ error: 'This is already being set up. Refresh the page.' });
      }
    }
    const account = await db('landlord_bank_accounts').where({ landlord_id: req.user.id, provider }).first();
    res.status(existing ? 200 : 201).json({ account: view(req, account), password: usesLogin ? login.password : undefined });
  } catch (err) { fail(res, err, 'POST /api/landlord/bank/:provider/account', 'Could not set that up'); }
});

// Turning it off stops new notices. Payments already received are kept.
router.delete('/:provider/account', landlordOnly, async (req, res) => {
  if (!isBankProvider(req.params.provider)) return res.status(404).json({ error: 'Unknown bank' });
  try {
    await db('landlord_bank_accounts').where({ landlord_id: req.user.id, provider: req.params.provider }).delete();
    res.json({ message: 'Notices are off' });
  } catch (err) { fail(res, err, 'DELETE /api/landlord/bank/:provider/account', 'Could not turn that off'); }
});

router.post('/:provider/account/auto-allocate', landlordOnly, bank, async (req, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean' });
  try {
    const account = await db('landlord_bank_accounts').where({ landlord_id: req.user.id, provider: req.provider }).first();
    if (!account) return res.status(404).json({ error: 'Set this up first' });
    if (enabled && account.verification_state !== 'verified') {
      return res.status(409).json({ error: 'Automatic matching needs OMARI to check this account first' });
    }
    await db('landlord_bank_accounts').where({ id: account.id }).update({ auto_allocate_enabled: enabled, updated_at: new Date() });
    res.json({ auto_allocate_enabled: enabled });
  } catch (err) { fail(res, err, 'POST /api/landlord/bank/:provider/account/auto-allocate', 'Could not update that setting'); }
});

router.get('/admin/accounts', requirePermission('money.view'), async (req, res) => {
  try {
    const accounts = await db('landlord_bank_accounts as a')
      .join('users as u', 'u.id', 'a.landlord_id')
      .select('a.id', 'a.provider', 'a.landlord_id', 'a.verification_state', 'a.auto_allocate_enabled', 'a.last_notice_at',
        'u.name as landlord_name', 'u.email as landlord_email')
      .orderBy('a.created_at', 'desc');
    res.json({ accounts: hideContacts(req.user, accounts.map(account => ({ ...account, bank_label: BANKS[account.provider]?.label || account.provider }))) });
  } catch (err) { fail(res, err, 'GET /api/landlord/bank/admin/accounts', 'Could not load bank accounts'); }
});

router.post('/admin/accounts/:landlordId/:provider/verify', requirePermission('owner'), async (req, res) => {
  const evidence = typeof req.body?.evidence === 'string' ? req.body.evidence.trim().slice(0, 1000) : '';
  if (evidence.length < 8) return res.status(400).json({ error: 'Provide a statement/evidence note of at least 8 characters' });
  if (!isBankProvider(req.params.provider)) return res.status(404).json({ error: 'Unknown bank' });
  try {
    const landlordId = Number(req.params.landlordId);
    const account = Number.isInteger(landlordId)
      ? await db('landlord_bank_accounts').where({ landlord_id: landlordId, provider: req.params.provider }).first() : null;
    if (!account) return res.status(404).json({ error: 'Account not found' });
    await db.transaction(async trx => {
      await trx('landlord_bank_accounts').where({ id: account.id }).update({
        verification_state: 'verified', verification_admin_id: req.user.id, verification_note: evidence, updated_at: new Date(),
      });
      await logLandlordActivity(trx, account.landlord_id, `${req.params.provider}_account_verified`, { admin_id: req.user.id });
    });
    res.json({ verification_state: 'verified' });
  } catch (err) { fail(res, err, 'POST /api/landlord/bank/admin/accounts/:landlordId/:provider/verify', 'Could not verify that account'); }
});

export default router;
