import { Router } from 'express';
import axios from 'axios';
import { db } from '../db.js';

const router = Router();

const CONSUMER_KEY    = process.env.MPESA_CONSUMER_KEY;
const CONSUMER_SECRET = process.env.MPESA_CONSUMER_SECRET;
const SHORTCODE       = process.env.MPESA_SHORTCODE || '174379';
const PASSKEY         = process.env.MPESA_PASSKEY;
const ENV             = process.env.MPESA_ENV || 'sandbox';
const CALLBACK_URL    = process.env.MPESA_CALLBACK_URL;

const BASE = ENV === 'production'
  ? 'https://api.safaricom.co.ke'
  : 'https://sandbox.safaricom.co.ke';

// Get OAuth token from Safaricom
async function getToken() {
  const creds = Buffer.from(`${CONSUMER_KEY}:${CONSUMER_SECRET}`).toString('base64');
  const { data } = await axios.get(`${BASE}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${creds}` },
  });
  return data.access_token;
}

// Build password and timestamp
function buildPassword() {
  const ts = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  const pwd = Buffer.from(`${SHORTCODE}${PASSKEY}${ts}`).toString('base64');
  return { ts, pwd };
}

// POST /api/mpesa/stk — initiate STK Push
router.post('/stk', async (req, res) => {
  try {
    const { phone, amount, description, booking_id } = req.body;
    if (!phone || !amount) {
      return res.status(400).json({ error: 'phone and amount are required' });
    }

    // If this payment is tied to a booking, the booking's stored total is the
    // only trustworthy amount — never charge whatever the client claims.
    let payAmount = Number(amount);
    if (booking_id) {
      const booking = await db('bookings').where({ id: booking_id }).first();
      if (!booking) return res.status(404).json({ error: 'Booking not found' });
      if (booking.payment_status === 'paid') {
        return res.status(409).json({ error: 'Booking already paid' });
      }
      if (!booking.total_amount) {
        return res.status(400).json({ error: 'Booking has no amount due' });
      }
      payAmount = Number(booking.total_amount);
    }

    // Normalise phone: 07xx → 2547xx
    let msisdn = phone.replace(/\D/g, '');
    if (msisdn.startsWith('0')) msisdn = '254' + msisdn.slice(1);
    if (msisdn.startsWith('+')) msisdn = msisdn.slice(1);

    const token       = await getToken();
    const { ts, pwd } = buildPassword();

    const payload = {
      BusinessShortCode: SHORTCODE,
      Password:          pwd,
      Timestamp:         ts,
      TransactionType:   'CustomerPayBillOnline',
      Amount:            Math.ceil(payAmount),
      PartyA:            msisdn,
      PartyB:            SHORTCODE,
      PhoneNumber:       msisdn,
      CallBackURL:       CALLBACK_URL,
      AccountReference:  'Nyumba',
      TransactionDesc:   description || 'Nyumba Payment',
    };

    const { data } = await axios.post(
      `${BASE}/mpesa/stkpush/v1/processrequest`,
      payload,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    // Save transaction record
    await db('mpesa_transactions').insert({
      checkout_request_id: data.CheckoutRequestID,
      merchant_request_id: data.MerchantRequestID,
      phone:               msisdn,
      amount:              Math.ceil(payAmount),
      description:         description || 'Nyumba Payment',
      booking_id:          booking_id || null,
      status:              'pending',
    });

    res.json({
      success:            true,
      checkout_request_id: data.CheckoutRequestID,
      merchant_request_id: data.MerchantRequestID,
      customer_message:   data.CustomerMessage,
    });

  } catch (err) {
    const msg = err.response?.data?.errorMessage || err.message;
    res.status(500).json({ error: msg });
  }
});

// POST /api/mpesa/callback — Safaricom sends payment result here
router.post('/callback', async (req, res) => {
  try {
    const body     = req.body?.Body?.stkCallback;
    if (!body) return res.status(400).json({ error: 'Invalid callback' });

    const checkoutId = body.CheckoutRequestID;
    const resultCode = body.ResultCode;      // 0 = success
    const resultDesc = body.ResultDesc;

    // Safaricom's basic Daraja integration has no request signing, so this
    // endpoint can't cryptographically verify the caller is really Safaricom.
    // The real, available mitigation: only ever act on a transaction that (a)
    // exists and (b) is still 'pending' -- a forged callback for a random or
    // already-resolved checkout_request_id is silently ignored rather than
    // able to flip an unrelated/already-settled booking to paid.
    const existing = await db('mpesa_transactions').where({ checkout_request_id: checkoutId }).first();
    if (!existing || existing.status !== 'pending') {
      console.warn(`⚠️ M-Pesa callback ignored: unknown or already-resolved checkout_request_id ${checkoutId}`);
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' }); // still ack so Safaricom stops retrying
    }

    if (resultCode === 0) {
      // Payment successful — extract receipt
      const items   = body.CallbackMetadata?.Item || [];
      const get     = name => items.find(i => i.Name === name)?.Value;
      const receipt = get('MpesaReceiptNumber');
      const paidAmt = get('Amount');
      const phone   = String(get('PhoneNumber') || '');

      await db('mpesa_transactions')
        .where({ checkout_request_id: checkoutId })
        .update({ status: 'success', mpesa_receipt: receipt, raw_callback: JSON.stringify(body) });

      // Update linked booking to paid
      if (existing.booking_id) {
        await db('bookings').where({ id: existing.booking_id })
          .update({ payment_status: 'paid', status: 'confirmed', mpesa_ref: receipt });
      }

      console.log(`✅ M-Pesa payment confirmed: ${receipt} · KES ${paidAmt} from ${phone}`);

    } else {
      // Payment failed/cancelled
      await db('mpesa_transactions')
        .where({ checkout_request_id: checkoutId })
        .update({ status: 'failed', raw_callback: JSON.stringify(body) });

      console.log(`❌ M-Pesa payment failed: ${resultDesc}`);
    }

    // Always respond 200 to Safaricom
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });

  } catch (err) {
    console.error('M-Pesa callback error:', err.message);
    res.status(500).json({ ResultCode: 1, ResultDesc: err.message });
  }
});

