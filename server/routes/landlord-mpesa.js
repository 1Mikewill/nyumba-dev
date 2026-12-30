import { Router } from 'express';
import axios from 'axios';
import crypto from 'crypto';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { requirePermission } from '../owner.js';
import { hideContacts } from '../mask.js';
import { logLandlordActivity } from '../landlordActivity.js';
import { decryptSecret, encryptSecret, redactForLog } from '../mpesaCredentials.js';
import { addRentBalances, normalizeRentReference } from '../rentPayments.js';
import { findTenantForCode } from '../rentCodes.js';
import { MPESA_BASE } from '../mpesaAuth.js';
import { providerForShortcode } from '../bankNotices.js';

const router = Router();
const PAGE_SIZE = 50;
const MIN_EVIDENCE_LENGTH = 8;

router.use(requireAuth, requireRole('landlord', 'admin'));

function landlordOnly(req, res, next) {
  if (req.user.role !== 'landlord') return res.status(403).json({ error: 'Landlord access required' });
  next();
}

function accountView(account) {
  if (!account) return null;
  const shortcode = String(account.shortcode);
  return {
    id: account.id,
    shortcode,
    shortcode_masked: shortcode.length > 4 ? `${shortcode.slice(0, 2)}••••${shortcode.slice(-2)}` : '••••',
    account_type: account.account_type,
    registration_status: account.registration_status,
    registered_at: account.registered_at,
    verification_state: account.verification_state,
    auto_allocate_enabled: account.auto_allocate_enabled,
    updated_at: account.updated_at,
  };
}

async function rentRowsWithBalances(rows, trx = db) {
  return addRentBalances(rows, trx);
}

async function receiptViews(rows, trx = db) {
  if (!rows.length) return [];
  const ids = rows.map(row => row.id);
  const totals = await trx('landlord_receipt_allocations')
    .whereIn('receipt_id', ids)
    .groupBy('receipt_id')
    .select('receipt_id')
    .sum('amount as allocated_amount');
  const allocatedByReceipt = new Map(totals.map(row => [Number(row.receipt_id), Number(row.allocated_amount)]));
  const rentIds = [...new Set(
    (await trx('landlord_receipt_allocations').whereIn('receipt_id', ids).pluck('rent_payment_id')).map(Number)
  )];
  const rentRows = rentIds.length
    ? await trx('rent_payments').whereIn('id', rentIds).select('id', 'tenant_id', 'period', 'payment_reference')
    : [];
  const tenantIds = [...new Set(rentRows.map(row => row.tenant_id))];
  const tenants = tenantIds.length
    ? await trx('tenants').whereIn('id', tenantIds).select('id', 'name', 'unit_label')
    : [];
  const rentById = new Map(rentRows.map(row => [Number(row.id), row]));
  const tenantById = new Map(tenants.map(row => [Number(row.id), row]));
  const allocations = await trx('landlord_receipt_allocations')
    .whereIn('receipt_id', ids)
    .select('receipt_id', 'rent_payment_id', 'amount');

  return rows.map(row => {
    const allocated = allocatedByReceipt.get(Number(row.id)) || 0;
    const receiptAllocations = allocations
      .filter(allocation => Number(allocation.receipt_id) === Number(row.id))
      .map(allocation => {
        const rent = rentById.get(Number(allocation.rent_payment_id));
        const tenant = rent ? tenantById.get(Number(rent.tenant_id)) : null;
        return {
          rent_payment_id: Number(allocation.rent_payment_id),
          amount: Number(allocation.amount),
          period: rent?.period || null,
          payment_reference: rent?.payment_reference || null,
          tenant_name: tenant?.name || null,
          unit_label: tenant?.unit_label || null,
        };
      });
    return {
      ...row,
      amount: Number(row.amount),
      allocated_amount: allocated,
      unallocated_amount: Math.max(0, Number(row.amount) - allocated),
      allocations: receiptAllocations,
    };
  });
}

function requireEvidence(value) {
  return typeof value === 'string' && value.trim().length >= MIN_EVIDENCE_LENGTH
    ? value.trim().slice(0, 1000)
    : null;
}

