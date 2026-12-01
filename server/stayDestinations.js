// The Stays page's "Destinations" tab, as real data. Each destination is a
// place a stay listing can actually be matched to by its own county and
// town, so "Browse Stays" opens the stays that really are there and the
// "From KES …/night" figure is the cheapest live stay in that place --
// never a typed-in average. Before this, the tab's prices were invented
// (KES 15,000 for Diani, KES 9,500 for Watamu…) and "Browse Stays" only
// showed a "Loading…" toast that loaded nothing.
//
// `towns` narrows a destination inside a county that holds more than one
// (Naivasha and Nakuru are both in Nakuru County; Diani is one part of
// Kwale). An empty list means the whole county. Matching is a
// case-insensitive substring on the listing's town or area, so "Diani
// Beach Road" and "Ukunda" both land in Diani.
//
// The descriptive fields (drive times, activities, peak months) are general
// travel information about the place, not claims about OMARI's inventory,
// which is why they stay curated here.
export const STAY_DESTINATIONS = [
  {
    id: 'diani', name: 'Diani Beach', county: 'Kwale', towns: ['Diani', 'Ukunda', 'Galu', 'Tiwi'], icon: '🏖️',
    tagline: 'White sand, coral reefs and beachfront stays',
    activities: ['Snorkelling', 'Kite surfing', 'Dolphin tours', 'Forest walks'],
    peak_months: ['Dec', 'Jan', 'Jul', 'Aug'], drive: '5–6 hrs from Nairobi, or fly to Ukunda',
  },
  {
    id: 'watamu', name: 'Watamu', county: 'Kilifi', towns: ['Watamu'], icon: '🐢',
    tagline: 'Marine park, turtles and laid-back coastal charm',
    activities: ['Deep sea fishing', 'Turtle watching', 'Snorkelling', 'Cycling'],
    peak_months: ['Dec', 'Jan', 'Feb', 'Aug'], drive: '4.5 hrs from Nairobi',
  },
  {
    id: 'lamu', name: 'Lamu Island', county: 'Lamu', towns: [], icon: '⛵',
    tagline: 'UNESCO heritage town, dhow culture and car-free streets',
    activities: ['Dhow sailing', 'Old Town walks', 'Beach hopping'],
    peak_months: ['Dec', 'Jan', 'Jun', 'Jul'], drive: 'Fly from Wilson Airport, about 1 hr',
  },
  {
    id: 'nanyuki', name: 'Nanyuki', county: 'Laikipia', towns: [], icon: '🦁',
    tagline: 'Mt. Kenya foothills, conservancies and cool air',
    activities: ['Game drives', 'Horse riding', 'Mt. Kenya trekking'],
    peak_months: ['Jul', 'Aug', 'Jan', 'Feb'], drive: '3 hrs from Nairobi on the A2',
  },
  {
    id: 'naivasha', name: 'Naivasha', county: 'Nakuru', towns: ['Naivasha'], icon: '🦛',
    tagline: 'Lake views, hippos and the classic Nairobi weekend escape',
    activities: ['Boat rides', 'Cycling in Hell’s Gate', 'Hippo spotting'],
    peak_months: ['All year, busiest in Dec and Aug'], drive: '1.5 hrs from Nairobi on the A104',
  },
  {
    id: 'nakuru', name: 'Nakuru', county: 'Nakuru', towns: ['Nakuru', 'Elementaita', 'Gilgil'], icon: '🦩',
    tagline: 'Flamingos, rhinos and a growing weekend hub',
    activities: ['Nakuru NP game drives', 'Flamingo viewing', 'Elementaita walks'],
    peak_months: ['Jun', 'Jul', 'Aug', 'Dec'], drive: '2 hrs from Nairobi on the A104',
  },
  {
    id: 'kisumu', name: 'Kisumu', county: 'Kisumu', towns: [], icon: '🌅',
    tagline: 'Lake Victoria sunsets, fresh fish and rising tourism',
    activities: ['Lake Victoria boat trips', 'Impala Sanctuary', 'Ndere Island'],
    peak_months: ['Dec', 'Jan', 'Jun', 'Jul'], drive: '6 hrs by road, or fly from Wilson',
  },
];

export function findDestination(id) {
  return STAY_DESTINATIONS.find(d => d.id === id) || null;
}

// Narrows a knex query on listings (aliased `alias`) to one destination.
export function whereInDestination(query, dest, alias = 'l') {
  query = query.where(`${alias}.county`, dest.county);
  if (dest.towns.length) {
    query = query.where(b => {
      dest.towns.forEach(t => {
        b.orWhereILike(`${alias}.town`, `%${t}%`).orWhereILike(`${alias}.area`, `%${t}%`);
      });
    });
  }
  return query;
}

// Which destination, if any, a county + town pair falls in -- the same rule
// whereInDestination() applies in SQL, for code that has one listing in hand.
export function destinationFor(county, town, area) {
  const place = `${town || ''} ${area || ''}`.toLowerCase();
  return STAY_DESTINATIONS.find(d =>
    d.county === county && (!d.towns.length || d.towns.some(t => place.includes(t.toLowerCase())))
  ) || null;
}
