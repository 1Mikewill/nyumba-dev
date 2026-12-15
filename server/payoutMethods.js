// Where a user's withdrawals go (owner request 2026-12-15: "add a place for
// host to add their payment eg paybill or mpesa where the system will send
// the payment"). Three kinds:
//
//   mpesa   -- a phone number, paid over B2C
//   paybill -- a business Paybill number plus the account number at it,
//              paid over B2B (BusinessPayBill)
//   till    -- a Buy Goods till number, paid over B2B (BusinessBuyGoods)
//
// A user who never saves one keeps the old behaviour: withdrawals go to the
// verified phone on their account.
//
// Security. POST /api/payouts deliberately never accepts a destination in
// the withdrawal request, so a stolen session can't redirect a payout. A
// saved destination reopens that door unless changing it is harder than
// withdrawing, so:
//   1. Changing it needs the account password (local accounts; Google
//      accounts have no password OMARI knows, so they rely on 2 and 3).
//   2. Every withdrawal for PAYOUT_DETAILS_HOLD_HOURS after a change waits for
//      an admin, whatever the amount, and the admin queue says why.
//   3. The user gets an in-app notification and an email on every change.
import { initiateB2C } from './mpesaB2C.js';
import { initiateB2B, B2B_ACCOUNT_REFERENCE_MAX } from './mpesaB2B.js';
import { normalizeKenyanPhone, isValidKenyanPhone } from './phone.js';

export const PAYOUT_METHOD_KINDS = ['mpesa', 'paybill', 'till'];
export const PAYOUT_DETAILS_HOLD_HOURS = Number(process.env.PAYOUT_DETAILS_HOLD_HOURS || 48);
export const ACCOUNT_NAME_MAX = 60;

function fail(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// Validates a body from PUT /api/payouts/method and returns the row to store,
// or throws a 400 error with a message a person can act on.
export function parsePayoutMethod(body = {}) {
  const method = String(body.method || '').trim();
  if (!PAYOUT_METHOD_KINDS.includes(method)) throw fail('Choose M-Pesa number, Paybill or Till.');
  const accountName = String(body.account_name || '').trim();
  if (accountName.length > ACCOUNT_NAME_MAX) throw fail(`Keep the name under ${ACCOUNT_NAME_MAX} characters.`);

  if (method === 'mpesa') {
    if (!isValidKenyanPhone(body.phone)) throw fail('Enter a Safaricom number like 0712 345 678.');
    return { method, phone: normalizeKenyanPhone(body.phone), business_number: null, account_number: null, account_name: accountName || null };
  }

  const business = String(body.business_number || '').replace(/\s/g, '');
  if (!/^\d{5,7}$/.test(business)) {
    throw fail(method === 'paybill' ? 'A Paybill number is 5 to 7 digits.' : 'A Till number is 5 to 7 digits.');
  }
  if (method === 'till') {
    return { method, phone: null, business_number: business, account_number: null, account_name: accountName || null };
  }
  const account = String(body.account_number || '').trim();
  if (!account) throw fail('Enter the account number to pay at this Paybill.');
  if (account.length > B2B_ACCOUNT_REFERENCE_MAX || !/^[A-Za-z0-9#\-/.]+$/.test(account)) {
    throw fail(`Safaricom accepts Paybill account numbers of up to ${B2B_ACCOUNT_REFERENCE_MAX} letters or digits, with no spaces.`);
  }
  return { method, phone: null, business_number: business, account_number: account, account_name: accountName || null };
}

export async function getPayoutMethod(conn, userId) {
  return conn('payout_methods').where({ user_id: userId }).first();
}

// Where a withdrawal by this user goes right now: their saved method, or the
// verified phone on their account. null when neither exists.
export function destinationFor(user, method) {
  if (method) {
    return {
      type: method.method,
      phone: method.method === 'mpesa' ? method.phone : null,
      business_number: method.business_number || null,
      account_number: method.account_number || null,
    };
  }
  const phone = normalizeKenyanPhone(user?.phone);
  return phone ? { type: 'mpesa', phone, business_number: null, account_number: null } : null;
}

export function sameDestination(a, b) {
  if (!a || !b) return false;
  return a.type === b.type && (a.phone || null) === (b.phone || null)
    && (a.business_number || null) === (b.business_number || null)
    && (a.account_number || null) === (b.account_number || null);
}

// "M-Pesa 254712345678", "Paybill 247247 · Acc 0123456789", "Till 123456".
export function describeDestination(d) {
  if (!d) return '';
  if (d.type === 'paybill') return `Paybill ${d.business_number} · Acc ${d.account_number}`;
  if (d.type === 'till') return `Till ${d.business_number}`;
  return `M-Pesa ${d.phone}`;
}

// True while withdrawals still wait for an admin after a change.
export function inPayoutDetailsHold(method, now = new Date()) {
  if (!method?.changed_at) return false;
  const changed = new Date(method.changed_at).getTime();
  return Number.isFinite(changed) && now.getTime() - changed < PAYOUT_DETAILS_HOLD_HOURS * 3600 * 1000;
}

// B2B (Paybill and Till) has its own switch on top of PAYOUTS_ENABLED: a new
// direction for money to leave needs its own sandbox run and kill switch,
// the same reasoning as REFUNDS_ENABLED.
export function b2bPayoutsEnabled() {
  return process.env.PAYOUTS_B2B_ENABLED === 'true';
}

// Sends a reserved payout_requests row to its destination. Rows from before
// destinations existed (and every refund) have destination_type 'mpesa'.
export async function sendPayout(payout, { remarks, occasionRef }) {
  const type = payout.destination_type || 'mpesa';
  if (type === 'mpesa') {
    return initiateB2C({ amount: payout.amount, phone: payout.destination_phone, remarks, occasionRef });
  }
  if (!b2bPayoutsEnabled()) throw new Error('Paybill and Till payouts are not switched on yet');
  return initiateB2B({
    amount: payout.amount, kind: type,
    businessNumber: payout.destination_business_number,
    accountNumber: payout.destination_account_number,
    remarks, occasionRef,
  });
}
