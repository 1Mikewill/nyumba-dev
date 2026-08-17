import { describe, it, expect } from 'vitest';
import { escapeHtml, safeAssetUrl, safeInteger, escapeInlineHandlerValue } from '../src/js/rendering.js';

describe('rendering helpers', () => {
  it('escapes HTML-significant characters from stored values', () => {
    expect(escapeHtml('<img src=x onerror="alert(1)"> & \'quoted\'')).toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;quoted&#39;');
  });

  it('allows only HTTP(S) and single-slash site-relative asset URLs', () => {
    expect(safeAssetUrl('https://res.cloudinary.com/demo/image.jpg')).toBe('https://res.cloudinary.com/demo/image.jpg');
    expect(safeAssetUrl('/assets/home.jpg')).toBe('/assets/home.jpg');
    expect(safeAssetUrl('javascript:alert(1)')).toBe('');
    expect(safeAssetUrl('//attacker.example/image.jpg')).toBe('');
    expect(safeAssetUrl('data:text/html,evil')).toBe('');
  });

  it('accepts only non-negative safe integer identifiers', () => {
    expect(safeInteger('42')).toBe(42);
    expect(safeInteger('-1')).toBeNull();
    expect(safeInteger('1.2')).toBeNull();
    expect(safeInteger('not-an-id')).toBeNull();
  });

  it('serializes values safely for legacy inline handler attributes', () => {
    expect(escapeInlineHandlerValue(`x');alert(1);//`)).toBe('&quot;x&#39;);alert(1);//&quot;');
  });
});
