// OMARI's cancellation policy for stays, shared by the server (what is
// refunded) and the browser (what the guest is told). Pure, with no imports.
//
// Owner's decision, 2026-12-25:
//   - A stay nobody has paid for is released after 30 minutes.
//   - A guest who cancels 7 days or more before check-in gets everything back
//     except OMARI's service fee; from 7 days to 48 hours, half; after that,
//     nothing.
//   - If the host or OMARI cancels, the guest gets everything back.
//   - What isn't refunded goes to the host, less OMARI's commission on it.
// Check-in counts as 2 pm Kenyan time on the check-in date.

export const UNPAID_STAY_HOLD_MINUTES = 30;
export const FULL_REFUND_DAYS = 7;
export const HALF_REFUND_HOURS = 48;
export const HALF_REFUND_PERCENT = 50;

export const STAY_CANCELLATION_SUMMARY =
  'Cancel 7 days or more before check-in and you get back everything except OMARI’s service fee. '
  + 'From 7 days to 48 hours before, you get back half. After that there is no refund. '
  + 'If the host cancels, you get everything back. Check-in counts as 2 pm.';

const HOUR = 60 * 60 * 1000;

// Kenya is UTC+3 all year.
export function checkInMoment(checkInYmd) {
  const m = /^\d{4}-\d{2}-\d{2}/.exec(String(checkInYmd ?? ''));
  return m ? new Date(`${m[0]}T14:00:00+03:00`) : null;
}

// Where a guest's cancellation stands at `now`: the share they get back, and
// whether the stay has already started (then it can't be cancelled here). A
// booking with no check-in date is treated as far away.
export function guestCancellationTier(checkInYmd, now = new Date()) {
  const start = checkInMoment(checkInYmd);
  if (!start) return { started: false, percent: 100, fullUntil: null, halfUntil: null };
  const left = start.getTime() - now.getTime();
  const percent = left >= FULL_REFUND_DAYS * 24 * HOUR ? 100 : left >= HALF_REFUND_HOURS * HOUR ? HALF_REFUND_PERCENT : 0;
  return {
    started: left <= 0,
    percent,
    fullUntil: new Date(start.getTime() - FULL_REFUND_DAYS * 24 * HOUR),
    halfUntil: new Date(start.getTime() - HALF_REFUND_HOURS * HOUR),
  };
}

// How money already paid through OMARI is divided when a stay is cancelled.
// The three parts always add up to `paid`.
export function splitCancelledStay({ paid, serviceFee = 0, commissionRate = 0, percent, byGuest }) {
  const total = Math.max(0, Number(paid) || 0);
  if (!byGuest) return { refund: total, host: 0, platform: 0 };
  const stayMoney = Math.max(0, total - (Number(serviceFee) || 0));
  const refund = Math.round((stayMoney * percent) / 100);
  const kept = stayMoney - refund;
  const host = Math.max(0, kept - Math.round(kept * (Number(commissionRate) || 0)));
  return { refund, host, platform: Math.round((total - refund - host) * 100) / 100 };
}
