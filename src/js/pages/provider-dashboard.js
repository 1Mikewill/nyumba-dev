import { escapeHtml } from '../rendering.js';

function pdAuthHeaders() {
  const token = localStorage.getItem('omari_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

export async function pdLoadBalance() {
  try {
    const res = await fetch('/api/payouts/balance', { headers: pdAuthHeaders() });
    if (!res.ok) return;
    const bal = await res.json();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = 'KES ' + Number(v).toLocaleString(); };
    set('pd-earnings-month', bal.available);
    set('pd-balance-pending', bal.pending);
  } catch (err) { console.error('Failed to load provider balance:', err); }
}

async function pdWithdraw() {
  const availEl = document.getElementById('pd-earnings-month');
  const amountStr = prompt('Withdraw how much? (KES)' + (availEl ? '\nAvailable: ' + availEl.textContent : ''));
  if (!amountStr) return;
  const amount = Number(amountStr);
  if (!Number.isFinite(amount) || amount <= 0) { alert('Enter a valid amount'); return; }
  try {
    const res = await fetch('/api/payouts', { method: 'POST', headers: pdAuthHeaders(), body: JSON.stringify({ amount }) });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Unable to withdraw'); return; }
    alert(data.status === 'pending_approval' ? 'Withdrawal submitted — awaiting admin approval.' : 'Withdrawal initiated.');
    pdLoadBalance();
  } catch (err) { console.error(err); alert('Unable to reach the server — check your connection'); }
}
window.pdWithdraw = pdWithdraw;

// The dashboard's own "Update profile" -- create the provider's real
// service_providers row on first use (nothing else in the app ever calls
// POST /providers, so without this a new provider has no way to ever
// complete the profile the dashboard keeps telling them to complete), or
// edit it afterwards. name/phone are only editable at creation -- PUT
// /providers/:id deliberately doesn't allow changing them.
let _ppProviderId = null;

async function openProviderProfileModal() {
  window.OM2('m-provider-profile');
  const titleEl = document.getElementById('pp-t');
  const statusEl = document.getElementById('pp-status');
  const identityRow = document.getElementById('pp-identity-row');
  const skillBoxes = document.querySelectorAll('#pp-skills input[type=checkbox]');
  try {
    const res = await fetch('/api/services/market/providers/me', { headers: pdAuthHeaders() });
    if (res.ok) {
      const p = await res.json();
      _ppProviderId = p.id;
      titleEl.textContent = 'Update Profile';
      identityRow.style.display = 'none';
      statusEl.style.display = 'block';
      statusEl.innerHTML = (p.verified ? '✅ Verified' : '⏳ Pending admin verification')
        + ' · ' + (p.jobs_completed || 0) + ' jobs completed'
        + (p.rating ? ' · ' + Number(p.rating).toFixed(1) + '★' : '');
      document.getElementById('pp-location').value = p.location || '';
      document.getElementById('pp-rate').value = Number(p.hourly_rate) > 0 ? p.hourly_rate : '';
      document.getElementById('pp-bio').value = p.bio || '';
      document.getElementById('pp-available').checked = !!p.available;
      const skills = Array.isArray(p.skills) ? p.skills : [];
      skillBoxes.forEach(cb => { cb.checked = skills.includes(cb.value); });
    } else {
      _ppProviderId = null;
      titleEl.textContent = 'Complete Your Provider Profile';
      identityRow.style.display = '';
      statusEl.style.display = 'none';
      document.getElementById('pp-name').value = (window.currentUser && window.currentUser.name) || '';
      document.getElementById('pp-phone').value = '';
      document.getElementById('pp-location').value = '';
      document.getElementById('pp-rate').value = '';
      document.getElementById('pp-bio').value = '';
      document.getElementById('pp-available').checked = true;
      skillBoxes.forEach(cb => { cb.checked = false; });
    }
  } catch (err) {
    console.error('Failed to load provider profile:', err);
    window.T('Unable to load your profile — check your connection');
  }
}
window.openProviderProfileModal = openProviderProfileModal;

async function submitProviderProfile() {
  const skills = Array.from(document.querySelectorAll('#pp-skills input[type=checkbox]:checked')).map(cb => cb.value);
  if (!skills.length) { window.T('Select at least one service you offer'); return; }
  const location = document.getElementById('pp-location').value.trim();
  const rateStr = document.getElementById('pp-rate').value;
  const hourly_rate = rateStr ? Number(rateStr) : null;
  const bio = document.getElementById('pp-bio').value.trim();
  const available = document.getElementById('pp-available').checked;

  const btn = document.getElementById('pp-submit-btn');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    let res;
    if (_ppProviderId) {
      res = await fetch('/api/services/market/providers/' + _ppProviderId, {
        method: 'PUT', headers: pdAuthHeaders(),
        body: JSON.stringify({ skills, location, hourly_rate, bio, available }),
      });
    } else {
      const name = document.getElementById('pp-name').value.trim();
      const phone = document.getElementById('pp-phone').value.trim();
      if (!name || !phone) { window.T('Name and phone are required'); btn.disabled = false; btn.textContent = 'Save Profile'; return; }
      res = await fetch('/api/services/market/providers', {
        method: 'POST', headers: pdAuthHeaders(),
        body: JSON.stringify({ name, phone, skills, location, hourly_rate, bio }),
      });
    }
    const data = await res.json();
    if (!res.ok) { window.T(data.error || 'Unable to save profile'); btn.disabled = false; btn.textContent = 'Save Profile'; return; }
    window.T(_ppProviderId ? 'Profile updated' : 'Profile created — pending admin verification');
    window.CM('m-provider-profile');
    loadProviderDashboardData();
  } catch (err) {
    console.error('Failed to save provider profile:', err);
    window.T('Unable to reach the server — check your connection');
  }
  btn.disabled = false; btn.textContent = 'Save Profile';
}
window.submitProviderProfile = submitProviderProfile;

