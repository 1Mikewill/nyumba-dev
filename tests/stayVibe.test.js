import { describe, it, expect } from 'vitest';
import { deriveStayVibe } from '../server/stayVibe.js';

describe('deriveStayVibe', () => {
  it('maps a known coastal county to beachfront', () => {
    expect(deriveStayVibe('Mombasa')).toBe('beachfront');
    expect(deriveStayVibe('Kilifi')).toBe('beachfront');
  });

  it('maps a known safari-country county to safari', () => {
    expect(deriveStayVibe('Narok')).toBe('safari');
  });

  it('maps a known lake county to lake', () => {
    expect(deriveStayVibe('Kisumu')).toBe('lake');
  });

  it('maps a known highland county to mountain', () => {
    expect(deriveStayVibe('Nyeri')).toBe('mountain');
  });

  it('maps Nairobi to city', () => {
    expect(deriveStayVibe('Nairobi')).toBe('city');
  });

  it('returns null for an unmapped county rather than guessing', () => {
    expect(deriveStayVibe('Garissa')).toBeNull();
    expect(deriveStayVibe('Turkana')).toBeNull();
  });

  it('returns null for an empty or missing county', () => {
    expect(deriveStayVibe('')).toBeNull();
    expect(deriveStayVibe(undefined)).toBeNull();
  });
});
