// ── TikTok Pixel: which ad visits turn into accounts ───────────────────────
// Our Privacy Policy (section 9) promises to ask before using advertising
// cookies, so nothing from TikTok loads until the visitor accepts. Only people
// who arrived from a TikTok ad are asked: nobody else is part of what the
// pixel measures, so nobody else needs the question.
//
// The pixel gets the page view, and the role picked when an account is
// created. It is never given a name, email, phone number or password.

// The id is public (every visitor's browser sees it), so it is not a secret.
// Left empty, this whole file does nothing.
const PIXEL_ID = 'DCRNF7RC77UFHOMKDM70';
// Never from localhost, previews or the browser tests: they would count as
// real visits in Ads Manager.
const LIVE_HOSTS = ['omariplatform.co.ke', 'www.omariplatform.co.ke'];
const CHOICE_KEY = 'omari_ad_cookies'; // 'yes' | 'no', absent until they choose

// An ad click carries TikTok's own click id, our own campaign tag, or both.
export function cameFromTikTok(search){
  const params = new URLSearchParams(search);
  return params.has('ttclid') || (params.get('utm_source') || '').toLowerCase() === 'tiktok';
}

// What to do for this visitor: 'load' the pixel, 'ask' first, or 'nothing'.
export function pixelAction({ pixelId, host, search, choice }){
  if(!pixelId || !LIVE_HOSTS.includes(host)) return 'nothing';
  if(choice === 'yes') return 'load';
  if(choice === 'no') return 'nothing';
  return cameFromTikTok(search) ? 'ask' : 'nothing';
}

function savedChoice(){
  try { return localStorage.getItem(CHOICE_KEY); } catch { return null; }
}
function saveChoice(choice){
  try { localStorage.setItem(CHOICE_KEY, choice); } catch { /* asked again next visit */ }
}

// TikTok's queue: calls made before its script arrives wait in the array, and
// the script replays them.
function loadPixel(){
  if(window.ttq || !PIXEL_ID || !LIVE_HOSTS.includes(window.location.hostname)) return;
  window.TiktokAnalyticsObject = 'ttq';
  const ttq = window.ttq = [];
  ttq.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie', 'holdConsent', 'revokeConsent', 'grantConsent'];
  ttq.setAndDefer = (target, method) => { target[method] = (...args) => { target.push([method, ...args]); }; };
  ttq.methods.forEach(method => ttq.setAndDefer(ttq, method));
  // TikTok's script looks a pixel up through this.
  ttq.instance = id => {
    const pixel = ttq._i[id] || [];
    ttq.methods.forEach(method => ttq.setAndDefer(pixel, method));
    return pixel;
  };
  const src = 'https://analytics.tiktok.com/i18n/pixel/events.js';
  ttq._i = { [PIXEL_ID]: [] };
  ttq._i[PIXEL_ID]._u = src;
  ttq._t = { [PIXEL_ID]: Date.now() };
  ttq._o = { [PIXEL_ID]: {} };
  const script = document.createElement('script');
  script.async = true;
  script.src = src + '?sdkid=' + encodeURIComponent(PIXEL_ID) + '&lib=ttq';
  document.head.appendChild(script);
  ttq.page();
}

function closeQuestion(){ document.getElementById('ad-cookies')?.remove(); }

function ask(){
  if(document.getElementById('ad-cookies')) return;
  const box = document.createElement('div');
  box.id = 'ad-cookies';
  box.className = 'ad-cookies';
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Advertising cookies');
  box.innerHTML = '<p>May we use a TikTok cookie to see if our ads work? It tells TikTok that you visited and whether you created an account.</p>'
    + '<div><button type="button" class="btn bp" data-choice="yes">Allow</button>'
    + '<button type="button" class="btn" data-choice="no">No thanks</button></div>';
  box.addEventListener('click', event => {
    const choice = event.target.closest('[data-choice]')?.dataset.choice;
    if(!choice) return;
    const wasLoaded = !!window.ttq;
    saveChoice(choice);
    closeQuestion();
    if(choice === 'yes') loadPixel();
    else if(wasLoaded){ window.ttq.revokeConsent(); window.ttq.disableCookie(); }
  });
  document.body.appendChild(box);
}

// The footer's "Ad cookies" link, for changing the answer later.
export function openAdCookieChoice(){ ask(); }

export function trackSignup(role){
  // Measuring must never get in the way of a signup that already succeeded.
  try { window.ttq?.track('CompleteRegistration', { content_name: role }); } catch { /* ignore */ }
}

export function startTikTokPixel(){
  const action = pixelAction({ pixelId: PIXEL_ID, host: window.location.hostname, search: window.location.search, choice: savedChoice() });
  if(action === 'load') loadPixel();
  if(action === 'ask') ask();
}
