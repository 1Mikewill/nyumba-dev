// "👁 120 views · ♥ 8 likes" for a listing's owner (owner request 2026-12-15).
// views is listings.views, counted once per visitor session by POST
// /api/listings/:id/view; likes are saved_properties rows, which
// GET /api/listings/mine returns as saves_count. Pure, so tests import it.
export function listingInterestText(row) {
  const views = Math.max(0, Math.floor(Number(row?.views) || 0));
  const likes = Math.max(0, Math.floor(Number(row?.saves_count) || 0));
  return `👁 ${views.toLocaleString('en-KE')} ${views === 1 ? 'view' : 'views'} · ♥ ${likes.toLocaleString('en-KE')} ${likes === 1 ? 'like' : 'likes'}`;
}
