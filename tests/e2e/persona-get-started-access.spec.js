import 'dotenv/config';
import { test, expect } from '@playwright/test';

// The homepage's "Who OMARI is for" cards each have a "Get Started as <role>"
// button. A signed-in user whose role doesn't match the card used to be
// bounced to their OWN dashboard (an agent clicking "Get Started as a Host"
// landed in the Agent CRM), which read as a broken link. They now get a
// plain "no access" message and stay on the homepage -- see
// personaEntryAction() in src/js/routing.js.
async function registerAgent(request) {
  const email = `persona_agent_${Date.now()}_${Math.floor(Math.random() * 1e6)}@example.com`;
  const res = await request.post('/api/auth/register', {
    data: { name: 'Persona Card Agent', email, password: 'Omari9!Falcon2', phone: '0700444555', role: 'agent', terms_accepted: true },
  });
  expect(res.ok()).toBeTruthy();
  return res.json();
}

async function openHomeSignedIn(page, token) {
  await page.goto('/');
  await page.evaluate(t => localStorage.setItem('omari_token', t), token);
  await page.goto('/');
  // Wait for the restored session to land before clicking, the same signal
  // the nav uses -- the Account button only shows the dashboard label once
  // window.currentUser is set.
  await page.waitForFunction(() => window.currentUser && window.currentUser.role === 'agent', null, { timeout: 10000 });
  await expect(page.locator('#home')).toHaveClass(/act/);
}

test.describe('"Get Started as <role>" cards respect the signed-in role', () => {
  test('an agent clicking "Get Started as a Host" is told they lack access and stays on the homepage', async ({ page, request }) => {
    const reg = await registerAgent(request);
    await openHomeSignedIn(page, reg.token);

    await page.getByRole('button', { name: 'Get Started as a Host →' }).click();

    await expect(page.locator('#toast')).toHaveText("Your Agent account doesn't have access to the Host Dashboard.");
    await expect(page.locator('#home')).toHaveClass(/act/);
    await expect(page.locator('#agent-dashboard')).not.toHaveClass(/act/);
    await expect(page.locator('#host-dashboard')).not.toHaveClass(/act/);
    await expect(page.locator('#signup')).not.toHaveClass(/act/);
    expect(new URL(page.url()).pathname).toBe('/');
  });

  test('the same holds for the landlord and provider cards', async ({ page, request }) => {
    const reg = await registerAgent(request);
    await openHomeSignedIn(page, reg.token);

    await page.getByRole('button', { name: 'Get Started as a Landlord →' }).click();
    await expect(page.locator('#toast')).toHaveText("Your Agent account doesn't have access to the Landlord Dashboard.");
    await expect(page.locator('#home')).toHaveClass(/act/);

    await page.getByRole('button', { name: 'Get Started as a Provider →' }).click();
    await expect(page.locator('#toast')).toHaveText("Your Agent account doesn't have access to the Provider Dashboard.");
    await expect(page.locator('#home')).toHaveClass(/act/);
    await expect(page.locator('#agent-dashboard')).not.toHaveClass(/act/);
  });

  test('an agent clicking their own card still goes to their dashboard', async ({ page, request }) => {
    const reg = await registerAgent(request);
    await openHomeSignedIn(page, reg.token);

    await page.getByRole('button', { name: 'Get Started as an Agent →' }).click();

    await expect(page.locator('#agent-dashboard')).toHaveClass(/act/, { timeout: 10000 });
  });

  test('a guest clicking "Get Started as a Host" still lands on signup with Host preselected', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Get Started as a Host →' }).click();

    await expect(page.locator('#signup')).toHaveClass(/act/, { timeout: 10000 });
    await expect(page.locator('#su-role')).toHaveValue('host');
  });
});
