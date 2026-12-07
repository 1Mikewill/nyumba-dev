// A tenant's permanent payment code, typed as the Paybill account number.
// Money follows this, so a code is only ever credited automatically when it
// points to exactly one current tenant; anything else waits for the landlord.

export const CODE_HOLD_DAYS = 30;
const MAX_KEY_LENGTH = 12;

// "b4", "B 4" and "B-4" are the same code.
export function rentCodeKey(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function cleanRentCode(value) {
  const code = String(value || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const key = rentCodeKey(code);
  if (!key || key.length > MAX_KEY_LENGTH || !/^[A-Z0-9 -]+$/.test(code)) {
    return { ok: false, error: `Use up to ${MAX_KEY_LENGTH} letters and numbers for the payment code, such as B4 or A-B4` };
  }
  // RP... is how a single month's rent is numbered (rentPayments.js).
  if (/^RP[0-9A-Z]+$/.test(key)) return { ok: false, error: 'Payment codes cannot start with RP' };
  return { ok: true, code, key };
}

export async function currentTenantUsingCode(dbOrTrx, landlordId, key, exceptTenantId = null) {
  const query = dbOrTrx('tenants').where({ landlord_id: landlordId, rent_code_key: key }).whereNot({ status: 'ended' });
  if (exceptTenantId) query.whereNot({ id: exceptTenantId });
  return query.first();
}

// The house number becomes the code when nobody else holds it. A clash is left
// blank for the landlord to settle, never silently renamed.
export async function suggestedRentCode(dbOrTrx, landlordId, unitLabel) {
  const cleaned = cleanRentCode(unitLabel);
  if (!cleaned.ok) return null;
  return await currentTenantUsingCode(dbOrTrx, landlordId, cleaned.key) ? null : cleaned;
}

// Remember that a code or house number stopped belonging to a tenant, so a
// late payment from them is not credited to whoever has it next.
export async function releaseRentCodes(dbOrTrx, tenant, values) {
  const keys = [...new Set(values.map(rentCodeKey).filter(Boolean))];
  if (!keys.length) return;
  await dbOrTrx('rent_code_releases').insert(keys.map(key => ({
    landlord_id: tenant.landlord_id, tenant_id: tenant.id, code_key: key,
  })));
}

// Returns { tenant } when the typed code safely identifies one person,
// otherwise { reason } for the review queue.
export async function findTenantForCode(dbOrTrx, landlordId, typed, paidAt) {
  const key = rentCodeKey(typed);
  if (!key) return { reason: 'no_exact_invoice_reference' };
  const current = await dbOrTrx('tenants')
    .where({ landlord_id: landlordId })
    .whereNot({ status: 'ended' })
    .select('id', 'rent_code_key', 'unit_label');
  const owner = current.find(tenant => tenant.rent_code_key === key);
  const claimants = current.filter(tenant => tenant.rent_code_key === key || rentCodeKey(tenant.unit_label) === key);
  if (claimants.length > 1) return { reason: 'shared_house_code' };
  if (!owner) return { reason: 'no_exact_invoice_reference' };

  const holdFrom = new Date(new Date(paidAt).getTime() - CODE_HOLD_DAYS * 24 * 60 * 60 * 1000);
  const recentlyReleased = await dbOrTrx('rent_code_releases')
    .where({ landlord_id: landlordId, code_key: key })
    .whereNot({ tenant_id: owner.id })
    .where('released_at', '>=', holdFrom)
    .first('id');
  return recentlyReleased ? { reason: 'recent_tenant_change' } : { tenant: owner };
}
