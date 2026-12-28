// ── My Account panel ─────────────────────────────────────────────────────────
// One account panel for every role, opened from the profile avatar in each
// dashboard header. It replaces the old standalone account page in index.html.
//
// Only what the server stores is editable: name and phone, through PUT
// /api/auth/me, and whether they want messages from OMARI (the same endpoint,
// saved as soon as a box is ticked). Email is shown read-only. Push notifications and sign-out are the existing,
// working controls.
//
// Profile photos: verified agents and verified service providers can upload one
// here. Photos go live straight away, and anyone signed in can report one from a
// public card. The server enforces who may upload (see routes/avatars.js).

import { T, OM2, CM, crmAuthHeaders, normalizeKenyanPhone } from './ui-primitives.js';
import { avatarHtml } from './rendering.js';

const PANEL_ID = 'm-account';
// 'host' deliberately NOT included: canUploadPhoto() (server/routes/avatars.js)
// verifies via a role-specific profile table (agents/service_providers) that
// doesn't have a host equivalent yet in this first slice of the role -- adding
// it here without that would show an upload button that always 403s.
const PHOTO_ROLES = ['agent', 'provider'];
// Every avatar circle that shows the signed-in user. Each one is repainted after a
// photo changes, so the photo shows everywhere without a reload.
const AVATAR_TARGETS = ['agp-user-avatar', 'pd-user-avatar', 'ldp-user-avatar', 'ad-user-avatar', 'buyer-user-avatar', 'acct-initials'];

function authHeaders() {
  const token = localStorage.getItem('omari_token');
  return token ? { Authorization: 'Bearer ' + token } : {};
}

