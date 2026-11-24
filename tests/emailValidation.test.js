import { describe, it, expect } from 'vitest';
import { isDisposableEmailDomain, hasValidMailDomain } from '../server/emailValidation.js';

describe('isDisposableEmailDomain', () => {
  it('flags a known disposable/temp-mail provider', () => {
    expect(isDisposableEmailDomain('someone@mailinator.com')).toBe(true);
    expect(isDisposableEmailDomain('someone@10minutemail.com')).toBe(true);
    expect(isDisposableEmailDomain('someone@guerrillamail.com')).toBe(true);
  });

  it('is case-insensitive on the domain', () => {
    expect(isDisposableEmailDomain('someone@MAILINATOR.COM')).toBe(true);
  });

  it('does not flag a real provider', () => {
    expect(isDisposableEmailDomain('someone@gmail.com')).toBe(false);
    expect(isDisposableEmailDomain('someone@example.com')).toBe(false);
  });

  it('does not flag a disposable domain appearing only as a subdomain of something else', () => {
    // Prevents a bypass shaped like "mailinator.com.evil.net" from matching
    // via a naive substring check -- must be the exact registered domain.
    expect(isDisposableEmailDomain('someone@mailinator.com.evil.net')).toBe(false);
  });
});

// These exercise real DNS resolution (no mocking -- same "test against real
// infrastructure" discipline this project already applies to Postgres and
// Safaricom's sandbox). Network-dependent, so kept to a small, fast set.
describe('hasValidMailDomain', () => {
  it('accepts a domain with real mail service', async () => {
    expect(await hasValidMailDomain('someone@gmail.com')).toBe(true);
  }, 10000);

  it('accepts the reserved example.com domain used throughout this test suite', async () => {
    expect(await hasValidMailDomain('someone@example.com')).toBe(true);
  }, 10000);

  it('rejects a domain that does not exist at all', async () => {
    expect(await hasValidMailDomain('someone@this-domain-does-not-exist-omari-test-9182.com')).toBe(false);
  }, 10000);

  it('rejects malformed input with no domain part', async () => {
    expect(await hasValidMailDomain('not-an-email')).toBe(false);
  });
});
