import crypto from 'crypto';

export const MIN_PASSWORD_LENGTH = 8;

// A small, curated set of the passwords real people actually use most often
// (annual breach-analysis "most common passwords" lists agree on most of
// these) -- kept as an instant, zero-network first check (every registration
// pays its cost, so it stays cheap) and as a fallback if the real breach
// check below can't be reached, not because it's comprehensive on its own.
const COMMON_WEAK_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyui', 'letmein1', 'welcome1', 'admin123', 'iloveyou1',
  'sunshine1', 'princess1', 'football1', 'monkey123', 'dragon123', 'master123',
  'abc123456', '123123123', 'passw0rd', 'p@ssw0rd', 'trustno1', 'baseball1',
  'superman1', 'starwars1', '11111111', '00000000', 'changeme1', 'default1',
]);

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const t = setTimeout(() => reject(Object.assign(new Error('Pwned Passwords lookup timed out'), { code: 'ETIMEOUT' })), ms);
      t.unref?.();
    }),
  ]);
}

const HIBP_TIMEOUT_MS = 3000;

// Have I Been Pwned's real breach database (800M+ real passwords seen in
// actual leaks) via the Pwned Passwords k-anonymity API -- the password
// itself, and even its full hash, never leave this server: only the first 5
// hex characters of its SHA-1 hash are sent, HIBP returns every suffix that
// shares that prefix (typically several hundred), and the match happens
// locally against that list. Free, no API key, no rate limit for this
// volume. Fails OPEN on any network trouble (timeout, DNS, HIBP itself
// down) -- the same principle hasValidMailDomain uses in emailValidation.js
// -- so a hiccup reaching a third-party service never blocks a real signup;
// COMMON_WEAK_PASSWORDS above still catches the most obvious cases even then.
export async function isPasswordBreached(password) {
  try {
    const sha1 = crypto.createHash('sha1').update(password || '', 'utf8').digest('hex').toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    const res = await withTimeout(
      fetch(`https://api.pwnedpasswords.com/range/${prefix}`, { headers: { 'Add-Padding': 'true' } }),
      HIBP_TIMEOUT_MS
    );
    if (!res.ok) return false;
    const body = await res.text();
    return body.split('\n').some(line => line.split(':')[0] === suffix);
  } catch (err) {
    return false; // fail open -- see comment above
  }
}

// Requires the minimum length and a mix of letters and numbers. Simplified
// by the owner on 2026-12-16, after a sign-up campaign brought 400+ visitors
// and no sign-ups: the old rule (3 of lowercase, uppercase, numbers,
// symbols, and no part of the person's name, email or phone) turned people
// away. The common-password list and the breach check still apply, since
// they reject only passwords attackers already try first.
// Async because of the breach check. userInfo is still accepted from both
// callers in server/routes/auth.js but no longer used, since the
// name/email/phone check was dropped with the simplification above.
export async function checkPasswordStrength(password, userInfo = null) { // eslint-disable-line no-unused-vars
  const pw = password || '';
  const issues = [];
  const lengthOk = pw.length >= MIN_PASSWORD_LENGTH;
  if (!lengthOk) issues.push(`be at least ${MIN_PASSWORD_LENGTH} characters`);
  const classesOk = /[A-Za-z]/.test(pw) && /[0-9]/.test(pw);
  if (!classesOk) issues.push('include both letters and numbers');
  // Only worth asking HIBP once the password would otherwise be valid --
  // one that already fails on length or character classes is rejected
  // regardless, so there's no reason to spend a network round trip on it.
  const commonlyUsed = COMMON_WEAK_PASSWORDS.has(pw.toLowerCase()) || (lengthOk && classesOk && await isPasswordBreached(pw));
  if (commonlyUsed) issues.push('not be a commonly used or previously breached password');
  return { valid: issues.length === 0, issues };
}

export async function passwordStrengthMessage(password, userInfo = null) {
  const { issues } = await checkPasswordStrength(password, userInfo);
  return issues.length ? `Password must ${issues.join(', and ')}.` : '';
}
