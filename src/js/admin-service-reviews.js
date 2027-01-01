// ── Service reviews (admin dashboard, "Service Reviews" section) ────────────
// Clients' reviews of providers are public (owner's decision 2026-12-19).
// Admin hides an abusive or fake one with a reason; that takes it off the
// provider's profile and out of their average. Show again reverses it.
import { escapeHtml } from './rendering.js';
import { adAuthHeaders } from './admin-ui.js';

let REVIEW_FILTER = 'false';

export async function loadAdminServiceReviews(filter) {
  if (filter !== undefined) REVIEW_FILTER = filter;
  const el = document.getElementById('ad-service-reviews');
  if (!el) return;
  el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Loading reviews…</div>';
  try {
    const res = await fetch(`/api/admin/service-reviews?hidden=${REVIEW_FILTER}`, { headers: adAuthHeaders() });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const { data } = await res.json();
    const tabs = [['false', 'Showing'], ['true', 'Hidden']].map(([v, label]) =>
      `<button class="btn ${v === REVIEW_FILTER ? 'bp' : 'bg'}" style="font-size:12px;" onclick="loadAdminServiceReviews('${v}')">${label}</button>`).join('');
    el.innerHTML = `<div style="display:flex;gap:8px;margin-bottom:14px;">${tabs}</div>`
      + (data.length ? data.map(reviewRowHtml).join('')
        : `<div style="color:var(--stone);font-size:13px;padding:20px 0;">No ${REVIEW_FILTER === 'true' ? 'hidden' : 'public'} reviews.</div>`);
  } catch (err) {
    console.error('Failed to load service reviews:', err);
    el.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Unable to load reviews right now.</div>';
  }
}

export function reviewRowHtml(r) {
  const id = Number(r.id);
  const stars = '★'.repeat(Number(r.rating) || 0) + '☆'.repeat(5 - (Number(r.rating) || 0));
  const when = r.reviewed_at ? new Date(r.reviewed_at).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  return `<div class="ad-svc-review" data-review-id="${id}" style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;margin-bottom:10px;">
    <div style="font-weight:600;font-size:13.5px;"><span style="color:#C8A84B;">${stars}</span> · ${escapeHtml(r.provider_name || 'Unknown provider')} · ${escapeHtml(r.service_category || '')}</div>
    <div style="font-size:12px;color:var(--stone);margin-top:3px;">By ${escapeHtml(r.reviewer_name || 'Client')}${r.reviewer_email ? ' (' + escapeHtml(r.reviewer_email) + ')' : ''} · ${escapeHtml(when)} · ${escapeHtml(r.reference || '')}</div>
    ${r.review ? `<div style="font-size:13px;margin-top:8px;">${escapeHtml(r.review)}</div>` : '<div style="font-size:12px;color:var(--stone);margin-top:8px;">Rating only, no written review.</div>'}
    ${r.review_reply ? `<div style="font-size:12.5px;margin-top:6px;color:var(--stone);">Provider's reply: ${escapeHtml(r.review_reply)}</div>` : ''}
    ${r.review_hidden && r.review_hidden_reason ? `<div style="font-size:12px;margin-top:6px;color:var(--d-red,#C0392B);">Hidden: ${escapeHtml(r.review_hidden_reason)}</div>` : ''}
    <div style="margin-top:10px;">${r.review_hidden
      ? `<button class="btn bg" style="font-size:12px;" onclick="adminSetReviewHidden(${id}, false)">Show again</button>`
      : `<button class="btn bg" style="font-size:12px;" onclick="adminHideReview(${id})">Hide review</button>`}</div>
  </div>`;
}

export function adminHideReview(id) {
  const reason = window.prompt('Why hide this review? (kept in the audit log)', '');
  if (reason === null) return;
  if (!reason.trim()) { if (typeof window.T === 'function') window.T('Say why the review is hidden'); return; }
  adminSetReviewHidden(id, true, reason.trim());
}

export async function adminSetReviewHidden(id, hidden, reason) {
  try {
    const res = await fetch(`/api/admin/service-reviews/${Number(id)}`, {
      method: 'PATCH', headers: adAuthHeaders(), body: JSON.stringify({ hidden, reason: reason || '' }),
    });
    const data = await res.json().catch(() => ({}));
    if (typeof window.T === 'function') window.T(res.ok ? data.message : (data.error || 'Could not update the review'));
    await loadAdminServiceReviews();
  } catch (err) {
    console.error(err);
    if (typeof window.T === 'function') window.T('Unable to update. Check your connection and try again.');
  }
}
