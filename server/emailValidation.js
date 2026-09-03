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
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const t = setTimeout(() => reject(Object.assign(new Error('DNS lookup timed out'), { code: 'ETIMEOUT' })), ms);
      t.unref?.();
    }),
  ]);
}

const DNS_TIMEOUT_MS = 3000;

// Confirms the email's domain can actually receive mail -- catches typos
// (gmial.com) and made-up domains without ever sending anything.
//
// Prefers the precise signal (a real MX record) where the network allows a
// direct resolver query, but that query needs raw outbound access to a
// nameserver, which not every network path allows (a restrictive proxy/
// firewall can refuse it outright, `err.code === 'ECONNREFUSED'`, even
// though ordinary HTTPS traffic -- and therefore dns.lookup()'s OS-level
// getaddrinfo resolution, which is what fetch/axios/https already rely on
// -- works fine). In that case, fall back to confirming the domain merely
// exists at all via dns.lookup() -- weaker (a domain with a website but no
// mail server would pass), but still catches the overwhelming majority of
// non-credible signups: typos and outright made-up domains.
//
// Only a *definite* "no such domain" (ENOTFOUND/ENODATA, from whichever
// check actually ran) rejects. Anything else -- a timeout, a resolver
// refusing the query itself -- fails OPEN, so a hiccup in our own network
// path never blocks a legitimate signup.
export async function hasValidMailDomain(email) {
  const domain = String(email).split('@')[1];
  if (!domain) return false;

  try {
    const mx = await withTimeout(dns.promises.resolveMx(domain), DNS_TIMEOUT_MS);
    if (mx && mx.length > 0) return true;
    // Resolved cleanly but genuinely has zero MX records -- RFC 5321 still
    // allows mail direct to the domain's own address, so don't reject yet.
  } catch (err) {
    if (err.code !== 'ENOTFOUND' && err.code !== 'ENODATA') {
      // Couldn't even ask the question (query refused/blocked, timed out) --
      // fall through to the OS-level existence check rather than guessing.
      return hasAnyAddressRecord(domain);
    }
    // Definite "no MX for this domain" -- still check for a bare address record.
  }
  return hasAnyAddressRecord(domain);
}

async function hasAnyAddressRecord(domain) {
  try {
    await withTimeout(dns.promises.lookup(domain), DNS_TIMEOUT_MS);
    return true;
  } catch (err) {
    if (err.code === 'ENOTFOUND') return false; // definite: this domain does not exist
    return true; // anything else (timeout, resolver error) -- fail open
  }
}
