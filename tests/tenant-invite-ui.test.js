import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ui = vi.hoisted(() => ({ navigate: vi.fn(), T: vi.fn() }));
vi.mock('../src/js/ui-primitives.js', () => ui);

let body;
beforeEach(() => {
  vi.resetModules();
  ui.navigate.mockReset();
  ui.T.mockReset();
  body = { innerHTML: '' };
  vi.stubGlobal('window', {
    location: { search: '?claim_invite=secret-token', pathname: '/' },
    history: { replaceState: vi.fn() },
    currentUser: null,
  });
  vi.stubGlobal('document', {
    readyState: 'loading',
    addEventListener: vi.fn(),
    getElementById: id => id === 'claim-invite-body' ? body : null,
  });
  vi.stubGlobal('localStorage', { getItem: () => 'auth-token' });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('tenant invitation page', () => {
  it('captures the token and shows sign-in choices without exposing untrusted markup', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, json: async () => ({ email: 'tenant@example.com', landlord_name: '<script>', tenant_name: 'Jane' }),
    })));
    const page = await import('../src/js/tenant-invite.js');
    expect(window.history.replaceState).toHaveBeenCalledWith(undefined, '', '/');
    expect(page.hasClaimInviteToken()).toBe(true);
    await page.renderClaimInvitePage();
    expect(body.innerHTML).toContain('Sign in');
    expect(body.innerHTML).toContain('&lt;script&gt;');
    expect(body.innerHTML).not.toContain('<script>');
  });

  it('asks a different account to sign out and allows the invited account to accept', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, json: async () => ({ email: 'tenant@example.com', landlord_name: 'Grace' }),
    })));
    const page = await import('../src/js/tenant-invite.js');
    window.currentUser = { email: 'other@example.com' };
    await page.renderClaimInvitePage();
    expect(body.innerHTML).toContain('Sign out');
    window.currentUser = { email: 'Tenant@example.com' };
    await page.renderClaimInvitePage();
    expect(body.innerHTML).toContain('Accept invite');
    await page.handleClaimInvite();
    expect(fetch).toHaveBeenLastCalledWith('/api/tenant-invites/secret-token/claim', {
      method: 'POST', headers: { Authorization: 'Bearer auth-token' },
    });
    expect(page.hasClaimInviteToken()).toBe(false);
    expect(ui.navigate).toHaveBeenCalledWith('my-tenancy');
  });
});
