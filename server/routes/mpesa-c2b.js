import { Router } from 'express';
import crypto from 'crypto';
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

// The secret in the path is the only thing standing between this endpoint
// and anyone on the internet -- there is no other signature or IP check.
// A wrong or missing secret gets the exact same "malformed" response a
// garbled Safaricom payload would, on purpose: nothing here should let an
// attacker distinguish "wrong secret" from "wrong shape" by response
// shape, status, or timing.
async function accountForSecret(shortcode, secret) {
  if (!secret || typeof secret !== 'string') return null;
  const account = await db('landlord_mpesa_accounts')
    .where({ shortcode })
    .select('landlord_id', 'callback_secret')
    .first();
  if (!account || !account.callback_secret) return null;
  const given = Buffer.from(secret);
  const real = Buffer.from(account.callback_secret);
  if (given.length !== real.length || !crypto.timingSafeEqual(given, real)) return null;
  return account;
}

// Safaricom must not wait on verification or matching. This durable queue
// state is committed with the receipt; the worker handles it after the ack.
router.post('/confirm/:secret', async (req, res) => {
  try {
    const payment = validConfirmation(req.body);
    if (!payment) {
      console.warn('[paybill-confirm] malformed callback rejected from processing');
      return res.status(200).json(ACCEPTED);
    }

    const account = await accountForSecret(payment.shortcode, req.params.secret);
    if (!account) {
      console.warn('[paybill-confirm] callback rejected: no account matches this shortcode/secret pair');
      return res.status(200).json(ACCEPTED);
    }

    const receiptRow = {
      landlord_id: account.landlord_id,
      shortcode: payment.shortcode,
      receipt_number: payment.receipt,
      amount: payment.amount,
      phone_masked: payment.phone,
      bill_ref_raw: payment.billRef,
      bill_ref_normalized: payment.billRef
        ? payment.billRef.toUpperCase().replace(/\s+/g, ' ')
        : null,
      trans_time: payment.transTime,
      status: 'received',
      verification_state: 'unverified',
      processing_state: 'queued',
      review_reason: null,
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
    };

    try {
      await db('landlord_mpesa_receipts').insert(receiptRow);
    } catch (insertErr) {
      if (insertErr.code !== '23505') throw insertErr;
      // A second callback for a receipt number already on file. A real
      // Safaricom retry resends identical data -- harmless, stays ignored.
      // Anything with a DIFFERENT amount, phone, or time is exactly the
      // shape a forged "my payment was actually bigger" callback would
      // take (see mpesa-c2b.js's own notes on the race this closes), so
      // it gets flagged for a human instead of being silently discarded
      // either way -- the old behavior always kept whichever one arrived
      // first, real or not, with no sign anything was ever disputed.
      const existing = await db('landlord_mpesa_receipts').where({ receipt_number: payment.receipt }).first();
      if (existing) {
        const sameAmount = Number(existing.amount) === payment.amount;
        const samePhone = existing.phone_masked === payment.phone;
        const sameTime = (existing.trans_time ? new Date(existing.trans_time).getTime() : null)
          === (payment.transTime ? payment.transTime.getTime() : null);
        if (!sameAmount || !samePhone || !sameTime) {
          await db('landlord_mpesa_receipts').where({ id: existing.id }).update({
            status: 'review',
            review_reason: 'conflicting_duplicate_receipt',
            processing_state: 'complete',
            updated_at: new Date(),
          });
        }
      }
    }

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
router.post('/validate/:secret', (_req, res) => res.status(200).json(ACCEPTED));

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