// GET /api/mpesa/status/:checkoutId — poll payment status
router.get('/status/:checkoutId', async (req, res) => {
  try {
    const txn = await db('mpesa_transactions')
      .where({ checkout_request_id: req.params.checkoutId })
      .first();
    if (!txn) return res.status(404).json({ error: 'Transaction not found' });
    res.json({
      status:       txn.status,
      receipt:      txn.mpesa_receipt,
      amount:       txn.amount,
      phone:        txn.phone,
      description:  txn.description,
      booking_id:   txn.booking_id,
      created_at:   txn.created_at,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/mpesa/query — query STK Push status directly from Safaricom
router.post('/query', async (req, res) => {
  try {
    const { checkout_request_id } = req.body;
    if (!checkout_request_id) return res.status(400).json({ error: 'checkout_request_id required' });

    const token       = await getToken();
    const { ts, pwd } = buildPassword();

    const { data } = await axios.post(
      `${BASE}/mpesa/stkpushquery/v1/query`,
      { BusinessShortCode: SHORTCODE, Password: pwd, Timestamp: ts, CheckoutRequestID: checkout_request_id },
      { headers: { Authorization: `Bearer ${token}` } }
    );

    // Update local record. This is the only path that can ever run in local
    // dev (the /callback route needs a publicly-reachable URL Safaricom can
    // reach, which localhost never is) -- so it must update the linked
    // booking itself, not just the transaction row, mirroring /callback.
    const resolved = data.ResultCode === '0' || data.ResultCode === 0;
    const newStatus = resolved ? 'success' : 'failed';
    await db('mpesa_transactions')
      .where({ checkout_request_id })
      .update({ status: newStatus });

    const txn = await db('mpesa_transactions').where({ checkout_request_id }).first();
    if (txn?.booking_id) {
      await db('bookings').where({ id: txn.booking_id })
        .update(resolved
          ? { payment_status: 'paid', status: 'confirmed' }
          : { payment_status: 'unpaid', status: 'pending' });
    }

    res.json({ result_code: data.ResultCode, result_desc: data.ResultDesc });

  } catch (err) {
    const msg = err.response?.data?.errorMessage || err.message;
    res.status(500).json({ error: msg });
  }
});

export default router;
