// Suggests which of an agent's listings a Facebook lead form is for, from the
// form's name. Only a suggestion: the agent confirms it in Lead Sources, since
// form names are often vague ("December leads", "Copy of form 2").

const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'form', 'forms', 'lead', 'leads', 'new', 'copy', 'draft', 'test',
  'ad', 'ads', 'fb', 'ig', 'facebook', 'instagram', 'campaign', 'rent', 'rental', 'rentals', 'sale', 'sell',
  'selling', 'buy', 'let', 'house', 'houses', 'home', 'homes', 'unit', 'units', 'property', 'properties',
  'apartment', 'apartments', 'flat', 'flats', 'kes', 'ksh', 'per', 'month', 'monthly', 'now', 'available',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
]);

export function matchTokens(text) {
  const s = String(text || '').toLowerCase()
    .replace(/(\d+)\s*-?\s*(?:br|bed|beds|bedroom|bedrooms|bedroomed|bdr)\b/g, ' $1br ')
    .replace(/\bbed\s*sitter\b/g, ' bedsitter ');
  const out = new Set();
  for (const w of s.split(/[^a-z0-9]+/)) {
    if (!w || STOP.has(w)) continue;
    if (/^\d+br$/.test(w) || w.length >= 3) out.add(w);
  }
  return out;
}

// listings: [{ id, title, area, town, county }]. Returns the one listing
// id the form name points to clearly, or null when nothing (or more than one
// listing equally) matches.
export function suggestListingForForm(formName, listings) {
  const formWords = matchTokens(formName);
  if (!formWords.size) return null;
  let best = null, bestScore = 0, tie = false;
  for (const l of listings || []) {
    const title = matchTokens(l.title);
    const place = matchTokens([l.area, l.town, l.county].filter(Boolean).join(' '));
    let score = 0;
    for (const w of formWords) {
      if (title.has(w)) score += 2;
      else if (place.has(w)) score += 1;
    }
    if (score > bestScore) { best = l.id; bestScore = score; tie = false; }
    else if (score === bestScore && score > 0) tie = true;
  }
  return bestScore >= 2 && !tie ? best : null;
}
