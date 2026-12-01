// Derives a stay listing's "mood" category from its county, instead of
// asking a host to self-label it -- benchmarking real competitors (Airbnb's
// own help docs: categories are assigned by evaluating listing data, not
// picked by the host from a list) found that self-declared vibe labels are
// unreliable and get optimistically mis-tagged. Location is a fact, not an
// opinion, so it's the one signal cheap enough to use today with no new
// host-facing field at all.
//
// This is a starting lookup, not a geography authority -- adjust freely as
// real listings surface counties that deserve a different bucket than the
// one below.
// Values match the Browse Stays filter bar's existing pill codes exactly
// (index.html's filterStays(this,'beachfront') etc.) -- this just gives
// those codes a real, derived source of truth instead of nothing at all.
const COUNTY_VIBE = {
  Mombasa: 'beachfront', Kilifi: 'beachfront', Kwale: 'beachfront', Lamu: 'beachfront',
  Narok: 'safari', Kajiado: 'safari', 'Taita-Taveta': 'safari',
  Kisumu: 'lake', Siaya: 'lake', 'Homa Bay': 'lake', Migori: 'lake', Nakuru: 'lake',
  Nyeri: 'mountain', Kirinyaga: 'mountain', Embu: 'mountain', Meru: 'mountain',
  Nairobi: 'city',
};

// No fallback to 'city' for an unmatched county -- a stay in, say, Garissa or
// Kitui just has no vibe tag (still shows under "All Stays"), rather than
// being silently mislabeled as something it isn't.
export function deriveStayVibe(county) {
  return COUNTY_VIBE[county] || null;
}
