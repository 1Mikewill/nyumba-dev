// Plain-language wording for the landlord's Paybill screen. Pure functions, so
// every server status has a tested, readable label.

export function paybillStatus(account) {
  if (!account) {
    return { label: 'Not connected', tone: 'low', showSetup: true, canRetry: false,
      detail: 'Connect your Paybill so OMARI can record rent as tenants pay it.' };
  }
  const registration = account.registration_status;
  if (registration === 'registered') {
    return account.verification_state === 'verified'
      ? { label: 'Working', tone: 'high', showSetup: false, canRetry: false,
        detail: 'Payments to this Paybill show up below.' }
      : { label: 'Waiting for OMARI to check', tone: 'mid', showSetup: false, canRetry: false,
        detail: 'Your Paybill is connected. There is nothing for you to do while we check it.' };
  }
  if (registration === 'manual_required') {
    return { label: 'One step needed from you', tone: 'mid', showSetup: true, canRetry: true,
      detail: 'Safaricom already has older web addresses saved for this Paybill. On the Daraja portal, open Self Services, then URL Management, remove them, and press Try again.' };
  }
  if (registration === 'failed') {
    return { label: 'Connection did not work', tone: 'low', showSetup: true, canRetry: true,
      detail: 'Check the three details below and try again. For your safety, saved keys are never shown again.' };
  }
  if (registration === 'reconnect_requested') {
    return { label: 'Please reconnect', tone: 'mid', showSetup: true, canRetry: true,
      detail: 'Your Paybill needs to be connected again.' };
  }
  return { label: 'Not finished', tone: 'mid', showSetup: true, canRetry: false,
    detail: 'Enter the three details below to finish connecting.' };
}

const REASONS = {
  awaiting_admin_verification: 'OMARI is checking this payment.',
  admin_verified_pending_reconciliation: 'Checked. Choose which rent it pays.',
  no_exact_invoice_reference: 'The code typed does not match any rent. Choose which rent it pays.',
  shared_house_code: 'More than one tenant could mean this code. Choose who paid, then give them different codes.',
  recent_tenant_change: 'This code changed hands in the last 30 days. Choose who paid.',
  no_unpaid_rent: 'This tenant owes nothing right now. Match it once the next rent is added.',
  ambiguous_reference: 'The code typed matches more than one rent. Choose which rent it pays.',
  excess_unallocated_balance: 'They paid more than that rent. Choose where the rest goes.',
  conflicting_duplicate_receipt: 'We received two different versions of this payment, so OMARI is checking it.',
  admin_rejected: 'This payment did not match your statement and was not counted.',
};

export function paymentReason(receipt) {
  return REASONS[receipt.review_reason] || 'This payment needs a look.';
}

export function paymentStatus(receipt) {
  const left = Number(receipt.unallocated_amount || 0);
  if (receipt.status === 'rejected') return { label: 'Not counted', tone: 'low' };
  if (receipt.verification_state !== 'verified') return { label: 'Being checked', tone: 'mid' };
  if (receipt.status === 'allocated') return { label: 'Matched to rent', tone: 'high' };
  if (receipt.status === 'partially_allocated') {
    return { label: 'KES ' + left.toLocaleString() + ' still to match', tone: 'mid' };
  }
  return { label: 'Needs matching', tone: 'mid' };
}