// Real status-transition actions, wired to the same PATCH
// /bookings/:id/status the admin/customer paths already use. A pending job
// has no button styling class 'bp'/'bg' collision issue since these render
// inside a plain string template, not JSX.
function pdJobActions(id, status) {
  if (status === 'pending') {
    return `<button class="btn bp" style="font-size:11px;padding:5px 10px;" onclick="pdConfirmBooking(${id})">Confirm</button>`
      + `<button class="btn bg" style="font-size:11px;padding:5px 10px;" onclick="pdUpdateBookingStatus(${id},'cancelled')">Decline</button>`;
  }
  if (status === 'confirmed') {
    return `<button class="btn bp" style="font-size:11px;padding:5px 10px;" onclick="pdUpdateBookingStatus(${id},'in_progress')">Start Job</button>`
      + `<button class="btn bg" style="font-size:11px;padding:5px 10px;" onclick="pdUpdateBookingStatus(${id},'cancelled')">Cancel</button>`;
  }
  if (status === 'in_progress') {
    return `<button class="btn bp" style="font-size:11px;padding:5px 10px;" onclick="pdCompleteBooking(${id})">Mark Complete</button>`;
  }
  return '';
}

async function pdUpdateBookingStatus(id, status, extra) {
  try {
    const res = await fetch(`/api/services/market/bookings/${id}/status`, {
      method: 'PATCH', headers: pdAuthHeaders(), body: JSON.stringify({ status, ...extra }),
    });
    const data = await res.json();
    if (!res.ok) { alert(data.error || 'Unable to update booking'); return; }
    loadProviderDashboardData();
  } catch (err) { console.error(err); alert('Unable to reach the server — check your connection'); }
}
window.pdUpdateBookingStatus = pdUpdateBookingStatus;

