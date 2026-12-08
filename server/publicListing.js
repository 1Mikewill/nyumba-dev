// One live listing as the public sees it: the same visibility rule and the
// same agent/building fields as the GET /api/listings search results, so a
// shared /listing/<id> link opens exactly the card a visitor would have found
// by searching. Used by GET /api/listings/:id and by the link preview tags
// the production server adds to /listing/<id> pages (server/index.js).
export async function findPublicListing(conn, id) {
  const listingId = Number(id);
  if (!Number.isSafeInteger(listingId) || listingId <= 0 || listingId > 2147483647) return null;
  const row = await conn('listings as l')
    .join('users as u', 'l.agent_id', 'u.id')
    .leftJoin('properties as pr', 'l.property_id', 'pr.id')
    .where('l.id', listingId)
    .where('l.status', 'live')
    .where(function () { this.whereNull('l.property_id').orWhere('pr.status', 'live'); })
    .first('l.*', 'u.name as agent_name', 'u.phone as agent_phone', 'u.role as agent_role', 'u.avatar_url as agent_avatar_url',
      'pr.title as building_title', 'pr.cover_photo as building_cover_photo');
  return row || null;
}
