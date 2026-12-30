import { Router } from 'express';
import axios from 'axios';
import { db } from '../db.js';
import { normalizeKenyanPhone } from '../phone.js';
import { postLedgerTransaction } from '../ledger.js';
import { getMpesaToken, MPESA_BASE } from '../mpesaAuth.js';
import { notifyUser } from '../notify.js';
import { shouldNotify } from '../notificationPreferences.js';
import { requireAuth } from '../middleware/auth.js';
import { planForUser, periodFrom } from '../billing.js';
import { paymentProvider, kcbConfigured, kcbStkPush, parseKcbCallback, kcbCallbackAllowed } from '../kcbBuni.js';
import { confirmResult, queryStk } from '../mpesaVerify.js';
import { reviveExpiredStay } from '../stayCancellation.js';
import { isCommitmentDeposit } from '../serviceDeposits.js';

const router = Router();

// A property-viewing/rent deposit (bookings.type !== 'stay') has no natural
// commission precedent the way a stay booking does -- default to 0% (the
// full amount payable to the agent) until a real business rate is set, same
// "safe default, configure later" pattern used for service jobs.
const LEDGER_COMMISSION_RATE_BOOKING = Number(process.env.LEDGER_COMMISSION_RATE_BOOKING || 0);

// Posts the real double-entry ledger transaction for a paid booking: the
// gross amount leaves mpesa_suspense, split between the platform's
// commission and the listing's agent. Idempotent (postLedgerTransaction's
// own unique constraint) -- safe to call from both /callback and /query,
// since only one of those two paths ever actually runs for a given payment
// depending on environment (see /query's own comment below).
async function postBookingPaymentLedger(trx, bookingId, grossAmount) {
  const booking = await trx('bookings').where({ id: bookingId }).first();
  if (!booking) return;
  const listing = booking.listing_id ? await trx('listings').where({ id: booking.listing_id }).first() : null;
  const gross = Number(grossAmount);
  const agentId = listing?.agent_id || null;

  // A rent booking's "Due Now" is a deposit + an optional agency fee (see
  // server/routes/bookings.js), and the two split differently: the deposit is
  // the tenant's money passed straight through to whoever manages the listing
  // (a self-listing landlord or a third-party agent) with no platform cut at
  // all -- the same 0%-commission shape rent_payment already uses elsewhere
  // -- while only the agency fee (present only when the listing's owner is a
  // real agent) goes through the ordinary commission split below.
  if (booking.type === 'rent' && booking.deposit_amount != null) {
    const depositAmt = Number(booking.deposit_amount);
    const feeAmt = Number(booking.agency_fee_amount || 0);
    const entries = [{ ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: gross }];
    if (agentId) {
      if (depositAmt > 0) entries.push({ ownerType: 'user', ownerId: agentId, direction: 'credit', amount: depositAmt });
      if (feeAmt > 0) {
        const feeCommission = +(feeAmt * LEDGER_COMMISSION_RATE_BOOKING).toFixed(2);
        const feePayable = +(feeAmt - feeCommission).toFixed(2);
        if (feeCommission > 0) entries.push({ ownerType: 'platform', ownerId: null, direction: 'credit', amount: feeCommission });
        entries.push({ ownerType: 'user', ownerId: agentId, direction: 'credit', amount: feePayable });
      }
    } else {
      // No listing owner on record (shouldn't happen -- every listing gets an
      // agent_id at creation) -- platform gets it in full rather than losing
      // track of the money.
      entries.push({ ownerType: 'platform', ownerId: null, direction: 'credit', amount: gross });
    }
    await postLedgerTransaction(trx, {
      type: 'booking_payment', sourceTable: 'bookings', sourceId: bookingId, amount: gross,
      commissionRate: agentId && feeAmt > 0 ? LEDGER_COMMISSION_RATE_BOOKING : 0, entries,
    });
    return;
  }

  // A stay priced by shared/stay-pricing.js carries its own frozen split.
  // OMARI's guest fee and commission both come out of this first payment
  // (the deposit, or everything when the guest paid in full up front), and
  // the host is credited the rest of it, held until check-in as before. STK
  // charges whole shillings, so any rounding above the stored amount goes to
  // the platform instead of unbalancing the transaction. Bookings made before
  // these columns existed have no subtotal and take the old path below.
  if (booking.type === 'stay' && booking.subtotal_amount != null) {
    const fees = +(Number(booking.service_fee_amount || 0) + Number(booking.commission_amount || 0)).toFixed(2);
    const due = Number(booking.upfront_amount ?? booking.total_amount);
    const hostShare = agentId ? Math.max(0, +(Math.min(gross, due) - fees).toFixed(2)) : 0;
    const platformShare = +(gross - hostShare).toFixed(2);
    const entries = [{ ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: gross }];
    if (hostShare > 0) entries.push({ ownerType: 'user', ownerId: agentId, direction: 'credit', amount: hostShare });
    if (platformShare > 0) entries.push({ ownerType: 'platform', ownerId: null, direction: 'credit', amount: platformShare });
    await postLedgerTransaction(trx, {
      type: 'booking_payment', sourceTable: 'bookings', sourceId: bookingId, amount: gross,
      commissionRate: Number(booking.commission_rate), entries,
    });
    return;
  }

  // Every other booking type (a buy-side viewing enquiry, or a stay booked
  // before frozen pricing existed) keeps the original shape: one commission
  // split against the listing's agent.
  const staysRow = listing?.type === 'stay'
    ? await trx('stays_listings').where({ listing_id: listing.id }).first()
    : null;
  const rate = staysRow ? Number(staysRow.direct_booking_rate) : LEDGER_COMMISSION_RATE_BOOKING;
  const commissionAmt = +(gross * rate).toFixed(2);
  const payableAmt = +(gross - commissionAmt).toFixed(2);

  const entries = [{ ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: gross }];
  if (agentId && payableAmt > 0) {
    // Skip a zero-amount "commission" entry when the rate is 0% (the default
    // until a real business rate is set) -- a meaningless entry, not a real split.
    if (commissionAmt > 0) entries.push({ ownerType: 'platform', ownerId: null, direction: 'credit', amount: commissionAmt });
    entries.push({ ownerType: 'user', ownerId: agentId, direction: 'credit', amount: payableAmt });
  } else {
    // No agent on this listing (or nothing payable after commission) --
    // the platform gets credited in full rather than crashing or losing track
    // of the money.
    entries.push({ ownerType: 'platform', ownerId: null, direction: 'credit', amount: gross });
  }

  await postLedgerTransaction(trx, {
    type: 'booking_payment', sourceTable: 'bookings', sourceId: bookingId, amount: gross,
    commissionRate: agentId ? rate : 1, entries,
  });
}

