import crypto from 'node:crypto';
import { db } from './db.js';
import { findTenantForCode } from './rentCodes.js';
import { normalizeRentReference } from './rentPayments.js';

// Equity (Jenga) payment notices for rent paid into a landlord's OWN account.
// OMARI never holds or moves this money: a notice only becomes a receipt, and
// a receipt then goes through the same admin check and matching as a landlord
// Paybill payment.
//
// The notice format is taken from third-party descriptions, not from Equity's
// documentation (which could not be read). Anything this does not understand is
// left alone -- the masked original is still recorded, so nothing is lost.

// How an Equity receipt is told apart from a Paybill one in the shared table.
export const EQUITY_SHORTCODE = 'EQUITY';

// Hidden until switched on: which payments actually produce a notice has not
// been confirmed by Equity.
export function equityRentEnabled() {
  return String(process.env.JENGA_LANDLORD_ENABLED || '').toLowerCase() === 'true';
}

// The password is long and random, so a plain digest is enough: there is
// nothing to guess from, unlike a password a person chose.
export function passwordDigest(password) {
  return crypto.createHash('sha256').update(String(password)).digest('hex');
}

export function newNoticeLogin() {
  const publicKey = crypto.randomBytes(12).toString('hex');
  return {
    publicKey,
    username: `omari-${publicKey.slice(0, 8)}`,
    password: crypto.randomBytes(18).toString('base64url'),
  };
}

const text = value => (value === undefined || value === null ? '' : String(value).trim().slice(0, 100));

function parseBody(raw) {
  try { return JSON.parse(raw); } catch { /* maybe a form post */ }
  const form = Object.fromEntries(new URLSearchParams(raw));
  return Object.keys(form).length ? form : null;
}

// Returns { reference, amount, codes, phone, paidAt, currency } for a
// successful incoming payment, or null for anything else.
export function parseEquityNotice(raw) {
  const body = parseBody(raw);
  if (!body || typeof body !== 'object') return null;
  const transaction = body.transaction || {};
  const bank = body.bank || {};
  const customer = body.customer || {};

  if (body.callbackType && String(body.callbackType).toUpperCase() !== 'IPN') return null;
  const status = text(transaction.status || body.status);
  if (status && !/^success(ful)?$/i.test(status)) return null;
  const direction = text(bank.transactionType || body.bnkTransactionType);
  if (direction && !/^c(r|redit)?$/i.test(direction)) return null;

  const reference = text(transaction.reference || bank.reference || body.txRef || body.bnkRef);
  const amount = Math.round(Number(transaction.amount ?? body.txAmount) * 100) / 100;
  if (!reference || !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) return null;

  const paidAt = new Date(transaction.date || transaction.dateTime || body.txDate || NaN);
  const digits = text(customer.mobileNumber || body.customermobileNumber || body.mobileNumber).replace(/\D/g, '');
  return {
    reference,
    amount,
    // Where a tenant's typed code might have ended up. Which field it really is
    // has to be learned from a real payment.
    codes: [transaction.billNumber, customer.reference, body.txBillNumber, body.customerRef]
      .map(text).filter(Boolean),
    phone: digits.length >= 4 ? `••••${digits.slice(-4)}` : null,
    paidAt: Number.isNaN(paidAt.getTime()) ? null : paidAt,
    currency: text(transaction.currency || transaction.orderCurrency || body.currency).toUpperCase(),
  };
}

// The first candidate that identifies a tenant or a month's rent wins;
// otherwise the first one typed, so the landlord can see it in the queue.
async function chooseCode(landlordId, codes, paidAt) {
  for (const code of codes) {
    const rent = await db('rent_payments')
      .where({ landlord_id: landlordId, payment_reference: normalizeRentReference(code) })
      .first('id');
    if (rent) return code;
    const { tenant } = await findTenantForCode(db, landlordId, code, paidAt);
    if (tenant) return code;
  }
  return codes[0] || null;
}

// Stores one understood notice as a receipt. Queued, so the existing worker
// puts it in front of an admin exactly like a Paybill payment.
export async function recordEquityReceipt(account, payment) {
  const paidAt = payment.paidAt || new Date();
  const code = await chooseCode(account.landlord_id, payment.codes, paidAt);
  // Scoped to the account, so one landlord's reference never blocks another's.
  const receiptNumber = `EQ-${account.id}-${payment.reference}`;
  const foreign = payment.currency && payment.currency !== 'KES';
  try {
    await db('landlord_mpesa_receipts').insert({
      landlord_id: account.landlord_id,
      shortcode: EQUITY_SHORTCODE,
      receipt_number: receiptNumber,
      amount: payment.amount,
      phone_masked: payment.phone,
      bill_ref_raw: code,
      bill_ref_normalized: code ? code.toUpperCase().replace(/\s+/g, ' ') : null,
      trans_time: payment.paidAt,
      status: foreign ? 'review' : 'received',
      verification_state: 'unverified',
      processing_state: foreign ? 'complete' : 'queued',
      review_reason: foreign ? 'not_in_shillings' : null,
      raw_payload_sanitized: { source: 'jenga', reference: payment.reference, amount: payment.amount, codes: payment.codes, currency: payment.currency || null },
    });
    return 'recorded';
  } catch (err) {
    if (err.code !== '23505') throw err;
    // Sent again. The same amount is a harmless retry; a different one is
    // exactly what a tampered message would look like, so a person looks.
    const existing = await db('landlord_mpesa_receipts').where({ receipt_number: receiptNumber }).first();
    if (existing && Number(existing.amount) !== payment.amount) {
      await db('landlord_mpesa_receipts').where({ id: existing.id }).update({
        status: 'review', review_reason: 'conflicting_duplicate_receipt', processing_state: 'complete', updated_at: new Date(),
      });
      return 'conflict';
    }
    return 'duplicate';
  }
}
