import { describe, it, expect } from 'vitest';
import { cardImageUrl, providerPhotosByCategory, shuffled } from '../src/js/home-card-photos.js';

describe('cardImageUrl', () => {
  it('asks Cloudinary for a card-sized crop of a full-size upload', () => {
    expect(cardImageUrl('https://res.cloudinary.com/omari/image/upload/v1712345678/omari/listings/12/abc.jpg'))
      .toBe('https://res.cloudinary.com/omari/image/upload/c_fill,g_auto,w_600,h_300,q_auto,f_auto/v1712345678/omari/listings/12/abc.jpg');
  });

  it('leaves a Cloudinary URL that already has a transformation alone', () => {
    const url = 'https://res.cloudinary.com/omari/image/upload/w_400,c_scale/v1/omari/x.jpg';
    expect(cardImageUrl(url)).toBe(url);
  });

  it('passes non-Cloudinary and same-origin URLs through unchanged', () => {
    expect(cardImageUrl('https://img.example/a.jpg')).toBe('https://img.example/a.jpg');
    expect(cardImageUrl('/category-land.jpg')).toBe('/category-land.jpg');
  });

  it('returns nothing for unsafe URLs', () => {
    expect(cardImageUrl('javascript:alert(1)')).toBe('');
    expect(cardImageUrl('//evil.example/x.jpg')).toBe('');
    expect(cardImageUrl(null)).toBe('');
  });
});

describe('providerPhotosByCategory', () => {
  it('groups photos into the homepage service categories through the shared skill list', () => {
    const out = providerPhotosByCategory([
      { skills: ['plumbing'], photos: ['https://img.example/p1.jpg'] },
      { skills: ['cleaning', 'painting'], photos: ['https://img.example/p2.jpg'] },
    ]);
    expect(out).toEqual({
      'Repairs & Installations': ['https://img.example/p1.jpg'],
      'Cleaning & Pest Control': ['https://img.example/p2.jpg'],
      'Design & Outdoor': ['https://img.example/p2.jpg'],
    });
  });

  it('matches skills typed at signup by label, case-insensitively', () => {
    const out = providerPhotosByCategory([{ skills: [' Plumbing ', 'CCTV & Security Installation'], photos: ['https://img.example/p.jpg'] }]);
    expect(Object.keys(out).sort()).toEqual(['Repairs & Installations', 'Security']);
  });

  it('counts a provider once per category even with several skills in it, and ignores unknown skills', () => {
    const out = providerPhotosByCategory([{ skills: ['plumbing', 'electrical', 'juggling'], photos: ['https://img.example/a.jpg', 'https://img.example/b.jpg'] }]);
    expect(out).toEqual({ 'Repairs & Installations': ['https://img.example/a.jpg', 'https://img.example/b.jpg'] });
  });

  it('skips unsafe photo URLs and providers left with none', () => {
    const out = providerPhotosByCategory([
      { skills: ['plumbing'], photos: ['javascript:alert(1)'] },
      { skills: ['tutoring'], photos: ['//evil.example/x.jpg', 'https://img.example/ok.jpg'] },
    ]);
    expect(out).toEqual({ 'Events & Home Life': ['https://img.example/ok.jpg'] });
  });

  it('tolerates missing or malformed input', () => {
    expect(providerPhotosByCategory(undefined)).toEqual({});
    expect(providerPhotosByCategory([null, { skills: 'plumbing', photos: 'x' }])).toEqual({});
  });
});

describe('shuffled', () => {
  it('returns a reordered copy with the same items, leaving the input alone', () => {
    const input = [1, 2, 3, 4, 5];
    let n = 0;
    const out = shuffled(input, () => [0.1, 0.9, 0.4, 0.7][n++ % 4]);
    expect(out).not.toBe(input);
    expect([...out].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('listingPhotoPool', () => {
  it("gives one type's photos, or every type's for 'any', without duplicates", async () => {
    const { listingPhotoPool } = await import('../src/js/home-card-photos.js');
    const listings = { buy: ['https://res.cloudinary.com/x/image/upload/a.jpg'], rent: ['https://res.cloudinary.com/x/image/upload/b.jpg', 'https://res.cloudinary.com/x/image/upload/a.jpg'] };
    expect(listingPhotoPool(listings, 'rent')).toHaveLength(2);
    expect(listingPhotoPool(listings, 'any')).toEqual(['https://res.cloudinary.com/x/image/upload/a.jpg', 'https://res.cloudinary.com/x/image/upload/b.jpg']);
    expect(listingPhotoPool(listings, 'land')).toEqual([]);
    expect(listingPhotoPool({ buy: ['javascript:alert(1)'] }, 'any')).toEqual([]);
  });
});