// The balance of a stay booked with a deposit, paid in the app. OMARI's fees
// were all taken from the deposit, so the whole balance is the host's, held
// until check-in like their share of the deposit. Posted under its own
// source, 'booking_balances', rather than 'bookings': ledger_transactions is
// unique on (source_table, source_id, type), and reverseLedgerTransaction()
// posts its reversal as type 'refund' under the original's source. Cancelling
// a booking that has both a deposit and a balance payment would otherwise try
// to post two ('bookings', id, 'refund') rows and fail on the second.
async function postBookingBalanceLedger(trx, bookingId, grossAmount) {
  const booking = await trx('bookings').where({ id: bookingId }).first();
  if (!booking) return;
  const listing = booking.listing_id ? await trx('listings').where({ id: booking.listing_id }).first() : null;
  const gross = Number(grossAmount);
  const agentId = listing?.agent_id || null;
  await postLedgerTransaction(trx, {
    type: 'booking_balance', sourceTable: 'booking_balances', sourceId: bookingId, amount: gross,
    commissionRate: 0,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: gross },
      agentId
        ? { ownerType: 'user', ownerId: agentId, direction: 'credit', amount: gross }
        : { ownerType: 'platform', ownerId: null, direction: 'credit', amount: gross },
    ],
  });
}

// Service jobs have no existing commission precedent anywhere in the
// codebase -- default to 0% (the full amount payable to the provider) until
// a real business rate is set.
const LEDGER_COMMISSION_RATE_SERVICE = Number(process.env.LEDGER_COMMISSION_RATE_SERVICE || 0);

async function postServicePaymentLedger(trx, serviceBookingId, grossAmount) {
  const booking = await trx('service_bookings').where({ id: serviceBookingId }).first();
  if (!booking) return;

  // service_payment's/service_deposit's one release trigger is the
  // in_progress -> completed transition (services_market.js), which only
  // ever fires once. If the customer pays *after* the provider has already
  // marked the job completed (a legitimate pay-on-completion ordering),
  // that trigger has already fired and will never fire again -- post
  // straight to 'available' instead of 'pending', or these earnings would
  // be stuck in pending_balance forever.
  const balanceState = booking.status === 'completed' ? 'available' : undefined;
  const gross = Number(grossAmount);

  // WI-46: an open booking's payment IS the flat deposit -- it is not job
  // payment, so none of it is split to the provider yet. It all sits as
  // platform-held until the provider's quote is approved, at which point
  // the real commission is worked out and netted against the provider's
  // own balance (see PATCH /bookings/:id/approve-quote) -- never a second
  // charge to the customer. Only a catalog-item booking (a real, known
  // price) still splits commission/payable right here, same as always.
  if (!booking.service_item_id) {
    await postLedgerTransaction(trx, {
      type: 'service_deposit', sourceTable: 'service_bookings', sourceId: serviceBookingId, amount: gross,
      commissionRate: 1,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: gross, balanceState },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount: gross, balanceState },
      ],
    });
    return;
  }

  const provider = booking.provider_id ? await trx('service_providers').where({ id: booking.provider_id }).first() : null;
  const providerUserId = provider?.user_id || null;
  const commissionAmt = +(gross * LEDGER_COMMISSION_RATE_SERVICE).toFixed(2);
  const payableAmt = +(gross - commissionAmt).toFixed(2);

  const entries = [{ ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: gross, balanceState }];
  if (providerUserId && payableAmt > 0) {
    if (commissionAmt > 0) entries.push({ ownerType: 'platform', ownerId: null, direction: 'credit', amount: commissionAmt, balanceState });
    entries.push({ ownerType: 'user', ownerId: providerUserId, direction: 'credit', amount: payableAmt, balanceState });
  } else {
    // No linked provider account -- platform holds the full amount rather
    // than losing track of it.
    entries.push({ ownerType: 'platform', ownerId: null, direction: 'credit', amount: gross, balanceState });
  }

  await postLedgerTransaction(trx, {
    type: 'service_payment', sourceTable: 'service_bookings', sourceId: serviceBookingId, amount: gross,
    commissionRate: providerUserId ? LEDGER_COMMISSION_RATE_SERVICE : 1, entries,
  });
}

// Rent gets no per-transaction commission at all -- the landlord keeps 100%
// of every rent payment through the ledger. OMARI's revenue on this feature
// comes from landlord_subscriptions (a separate, later phase), not a cut of
// rent itself.
async function postRentPaymentLedger(trx, rentPaymentId, grossAmount) {
  const rent = await trx('rent_payments').where({ id: rentPaymentId }).first();
  if (!rent) return;
  const gross = Number(grossAmount);
  await postLedgerTransaction(trx, {
    type: 'rent_payment', sourceTable: 'rent_payments', sourceId: rentPaymentId, amount: gross, commissionRate: 0,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: gross },
      { ownerType: 'user', ownerId: rent.landlord_id, direction: 'credit', amount: gross },
    ],
  });
}

// The rent-collection premium is a single global monthly fee (not a
// per-landlord custom rate) -- unset/0 ships the whole subscription feature
// inert, same "safe default, configure later" pattern as the commission rates.
export const LANDLORD_MONTHLY_PREMIUM_KES = Number(process.env.LANDLORD_MONTHLY_PREMIUM_KES || 0);

// Pure platform revenue -- no split, no held/pending state (HOLD_POLICY:
// 'landlord_subscription' -> 'immediate').
async function postLandlordSubscriptionLedger(trx, chargeId, grossAmount) {
  const charge = await trx('landlord_subscription_charges').where({ id: chargeId }).first();
  if (!charge) return;
  const gross = Number(grossAmount);
  await postLedgerTransaction(trx, {
    type: 'landlord_subscription', sourceTable: 'landlord_subscription_charges', sourceId: chargeId, amount: gross, commissionRate: 1,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount: gross },
      { ownerType: 'platform', ownerId: null, direction: 'credit', amount: gross },
    ],
  });
}

