// What a service provider must have verified before their services can go
// live: an identity document (national ID or passport), and a trade document,
// either a trade/business permit or a certificate from an accredited
// institution relevant to the service (the certificate can stand in for the
// permit). Each "slot" holds one current submission; uploading again
// replaces it and sends it back for review.

export const PROVIDER_DOC_TYPES = {
  id_document: { slot: 'identity', label: 'National ID or passport' },
  business_permit: { slot: 'trade', label: 'Trade or business permit' },
  certification: { slot: 'trade', label: 'Certificate from an accredited institution' },
};
export const PROVIDER_DOC_SLOTS = ['identity', 'trade'];
export const PROVIDER_SLOT_LABEL = {
  identity: 'ID (national ID or passport)',
  trade: 'Trade permit, or a certificate from an accredited institution',
};

export function providerDocSlot(documentType) {
  return PROVIDER_DOC_TYPES[documentType]?.slot || 'identity';
}

// True when both slots have a verified document.
export function providerDocsComplete(rows) {
  const verified = new Set((rows || []).filter(r => r.status === 'verified').map(r => r.slot || providerDocSlot(r.document_type)));
  return PROVIDER_DOC_SLOTS.every(s => verified.has(s));
}

// What's still missing, as short phrases for messages.
export function providerDocsMissing(rows) {
  const bySlot = {};
  for (const r of rows || []) bySlot[r.slot || providerDocSlot(r.document_type)] = r;
  return PROVIDER_DOC_SLOTS.filter(s => bySlot[s]?.status !== 'verified').map(s => ({
    slot: s,
    state: !bySlot[s] ? 'missing' : bySlot[s].status,
    label: s === 'identity' ? 'a verified ID' : 'a verified trade permit or accredited certificate',
  }));
}
