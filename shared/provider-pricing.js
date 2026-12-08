// How a service provider advertises price, shared by the server (validation)
// and the browser bundle (card text). Nothing in this file may import
// anything, so both sides can load it without pulling the other's
// dependencies in.
//
// Providers used to enter an hourly rate, but almost every job on OMARI is
// quoted after the provider sees it, so "From KES 1,500/hr" promised a price
// structure that did not exist. A provider now sets an optional starting
// price with the unit they really charge in; without one, the card says the
// job is quoted after viewing it.

export const PROVIDER_PRICE_UNITS = ['visit', 'job', 'hour', 'day'];
export const DEFAULT_PROVIDER_PRICE_UNIT = 'job';
export const MAX_PROVIDER_STARTING_PRICE = 10000000;

const UNIT_LABELS = { visit: 'visit', job: 'job', hour: 'hour', day: 'day' };

export function providerPriceUnitLabel(unit) {
  return UNIT_LABELS[unit] || UNIT_LABELS[DEFAULT_PROVIDER_PRICE_UNIT];
}

function kes(n) {
  return 'KES ' + Math.round(Number(n)).toLocaleString('en-KE');
}

// Validates a starting price and unit from a request body. A blank, null or
// zero price means "no starting price" (the provider quotes every job).
// Returns { starting_price, price_unit } on success or { error } when the
// input can't be stored.
export function normalizeProviderStartingPrice(rawPrice, rawUnit) {
  const blank = rawPrice === undefined || rawPrice === null || rawPrice === '' || Number(rawPrice) === 0;
  if (blank) return { starting_price: null, price_unit: null };
  const price = Number(rawPrice);
  if (!Number.isFinite(price) || price < 0) {
    return { error: 'Starting price must be a positive amount in KES' };
  }
  if (price > MAX_PROVIDER_STARTING_PRICE) {
    return { error: 'Starting price is too high' };
  }
  const unit = rawUnit === undefined || rawUnit === null || rawUnit === '' ? DEFAULT_PROVIDER_PRICE_UNIT : String(rawUnit);
  if (!PROVIDER_PRICE_UNITS.includes(unit)) {
    return { error: 'Price unit must be one of: ' + PROVIDER_PRICE_UNITS.join(', ') };
  }
  return { starting_price: Math.round(price), price_unit: unit };
}

// The price line on a provider card and in the request modal. `price_hint`
// is the typical range for the provider's main service category, attached
// by the server (GET /api/services/market/providers); it is a market figure,
// not the provider's own price, and the wording says so.
export function providerPriceText(p) {
  const price = Number(p && p.starting_price);
  if (Number.isFinite(price) && price > 0) {
    return 'From ' + kes(price) + ' / ' + providerPriceUnitLabel(p.price_unit);
  }
  const hint = p && p.price_hint;
  if (hint && Number(hint.min) > 0 && Number(hint.max) >= Number(hint.min)) {
    return 'Quote after viewing · usually ' + kes(hint.min) + '–' + Math.round(Number(hint.max)).toLocaleString('en-KE');
  }
  return 'Quote after viewing the job';
}
