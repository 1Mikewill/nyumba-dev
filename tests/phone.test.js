import { describe, it, expect } from 'vitest';
import { normalizeKenyanPhone, isValidKenyanPhone } from '../server/phone.js';

describe('normalizeKenyanPhone', () => {
  it('swaps a leading 0 for the 254 country code', () => {
    expect(normalizeKenyanPhone('0712345678')).toBe('254712345678');
  });

  it('strips separators and a leading +', () => {
    expect(normalizeKenyanPhone('+254 712 345 678')).toBe('254712345678');
    expect(normalizeKenyanPhone('0712 345 678')).toBe('254712345678');
    expect(normalizeKenyanPhone('0712-345-678')).toBe('254712345678');
  });

  it('leaves an already-normalized number unchanged', () => {
    expect(normalizeKenyanPhone('254712345678')).toBe('254712345678');
  });

  it('adds the country code to a bare 9-digit mobile number', () => {
    expect(normalizeKenyanPhone('712345678')).toBe('254712345678');
    expect(normalizeKenyanPhone('112345678')).toBe('254112345678');
  });

  it('returns null for empty input', () => {
    expect(normalizeKenyanPhone('')).toBeNull();
    expect(normalizeKenyanPhone(null)).toBeNull();
    expect(normalizeKenyanPhone(undefined)).toBeNull();
  });

  it('does not silently fabricate a valid-looking number from garbage', () => {
    expect(normalizeKenyanPhone('asdf')).toBe('');
    expect(normalizeKenyanPhone('123')).toBe('123');
  });
});

describe('isValidKenyanPhone', () => {
  it.each([
    '0712345678',
    '0112345678',
    '+254712345678',
    '254712345678',
    '712345678',
    '0712 345 678',
  ])('accepts %s as a valid Kenyan mobile number', (phone) => {
    expect(isValidKenyanPhone(phone)).toBe(true);
  });

  it.each([
    'asdf',
    '123',
    '12345',
    '0812345678', // 08... is not a real Kenyan mobile prefix
    '',
    null,
    undefined,
    '25471234567', // one digit short
    '2547123456789', // one digit too many
  ])('rejects %s', (phone) => {
    expect(isValidKenyanPhone(phone)).toBe(false);
  });
});
