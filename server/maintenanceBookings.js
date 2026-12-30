import { logLandlordActivity } from './landlordActivity.js';
import { can } from './owner.js';
import { forgetJobPosition } from './jobPosition.js';

// Landlord repair bookings (owner's request 2026-12-21). A landlord's "Find
// Provider" on a maintenance request used to just stamp a provider on the
// request; the provider was never told and nothing tracked the job. Now it
// books the provider through the normal service flow (cost range, accept,
// visit, agreed price, start, both confirm done) with the booking linked to
// the request. When the job completes, its price becomes the request's cost,
// which the Income Statement already counts as a maintenance expense.

const OPEN_BOOKING = ['pending', 'range_sent', 'deposit_due', 'accepted', 'quoted', 'confirmed', 'in_progress'];

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

// Checks the caller may book a provider for this request. Returns the row.
export async function maintenanceForBooking(conn, maintenanceId, user) {
  const id = Number(maintenanceId);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, 'Invalid maintenance request');
  const row = await conn('maintenance').where({ id }).first();
  if (!row) throw httpError(404, 'Maintenance request not found');
  if (row.landlord_id !== user.id && !can(user, 'owner')) throw httpError(403, 'Not your maintenance request');
  if (['completed', 'done'].includes(row.status)) throw httpError(409, 'This request is already done');
  const open = await conn('service_bookings').where({ maintenance_id: id }).whereIn('status', OPEN_BOOKING).first('id');
  if (open) throw httpError(409, 'A provider is already booked for this request. Cancel that booking first to book someone else.');
  return row;
}

export async function onRepairBooked(conn, maintenance, booking, provider) {
  await conn('maintenance').where({ id: maintenance.id }).update({
    provider_id: provider?.id || null, status: 'in_progress', updated_at: new Date(),
  });
  if (maintenance.landlord_id) {
    await logLandlordActivity(conn, maintenance.landlord_id, 'maintenance_provider_assigned', {
      maintenance_id: maintenance.id, title: maintenance.title, provider_name: provider?.name || null,
      listing_id: maintenance.listing_id, booking_id: booking.id,
    });
  }
}

// The price the client pays the provider: the agreed price (emergency
// included) for an open request, the listed price for a catalog booking.
export function bookingCost(booking) {
  const v = booking.final_amount != null ? booking.final_amount : booking.quoted_amount;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Every way a service job ends runs one of these two, repair or not.
export async function onBookingCompleted(conn, booking) {
  await forgetJobPosition(conn, booking.id);
  if (!booking.maintenance_id) return;
  const fresh = await conn('service_bookings').where({ id: booking.id }).first();
  const maintenance = await conn('maintenance').where({ id: booking.maintenance_id }).first();
  if (!maintenance || ['completed', 'done'].includes(maintenance.status)) return;
  const cost = bookingCost(fresh || booking);
  const now = new Date();
  await conn('maintenance').where({ id: maintenance.id }).update({
    status: 'completed', cost, completed_at: now, provider_id: booking.provider_id || maintenance.provider_id, updated_at: now,
  });
  if (maintenance.landlord_id) {
    await logLandlordActivity(conn, maintenance.landlord_id, 'maintenance_status_change', {
      maintenance_id: maintenance.id, title: maintenance.title, from: maintenance.status, to: 'completed',
      listing_id: maintenance.listing_id, cost, booking_id: booking.id,
    });
  }
}

export async function onBookingCancelled(conn, booking) {
  await forgetJobPosition(conn, booking.id);
  if (!booking.maintenance_id) return;
  const maintenance = await conn('maintenance').where({ id: booking.maintenance_id }).first();
  if (!maintenance || ['completed', 'done'].includes(maintenance.status)) return;
  await conn('maintenance').where({ id: maintenance.id }).update({ status: 'new', provider_id: null, updated_at: new Date() });
}