function ensurePanel() {
  let el = document.getElementById(PANEL_ID);
  if (el) return el;
  el = document.createElement('div');
  el.className = 'mo';
  el.id = PANEL_ID;
  el.innerHTML = `
    <div class="md" style="max-width:520px;">
      <div class="mh"><div class="mt">My Account</div><button class="mx" onclick="CM('m-account')">✕</button></div>
      <div class="mb">
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:18px;">
          <div class="ldp-avatar" id="acct-initials" style="width:52px;height:52px;font-size:18px;overflow:hidden;"></div>
          <div>
            <div id="acct-name-label" style="font-weight:700;font-size:15px;color:var(--dark);"></div>
            <div id="acct-email-label" style="font-size:12px;color:var(--stone);"></div>
          </div>
        </div>
        <div id="acct-photo-block" style="display:none;border-bottom:1px solid var(--bdr);padding-bottom:16px;margin-bottom:16px;">
          <div style="font-weight:600;font-size:13.5px;color:var(--dark);margin-bottom:6px;">Profile photo</div>
          <div style="font-size:12px;color:var(--stone);margin-bottom:10px;line-height:1.5;">Use a clear headshot of yourself. No logos, team photos or other people. It goes live straight away, and anyone can report it.</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <label class="btn bp" style="cursor:pointer;font-size:12px;">Upload photo
              <input type="file" id="acct-photo-input" accept="image/jpeg,image/png,image/webp" style="display:none;" onchange="uploadProfilePhoto(this.files[0]); this.value='';">
            </label>
            <button class="btn bg" id="acct-photo-remove" style="font-size:12px;display:none;" onclick="removeProfilePhoto()">Remove photo</button>
          </div>
        </div>
        <div class="fg"><label class="fl" for="acct-name">Full name</label><input class="fi" id="acct-name" autocomplete="name"></div>
        <div class="fg"><label class="fl" for="acct-phone">Phone (M-Pesa)</label><input class="fi" id="acct-phone" autocomplete="tel" placeholder="0712 345 678"></div>
        <div class="fg"><label class="fl" for="acct-email">Email</label><input class="fi" id="acct-email" disabled></div>
        <button class="btn bp" style="justify-content:center;width:100%;" onclick="saveAccountProfile()">Save Changes</button>
        <div style="margin-top:22px;border-top:1px solid var(--bdr);padding-top:16px;">
          <div style="font-weight:600;font-size:13.5px;color:var(--dark);margin-bottom:8px;">Push Notifications</div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <span class="push-status-text" style="font-size:13px;color:var(--dark);">🔕 Push notifications are off</span>
            <button type="button" class="btn bp push-toggle-btn" style="font-size:12px;padding:7px 14px;" onclick="togglePushNotifications()">Enable</button>
          </div>
        </div>
        <div style="margin-top:22px;border-top:1px solid var(--bdr);padding-top:16px;">
          <div style="font-weight:600;font-size:13.5px;color:var(--dark);margin-bottom:4px;">Messages from OMARI</div>
          <label class="acct-choice"><input type="checkbox" id="acct-news_email" onchange="saveNewsChoice(this,'news_email')"> News and offers by email</label>
          <label class="acct-choice"><input type="checkbox" id="acct-news_whatsapp" onchange="saveNewsChoice(this,'news_whatsapp')"> Messages on WhatsApp</label>
          <div style="font-size:12px;color:var(--stone);line-height:1.5;">You always get emails and notifications about your own account.</div>
        </div>
        <button class="btn bg" style="margin-top:18px;justify-content:center;width:100%;" onclick="CM('m-account');openDashboardForUser()">⊞ Go to Dashboard</button>
        <button class="btn bg" style="margin-top:10px;justify-content:center;width:100%;" onclick="handleSignOut()">Sign Out</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  // Clicking the dark area outside the panel closes it, as the other dialogs do.
  el.addEventListener('click', (e) => { if (e.target === el) CM(PANEL_ID); });
  // Escape closes it too. Registered once, because this function only builds the panel once.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.classList.contains('op')) CM(PANEL_ID);
  });
  return el;
}

function fillPanel() {
  const u = window.currentUser || {};
  const name = u.name || '';
  document.getElementById('acct-initials').innerHTML = avatarHtml(name, u.avatar_url);
  document.getElementById('acct-name-label').textContent = name || 'User';
  document.getElementById('acct-email-label').textContent = u.email || '';
  document.getElementById('acct-name').value = name;
  document.getElementById('acct-phone').value = u.phone || '';
  document.getElementById('acct-email').value = u.email || '';
  for (const key of ['news_email', 'news_whatsapp']) document.getElementById('acct-' + key).checked = !!u[key];
  document.getElementById('acct-photo-block').style.display = PHOTO_ROLES.includes(u.role) ? '' : 'none';
  document.getElementById('acct-photo-remove').style.display = u.avatar_url ? '' : 'none';
}

// Repaints every avatar circle for the signed-in user, then the panel itself.
function refreshAvatars() {
  const u = window.currentUser || {};
  for (const id of AVATAR_TARGETS) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = avatarHtml(u.name, u.avatar_url);
  }
  fillPanel();
}

export function openAccountPanel() {
  if (!window.currentUser) { T('Sign in to view your account'); return; }
  ensurePanel();
  fillPanel();
  OM2(PANEL_ID);
  if (typeof window.refreshPushUI === 'function') window.refreshPushUI();
}
window.openAccountPanel = openAccountPanel;

export async function saveAccountProfile() {
  const name = document.getElementById('acct-name').value.trim();
  const phone = document.getElementById('acct-phone').value.trim();
  if (!name) { T('Enter your name'); return; }
  if (phone && !normalizeKenyanPhone(phone)) { T('Enter a valid Kenyan phone number'); return; }
  try {
    const res = await fetch('/api/auth/me', {
      method: 'PUT',
      headers: crmAuthHeaders(),
      body: JSON.stringify({ name, phone: phone || null }),
    });
    const data = await res.json();
    if (!res.ok) { T(data.error || 'Could not save your profile'); return; }
    window.currentUser = { ...window.currentUser, name: data.name, phone: data.phone };
    fillPanel();
    if (typeof window.updateProfileDisplay === 'function') window.updateProfileDisplay();
    T('Profile saved ✓');
  } catch (err) {
    console.error(err);
    T('Unable to save — check your connection');
  }
}
window.saveAccountProfile = saveAccountProfile;

// Ticked or not, the box always ends up showing what the server has.
export async function saveNewsChoice(box, key) {
  box.disabled = true;
  try {
    const res = await fetch('/api/auth/me', { method: 'PUT', headers: crmAuthHeaders(), body: JSON.stringify({ [key]: box.checked }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    window.currentUser = { ...window.currentUser, news_email: data.news_email, news_whatsapp: data.news_whatsapp };
    T('Saved');
  } catch (err) {
    console.error(err);
    T('Unable to save. Check your connection and try again.');
  }
  box.checked = !!window.currentUser?.[key];
  box.disabled = false;
}
window.saveNewsChoice = saveNewsChoice;

export async function uploadProfilePhoto(file) {
  if (!file) return;
  const body = new FormData();
  body.append('photo', file);
  try {
    const res = await fetch('/api/avatars', { method: 'POST', headers: authHeaders(), body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Could not upload the photo'); return; }
    window.currentUser = { ...window.currentUser, avatar_url: data.avatar_url };
    refreshAvatars();
    T('Photo updated ✓');
  } catch (err) {
    console.error(err);
    T('Unable to upload — check your connection');
  }
}
window.uploadProfilePhoto = uploadProfilePhoto;

export async function removeProfilePhoto() {
  try {
    const res = await fetch('/api/avatars', { method: 'DELETE', headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Could not remove the photo'); return; }
    window.currentUser = { ...window.currentUser, avatar_url: null };
    refreshAvatars();
    T('Photo removed');
  } catch (err) {
    console.error(err);
    T('Unable to remove the photo — check your connection');
  }
}
window.removeProfilePhoto = removeProfilePhoto;

// Reports a photo from a public card. Any signed-in user can do this; the reason
// is optional, and an admin reviews the report in the Profile Photos section.
export async function reportProfilePhoto(userId) {
  if (!window.currentUser) { T('Sign in to report a photo'); return; }
  try {
    const res = await fetch(`/api/avatars/${Number(userId)}/report`, {
      method: 'POST',
      headers: crmAuthHeaders(),
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    T(data.message || data.error || 'Could not send the report');
  } catch (err) {
    console.error(err);
    T('Unable to send the report — check your connection');
  }
}
window.reportProfilePhoto = reportProfilePhoto;
