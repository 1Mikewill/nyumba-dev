export function renderLandlordDashboardPage() {
  const root = document.getElementById('landlord-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div id="landlord-portal">

      <!-- SIDEBAR -->
      <aside class="ldp-sidebar">
        <div class="ldp-logo">
          <div class="ldp-logo-mark">N</div>
          <div>
            <div class="ldp-logo-text">Nyumba</div>
            <div class="ldp-logo-sub">Landlord Portal</div>
          </div>
          <button class="ldp-exit" onclick="closeLandlordPortal()" title="Back to Nyumba">✕</button>
        </div>

        <nav class="ldp-nav">
          <div class="ldp-nav-label">Overview</div>
          <div class="ldp-nav-item ldp-active" onclick="ldpNav(this,'ldp-dashboard')">
            <span class="ldp-nav-icon">⊞</span> Dashboard
          </div>
          <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-properties')">
            <span class="ldp-nav-icon">🏘</span> My Properties
            <span class="ldp-badge amber">8</span>
          </div>
          <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-tenants')">
            <span class="ldp-nav-icon">👥</span> Tenants
          </div>

          <div class="ldp-nav-label">Finance</div>
          <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-rent')">
            <span class="ldp-nav-icon">💳</span> Rent Collection
            <span class="ldp-badge">3</span>
          </div>
          <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-analytics')">
            <span class="ldp-nav-icon">📊</span> Analytics
          </div>
          <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-docs')">
            <span class="ldp-nav-icon">🧾</span> Documents
          </div>

          <div class="ldp-nav-label">Management</div>
          <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-maintenance')">
            <span class="ldp-nav-icon">🔧</span> Maintenance
            <span class="ldp-badge">5</span>
          </div>
          <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-messages-v')">
            <span class="ldp-nav-icon">💬</span> Messages
          </div>

          <div class="ldp-nav-label">Account</div>
          <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-settings')">
            <span class="ldp-nav-icon">⚙️</span> Settings
          </div>
          <div class="ldp-nav-item" onclick="closeLandlordPortal();SP('list-property')">
            <span class="ldp-nav-icon">➕</span> List a Property
          </div>
        </nav>

        <div class="ldp-user">
          <div class="ldp-avatar">JM</div>
          <div>
            <div class="ldp-user-name">James Mwangi</div>
            <div class="ldp-user-role">Portfolio Manager</div>
          </div>
          <div class="ldp-verified">✓</div>
        </div>
      </aside>

      <!-- MAIN AREA -->
      <div class="ldp-main">

        <!-- TOPBAR -->
        <div class="ldp-topbar">
          <div id="ldp-topbar-info">
            <div class="ldp-topbar-title">Landlord Dashboard</div>
            <div class="ldp-topbar-sub">Good morning, James · April 2026</div>
          </div>
          <div class="ldp-topbar-right">
            <div class="ldp-searchbar">
              <span style="color:#8B8880;font-size:13px">🔍</span>
              <input type="text" placeholder="Search properties, tenants…" oninput="ldpSearch(this.value)">
            </div>
            <div class="ldp-icon-btn" onclick="ldpToast('3 notifications - all read')">
              🔔<div class="ldp-dot"></div>
            </div>
            <div class="ldp-icon-btn" onclick="ldpNav(document.querySelector('.ldp-nav-item:last-child'),'ldp-settings')">⚙</div>
            <button class="ldp-btn-gold" onclick="ldpToast('Property listing wizard opened');closeLandlordPortal();SP('list-property')">
              ＋ Add Property
            </button>
            <button class="ldp-btn-outline" onclick="closeLandlordPortal()">← Exit Portal</button>
          </div>
        </div>

        <!-- SCROLLABLE CONTENT -->
        <div class="ldp-content" id="ldp-content-area">

          <!-- ── VIEW: DASHBOARD ── -->
          <div class="ldp-view active" id="ldp-dashboard">
            <!-- Subscription banner -->
            <div class="ldp-sub-banner">
              <div class="ldp-sub-badge">Portfolio Manager</div>
              <div style="flex:1">
                <div style="font-size:13.5px;font-weight:600;color:#FAFAF8;">Active Subscription · Renews May 1, 2026</div>
                <div style="font-size:12px;color:#8B8880;margin-top:2px;">Access to advanced analytics, bulk operations, and priority support.</div>
              </div>
              <button class="ldp-btn-outline" onclick="ldpToast('Upgrade options coming soon!')">Upgrade →</button>
            </div>

            <!-- Quick actions -->
            <div class="ldp-quick">
              <div class="ldp-quick-item" onclick="ldpNav(null,'ldp-rent');ldpToast('Record Payment opened')">
                <div class="ldp-quick-icon">💰</div>
                <div class="ldp-quick-label">Record Payment</div>
              </div>
              <div class="ldp-quick-item" onclick="ldpNav(null,'ldp-tenants');ldpToast('Add Tenant form opened')">
                <div class="ldp-quick-icon">👤</div>
                <div class="ldp-quick-label">Add Tenant</div>
              </div>
              <div class="ldp-quick-item" onclick="ldpNav(null,'ldp-maintenance');ldpToast('Log maintenance request')">
                <div class="ldp-quick-icon">🔧</div>
                <div class="ldp-quick-label">Log Request</div>
              </div>
              <div class="ldp-quick-item" onclick="ldpToast('Generating PDF report…')">
                <div class="ldp-quick-icon">📄</div>
                <div class="ldp-quick-label">Export Report</div>
              </div>
            </div>

            <!-- Stats -->
            <div class="ldp-stats">
              <div class="ldp-stat">
                <div class="ldp-stat-label">Total Properties</div>
                <div class="ldp-stat-val">8<span class="ldp-stat-unit">units</span></div>
                <div class="ldp-stat-chg up">↑ +2 this quarter</div>
                <div class="ldp-stat-icon">🏘</div>
              </div>
              <div class="ldp-stat teal">
                <div class="ldp-stat-label">Occupied Units</div>
                <div class="ldp-stat-val">31<span class="ldp-stat-unit">/ 38</span></div>
                <div class="ldp-stat-chg up">↑ 81.6% occupancy</div>
                <div class="ldp-stat-icon">🔑</div>
              </div>
              <div class="ldp-stat green">
                <div class="ldp-stat-label">Monthly Income</div>
                <div class="ldp-stat-val">284<span class="ldp-stat-unit">K KES</span></div>
                <div class="ldp-stat-chg up">↑ +14% vs last month</div>
                <div class="ldp-stat-icon">💵</div>
              </div>
              <div class="ldp-stat amber">
                <div class="ldp-stat-label">Outstanding</div>
                <div class="ldp-stat-val">36<span class="ldp-stat-unit">K KES</span></div>
                <div class="ldp-stat-chg dn">↓ 3 tenants overdue</div>
                <div class="ldp-stat-icon">⚠</div>
              </div>
            </div>

            <!-- Main grid: properties table + right panel -->
            <div class="ldp-main-grid">

              <!-- Properties table -->
              <div class="ldp-card">
                <div class="ldp-card-hdr">
                  <div>
                    <div class="ldp-card-title">My Properties</div>
                    <div class="ldp-card-sub">8 active listings across Nairobi &amp; Kiambu</div>
                  </div>
                  <span class="ldp-card-act" onclick="ldpNav(null,'ldp-properties')">View All →</span>
                </div>
                <div class="ldp-tabs">
                  <div class="ldp-tab ldp-active" onclick="ldpTab(this)">All</div>
                  <div class="ldp-tab" onclick="ldpTab(this)">Occupied</div>
                  <div class="ldp-tab" onclick="ldpTab(this)">Vacant</div>
                </div>
                <div style="overflow-x:auto;">
                  <table class="ldp-table">
                    <thead><tr>
                      <th>Property</th><th>Units</th><th>Occupancy</th><th>Monthly Income</th><th>Status</th>
                    </tr></thead>
                    <tbody>
                      <tr onclick="ldpNav(null,'ldp-properties');ldpToast('Westlands Court selected')" style="cursor:pointer">
                        <td><div class="ldp-prop-name">Westlands Court</div><div class="ldp-prop-loc">📍 Westlands, Nairobi</div></td>
                        <td>12 / 12</td>
                        <td><span class="ldp-pill high"><span class="ldp-dot2"></span>100%</span></td>
                        <td>KES 96,000</td>
                        <td><span class="ldp-pill high">Active</span></td>
                      </tr>
                      <tr onclick="ldpNav(null,'ldp-properties');ldpToast('Kilimani Heights selected')" style="cursor:pointer">
                        <td><div class="ldp-prop-name">Kilimani Heights</div><div class="ldp-prop-loc">📍 Kilimani, Nairobi</div></td>
                        <td>8 / 10</td>
                        <td><span class="ldp-pill high"><span class="ldp-dot2"></span>80%</span></td>
                        <td>KES 72,000</td>
                        <td><span class="ldp-pill high">Active</span></td>
                      </tr>
                      <tr onclick="ldpNav(null,'ldp-properties');ldpToast('Ruaka Villas selected')" style="cursor:pointer">
                        <td><div class="ldp-prop-name">Ruaka Villas</div><div class="ldp-prop-loc">📍 Ruaka, Kiambu</div></td>
                        <td>5 / 8</td>
                        <td><span class="ldp-pill mid"><span class="ldp-dot2"></span>63%</span></td>
                        <td>KES 52,000</td>
                        <td><span class="ldp-pill mid">Partial</span></td>
                      </tr>
                      <tr onclick="ldpNav(null,'ldp-properties');ldpToast('Lang'ata Block B selected')" style="cursor:pointer">
                        <td><div class="ldp-prop-name">Lang'ata Block B</div><div class="ldp-prop-loc">📍 Lang'ata, Nairobi</div></td>
                        <td>3 / 6</td>
                        <td><span class="ldp-pill mid"><span class="ldp-dot2"></span>50%</span></td>
                        <td>KES 36,000</td>
                        <td><span class="ldp-pill mid">Partial</span></td>
                      </tr>
                      <tr onclick="ldpNav(null,'ldp-properties');ldpToast('Thika Rd Studio selected')" style="cursor:pointer">
                        <td><div class="ldp-prop-name">Thika Rd. Studio Block</div><div class="ldp-prop-loc">📍 Roysambu, Nairobi</div></td>
                        <td>3 / 8</td>
                        <td><span class="ldp-pill low"><span class="ldp-dot2"></span>38%</span></td>
                        <td>KES 28,000</td>
                        <td><span class="ldp-pill low">Needs Attention</span></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <!-- Right: Occupancy chart + Activity -->
              <div style="display:flex;flex-direction:column;gap:16px;">
                <div class="ldp-card">
                  <div class="ldp-card-hdr"><div><div class="ldp-card-title">Occupancy Trend</div><div class="ldp-card-sub">Last 8 months</div></div></div>
                  <div class="ldp-card-body">
                    <div class="ldp-occ-chart" id="ldp-occ-chart"></div>
                    <div style="display:flex;gap:14px;margin-top:12px;">
                      <div style="display:flex;align-items:center;gap:5px;font-size:11px;color:#8B8880"><div style="width:9px;height:9px;border-radius:2px;background:var(--gold)"></div>Occupied</div>
                      <div style="display:flex;align-items:center;gap:5px;font-size:11px;color:#8B8880"><div style="width:9px;height:9px;border-radius:2px;background:rgba(212,175,55,.2)"></div>Vacant</div>
                    </div>
                  </div>
                </div>
                <div class="ldp-card">
                  <div class="ldp-card-hdr"><div class="ldp-card-title">Recent Activity</div><span class="ldp-card-act" onclick="ldpToast('Full activity log')">See all</span></div>
                  <div class="ldp-card-body" style="padding-top:6px;padding-bottom:6px;">
                    <div class="ldp-act-item"><div class="ldp-act-dot gold">💰</div><div><div class="ldp-act-text">Rent from <strong style="color:#FAFAF8">Amina Ochieng</strong> - <span class="ldp-act-amt">KES 8,000</span></div><div class="ldp-act-meta">Westlands Court · 2 hrs ago · M-Pesa</div></div></div>
                    <div class="ldp-act-item"><div class="ldp-act-dot red">🔧</div><div><div class="ldp-act-text">Maintenance: <strong style="color:#FAFAF8">Leaking pipe</strong></div><div class="ldp-act-meta">Kilimani Heights · 4B · 5h ago</div><button class="ldp-remind-btn" onclick="ldpToast('Plumber notified via WhatsApp ✓')">📲 Assign Plumber</button></div><span class="ldp-maint-badge new">Urgent</span></div>
                    <div class="ldp-act-item"><div class="ldp-act-dot teal">💬</div><div><div class="ldp-act-text">Message from <strong style="color:#FAFAF8">Peter Kamau</strong></div><div class="ldp-act-meta">Ruaka Villas · Yesterday</div></div></div>
                    <div class="ldp-act-item"><div class="ldp-act-dot green">✅</div><div><div class="ldp-act-text"><strong style="color:#FAFAF8">Grace Njoroge</strong> lease renewed</div><div class="ldp-act-meta">Lang'ata Block B · 2 days · 12 months</div></div></div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Bottom: Rent + Maintenance -->
            <div class="ldp-bottom-grid">
              <!-- Rent Collection -->
              <div class="ldp-card">
                <div class="ldp-card-hdr"><div><div class="ldp-card-title">Rent Collection</div><div class="ldp-card-sub">May 2026 · 3 overdue</div></div><span class="ldp-card-act" onclick="ldpNav(null,'ldp-rent')">View All</span></div>
                <div class="ldp-card-body" style="padding-top:6px;padding-bottom:6px;">
                  <div class="ldp-pay-item"><div class="ldp-pay-date"><div class="ldp-pay-day">01</div><div class="ldp-pay-month">May</div></div><div class="ldp-pay-info"><div class="ldp-pay-tenant">Amina Ochieng</div><div class="ldp-pay-prop">Westlands Court · 3A</div></div><span class="ldp-pay-status paid">Paid</span><div class="ldp-pay-amt">8,000</div></div>
                  <div class="ldp-pay-item"><div class="ldp-pay-date"><div class="ldp-pay-day">01</div><div class="ldp-pay-month">May</div></div><div class="ldp-pay-info"><div class="ldp-pay-tenant">Brian Otieno</div><div class="ldp-pay-prop">Kilimani Heights · 2C</div></div><span class="ldp-pay-status paid">Paid</span><div class="ldp-pay-amt">9,500</div></div>
                  <div class="ldp-pay-item"><div class="ldp-pay-date"><div class="ldp-pay-day">01</div><div class="ldp-pay-month">May</div></div><div class="ldp-pay-info"><div class="ldp-pay-tenant">Daniel Mugo</div><div class="ldp-pay-prop">Ruaka Villas · 1A</div></div><span class="ldp-pay-status due">Due Today</span><div class="ldp-pay-amt">7,500</div></div>
                  <div class="ldp-pay-item"><div class="ldp-pay-date"><div class="ldp-pay-day">24</div><div class="ldp-pay-month">Apr</div></div><div class="ldp-pay-info"><div class="ldp-pay-tenant">Faith Wanjiku</div><div class="ldp-pay-prop">Thika Rd. Studio · 5</div></div><span class="ldp-pay-status overdue">7 Days Overdue</span><div class="ldp-pay-amt">5,000</div></div>
                  <div class="ldp-pay-item"><div class="ldp-pay-date"><div class="ldp-pay-day">18</div><div class="ldp-pay-month">Apr</div></div><div class="ldp-pay-info"><div class="ldp-pay-tenant">Samuel Kariuki</div><div class="ldp-pay-prop">Lang'ata Block B · 2</div></div><span class="ldp-pay-status overdue">13 Days Overdue</span><div class="ldp-pay-amt">6,500</div></div>
                </div>
              </div>
              <!-- Maintenance -->
              <div class="ldp-card">
                <div class="ldp-card-hdr"><div><div class="ldp-card-title">Maintenance Requests</div><div class="ldp-card-sub">5 open · 1 urgent</div></div><span class="ldp-card-act" onclick="ldpNav(null,'ldp-maintenance')">View All</span></div>
                <div class="ldp-card-body" style="padding-top:6px;padding-bottom:6px;">
                  <div class="ldp-maint-item"><div class="ldp-maint-bar urgent"></div><div style="flex:1"><div class="ldp-maint-title">Leaking pipe in bathroom</div><div class="ldp-maint-meta">Kilimani Heights · 4B · 5h ago</div><button class="ldp-remind-btn" onclick="ldpToast('Plumber notified via WhatsApp ✓')">📲 Assign Plumber</button></div><span class="ldp-maint-badge new">Urgent</span></div>
                  <div class="ldp-maint-item"><div class="ldp-maint-bar high"></div><div style="flex:1"><div class="ldp-maint-title">Electrical fault - kitchen</div><div class="ldp-maint-meta">Westlands Court · 7 · 1 day ago</div><button class="ldp-remind-btn" onclick="ldpToast('Electrician assigned ✓')">⚡ Assign Electrician</button></div><span class="ldp-maint-badge new">New</span></div>
                  <div class="ldp-maint-item"><div class="ldp-maint-bar medium"></div><div style="flex:1"><div class="ldp-maint-title">Broken window latch</div><div class="ldp-maint-meta">Ruaka Villas · 3 · Kamau Repairs</div></div><span class="ldp-maint-badge prog">In Progress</span></div>
                  <div class="ldp-maint-item"><div class="ldp-maint-bar low"></div><div style="flex:1"><div class="ldp-maint-title">Repaint common staircase</div><div class="ldp-maint-meta">Lang'ata Block B · Scheduled May 10</div></div><span class="ldp-maint-badge prog">Scheduled</span></div>
                  <div class="ldp-maint-item"><div class="ldp-maint-bar low"></div><div style="flex:1"><div class="ldp-maint-title">Garden gate repair</div><div class="ldp-maint-meta">Ruaka Villas · Done Apr 20 · KES 3,200</div></div><span class="ldp-maint-badge done">Done</span></div>
                </div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: TENANTS ── -->
          <div class="ldp-view" id="ldp-tenants">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#FAFAF8;">Tenants</div><div style="font-size:12px;color:#8B8880;margin-top:2px;">31 active tenants across 8 properties</div></div>
              <button class="ldp-btn-gold" onclick="ldpToast('Add tenant form opened')">＋ Add Tenant</button>
            </div>
            <div class="ldp-tenant-grid" id="ldp-tenant-grid"></div>
          </div>

          <!-- ── VIEW: RENT COLLECTION ── -->
          <div class="ldp-view" id="ldp-rent">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#FAFAF8;">Rent Collection</div><div style="font-size:12px;color:#8B8880;margin-top:2px;">May 2026 · KES 284,000 collected · KES 36,000 outstanding</div></div>
              <button class="ldp-btn-gold" onclick="ldpToast('M-Pesa bulk reminder sent to 3 overdue tenants ✓')">📱 Send All Reminders</button>
            </div>
            <div class="ldp-card">
              <div class="ldp-card-hdr">
                <div><div class="ldp-card-title">Payment Status - May 2026</div></div>
                <div style="display:flex;gap:8px;">
                  <span class="ldp-pill high" style="font-size:11px;">Paid: 28</span>
                  <span class="ldp-pill mid" style="font-size:11px;">Due: 1</span>
                  <span class="ldp-pill low" style="font-size:11px;">Overdue: 3</span>
                </div>
              </div>
              <div class="ldp-card-body" id="ldp-rent-full"></div>
            </div>
          </div>

          <!-- ── VIEW: ANALYTICS ── -->
          <div class="ldp-view" id="ldp-analytics">
            <div style="margin-bottom:20px;"><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#FAFAF8;">Analytics</div><div style="font-size:12px;color:#8B8880;margin-top:2px;">Income, occupancy, and yield trends</div></div>
            <div class="ldp-stats" style="grid-template-columns:repeat(3,1fr);">
              <div class="ldp-stat green"><div class="ldp-stat-label">Avg Rental Yield</div><div class="ldp-stat-val">7.2<span class="ldp-stat-unit">%</span></div><div class="ldp-stat-chg up">↑ Above market avg</div></div>
              <div class="ldp-stat teal"><div class="ldp-stat-label">Avg Occupancy (YTD)</div><div class="ldp-stat-val">79<span class="ldp-stat-unit">%</span></div><div class="ldp-stat-chg up">↑ +3% vs 2025</div></div>
              <div class="ldp-stat"><div class="ldp-stat-label">Total Income (YTD)</div><div class="ldp-stat-val">1.8<span class="ldp-stat-unit">M KES</span></div><div class="ldp-stat-chg up">↑ +14% YoY</div></div>
            </div>
            <div class="ldp-card">
              <div class="ldp-card-hdr"><div class="ldp-card-title">Monthly Income (Last 8 months)</div></div>
              <div class="ldp-card-body" id="ldp-income-chart-wrap"></div>
            </div>
          </div>

          <!-- ── VIEW: MAINTENANCE ── -->
          <div class="ldp-view" id="ldp-maintenance">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#FAFAF8;">Maintenance</div><div style="font-size:12px;color:#8B8880;margin-top:2px;">5 open requests · 1 urgent · 1 completed this week</div></div>
              <button class="ldp-btn-gold" onclick="ldpToast('New maintenance request form opened')">＋ Log Request</button>
            </div>
            <div class="ldp-card">
              <div class="ldp-card-body" style="padding-top:8px;padding-bottom:8px;" id="ldp-maint-full"></div>
            </div>
          </div>

          <!-- ── VIEW: DOCUMENTS ── -->
          <div class="ldp-view" id="ldp-docs">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#FAFAF8;">Documents</div><div style="font-size:12px;color:#8B8880;margin-top:2px;">Leases, receipts, and compliance documents</div></div>
              <button class="ldp-btn-gold" onclick="ldpToast('Upload document dialog opened')">＋ Upload</button>
            </div>
            <div class="ldp-card" id="ldp-docs-list"></div>
          </div>

          <!-- ── VIEW: MESSAGES ── -->
          <div class="ldp-view" id="ldp-messages-v">
            <div style="margin-bottom:16px;"><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#FAFAF8;">Messages</div><div style="font-size:12px;color:#8B8880;margin-top:2px;">Inbox · 2 unread</div></div>
            <div class="ldp-card" style="display:grid;grid-template-columns:260px 1fr;overflow:hidden;min-height:400px;">
              <div style="border-right:1px solid rgba(255,255,255,.07);overflow-y:auto;" id="ldp-msg-threads"></div>
              <div style="display:flex;flex-direction:column;">
                <div style="flex:1;padding:18px;font-size:13px;color:#8B8880;display:flex;align-items:center;justify-content:center;" id="ldp-msg-body">Select a conversation</div>
                <div style="padding:12px 14px;border-top:1px solid rgba(255,255,255,.07);display:flex;gap:8px;">
                  <input id="ldp-msg-input" class="ldp-searchbar" style="flex:1;width:auto;padding:9px 14px;" placeholder="Type a message…" onkeydown="if(event.key==='Enter')ldpSendMsg()">
                  <button class="ldp-btn-gold" onclick="ldpSendMsg()">Send</button>
                </div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: PROPERTIES ── -->
          <div class="ldp-view" id="ldp-properties">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#FAFAF8;">My Properties</div><div style="font-size:12px;color:#8B8880;margin-top:2px;">8 active listings · Share on Nyumba marketplace</div></div>
              <div style="display:flex;gap:8px;">
                <button class="ldp-btn-outline" onclick="closeLandlordPortal();openShareModal('buy2')">📤 Share a Listing</button>
                <button class="ldp-btn-gold" onclick="closeLandlordPortal();SP('list-property')">＋ Add to Nyumba</button>
              </div>
            </div>
            <div class="ldp-card" id="ldp-props-full"></div>
          </div>

          <!-- ── VIEW: SETTINGS ── -->
          <div class="ldp-view" id="ldp-settings">
            <div style="margin-bottom:20px;"><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:#FAFAF8;">Settings</div></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;">
              <div class="ldp-card">
                <div class="ldp-card-hdr"><div class="ldp-card-title">Profile</div></div>
                <div class="ldp-card-body" style="display:flex;flex-direction:column;gap:13px;">
                  <div><label style="font-size:11px;color:#8B8880;display:block;margin-bottom:4px;text-transform:uppercase;letter-spacing:.04em;">Full Name</label><input value="James Mwangi" style="width:100%;background:#252420;border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:9px 12px;color:#FAFAF8;font-family:'DM Sans',sans-serif;font-size:13px;outline:none;"></div>
                  <div><label style="font-size:11px;color:#8B8880;display:block;margin-bottom:4px;text-transform:uppercase;letter-spacing:.04em;">Email</label><input value="james@example.co.ke" style="width:100%;background:#252420;border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:9px 12px;color:#FAFAF8;font-family:'DM Sans',sans-serif;font-size:13px;outline:none;"></div>
                  <div><label style="font-size:11px;color:#8B8880;display:block;margin-bottom:4px;text-transform:uppercase;letter-spacing:.04em;">Phone (M-Pesa)</label><input value="+254 722 345 678" style="width:100%;background:#252420;border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:9px 12px;color:#FAFAF8;font-family:'DM Sans',sans-serif;font-size:13px;outline:none;"></div>
                  <button class="ldp-btn-gold" onclick="ldpToast('Profile saved ✓')">Save Changes</button>
                </div>
              </div>
              <div class="ldp-card">
                <div class="ldp-card-hdr"><div class="ldp-card-title">Notifications</div></div>
                <div class="ldp-card-body" style="display:flex;flex-direction:column;gap:13px;">
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:#E8E5DF;">Rent payment received</span><input type="checkbox" checked></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:#E8E5DF;">Overdue rent alert</span><input type="checkbox" checked></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:#E8E5DF;">Maintenance request</span><input type="checkbox" checked></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:#E8E5DF;">New tenant message</span><input type="checkbox" checked></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:#E8E5DF;">Lease expiry (30 days)</span><input type="checkbox"></label>
                  <button class="ldp-btn-gold" style="margin-top:6px;" onclick="ldpToast('Notification preferences saved ✓')">Save</button>
                </div>
              </div>
            </div>
          </div>

        </div><!-- /ldp-content-area -->
      </div><!-- /ldp-main -->
    </div>
  `;
}
