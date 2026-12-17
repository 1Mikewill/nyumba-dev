import crypto from 'node:crypto';
import { db } from './db.js';
import { findTenantForCode } from './rentCodes.js';
import { normalizeRentReference } from './rentPayments.js';

// Payment notices from a landlord's OWN bank account, for rent paid into it.
// OMARI never holds or moves this money: a notice only becomes a receipt, and a
// receipt then goes through the same admin check and matching as a landlord
// Paybill payment.
//
// Two banks so far, Equity (through Jenga) and KCB (through Buni). Neither
// notice format comes from the bank's own documentation, which could not be
// read: they follow third-party descriptions. Anything not understood is left
// alone, and the masked original is still recorded, so nothing is lost.

export const BANKS = {
  equity: { label: 'Equity', shortcode: 'EQUITY', prefix: 'EQ', flag: 'JENGA_LANDLORD_ENABLED', usesLogin: true },
  kcb: { label: 'KCB', shortcode: 'KCB', prefix: 'KCB', flag: 'KCB_LANDLORD_ENABLED', usesLogin: false },
};

export const isBankProvider = provider => Object.prototype.hasOwnProperty.call(BANKS, provider);

// What the shared receipts table calls a bank payment, instead of a Paybill number.
export const BANK_SHORTCODES = Object.values(BANKS).map(bank => bank.shortcode);
export function providerForShortcode(shortcode) {
  return Object.keys(BANKS).find(provider => BANKS[provider].shortcode === shortcode) || null;
}

// Hidden until switched on: which payments actually produce a notice has not
// been confirmed by the bank.
export function bankRentEnabled(provider) {
  return isBankProvider(provider) && String(process.env[BANKS[provider].flag] || '').toLowerCase() === 'true';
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

// Writes down what arrived, masked: phone numbers and names are not kept, and a
// public address can be hit by anyone, so the table never grows without end.
const KEEP_ROWS = 200;
export function maskNotice(text) {
  return String(text)
    .replace(/(?:254|0)[17]\d{8}/g, number => '*'.repeat(number.length - 3) + number.slice(-3))
    .replace(/("[A-Za-z_]*name"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"(name)"')
    .replace(/((?:^|&)[A-Za-z_.]*name=)[^&]*/gi, '$1(name)');
}

export async function recordNotice(req, { source, accepted, body }) {
  const [{ id }] = await db('bank_notices').insert({
    source,
    accepted,
    // The kind of sign-in only, never its value: if a bank turns out to use
    // something other than what we expected, this is how we find out.
    auth_scheme: String(req.headers.authorization || '').split(' ')[0].slice(0, 20) || 'none',
    content_type: String(req.headers['content-type'] || '').slice(0, 100),
    body,
  }).returning('id');
  await db('bank_notices').where({ source }).where('id', '<=', id - KEEP_ROWS).delete();
}

const text = value => (value === undefined || value === null ? '' : String(value).trim().slice(0, 100));

function parseBody(raw) {
  try { return JSON.parse(raw); } catch { /* maybe a form post */ }
  const form = Object.fromEntries(new URLSearchParams(raw));
  return Object.keys(form).length ? form : null;
}

function maskedPhone(value) {
  const digits = text(value).replace(/\D/g, '');
  return digits.length >= 4 ? `••••${digits.slice(-4)}` : null;
}

function validDate(value) {
  if (/^\d{14}$/.test(String(value))) {
    const s = String(value);
    const date = new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(value || NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Each reader returns { reference, amount, codes, phone, paidAt, currency } for
// a successful incoming payment, or null for anything else. `codes` are the
// places a tenant's typed code might have ended up; which field it really is has
// to be learned from a real payment.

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

  return {
    reference,
    amount,
    codes: [transaction.billNumber, customer.reference, body.txBillNumber, body.customerRef].map(text).filter(Boolean),
    phone: maskedPhone(customer.mobileNumber || body.customermobileNumber || body.mobileNumber),
    paidAt: validDate(transaction.date || transaction.dateTime || body.txDate),
    currency: text(transaction.currency || transaction.orderCurrency || body.currency).toUpperCase(),
  };
}

// KCB's notice for money arriving in an account. Third parties describe a flat
// body, the same fields nested under requestPayload.additionalData, and (for
// M-Pesa till payments) a Safaricom-style callback; all three are read.
export function parseKcbNotice(raw) {
  const body = parseBody(raw);
  if (!body || typeof body !== 'object') return null;

  const stk = body.Body?.stkCallback;
  if (stk) {
    if (Number(stk.ResultCode) !== 0) return null;
    const items = stk.CallbackMetadata?.Item || [];
    const get = name => items.find(item => item.Name === name)?.Value;
    const reference = text(get('MpesaReceiptNumber') || stk.CheckoutRequestID);
    const amount = Math.round(Number(get('Amount')) * 100) / 100;
    if (!reference || !Number.isFinite(amount) || amount <= 0) return null;
    return { reference, amount, codes: [], phone: maskedPhone(get('PhoneNumber')), paidAt: validDate(get('TransactionDate')), currency: 'KES' };
  }

  const data = body.requestPayload?.additionalData?.notificationData || body.additionalData?.notificationData || body;
  const reference = text(data.transactionReference || data.transactionID || data.requestId);
  const amount = Math.round(Number(data.transactionAmount ?? data.amount) * 100) / 100;
  if (!reference || !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) return null;
  // The narration is free text, so its short words are tried only after the
  // fields meant for a reference.
  const narration = text(data.narration).split(/[^A-Za-z0-9-]+/).filter(word => word && word.length <= 12).slice(0, 6);
  return {
    reference,
    amount,
    codes: [data.customerReference, data.billRefNumber, data.accountReference, ...narration].map(text).filter(Boolean),
    phone: maskedPhone(data.customerMobileNumber || data.mobileNumber),
    paidAt: validDate(data.timestamp || data.transactionDate || data.transactionTime),
    currency: text(data.currency).toUpperCase(),
  };
}

export const NOTICE_READERS = { equity: parseEquityNotice, kcb: parseKcbNotice };

// Checks a `Signature` header against the raw body with KCB's public key. The
// algorithm (RSA, SHA-256, Base64) is an assumption from third-party guides;
// with no key set nothing is checked and the private address is the only guard.
export function kcbSignatureOk(raw, signature) {
  const key = (process.env.KCB_IPN_PUBLIC_KEY || '').replace(/\\n/g, '\n');
  if (!key) return true;
  if (!signature) return false;
  try {
    return crypto.verify('RSA-SHA256', Buffer.from(raw), key, Buffer.from(String(signature), 'base64'));
  } catch {
    return false;
  }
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
export async function recordBankReceipt(provider, account, payment) {
  const bank = BANKS[provider];
  const paidAt = payment.paidAt || new Date();
  const code = await chooseCode(account.landlord_id, payment.codes, paidAt);
  // Scoped to the account, so one landlord's reference never blocks another's.
  const receiptNumber = `${bank.prefix}-${account.id}-${payment.reference}`;
  const foreign = payment.currency && payment.currency !== 'KES';
  try {
    await db('landlord_mpesa_receipts').insert({
      landlord_id: account.landlord_id,
      shortcode: bank.shortcode,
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
      raw_payload_sanitized: { source: provider, reference: payment.reference, amount: payment.amount, codes: payment.codes, currency: payment.currency || null },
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
