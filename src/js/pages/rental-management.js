// Public page about OMARI's landlord tools, so people looking for a rental
// management system can find it without signing in first. The features, price
// and questions come from shared/site-pages.js (shown under this by
// page-guide.js); this adds the heading and the way in.
import { SECTIONS } from '../../../shared/site-pages.js';
import { landlordMonthlyPrice } from '../../../shared/plans.js';

const EXAMPLES = [1, 5, 20, 50];

export function renderRentalManagementPage() {
  const root = document.getElementById('rental-management');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `<div class="rm-hero"><div>
      <h1>${SECTIONS.rental.h1}</h1>
      <p>Tenants, rent, reminders, repairs and income in one place. Your first unit is free.</p>
      <div class="rm-btns"><button type="button" class="btn bgo" onclick="signupAs('landlord')">Start free</button><a class="btn rm-alt" href="/for-rent" data-page-link>See rentals on OMARI</a></div>
    </div></div>
    <div class="rm-price"><h2>What it costs a month</h2>
      <table><thead><tr><th scope="col">Units you manage</th><th scope="col">Price a month</th></tr></thead>
      <tbody>${EXAMPLES.map(n => `<tr><td>${n} unit${n === 1 ? '' : 's'}</td><td>${landlordMonthlyPrice(n) ? 'KES ' + landlordMonthlyPrice(n).toLocaleString('en-KE') : 'Free'}</td></tr>`).join('')}</tbody></table></div>`;
}
