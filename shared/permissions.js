// What an admin may do. The owner (the account matching OWNER_EMAIL) can do
// everything and is never listed here. Everyone else can do only what is
// ticked on their account (users.admin_permissions): no list means no access.
//
// Keys are "<area>.<what>". A "manage" key also allows the matching "view".
// Powers that decide where money goes or what people pay are not here at all:
// they are the owner's alone (see OWNER_ONLY below), so they can't be handed out.

export const PERMISSION_GROUPS = [
  { id: 'listings', label: 'Listings and properties', keys: [
    { key: 'listings.view', label: 'See listings, properties, inspections and video reports' },
    { key: 'listings.manage', label: 'Approve, unlist and change listings, properties and inspections' },
  ] },
  { id: 'verification', label: 'Verification', keys: [
    { key: 'verification.view', label: 'See licences, ID documents and provider checks' },
    { key: 'verification.manage', label: 'Approve or reject licences, IDs and provider checks' },
  ] },
  { id: 'services', label: 'Services', keys: [
    { key: 'services.view', label: 'See service items, disputes and reviews' },
    { key: 'services.manage', label: 'Approve service items and moderate reviews' },
  ] },
  { id: 'bookings', label: 'Bookings', keys: [
    { key: 'bookings.view', label: 'See bookings' },
    { key: 'bookings.manage', label: 'Cancel unpaid bookings' },
  ] },
  { id: 'users', label: 'Users', keys: [
    { key: 'users.view', label: 'See users (phone and email hidden)' },
    { key: 'users.manage', label: 'Suspend users and change their role (never an admin)' },
    { key: 'users.contact', label: 'Show phone and email, and export the user list' },
  ] },
  { id: 'money', label: 'Money', keys: [
    { key: 'money.view', label: 'See payments, ledger, commissions, payouts and billing (phone and email hidden)' },
    { key: 'money.receipts', label: 'Check, reject or assign landlords’ rent receipts' },
    { key: 'money.refunds', label: 'Cancel a paid booking and mark a refund as sent' },
    { key: 'money.disputes', label: 'Decide service disputes (settles a deposit)' },
    { key: 'money.prompts', label: 'Start or check a payment on someone’s record' },
    { key: 'money.payouts', label: 'Approve or reject payouts' },
  ] },
  { id: 'messages', label: 'Messages to users', keys: [
    { key: 'messages.use', label: 'See sent messages, and stop one that is going out' },
  ] },
  { id: 'ops', label: 'Ops board', keys: [
    { key: 'ops.use', label: 'Use the ops board' },
  ] },
];

export const ALL_ADMIN_PERMISSIONS = PERMISSION_GROUPS.flatMap(g => g.keys.map(k => k.key));

// Powers only the owner has, so nobody can tick them.
export const OWNER_ONLY = [
  'giving, changing or suspending admin access',
  'sending a message to many users',
  'choosing what each admin can do',
  'verifying a landlord’s Paybill or bank account',
  'changing prices, fees, commissions and the free period',
  'the audit log',
];

// Shortcuts that only tick boxes. Nothing stores a preset name, so changing a
// preset later never changes anyone's access.
export const PERMISSION_PRESETS = [
  { id: 'support', label: 'Support', keys: ['users.view', 'bookings.view', 'listings.view', 'services.view', 'messages.use'] },
  { id: 'verifier', label: 'Verifier', keys: ['verification.view', 'verification.manage', 'listings.view', 'services.view'] },
  { id: 'finance', label: 'Finance', keys: ['money.view', 'money.receipts', 'money.refunds', 'bookings.view', 'users.view'] },
];

// Only known keys, no repeats, in the registry's order.
export function cleanPermissions(input) {
  const wanted = new Set(Array.isArray(input) ? input.filter(k => typeof k === 'string') : []);
  return ALL_ADMIN_PERMISSIONS.filter(k => wanted.has(k));
}

// Does this list allow `key`? "manage" allows "view" of the same area.
export function listAllows(list, key) {
  if (!Array.isArray(list) || !key) return false;
  if (list.includes(key)) return true;
  if (key.endsWith('.view')) return list.includes(key.replace(/\.view$/, '.manage'));
  return false;
}

// Which admin sections (the dashboard's own ids) a list lets someone open.
// 'overview' is always allowed. The screen uses this to hide the rest.
export const SECTION_KEYS = {
  overview: null,
  listings: 'listings.view', properties: 'listings.view', videos: 'listings.view', inspections: 'listings.view',
  licences: 'verification.view', 'agent-ids': 'verification.view', verifications: 'verification.view', providers: 'verification.view',
  'service-items': 'services.view', 'service-reviews': 'services.view',
  bookings: 'bookings.view',
  avatars: 'users.view', users: 'users.view',
  mpesa: 'money.view', commissions: 'money.view', payouts: 'money.view', ledger: 'money.view', paybill: 'money.view', billing: 'money.view',
  broadcasts: 'messages.use',
  ops: 'ops.use',
  audit: 'owner',
};
