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

// Catches "johndoe123" when the account's own email is johndoe@gmail.com --
// a password that sails through the character-class and breach checks above
// (it's not on any common-password list) but is still trivially guessable by
// anyone who already knows the account holder's name, email, or phone,
// which an attacker targeting one specific person usually does. Checked
// against each real word of the name (skipping short filler words/initials),
// the email's local part (before the @), and the last 7 digits of the phone
// number (long enough to be meaningful regardless of a 0 vs 254 prefix).
function containsOwnIdentity(password, userInfo) {
  if (!userInfo) return false;
  const pw = (password || '').toLowerCase();

  const pieces = [];
  if (userInfo.name) {
    String(userInfo.name).split(/\s+/).forEach(word => {
      if (word.length >= 3) pieces.push(word.toLowerCase());
    });
  }
  if (userInfo.email) {
    const local = String(userInfo.email).split('@')[0];
    if (local.length >= 3) pieces.push(local.toLowerCase());
  }
  if (pieces.some(p => pw.includes(p))) return true;

  if (userInfo.phone) {
    const meaningful = String(userInfo.phone).replace(/\D/g, '').slice(-7);
    if (meaningful.length === 7 && pw.replace(/\D/g, '').includes(meaningful)) return true;
  }
  return false;
}

// Requires the minimum length AND at least 3 of the 4 common character
// classes -- a deliberate middle ground: not "must include every class",
// which mostly just teaches people a predictable substitution pattern like
// "Password1!"; not "just length", which "aaaaaaaa" would still pass.
// Async now that a real breach check is layered in alongside the instant,
// local checks -- both callers in server/routes/auth.js already await it.
// userInfo ({name, email, phone}, all optional) is only available once the
// account it belongs to is known -- registration has it immediately from the
// request body; reset-password only after resolving the reset token to a
// real user, so that lookup now happens before this call, not after.
export async function checkPasswordStrength(password, userInfo = null) {
  const pw = password || '';
  const issues = [];
  const lengthOk = pw.length >= MIN_PASSWORD_LENGTH;
  if (!lengthOk) issues.push(`be at least ${MIN_PASSWORD_LENGTH} characters`);
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(re => re.test(pw)).length;
  const classesOk = classes >= 3;
  if (!classesOk) issues.push('include at least 3 of: lowercase letters, uppercase letters, numbers, symbols');
  // Only worth asking HIBP once the password would otherwise be valid --
  // one that already fails on length or character classes is rejected
  // regardless, so there's no reason to spend a network round trip on it.
  const commonlyUsed = COMMON_WEAK_PASSWORDS.has(pw.toLowerCase()) || (lengthOk && classesOk && await isPasswordBreached(pw));
  if (commonlyUsed) issues.push('not be a commonly used or previously breached password');
  if (containsOwnIdentity(pw, userInfo)) issues.push('not contain your name, email, or phone number');
  return { valid: issues.length === 0, issues };
}

export async function passwordStrengthMessage(password, userInfo = null) {
  const { issues } = await checkPasswordStrength(password, userInfo);
  return issues.length ? `Password must ${issues.join(', and ')}.` : '';
}