// One entry point (/stk) backs collection for every payment type -- each
// source table names its own trustworthy amount column and how to tell an
// already-paid record apart, so the "never trust the client's amount" rule
// (established for bookings) generalizes cleanly to service jobs and rent.
// landlord_subscription_charges is deliberately absent -- those charges are
// only ever created and STK-initiated server-side by chargeLandlordSubscriptions()
// below, never by a client hitting this route, so there's no reason to widen
// this already-unauthenticated endpoint's surface to accept one.
const AMOUNT_SOURCES = {
  // A stay booked with a deposit charges only the deposit here; the rest is
  // the booking_balances source below. upfront_amount is null on every other
  // booking (and on stays booked before deposits existed), which charge
  // their full total as before.
  bookings:         { table: 'bookings',         amountCol: r => (r.upfront_amount != null ? r.upfront_amount : r.total_amount), isPaid: r => r.payment_status === 'paid' },
  // The rest of a stay booked with a deposit. The guest can pay it here any
  // time before check-in, or pay the host in person and the host marks it
  // received (PATCH /api/stays/ext/host-dashboard/bookings/:id/balance-received).
  booking_balances: { table: 'bookings',         amountCol: r => (r.balance_status === 'due' ? r.balance_amount : 0), isPaid: r => r.balance_status === 'paid' || r.balance_status === 'paid_to_host' },
  // WI-46: a catalog-item booking (service_item_id set) still charges its
  // own already-known quoted_amount, unchanged. An open booking has no
  // quoted_amount yet at this point -- it charges the flat deposit_amount
  // instead; that's the only customer-facing STK charge in that path, ever.
  service_bookings: { table: 'service_bookings', amountCol: r => r.service_item_id ? r.quoted_amount : r.deposit_amount, isPaid: r => r.payment_status === 'paid' },
  rent_payments:    { table: 'rent_payments',    amountCol: 'amount',        isPaid: r => r.status === 'paid' },
  // An agent's or landlord's own plan payment (server/routes/billing.js),
  // OMARI's own revenue. The row's amount was fixed by the server.
  subscription_payments: { table: 'subscription_payments', amountCol: 'amount', isPaid: r => r.status === 'paid' },
};

// Who's legitimately allowed to see or act on the payment behind a given
// source record -- the same ownership model /stk itself enforces at
// initiation time (below), re-applied here for /status and /query since both
// expose or re-trigger the same underlying payment after the fact. An admin
// can always see/act; everyone else needs a real, direct stake in the money.
async function userOwnsSource(user, sourceTable, sourceId) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!sourceTable || !sourceId) return false; // nothing to check ownership against (e.g. an orphaned legacy row)

  if (sourceTable === 'bookings' || sourceTable === 'booking_balances') {
    const row = await db('bookings').where({ id: sourceId }).first();
    return !!row && row.user_id === user.id;
  }
  if (sourceTable === 'service_bookings') {
    const row = await db('service_bookings').where({ id: sourceId }).first();
    if (!row) return false;
    if (row.customer_id === user.id) return true;
    if (!row.provider_id) return false;
    const provider = await db('service_providers').where({ id: row.provider_id }).first();
    return provider?.user_id === user.id;
  }
  if (sourceTable === 'rent_payments') {
    const row = await db('rent_payments').where({ id: sourceId }).first();
    return !!row && row.landlord_id === user.id;
  }
  if (sourceTable === 'landlord_subscription_charges') {
    const row = await db('landlord_subscription_charges').where({ id: sourceId }).first();
    return !!row && row.landlord_id === user.id;
  }
  if (sourceTable === 'subscription_payments') {
    const row = await db('subscription_payments').where({ id: sourceId }).first();
    return !!row && row.user_id === user.id;
  }
  return false;
}

