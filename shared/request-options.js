// What a Property Request can ask for, per kind of request. Built from the
// same choices the Add a Property form gives hosts, landlords and agents
// (AB_TYPE_LAYOUT in src/js/app.js, server/stayVibe.js,
// server/stayListingMeta.js), so a request is always expressed in the terms
// listings are actually filed under and an agent can match one to the other.
// tests/request-form-by-type.test.js pins these lists to their sources.

export const PROPERTY_TYPES = ['Apartment', 'Villa', 'Townhouse', 'Maisonette', 'Bungalow', 'Penthouse', 'Commercial', 'Other'];
export const STAY_TYPES = ['Entire home', 'Apartment', 'Villa', 'Cottage', 'Room', 'Lodge / Camp', 'Other'];
export const LAND_USES = ['Residential', 'Commercial', 'Agricultural', 'Mixed-use', 'Industrial'];
export const STAY_CATEGORIES = [
  { value: 'beachfront', label: '🏖 Beachfront' },
  { value: 'safari', label: '🦁 Safari' },
  { value: 'mountain', label: '⛰ Mountain' },
  { value: 'city', label: '🏙 City' },
  { value: 'lake', label: '🌊 Lakeside' },
  { value: 'bnb', label: '🛏 BnBs' },
];
export const STAY_DURATIONS = [
  { value: 'short', label: 'Short stay (1–6 nights)' },
  { value: 'monthly', label: 'Monthly (7–30 nights)' },
  { value: 'extended', label: 'Extended (31–90 nights)' },
];
export const STAY_GUESTS = [
  { value: 'digital_nomad', label: '💻 Digital Nomad' },
  { value: 'corporate', label: '💼 Corporate' },
  { value: 'diaspora', label: '✈️ Diaspora' },
  { value: 'ngo_embassy', label: '🌍 NGO / Embassy' },
];

// Per request kind: which property types to offer, whether bedrooms apply,
// how the budget is priced, and which extra fields show.
export const REQUEST_LAYOUT = {
  buy:        { ptypes: PROPERTY_TYPES, bedrooms: true,  budgetUnit: '',       budgetPh: ['e.g. 5,000,000', 'e.g. 20,000,000'], extras: ['off_plan'] },
  rent:       { ptypes: PROPERTY_TYPES, bedrooms: true,  budgetUnit: '/mo',    budgetPh: ['e.g. 25,000', 'e.g. 80,000'],       extras: [] },
  commercial: { ptypes: PROPERTY_TYPES, bedrooms: false, budgetUnit: '',       budgetPh: ['e.g. 100,000', 'e.g. 50,000,000'],  extras: [], defaultPtype: 'Commercial' },
  land:       { ptypes: null,           bedrooms: false, budgetUnit: '',       budgetPh: ['e.g. 1,000,000', 'e.g. 10,000,000'], extras: ['zoning', 'plot_size'] },
  stay:       { ptypes: STAY_TYPES,     bedrooms: true,  budgetUnit: '/night', budgetPh: ['e.g. 3,000', 'e.g. 15,000'],        extras: ['stay_vibe', 'booking_duration', 'target_guest'] },
};

export const REQUEST_TYPES = Object.keys(REQUEST_LAYOUT);

const values = list => list.map(o => (typeof o === 'string' ? o : o.value));

// Keeps only the details that belong to this kind of request, each checked
// against its list. Returns { details } or { error }.
export function cleanRequestDetails(reqType, input) {
  const layout = REQUEST_LAYOUT[reqType];
  if (!layout) return { error: `req_type must be one of: ${REQUEST_TYPES.join(', ')}` };
  const src = input && typeof input === 'object' ? input : {};
  const details = {};
  const town = typeof src.town === 'string' ? src.town.trim().slice(0, 80) : '';
  if (town) details.town = town;
  const pick = (key, list, label) => {
    if (src[key] == null || src[key] === '') return null;
    if (!values(list).includes(src[key])) return `${label} must be one of: ${values(list).join(', ')}`;
    details[key] = src[key];
    return null;
  };
  for (const key of layout.extras) {
    let err = null;
    if (key === 'off_plan') { if (src.off_plan === true) details.off_plan = true; }
    else if (key === 'zoning') err = pick('zoning', LAND_USES, 'zoning');
    else if (key === 'stay_vibe') err = pick('stay_vibe', STAY_CATEGORIES, 'stay_vibe');
    else if (key === 'booking_duration') err = pick('booking_duration', STAY_DURATIONS, 'booking_duration');
    else if (key === 'target_guest') err = pick('target_guest', STAY_GUESTS, 'target_guest');
    else if (key === 'plot_size' && src.plot_size != null && src.plot_size !== '') {
      const acres = Number(src.plot_size);
      if (!(acres > 0 && acres <= 100000)) err = 'plot_size must be a number of acres';
      else details.plot_size = acres;
    }
    if (err) return { error: err };
  }
  return { details };
}

// Short chips describing a request's details, for the requester's list and
// the agent's request cards.
export function requestDetailChips(row) {
  const d = (row && row.details) || {};
  const label = (list, v) => (list.find(o => o.value === v) || {}).label || v;
  const chips = [];
  if (d.town) chips.push('📍 ' + d.town);
  if (d.off_plan) chips.push('Open to off-plan');
  if (d.zoning) chips.push(d.zoning + ' land');
  if (d.plot_size) chips.push('From ' + d.plot_size + ' acre' + (d.plot_size === 1 ? '' : 's'));
  if (d.stay_vibe) chips.push(label(STAY_CATEGORIES, d.stay_vibe));
  if (d.booking_duration) chips.push(label(STAY_DURATIONS, d.booking_duration));
  if (d.target_guest) chips.push(label(STAY_GUESTS, d.target_guest));
  return chips;
}
