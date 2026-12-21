import axios from 'axios';
import crypto from 'node:crypto';

// KCB Buni M-PESA STK push: an alternative to Safaricom's own Daraja, for
// when the money should land in OMARI's KCB account (customers see KCB's
// shared Paybill). Chosen with PAYMENT_PROVIDER=kcb; anything else keeps the
// Safaricom path in routes/mpesa.js untouched.
//
// Built from third-party developer guides, NOT from KCB's official
// documentation (which wasn't available). Every address and field name that
// could differ is therefore an environment setting or lives in this one file,
// and the request/response shapes must be checked against KCB's own docs and
// their UAT system before going live. See docs/kcb-buni-payments.md.
//
// Nothing here reads a secret into a log or an error message.

// Read per call, not at import, so tests (and a settings change plus restart)
// are never fighting a value frozen at startup.
function settings() {
  const env = process.env;
  return {
    // UAT (KCB's test system) is only a default outside production. In
    // production the address must be set on purpose: silently sending live
    // customers to a test system is exactly the mistake to avoid.
    baseUrl: (env.KCB_BUNI_BASE_URL || (env.NODE_ENV === 'production' ? '' : 'https://uat.buni.kcbgroup.com')).replace(/\/+$/, ''),
    tokenPath: env.KCB_TOKEN_PATH || '/token',
    stkPath: env.KCB_STK_PATH || '/mm/api/request/1.0.0/stkpush',
    key: env.KCB_CONSUMER_KEY,
    secret: env.KCB_CONSUMER_SECRET,
    accountNumber: env.KCB_ACCOUNT_NUMBER,
    callbackUrl: env.KCB_CALLBACK_URL,
    callbackSecret: env.KCB_CALLBACK_SECRET,
    orgShortCode: env.KCB_ORG_SHORTCODE,
    orgPassKey: env.KCB_ORG_PASSKEY,
  };
}

export function paymentProvider() {
  return String(process.env.PAYMENT_PROVIDER || 'daraja').toLowerCase() === 'kcb' ? 'kcb' : 'daraja';
}

export function kcbConfigured() {
  const s = settings();
  return !!(s.baseUrl && s.key && s.secret && s.accountNumber && s.callbackUrl && s.callbackSecret);
}

let cachedToken = null; // { value, expiresAt }

export function resetKcbTokenCache() { cachedToken = null; }

export async function getKcbToken() {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.value;
  const s = settings();
  const basic = Buffer.from(`${s.key}:${s.secret}`).toString('base64');
  const { data } = await axios.post(
    `${s.baseUrl}${s.tokenPath}`,
    new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
    { headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' } },
  );
  if (!data?.access_token) throw new Error('KCB did not return an access token');
  const lifetimeMs = (Number(data.expires_in) > 0 ? Number(data.expires_in) : 3000) * 1000;
  // Renew a minute early so a token never expires mid-request.
  cachedToken = { value: data.access_token, expiresAt: Date.now() + Math.max(lifetimeMs - 60000, 0) };
  return cachedToken.value;
}

// The address KCB reports the result to. An optional shared secret rides on
// it: the result message carries no signature, so a made-up one would
// otherwise be accepted for any payment still waiting.
export function kcbCallbackUrl() {
  const s = settings();
  if (!s.callbackSecret) return s.callbackUrl;
  const url = new URL(s.callbackUrl);
  url.searchParams.set('k', s.callbackSecret);
  return url.toString();
}

export function kcbCallbackAllowed(providedKey) {
  const { callbackSecret } = settings();
  // With no secret set there is nothing to tell a real message from a made-up
  // one, so none are accepted.
  if (!callbackSecret) return false;
  const a = Buffer.from(String(providedKey || ''));
  const b = Buffer.from(callbackSecret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Sends the payment prompt to the customer's phone. Returns the ids KCB gave
// back so the result can be matched to the payment later.
export async function kcbStkPush({ msisdn, amount, description }) {
  const s = settings();
  const token = await getKcbToken();
  const body = {
    phoneNumber: msisdn,
    amount: String(Math.ceil(Number(amount))),
    invoiceNumber: s.accountNumber,
    sharedShortCode: !s.orgShortCode,
    orgShortCode: s.orgShortCode || '',
    orgPassKey: s.orgPassKey || '',
    callbackUrl: kcbCallbackUrl(),
    // Safaricom shows at most 13 characters of this to the customer.
    transactionDescription: String(description || 'OMARI').slice(0, 13),
  };
  const { data } = await axios.post(`${s.baseUrl}${s.stkPath}`, body, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });

  // A refusal can arrive as a normal 200 with a non-zero status code.
  const status = data?.header?.statusCode ?? data?.statusCode;
  if (status !== undefined && String(status) !== '0') {
    const reason = data?.header?.statusDescription || data?.statusDescription || 'KCB did not accept the payment request';
    throw new Error(String(reason));
  }
  const reply = data?.response || data || {};
  const merchantRequestId = reply.MerchantRequestID || reply.merchantRequestID || null;
  const checkoutRequestId = reply.CheckoutRequestID || reply.checkoutRequestID || merchantRequestId;
  if (!checkoutRequestId) throw new Error('KCB did not return a payment reference');
  return { checkoutRequestId: String(checkoutRequestId), merchantRequestId: merchantRequestId ? String(merchantRequestId) : null };
}

// Reads the result message. Accepts the Safaricom-style shape
// ({ Body: { stkCallback: {...} } }) that KCB's M-PESA pass-through is
// described as using, and returns null for anything else.
export function parseKcbCallback(payload) {
  const cb = payload?.Body?.stkCallback || payload?.stkCallback;
  if (!cb) return null;
  const items = cb.CallbackMetadata?.Item || [];
  const get = name => items.find(i => i.Name === name)?.Value;
  const checkoutRequestId = cb.CheckoutRequestID ? String(cb.CheckoutRequestID) : null;
  const merchantRequestId = cb.MerchantRequestID ? String(cb.MerchantRequestID) : null;
  if (!checkoutRequestId && !merchantRequestId) return null;
  return {
    checkoutRequestId,
    merchantRequestId,
    resultCode: Number(cb.ResultCode),
    resultDesc: cb.ResultDesc || '',
    receipt: get('MpesaReceiptNumber') || null,
    phone: String(get('PhoneNumber') || ''),
    body: cb,
  };
}
