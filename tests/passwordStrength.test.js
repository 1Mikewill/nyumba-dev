import { describe, it, expect } from 'vitest';
import { checkPasswordStrength, passwordStrengthMessage } from '../server/passwordStrength.js';

describe('checkPasswordStrength', () => {
  it('rejects a password under the minimum length', () => {
    const result = checkPasswordStrength('Sh0rt!');
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('be at least 8 characters');
  });

  it('rejects a long password with only one character class', () => {
    const result = checkPasswordStrength('aaaaaaaaaaaa');
    expect(result.valid).toBe(false);
    expect(result.issues.some(i => i.includes('3 of'))).toBe(true);
  });

  it('rejects a long, mixed-class password that is still a commonly used one', () => {
    const result = checkPasswordStrength('P@ssw0rd');
    expect(result.valid).toBe(false);
    expect(result.issues).toContain('not be a commonly used password');
  });

  it('accepts a real password meeting length and at least 3 character classes', () => {
    expect(checkPasswordStrength('Nairobi1').valid).toBe(true);
    expect(checkPasswordStrength('Passw0rd123!').valid).toBe(true);
  });

  it('rejects "Passw0rd" specifically -- a common leetspeak substitution pattern, not just a length pass', () => {
    expect(checkPasswordStrength('Passw0rd').valid).toBe(false);
  });

  it('accepts a password with exactly 3 of the 4 classes (not all 4 required)', () => {
    // lowercase + uppercase + digits, no symbol
    expect(checkPasswordStrength('Correcthorse9').valid).toBe(true);
  });

  it('treats empty/undefined input as invalid rather than throwing', () => {
    expect(checkPasswordStrength('').valid).toBe(false);
    expect(checkPasswordStrength(undefined).valid).toBe(false);
  });
});

describe('passwordStrengthMessage', () => {
  it('returns an empty string for a valid password', () => {
    expect(passwordStrengthMessage('Passw0rd123!')).toBe('');
  });

  it('returns a human-readable message listing what is missing', () => {
    const msg = passwordStrengthMessage('short');
    expect(msg).toMatch(/^Password must /);
    expect(msg).toMatch(/8 characters/);
  });
});
