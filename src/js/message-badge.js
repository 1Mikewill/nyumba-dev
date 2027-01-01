// Red unread-message count on the Messages button.
//
// In-app messages no longer go to the notifications bell
// (server/routes/messages.js); instead the nav's Messages button carries a
// red count of messages waiting to be read, and so does the Messages item in
// the phone menu (where a red dot on the menu button points to it). The count
// comes from GET /api/messages/unread-count and is refreshed:
//   - when the session starts or ends (updateProfileDisplay, app.js),
//   - the moment a message arrives (the live socket's message:new event),
//   - after messages are marked read (messages.js),
//   - when the tab comes back into view, and once a minute as a fallback for
//     a socket that dropped.

import { crmAuthHeaders } from './ui-primitives.js';

const POLL_MS = 60000;
let boundSocket = null;
let pollTimer = null;
let visibilityBound = false;
let requestSeq = 0;

// Also used by the notification bells (updateNotifBadge, app.js).
export function setBadge(el, count) {
  if (!el) return;
  el.textContent = count > 99 ? '99+' : String(count);
  el.hidden = !(count > 0);
}

function render(count) {
  setBadge(document.getElementById('nav-messages-badge'), count);
  setBadge(document.getElementById('nav-messages-badge-mobile'), count);
  setBadge(document.getElementById('bnav-messages-badge'), count);
  const dot = document.getElementById('nav-menu-msg-dot');
  if (dot) dot.hidden = !(count > 0);
  // The Messages item in the host, agent and provider dashboards' side menus
  // (.ldp-badge sets its own display, so hide it with style, not hidden).
  ['hd-badge-msgs', 'agp-badge-msgs', 'pd-badge-msgs'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = count > 99 ? '99+' : String(count);
    el.style.display = count > 0 ? '' : 'none';
  });
  const label = count > 0 ? `Messages, ${count} unread` : 'Messages';
  ['nav-messages-btn', 'nav-messages-btn-mobile', 'bnav-messages'].forEach(id => {
    const btn = document.getElementById(id);
    if (btn) btn.setAttribute('aria-label', label);
  });
}

export async function refreshMessageBadge() {
  const seq = ++requestSeq;
  const signedIn = !!window.currentUser;
  // The phone menu's Messages item is signed-in only, like Profile beside it.
  const mobileItem = document.getElementById('nav-messages-btn-mobile');
  if (mobileItem) mobileItem.style.display = signedIn ? '' : 'none';
  if (!signedIn) { render(0); return 0; }
  try {
    const res = await fetch('/api/messages/unread-count', { headers: crmAuthHeaders() });
    if (!res.ok) return null;
    const data = await res.json();
    if (seq !== requestSeq) return null; // a newer refresh already answered
    const count = Number(data.count) || 0;
    render(count);
    return count;
  } catch (err) {
    return null; // keep whatever count is showing; the next refresh retries
  }
}

function onMessageEvent() { refreshMessageBadge(); }

function bindSocket() {
  const socket = typeof window.getLiveSocket === 'function' ? window.getLiveSocket() : null;
  if (socket === boundSocket) return;
  if (boundSocket) {
    boundSocket.off('message:new', onMessageEvent);
    boundSocket.off('connect', onMessageEvent);
  }
  boundSocket = socket;
  if (boundSocket) {
    boundSocket.on('message:new', onMessageEvent);
    boundSocket.on('connect', onMessageEvent);
  }
}

// Called on every sign-in, session restore and sign-out.
export function watchMessageBadge() {
  if (!visibilityBound) {
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && window.currentUser) refreshMessageBadge();
    });
  }
  clearInterval(pollTimer);
  pollTimer = null;
  if (window.currentUser) {
    bindSocket();
    pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && window.currentUser) refreshMessageBadge();
    }, POLL_MS);
  } else if (boundSocket) {
    boundSocket.off('message:new', onMessageEvent);
    boundSocket.off('connect', onMessageEvent);
    boundSocket = null;
  }
  refreshMessageBadge();
}
