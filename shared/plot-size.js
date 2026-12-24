// Land listings store their size as the text the lister typed ("50x100",
// "1/8 acre", "0.5"), which can't be filtered. This reads it as acres.
// Returns null when the text isn't clearly a plot size, so an unreadable size
// is left out of size filters instead of being guessed at.

const SQFT_PER_ACRE = 43560;
const SQM_PER_ACRE = 4046.8564224;
const ACRES_PER_HA = 2.4710538147;

const round = n => (Number.isFinite(n) && n > 0 && n < 1e6 ? Math.round(n * 10000) / 10000 : null);

function readNumber(text) {
  const mixed = text.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) return Number(mixed[3]) ? Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]) : NaN;
  const fraction = text.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction) return Number(fraction[2]) ? Number(fraction[1]) / Number(fraction[2]) : NaN;
  return /^\d*\.?\d+$/.test(text) ? Number(text) : NaN;
}

export function parseAcres(size) {
  if (typeof size === 'number') return round(size);
  const text = String(size || '').toLowerCase()
    .replace(/½/g, ' 1/2').replace(/¼/g, ' 1/4').replace(/¾/g, ' 3/4').replace(/⅛/g, ' 1/8')
    .replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  // 50x100, 50 by 100 ft, 15m x 30m. Kenyan plots are quoted in feet, so feet
  // unless metres are named.
  const sides = text.match(/(\d*\.?\d+)\s*(ft|feet|m|metres|meters)?\s*(?:x|×|\*|by)\s*(\d*\.?\d+)\s*(ft|feet|m\b|metres|meters)?/);
  if (sides) {
    const metres = /^m/.test(sides[4] || sides[2] || '');
    return round(Number(sides[1]) * Number(sides[3]) / (metres ? SQM_PER_ACRE : SQFT_PER_ACRE));
  }

  const m = text.match(/^(\d+ \d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d*\.?\d+)[\s-]*(acres?|ac|hectares?|ha|sq\.? ?m(?:etres|eters)?|sqm|m2|m²|square met(?:re|er)s?|sq\.? ?ft|sqft|square feet)?(?![a-z0-9²])/);
  if (!m) return null;
  // Anything left over after a bare number ("3 bedroom") isn't a size.
  if (!m[2] && m[0].trim() !== text) return null;
  const n = readNumber(m[1].trim());
  const unit = m[2] || 'acre'; // the Add Land form asks for acres
  if (/^h/.test(unit)) return round(n * ACRES_PER_HA);
  if (/f/.test(unit)) return round(n / SQFT_PER_ACRE);
  if (/^(s|m)/.test(unit)) return round(n / SQM_PER_ACRE);
  return round(n);
}
