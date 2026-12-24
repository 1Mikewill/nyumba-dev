// The commitment deposit on open service requests: the switch, and where the
// money goes at the end. The rules are in shared/service-deposit.js.
//
// The deposit is held by OMARI until the job is completed or falls through.
// Then it is credited to the provider's or the client's OMARI balance, which
// they withdraw through POST /api/payouts. So do not switch this on until
// payouts work (PAYOUTS_ENABLED), or someone is paying balances by hand.
import { postLedgerTransaction, reverseLedgerTransaction } from './ledger.js';
import { notifyUser } from './notify.js';
import { isCommitmentDeposit } from '../shared/service-deposit.js';

export { isCommitmentDeposit };

// Read on every call, so a test or a restart with a new value just works.
export const serviceDepositsEnabled = () => String(process.env.SERVICE_DEPOSITS_ENABLED || '').toLowerCase() === 'true';

// Ends the hold on a paid commitment deposit. toProvider is how much the
// provider gets, capped at the deposit; the client gets the rest. Happens at
// most once per booking (deposit_outcome). `booking` must be locked by the
// caller. Returns a deferred push, or null if there was nothing to settle.
export async function settleCommitmentDeposit(trx, booking, { toProvider = 0, actorId = null, why }) {
  if (!isCommitmentDeposit(booking) || booking.payment_status !== 'paid' || booking.deposit_outcome) return null;
  const held = await trx('ledger_transactions')
    .where({ source_table: 'service_bookings', source_id: booking.id, type: 'service_deposit', status: 'posted' }).first();
  if (!held) return null;
  const provider = booking.provider_id ? await trx('service_providers').where({ id: booking.provider_id }).first('user_id', 'name') : null;
  const deposit = Number(held.amount);
  const providerAmount = provider?.user_id ? Math.min(deposit, Math.max(0, Number(toProvider) || 0)) : 0;
  const clientAmount = +(deposit - providerAmount).toFixed(2);

  await reverseLedgerTransaction(trx, held.id, { createdBy: actorId, notes: `Commitment deposit settled: ${why}` });
  const sends = [];
  for (const side of [
    { type: 'service_deposit_payout', userId: provider?.user_id, amount: providerAmount, link: 'provider-dashboard' },
    { type: 'service_deposit_refund', userId: booking.customer_id, amount: clientAmount, link: 'services' },
  ]) {
    if (!(side.amount > 0)) continue;
    await postLedgerTransaction(trx, {
      type: side.type, sourceTable: 'service_bookings', sourceId: booking.id, amount: side.amount, createdBy: actorId,
      notes: `Commitment deposit on ${booking.reference}: ${why}`,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: side.amount },
        { ownerType: 'user', ownerId: side.userId, direction: 'credit', amount: side.amount },
      ],
    });
    sends.push(await notifyUser(trx, {
      userId: side.userId, type: 'service_deposit', link: side.link,
      text: `KES ${side.amount.toLocaleString('en-KE')} from the commitment deposit on ${booking.reference} was added to your OMARI balance: ${why}.`,
    }));
  }
  await trx('service_bookings').where({ id: booking.id }).update({
    deposit_outcome: !clientAmount ? 'to_provider' : providerAmount ? 'split' : 'refunded', deposit_settled_at: new Date(),
  });
  return async () => { for (const send of sends) await send?.(); };
}