function publicOrigin() {
  const raw = process.env.PAYBILL_PUBLIC_ORIGIN;
  if (!raw) throw new Error('PAYBILL_PUBLIC_ORIGIN is not configured');
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('PAYBILL_PUBLIC_ORIGIN must be a canonical HTTPS origin without a path');
  }
  return parsed.origin;
}

function isManualRegistrationError(err) {
  return JSON.stringify(err.response?.data || {}).includes('500.003.1001');
}

async function registerAccount(accountId) {
  const account = await db('landlord_mpesa_accounts').where({ id: accountId }).first();
  if (!account) return { status: 404, error: 'Paybill account not found' };
  if (account.registration_status === 'registered') return { status: 200, account: accountView(account) };

  const pendingStk = await db('mpesa_transactions as mt')
    .join('rent_payments as rp', 'mt.source_id', 'rp.id')
    .where('rp.landlord_id', account.landlord_id)
    .where({ 'mt.status': 'pending', 'mt.source_table': 'rent_payments' })
    .first('mt.id');
  if (pendingStk) {
    return { status: 409, error: 'Resolve pending OMARI STK rent payments before registering a Paybill.' };
  }
  await db('landlord_mpesa_accounts').where({ id: accountId }).update({
    registration_status: 'registering',
    updated_at: new Date(),
  });

  // Every account must have its own callback secret before anything gets
  // registered with Safaricom -- new accounts get one on creation and the
  // db.js migration backfills existing rows, so this is a defensive
  // fallback, not the normal path.
  let callbackSecret = account.callback_secret;
  if (!callbackSecret) {
    callbackSecret = crypto.randomBytes(24).toString('hex');
    await db('landlord_mpesa_accounts').where({ id: accountId }).update({ callback_secret: callbackSecret });
  }

  try {
    const consumerKey = await decryptSecret(JSON.parse(account.encrypted_consumer_key));
    const consumerSecret = await decryptSecret(JSON.parse(account.encrypted_consumer_secret));
    const credentials = Buffer.from(`${consumerKey}:${consumerSecret}`).toString('base64');
    const { data: tokenData } = await axios.get(
      `${MPESA_BASE}/oauth/v1/generate?grant_type=client_credentials`,
      { headers: { Authorization: `Basic ${credentials}` } }
    );
    const origin = publicOrigin();
    // The secret in the path is what actually stops a forged callback --
    // see server/routes/mpesa-c2b.js, which rejects anything that doesn't
    // match this exact account's callback_secret before touching the
    // receipts table at all.
    const callbackUrl = `${origin}/api/paybill/confirm/${callbackSecret}`;
    const { data } = await axios.post(
      `${MPESA_BASE}/mpesa/c2b/v1/registerurl`,
      {
        ShortCode: account.shortcode,
        ResponseType: 'Completed',
        ValidationURL: `${origin}/api/paybill/validate/${callbackSecret}`,
        ConfirmationURL: callbackUrl,
      },
      { headers: { Authorization: `Bearer ${tokenData.access_token}` } }
    );
    if (data?.ResponseCode !== '0' && data?.ResponseCode !== 0) {
      throw Object.assign(new Error('Safaricom did not confirm URL registration'), { response: { data } });
    }
    await db('landlord_mpesa_accounts').where({ id: accountId }).update({
      registration_status: 'registered',
      registered_at: new Date(),
      updated_at: new Date(),
    });
    return { status: 200, account: accountView(await db('landlord_mpesa_accounts').where({ id: accountId }).first()) };
  } catch (err) {
    const status = isManualRegistrationError(err) ? 'manual_required' : 'failed';
    await db('landlord_mpesa_accounts').where({ id: accountId }).update({ registration_status: status, updated_at: new Date() });
    console.error('[paybill-register] registration failed:', redactForLog(err));
    return isManualRegistrationError(err)
      ? { status: 409, error: 'Delete the existing callback URLs in Daraja URL Management, then retry registration.' }
      : { status: 502, error: 'Safaricom callback registration failed. Check account details and try again.' };
  }
}

