import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import { checkPasswordStrength, passwordStrengthMessage, isPasswordBreached } from '../server/passwordStrength.js';

// A mocked fetch throughout -- these tests are about our own matching/
// timeout/fail-open logic, not Have I Been Pwned's live availability or its
// actual current breach corpus, same principle mpesa.test.js already uses
// for the real Safaricom API.
function stubFetchNotFound() {
  global.fetch = vi.fn(async () => ({ ok: true, text: async () => '' })); // "not found" by default
}
beforeEach(stubFetchNotFound);
// Explicitly reset to the safe default (not just vi.restoreAllMocks(), which
// only reverts vi.spyOn() spies -- global.fetch here is a plain reassignment,
// so a test that leaves it mocked to "breached" or "throws" would otherwise
// leak into whichever test file runs next).
afterEach(stubFetchNotFound);

describe('checkPasswordStrength', () => {
  it('rejects a password under the minimum length', async () => {
    const result = await checkPasswordStrength('Sh0rt!');
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('be at least 8 characters');
  });

  it('rejects a long password with only one character class', async () => {
    const result = await checkPasswordStrength('aaaaaaaaaaaa');
    expect(result.valid).toBe(false);
    expect(result.issues.some(i => i.includes('3 of'))).toBe(true);
  });

  it('rejects a long, mixed-class password that is on the local common-password list, without ever calling HIBP', async () => {
    const result = await checkPasswordStrength('P@ssw0rd');
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('not be a commonly used or previously breached password');
    expect(fetch).not.toHaveBeenCalled(); // the local list already caught it
  });

  it('rejects a password Have I Been Pwned reports as breached, even though it is not on the local list', async () => {
    const pw = 'Zx7Trooper!Quill2';
    const sha1 = crypto.createHash('sha1').update(pw, 'utf8').digest('hex').toUpperCase();
    const suffix = sha1.slice(5);
    global.fetch = vi.fn(async () => ({ ok: true, text: async () => `${suffix}:5\nAAAA1111BBBB2222CCCC3333DDDD4444EEEE:1` }));
    const result = await checkPasswordStrength(pw);
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('not be a commonly used or previously breached password');
  });

  it('accepts a long, mixed-class password that comes back not-found from the breach range', async () => {
    const result = await checkPasswordStrength('Zx7Trooper!Quill2');
    expect(result.valid).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('accepts a password with exactly 3 of the 4 classes (not all 4 required)', async () => {
    expect((await checkPasswordStrength('Vqmzt42Horizon')).valid).toBe(true);
  });

  it('treats empty/undefined input as invalid rather than throwing', async () => {
    expect((await checkPasswordStrength('')).valid).toBe(false);
    expect((await checkPasswordStrength(undefined)).valid).toBe(false);
  });

  it('never calls the breach check for a password that already fails length or character-class rules', async () => {
    await checkPasswordStrength('short');
    await checkPasswordStrength('aaaaaaaaaaaa');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('checkPasswordStrength -- own-identity check', () => {
  it('rejects a password containing the email\'s local part, even though it clears every other rule cleanly', async () => {
    const result = await checkPasswordStrength('Johndoe123!Zk9', { email: 'johndoe@gmail.com' });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('not contain your name, email, or phone number');
  });

  it('rejects a password containing a real word from the account holder\'s name', async () => {
    const result = await checkPasswordStrength('Wanjiru77!Xq', { name: 'Jane Wanjiru' });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('not contain your name, email, or phone number');
  });

  it('rejects a password containing the last 7 digits of the account holder\'s phone number', async () => {
    const result = await checkPasswordStrength('Xk9!Zq2345678', { phone: '0712345678' });
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('not contain your name, email, or phone number');
  });

  it('does not flag short name words like initials (under 3 characters)', async () => {
    const result = await checkPasswordStrength('Jo9!KqTrooper2', { name: 'Jo Li' });
    expect(result.valid).toBe(true);
  });

  it('accepts a genuinely unrelated password even with full identity info supplied', async () => {
    const result = await checkPasswordStrength('Xk9!ZqTrooper2', { name: 'Jane Wanjiru', email: 'jane@gmail.com', phone: '0712345678' });
    expect(result.valid).toBe(true);
  });

  it('is a pure no-op (no false positive, no crash) when identity info is omitted entirely', async () => {
    const result = await checkPasswordStrength('Xk9!ZqTrooper2');
    expect(result.valid).toBe(true);
  });
});

describe('isPasswordBreached', () => {
  it('sends only a 5-character SHA-1 prefix to Have I Been Pwned -- never the real password or its full hash', async () => {
    const spy = vi.fn(async () => ({ ok: true, text: async () => '' }));
    global.fetch = spy;
    await isPasswordBreached('whatever the real password actually is');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toMatch(/^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/);
  });

  it('fails open (resolves false, never throws) when the network request fails entirely', async () => {
    global.fetch = vi.fn(async () => { throw new Error('network down'); });
    await expect(isPasswordBreached('anything')).resolves.toBe(false);
  });

  it('fails open when Have I Been Pwned responds with a non-OK status', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 503, text: async () => '' }));
    await expect(isPasswordBreached('anything')).resolves.toBe(false);
  });
});

describe('passwordStrengthMessage', () => {
  it('returns an empty string for a valid password', async () => {
    expect(await passwordStrengthMessage('Zx7Trooper!Quill2')).toBe('');
  });

  it('returns a human-readable message listing what is missing', async () => {
    const msg = await passwordStrengthMessage('short');
    expect(msg).toMatch(/^Password must /);
    expect(msg).toMatch(/8 characters/);
  });
});
