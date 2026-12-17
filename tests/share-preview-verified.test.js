import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { listingMeta } from '../server/seo.js';
import { listingCheckLine, previewStampTransform, isVerifiedListing } from '../shared/share-photos.js';

// 2026-12-17: a shared listing names its OMARI number, says "Verified on
// OMARI" only for an ownership-verified listing, and tells people where to
// check it and to pay only through OMARI, so a copied repost is easy to catch.
const CLOUD = 'https://res.cloudinary.com/omari/image/upload';
const row = {
  id: 42, title: 'Garden Flat', type: 'rent', town: 'Kilimani', county: 'Nairobi', price: 85000,
  bedrooms: 2, description: 'Quiet flat near Yaya.', cover_photo: `${CLOUD}/v1/a.jpg`, photos: [],
};

describe('the link preview', () => {
  it('carries the listing number and where to check it', () => {
    const meta = listingMeta(row, '/listing/42');
    expect(meta.title).toBe('Garden Flat - OMARI #42');
    expect(meta.desc).toBe('For rent in Kilimani, Nairobi · KES 85,000/mo. 2 bed. Quiet flat near Yaya. OMARI listing #42. Check it at https://omariplatform.co.ke/listing/42 and pay only through OMARI.');
  });

  it('says Verified only when the listing is verified', () => {
    expect(listingMeta({ ...row, verified: true }, '/listing/42').title).toBe('Garden Flat - OMARI #42 · Verified');
    expect(listingMeta({ ...row, verification_tier: 'pending' }, '/listing/42').desc).not.toContain('Verified');
  });

  it('keeps the check line even when the description is long', () => {
    const meta = listingMeta({ ...row, description: 'x'.repeat(500) }, '/listing/42');
    expect(meta.desc.length).toBeLessThanOrEqual(280);
    expect(meta.desc.endsWith('and pay only through OMARI.')).toBe(true);
  });

  it('stamps the preview photo with the listing number', () => {
    const [img] = listingMeta({ ...row, verified: true }, '/listing/42').images;
    expect(img).toBe(`${CLOUD}/c_fill,w_1200,h_630,q_auto,f_jpg/l_text:Arial_38_bold:OMARI%20%2342%20%C2%B7%20Verified,co_rgb:FFFFFF,b_rgb:0D0D0D,g_south_west,x_28,y_28/v1/a.jpg`);
    expect(previewStampTransform({ id: 'abc' })).toBe('');
  });
});

describe('the shared text', () => {
  it('every real-listing share style and the SMS carry the check line', () => {
    const ui = fs.readFileSync(new URL('../src/js/ui-utility.js', import.meta.url), 'utf8');
    const realCopy = ui.slice(ui.indexOf('var REAL_AD_COPY={'), ui.indexOf('export function openShareModal'));
    expect((realCopy.match(/listingCheckLine\(row\)/g) || []).length).toBe(3);
    expect(ui).toContain("listingCheckLine(real)");
    expect(listingCheckLine({ id: 7, verified: true })).toBe('OMARI listing #7 · Verified on OMARI. Check it at https://omariplatform.co.ke/listing/7 and pay only through OMARI.');
    expect(isVerifiedListing({ verification_tier: 'verified' })).toBe(true);
    expect(isVerifiedListing({ verified: false })).toBe(false);
  });
});