async function autoAllocateVerifiedReceipt(trx, receipt, actorId) {
  if (!receipt.landlord_id || receipt.verification_state !== 'verified' || !receipt.bill_ref_normalized) return false;
  // The landlord's own opt-in for the kind of account the money came into.
  const bankProvider = providerForShortcode(receipt.shortcode);
  const account = await (bankProvider
    ? trx('landlord_bank_accounts').where({ landlord_id: receipt.landlord_id, provider: bankProvider })
    : trx('landlord_mpesa_accounts').where({ landlord_id: receipt.landlord_id }))
    .forUpdate()
    .first();
  if (!account || !account.auto_allocate_enabled || account.verification_state !== 'verified') return false;

  const hold = async reason => {
    await trx('landlord_mpesa_receipts').where({ id: receipt.id }).update({
      status: 'review',
      review_reason: reason,
      updated_at: new Date(),
    });
    return false;
  };

  // A single month's own code still pays exactly that month.
  const exact = await trx('rent_payments')
    .where({ landlord_id: receipt.landlord_id, payment_reference: normalizeRentReference(receipt.bill_ref_normalized) })
    .whereNot({ status: 'paid' })
    .forUpdate()
    .first();
  if (exact) {
    await allocateAmount(trx, receipt, exact, Number(receipt.amount), actorId, 'auto');
    return true;
  }

  // Otherwise a tenant's permanent code pays their oldest unpaid rent first.
  const paidAt = receipt.trans_time || receipt.created_at;
  const { tenant, reason } = await findTenantForCode(trx, receipt.landlord_id, receipt.bill_ref_normalized, paidAt);
  if (!tenant) return hold(reason);

  const unpaid = await trx('rent_payments')
    .where({ landlord_id: receipt.landlord_id, tenant_id: tenant.id })
    .whereNot({ status: 'paid' })
    .orderBy([{ column: 'due_date' }, { column: 'id' }])
    .forUpdate();
  const owed = (await addRentBalances(unpaid, trx)).filter(rent => rent.remaining_balance > 0);
  if (!owed.length) return hold('no_unpaid_rent');

  let left = Number(receipt.amount);
  for (const rent of owed) {
    if (left <= 0) break;
    const amount = Math.min(left, rent.remaining_balance);
    await allocateAmount(trx, receipt, rent, amount, actorId, 'auto');
    left = Math.round((left - amount) * 100) / 100;
  }
  return true;
}

