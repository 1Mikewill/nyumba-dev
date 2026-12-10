import { test, expect } from '@playwright/test';

// The "Connect WhatsApp" button against a stand-in for Facebook's SDK. The
// stand-in copies the one rule that matters here: the real FB.login accepts a
// plain function only, and throws on an async one before opening anything.
const FAKE_SDK = `
  window.FB = {
    init() {},
    login(callback, options) {
      const kind = Object.prototype.toString.call(callback).slice(8, -1).toLowerCase();
      if (kind !== 'function') throw new Error('Expression is of type ' + kind + ', not function');
      if (window.__popupFails) throw new Error('popup failed');
      window.__loginOptions = options;
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://www.facebook.com',
        data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', data: { waba_id: '111' } }),
      }));
      callback({ authResponse: { code: 'signup-code' } });
    },
  };
  window.fbAsyncInit();
`;

async function openLeadSources(page, request) {
  const stamp = `${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const agent = await request.post('/api/auth/register', {
    data: { name: `WA Agent ${stamp}`, email: `wa_agent_${stamp}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true, phone: '0700123456', role: 'agent' },
  }).then(r => r.json());

  await page.route('https://connect.facebook.net/**', route => route.fulfill({
    contentType: 'application/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: FAKE_SDK,
  }));
  // Meta isn't configured in tests, so say it is.
  await page.route('**/api/whatsapp/status', route => route.fulfill({
    json: { configured: true, app_id: '1', graph_version: 'v25.0', config_id: 'cfg-1', connection: null, leads: 0 },
  }));

  await page.goto('/');
  await page.evaluate(t => localStorage.setItem('omari_token', t), agent.token);
  await page.goto('/agent-dashboard');
  await page.locator('#agp-nav-sources').click();
  await expect(page.locator('#wa-connect-btn')).toBeVisible({ timeout: 10000 });
}

test.describe('connect WhatsApp button', () => {
  test('opens the signup and sends the result to OMARI', async ({ page, request }) => {
    await openLeadSources(page, request);
    let sent;
    await page.route('**/api/whatsapp/connect', route => {
      sent = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: { message: 'WhatsApp connected.' } });
    });

    await page.locator('#wa-connect-btn').click();

    await expect.poll(() => sent).toEqual({ code: 'signup-code', waba_id: '111', phone_number_id: null });
    expect(await page.evaluate(() => window.__loginOptions.config_id)).toBe('cfg-1');
  });

  test('does not stay stuck when the signup cannot open', async ({ page, request }) => {
    await openLeadSources(page, request);
    await page.evaluate(() => { window.__popupFails = true; });

    await page.locator('#wa-connect-btn').click();

    await expect(page.getByText('WhatsApp signup couldn’t open')).toBeVisible();
    await expect(page.locator('#wa-connect-btn')).toBeEnabled();
    await expect(page.locator('#wa-connect-btn')).toHaveText('Connect WhatsApp');
  });
});