// Money that arrived for something no longer owed. It is credited to the
// payer's own balance (withdrawable, and visible to admins), keyed on the
// M-Pesa transaction so each stray payment is recorded once.
async function creditStrayPayment(trx, existing, { userId, link, what, why }) {
  const amount = Number(existing.amount);
  await postLedgerTransaction(trx, {
    type: 'booking_overpayment', sourceTable: 'mpesa_transactions', sourceId: existing.id, amount,
    notes: `Payment for ${what} arrived after it was ${why}`,
    entries: [
      { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
      { ownerType: 'user', ownerId: userId, direction: 'credit', amount },
    ],
  });
  return notifyUser(trx, {
    userId, type: 'payment_held', link,
    text: `We received KES ${amount.toLocaleString()} for ${what}, but it was ${why}. It's being held for you; contact OMARI support to get it back.`,
  });
}

// Shared by /callback and /query -- only one of those two paths ever actually
// runs for a given payment depending on environment (see /query's own
// comment below), but both need to do the same thing on success: mark the
// source record paid and post the matching ledger transaction.
// MUST be called with an open transaction (`trx`). Marking the source record
// paid and posting its ledger transaction are ONE money event and have to
// commit or roll back together -- see H4 in the backend architecture audit.
// Previously these were separate writes on the shared `db`, and the caller had
// already flipped mpesa_transactions.status to 'success' beforehand. A crash in
// between therefore left the booking marked paid with no ledger entry ever
// posted, and the /callback guard ("only act on a still-'pending' transaction")
// meant Safaricom's own retry would refuse to touch it -- money collected from
// the customer, nobody credited, and no path that could ever repair it.
// Running inside the caller's transaction inverts that: a crash rolls the
// status flip back to 'pending' too, so the retry is free to re-apply it.
//
// Returns a deferred sendPush() (or undefined) on the same contract as
// notifyUser() -- the push must not be sent from inside the transaction, see
// the block comment in server/notify.js.
async function applyPaymentSuccess(trx, existing, receipt) {
  const sourceTable = existing.source_table || (existing.booking_id ? 'bookings' : null);
  const sourceId = existing.source_id || existing.booking_id;
  if (!sourceTable || !sourceId) return;

  if (sourceTable === 'bookings') {
    const current = await trx('bookings').where({ id: sourceId }).forUpdate().first();
    if (!current) return;
    // Money for a booking that no longer wants it: already paid by another
    // prompt, cancelled while this prompt was open, or released as unpaid and
    // its dates since taken. It is the payer's own money.
    if (current.payment_status === 'paid' || (current.status === 'cancelled' && !await reviveExpiredStay(trx, current))) {
      return creditStrayPayment(trx, existing, {
        userId: current.user_id, link: 'bookings', what: `booking ${current.reference}`,
        why: current.status === 'cancelled' ? 'cancelled' : 'already paid',
      });
    }
    const [booking] = await trx('bookings').where({ id: sourceId })
      .update({ payment_status: 'paid', status: 'confirmed', mpesa_ref: receipt || null })
      .returning(['user_id', 'reference']);
    await postBookingPaymentLedger(trx, sourceId, existing.amount);
    return notifyUser(trx, {
      userId: booking?.user_id, type: 'booking_confirmed', link: 'bookings',
      text: `Payment received — your booking ${booking?.reference || ''} is confirmed.`,
    });
  } else if (sourceTable === 'booking_balances') {
    // Locked so the host's "balance received" button (which takes the same
    // lock) and this payment can't both settle the same balance.
    const booking = await trx('bookings').where({ id: sourceId }).forUpdate().first();
    if (!booking) return;
    const amount = Number(existing.amount);
    if (booking.balance_status === 'due' && booking.status !== 'cancelled') {
      await trx('bookings').where({ id: sourceId }).update({
        balance_status: 'paid', balance_paid_at: new Date(), balance_mpesa_ref: receipt || null, updated_at: new Date(),
      });
      await postBookingBalanceLedger(trx, sourceId, amount);
      const listing = booking.listing_id ? await trx('listings').where({ id: booking.listing_id }).first() : null;
      const toGuest = await notifyUser(trx, {
        userId: booking.user_id, type: 'booking_balance_paid', link: 'bookings',
        text: `Balance received — booking ${booking.reference} is paid in full.`,
      });
      // The host has to know before check-in, or they'll ask for it again.
      const toHost = await notifyUser(trx, {
        userId: listing?.agent_id, type: 'booking_balance_paid', link: 'my-dashboard',
        text: `The guest on booking ${booking.reference} paid the KES ${amount.toLocaleString()} balance in the app. Don't collect it at check-in.`,
      });
      return async () => { await toGuest?.(); await toHost?.(); };
    }
    // The money arrived for a balance that was no longer owed: the host had
    // already marked it paid in person, or the booking was cancelled while
    // the M-Pesa prompt was open. It's the guest's money, so it's credited to
    // the guest's own ledger account (withdrawable, and visible to admins)
    // instead of to the host or the platform. Keyed on the M-Pesa transaction
    // so each stray payment is recorded once.
    await postLedgerTransaction(trx, {
      type: 'booking_overpayment', sourceTable: 'mpesa_transactions', sourceId: existing.id, amount,
      notes: `Balance for booking ${booking.reference} paid after it was ${booking.status === 'cancelled' ? 'cancelled' : 'already settled'}`,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
        { ownerType: 'user', ownerId: booking.user_id, direction: 'credit', amount },
      ],
    });
    return notifyUser(trx, {
      userId: booking.user_id, type: 'booking_balance_overpaid', link: 'bookings',
      text: `We received KES ${amount.toLocaleString()} for booking ${booking.reference}, but nothing was owed on it. It's being held for you; contact OMARI support to get it back.`,
    });
  } else if (sourceTable === 'service_bookings') {
    const job = await trx('service_bookings').where({ id: sourceId }).forUpdate().first();
    if (isCommitmentDeposit(job)) {
      if (job.status !== 'deposit_due' || job.payment_status === 'paid') {
        return creditStrayPayment(trx, existing, {
          userId: job.customer_id, link: 'services', what: `service request ${job.reference}`,
          why: job.payment_status === 'paid' ? 'already paid' : 'cancelled',
        });
      }
      await trx('service_bookings').where({ id: sourceId })
        .update({ payment_status: 'paid', status: 'accepted', mpesa_ref: receipt || null, updated_at: new Date() });
      await postServicePaymentLedger(trx, sourceId, existing.amount);
      const provider = await trx('service_providers').where({ id: job.provider_id }).first('user_id');
      return notifyUser(trx, {
        userId: provider?.user_id, type: 'service_range_accepted', link: 'provider-dashboard',
        text: `The client accepted your range for the ${job.service_category} job and paid the KES ${Number(existing.amount).toLocaleString()} commitment deposit. Open the job for directions, see it, then enter the price you agree on.`,
      });
    }
    await trx('service_bookings').where({ id: sourceId })
      .update({ payment_status: 'paid', mpesa_ref: receipt || null, updated_at: new Date() });
    await postServicePaymentLedger(trx, sourceId, existing.amount);
  } else if (sourceTable === 'rent_payments') {
    const [rent] = await trx('rent_payments').where({ id: sourceId })
      .update({ status: 'paid', paid_date: new Date().toISOString().split('T')[0], mpesa_ref: receipt || null, updated_at: new Date() })
      .returning(['landlord_id', 'tenant_id']);
    await postRentPaymentLedger(trx, sourceId, existing.amount);
    // The landlord didn't click anything here -- the tenant just completed an
    // STK prompt on their own phone (see ldpCollectRentMpesa in src/js/app.js)
    // -- so this is the one rent-paid path that's actually worth a push,
    // unlike the landlord's own "mark paid" button in server/routes/landlord.js.
    // Gated on the landlord's own "Rent payment received" preference.
    if (rent?.landlord_id && await shouldNotify(trx, rent.landlord_id, 'rent_payment_received')) {
      const tenant = rent.tenant_id ? await trx('tenants').where({ id: rent.tenant_id }).first() : null;
      return notifyUser(trx, {
        userId: rent.landlord_id, type: 'rent_payment_received', link: 'my-dashboard',
        text: `Rent payment received${tenant?.name ? ' from ' + tenant.name : ''} — KES ${Number(existing.amount).toLocaleString()}.`,
      });
    }
  } else if (sourceTable === 'subscription_payments') {
    const payment = await trx('subscription_payments').where({ id: sourceId }).forUpdate().first();
    if (!payment || payment.status === 'paid') return;
    // The subscription row is locked too, so two payments confirming at once
    // each extend from the other's end instead of buying the same period.
    await trx('subscriptions')
      .insert({ user_id: payment.user_id, plan: payment.plan })
      .onConflict('user_id').ignore();
    await trx('subscriptions').where({ user_id: payment.user_id }).forUpdate().first();
    const user = await trx('users').where({ id: payment.user_id }).first('id', 'role');
    // The period is worked out now, from what's covered at this moment, so a
    // payment made during the free period or a trial starts after it ends and
    // two payments always buy two periods.
    // The payment's own plan decides the trial it follows on from, whatever
    // role the account has since moved to.
    const role = { landlord: 'landlord', provider: 'provider' }[payment.plan] || 'agent';
    const state = await planForUser(trx, { id: user.id, role });
    const period = periodFrom(state, payment.billing_interval);
    await trx('subscriptions').where({ user_id: payment.user_id }).update({
      plan: payment.plan, paid_through: period.end, billing_interval: payment.billing_interval, updated_at: new Date(),
    });
    await trx('subscription_payments').where({ id: sourceId }).update({
      status: 'paid', mpesa_ref: receipt || null, paid_at: new Date(),
      period_start: period.start, period_end: period.end, updated_at: new Date(),
    });
    const amount = Number(existing.amount);
    await postLedgerTransaction(trx, {
      type: 'subscription_payment', sourceTable: 'subscription_payments', sourceId, amount,
      entries: [
        { ownerType: 'mpesa_suspense', ownerId: null, direction: 'debit', amount },
        { ownerType: 'platform', ownerId: null, direction: 'credit', amount },
      ],
    });
    const name = { landlord: 'Your landlord plan', provider: 'Your provider plan' }[payment.plan] || 'Agent Pro';
    return notifyUser(trx, {
      userId: payment.user_id, type: 'plan_payment', link: 'my-dashboard',
      text: `Payment received — ${name} is paid up to ${period.end}.`,
    });
  } else if (sourceTable === 'landlord_subscription_charges') {
    await trx('landlord_subscription_charges').where({ id: sourceId })
      .update({ status: 'paid', mpesa_ref: receipt || null, updated_at: new Date() });
    const charge = await trx('landlord_subscription_charges').where({ id: sourceId }).first();
    await trx('landlord_subscriptions').where({ id: charge.subscription_id })
      .update({ status: 'active', last_charged_at: new Date(), next_charge_at: trx.raw("now() + interval '1 month'") });
    await postLandlordSubscriptionLedger(trx, sourceId, existing.amount);
  }
}