async function allocateAmount(trx, receipt, rent, requestedAmount, actorId, allocationType) {
  const receiptLocked = await trx('landlord_mpesa_receipts').where({ id: receipt.id }).forUpdate().first();
  const rentLocked = await trx('rent_payments').where({ id: rent.id }).forUpdate().first();
  if (!receiptLocked || !rentLocked) throw Object.assign(new Error('Receipt or rent invoice not found'), { status: 404 });
  if (receiptLocked.verification_state !== 'verified') throw Object.assign(new Error('Receipt must be verified before allocation'), { status: 409 });
  if (!receiptLocked.landlord_id || receiptLocked.landlord_id !== rentLocked.landlord_id) {
    throw Object.assign(new Error('Receipt and rent invoice must belong to the same landlord'), { status: 403 });
  }

  const receiptAllocatedRow = await trx('landlord_receipt_allocations')
    .where({ receipt_id: receiptLocked.id })
    .sum('amount as total')
    .first();
  const rentAllocatedRow = await trx('landlord_receipt_allocations')
    .where({ rent_payment_id: rentLocked.id })
    .sum('amount as total')
    .first();
  const receiptAllocated = Number(receiptAllocatedRow.total || 0);
  const rentAllocated = Number(rentAllocatedRow.total || 0);
  const receiptRemaining = Math.round((Number(receiptLocked.amount) - receiptAllocated) * 100) / 100;
  const rentRemaining = rentLocked.status === 'paid' && rentAllocated === 0
    ? 0
    : Math.round((Number(rentLocked.amount) - rentAllocated) * 100) / 100;
  const requested = Math.round(Number(requestedAmount) * 100) / 100;
  const amount = allocationType === 'auto' ? Math.min(requested, receiptRemaining, rentRemaining) : requested;
  if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('Allocation amount must be positive'), { status: 400 });
  if (amount > receiptRemaining) throw Object.assign(new Error('Allocation exceeds the receipt’s unallocated balance'), { status: 409 });
  if (amount > rentRemaining) throw Object.assign(new Error('Allocation exceeds the invoice’s remaining balance'), { status: 409 });

  await trx('landlord_receipt_allocations').insert({
    receipt_id: receiptLocked.id,
    rent_payment_id: rentLocked.id,
    landlord_id: receiptLocked.landlord_id,
    amount,
    allocated_by: actorId,
    allocation_type: allocationType,
  });

  const nextReceiptAllocated = receiptAllocated + amount;
  const unallocated = Math.max(0, Number(receiptLocked.amount) - nextReceiptAllocated);
  await trx('landlord_mpesa_receipts').where({ id: receiptLocked.id }).update({
    status: unallocated > 0 ? 'partially_allocated' : 'allocated',
    review_reason: unallocated > 0 ? 'excess_unallocated_balance' : null,
    updated_at: new Date(),
  });

  const nextRentAllocated = rentAllocated + amount;
  if (nextRentAllocated >= Number(rentLocked.amount)) {
    // When two or more receipts jointly settle one invoice, record every
    // contributing receipt number, not just this one -- unconditionally
    // overwriting mpesa_ref with only the receipt that happened to push the
    // total over the line silently dropped any earlier receipt's reference
    // for anything reading this column directly instead of joining
    // landlord_receipt_allocations.
    const contributingReceipts = await trx('landlord_receipt_allocations as a')
      .join('landlord_mpesa_receipts as r', 'a.receipt_id', 'r.id')
      .where('a.rent_payment_id', rentLocked.id)
      .distinct('r.receipt_number')
      .pluck('r.receipt_number');
    await trx('rent_payments').where({ id: rentLocked.id }).update({
      status: 'paid',
      paid_date: new Date().toISOString().slice(0, 10),
      mpesa_ref: contributingReceipts.join(', '),
      updated_at: new Date(),
    });
  }

  await logLandlordActivity(trx, receiptLocked.landlord_id, 'rent_receipt_allocated', {
    receipt_id: receiptLocked.id,
    rent_payment_id: rentLocked.id,
    amount,
    allocation_type: allocationType,
    actor_id: actorId,
  });
}

router.get('/account', landlordOnly, async (req, res) => {
  try {
    const account = await db('landlord_mpesa_accounts').where({ landlord_id: req.user.id }).first();
    res.json({ account: accountView(account) });
  } catch (err) {
    console.error('[GET /api/landlord/mpesa/account]', redactForLog(err));
    res.status(500).json({ error: 'Could not load Paybill account' });
  }
});

