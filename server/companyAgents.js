// Agora Prasis Group's own agents (owner request 2026-12-15): "agents can
// withdraw their expected commission from our system ... for our company's
// agents with Agora Prasis Group emails; they see their expected income until
// approved by admin."
//
// So commission recorded in the Agent CRM means two different things:
//   * a company agent's deal is money OMARI owes them. It waits as expected
//     income ('pending') until an admin verifies it, which credits their
//     ledger balance, and they withdraw it like any other balance.
//   * an independent agent's deal is their own record of what their client
//     owes them. It is stored as 'tracked', never enters the admin queue and
//     can never be credited, because OMARI doesn't pay that commission.
//
// Who counts as a company agent: an agent whose account email is on a domain
// (or is an exact address) listed in COMPANY_AGENT_EMAIL_DOMAINS, comma
// separated. Signing up doesn't prove someone owns their email address, so an
// email alone never moves money: every commission still needs an admin to
// verify it before it can be withdrawn.
export const DEFAULT_COMPANY_AGENT_EMAIL_DOMAINS = 'agoraprasisgroup.com';

export function companyAgentEmailEntries(raw = process.env.COMPANY_AGENT_EMAIL_DOMAINS) {
  const source = raw === undefined || raw === null ? DEFAULT_COMPANY_AGENT_EMAIL_DOMAINS : String(raw);
  return source.split(',')
    .map(s => s.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
}

export function isCompanyEmail(email, entries = companyAgentEmailEntries()) {
  const address = String(email || '').trim().toLowerCase();
  const at = address.lastIndexOf('@');
  if (at < 1 || at === address.length - 1) return false;
  const domain = address.slice(at + 1);
  return entries.some(entry => (entry.includes('@') ? entry === address : entry === domain));
}

export function isCompanyAgent(user, entries = companyAgentEmailEntries()) {
  return user?.role === 'agent' && isCompanyEmail(user.email, entries);
}
