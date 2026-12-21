import axios from 'axios';
import { getMpesaToken, MPESA_BASE } from './mpesaAuth.js';

// What Safaricom itself says about a payment prompt. A result message arriving
// at OMARI is only ever a reason to ask; this answer is what gets applied.

// 'paid', 'failed', or 'pending'. Anything unclear (still processing, an error,
// no answer) is 'pending', so a payment is never decided on a guess.
export async function queryStk(checkoutRequestId) {
  try {
    const shortcode = process.env.MPESA_SHORTCODE || '174379';
    const timestamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
    const password = Buffer.from(`${shortcode}${process.env.MPESA_PASSKEY}${timestamp}`).toString('base64');
    const token = await getMpesaToken();
    const { data } = await axios.post(
      `${MPESA_BASE}/mpesa/stkpushquery/v1/query`,
      { BusinessShortCode: shortcode, Password: password, Timestamp: timestamp, CheckoutRequestID: checkoutRequestId },
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const code = data?.ResultCode;
    const desc = String(data?.ResultDesc || '');
    if (code === undefined || code === null) return { state: 'pending', code, desc };
    // Success first: its wording ("processed successfully") must never be
    // mistaken for "still processing".
    if (String(code) === '0') return { state: 'paid', code, desc };
    const stillWorking = String(code) === '4999' || /processing|being processed/i.test(desc);
    return { state: stillWorking ? 'pending' : 'failed', code, desc };
  } catch (err) {
    return { state: 'pending', code: null, desc: err.response?.data?.errorMessage || err.message };
  }
}

// For an incoming result message. `claimed` (what the message says) is ignored
// here on purpose: it is in the signature so the shared test setup can stand in
// for Safaricom agreeing with the message.
export async function confirmResult(checkoutRequestId, claimed) { // eslint-disable-line no-unused-vars
  return (await queryStk(checkoutRequestId)).state;
}