router.post('/account', landlordOnly, async (req, res) => {
  try {
    const shortcode = String(req.body?.shortcode || '').trim();
    const consumerKey = req.body?.consumer_key;
    const consumerSecret = req.body?.consumer_secret;
    if (!/^\d{5,12}$/.test(shortcode) || typeof consumerKey !== 'string' || !consumerKey.trim() ||
      typeof consumerSecret !== 'string' || !consumerSecret.trim()) {
      return res.status(400).json({ error: 'A valid Paybill shortcode, consumer key, and consumer secret are required' });
    }
    if (req.body?.account_type && req.body.account_type !== 'paybill') {
      return res.status(422).json({ error: 'Till setup is not enabled until its Daraja callback support is verified' });
    }
    const existing = await db('landlord_mpesa_accounts').where({ landlord_id: req.user.id }).first();
    if (existing && existing.shortcode !== shortcode) {
      return res.status(409).json({ error: 'Changing a registered Paybill requires support; this avoids orphaning its Safaricom callback registration' });
    }
    if (existing?.registration_status === 'registered') {
      return res.status(409).json({ error: 'Credential rotation for a registered Paybill requires support to protect its callback configuration.' });
    }
    if (!existing) {
      const pendingStk = await db('mpesa_transactions as mt')
        .join('rent_payments as rp', 'mt.source_id', 'rp.id')
        .where('rp.landlord_id', req.user.id)
        .where({ 'mt.status': 'pending', 'mt.source_table': 'rent_payments' })
        .first('mt.id');
      if (pendingStk) return res.status(409).json({ error: 'Resolve pending OMARI STK rent payments before connecting a Paybill.' });
    }
    const owner = await db('landlord_mpesa_accounts').where({ shortcode }).whereNot({ landlord_id: req.user.id }).first();
    if (owner) return res.status(409).json({ error: 'This Paybill is already linked to another landlord' });

    const encryptedConsumerKey = JSON.stringify(await encryptSecret(consumerKey.trim()));
    const encryptedConsumerSecret = JSON.stringify(await encryptSecret(consumerSecret.trim()));
    let accountId;
    if (existing) {
      await db('landlord_mpesa_accounts').where({ id: existing.id }).update({
        encrypted_consumer_key: encryptedConsumerKey,
        encrypted_consumer_secret: encryptedConsumerSecret,
        registration_status: 'pending',
        registered_at: null,
        updated_at: new Date(),
      });
      accountId = existing.id;
    } else {
      try {
        const [row] = await db('landlord_mpesa_accounts').insert({
          landlord_id: req.user.id,
          shortcode,
          account_type: 'paybill',
          encrypted_consumer_key: encryptedConsumerKey,
          encrypted_consumer_secret: encryptedConsumerSecret,
          callback_secret: crypto.randomBytes(24).toString('hex'),
        }).returning('id');
        accountId = row.id;
      } catch (insertErr) {
        // The pre-check above (`owner`) and this insert aren't atomic: two
        // landlords racing to claim the same never-used shortcode can both
        // pass the pre-check before either commits. The DB's own unique
        // constraint on shortcode is what actually prevents the duplicate;
        // surface its rejection as the same clear 409 the pre-check gives,
        // not a generic 500.
        if (insertErr.code === '23505') {
          return res.status(409).json({ error: 'This Paybill is already linked to another landlord' });
        }
        throw insertErr;
      }
    }
    const registration = await registerAccount(accountId);
    if (registration.error) return res.status(registration.status).json({ error: registration.error });
    res.status(existing ? 200 : 201).json({ account: registration.account });
  } catch (err) {
    console.error('[POST /api/landlord/mpesa/account]', redactForLog(err));
    res.status(500).json({ error: 'Could not save Paybill credentials; check server key configuration and try again' });
  }
});

router.post('/account/register', landlordOnly, async (req, res) => {
  try {
    const account = await db('landlord_mpesa_accounts').where({ landlord_id: req.user.id }).first();
    if (!account) return res.status(404).json({ error: 'Paybill account is not configured' });
    const result = await registerAccount(account.id);
    res.status(result.status).json(result.error ? { error: result.error } : { account: result.account });
  } catch (err) {
    console.error('[POST /api/landlord/mpesa/account/register]', redactForLog(err));
    res.status(500).json({ error: 'Could not register the Paybill callback' });
  }
});

router.post('/account/auto-allocate', landlordOnly, async (req, res) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean' });
  try {
    const account = await db('landlord_mpesa_accounts').where({ landlord_id: req.user.id }).first();
    if (!account) return res.status(404).json({ error: 'Paybill account is not configured' });
    if (enabled && account.verification_state !== 'verified') {
      return res.status(409).json({ error: 'Auto-allocation requires admin verification of this Paybill first' });
    }
    await db('landlord_mpesa_accounts').where({ id: account.id }).update({ auto_allocate_enabled: enabled, updated_at: new Date() });
    res.json({ auto_allocate_enabled: enabled });
  } catch (err) {
    console.error('[POST /api/landlord/mpesa/account/auto-allocate]', redactForLog(err));
    res.status(500).json({ error: 'Could not update auto-allocation setting' });
  }
});

