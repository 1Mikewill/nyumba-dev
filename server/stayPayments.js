// Server-side helpers for paying for a stay in two parts: a deposit when the
// guest books, and the balance at check-in. Pricing itself lives in
// shared/stay-pricing.js so the booking modal shows exactly what's charged.
import {
  DEFAULT_STAY_DEPOSIT_PERCENT, isStayDepositPercent,
} from '../shared/stay-pricing.js';

// The host's current deposit setting, or the default (full payment) when they
// have never changed it.
export async function hostDepositPercent(conn, hostId) {
  if (!hostId) return DEFAULT_STAY_DEPOSIT_PERCENT;
  const row = await conn('host_booking_settings').where({ host_id: hostId }).first('deposit_percent');
  return row && isStayDepositPercent(row.deposit_percent) ? Number(row.deposit_percent) : DEFAULT_STAY_DEPOSIT_PERCENT;
}

export async function setHostDepositPercent(conn, hostId, depositPercent) {
  await conn('host_booking_settings')
    .insert({ host_id: hostId, deposit_percent: depositPercent })
    .onConflict('host_id')
    .merge({ deposit_percent: depositPercent, updated_at: new Date() });
}

// A stay booking made with a deposit has a balance; one paid in full up
// front, or made before deposits existed, has none.
export function hasBalance(booking) {
  return Number(booking?.balance_amount) > 0 && booking?.balance_status && booking.balance_status !== 'none';
}
