import { Router } from 'express';
import { db } from '../db.js';

const router = Router();
const ACCEPTED = { ResultCode: 0, ResultDesc: 'Accepted' };
const MAX_BATCH = 50;

function maskPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.length >= 4 ? `••••${digits.slice(-4)}` : null;
}

function parseTransactionTime(value) {
  const text = String(value || '');
  if (!/^\d{14}$/.test(text)) return null;
  const iso = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T${text.slice(8, 10)}:${text.slice(10, 12)}:${text.slice(12, 14)}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function validConfirmation(body) {
  const shortcode = String(body?.BusinessShortCode || '').trim();
  const receipt = String(body?.TransID || '').trim();
  const amount = Number(body?.TransAmount);
  if (!/^\d{5,12}$/.test(shortcode) || !receipt || receipt.length > 64 || !Number.isFinite(amount) || amount <= 0) return null;
  return {
    shortcode,
    receipt,
    amount: Math.round(amount * 100) / 100,
    billRef: String(body?.BillRefNumber || '').trim().slice(0, 100) || null,
    phone: maskPhone(body?.MSISDN),
    transTime: parseTransactionTime(body?.TransTime),
  };
}

// Safaricom must not wait on verification or matching. This durable queue
// state is committed with the receipt; the worker handles it after the ack.
router.post('/confirm', async (req, res) => {
  try {
    const payment = validConfirmation(req.body);
    if (!payment) {
      console.warn('[paybill-confirm] malformed callback rejected from processing');
      return res.status(200).json(ACCEPTED);
    }

    const account = await db('landlord_mpesa_accounts')
      .where({ shortcode: payment.shortcode })
      .select('landlord_id')
      .first();
    const quarantined = !account;
    await db('landlord_mpesa_receipts')
      .insert({
        landlord_id: account?.landlord_id || null,
        shortcode: payment.shortcode,
        receipt_number: payment.receipt,
        amount: payment.amount,
        phone_masked: payment.phone,
        bill_ref_raw: payment.billRef,
        bill_ref_normalized: payment.billRef
          ? payment.billRef.toUpperCase().replace(/\s+/g, ' ')
          : null,
        trans_time: payment.transTime,
        status: quarantined ? 'quarantined_shortcode' : 'received',
        verification_state: 'unverified',
        processing_state: quarantined ? 'complete' : 'queued',
        review_reason: quarantined ? 'unknown_shortcode' : null,
        raw_payload_sanitized: {
          BusinessShortCode: payment.shortcode,
          TransID: payment.receipt,
          TransAmount: payment.amount,
          BillRefNumber: payment.billRef,
          MSISDN: payment.phone,
          TransTime: /^\d{14}$/.test(String(req.body?.TransTime || ''))
            ? String(req.body.TransTime)
            : null,
        },
      })
      .onConflict('receipt_number')
      .ignore();

    return res.status(200).json(ACCEPTED);
  } catch (err) {
    console.error('[paybill-confirm] receipt persistence failed:', err.message);
    return res.status(500).json({ ResultCode: 1, ResultDesc: 'Receipt could not be stored' });
  }
});

// Validation is intentionally never registered with Safaricom. Accepting
// every validation avoids rejecting a legitimate rent payment due to a
// tenant's malformed BillRefNumber and avoids the unsafe 30-second budget
// on a service that may be waking from a spin-down.
router.post('/validate', (_req, res) => res.status(200).json(ACCEPTED));

export async function processQueuedPaybillReceipts() {
  return db.transaction(async trx => {
    const queued = await trx('landlord_mpesa_receipts')
      .where({ processing_state: 'queued' })
      .orderBy('created_at', 'asc')
      .forUpdate()
      .skipLocked()
      .limit(MAX_BATCH);

    for (const receipt of queued) {
      await trx('landlord_mpesa_receipts')
        .where({ id: receipt.id, processing_state: 'queued' })
        .update({
          status: 'review',
          review_reason: 'awaiting_admin_verification',
          processing_state: 'complete',
          updated_at: new Date(),
        });
    }
    return queued.length;
  });
}

export default router;
