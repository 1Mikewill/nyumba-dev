import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { toastDuration, apiErrorText } from '../src/js/ui-primitives.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

describe('messages people can read', () => {
  it('keeps a short toast short and gives a long one time to be read', () => {
    expect(toastDuration('Saved ✓')).toBe(3200);
    expect(toastDuration('x'.repeat(120))).toBe(7200);
    expect(toastDuration('x'.repeat(400))).toBe(10000);
    expect(toastDuration(null)).toBe(3200);
  });

  it('shows the server\'s reason for a 4xx, and a plain fallback for a 5xx or non-JSON reply', async () => {
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    expect(await apiErrorText(json(400, { error: 'That phone number is already in use' }), 'fallback')).toBe('That phone number is already in use');
    expect(await apiErrorText(json(500, { error: 'Must supply api_key' }), 'fallback')).toBe('fallback');
    expect(await apiErrorText(new Response('<html>Bad gateway</html>', { status: 404 }), 'fallback')).toBe('fallback');
    expect(await apiErrorText(json(403, {}), 'fallback')).toBe('fallback');
  });

  it('leaves the response body readable for the caller', async () => {
    const res = new Response(JSON.stringify({ error: 'Nope' }), { status: 400 });
    await apiErrorText(res, 'fallback');
    expect((await res.json()).error).toBe('Nope');
  });
});

// Regression guards for the specific silent failures this change fixed.
describe('no failure passes as "nothing here"', () => {
  it('no admin list turns a failed request into an empty table', () => {
    const files = readdirSync(path.join(root, 'src/js')).filter(f => f.startsWith('admin-') && f.endsWith('.js'));
    const offenders = files.filter(f => /res\.ok \? await res\.json\(\) : \{ data: \[\], total: 0/.test(read(`src/js/${f}`)));
    expect(offenders).toEqual([]);
  });

  it('listing photo uploads that fail are reported, not only logged', () => {
    const app = read('src/js/app.js');
    expect(app).not.toMatch(/if\(!photoRes\.ok\) console\.error\('Photo upload failed for listing'/);
    expect(app).not.toMatch(/if\(!pRes\.ok\) console\.error\('Photo upload failed for unit type'/);
    expect(app).toMatch(/Photos did not upload for: /);
  });

  it('balances that fail to load say so on every dashboard', () => {
    for (const [file, id] of [
      ['src/js/landlord.js', 'ldp-balance-available'],
      ['src/js/agent-crm.js', 'comm-balance-available'],
      ['src/js/pages/provider-dashboard.js', 'pd-earnings-month'],
      ['src/js/pages/host-dashboard.js', 'hd-bal-available'],
    ]) {
      expect(read(file)).toMatch(new RegExp(`balanceLoadFailed\\(\\['${id}'`));
    }
  });

  it('a licence status that fails to load is not shown as "not registered"', () => {
    expect(read('src/js/agent-crm.js')).not.toMatch(/renderEARBStatus\(\{ status: 'not_registered' \}\)/);
  });
});
