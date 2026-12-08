import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  LANDLORD_FREE_UNITS, LANDLORD_UNIT_PRICE_KES, LANDLORD_UNIT_PRICE_BREAK, LANDLORD_LARGE_UNIT_PRICE_KES,
} from '../shared/plans.js';

// The List a Property page states prices as plain text, so a price change in
// shared/plans.js has to fail here rather than leave the page quoting old ones.
describe('prices quoted on the List a Property page', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const line = html.match(/id="lp-landlord-price"[^>]*>([^<]*)</)?.[1] || '';

  it('matches what landlords are actually charged', () => {
    expect(LANDLORD_FREE_UNITS).toBe(1);
    expect(line).toContain('first unit is always free');
    expect(line).toContain(`KES ${LANDLORD_UNIT_PRICE_KES} each a month`);
    expect(line).toContain(`KES ${LANDLORD_LARGE_UNIT_PRICE_KES} for each unit above ${LANDLORD_UNIT_PRICE_BREAK}`);
  });
});
