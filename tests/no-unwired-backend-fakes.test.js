import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

// Regression guard for the P1 "unwired backends" report (follow-up to the P0
// fake-payment report, same pattern at smaller scale): a real, working
// backend existed for Stays host tools, Emergency Service, and Land Enquiry,
// but the frontend showed fabricated data or a fake success toast instead of
// calling it.
//
// Land Enquiry (Finding B) turned out to be bigger than the report scoped:
// the #m-land modal read from PROPS[id]/AGENTS, a hardcoded mock dataset
// (fake agent keys like 'agt-jm', not real users.id), not real listings.
// Wiring "Send Enquiry" straight to createLeadForAgent() as scoped would
// have submitted a fake agentId. The real fix: the Land page already fetched
// real listings into #g-land (loadListingsGrid('g-land','land',...)), but
// realPropCard()'s action-button map had no 'land' entry, so no button ever
// rendered; server/routes/bookings.js's real "Enquire creates a CRM lead"
// logic was also rent-only. Both are now real for land too, via a new
// ORealLand()/submitLandEnquiry() pair that mirrors the existing OBuy/ORent
// pattern exactly, kept separate from the legacy mock-driven OLand() (still
// used by the property-detail modal, similar-properties panel, and map
// markers -- a separate, wider, not-yet-fixed instance of the same PROPS
// mock-data problem, out of scope here).

const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = {
  'src/js/app.js': readFileSync(path.join(here, '..', 'src', 'js', 'app.js'), 'utf8'),
  'src/js/pages/services.js': readFileSync(path.join(here, '..', 'src', 'js', 'pages', 'services.js'), 'utf8'),
  // Real Emergency Service logic moved here during the Services Marketplace
  // extraction (WI-24) -- added so the "Emergency Service" checks below scan
  // where the code actually lives now, not just app.js's thin pass-throughs.
  'src/js/services-marketplace.js': readFileSync(path.join(here, '..', 'src', 'js', 'services-marketplace.js'), 'utf8'),
};
const BOOKINGS_ROUTE = readFileSync(path.join(here, '..', 'server', 'routes', 'bookings.js'), 'utf8');

describe('Stays "Host" tools stay wired to the real stays_ext.js endpoints', () => {
  const app = FILES['src/js/app.js'];

  it('calls the real pricing-suggestion, kra-report and host-dashboard endpoints', () => {
    expect(app).toMatch(/\/api\/stays\/ext\/pricing-suggestion\//);
    expect(app).toMatch(/\/api\/stays\/ext\/kra-report/);
    expect(app).toMatch(/\/api\/stays\/ext\/host-dashboard/);
  });

  it('never reintroduces the fabricated pricing/KRA figures', () => {
    // These exact fake numbers were hard-coded regardless of listing or year
    // selected -- their return would mean the mock took over again.
    expect(app).not.toMatch(/142,000/);
    expect(app).not.toMatch(/1,704,000/);
    expect(app).not.toMatch(/153,360/);
    expect(app).not.toMatch(/const mockData/);
  });

  it('never reintroduces the false "exported as PDF" claim with no real export', () => {
    expect(app).not.toMatch(/KRA report exported as PDF/);
  });
});

describe('Emergency Service stays wired to the real booking flow', () => {
  const app = FILES['src/js/app.js'];
  const services = FILES['src/js/pages/services.js'];
  // WI-24 moved the real Emergency Service implementation out of app.js;
  // app.js now holds only thin pass-throughs. Checks below that care about
  // real behavior (not just a call-site signature) scan this file too.
  const svcMarketplace = FILES['src/js/services-marketplace.js'];

  it('never reintroduces the fake "Dispatching..." toast with no real request', () => {
    expect(app).not.toMatch(/🚨 Dispatching \$\{labels/);
    expect(svcMarketplace).not.toMatch(/🚨 Dispatching \$\{labels/);
  });

  it('routes emergency category buttons through the real provider flow', () => {
    // EMERGENCY_CATEGORY_SKILL is the real object; it moved to
    // services-marketplace.js with the rest of the implementation (app.js
    // only mentions the name in a comment now, which would let this
    // assertion pass even if the real object were deleted -- check where
    // the real thing actually lives).
    expect(svcMarketplace).toMatch(/EMERGENCY_CATEGORY_SKILL/);
    expect(app).toMatch(/_pendingEmergencyBooking/);
    expect(app).toMatch(/function\s+openEmergencyBooking\s*\(/);
    expect(app).toMatch(/function\s+bookProvider\s*\(/);
    expect(app).toMatch(/function\s+submitServiceRequest\s*\(/);
    // app.js's own openEmergencyBooking/bookProvider/submitServiceRequest
    // are now 2-line pass-throughs (a test-pinning workaround, same shape as
    // startStkPayment's) -- confirm the real implementations they delegate
    // to actually exist in services-marketplace.js too, not just a
    // same-named stub. (app.js imports these under a leading-underscore
    // alias to avoid colliding with its own pass-through names -- that
    // alias is local to app.js's import statement, not their real name.)
    expect(svcMarketplace).toMatch(/export\s+function\s+openEmergencyBooking\s*\(/);
    expect(svcMarketplace).toMatch(/export\s+function\s+bookProvider\s*\(/);
    expect(svcMarketplace).toMatch(/export\s+async\s+function\s+submitServiceRequest\s*\(/);
  });

  it('never reintroduces the fake WhatsApp hotline number', () => {
    expect(services).not.toMatch(/254700000000/);
  });

  // Found by manual trace, not by the original implementation: the pending-
  // emergency flag is set before switching to the Providers tab and only
  // consumed by the next bookProvider() call. Without a reset on tab switch,
  // clicking an emergency category, then leaving without booking, then
  // opening a completely unrelated provider later would silently pre-check
  // that unrelated booking as an emergency too.
  it('clears the pending-emergency flag on every tab switch, not just when consumed', () => {
    const fnMatch = app.match(/function setSvcTab\(tab\) \{([\s\S]*?)\n\}/);
    expect(fnMatch, 'setSvcTab() should exist').toBeTruthy();
    expect(fnMatch[1]).toMatch(/_pendingEmergencyBooking = false;/);
  });
});

describe('Land Enquiry stays wired to real listings, not the mock PROPS array', () => {
  const app = FILES['src/js/app.js'];

  it('gives the Land page grid a real, backend-backed enquire action', () => {
    expect(app).toMatch(/function\s+ORealLand\s*\(/);
    expect(app).toMatch(/function\s+submitLandEnquiry\s*\(/);
    expect(app).toMatch(/land:\s*\{label:'Enquire',\s*fn:'ORealLand'\}/);
  });

  it('reads the real listing (REAL_PROPERTIES_CACHE), not the mock PROPS object', () => {
    const fnMatch = app.match(/function ORealLand\(id\)\{([\s\S]*?)\n\}/);
    expect(fnMatch, 'ORealLand() should exist').toBeTruthy();
    const body = fnMatch[1];
    expect(body).toMatch(/REAL_PROPERTIES_CACHE\[id\]/);
    expect(body).not.toMatch(/\bPROPS\[id\]/);
  });

  it('never reintroduces the fake "Enquiry sent!" toast with no real request', () => {
    expect(app).not.toMatch(/CM\('m-land'\);T\('Enquiry sent! Agent will contact you within 24 hrs/);
  });

  it('files a real CRM lead for a land enquiry, the same way rent enquiries already do', () => {
    expect(BOOKINGS_ROUTE).toMatch(/type === 'rent' \|\| type === 'land'/);
    expect(BOOKINGS_ROUTE).toMatch(/createLeadForAgent/);
  });
});
