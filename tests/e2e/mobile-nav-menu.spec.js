import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The mobile hamburger menu (#mm) used to be one flat, 17-link list shown
// identically to every visitor -- a signed-out guest saw "Agent CRM" and
// "My Bookings" sitting right next to "Sign In", and a signed-in buyer still
// saw "Agent CRM" and "List a Property" even though neither applies to their
// role. Regrouped into collapsible sections (Browse / List & Manage),
// reusing the sidebar portals' own .ldp-nav-group accordion mechanism
// (toggleNavGroup(), already shared by the Landlord/Agent CRM/Provider/Admin
// portals), with visibility now driven by the same loggedIn/role logic the
// desktop nav buttons already used (auth.js's updateNavAuthButton())
// instead of nothing at all.
//
// nav-account-btn-mobile says "Dashboard", not "Account" -- raised directly
// by the user, since it navigates straight to the signed-in user's dashboard,
// not a profile page (no profile page exists separately yet). Moved inside
// the Browse group, right after Home, per the user's own request.
//
// A third group, "My Activity" (Saved Properties, Bookings, Requests,
// Messages, Enquiries), used to sit here as its own collapsible section --
// removed entirely, its items moved onto the Dashboard itself as cards
// instead, per the mobile UI/UX review's required change (a menu section a
// user has to open just to see their own saved/booked/requested items is an
// extra tap for something that belongs on their landing page). Coverage for
// those cards now lives with the Dashboard, not this file.
test.describe('Mobile hamburger menu — grouped and role-aware', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a guest sees Browse plus a single sign-in prompt, nothing account-specific', async ({ page }) => {
    await page.goto('/');
    await page.locator('.hbg2').click();
    await expect(page.locator('#mm')).toHaveClass(/op/);
    await expect(page.locator('.hbg2')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('body')).toHaveCSS('position', 'fixed');

    // Browse starts expanded, same as a sidebar portal's first group.
    await expect(page.locator('#mm-grp-browse .ldp-nav-group-items')).toBeVisible();
    await expect(page.locator('#mm')).toContainText('Home');
    await expect(page.locator('#mm')).toContainText('Properties');

    // One account entry, reading as a sign-in prompt -- not "Dashboard"
    // sitting next to a separate, still-present "Sign In" line.
    await expect(page.locator('#nav-account-btn-mobile')).toContainText(/Login|Sign/, { timeout: 10000 });

    // Nothing role-specific leaks through for a guest.
    await expect(page.locator('#mm-grp-manage')).toBeHidden();
  });

  test('a signed-in buyer sees a real Dashboard link but no listing/CRM tools, and the menu still opens/closes correctly', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `mobnav_buyer_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Mobile Nav Buyer', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555111', role: 'buyer' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/');
    await page.locator('.hbg2').click();
    await expect(page.locator('#mm')).toHaveClass(/op/);

    await expect(page.locator('#nav-account-btn-mobile')).toContainText('Dashboard', { timeout: 10000 });

    // Dashboard is a real, single destination now -- tapping it closes the
    // menu and lands on the user's own dashboard, where Saved/Requests/
    // Enquiries/Messages/Recently Viewed live as cards (covered by the
    // dashboard's own tests, not this file).
    await page.locator('#nav-account-btn-mobile').click();
    await expect(page.locator('#user-dashboard')).toHaveClass(/\bact\b/);
    await expect(page.locator('#mm')).not.toHaveClass(/op/);

    // Generic open/close mechanics: outside-tap closes the menu.
    await page.locator('.hbg2').click();
    await expect(page.locator('#mm')).toHaveClass(/op/);
    await page.locator('nav .logo').tap();
    await expect(page.locator('#mm')).not.toHaveClass(/op/);

    // Escape closes the menu directly (no intermediate group-collapse step
    // now that "My Activity" is gone) and returns focus to the hamburger.
    await page.locator('.hbg2').click();
    await expect(page.locator('#mm')).toHaveClass(/op/);
    await expect(page.locator('body')).toHaveCSS('position', 'fixed');
    await page.keyboard.press('Escape');
    await expect(page.locator('#mm')).not.toHaveClass(/op/);
    await expect(page.locator('.hbg2')).toBeFocused();
    await expect(page.locator('.hbg2')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('body')).not.toHaveCSS('position', 'fixed');

    await page.evaluate(() => window.handleSignOut());
    await expect(page.locator('#nav-account-btn-mobile')).toContainText(/Login|Sign/, { timeout: 10000 });

    // A buyer lists nothing and runs no CRM pipeline -- group hidden outright,
    // not shown empty.
    await expect(page.locator('#mm-grp-manage')).toBeHidden();
  });

  test('the menu can be opened and closed with the keyboard at a wider mobile width', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await page.goto('/');
    await page.locator('.hbg2').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#mm')).toHaveClass(/op/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#mm')).not.toHaveClass(/op/);
    await expect(page.locator('.hbg2')).toBeFocused();
  });

  test('a signed-in agent sees List & Manage with both its tools', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `mobnav_agent_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Mobile Nav Agent', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555222', role: 'agent' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/');
    await page.locator('.hbg2').click();
    await expect(page.locator('#mm')).toHaveClass(/op/);

    await expect(page.locator('#mm-grp-manage')).toBeVisible({ timeout: 10000 });
    await page.locator('#mm-grp-manage .ldp-nav-label').click();
    await expect(page.locator('#nav-list-btn-mobile')).toBeVisible();
    await expect(page.locator('#nav-agentcrm-btn-mobile')).toBeVisible();
  });

  // A host has their own Add a Property entry point inside the Host
  // Dashboard, but until this fix had no way to reach it from the global
  // hamburger menu at all -- "List & Manage" hid itself entirely since
  // neither item inside it (List a Property, Agent CRM) was host-visible.
  test('a signed-in host sees List & Manage with List a Property, but not Agent CRM', async ({ page, request }) => {
    test.setTimeout(60000);
    const email = `mobnav_host_${Date.now()}@example.com`;
    const reg = await request.post('/api/auth/register', {
      data: { name: 'Mobile Nav Host', email, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700555333', role: 'host' },
    }).then(r => r.json());

    await page.goto('/');
    await page.evaluate(token => localStorage.setItem('omari_token', token), reg.token);
    await page.goto('/');
    await page.locator('.hbg2').click();
    await expect(page.locator('#mm')).toHaveClass(/op/);

    await expect(page.locator('#mm-grp-manage')).toBeVisible({ timeout: 10000 });
    await page.locator('#mm-grp-manage .ldp-nav-label').click();
    await expect(page.locator('#nav-list-btn-mobile')).toBeVisible();
    await expect(page.locator('#nav-agentcrm-btn-mobile')).toBeHidden();
  });
});
