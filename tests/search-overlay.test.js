import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

// Regression guard for two bugs in the hero search dropdown (initSearchOverlay in
// src/js/ui-utility.js, WI-26):
//  1. Clicking a result used an inline onclick="overlay.style.display=...", but
//     `overlay` is a local variable, not a global. The handler threw a
//     ReferenceError before OProp() ran, so the click did nothing.
//  2. The "See all results for ..." row was built with innerHTML and the raw
//     search box value, so typed text was parsed as markup (self-XSS).
// This test reads the source rather than running the DOM (the repo has no jsdom),
// so it pins the shape of the fix: real listeners, textContent for user text, and
// named wrappers in ui-primitives.js for the two app.js functions it calls.

const here = path.dirname(fileURLToPath(import.meta.url));
const utilitySrc = readFileSync(path.join(here, '..', 'src', 'js', 'ui-utility.js'), 'utf8');
const primitivesSrc = readFileSync(path.join(here, '..', 'src', 'js', 'ui-primitives.js'), 'utf8');

// Only the search overlay's body, not the whole file: the share, About, and
// legal modals elsewhere in ui-utility.js legitimately use inline handlers.
const start = utilitySrc.indexOf('export function initSearchOverlay(');
const end = utilitySrc.indexOf('export function openAbout(');
const overlayBody = utilitySrc.slice(start, end);

describe('hero search dropdown (initSearchOverlay)', () => {
  it('finds its function body', () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
  });

  it('builds its markup without inline onclick strings or innerHTML', () => {
    expect(overlayBody).not.toMatch(/onclick\s*=/);
    expect(overlayBody).not.toMatch(/onmouseenter\s*=/);
    expect(overlayBody).not.toMatch(/innerHTML/);
  });

  it('puts the typed query and property text in as text, not markup', () => {
    expect(overlayBody).toMatch(/all\.textContent\s*=\s*'See all results for "'\s*\+\s*inp\.value/);
    expect(overlayBody).toMatch(/name\.textContent\s*=\s*p\.n/);
    expect(overlayBody).toMatch(/badge\.textContent\s*=\s*p\.bdg/);
  });

  it('opens a result through a listener that calls the named wrapper, not a bare overlay reference', () => {
    expect(overlayBody).toMatch(/addEventListener\('click',\s*function\(\)\{\s*overlay\.style\.display='none';\s*openPropertyDetail\(id\);/);
    expect(overlayBody).toMatch(/all\.addEventListener\('click',\s*function\(\)\{\s*runFullSearch\(\);/);
  });

  it('imports both wrappers from ui-primitives.js and defines them there', () => {
    expect(utilitySrc).toMatch(/openPropertyDetail,\s*runFullSearch,?\s*\}\s*from '\.\/ui-primitives\.js'/);
    expect(primitivesSrc).toMatch(/export function openPropertyDetail\(id\)\{\s*return window\.OProp\(id\);\s*\}/);
    expect(primitivesSrc).toMatch(/export function runFullSearch\(\)\{\s*return window\.doSearch\(\);\s*\}/);
  });
});
