import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

// Regression guard for the P0 fake-payment issue (OMARI_P0_Service_Payment_Issue_Report,
// zone "payments"): the Services "Book a Service" tab and the Interior Decor page both
// used to open a PIN-entry modal styled "Secured by Safaricom M-Pesa" that accepted any
// 4 digits and showed a fabricated "Payment confirmed" message without ever making a
// network request. Both surfaces were repointed at the real provider-marketplace flow
// (bookProvider -> submitServiceRequest -> payForServiceRequest -> startStkPayment),
// which already had full backend support. This test fails loudly if the fake modal or
// any of the functions that drove it are ever reintroduced, in the shipped source or a
// built bundle -- point FILES at a dist/ output instead if this repo starts shipping one.

const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = {
  'index.html': readFileSync(path.join(here, '..', 'index.html'), 'utf8'),
  'src/js/app.js': readFileSync(path.join(here, '..', 'src', 'js', 'app.js'), 'utf8'),
  // The real provider-booking/payment flow moved here during the Services
  // Marketplace extraction (WI-24) -- added so the "never reintroduces"
  // checks below (which loop over every entry in FILES) actually scan where
  // bookProvider/submitServiceRequest/payForServiceRequest's real bodies
  // live now, not just app.js's thin pass-throughs.
  'src/js/services-marketplace.js': readFileSync(path.join(here, '..', 'src', 'js', 'services-marketplace.js'), 'utf8'),
};

describe('P0 fake service-payment flow stays deleted', () => {
  it('never reintroduces the fake #m-mpesa PIN modal or #m-svc quick-book modal', () => {
    expect(FILES['index.html']).not.toMatch(/id=["']m-mpesa["']/);
    expect(FILES['index.html']).not.toMatch(/id=["']m-svc["']/);
  });

  it('never reintroduces the functions that drove the fake flow', () => {
    for (const [name, src] of Object.entries(FILES)) {
      expect(src, `${name} should not define goMpesa()`).not.toMatch(/function\s+goMpesa\s*\(/);
      expect(src, `${name} should not define doPayComplete()`).not.toMatch(/function\s+doPayComplete\s*\(/);
      expect(src, `${name} should not define the old fake quick-book OS()`).not.toMatch(/function\s+OS\s*\(/);
    }
  });

  it('never reintroduces the SVCS/PROVS mock arrays that powered it', () => {
    for (const [name, src] of Object.entries(FILES)) {
      expect(src, `${name} should not define const SVCS`).not.toMatch(/\bconst\s+SVCS\s*=/);
      expect(src, `${name} should not define const PROVS`).not.toMatch(/\bconst\s+PROVS\s*=/);
    }
  });

  it('keeps every "Book Now"/"Book Consultation" entry point on the real flow', () => {
    const app = FILES['src/js/app.js'];
    // The two former fake-flow entry points -- Services "Book a Service" tab
    // and the Interior Decor page -- must both resolve to real, backend-backed
    // functions rather than a client-only mock. The Interior Decor page
    // itself was later retired entirely (its own cards were fabricated
    // content, not real listings -- Interior Design was already a real
    // Services category); openDecorBooking() survives as the real direct
    // entry point other callers (the footer link) still use.
    expect(app).toMatch(/function\s+loadBookProviders\s*\(/);
    expect(app).toMatch(/function\s+openDecorBooking\s*\(/);
    expect(app).toMatch(/function\s+bookProvider\s*\(/);
    expect(app).toMatch(/function\s+startStkPayment\s*\(/);
    // loadBookProviders()/bookProvider() are now 2-line pass-throughs in
    // app.js (WI-24 moved the real Services Marketplace flow out) -- confirm
    // the real implementations they delegate to actually exist, not just a
    // same-named stub that could hide a reintroduced fake behind it.
    const svcMarketplace = FILES['src/js/services-marketplace.js'];
    expect(svcMarketplace).toMatch(/export\s+async\s+function\s+loadBookProviders\s*\(/);
    expect(svcMarketplace).toMatch(/export\s+function\s+bookProvider\s*\(/);
  });
});
