// Shared rules for a stay listing's search metadata -- the stays_listings
// row the Monthly Stays tab and its guest-type chips read (GET
// /api/stays/ext/listings). Used by POST /api/stays/ext/listings/:id (a
// host configuring an existing listing) and by POST /api/listings (the Add
// a Stay form sending the same details in one go), so both paths always
// store the same thing.

import { SITE_URL } from '../shared/site.js';

// The exact codes the Monthly Stays guest chips filter on
// (filterMediumStays() in src/js/app.js).
export const TARGET_GUESTS = ['digital_nomad', 'corporate', 'diaspora', 'ngo_embassy'];

// The form's "Booking duration" choice, as the min/max nights the stays
// extension already stores. stay_category is then derived from max_nights
// exactly as it always has been, so a duration and a category can never
// disagree.
export const BOOKING_DURATIONS = {
  short: { min_nights: 1, max_nights: 6 },
  monthly: { min_nights: 7, max_nights: 30 },
  extended: { min_nights: 31, max_nights: 90 },
};

export function stayCategoryFor(maxNights) {
  return maxNights <= 6 ? 'short' : maxNights <= 30 ? 'medium' : 'long';
}

export async function upsertStayListingMeta(db, listing, {
  weekly_rate, monthly_rate, target_guest,
  min_nights = 1, max_nights = 90, wifi_speed_mbps,
  no_cleaning_fee_monthly = true,
} = {}) {
  const stay_category = stayCategoryFor(max_nights);
  const slug = (listing.title || 'stay').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'stay';
  const direct_booking_link = `${SITE_URL}/stay/${slug}-${listing.id}`;
  const fields = {
    stay_category, weekly_rate, monthly_rate, target_guest,
    min_nights, max_nights, wifi_speed_mbps, no_cleaning_fee_monthly,
    direct_booking_link,
  };
  const existing = await db('stays_listings').where({ listing_id: listing.id }).first();
  if (existing) {
    await db('stays_listings').where({ listing_id: listing.id }).update({ ...fields, updated_at: new Date() });
  } else {
    await db('stays_listings').insert({ listing_id: listing.id, ...fields });
  }
  return { stay_category, direct_booking_link };
}
