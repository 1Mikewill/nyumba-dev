import { Router } from 'express';
import { db } from '../db.js';
import { bankRentEnabled, kcbSignatureOk, maskNotice, parseKcbNotice, recordBankReceipt, recordNotice } from '../bankNotices.js';

// KCB's payment notices (Buni IPN) for rent paid into a landlord's own KCB
// account. The address carries a private key per landlord. KCB signs its
// notices rather than using a password, so the signature is checked when KCB's
// public key is set (KCB_IPN_PUBLIC_KEY). Off until KCB_LANDLORD_ENABLED=true.
// See docs/kcb-rent-notices.md.

const router = Router();
const record = (req, { accepted, body }) => recordNotice(req, { source: 'kcb', accepted, body });

// KCB expects its own kind of answer: the transaction and a status code.
const answer = (res, status, reference, code, message) =>
  res.status(status).json({ transactionID: reference || '', statusCode: code, statusMessage: message });

router.post('/ipn/:publicKey', async (req, res) => {
  if (!bankRentEnabled('kcb')) return res.status(404).json({ error: 'Not found' });
  try {
    const account = await db('landlord_bank_accounts').where({ provider: 'kcb', public_key: String(req.params.publicKey) }).first();
    // An unknown address answers like a bad signature.
    if (!account) return answer(res, 401, '', 1, 'Not authorised');
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!kcbSignatureOk(raw, req.get('Signature'))) {
      await record(req, { accepted: false, body: null });
      return answer(res, 401, '', 1, 'Not authorised');
    }
    await record(req, { accepted: true, body: maskNotice(raw) });
    const payment = parseKcbNotice(raw);
    if (payment) await recordBankReceipt('kcb', account, payment);
    await db('landlord_bank_accounts').where({ id: account.id }).update({ last_notice_at: new Date() });
    // Even a notice we cannot read is answered as received, so KCB does not
    // keep resending it: the masked original is kept for a person to look at.
    answer(res, 200, payment?.reference, 0, 'Received');
  } catch (err) {
    // A 500 lets KCB try again; nothing is half-applied.
    console.error('KCB notice could not be processed:', err.message);
    answer(res, 500, '', 1, 'Could not record the notice');
  }
});

export default router;
