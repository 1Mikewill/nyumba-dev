// Kenya's 47 counties, spelled the way listings store them. Shared by the
// server (sitemap, page titles, search) and the homepage's location picker.
export const KENYA_COUNTIES = [
  'Baringo', 'Bomet', 'Bungoma', 'Busia', 'Elgeyo-Marakwet', 'Embu', 'Garissa',
  'Homa Bay', 'Isiolo', 'Kajiado', 'Kakamega', 'Kericho', 'Kiambu', 'Kilifi',
  'Kirinyaga', 'Kisii', 'Kisumu', 'Kitui', 'Kwale', 'Laikipia', 'Lamu',
  'Machakos', 'Makueni', 'Mandera', 'Marsabit', 'Meru', 'Migori', 'Mombasa',
  "Murang'a", 'Nairobi', 'Nakuru', 'Nandi', 'Narok', 'Nyamira', 'Nyandarua',
  'Nyeri', 'Samburu', 'Siaya', 'Taita-Taveta', 'Tana River', 'Tharaka-Nithi',
  'Trans-Nzoia', 'Turkana', 'Uasin Gishu', 'Vihiga', 'Wajir', 'West Pokot',
];

// Shown first in the picker; the rest follow alphabetically.
export const POPULAR_COUNTIES = ['Nairobi', 'Mombasa', 'Kiambu', 'Nakuru', 'Kisumu', 'Kajiado', 'Uasin Gishu', 'Kilifi'];

export function countiesForPicker() {
  return [...POPULAR_COUNTIES, ...KENYA_COUNTIES.filter(c => !POPULAR_COUNTIES.includes(c))];
}

const plain = s => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();

// "trans nzoia", "Muranga" or "  kisii " to the stored spelling, else null.
export function countyByName(text) {
  const want = plain(text).replace(/ /g, '');
  return (want && KENYA_COUNTIES.find(c => plain(c).replace(/ /g, '') === want)) || null;
}

export function countiesMatching(text) {
  const want = plain(text);
  if (!want) return countiesForPicker();
  // Names that start with it come first.
  const starts = c => (plain(c).startsWith(want) ? 0 : 1);
  return countiesForPicker().filter(c => plain(c).includes(want)).sort((a, b) => starts(a) - starts(b));
}
