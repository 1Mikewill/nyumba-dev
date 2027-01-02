import { describe, it, expect } from 'vitest';
import { suggestListingForForm, matchTokens } from '../server/formListingMatch.js';

const listings = [
  { id: 1, title: 'Spacious 2BR in Kilimani', town: 'Kilimani', county: 'Nairobi' },
  { id: 2, title: 'Westlands studio', town: 'Westlands', county: 'Nairobi' },
  { id: 3, title: 'Kileleshwa 3 bedroom', town: 'Kileleshwa', county: 'Nairobi' },
];

describe('suggesting a listing from a lead form name', () => {
  it('reads "2 bedroom" and "2BR" as the same thing', () => {
    expect(matchTokens('Kilimani 2 bedroom')).toEqual(matchTokens('kilimani 2br'));
  });

  it('picks the listing the form name clearly points to', () => {
    expect(suggestListingForForm('Kilimani 2 bedroom leads - December', listings)).toBe(1);
    expect(suggestListingForForm('Westlands Studio form', listings)).toBe(2);
  });

  it('suggests nothing for vague names or a tie', () => {
    expect(suggestListingForForm('December leads', listings)).toBeNull();
    expect(suggestListingForForm('Copy of form 2', listings)).toBeNull();
    expect(suggestListingForForm('Nairobi', listings)).toBeNull();
    expect(suggestListingForForm('', listings)).toBeNull();
  });
});
