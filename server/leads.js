// A real CRM lead for one agent, created on the buyer's behalf from a real
// interest signal (an "Enquire" on one of their listings, a property
// enquiry, or a new listing matching a saved alert or an open property
// request) -- shared by bookings.js, enquiries.js, and admin/listings.js so
// they all stay consistent rather than duplicating this insert-and-dedupe
// logic.
//
// Two safety rules, both silent (never fail the buyer's real action over a
// side-effect that can't run):
// - A buyer with no phone on file (optional at signup for a buyer role)
//   can't be filed as a lead at all -- leads.phone is required.
// - A buyer who already has an open (non-archived, not closed/lost) lead
//   with this same agent doesn't get a second one; real repeat interest
//   belongs on the existing lead, not a flood of duplicates in New Inquiry.
export async function createLeadForAgent(dbOrTrx, {
  agentId, buyerId, source, propertyType = null, preferredLocation = null,
  budgetMin = null, budgetMax = null, matchedListingId = null, notes = null,
  phone: phoneOverride = null,
}) {
  if (!agentId || !buyerId || agentId === buyerId) return null; // an agent's own listing matching their own alert/enquiry isn't a real lead
  const buyer = await dbOrTrx('users').where({ id: buyerId }).first();
  // The caller's own phone (e.g. one just typed into an enquiry form) takes
  // priority over the buyer's on-file account phone, which can be missing
  // (optional at signup) or simply stale -- without this, a buyer with no
  // account phone who types a real number into an enquiry silently never
  // gets filed as a lead at all, despite the enquiry carrying a usable one.
  const phone = phoneOverride || buyer?.phone;
  if (!buyer || !phone) return null;

  const existing = await dbOrTrx('leads')
    .where({ agent_id: agentId, phone, archived: false })
    .whereNotIn('stage', ['closed', 'lost'])
    .first();
  if (existing) return existing.id;

  const [{ id }] = await dbOrTrx('leads').insert({
    agent_id: agentId, name: buyer.name, phone, email: buyer.email,
    source, stage: 'new_inquiry',
    property_type: propertyType, preferred_location: preferredLocation,
    budget_min: budgetMin, budget_max: budgetMax,
    matched_listing_id: matchedListingId, notes,
  }).returning('id');
  return id;
}