const SHORTCODE       = process.env.MPESA_SHORTCODE || '174379';
const PASSKEY         = process.env.MPESA_PASSKEY;
const CALLBACK_URL    = process.env.MPESA_CALLBACK_URL;

// getToken/BASE are re-exported names for the shared OAuth helper -- kept so
// every call site below didn't need touching once B2C (mpesaB2C.js) also
// needed the same token endpoint.
const getToken = getMpesaToken;
const BASE = MPESA_BASE;

// Build password and timestamp
function buildPassword() {
  const ts = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  const pwd = Buffer.from(`${SHORTCODE}${PASSKEY}${ts}`).toString('base64');
  return { ts, pwd };
}

// Sends the payment prompt through whichever provider is switched on
// (PAYMENT_PROVIDER, default Safaricom's Daraja). The Safaricom request is
// exactly what /stk and the subscription sweep used to build inline.
async function sendStkPush({ msisdn, amount, description }) {
  if (paymentProvider() === 'kcb') return kcbStkPush({ msisdn, amount, description });
  const token = await getToken();
  const { ts, pwd } = buildPassword();
  const { data } = await axios.post(
    `${BASE}/mpesa/stkpush/v1/processrequest`,
    {
      BusinessShortCode: SHORTCODE,
      Password:          pwd,
      Timestamp:         ts,
      TransactionType:   'CustomerPayBillOnline',
      Amount:            Math.ceil(Number(amount)),
      PartyA:            msisdn,
      PartyB:            SHORTCODE,
      PhoneNumber:       msisdn,
      CallBackURL:       CALLBACK_URL,
      AccountReference:  'OMARI',
      TransactionDesc:   description,
    },
    { headers: { Authorization: `Bearer ${token}` } }
  );
  return { checkoutRequestId: data.CheckoutRequestID, merchantRequestId: data.MerchantRequestID, customerMessage: data.CustomerMessage };
}

