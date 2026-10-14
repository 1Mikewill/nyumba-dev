import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

// OMARI's own mortgage calculator (#m-mortg) is the only live calculation
// available -- no Kenyan bank publishes a mortgage-calculator API (verified
// this session: KCB Buni's only public API is funds transfer). These three
// links send a user to each bank's own official calculator instead, each in
// a new tab so OMARI stays open. Pinned here because the hrefs were each
// individually verified against the bank's real site before being added --
// a future edit changing one without re-verifying it is exactly the kind of
// silent drift this test exists to catch.
//
// Stanbic is deliberately labelled "Home Loans", not "Calculator": its page
// mentions a repayment calculator but that wasn't independently confirmed as
// a live interactive tool. Absa has no verified official calculator URL at
// all (only third-party/spam results turned up), so it's deliberately not
// linked rather than guessing one.

const read = p => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

describe('Mortgage Calculator modal -- "Compare other banks" links', () => {
  const indexHtml = read('index.html');

  it('links to each bank\'s real, verified page, not a guessed or placeholder URL', () => {
    expect(indexHtml).toMatch(/href="https:\/\/ke\.kcbgroup\.com\/products\/home-loan"/);
    expect(indexHtml).toMatch(/href="https:\/\/ke\.ncbagroup\.com\/mortgage-calculator\/"/);
    expect(indexHtml).toMatch(/href="https:\/\/www\.standardbank\.com\/kenya\/personal\/products-and-services\/borrow-for-your-needs\/see-all-home-loans\/home-loans"/);
  });

  it('never links an unverified Absa URL', () => {
    expect(indexHtml).not.toMatch(/href="[^"]*absa[^"]*"/i);
  });

  it('opens every bank link in a new tab with noopener, not inside OMARI itself', () => {
    const mortgModalStart = indexHtml.indexOf('id="m-mortg"');
    expect(mortgModalStart).toBeGreaterThan(-1);
    const mortgModal = indexHtml.slice(mortgModalStart, mortgModalStart + 4000);
    const bankLinks = [...mortgModal.matchAll(/<a\b[^>]*href="https:\/\/[^"]*(?:kcbgroup|ncbagroup|standardbank)[^"]*"[^>]*>/g)];
    expect(bankLinks).toHaveLength(3);
    for (const [tag] of bankLinks) {
      expect(tag).toMatch(/target="_blank"/);
      expect(tag).toMatch(/rel="noopener noreferrer"/);
    }
  });

  it('labels Stanbic by what was actually confirmed (Home Loans), not an unconfirmed "Calculator" claim', () => {
    const mortgModalStart = indexHtml.indexOf('id="m-mortg"');
    const mortgModal = indexHtml.slice(mortgModalStart, mortgModalStart + 4000);
    expect(mortgModal).toMatch(/Stanbic Home Loans/);
    expect(mortgModal).not.toMatch(/Stanbic Calculator/);
  });
});
