// The Account page, opened from the phone's bottom bar: the way to the
// dashboard first, then only the tools for this person's role, then their
// account. Signed-out visitors go to sign-in instead (router.js).
import { escapeHtml } from '../rendering.js';
import { toggleTheme } from '../ui-primitives.js';
import { dashboardPageForRole } from '../routing.js';

const TOUR = ['Property tours', 'Add or change walk-through photos', 'openTourPicker()'];
const TOOLS = {
  agent: ['Work tools', [['Agent dashboard', 'Leads, listings and viewings', "SP('agent-dashboard')"], ['Edit my agent card', 'What buyers see about you', 'openAgentCardEditor()'], TOUR]],
  landlord: ['Work tools', [['Landlord tools', 'Tenants, rent and units', "SP('landlord-dashboard')"], TOUR]],
  host: ['Work tools', [['Host tools', 'Bookings, prices and offers', "SP('host-dashboard')"], TOUR]],
  provider: ['Work tools', [['Provider tools', 'Service jobs and your profile', "SP('provider-dashboard')"]]],
  admin: ['Work tools', [['Admin dashboard', 'Listings, users and payments', "SP('admin-dashboard')"]]],
  buyer: ['Your activity', [['My enquiries', 'Questions you sent about properties', "SP('property-enquiries')"], ['My bookings', 'Stays and viewings', "SP('bookings')"]]],
};
const LISTERS = ['agent', 'landlord', 'host', 'admin'];

const row = ([name, about, action]) =>
  `<button type="button" class="acct-row" onclick="${action}"><span><strong>${name}</strong><small>${about}</small></span><i aria-hidden="true">›</i></button>`;
const group = (title, rows) => `<section><h2>${title}</h2><div class="acct-group">${rows.map(row).join('')}</div></section>`;

export function toolsForRole(role) {
  return TOOLS[role] || TOOLS.buyer;
}

export function renderMyAccountPage() {
  const root = document.getElementById('my-account');
  const user = window.currentUser;
  if (!root || !user) return;
  const [title, tools] = toolsForRole(user.role);
  const mine = [
    ...(LISTERS.includes(user.role) ? [['List a property', 'Free, with an optional property tour', "SP('list-property')"]] : []),
    ['Profile and security', 'Name, phone, photo and notifications', 'openAccountPanel()'],
    ['Change password', 'We email you a link to set a new one', "SP('forgot-password')"],
    ['Appearance', 'Switch between light and dark', 'switchAppearance()'],
  ];
  root.innerHTML = `<div class="acct">
    <h1>Account</h1><p>${escapeHtml(user.name || '')}</p>
    <button type="button" class="acct-dash" onclick="SP('${dashboardPageForRole(user.role)}')"><span><strong>My dashboard</strong><small>Everything you manage on OMARI</small></span><b>Open</b></button>
    ${group(title, tools)}
    ${group('Your account', mine)}
    <button type="button" class="btn bg acct-out" onclick="handleSignOut()">Sign out</button>
  </div>`;
}

window.switchAppearance = toggleTheme;
