// Dots, "1 of 3" and arrows for a row of cards that swipes sideways. They show
// only when there is something to swipe to, so a grid that fits (the same row
// on a wide screen) has none.

const cards = row => Array.from(row.children).filter(c => c.offsetWidth > 0);

function current(row, list) {
  if (row.scrollLeft + row.clientWidth >= row.scrollWidth - 4) return list.length - 1;
  const start = list[0].offsetLeft;
  let best = 0;
  list.forEach((c, i) => {
    if (Math.abs(c.offsetLeft - start - row.scrollLeft) < Math.abs(list[best].offsetLeft - start - row.scrollLeft)) best = i;
  });
  return best;
}

export function watchSwipeRow(row, nav) {
  if (!row || !nav) return;
  nav.innerHTML = '<div class="swipe-at"><span class="swipe-dots" aria-hidden="true"></span><span class="swipe-count" aria-live="polite"></span></div>'
    + '<div class="swipe-btns"><button type="button" data-step="-1" aria-label="Previous listing">‹</button><button type="button" data-step="1" aria-label="Next listing">›</button></div>';
  const dots = nav.querySelector('.swipe-dots');
  const count = nav.querySelector('.swipe-count');
  let frame = 0;

  function update() {
    frame = 0;
    const list = cards(row);
    const swipes = list.length > 1 && row.scrollWidth > row.clientWidth + 4;
    nav.hidden = !swipes;
    if (!swipes) return;
    const at = current(row, list);
    const text = `${at + 1} of ${list.length}`;
    if (count.textContent !== text) count.textContent = text;
    dots.innerHTML = list.length <= 8 ? list.map((_, i) => `<i${i === at ? ' class="on"' : ''}></i>`).join('') : '';
  }
  const queue = () => { if (!frame) frame = requestAnimationFrame(update); };

  row.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  new MutationObserver(queue).observe(row, { childList: true });
  nav.addEventListener('click', e => {
    const step = e.target.closest('[data-step]');
    const list = cards(row);
    if (!step || !list.length) return;
    const to = list[Math.max(0, Math.min(list.length - 1, current(row, list) + Number(step.dataset.step)))];
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollTo({ left: to.offsetLeft - list[0].offsetLeft, behavior: calm ? 'auto' : 'smooth' });
  });
  update();
}
