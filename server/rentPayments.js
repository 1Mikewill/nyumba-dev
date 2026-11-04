import { db } from './db.js';

export async function addRentBalances(rows, dbOrTrx = db) {
  if (!rows.length) return [];
  const ids = rows.map(row => row.id);
  const totals = await dbOrTrx('landlord_receipt_allocations')
    .whereIn('rent_payment_id', ids)
    .groupBy('rent_payment_id')
    .select('rent_payment_id')
    .sum('amount as allocated_amount');
  const allocatedByInvoice = new Map(totals.map(row => [
    Number(row.rent_payment_id),
    Number(row.allocated_amount),
  ]));

  return rows.map(row => {
    const allocated = allocatedByInvoice.get(Number(row.id)) || 0;
    const hasAllocations = allocated > 0;
    const amount = Number(row.amount);
    const remaining = hasAllocations
      ? Math.max(0, amount - allocated)
      : row.status === 'paid' ? 0 : amount;
    const displayStatus = remaining <= 0
      ? 'paid'
      : hasAllocations ? 'partial' : row.status;
    const recognizedIncome = hasAllocations ? allocated : row.status === 'paid' ? amount : 0;
    return {
      ...row,
      allocated_amount: allocated,
      remaining_balance: remaining,
      display_status: displayStatus,
      recognized_income: recognizedIncome,
    };
  });
}

export function normalizeRentReference(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

export function rentPaymentReference(id) {
  return `RP${Number(id).toString(36).toUpperCase()}`;
}
