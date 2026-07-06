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
          <div style="font-size:28px;font-weight:700;color:var(--dark);">8</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Earnings This Month</div>
          <div style="font-size:28px;font-weight:700;color:#2A9D8F;">KES 322,000</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Active Clients</div>
          <div style="font-size:28px;font-weight:700;color:var(--dark);">14</div>
        </div>
        <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;">
          <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.08em;margin-bottom:10px;">Rating</div>
          <div style="font-size:28px;font-weight:700;color:#C8A84B;">4.9</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.4fr 0.9fr;gap:20px;">
        <div>
          <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;"><div><div style="font-size:14px;font-weight:700;">Upcoming Service Requests</div><div style="font-size:12px;color:var(--stone);">Respond quickly to keep your rating high.</div></div><button class="btn bp" style="font-size:12px;">New Request</button></div>
            <div style="display:flex;flex-direction:column;gap:12px;">
              <div style="display:flex;justify-content:space-between;gap:12px;padding:14px;border-radius:12px;background:var(--sur2);">
                <div><div style="font-size:13px;font-weight:600;">Plumbing - Leaking sink</div><div style="font-size:11px;color:var(--stone);">Karen · Today 11:00 AM</div></div><div style="text-align:right;"><div style="font-size:12px;color:#2A9D8F;font-weight:700;">Confirmed</div><div style="font-size:12px;color:var(--stone);">KES 3,200</div></div>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px;padding:14px;border-radius:12px;background:var(--sur2);">
                <div><div style="font-size:13px;font-weight:600;">Electrical - Power outage</div><div style="font-size:11px;color:var(--stone);">Westlands · Tomorrow 9:30 AM</div></div><div style="text-align:right;"><div style="font-size:12px;color:#C8A84B;font-weight:700;">Pending</div><div style="font-size:12px;color:var(--stone);">KES 4,500</div></div>
              </div>
              <div style="display:flex;justify-content:space-between;gap:12px;padding:14px;border-radius:12px;background:var(--sur2);">
                <div><div style="font-size:13px;font-weight:600;">Cleaning - End of tenancy</div><div style="font-size:11px;color:var(--stone);">Kilimani · Thu 2:00 PM</div></div><div style="text-align:right;"><div style="font-size:12px;color:#2A9D8F;font-weight:700;">Confirmed</div><div style="font-size:12px;color:var(--stone);">KES 2,100</div></div>
              </div>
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
            <div style="display:flex;flex-direction:column;gap:8px;font-size:12.5px;color:var(--stone);">
              <div>🔧 Plumbing</div>
              <div>💡 Electrical</div>
              <div>🧹 Cleaning</div>
              <div>🌿 Landscaping</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}
