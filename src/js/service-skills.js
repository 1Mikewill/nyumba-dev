// The master service-skill list -- single source of truth for every place
// that lists, filters, or lets someone pick from OMARI's real service
// categories: the provider profile modal's two skill pickers
// (provider-dashboard.js), the public Providers tab's skill filter and the
// Book tab's category chips (services.js/services-marketplace.js).
//
// Previously this lived only in provider-dashboard.js, and the Providers
// tab's filter dropdown was a second, hand-maintained copy of the same 27
// values with no shared source -- the two could already drift apart
// silently. Consolidated here so there is exactly one list to update.
//
// `category` groups these 27 flat values into 6 real-world groupings
// (raised by the user, who wanted the Book tab's chips and the Providers
// dropdown easier to scan than one long flat list) -- grouped by what the
// customer is trying to get done, the same pattern leading service
// marketplaces (Urban Company, Thumbtack) use, rather than by trade alone.
// The original 6 values' categories were chosen first; the rest followed the
// same logic. Adding a skill later just needs one new entry with a category
// that already exists, or a new category added to SKILL_CATEGORIES below.
export const SKILL_OPTIONS = [
  { value: 'plumbing', label: 'Plumbing', icon: '🔧', category: 'Repairs & Installations' },
  { value: 'electrical', label: 'Electrical', icon: '💡', category: 'Repairs & Installations' },
  { value: 'cleaning', label: 'Cleaning', icon: '🧹', category: 'Cleaning & Pest Control' },
  { value: 'carpentry', label: 'Carpentry', icon: '🔨', category: 'Repairs & Installations' },
  { value: 'painting', label: 'Painting', icon: '🎨', category: 'Design & Outdoor' },
  { value: 'landscaping', label: 'Landscaping & Gardening', icon: '🌿', category: 'Design & Outdoor' },
  { value: 'masonry', label: 'Masonry & Concrete', icon: '🧱', category: 'Repairs & Installations' },
  { value: 'roofing', label: 'Roofing', icon: '🏠', category: 'Repairs & Installations' },
  { value: 'welding', label: 'Welding & Metalwork', icon: '⚡', category: 'Repairs & Installations' },
  { value: 'appliance_repair', label: 'Appliance Repair', icon: '🔌', category: 'Repairs & Installations' },
  { value: 'hvac', label: 'HVAC & AC Repair', icon: '❄️', category: 'Repairs & Installations' },
  { value: 'pest_control', label: 'Pest Control & Fumigation', icon: '🐜', category: 'Cleaning & Pest Control' },
  { value: 'moving', label: 'Moving & Relocation', icon: '📦', category: 'Events & Home Life' },
  { value: 'interior_design', label: 'Interior Design', icon: '🛋️', category: 'Design & Outdoor' },
  { value: 'tiling', label: 'Tiling', icon: '⬜', category: 'Repairs & Installations' },
  { value: 'plastering', label: 'Plastering', icon: '🏗️', category: 'Repairs & Installations' },
  { value: 'solar', label: 'Solar Installation', icon: '☀️', category: 'Repairs & Installations' },
  { value: 'security_cctv', label: 'CCTV & Security Installation', icon: '📷', category: 'Security' },
  { value: 'locksmith', label: 'Locksmith', icon: '🔑', category: 'Repairs & Installations' },
  { value: 'catering', label: 'Catering', icon: '🍽️', category: 'Events & Home Life' },
  { value: 'event_planning', label: 'Event Planning', icon: '🎉', category: 'Events & Home Life' },
  { value: 'photography', label: 'Photography & Videography', icon: '📸', category: 'Events & Home Life' },
  { value: 'it_support', label: 'IT & Computer Repair', icon: '💻', category: 'Tech & Vehicles' },
  { value: 'mechanic', label: 'Vehicle Mechanic', icon: '🚗', category: 'Tech & Vehicles' },
  { value: 'tutoring', label: 'Tutoring', icon: '📚', category: 'Events & Home Life' },
  { value: 'babysitting', label: 'Babysitting & Nanny Services', icon: '🧸', category: 'Events & Home Life' },
  { value: 'pool_maintenance', label: 'Pool Maintenance', icon: '🏊', category: 'Cleaning & Pest Control' },
];

// Declared once, in a deliberate display order (not alphabetical) -- the
// biggest, most-reached-for group first.
export const SKILL_CATEGORIES = [
  'Repairs & Installations',
  'Cleaning & Pest Control',
  'Design & Outdoor',
  'Security',
  'Events & Home Life',
  'Tech & Vehicles',
];

// SKILL_CATEGORIES order, each with its real skills -- the one place both
// the <optgroup> dropdowns and the Book tab's two-level chips read from.
export function skillsByCategory() {
  return SKILL_CATEGORIES.map(category => ({
    category,
    skills: SKILL_OPTIONS.filter(s => s.category === category),
  }));
}
