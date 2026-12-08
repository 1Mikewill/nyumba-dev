// The ops board's cards and columns (state and requests stay in app.js).
// Pure functions that return markup, so they can be tested without a browser.

import { escapeHtml } from './rendering.js';

// Matches a title, or a work item's number typed as "80", "WI-80" or "wi 80".
export function opsMatches(item, query) {
  const wanted = String(query || '').trim().toLowerCase();
  if (!wanted) return true;
  const number = wanted.match(/^(?:wi[\s-]*)?(\d+)$/);
  if (number && String(item.id) === number[1]) return true;
  return String(item.title || '').toLowerCase().includes(wanted);
}

// An item's written history, oldest first. Status changes are left out: the
// column the card is in already says where it stands.
export function opsNotesHtml(events) {
  const rows = (events || []).filter(e => e.type !== 'status_change').map(event => {
    const payload = event.payload || {};
    const sha = payload.sha ? String(payload.sha).slice(0, 7) : '';
    const text = payload.message || (sha ? 'Commit ' + sha : '');
    if (!text) return '';
    const when = new Date(event.created_at).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
    return '<div class="ops-note"><div class="ops-note-date">' + escapeHtml(when) + '</div>' + escapeHtml(text) + '</div>';
  }).join('');
  return rows || '<div class="ops-note">No notes on this item yet.</div>';
}

export function opsCardHtml(item, statuses, notes) {
  const id = Number(item.id);
  const open = notes !== undefined;
  const options = statuses.map(s =>
    '<option value="' + s.id + '"' + (s.id === item.status ? ' selected' : '') + '>' + s.label + '</option>').join('');
  return '<div class="ops-card" data-item="' + id + '">'
    + '<div class="ops-card-top"><span class="ops-card-zone">' + escapeHtml(item.zone_name) + '</span><span class="ops-card-id">WI-' + id + '</span></div>'
    + '<div class="ops-card-title">' + escapeHtml(item.title) + '</div>'
    + '<div class="ops-card-meta">'
      + '<span class="ops-card-kind">' + escapeHtml(item.kind) + '</span>'
      + '<span>' + (item.owner ? escapeHtml(item.owner) : '—') + '</span>'
    + '</div>'
    + '<button type="button" class="ops-notes-btn" aria-expanded="' + open + '" onclick="opsToggleNotes(' + id + ')">'
      + (open ? 'Hide notes' : 'Read notes') + '</button>'
    + (open ? '<div class="ops-notes">' + notes + '</div>' : '')
    + '<select onchange="opsUpdateStatus(' + id + ', this.value)">' + options + '</select>'
  + '</div>';
}

// Finished work piles up, so the Done column stays folded until asked for. A
// search always looks inside it.
export function opsColumnsHtml(items, statuses, { query = '', showDone = false, notesById = new Map() } = {}) {
  const searching = String(query).trim() !== '';
  return statuses.map(column => {
    const found = items.filter(item => item.status === column.id && opsMatches(item, query));
    const folded = column.id === 'done' && !showDone && !searching && found.length > 0;
    const cards = found.length
      ? found.map(item => opsCardHtml(item, statuses, notesById.get(item.id))).join('')
      : '<div class="ops-empty">' + (searching ? 'No match' : 'Nothing here') + '</div>';
    const fold = column.id === 'done' && found.length && !searching
      ? '<button type="button" class="ops-fold-btn" onclick="opsToggleDone()">' + (showDone ? 'Hide finished' : 'Show ' + found.length + ' finished') + '</button>'
      : '';
    return '<div class="ops-col" data-column="' + column.id + '">'
      + '<div class="ops-col-head"><span>' + column.label + '</span><span class="ops-col-count">' + found.length + '</span></div>'
      + fold
      + (folded ? '' : cards)
      + '</div>';
  }).join('');
}