// Confirming is also the one moment a job with no preset hourly_rate gets a
// real price -- quoted_amount is what /api/mpesa/stk's AMOUNT_SOURCES keys
// collection off, so a booking can never be paid without one.
function pdConfirmBooking(id) {
  const quoteStr = prompt('Confirm this job. Enter a quote (KES) if one isn\'t already set, or leave blank to keep the existing quote:');
  if (quoteStr === null) return;
  const extra = {};
  if (quoteStr.trim()) {
    const quoted_amount = Number(quoteStr);
    if (!Number.isFinite(quoted_amount) || quoted_amount <= 0) { alert('Enter a valid quote amount'); return; }
    extra.quoted_amount = quoted_amount;
  }
  pdUpdateBookingStatus(id, 'confirmed', extra);
}
window.pdConfirmBooking = pdConfirmBooking;

function pdCompleteBooking(id) {
  const amountStr = prompt('Mark this job complete. Enter the final amount (KES), or leave blank to use the quoted amount:');
  if (amountStr === null) return;
  const extra = {};
  if (amountStr.trim()) {
    const final_amount = Number(amountStr);
    if (!Number.isFinite(final_amount) || final_amount < 0) { alert('Enter a valid amount'); return; }
    extra.final_amount = final_amount;
  }
  pdUpdateBookingStatus(id, 'completed', extra);
}
window.pdCompleteBooking = pdCompleteBooking;

function pdStatusLabel(status) {
  const labels = { pending: 'Pending', confirmed: 'Confirmed', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };
  const colors = { pending: '#C8A84B', confirmed: '#2A9D8F', in_progress: '#2563EB', completed: '#6B7280', cancelled: '#E63946' };
  return `<span style="color:${colors[status] || '#666'};font-weight:700;">${escapeHtml(labels[status] || status)}</span>`;
}