// POST /api/mpesa/stk — initiate STK Push
//
// requireAuth + an ownership check are both mandatory here: this route fires
// a *real* M-Pesa STK push (a live payment prompt to a real Kenyan phone).
// There used to be a second code path that accepted a bare {phone, amount}
// with no source_table/booking_id at all -- no booking reference, no
// ownership, nothing -- letting anyone on the internet spam arbitrary phone
// numbers with real payment prompts for any amount. A full grep of every
// frontend call site (src/js/app.js) confirmed nothing legitimate ever sends
// that bare shape -- every real caller always supplies either a booking_id
// (the legacy alias for source_table:'bookings') or an explicit source_table
// -- so that path is removed outright rather than given a fake ownership
// model with no real resource to check against.
router.post('/stk', requireAuth, async (req, res) => {
  try {
    // `amount` is deliberately never read from req.body here -- the only
    // surviving code path always re-derives it server-side below.
    let { phone, description, booking_id, source_table, source_id } = req.body;
    // booking_id is the legacy shape (still fully supported) -- a plain alias
    // for source_table:'bookings'.
    if (booking_id && !source_table) { source_table = 'bookings'; source_id = booking_id; }

    if (!source_table) {
      return res.status(400).json({ error: 'source_table (or booking_id) is required' });
    }
    if (!AMOUNT_SOURCES[source_table]) return res.status(400).json({ error: 'Unknown source_table' });
    // Since 2026-12-19 clients pay service providers directly; OMARI takes no
    // payment for a service job (shared/service-pricing.js). Callbacks for
    // payments started before then are still handled below.
    // The one exception is a commitment deposit (server/serviceDeposits.js),
    // checked on the record below.
    const deposit = source_table === 'service_bookings'
      ? isCommitmentDeposit(await db('service_bookings').where({ id: source_id }).first()) : false;
    if (source_table === 'service_bookings' && !deposit) {
      return res.status(410).json({ error: 'Pay the provider directly. OMARI no longer takes payments for service jobs.', code: 'pay_provider_directly' });
    }
    const src = AMOUNT_SOURCES[source_table];
    const row = await db(src.table).where({ id: source_id }).first();
    if (!row) return res.status(404).json({ error: `${src.table} record not found` });

    // Ownership: who's actually allowed to trigger a real STK push against
    // this record. An admin can always act; otherwise it depends on the
    // source type -- the buyer/renter/guest for a booking, the customer or
    // the provider for a service job (same isCustomer/isProvider model
    // services_market.js already uses), or the landlord for a rent
    // collection request (it's the landlord requesting payment FROM the
    // tenant, not the tenant themselves -- see server/routes/landlord.js for
    // the same landlord-owns-this-tenant pattern).
    const isAdmin = req.user.role === 'admin';
    let authorized = isAdmin;
    if (!authorized && (source_table === 'bookings' || source_table === 'booking_balances')) {
      authorized = row.user_id === req.user.id;
    } else if (!authorized && source_table === 'service_bookings') {
      authorized = row.customer_id === req.user.id;
      if (!authorized && row.provider_id && !deposit) {
        const provider = await db('service_providers').where({ id: row.provider_id }).first();
        authorized = provider?.user_id === req.user.id;
      }
    } else if (!authorized && source_table === 'rent_payments') {
      authorized = row.landlord_id === req.user.id;
    } else if (!authorized && source_table === 'subscription_payments') {
      authorized = row.user_id === req.user.id;
    }
    if (!authorized) {
      return res.status(403).json({ error: 'Not authorized to initiate payment for this record' });
    }

    // A configured landlord Paybill sends rent directly to that landlord,
    // while this legacy rent STK flow collects through OMARI's global
    // shortcode. Keeping both active for one landlord can charge a tenant
    // twice across the two payment rails.
    if (source_table === 'rent_payments') {
      const allocatedReceipt = await db('landlord_receipt_allocations')
        .where({ rent_payment_id: row.id })
        .first();
      if (allocatedReceipt) {
        return res.status(409).json({ error: 'This rent invoice has a Paybill allocation; collect only its remaining balance through the Paybill reference.' });
      }
      const paybill = await db('landlord_mpesa_accounts')
        .where({ landlord_id: row.landlord_id })
        .whereIn('registration_status', ['registered', 'registering'])
        .first();
      if (paybill) return res.status(409).json({ error: 'This landlord collects rent through their Paybill; use the invoice payment reference.' });
      // Likewise for rent paid into their own bank account, once checked.
      const bankAccount = await db('landlord_bank_accounts')
        .where({ landlord_id: row.landlord_id, verification_state: 'verified' })
        .first('provider');
      if (bankAccount) {
        const label = bankAccount.provider === 'kcb' ? 'KCB' : 'Equity';
        return res.status(409).json({ error: `This landlord collects rent into their ${label} account; pay them there.` });
      }
    }

    // A cancelled booking can't be paid: applyPaymentSuccess would otherwise
    // flip it back to confirmed (possibly over someone else's dates) for a
    // stay the guest already called off.
    if ((source_table === 'bookings' || source_table === 'booking_balances') && row.status === 'cancelled') {
      return res.status(409).json({ error: 'This booking was cancelled' });
    }
    if (source_table === 'booking_balances' && row.payment_status !== 'paid') {
      return res.status(409).json({ error: 'Pay the deposit first' });
    }
    if (src.isPaid(row)) return res.status(409).json({ error: 'Already paid' });
    if (deposit && row.status !== 'deposit_due') return res.status(409).json({ error: `No deposit is due on a ${row.status} request` });
    const rowAmount = typeof src.amountCol === 'function' ? src.amountCol(row) : row[src.amountCol];
    if (!rowAmount) return res.status(400).json({ error: 'Nothing due on this record' });
    // The stored record's amount is the only trustworthy figure -- never
    // charge whatever the client claims, for any source type.
    let payAmount = Number(rowAmount);
    booking_id = source_table === 'bookings' ? source_id : null; // legacy column, only meaningful for bookings

    // Rent is requested by the landlord FROM the tenant -- the tenant's own
    // phone (not whatever the caller supplies) is who actually needs to
    // approve the STK prompt, so it's derived server-side, same principle
    // as never trusting a client-supplied amount.
    if (source_table === 'rent_payments') {
      const tenant = await db('tenants').where({ id: row.tenant_id }).first();
      if (!tenant) return res.status(404).json({ error: 'Tenant not found for this rent record' });
      phone = tenant.phone;
    }

    if (!phone || !payAmount) {
      return res.status(400).json({ error: 'phone and amount are required' });
    }

    const msisdn = normalizeKenyanPhone(phone);

    if (paymentProvider() === 'kcb' && !kcbConfigured()) {
      return res.status(503).json({ error: 'Payments are not set up yet. Please try again later.' });
    }
    const stk = await sendStkPush({ msisdn, amount: payAmount, description: description || 'OMARI Payment' });

    // Save transaction record
    await db('mpesa_transactions').insert({
      checkout_request_id: stk.checkoutRequestId,
      merchant_request_id: stk.merchantRequestId,
      provider:            paymentProvider(),
      phone:               msisdn,
      amount:              Math.ceil(payAmount),
      description:         description || 'OMARI Payment',
      booking_id:          booking_id || null,
      source_table:        source_table || (booking_id ? 'bookings' : null),
      source_id:           source_table ? source_id : (booking_id || null),
      status:              'pending',
    });

    res.json({
      success:            true,
      checkout_request_id: stk.checkoutRequestId,
      merchant_request_id: stk.merchantRequestId,
      customer_message:   stk.customerMessage,
    });

  } catch (err) {
    const msg = err.response?.data?.errorMessage || err.message;
    res.status(500).json({ error: msg });
  }
});