router.get('/receipts', landlordOnly, async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const rows = await db('landlord_mpesa_receipts')
      .where({ landlord_id: req.user.id })
      .orderBy('created_at', 'desc')
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    res.json({ page, page_size: PAGE_SIZE, receipts: await receiptViews(rows) });
  } catch (err) {
    console.error('[GET /api/landlord/mpesa/receipts]', redactForLog(err));
    res.status(500).json({ error: 'Could not load Paybill receipts' });
  }
});

router.get('/review', landlordOnly, async (req, res) => {
  try {
    const rows = await db('landlord_mpesa_receipts')
      .where({ landlord_id: req.user.id })
      .whereIn('status', ['review', 'partially_allocated', 'unallocated'])
      .orderBy('created_at', 'asc');
    res.json({ receipts: await receiptViews(rows) });
  } catch (err) {
    console.error('[GET /api/landlord/mpesa/review]', redactForLog(err));
    res.status(500).json({ error: 'Could not load the reconciliation queue' });
  }
});

router.post('/receipts/:id/allocate', landlordOnly, async (req, res) => {
  const rentPaymentId = Number(req.body?.rent_payment_id);
  const amount = Number(req.body?.amount);
  if (!Number.isInteger(rentPaymentId) || !Number.isFinite(amount)) {
    return res.status(400).json({ error: 'rent_payment_id and amount are required' });
  }
  try {
    await db.transaction(async trx => {
      const receipt = await trx('landlord_mpesa_receipts')
        .where({ id: req.params.id, landlord_id: req.user.id })
        .forUpdate()
        .first();
      if (!receipt) throw Object.assign(new Error('Receipt not found'), { status: 404 });
      const rent = await trx('rent_payments')
        .where({ id: rentPaymentId, landlord_id: req.user.id })
        .forUpdate()
        .first();
      if (!rent) throw Object.assign(new Error('Rent invoice not found'), { status: 404 });
      await allocateAmount(trx, receipt, rent, amount, req.user.id, 'manual');
    });
    res.json({ message: 'Receipt allocation recorded' });
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error('[POST /api/landlord/mpesa/receipts/:id/allocate]', redactForLog(err));
    res.status(status).json({ error: status === 500 ? 'Could not allocate receipt' : err.message });
  }
});

router.post('/admin/accounts/:landlordId/verify', requirePermission('owner'), async (req, res) => {
  const evidence = requireEvidence(req.body?.evidence);
  if (!evidence) return res.status(400).json({ error: 'Provide a statement/evidence note of at least 8 characters' });
  try {
    const account = await db('landlord_mpesa_accounts').where({ landlord_id: req.params.landlordId }).first();
    if (!account) return res.status(404).json({ error: 'Paybill account not found' });
    await db.transaction(async trx => {
      await trx('landlord_mpesa_accounts').where({ id: account.id }).update({
        verification_state: 'verified',
        verification_admin_id: req.user.id,
        verification_note: evidence,
        last_verified_at: new Date(),
        updated_at: new Date(),
      });
      await logLandlordActivity(trx, account.landlord_id, 'paybill_account_verified', {
        admin_id: req.user.id,
        shortcode_masked: `${account.shortcode.slice(0, 2)}••••${account.shortcode.slice(-2)}`,
      });
    });
    res.json({ verification_state: 'verified' });
  } catch (err) {
    console.error('[POST /api/landlord/mpesa/admin/accounts/:landlordId/verify]', redactForLog(err));
    res.status(500).json({ error: 'Could not verify Paybill account' });
  }
});

