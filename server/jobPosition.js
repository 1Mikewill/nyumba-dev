import { db } from './db.js';

// A provider's live position while they travel to or work on one job. There is
// one saved position per provider, so it carries the booking it was shared
// for: only that booking may show it, only while the job is on, and it is
// erased when the job ends.

// 'accepted': the provider is on the way to see an open request's job.
export const SHARING_STATUSES = ['accepted', 'confirmed', 'in_progress'];

const NO_POSITION = { current_lat: null, current_lng: null, last_location_update: null, location_booking_id: null };

// Saves the position, unless the job has ended or isn't theirs. The check is
// part of the same statement, so a position sent as the job ends isn't kept.
export async function saveJobPosition(providerId, bookingId, lat, lng, at = new Date()) {
  const saved = await db('service_providers').where({ id: providerId })
    .whereExists(db('service_bookings').select(db.raw('1')).where({ id: bookingId, provider_id: providerId }).whereIn('status', SHARING_STATUSES))
    .update({ current_lat: lat, current_lng: lng, last_location_update: at, location_booking_id: bookingId });
  return saved > 0;
}

// The position fields of a booking's answer: empty unless it is this job's
// and the job is still on.
export function jobPosition(provider, booking) {
  const live = SHARING_STATUSES.includes(booking.status) && provider.location_booking_id === booking.id;
  return {
    current_lat: live ? provider.current_lat : null,
    current_lng: live ? provider.current_lng : null,
    last_location_update: live ? provider.last_location_update : null,
  };
}

export async function forgetJobPosition(conn, bookingId) {
  await conn('service_providers').where({ location_booking_id: bookingId }).update(NO_POSITION);
}