// Marks one waiting collection paid or failed from the result message of
// whichever provider sent it, and applies the money (source record paid +
// ledger posted) in one transaction. Shared by Safaricom's /callback and
// KCB's /kcb/callback; the body is the old /callback code, moved unchanged.
async function resolveCollection(existing, { checkoutId, resultCode, resultDesc, body }) {
    if (resultCode === 0) {
      // Payment successful — extract receipt. Note: the ledger posts against
      // existing.amount (the server's own trusted figure captured at STK-push
      // time), not this callback's Amount field -- same "never trust the
      // caller's number" principle /query already relies on, and Safaricom's
      // basic Daraja integration can't even be verified as the real caller.
      const items   = body.CallbackMetadata?.Item || [];
      const get     = name => items.find(i => i.Name === name)?.Value;
      const receipt = get('MpesaReceiptNumber');
      const phone   = String(get('PhoneNumber') || '');

      // One transaction for the whole money event: marking this collection
      // 'success' AND applying it (source record paid + ledger posted). If any
      // part fails, the status flip rolls back to 'pending' with it, so the
      // guard above lets Safaricom's retry re-apply the payment cleanly rather
      // than silently refusing it forever. See applyPaymentSuccess's comment.
      let sendPush;
      await db.transaction(async trx => {
        // Claiming the row first means a second message arriving at the same
        // moment finds nothing waiting and changes nothing.
        const claimed = await trx('mpesa_transactions')
          .where({ checkout_request_id: checkoutId, status: 'pending' })
          .update({ status: 'success', mpesa_receipt: receipt, raw_callback: JSON.stringify(body) });
        if (!claimed) return;

        sendPush = await applyPaymentSuccess(trx, existing, receipt);
      });
      await sendPush?.();

      console.log(`✅ M-Pesa payment confirmed: ${receipt} · KES ${existing.amount} from ${phone}`);

    } else {
      // Payment failed/cancelled
      await db('mpesa_transactions')
        .where({ checkout_request_id: checkoutId, status: 'pending' })
        .update({ status: 'failed', raw_callback: JSON.stringify(body) });

      console.log(`❌ M-Pesa payment failed: ${resultDesc}`);
    }

}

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
    if (!existing || existing.status !== 'pending' || existing.provider === 'kcb') {
      console.warn(`⚠️ M-Pesa callback ignored: unknown or already-resolved checkout_request_id ${checkoutId}`);
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' }); // still ack so Safaricom stops retrying
    }

    // The message carries no proof of who sent it, so Safaricom is asked what
    // really happened and that answer is applied. While it can't say, the
    // payment stays waiting; the sweep below asks again.
    const state = await confirmResult(checkoutId, resultCode);
    if (state !== 'pending') {
      const confirmed = state === 'paid' ? 0 : (Number(resultCode) || 1);
      // A receipt number is only believed from a message Safaricom agrees with.
      const details = state === 'paid' && Number(resultCode) !== 0 ? {} : body;
      await resolveCollection(existing, { checkoutId, resultCode: confirmed, resultDesc, body: details });
    }

    // Always respond 200 to Safaricom
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });

  } catch (err) {
    console.error('M-Pesa callback error:', err.message);
    res.status(500).json({ ResultCode: 1, ResultDesc: err.message });
  }
});