router.post('/admin/receipts/:id/verify', requirePermission('money.receipts'), async (req, res) => {
  const evidence = requireEvidence(req.body?.evidence);
  if (!evidence) return res.status(400).json({ error: 'Provide landlord statement evidence of at least 8 characters' });
  // An evidence note alone never actually checked anything -- a receipt row
  // can be forged (see server/routes/mpesa-c2b.js's own notes on the
  // duplicate-receipt-number race this closes) with its stored amount
  // already wrong, and an 8-character note would still pass it. The admin
  // must type the real amount off the landlord's own statement, and it has
  // to match exactly what's stored; a mismatch means either the receipt
  // was tampered with or the admin is looking at the wrong statement line,
  // and either way this must not verify.
  const confirmedAmount = Number(req.body?.confirmed_amount);
  if (!Number.isFinite(confirmedAmount) || confirmedAmount <= 0) {
    return res.status(400).json({ error: 'Enter the real amount from the landlord statement to verify' });
  }
  try {
    await db.transaction(async trx => {
      const receipt = await trx('landlord_mpesa_receipts').where({ id: req.params.id }).forUpdate().first();
      if (!receipt) throw Object.assign(new Error('Receipt not found'), { status: 404 });
      if (!receipt.landlord_id || receipt.status === 'quarantined_shortcode') {
        throw Object.assign(new Error('Assign the quarantined shortcode to a verified landlord account first'), { status: 409 });
      }
      if (Math.round(confirmedAmount * 100) !== Math.round(Number(receipt.amount) * 100)) {
        throw Object.assign(new Error(`Amount does not match the stored receipt (KES ${Number(receipt.amount).toLocaleString()}) -- check the statement and try again`), { status: 409 });
      }
      // Idempotent: a retry or double-click on an already-verified receipt
      // must not re-run auto-allocation. Re-running it regresses a fully
      // reconciled receipt, since autoAllocateVerifiedReceipt's candidate
      // query excludes rent rows it already marked 'paid' -- finding zero
      // candidates the second time and overwriting the receipt back to
      // 'review' even though its allocation is untouched and correct.
      if (receipt.verification_state === 'verified') {
        return;
      }
      await trx('landlord_mpesa_receipts').where({ id: receipt.id }).update({
        verification_state: 'verified',
        verification_admin_id: req.user.id,
        verification_note: evidence,
        verified_at: new Date(),
        status: 'review',
        review_reason: 'admin_verified_pending_reconciliation',
        updated_at: new Date(),
      });
      await logLandlordActivity(trx, receipt.landlord_id, 'paybill_receipt_verified', {
        receipt_id: receipt.id,
        receipt_number: receipt.receipt_number,
        admin_id: req.user.id,
      });
      await autoAllocateVerifiedReceipt(trx, { ...receipt, verification_state: 'verified' }, req.user.id);
    });
    res.json({ message: 'Receipt verified and reconciliation updated' });
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error('[POST /api/landlord/mpesa/admin/receipts/:id/verify]', redactForLog(err));
    res.status(status).json({ error: status === 500 ? 'Could not verify receipt' : err.message });
  }
});

// A receipt that doesn't check out against the real statement -- a forged
// callback, a genuine mismatch, whatever the reason -- previously had no
// way to be marked bad; it just sat unverified forever, or an admin could
// only verify it (with no amount check, until the fix above) or ignore it.
// Only reachable before verification: an already-verified, already-
// allocated receipt needs a real reversal process, which this isn't.
router.post('/admin/receipts/:id/reject', requirePermission('money.receipts'), async (req, res) => {
  const evidence = requireEvidence(req.body?.evidence);
  if (!evidence) return res.status(400).json({ error: 'Provide a reason of at least 8 characters' });
  try {
    const receipt = await db('landlord_mpesa_receipts').where({ id: req.params.id }).first();
    if (!receipt) return res.status(404).json({ error: 'Receipt not found' });
    if (receipt.verification_state === 'verified') {
      return res.status(409).json({ error: 'This receipt is already verified and allocated -- rejecting it now would not undo that' });
    }
    await db('landlord_mpesa_receipts').where({ id: receipt.id }).update({
      verification_state: 'rejected',
      verification_admin_id: req.user.id,
      verification_note: evidence,
      verified_at: new Date(),
      status: 'rejected',
      review_reason: 'admin_rejected',
      updated_at: new Date(),
    });
    if (receipt.landlord_id) {
      await logLandlordActivity(db, receipt.landlord_id, 'paybill_receipt_rejected', {
        receipt_id: receipt.id,
        receipt_number: receipt.receipt_number,
        admin_id: req.user.id,
      });
    }
    res.json({ message: 'Receipt rejected' });
  } catch (err) {
    console.error('[POST /api/landlord/mpesa/admin/receipts/:id/reject]', redactForLog(err));
    res.status(500).json({ error: 'Could not reject receipt' });
  }
});

