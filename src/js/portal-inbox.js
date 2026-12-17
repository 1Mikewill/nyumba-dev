// Messages and Notifications for the dashboards that didn't have them.
//
// Nothing here is a second messaging or notification system:
//   - The bell is another mounted copy of the shared notification panel
//     (app.js: NOTIFS, renderNotifList(), handleNotif(), clearAllNotifs()),
//     listed in app.js's NOTIF_LIST_TARGETS / NOTIF_EXTRA_BADGE_TARGETS under
//     the prefix given here (pd-, ad-).
//   - The Messages view borrows the one OMARI inbox (messages.js
//     mountInbox()), with its unread count on the side-menu item
//     (message-badge.js).

import { mountInbox } from './messages.js';

// Prefixes of every dashboard bell built here; app.js's handleNotif() closes
// them all after a notification is opened.
export const PORTAL_BELL_PREFIXES = ['pd', 'ad'];

export function portalBellHtml(prefix) {
  // A div like the other dashboards' bells: the panel inside holds its own
  // clickable items, which can't sit inside a <button>.
  return `<div class="ldp-icon-btn" id="${prefix}-notif-btn" role="button" tabindex="0" aria-label="Notifications" onclick="togglePortalNotifications('${prefix}', event)" onkeydown="if(event.key==='Enter'&&event.target===this)togglePortalNotifications('${prefix}', event)">
              🔔<div class="ldp-dot" id="${prefix}-notif-dot" style="display:none;"></div>
              <div class="ldp-notif-panel" id="${prefix}-notif-panel" onclick="event.stopPropagation()">
                <div class="notif-header">
                  <div class="notif-title">Notifications <span id="${prefix}-notif-count" style="background:var(--sur2);color:var(--stone);font-size:11px;padding:1px 7px;border-radius:20px;margin-left:5px;font-weight:600;">0</span></div>
                  <div class="notif-clear" role="button" tabindex="0" onclick="clearAllNotifs()" onkeydown="if(event.key==='Enter')clearAllNotifs()">Mark all read</div>
                </div>
                <div class="notif-list" id="${prefix}-notif-list"></div>
              </div>
            </div>`;
}

// A dashboard view holding the borrowed inbox. mountId is where it goes.
export function portalInboxViewHtml(viewId, mountId, subtitle) {
  return `<div class="ldp-view" id="${viewId}">
            <div style="margin-bottom:16px;">
              <div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--dark);">Messages</div>
              <div style="font-size:12px;color:var(--stone);margin-top:2px;">${subtitle}</div>
            </div>
            <div id="${mountId}"></div>
          </div>`;
}

export function openPortalInbox(mountId) {
  return mountInbox(mountId);
}
window.openPortalInbox = openPortalInbox;

function closeOutside(prefix) {
  return function onClick(e) {
    const panel = document.getElementById(prefix + '-notif-panel');
    const btn = document.getElementById(prefix + '-notif-btn');
    if (panel && !panel.contains(e.target) && (!btn || !btn.contains(e.target))) {
      panel.classList.remove('open');
    }
  };
}

export function togglePortalNotifications(prefix, e) {
  if (e) e.stopPropagation();
  const panel = document.getElementById(prefix + '-notif-panel');
  if (!panel) return;
  if (panel.classList.contains('open')) { panel.classList.remove('open'); return; }
  window.loadNotifications().then(window.renderNotifList);
  panel.classList.add('open');
  setTimeout(() => document.addEventListener('click', closeOutside(prefix), { once: true }), 0);
}
window.togglePortalNotifications = togglePortalNotifications;

export function closePortalNotifications() {
  PORTAL_BELL_PREFIXES.forEach(prefix => {
    document.getElementById(prefix + '-notif-panel')?.classList.remove('open');
  });
}