// POST /api/mpesa/kcb/callback — KCB reports the payment result here.
// Same rule as /callback: only a KCB payment still waiting can be settled, and
// the amount applied is OMARI's own stored figure, never the message's.
router.post('/kcb/callback', async (req, res) => {
  try {
    if (!kcbCallbackAllowed(req.query.k)) return res.status(403).json({ error: 'Not allowed' });
    const cb = parseKcbCallback(req.body);
    if (!cb) return res.status(400).json({ error: 'Invalid callback' });

    // The payment's own checkout id is what identifies it. The merchant id is
    // only a fallback for a payment where KCB gave us just that one id (we then
    // stored it as both), so an unknown checkout id can never settle a payment
    // by borrowing a merchant id.
    const kcbPayments = () => db('mpesa_transactions').where({ provider: 'kcb' });
    let existing = cb.checkoutRequestId
      ? await kcbPayments().where({ checkout_request_id: cb.checkoutRequestId }).first()
      : null;
    if (!existing && cb.merchantRequestId) {
      existing = await kcbPayments()
        .where({ merchant_request_id: cb.merchantRequestId })
        .whereRaw('checkout_request_id = merchant_request_id')
        .first();
    }
    if (!existing || existing.status !== 'pending') {
      console.warn('⚠️ KCB callback ignored: unknown or already-resolved payment');
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }
    await resolveCollection(existing, {
      checkoutId: existing.checkout_request_id, resultCode: cb.resultCode, resultDesc: cb.resultDesc, body: cb.body,
    });
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (err) {
    console.error('KCB callback error:', err.message);
    res.status(500).json({ ResultCode: 1, ResultDesc: err.message });
  }
});

// GET /api/mpesa/status/:checkoutId — poll payment status
//
// Previously wide open: this returns the phone number, amount, and
// description of any checkout_request_id to anyone who asks, with no auth at
// all. checkout_request_id is a Safaricom-issued opaque string, not a secret
// token, so requireAuth + the same ownership model /stk enforces at
// initiation time is the real fix, not just "add a login wall".
router.get('/status/:checkoutId', requireAuth, async (req, res) => {
  try {
    const txn = await db('mpesa_transactions')
      .where({ checkout_request_id: req.params.checkoutId })
      .first();
    if (!txn) return res.status(404).json({ error: 'Transaction not found' });
    const sourceTable = txn.source_table || (txn.booking_id ? 'bookings' : null);
    const sourceId = txn.source_id || txn.booking_id;
    if (!(await userOwnsSource(req.user, sourceTable, sourceId))) {
      return res.status(403).json({ error: 'Not authorized to view this transaction' });
    }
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
//
// Previously wide open: this triggers a real Safaricom API call and updates
// local records for any checkout_request_id, with no auth at all. Same
// ownership model as /status, checked before the real Safaricom call is made
// (an unauthorized caller shouldn't even be able to trigger that side effect).
router.post('/query', requireAuth, async (req, res) => {
  try {
    const { checkout_request_id } = req.body;
    if (!checkout_request_id) return res.status(400).json({ error: 'checkout_request_id required' });

    const existing = await db('mpesa_transactions').where({ checkout_request_id }).first();
    if (!existing) return res.status(404).json({ error: 'Transaction not found' });
    const existingSourceTable = existing.source_table || (existing.booking_id ? 'bookings' : null);
    const existingSourceId = existing.source_id || existing.booking_id;
    if (!(await userOwnsSource(req.user, existingSourceTable, existingSourceId))) {
      return res.status(403).json({ error: 'Not authorized to query this transaction' });
    }

    if (existing.provider === 'kcb') {
      // No Safaricom query for these: the result arrives by KCB's callback.
      // The wording matters, the pop-up keeps waiting on "processing".
      if (existing.status === 'success') return res.json({ result_code: '0', result_desc: 'Payment received' });
      if (existing.status === 'failed') return res.json({ result_code: '1', result_desc: 'Payment was not completed.' });
      return res.json({ result_code: '1037', result_desc: 'The payment is still being processed' });
    }

    if (existing.status === 'success') return res.json({ result_code: '0', result_desc: 'Payment received' });

    const answer = await queryStk(checkout_request_id);
    if (answer.state === 'pending') {
      return res.json({ result_code: '1037', result_desc: 'The payment is still being processed' });
    }
    const data = { ResultCode: answer.code, ResultDesc: answer.desc };

    // Update local record. This is the only path that can ever run in local
    // dev (the /callback route needs a publicly-reachable URL Safaricom can
    // reach, which localhost never is) -- so it must update the linked
    // booking itself, not just the transaction row, mirroring /callback.
    const resolved = answer.state === 'paid';
    const newStatus = resolved ? 'success' : 'failed';

    // Same single-transaction requirement as /callback above -- this is the
    // only path that runs in local dev, so it must apply the payment just as
    // atomically. The Safaricom HTTP call deliberately stays outside it: no
    // third-party network I/O while holding a pool connection and row locks.
    let sendPush;
    await db.transaction(async trx => {
      // A confirmed payment may be recorded even after an earlier attempt was
      // marked failed (a late confirmation). A failure may only be recorded
      // for an attempt still waiting, so an old failed attempt checked again
      // later can never undo what another attempt has since paid.
      const claim = trx('mpesa_transactions').where({ checkout_request_id });
      const claimed = await (resolved ? claim.whereNot({ status: 'success' }) : claim.where({ status: 'pending' }))
        .update({ status: newStatus });
      if (!claimed) return;

      // txn.amount is the server-derived, trusted amount stored at STK-push
      // time (never whatever Safaricom's query response happens to include) --
      // same value /callback would have used had it been reachable.
      const txn = await trx('mpesa_transactions').where({ checkout_request_id }).first();
      if (txn) {
        const sourceTable = txn.source_table || (txn.booking_id ? 'bookings' : null);
        const sourceId = txn.source_id || txn.booking_id;
        if (resolved) {
          sendPush = await applyPaymentSuccess(trx, txn, null);
        } else if (sourceTable === 'bookings') {
          // Never undo a booking another prompt already paid, or one since
          // cancelled or released.
          await trx('bookings').where({ id: sourceId }).whereNot({ payment_status: 'paid' }).whereNot({ status: 'cancelled' })
            .update({ payment_status: 'unpaid', status: 'pending' });
        } else if (sourceTable === 'service_bookings') {
          await trx('service_bookings').where({ id: sourceId }).whereNot({ payment_status: 'paid' }).update({ payment_status: 'unpaid' });
        } else if (sourceTable === 'rent_payments') {
          // Never undo rent another prompt already paid.
          await trx('rent_payments').where({ id: sourceId }).whereNot({ status: 'paid' }).update({ status: 'pending' });
        } else if (sourceTable === 'landlord_subscription_charges') {
          // Never undo a charge another prompt already paid.
          await trx('landlord_subscription_charges').where({ id: sourceId }).whereNot({ status: 'paid' }).update({ status: 'failed' });
        } else if (sourceTable === 'subscription_payments') {
          await trx('subscription_payments').where({ id: sourceId, status: 'pending' }).update({ status: 'failed', updated_at: new Date() });
        }
      }
    });
    await sendPush?.();

    res.json({ result_code: data.ResultCode, result_desc: data.ResultDesc });

  } catch (err) {
    const msg = err.response?.data?.errorMessage || err.message;
    res.status(500).json({ error: msg });
  }
});

// Asks Safaricom about prompts still waiting after a little while: a result
// message that was lost, or arrived while Safaricom couldn't yet confirm it,
// must not leave a real payment unrecorded. Run from server/index.js.
export async function reconcilePendingStk() {
  const waiting = await db('mpesa_transactions')
    .where({ status: 'pending', provider: 'daraja' })
    .where('created_at', '<', new Date(Date.now() - 45 * 1000))
    .where('created_at', '>', new Date(Date.now() - 24 * 60 * 60 * 1000))
    .orderBy('created_at', 'desc')
    .limit(20);
  for (const txn of waiting) {
    const answer = await queryStk(txn.checkout_request_id);
    if (answer.state === 'pending') continue;
    await resolveCollection(txn, {
      checkoutId: txn.checkout_request_id, resultCode: answer.state === 'paid' ? 0 : (Number(answer.code) || 1),
      resultDesc: answer.desc, body: {},
    });
  }
}

// Bills every active landlord_subscriptions row whose next_charge_at has
// arrived. Unlike the collection flows above (initiated by a real client
// request to /stk), a recurring charge has no request to piggyback on -- the
// sweep fires the STK push itself. Run hourly from server/index.js, same
// process as releaseMaturedHolds().
export async function chargeLandlordSubscriptions() {
  if (!LANDLORD_MONTHLY_PREMIUM_KES) return; // feature inactive until a real premium is configured

  const due = await db('landlord_subscriptions')
    .where({ status: 'active' })
    .where(function () { this.whereNull('next_charge_at').orWhere('next_charge_at', '<=', db.fn.now()); });

  for (const sub of due) {
    // Skip if a charge for this billing cycle already exists (paid, failed,
    // or still pending) -- the unique(subscription_id, period) constraint is
    // the hard backstop, this check just avoids spamming a duplicate STK
    // prompt every time the sweep runs before next_charge_at advances.
    const period = new Date().toISOString().slice(0, 7); // 'YYYY-MM'
    const existingForPeriod = await db('landlord_subscription_charges').where({ subscription_id: sub.id, period }).first();
    if (existingForPeriod) continue;

    const landlord = await db('users').where({ id: sub.landlord_id }).first();
    if (!landlord?.phone) continue;

    try {
      const [{ id: chargeId }] = await db('landlord_subscription_charges').insert({
        subscription_id: sub.id, landlord_id: sub.landlord_id, amount: sub.amount, period, status: 'pending',
      }).returning('id');

      const msisdn = normalizeKenyanPhone(landlord.phone);
      if (paymentProvider() === 'kcb' && !kcbConfigured()) throw new Error('KCB payments are not configured');
      const stk = await sendStkPush({ msisdn, amount: sub.amount, description: 'OMARI Rent Collection Premium' });

      await db('mpesa_transactions').insert({
        checkout_request_id: stk.checkoutRequestId, merchant_request_id: stk.merchantRequestId, provider: paymentProvider(),
        phone: msisdn, amount: Math.ceil(Number(sub.amount)), description: 'OMARI Rent Collection Premium',
        source_table: 'landlord_subscription_charges', source_id: chargeId, status: 'pending',
      });
    } catch (err) {
      console.error(`Landlord subscription charge failed for subscription ${sub.id}:`, err.response?.data?.errorMessage || err.message);
    }
  }
}

export default router;
