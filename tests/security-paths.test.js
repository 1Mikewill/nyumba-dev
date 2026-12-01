import { describe, expect, it } from 'vitest';
import { isSensitivePath } from '../server/security-paths.js';

describe('isSensitivePath', () => {
  it('blocks dotfiles and dot-directories anywhere in the path', () => {
    expect(isSensitivePath('/.env')).toBe(true);
    expect(isSensitivePath('/.git/config')).toBe(true);
    expect(isSensitivePath('/some/deep/path/.hidden')).toBe(true);
  });

  it('blocks sensitive extensions regardless of case', () => {
    expect(isSensitivePath('/backup.sql')).toBe(true);
    expect(isSensitivePath('/dump.SQL')).toBe(true);
    expect(isSensitivePath('/site.zip')).toBe(true);
    expect(isSensitivePath('/old.env.bak')).toBe(true);
    expect(isSensitivePath('/server.key')).toBe(true);
    expect(isSensitivePath('/cert.pem')).toBe(true);
  });

  it('allows .well-known, with or without a trailing path', () => {
    expect(isSensitivePath('/.well-known')).toBe(false);
    expect(isSensitivePath('/.well-known/acme-challenge/token123')).toBe(false);
  });

  it('allows normal routes and real static assets', () => {
    expect(isSensitivePath('/properties')).toBe(false);
    expect(isSensitivePath('/api/listings')).toBe(false);
    expect(isSensitivePath('/assets/index-abc123.js')).toBe(false);
    expect(isSensitivePath('/favicon.ico')).toBe(false);
    expect(isSensitivePath('/robots.txt')).toBe(false);
  });
});
