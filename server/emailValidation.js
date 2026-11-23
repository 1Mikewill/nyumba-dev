import dns from 'dns';

// A person can type a disposable address faster than any list can be kept
// exhaustive, so this covers the handful of temp-mail providers seen most
// often in real signup abuse -- paired with the domain-existence check
// below (which catches typos and made-up domains) rather than relying on
// this list alone to define "credible".
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', '10minutemail.com', 'guerrillamail.com', 'guerrillamail.info',
  'guerrillamail.biz', 'tempmail.com', 'temp-mail.org', 'throwawaymail.com',
  'yopmail.com', 'trashmail.com', 'getnada.com', 'maildrop.cc', 'sharklasers.com',
  'dispostable.com', 'fakeinbox.com', 'mintemail.com', 'mytemp.email', 'moakt.com',
  'emailondeck.com', 'tempinbox.com', 'spamgourmet.com', 'mailnesia.com',
  'mailcatch.com', '33mail.com', 'anonbox.net', 'burnermail.io', 'inboxbear.com',
  'mail-temporaire.fr', 'tempmailo.com', 'crazymailing.com', 'discard.email',
  'mohmal.com', 'tempr.email', 'luxusmail.org', 'wegwerfmail.de', 'einrot.com',
]);

export function isDisposableEmailDomain(email) {
  const domain = String(email).split('@')[1]?.toLowerCase().trim();
  return !!domain && DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('DNS lookup timed out'), { code: 'ETIMEOUT' })), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

const DNS_TIMEOUT_MS = 3000;

export class EmailDomainVerificationUnavailableError extends Error {
  constructor(cause) {
    super('Email domain verification is temporarily unavailable', { cause });
    this.name = 'EmailDomainVerificationUnavailableError';
    this.code = 'EMAIL_DOMAIN_VERIFICATION_UNAVAILABLE';
  }
}

// Confirms the email's domain can actually receive mail -- catches typos
// (gmial.com) and made-up domains without ever sending anything.
//
// A confirmed MX record or an address record (the RFC-permitted implicit MX
// fallback when no MX exists) is accepted. A definite missing-domain result
// is rejected. Temporary resolver failures are surfaced separately so auth
// routes can ask the caller to retry rather than accepting an unchecked
// address or mislabeling a real domain as invalid.
//
// This is a deliberate fail-closed choice, not an oversight: an earlier
// version of this function failed open on any resolver hiccup specifically
// so a DNS blip could never block a legitimate signup or password reset.
// That trade-off was reconsidered and reversed on 2026-11-23 -- kept
// fail-closed even knowing the real cost (a user on a flaky network or
// restrictive proxy, which is common in OMARI's own market, can be blocked
// from registering or resetting a password by a transient resolver issue
// that has nothing to do with their email being real). Revisit deliberately
// if that cost turns out to matter in practice, not by flipping this back
// without re-reading this comment.
export async function hasValidMailDomain(email) {
  const domain = String(email).split('@')[1];
  if (!domain) return false;
  if (process.env.NODE_ENV === 'test' && process.env.EMAIL_DOMAIN_DNS_MODE === 'playwright') {
    return domain === 'example.com' || domain.endsWith('.example.com');
  }

  try {
    const mx = await withTimeout(dns.promises.resolveMx(domain), DNS_TIMEOUT_MS);
    if (mx && mx.length > 0) return true;
  } catch (err) {
    if (err.code === 'ENOTFOUND') return false;
    if (err.code !== 'ENODATA') throw new EmailDomainVerificationUnavailableError(err);
    // ENODATA means the domain exists but has no MX record. Check for an
    // address record, which can serve as its implicit MX.
  }
  return hasAnyAddressRecord(domain);
}

async function hasAnyAddressRecord(domain) {
  try {
    await withTimeout(dns.promises.lookup(domain), DNS_TIMEOUT_MS);
    return true;
  } catch (err) {
    if (err.code === 'ENOTFOUND' || err.code === 'ENODATA') return false;
    throw new EmailDomainVerificationUnavailableError(err);
  }
}
