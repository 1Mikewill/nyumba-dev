import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Property Alerts was retired in favour of Property Requests (WI-13, then
// fix/retire-property-alerts for its leftover backend and dead links). These
// two marketing lines still promised the old feature -- and "Price-drop
// alerts" never existed at all -- so this pins the replacement copy in place.
// Property Requests really does notify: when a listing goes live, every open
// request matching its type, budget, bedrooms and county gets an in-app
// notification and an email (notifyMatchingRequests in
// server/routes/admin/listings.js), which is what the About copy now says.
const read = (rel) => fs.readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

describe('Property Requests copy replaces the retired Property Alerts claims', () => {
  it('the About page lists Property requests, not Property alerts', () => {
    const html = read('index.html');
    expect(html).toContain('<div class="abt-check-title">Property requests</div>');
    expect(html).toContain("Post what you're looking for and get notified the moment a matching listing goes live.");
    expect(html).not.toMatch(/abt-check-title">\s*Property alerts/i);
    expect(html).not.toContain('<!-- PROPERTY ALERTS -->');
  });

  it("the homepage Buyer & Renter card offers property requests, not a price-drop alert feature that doesn't exist", () => {
    const home = read('src/js/pages/home.js');
    expect(home).toContain('<li>Post property requests</li>');
    expect(home).not.toMatch(/price-drop alerts/i);
  });
});
