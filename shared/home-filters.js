// The homepage search: one form per kind of listing, each asking only what
// makes sense for it (land has a plot size and no bedrooms). Every choice maps
// to GET /api/listings parameters, so what the button counts is what the
// server finds. Pure data and functions; src/js/home-search.js draws it.
import { countyByName } from './counties.js';

const M = 1000000;
const K = 1000;
const HOME_TYPES = ['Apartment', 'Villa', 'Townhouse', 'Maisonette', 'Bungalow', 'Penthouse', 'Commercial'];
const typeField = {
  key: 'ptype', name: 'Property type', options: HOME_TYPES.map(t => ({ label: t, params: { property_type: t } })),
};
const moreBeds = [1, 2, 3, 4].map(n => ({ label: `${n} or more`, params: { beds: n } }));
const price = (name, options) => ({
  key: 'price', name,
  options: options.map(([label, min, max]) => ({ label, params: { ...(min ? { min_price: min } : {}), ...(max ? { max_price: max } : {}) } })),
});

export const HOME_FORMS = {
  buy: {
    tab: 'Buy', type: 'buy', title: 'Homes for sale', nouns: ['home for sale', 'homes for sale'],
    fields: [typeField, { key: 'beds', name: 'Bedrooms', options: moreBeds },
      price('Price', [['Under KES 5M', 0, 5 * M], ['KES 5M to 20M', 5 * M, 20 * M], ['KES 20M to 50M', 20 * M, 50 * M], ['Over KES 50M', 50 * M, 0]])],
  },
  rent: {
    tab: 'Rent', type: 'rent', title: 'Homes to rent', nouns: ['rental', 'rentals'],
    fields: [typeField, { key: 'beds', name: 'Bedrooms', options: [{ label: 'Bedsitter', params: { beds: 0, max_beds: 0 } }, ...moreBeds] },
      price('Monthly rent', [['Under KES 15K', 0, 15 * K], ['KES 15K to 30K', 15 * K, 30 * K], ['KES 30K to 60K', 30 * K, 60 * K], ['Over KES 60K', 60 * K, 0]])],
  },
  stays: {
    tab: 'Stays', type: 'stay', title: 'Stays', nouns: ['stay', 'stays'],
    fields: [{ key: 'check_in', name: 'Check in', date: true }, { key: 'check_out', name: 'Check out', date: true },
      { key: 'guests', name: 'Guests', options: [1, 2, 3, 4, 5, 6, 8, 10].map(n => ({ label: n === 1 ? '1 guest' : `${n} guests`, params: { guests: n } })) },
      price('Price a night', [['Under KES 2,500', 0, 2500], ['KES 2,500 to 5,000', 2500, 5 * K], ['KES 5,000 to 10,000', 5 * K, 10 * K], ['Over KES 10,000', 10 * K, 0]])],
  },
  land: {
    tab: 'Land', type: 'land', title: 'Land for sale', nouns: ['plot', 'plots'],
    fields: [{
      key: 'acres', name: 'Plot size', options: [
        { label: '50 x 100 ft or less', params: { max_acres: 0.126 } },
        { label: 'Up to 1/4 acre', params: { min_acres: 0.126, max_acres: 0.26 } },
        { label: '1/4 to 1 acre', params: { min_acres: 0.26, max_acres: 1.01 } },
        { label: 'Over 1 acre', params: { min_acres: 1.01 } }],
    }, { key: 'zoning', name: 'Land use', options: ['Residential', 'Commercial', 'Agricultural', 'Mixed-use', 'Industrial'].map(z => ({ label: z, params: { zoning: z } })) },
    price('Price', [['Under KES 1M', 0, M], ['KES 1M to 3M', M, 3 * M], ['KES 3M to 10M', 3 * M, 10 * M], ['Over KES 10M', 10 * M, 0]])],
  },
};

export function datesWrong(picks) {
  return !!(picks.check_in && picks.check_out && picks.check_out <= picks.check_in);
}

// Query string for GET /api/listings. An exact county name filters by county;
// anything else is looked for in the county, town, area and title.
export function listingQuery(formKey, picks = {}, place = '', limit = 24) {
  const form = HOME_FORMS[formKey];
  const qs = new URLSearchParams({ type: form.type, limit: String(limit) });
  const text = String(place).trim();
  if (text) {
    const county = countyByName(text);
    qs.set(county ? 'county' : 'place', county || text);
  }
  for (const field of form.fields) {
    if (field.date || !picks[field.key]) continue;
    const option = field.options.find(o => o.label === picks[field.key]);
    if (option) for (const [k, v] of Object.entries(option.params)) qs.set(k, String(v));
  }
  if (form.type === 'stay' && picks.check_in && picks.check_out && !datesWrong(picks)) {
    qs.set('check_in', picks.check_in);
    qs.set('check_out', picks.check_out);
  }
  return qs.toString();
}

export function searchLabel(formKey, total) {
  const [one, many] = HOME_FORMS[formKey].nouns;
  if (total === null || total === undefined) return `Search ${many}`;
  if (total === 0) return 'No matches, clear filters';
  return `Show ${Number(total).toLocaleString('en-KE')} ${total === 1 ? one : many}`;
}
