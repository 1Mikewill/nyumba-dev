import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { PRIVACY_POLICY_TEXT, TERMS_TEXT, legalContentToHtml } from '../shared/legal-content.js';

const { app } = await import('./helpers/app.js');

describe('public legal pages for Meta and anyone without JavaScript', () => {
  it('serves the privacy policy as plain HTML, with the Meta lead section', async () => {
    const res = await request(app).get('/privacy');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('<title>Privacy Policy | OMARI Platform</title>');
    expect(res.text).toContain('4A. Leads From Facebook, Instagram and WhatsApp');
    expect(res.text).toContain('data processor');
    expect(res.text).toContain('omariplatform@gmail.com');
    expect(res.text).not.toContain('<script');
  });

  it('serves the terms of service', async () => {
    const res = await request(app).get('/terms');
    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>Terms of Service | OMARI Platform</title>');
    expect(res.text).toContain('Agora Prasis Group Limited');
  });

  it('serves data deletion instructions Meta can link to', async () => {
    const res = await request(app).get('/data-deletion');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Delete my lead data');
    expect(res.text).toContain('within 30 days');
    expect(res.text).toContain('<a href="/privacy">Privacy Policy</a>');
  });

  it('the in-app pop-ups and the pages render the same text', () => {
    expect(legalContentToHtml(PRIVACY_POLICY_TEXT)).toContain('4A. Leads From Facebook');
    expect(legalContentToHtml(TERMS_TEXT)).toContain('Terms');
  });
});

describe('no unfilled placeholders on the public pages', () => {
  it('has no [bracketed] blanks left', () => {
    for (const text of [PRIVACY_POLICY_TEXT, TERMS_TEXT]) expect(text).not.toMatch(/\[[^\]]*\]/);
    expect(TERMS_TEXT).toContain('Fees are exclusive of VAT');
  });
});
