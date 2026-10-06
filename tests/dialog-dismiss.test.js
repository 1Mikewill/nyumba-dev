import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

// Guards the two dialogs that close on a click outside them and on Escape: the account panel and
// the provider profile dialog. Other dialogs deliberately stay open on a click outside (payment steps).

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(path.join(here, '..', ...p), 'utf8');
const account = read('src', 'js', 'account-panel.js');
const provider = read('src', 'js', 'pages', 'provider-dashboard.js');

describe('dialogs close on a click outside and on Escape', () => {
  it('the account panel closes when the dark area outside it is clicked', () => {
    expect(account).toMatch(/el\.addEventListener\('click', \(e\) => \{ if \(e\.target === el\) CM\(PANEL_ID\); \}\);/);
  });

  it('the account panel closes on Escape only while it is open', () => {
    expect(account).toMatch(/e\.key === 'Escape' && el\.classList\.contains\('op'\)\) CM\(PANEL_ID\)/);
  });

  it('the provider profile dialog closes on a click outside it and on Escape', () => {
    expect(provider).toMatch(/dialog\.addEventListener\('click', \(e\) => \{ if \(e\.target === dialog\) CM\('m-provider-profile'\); \}\);/);
    expect(provider).toMatch(/e\.key === 'Escape' && dialog\.classList\.contains\('op'\)\) CM\('m-provider-profile'\)/);
  });
});
