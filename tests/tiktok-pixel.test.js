import { describe, expect, it } from 'vitest';
import { cameFromTikTok, pixelAction } from '../src/js/tiktok-pixel.js';
import { signupRoleFromSearch } from '../src/js/routing.js';
import { PRIVACY_POLICY_TEXT } from '../shared/legal-content.js';

const visit = over => ({ pixelId: 'TEST', host: 'omariplatform.co.ke', search: '', choice: null, ...over });

describe('TikTok pixel', () => {
  it('recognises a visit from a TikTok ad', () => {
    expect(cameFromTikTok('?ttclid=abc')).toBe(true);
    expect(cameFromTikTok('?utm_source=tiktok&utm_medium=paid')).toBe(true);
    expect(cameFromTikTok('?utm_source=facebook')).toBe(false);
    expect(cameFromTikTok('')).toBe(false);
  });

  it('asks an ad visitor before loading anything, and asks nobody else', () => {
    expect(pixelAction(visit({ search: '?ttclid=abc' }))).toBe('ask');
    expect(pixelAction(visit())).toBe('nothing');
  });

  it('follows the saved answer, including on a later visit without the ad link', () => {
    expect(pixelAction(visit({ choice: 'yes' }))).toBe('load');
    expect(pixelAction(visit({ choice: 'no', search: '?ttclid=abc' }))).toBe('nothing');
  });

  it('does nothing off the live site or without an id', () => {
    expect(pixelAction(visit({ host: 'localhost', choice: 'yes' }))).toBe('nothing');
    expect(pixelAction(visit({ pixelId: '', choice: 'yes' }))).toBe('nothing');
  });

  it('is described in the privacy policy', () => {
    expect(PRIVACY_POLICY_TEXT).toContain('TikTok advertising cookie');
  });
});

describe('signup links for one kind of member', () => {
  it('accepts the five roles people can pick and nothing else', () => {
    for (const role of ['buyer', 'agent', 'landlord', 'provider', 'host']) expect(signupRoleFromSearch('?as=' + role)).toBe(role);
    expect(signupRoleFromSearch('?as=admin')).toBe(null);
    expect(signupRoleFromSearch('')).toBe(null);
  });
});