export async function loadProviderDashboardData() {
  const jobsEl = document.getElementById('pd-jobs-list');
  try {
    const [profileRes, bookingsRes] = await Promise.all([
      fetch('/api/services/market/providers/me', { headers: pdAuthHeaders() }),
      fetch('/api/services/market/bookings/provider', { headers: pdAuthHeaders() }),
    ]);

    if (!profileRes.ok) {
      if (jobsEl) jobsEl.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Complete your provider profile to start receiving requests. <a href="#" onclick="openProviderProfileModal();return false;" style="color:var(--gold);font-weight:600;">Complete it now →</a></div>';
      return;
    }
    const provider = await profileRes.json();
    const bookings = bookingsRes.ok ? await bookingsRes.json() : [];

    const upcoming = bookings.filter(b => ['pending', 'confirmed', 'in_progress'].includes(b.status));
    const activeClients = new Set(bookings.map(b => b.customer_id)).size;

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('pd-upcoming-jobs', upcoming.length);
    set('pd-active-clients', activeClients);
    set('pd-rating', provider.rating ? Number(provider.rating).toFixed(1) : '—');

    const skillsEl = document.getElementById('pd-skills-list');
    if (skillsEl) {
      const skillIcons = { plumbing: '🔧', electrical: '💡', cleaning: '🧹', carpentry: '🔨', painting: '🎨', landscaping: '🌿' };
      const skills = Array.isArray(provider.skills) ? provider.skills : [];
      skillsEl.innerHTML = skills.length
        ? skills.map(s => `<div>${skillIcons[s] || '•'} ${escapeHtml(String(s).charAt(0).toUpperCase() + String(s).slice(1))}</div>`).join('')
        : '<div>No skills listed yet</div>';
    }

    if (jobsEl) {
      jobsEl.innerHTML = upcoming.length
        ? upcoming.slice(0, 10).map(b => {
            const dt = b.scheduled_at ? new Date(b.scheduled_at) : null;
            const when = dt ? dt.toLocaleDateString('en-KE', { weekday: 'short', month: 'short', day: 'numeric' }) + ' ' + dt.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : 'Unscheduled';
            const rawCategory = b.service_category || '';
            b = {
              ...b,
              service_category: escapeHtml(rawCategory),
              description: b.description ? escapeHtml(b.description) : '',
              location: escapeHtml(b.location || 'Location TBC'),
            };
            const actions = pdJobActions(b.id, b.status);
            return `
            <div style="display:flex;justify-content:space-between;gap:12px;padding:14px;border-radius:12px;background:var(--sur2);flex-wrap:wrap;">
              <div><div style="font-size:13px;font-weight:600;">${b.service_category.charAt(0).toUpperCase() + b.service_category.slice(1)}${b.description ? ' - ' + b.description : ''}</div><div style="font-size:11px;color:var(--stone);">${b.location || 'Location TBC'} · ${when}</div>
                ${actions ? `<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;">${actions}</div>` : ''}
              </div>
              <div style="text-align:right;"><div style="font-size:12px;">${pdStatusLabel(b.status)}</div><div style="font-size:12px;color:var(--stone);">${b.quoted_amount ? 'KES ' + Number(b.quoted_amount).toLocaleString() : '—'}</div></div>
            </div>`;
          }).join('')
        : '<div style="color:var(--stone);font-size:13px;padding:20px 0;">No upcoming requests yet.</div>';
    }
  } catch (err) {
    console.error('Failed to load provider dashboard:', err);
    if (jobsEl) jobsEl.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Unable to load your bookings — check your connection.</div>';
  }
}

export function renderProviderDashboardPage() {
  const root = document.getElementById('provider-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div class="sec">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:24px;flex-wrap:wrap;gap:16px;">
        <div>
          <div class="st" style="margin-bottom:4px;">Provider <span>Dashboard</span></div>
          <div class="ssub">Manage bookings, availability, earnings and client requests.</div>
        </div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;">
          <button class="btn bp" style="font-size:12.5px;" onclick="document.getElementById('pd-jobs-card').scrollIntoView({behavior:'smooth',block:'start'})">Browse Leads</button>
          <button class="btn bg" style="font-size:12.5px;" onclick="openProviderProfileModal()">Update profile</button>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:24px;">
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Upcoming Jobs</div>
          <div style="font-size:28px;font-weight:700;color:var(--dark);" id="pd-upcoming-jobs">—</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Available Balance</div>
          <div style="font-size:28px;font-weight:700;color:#2A9D8F;" id="pd-earnings-month">—</div>
          <div style="font-size:11px;color:var(--stone);margin-top:6px;">Pending: <span id="pd-balance-pending">—</span></div>
          <button class="btn bg" style="font-size:11px;padding:6px 12px;margin-top:8px;" onclick="pdWithdraw()">↗ Withdraw</button>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Active Clients</div>
          <div style="font-size:28px;font-weight:700;color:var(--dark);" id="pd-active-clients">—</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Rating</div>
          <div style="font-size:28px;font-weight:700;color:#C8A84B;" id="pd-rating">—</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.4fr 0.9fr;gap:20px;">
        <div>
          <div id="pd-jobs-card" style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;"><div><div style="font-size:14px;font-weight:700;">Upcoming Service Requests</div><div style="font-size:12px;color:var(--stone);">Respond quickly to keep your rating high.</div></div></div>
            <div id="pd-jobs-list" style="display:flex;flex-direction:column;gap:12px;">
              <div style="color:var(--stone);font-size:13px;padding:20px 0;">Loading…</div>
            </div>
          </div>
        </div>
        <div>
          <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:20px;">
            <div style="font-size:14px;font-weight:700;margin-bottom:12px;">Availability</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;"><span class="vbdg" style="background:#E8F5EE;color:#2A9D8F;">Available</span><span class="vbdg" style="background:#FBE9E7;color:#C0392B;">Booked today</span></div>
          </div>
          <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
            <div style="font-size:14px;font-weight:700;margin-bottom:12px;">Top Skills</div>
            <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;color:var(--stone);" id="pd-skills-list">Loading…</div>
          </div>
        </div>
      </div>
    </div>
  `;

  loadProviderDashboardData();
  pdLoadBalance();
}
