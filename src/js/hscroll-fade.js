// Scroll-aware edge fades for .hscroll-fade strips (kanban, tab rows, wide
// tables). Each strip gets data-fade="start" | "end" | "both", or none, from
// where it is scrolled, and the CSS fades only the sides with more to see. A
// strip that fits, or sits at one end, no longer has its first or last column
// faded for nothing.

const SLACK = 2; // px of rounding to ignore at either end

export function updateFade(el) {
  const max = el.scrollWidth - el.clientWidth;
  let state = '';
  if (max > SLACK) {
    const start = el.scrollLeft > SLACK;
    const end = el.scrollLeft < max - SLACK;
    state = start && end ? 'both' : start ? 'start' : end ? 'end' : '';
  }
  if (state) { if (el.dataset.fade !== state) el.dataset.fade = state; } else if (el.dataset.fade) delete el.dataset.fade;
}

function updateAll() {
  document.querySelectorAll('.hscroll-fade').forEach(el => {
    updateFade(el);
    if (resizeObserver && !el.__fadeObserved) { el.__fadeObserved = true; resizeObserver.observe(el); }
  });
}

let queued = false;
function queueUpdateAll() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; updateAll(); });
}

const resizeObserver = typeof ResizeObserver === 'function'
  ? new ResizeObserver(entries => entries.forEach(e => updateFade(e.target)))
  : null;

export function initHscrollFades() {
  if (typeof document === 'undefined' || initHscrollFades.done) return;
  initHscrollFades.done = true;
  document.addEventListener('scroll', e => {
    const el = e.target;
    if (el && el.classList && el.classList.contains('hscroll-fade')) updateFade(el);
  }, { capture: true, passive: true });
  window.addEventListener('resize', queueUpdateAll, { passive: true });
  // Strips are rendered and re-rendered by page code (a kanban refill, a new
  // table), so recheck whenever the page's content changes.
  new MutationObserver(queueUpdateAll).observe(document.body, { childList: true, subtree: true });
  queueUpdateAll();
}

if (typeof document !== 'undefined') {
  if (document.body) initHscrollFades();
  else document.addEventListener('DOMContentLoaded', initHscrollFades, { once: true });
}
