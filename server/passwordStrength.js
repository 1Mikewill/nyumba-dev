export const MIN_PASSWORD_LENGTH = 8;

// A small, curated set of the passwords real people actually use most often
// (annual breach-analysis "most common passwords" lists agree on most of
// these) -- not exhaustive, paired with the character-class requirement
// below rather than relied on alone, same layered approach as the
// disposable-email domain list in emailValidation.js.
const COMMON_WEAK_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyui', 'letmein1', 'welcome1', 'admin123', 'iloveyou1',
  'sunshine1', 'princess1', 'football1', 'monkey123', 'dragon123', 'master123',
  'abc123456', '123123123', 'passw0rd', 'p@ssw0rd', 'trustno1', 'baseball1',
  'superman1', 'starwars1', '11111111', '00000000', 'changeme1', 'default1',
]);

// Requires the minimum length AND at least 3 of the 4 common character
// classes -- a deliberate middle ground: not "must include every class",
// which mostly just teaches people a predictable substitution pattern like
// "Password1!"; not "just length", which "aaaaaaaa" would still pass.
export function checkPasswordStrength(password) {
  const pw = password || '';
  const issues = [];
  if (pw.length < MIN_PASSWORD_LENGTH) issues.push(`be at least ${MIN_PASSWORD_LENGTH} characters`);
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(re => re.test(pw)).length;
  if (classes < 3) issues.push('include at least 3 of: lowercase letters, uppercase letters, numbers, symbols');
  if (COMMON_WEAK_PASSWORDS.has(pw.toLowerCase())) issues.push('not be a commonly used password');
  return { valid: issues.length === 0, issues };
}

export function passwordStrengthMessage(password) {
  const { issues } = checkPasswordStrength(password);
  return issues.length ? `Password must ${issues.join(', and ')}.` : '';
}
