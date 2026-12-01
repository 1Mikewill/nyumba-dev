// How a stay booking is priced and split, shared by POST /api/bookings (the
// figure that is stored and charged) and the booking modal's live preview,
// so the two can never disagree. It imports only the dependency-free rate
// constants beside it, so the browser bundle can load it too.
//
// The guest pays the stay price (nights, cleaning, facilities) plus OMARI's
// guest service fee. The host earns the stay price minus OMARI's commission.
// OMARI keeps the service fee and the commission. A host can let guests book
// with a deposit and pay the rest at check-in; OMARI's fees always come out
// of the deposit, so whatever happens to the balance, OMARI is never owed
// money it can't collect.
import { DEFAULT_STAY_COMMISSION_RATE, STAY_GUEST_SERVICE_FEE_RATE } from './commission-rates.js';

// What a host can ask a guest to pay when booking. 100 is the full amount up
// front: the default, and the only behaviour before deposits existed.
export const STAY_DEPOSIT_PERCENT_OPTIONS = [100, 50, 30, 20];
export const DEFAULT_STAY_DEPOSIT_PERCENT = 100;

// OMARI's fees come to about 7.7% of what the guest pays, and they are taken
// from the deposit. 20% covers them with room to spare.
export const MIN_STAY_DEPOSIT_PERCENT = 20;

// A stay starting within this many days is paid in full, whatever the host's
// deposit setting. There's no time between booking and arrival for a deposit
// to do its job, and a last-minute no-show would leave the host holding only
// the deposit.
export const STAY_FULL_PAYMENT_WITHIN_DAYS = 7;

export function isStayDepositPercent(value) {
  return value !== null && value !== '' && STAY_DEPOSIT_PERCENT_OPTIONS.includes(Number(value));
}

// Today's date in Kenya as YYYY-MM-DD, whatever time zone the machine is in.
export function nairobiDateString(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

// Whole days from one YYYY-MM-DD date to another, or null if either isn't one.
export function daysBetween(fromYmd, toYmd) {
  const parse = v => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''));
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  };
  const diff = (parse(toYmd) - parse(fromYmd)) / 86400000;
  return Number.isFinite(diff) ? Math.round(diff) : null;
}

const money = n => Math.round(Number(n) * 100) / 100;

export function stayPriceBreakdown({
  nightlyRate, nights, cleaningFee = 0, facilitiesTotal = 0,
  commissionRate = DEFAULT_STAY_COMMISSION_RATE,
  serviceFeeRate = STAY_GUEST_SERVICE_FEE_RATE,
  depositPercent = DEFAULT_STAY_DEPOSIT_PERCENT,
  daysUntilCheckIn = null,
}) {
  const lodging = money(Number(nightlyRate) * Number(nights));
  const subtotal = money(lodging + Number(cleaningFee || 0) + Number(facilitiesTotal || 0));
  const serviceFee = Math.round(subtotal * Number(serviceFeeRate));
  const commission = Math.round(subtotal * Number(commissionRate));
  const total = money(subtotal + serviceFee);
  const platformFees = serviceFee + commission;

  const requested = isStayDepositPercent(depositPercent) ? Number(depositPercent) : DEFAULT_STAY_DEPOSIT_PERCENT;
  const shortNotice = requested < 100
    && daysUntilCheckIn !== null && daysUntilCheckIn !== undefined
    && Number(daysUntilCheckIn) < STAY_FULL_PAYMENT_WITHIN_DAYS;
  const percent = shortNotice ? 100 : requested;

  // Whole shillings, rounded up, and never less than OMARI's fees.
  let deposit = percent >= 100 ? total : Math.ceil((total * percent) / 100);
  deposit = Math.min(total, Math.max(deposit, platformFees));
  const balance = money(total - deposit);

  return {
    lodging,
    subtotal,
    serviceFee,
    serviceFeeRate: Number(serviceFeeRate),
    commission,
    commissionRate: Number(commissionRate),
    total,
    platformFees,
    hostEarnings: money(subtotal - commission),
    depositPercent: balance > 0 ? percent : 100,
    deposit,
    balance,
    shortNotice,
  };
}