router.get('/admin/quarantine', requirePermission('money.view'), async (_req, res) => {
  try {
    const rows = await db('landlord_mpesa_receipts')
      .where({ status: 'quarantined_shortcode' })
      .orderBy('created_at', 'desc')
      .limit(PAGE_SIZE);
    res.json({ receipts: await receiptViews(rows) });
  } catch (err) {
    console.error('[GET /api/landlord/mpesa/admin/quarantine]', redactForLog(err));
    res.status(500).json({ error: 'Could not load quarantined receipts' });
  }
});

router.get('/admin/accounts', requirePermission('money.view'), async (req, res) => {
  try {
    const accounts = await db('landlord_mpesa_accounts as a')
      .join('users as u', 'u.id', 'a.landlord_id')
      .select(
        'a.id', 'a.landlord_id', 'a.shortcode', 'a.account_type',
        'a.registration_status', 'a.verification_state', 'a.auto_allocate_enabled',
        'u.name as landlord_name', 'u.email as landlord_email'
      )
      .orderBy('a.created_at', 'desc');
    res.json({ accounts: hideContacts(req.user, accounts) });
  } catch (err) {
    console.error('[GET /api/landlord/mpesa/admin/accounts]', redactForLog(err));
    res.status(500).json({ error: 'Could not load landlord Paybill accounts' });
  }
});

router.get('/admin/receipts', requirePermission('money.view'), async (req, res) => {
  try {
    const rows = await db('landlord_mpesa_receipts as r')
      .leftJoin('users as u', 'u.id', 'r.landlord_id')
      .where({ 'r.verification_state': 'unverified' })
      .whereNot({ 'r.status': 'quarantined_shortcode' })
      .select('r.*', 'u.name as landlord_name', 'u.email as landlord_email')
      .orderBy('r.created_at', 'asc')
      .limit(PAGE_SIZE);
    res.json({ receipts: hideContacts(req.user, await receiptViews(rows)) });
  } catch (err) {
    console.error('[GET /api/landlord/mpesa/admin/receipts]', redactForLog(err));
    res.status(500).json({ error: 'Could not load receipts awaiting verification' });
  }
});

router.post('/admin/quarantine/:id/assign', requirePermission('money.receipts'), async (req, res) => {
  const landlordId = Number(req.body?.landlord_id);
  if (!Number.isInteger(landlordId)) return res.status(400).json({ error: 'landlord_id is required' });
  try {
    const assigned = await db.transaction(async trx => {
      const receipt = await trx('landlord_mpesa_receipts').where({ id: req.params.id }).forUpdate().first();
      if (!receipt || receipt.status !== 'quarantined_shortcode') throw Object.assign(new Error('Quarantined receipt not found'), { status: 404 });
      const account = await trx('landlord_mpesa_accounts').where({
        landlord_id: landlordId,
        shortcode: receipt.shortcode,
        verification_state: 'verified',
      }).first();
      if (!account) throw Object.assign(new Error('No verified landlord account matches this shortcode'), { status: 409 });
      await trx('landlord_mpesa_receipts').where({ id: receipt.id }).update({
        landlord_id: landlordId,
        status: 'review',
        review_reason: 'awaiting_admin_verification',
        processing_state: 'complete',
        updated_at: new Date(),
      });
      await logLandlordActivity(trx, landlordId, 'paybill_quarantine_assigned', {
        receipt_id: receipt.id,
        receipt_number: receipt.receipt_number,
        admin_id: req.user.id,
      });
      return true;
    });
    res.json({ assigned });
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error('[POST /api/landlord/mpesa/admin/quarantine/:id/assign]', redactForLog(err));
    res.status(status).json({ error: status === 500 ? 'Could not assign quarantined receipt' : err.message });
  }
});

export default router;
