import { escapeHtml } from '../rendering.js';

function pdAuthHeaders() {
  const token = localStorage.getItem('nyumba_token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

function pdStatusLabel(status) {
  const labels = { pending: 'Pending', confirmed: 'Confirmed', in_progress: 'In Progress', completed: 'Completed', cancelled: 'Cancelled' };
  const colors = { pending: '#C8A84B', confirmed: '#2A9D8F', in_progress: '#2563EB', completed: '#6B7280', cancelled: '#E63946' };
  return `<span style="color:${colors[status] || '#666'};font-weight:700;">${escapeHtml(labels[status] || status)}</span>`;
}

async function loadProviderDashboardData() {
  const jobsEl = document.getElementById('pd-jobs-list');
  try {
    const [profileRes, bookingsRes] = await Promise.all([
      fetch('/api/services/market/providers/me', { headers: pdAuthHeaders() }),
      fetch('/api/services/market/bookings/provider', { headers: pdAuthHeaders() }),
    ]);

    if (!profileRes.ok) {
      if (jobsEl) jobsEl.innerHTML = '<div style="color:var(--stone);font-size:13px;padding:20px 0;">Complete your provider profile to start receiving requests.</div>';
      return;
    }
    const provider = await profileRes.json();
    const bookings = bookingsRes.ok ? await bookingsRes.json() : [];

    const now = new Date();
    const upcoming = bookings.filter(b => ['pending', 'confirmed', 'in_progress'].includes(b.status));
    const completed = bookings.filter(b => b.status === 'completed');
    const earningsThisMonth = completed
      .filter(b => {
        const d = new Date(b.updated_at || b.scheduled_at);
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((sum, b) => sum + Number(b.final_amount || b.quoted_amount || 0), 0);
    const activeClients = new Set(bookings.map(b => b.customer_id)).size;

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('pd-upcoming-jobs', upcoming.length);
    set('pd-earnings-month', 'KES ' + Math.round(earningsThisMonth).toLocaleString());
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
            b = {
              ...b,
              service_category: escapeHtml(b.service_category || ''),
              description: b.description ? escapeHtml(b.description) : '',
              location: escapeHtml(b.location || 'Location TBC'),
            };
            return `
            <div style="display:flex;justify-content:space-between;gap:12px;padding:14px;border-radius:12px;background:var(--sur2);">
              <div><div style="font-size:13px;font-weight:600;">${b.service_category.charAt(0).toUpperCase() + b.service_category.slice(1)}${b.description ? ' - ' + b.description : ''}</div><div style="font-size:11px;color:var(--stone);">${b.location || 'Location TBC'} · ${when}</div></div>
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
          <div class="st" style="margin-bottom:4px;">SAMIRA <span>Provider Hub</span></div>
          <div class="ssub">Manage bookings, availability, earnings and client requests.</div>
        </div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;">
          <button class="btn bp" style="font-size:12.5px;" onclick="SP('services')">Browse Leads</button>
          <button class="btn bg" style="font-size:12.5px;" onclick="openJoinAsProvider()">Update profile</button>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:24px;">
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Upcoming Jobs</div>
          <div style="font-size:28px;font-weight:700;color:var(--dark);" id="pd-upcoming-jobs">—</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Earnings This Month</div>
          <div style="font-size:28px;font-weight:700;color:#2A9D8F;" id="pd-earnings-month">—</div>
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
          <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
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
}
