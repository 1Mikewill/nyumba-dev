// A listing card's Contact button. The ways to reach the lister (a message on
// OMARI, WhatsApp) sit in a small menu under it. The menu lives on <body>
// because a card clips whatever sticks out of it.

let open = null; // { button, menu }

function close(refocus) {
  if (!open) return;
  open.menu.remove();
  open.button.setAttribute('aria-expanded', 'false');
  if (refocus) open.button.focus();
  open = null;
}

function place({ button, menu }) {
  const at = button.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = menu;
  const below = at.bottom + 6;
  // The phone's bottom bar covers the end of the screen.
  const floor = window.innerHeight - (document.getElementById('bnav')?.offsetHeight || 0) - 8;
  menu.style.left = Math.max(8, Math.min(at.left, document.documentElement.clientWidth - w - 8)) + 'px';
  menu.style.top = (below + h > floor ? at.top - h - 6 : below) + 'px';
}

export function toggleCardContact(button) {
  const again = open?.button === button;
  close();
  if (again) return;
  const menu = document.createElement('div');
  menu.className = 'pcontact-menu';
  menu.setAttribute('role', 'group');
  menu.setAttribute('aria-label', 'Ways to contact the lister');
  menu.append(button.nextElementSibling.content.cloneNode(true));
  // Capture, because the buttons stop their click; later, so it reaches them.
  menu.addEventListener('click', () => setTimeout(close), true);
  document.body.append(menu);
  open = { button, menu };
  button.setAttribute('aria-expanded', 'true');
  place(open);
  menu.firstElementChild.focus({ preventScroll: true });
}
window.toggleCardContact = toggleCardContact;

document.addEventListener('click', e => { if (open && !open.menu.contains(e.target)) close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(true); } });
// It follows its button when the page or a row of cards moves (a swiped row
// can still be settling when it opens), and goes once the button is out of sight.
function follow() {
  if (!open) return;
  const at = open.button.getBoundingClientRect();
  const middle = at.left + at.width / 2;
  if (!at.width || at.top < 0 || at.bottom > window.innerHeight || middle < 0 || middle > window.innerWidth) close();
  else place(open);
}
document.addEventListener('scroll', follow, { capture: true, passive: true });
window.addEventListener('resize', follow);

// One way to reach them needs no menu: that button takes Contact's place.
export function cardContactHtml(ways) {
  const list = ways.filter(Boolean);
  if (list.length < 2) return list.join('');
  return '<button type="button" class="pcta" aria-expanded="false" onclick="event.stopPropagation();toggleCardContact(this)">Contact <span aria-hidden="true">▾</span></button>'
    + '<template>' + list.join('') + '</template>';
}
