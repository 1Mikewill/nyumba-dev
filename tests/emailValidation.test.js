import { afterEach, describe, it, expect, vi } from 'vitest';
import dns from 'dns';
import { isDisposableEmailDomain, hasValidMailDomain } from '../server/emailValidation.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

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

describe('hasValidMailDomain', () => {
  it('accepts a domain with a confirmed MX record', async () => {
    vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([{ exchange: 'mail.example.test', priority: 10 }]);
    expect(await hasValidMailDomain('someone@example.test')).toBe(true);
  }, 10000);

  it('accepts a domain with an address record when it has no MX record', async () => {
    vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([]);
    vi.spyOn(dns.promises, 'lookup').mockResolvedValue({ address: '192.0.2.1', family: 4 });
    expect(await hasValidMailDomain('someone@example.test')).toBe(true);
  }, 10000);

  it('rejects a domain confirmed not to exist', async () => {
    const nxdomain = () => Promise.reject(Object.assign(new Error('not found'), { code: 'ENOTFOUND' }));
    vi.spyOn(dns.promises, 'resolveMx').mockImplementation(nxdomain);
    expect(await hasValidMailDomain('someone@missing.example.test')).toBe(false);
  }, 10000);

  it('rejects a domain with no MX or address records', async () => {
    vi.spyOn(dns.promises, 'resolveMx')
      .mockRejectedValue(Object.assign(new Error('no data'), { code: 'ENODATA' }));
    vi.spyOn(dns.promises, 'lookup')
      .mockRejectedValue(Object.assign(new Error('not found'), { code: 'ENOTFOUND' }));
    expect(await hasValidMailDomain('someone@no-mail.example.test')).toBe(false);
  }, 10000);

  it('surfaces temporary MX resolver failures so callers can retry', async () => {
    vi.spyOn(dns.promises, 'resolveMx')
      .mockRejectedValue(Object.assign(new Error('resolver unavailable'), { code: 'ECONNREFUSED' }));
    await expect(hasValidMailDomain('someone@example.test'))
      .rejects.toMatchObject({ code: 'EMAIL_DOMAIN_VERIFICATION_UNAVAILABLE' });
  });

  it('surfaces temporary address lookup failures so callers can retry', async () => {
    vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([]);
    vi.spyOn(dns.promises, 'lookup')
      .mockRejectedValue(Object.assign(new Error('resolver timed out'), { code: 'ETIMEOUT' }));
    await expect(hasValidMailDomain('someone@example.test'))
      .rejects.toMatchObject({ code: 'EMAIL_DOMAIN_VERIFICATION_UNAVAILABLE' });
  }, 10000);

  it('rejects malformed input with no domain part', async () => {
    expect(await hasValidMailDomain('not-an-email')).toBe(false);
  });

  it('uses deterministic example.com fixtures only in the Playwright test backend', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('EMAIL_DOMAIN_DNS_MODE', 'playwright');
    const resolveMx = vi.spyOn(dns.promises, 'resolveMx');
    const lookup = vi.spyOn(dns.promises, 'lookup');

    expect(await hasValidMailDomain('someone@example.com')).toBe(true);
    expect(await hasValidMailDomain('someone@sub.example.com')).toBe(true);
    expect(await hasValidMailDomain('someone@not-a-real-domain.test')).toBe(false);
    expect(resolveMx).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });
});
