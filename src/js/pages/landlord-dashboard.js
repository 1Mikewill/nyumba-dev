// ─────────────────────────────────────────────────────────────
// WI-22 notes on the markup below.
//
// These were originally written as HTML comments inside the template
// literal. That made them string data rather than comments: the minifier
// could not strip them, so they shipped to every browser and were injected
// into the live DOM -- which put the fabricated figures this work item
// removed straight back into the page source. Kept here instead, where
// they inform maintainers without being served to anyone.
// ─────────────────────────────────────────────────────────────
//
// WI-22: was "Good morning, James · April 2026" -- a hardcoded
//                 first name and month shown to every landlord until they
//                 happened to click a nav item. ldpUpdateSummaries() now fills
//                 this from the real session on open (see ldpApplyTopbar).
//
// Subscription banner.
//
// WI-22: this used to be static markup reading "Portfolio Manager /
// Active Subscription · Renews May 1, 2026" for every landlord who
// opened the portal, regardless of whether they had a subscription
// at all. The real state was already being fetched by
// ldpLoadSubscription() (app.js) but rendered into a different
// element in the Settings section, so the two disagreed and the
// dashboard's version was simply false for anyone unsubscribed --
// telling them they were paying for something they were not.
//
// Now filled from the same single fetch as the settings panel. It
// starts blank rather than optimistic: an unsubscribed landlord must
// never see "Active" even for the moment before the fetch lands.
//
// WI-22: was a hardcoded "Inbox · 2 unread" with no id, so every landlord
//                 saw "2 unread" whatever their inbox actually held. Filled by
//                 ldpUpdateSummaries() from the same real thread data the topbar uses.

export function renderLandlordDashboardPage() {
  const root = document.getElementById('landlord-dashboard');
  if (!root || root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div id="landlord-portal">

      <div class="ldp-sidebar-backdrop" onclick="togglePortalSidebar()"></div>

      <!-- SIDEBAR -->
      <aside class="ldp-sidebar">
        <div class="ldp-logo">
          <img class="ldp-logo-mark" src="/omari-mark.png" alt="OMARI" style="object-fit:cover;">
          <div>
            <div class="ldp-logo-text">OMARI</div>
            <div class="ldp-logo-sub">Landlord Portal</div>
          </div>
          <button class="ldp-exit" onclick="closeLandlordPortal()" title="Back to OMARI">✕</button>
        </div>

        <div class="ldp-nav">
          <div class="ldp-nav-group">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Overview <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item ldp-active" onclick="ldpNav(this,'ldp-dashboard')">
                <span class="ldp-nav-icon">⊞</span> Dashboard
              </div>
              <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-properties')">
                <span class="ldp-nav-icon">🏘</span> My Properties
                <span class="ldp-badge amber" id="ldp-badge-props">—</span>
              </div>
              <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-tenants')">
                <span class="ldp-nav-icon">👥</span> Tenants
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Finance <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-rent')">
                <span class="ldp-nav-icon">💳</span> Rent Collection
                <span class="ldp-badge" id="ldp-badge-rent">—</span>
              </div>
              <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-income-statement');ldpLoadIncomeStatement()">
                <span class="ldp-nav-icon">📑</span> Income Statement
              </div>
              <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-analytics')">
                <span class="ldp-nav-icon">📊</span> Analytics
              </div>
              <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-docs')">
                <span class="ldp-nav-icon">🧾</span> Documents
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Management <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-maintenance')">
                <span class="ldp-nav-icon">🔧</span> Maintenance
                <span class="ldp-badge" id="ldp-badge-maint">—</span>
              </div>
              <div class="ldp-nav-item" onclick="ldpNav(this,'ldp-messages-v')">
                <span class="ldp-nav-icon">💬</span> Messages
                <span class="ldp-badge" id="ldp-badge-msgs" style="display:none;"></span>
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Account <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" id="ldp-nav-plan" onclick="ldpNav(this,'ldp-plan')">
                <span class="ldp-nav-icon">💳</span> My Plan
              </div>
              <div class="ldp-nav-item" id="ldp-nav-settings" onclick="ldpNav(this,'ldp-settings')">
                <span class="ldp-nav-icon">⚙️</span> Settings
              </div>
              <div class="ldp-nav-item" onclick="closeLandlordPortal();SP('list-property')">
                <span class="ldp-nav-icon">➕</span> List a Property
              </div>
            </div>
          </div>
        </div>

        <div class="ldp-user">
          <div class="ldp-avatar" id="ldp-user-avatar" role="button" tabindex="0" title="My account" onclick="openAccountPanel()" style="cursor:pointer;">—</div>
          <div>
            <div class="ldp-user-name" id="ldp-user-name">—</div>
            <div class="ldp-user-role">Landlord</div>
          </div>
        </div>
      </aside>

      <!-- MAIN AREA -->
      <div class="ldp-main">

        <!-- TOPBAR -->
        <div class="ldp-topbar">
          <div class="ldp-hamburger" onclick="togglePortalSidebar()">☰</div>
          <div id="ldp-topbar-info">
            <div class="ldp-topbar-title">Landlord Dashboard</div>
            <div class="ldp-topbar-sub"></div>
          </div>
          <div class="ldp-topbar-right">
            <div class="ldp-searchbar">
              <span style="color:var(--stone);font-size:13px">🔍</span>
              <input type="text" placeholder="Search properties, tenants…" oninput="ldpSearch(this.value)">
            </div>
            <div class="ldp-icon-btn" onclick="toggleTheme()" title="Toggle dark mode"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg></div>
            <div class="ldp-icon-btn" id="ldp-notif-btn" onclick="ldpToggleNotifications(event)">
              🔔<span class="msg-badge" id="ldp-notif-dot" hidden></span>
              <div class="ldp-notif-panel" id="ldp-notif-panel" onclick="event.stopPropagation()">
                <div class="notif-header">
                  <div class="notif-title">Notifications <span id="ldp-notif-count" style="background:var(--sur2);color:var(--stone);font-size:11px;padding:1px 7px;border-radius:20px;margin-left:5px;font-weight:600;">0</span></div>
                  <div class="notif-clear" onclick="clearAllNotifs()">Mark all read</div>
                </div>
                <div class="notif-list" id="ldp-notif-list"></div>
              </div>
            </div>
            <div class="ldp-icon-btn" onclick="ldpNav(document.getElementById('ldp-nav-settings'),'ldp-settings')">⚙</div>
            <button class="ldp-btn-gold" onclick="openLandlordSavePropertyModal()">
              ＋ Add Property
            </button>
            <button class="ldp-btn-outline" onclick="closeLandlordPortal()">← Exit Portal</button>
          </div>
        </div>

        <!-- SCROLLABLE CONTENT -->
        <div class="ldp-content" id="ldp-content-area">

          <!-- ── VIEW: DASHBOARD ── -->
          <div class="ldp-view active" id="ldp-dashboard">
            <div class="ldp-sub-banner" id="ldp-sub-banner" style="display:none;"></div>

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
                <div class="ldp-stat-val" id="ldp-stat-props">—</div>
                <div class="ldp-stat-icon">🏘</div>
              </div>
              <div class="ldp-stat teal">
                <div class="ldp-stat-label">Occupied Units</div>
                <div class="ldp-stat-val" id="ldp-stat-occupied">—</div>
                <div class="ldp-stat-icon">🔑</div>
              </div>
              <div class="ldp-stat green">
                <div class="ldp-stat-label">Monthly Income</div>
                <div class="ldp-stat-val" id="ldp-stat-income">—</div>
                <div class="ldp-stat-icon">💵</div>
              </div>
              <div class="ldp-stat amber">
                <div class="ldp-stat-label">Outstanding</div>
                <div class="ldp-stat-val" id="ldp-stat-outstanding">—</div>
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
                    <div class="ldp-card-sub" id="ldp-props-summary-sub">Loading…</div>
                  </div>
                  <span class="ldp-card-act" onclick="ldpNav(null,'ldp-properties')">View All →</span>
                </div>
                <div style="overflow-x:auto;">
                  <table class="ldp-table">
                    <thead><tr>
                      <th>Property</th><th>Occupancy</th><th>Price</th><th>Status</th>
                    </tr></thead>
                    <tbody id="ldp-props-summary-body"></tbody>
                  </table>
                </div>
              </div>

              <!-- Right: Occupancy chart + Activity -->
              <div style="display:flex;flex-direction:column;gap:16px;">
                <div class="ldp-card">
                  <div class="ldp-card-hdr"><div><div class="ldp-card-title">Occupancy</div><div class="ldp-card-sub">Units let right now</div></div></div>
                  <div class="ldp-card-body">
                    <div class="ldp-occ-chart" id="ldp-occ-chart"></div>
                    <div style="display:flex;gap:14px;margin-top:12px;">
                      <div style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--stone)"><div style="width:9px;height:9px;border-radius:2px;background:var(--gold)"></div>Occupied</div>
                      <div style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--stone)"><div style="width:9px;height:9px;border-radius:2px;background:rgba(212,175,55,.2)"></div>Vacant</div>
                    </div>
                  </div>
                </div>
                <div class="ldp-card">
                  <div class="ldp-card-hdr"><div class="ldp-card-title">Recent Activity</div></div>
                  <div class="ldp-card-body" style="padding-top:6px;padding-bottom:6px;" id="ldp-activity-feed"></div>
                </div>
              </div>
            </div>

            <!-- Bottom: Rent + Maintenance -->
            <div class="ldp-bottom-grid">
              <!-- Rent Collection -->
              <div class="ldp-card">
                <div class="ldp-card-hdr"><div><div class="ldp-card-title">Rent Collection</div></div><span class="ldp-card-act" onclick="ldpNav(null,'ldp-rent')">View All</span></div>
                <div class="ldp-card-body" style="padding-top:6px;padding-bottom:6px;" id="ldp-rent-summary"></div>
              </div>
              <!-- Maintenance -->
              <div class="ldp-card">
                <div class="ldp-card-hdr"><div><div class="ldp-card-title">Maintenance Requests</div></div><span class="ldp-card-act" onclick="ldpNav(null,'ldp-maintenance')">View All</span></div>
                <div class="ldp-card-body" style="padding-top:6px;padding-bottom:6px;" id="ldp-maint-summary"></div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: TENANTS ── -->
          <div class="ldp-view" id="ldp-tenants">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">Tenants</div><div style="font-size:12px;color:var(--stone);margin-top:2px;" id="ldp-tenants-sub">Loading…</div></div>
              <button class="ldp-btn-gold" onclick="document.getElementById('ldp-tenant-form').style.display=document.getElementById('ldp-tenant-form').style.display==='none'?'block':'none'">＋ Add Tenant</button>
            </div>
            <div class="ldp-card" id="ldp-tenant-form" style="display:none;margin-bottom:16px;padding:16px;">
              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:10px;">
                <select id="ldp-nt-listing" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;"><option value="">Select property…</option></select>
                <input id="ldp-nt-name" placeholder="Tenant name" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                <input id="ldp-nt-phone" placeholder="Phone" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                <input id="ldp-nt-email" type="email" placeholder="Email (for messages and rent reminders)" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                <input id="ldp-nt-unit" placeholder="Unit label (e.g. 3A)" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                <input id="ldp-nt-code" placeholder="Payment code (uses unit label if empty)" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                <input id="ldp-nt-rent" type="number" placeholder="Monthly rent (KES)" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                <input id="ldp-nt-lease-start" type="date" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
              </div>
              <button class="ldp-btn-gold" onclick="ldpSubmitTenant()">Add Tenant</button>
            </div>
            <div class="ldp-tenant-grid" id="ldp-tenant-grid"></div>
          </div>

          <!-- ── VIEW: RENT COLLECTION ── -->
          <div class="ldp-view" id="ldp-rent">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">Rent Collection</div><div style="font-size:12px;color:var(--stone);margin-top:2px;" id="ldp-rent-sub">Loading…</div></div>
              <button class="ldp-btn-gold" onclick="ldpGenerateRent()">💳 Generate This Month's Rent</button>
            </div>
            <div class="ldp-card" style="margin-bottom:16px;" id="ldp-paybill-card">
              <div class="ldp-card-hdr">
                <div>
                  <div class="ldp-card-title" data-help="paybill">Your M-Pesa Paybill</div>
                  <div class="ldp-card-sub">Rent goes straight to your Paybill. OMARI only records it and never holds your money.</div>
                </div>
              </div>
              <div class="ldp-card-body">
                <div id="ldp-paybill-state" style="font-size:13px;color:var(--text);">Loading…</div>
                <div id="ldp-paybill-registration-help" style="margin-top:6px;color:var(--stone);font-size:12.5px;line-height:1.6;"></div>
                <div id="ldp-paybill-setup" style="display:none;margin-top:14px;">
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;">
                    <label class="fl">Paybill number<input class="fi" id="ldp-paybill-shortcode" inputmode="numeric" autocomplete="off"></label>
                    <label class="fl">Consumer key<input class="fi" id="ldp-paybill-consumer-key" autocomplete="off"></label>
                    <label class="fl">Consumer secret<input class="fi" id="ldp-paybill-consumer-secret" type="password" autocomplete="new-password"></label>
                  </div>
                  <div style="font-size:12px;color:var(--stone);margin:8px 0 12px;line-height:1.6;">The key and secret come from your Paybill's app on Safaricom's Daraja developer portal, under My Apps.</div>
                  <button class="ldp-btn-gold" onclick="ldpSavePaybillAccount()">Connect Paybill</button>
                </div>
                <div id="ldp-paybill-auto-wrap" style="display:none;margin-top:14px;">
                  <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;">
                    <input id="ldp-paybill-auto-allocate" type="checkbox" disabled onchange="ldpTogglePaybillAutoAllocate(this.checked)">
                    Match payments to rent automatically using each tenant’s payment code, oldest month first.
                  </label>
                </div>
              </div>
            </div>
            <div id="ldp-bank-cards"></div>
            <div class="ldp-card" style="margin-bottom:16px;display:none;" id="ldp-paybill-review-card">
              <div class="ldp-card-hdr"><div class="ldp-card-title">Needs attention</div></div>
              <div class="ldp-card-body" id="ldp-paybill-review"></div>
            </div>
            <div class="ldp-card" style="margin-bottom:16px;display:none;" id="ldp-paybill-payments-card">
              <div class="ldp-card-hdr">
                <div><div class="ldp-card-title" data-help="payments">Payments received</div><div class="ldp-card-sub">OMARI checks each payment against your statement before it counts.</div></div>
                <select id="ldp-paybill-filter" onchange="ldpRenderPaybillReceipts()" aria-label="Show payments" style="margin-left:auto;">
                  <option value="all">All payments</option><option value="review">Needs attention</option><option value="allocated">Matched to rent</option><option value="unallocated">Not fully matched</option>
                </select>
              </div>
              <div style="overflow-x:auto;">
                <table class="ldp-table ldp-pay-table">
                  <thead><tr><th>Date</th><th>Amount</th><th>Status</th><th>Code typed</th><th>Paid from</th><th>Payment reference</th></tr></thead>
                  <tbody id="ldp-paybill-receipts"></tbody>
                </table>
              </div>
            </div>
            <div class="ldp-card" style="margin-bottom:16px;">
              <div class="ldp-card-hdr"><div class="ldp-card-title" data-help="balance">Balance Overview</div></div>
              <div class="ldp-card-body" style="display:flex;align-items:center;gap:28px;flex-wrap:wrap;">
                <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Available</div><div style="font-size:22px;font-weight:700;color:var(--d-green,#2A9D8F);" id="ldp-balance-available">—</div></div>
                <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Pending (held)</div><div style="font-size:22px;font-weight:700;color:var(--text);" id="ldp-balance-pending">—</div></div>
                <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Outstanding</div><div style="font-size:22px;font-weight:700;color:var(--d-amber,#C8963C);" id="ldp-balance-outstanding">—</div></div>
                <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Monthly Revenue</div><div style="font-size:22px;font-weight:700;color:var(--text);" id="ldp-balance-monthly">—</div></div>
                <button class="ldp-btn-outline" style="margin-left:auto;" onclick="ldpWithdraw()">↗ Withdraw</button>
              </div>
            </div>
            <div class="ldp-card">
              <div class="ldp-card-hdr">
                <div><div class="ldp-card-title">Payment Status</div></div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                  <div style="display:flex;gap:8px;" id="ldp-rent-status-pills"></div>
                  <button class="ldp-btn-outline" id="ldp-rent-remind-all" onclick="ldpRemindAllUnpaid()">🔔 Remind unpaid</button>
                </div>
              </div>
              <label class="ldp-auto-remind" for="ldp-auto-remind">
                <input type="checkbox" id="ldp-auto-remind" onchange="ldpToggleAutoRemind(this.checked)">
                <span><strong>Remind tenants automatically.</strong> From the due date, OMARI emails a reminder to each tenant who hasn't paid, then again every 3 days, up to 3 times per month's rent, only between 8am and 8pm. Tenants with no email on file are skipped.</span>
              </label>
              <div id="ldp-rent-remind-result"></div>
              <div class="ldp-card-body" id="ldp-rent-full"></div>
            </div>
          </div>

          <!-- ── VIEW: INCOME STATEMENT (WI-35) ── -->
          <div class="ldp-view" id="ldp-income-statement">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;flex-wrap:wrap;gap:12px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">Income Statement</div><div style="font-size:12px;color:var(--stone);margin-top:2px;">Monthly income vs. expenses, per property</div></div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                <select id="ldp-is-year" onchange="ldpLoadIncomeStatement()" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                  ${[0, 1, 2, 3, 4].map(function(i) { var y = new Date().getFullYear() - i; return '<option value="'+y+'">'+y+'</option>'; }).join('')}
                </select>
                <select id="ldp-is-property" onchange="ldpLoadIncomeStatement()" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                  <option value="">All properties</option>
                </select>
                <button class="ldp-btn-outline" onclick="ldpExportIncomeStatementCsv()">⬇ Export CSV</button>
              </div>
            </div>

            <div class="ldp-stats" style="grid-template-columns:repeat(3,1fr);">
              <div class="ldp-stat green"><div class="ldp-stat-label">Total Income</div><div class="ldp-stat-val" id="ldp-is-income">—</div></div>
              <div class="ldp-stat amber"><div class="ldp-stat-label">Total Expenses</div><div class="ldp-stat-val" id="ldp-is-expenses">—</div></div>
              <div class="ldp-stat teal"><div class="ldp-stat-label">Net</div><div class="ldp-stat-val" id="ldp-is-net">—</div></div>
            </div>
            <div style="font-size:12px;color:var(--stone);margin:-8px 0 16px;" id="ldp-is-sub-note"></div>

            <div class="ldp-card" style="margin-bottom:16px;">
              <div class="ldp-card-hdr"><div class="ldp-card-title">Monthly Breakdown</div></div>
              <div style="overflow-x:auto;">
                <table class="ldp-table">
                  <thead><tr><th>Month</th><th>Income</th><th>Maintenance</th><th>Subscription</th><th>Expenses</th><th>Net</th></tr></thead>
                  <tbody id="ldp-is-monthly-body"></tbody>
                </table>
              </div>
            </div>

            <div class="ldp-card">
              <div class="ldp-card-hdr">
                <div><div class="ldp-card-title">Per-Property Breakdown</div><div class="ldp-card-sub">Excludes the OMARI subscription premium — that's billed once per landlord, not per property</div></div>
              </div>
              <div style="overflow-x:auto;">
                <table class="ldp-table">
                  <thead><tr><th>Property</th><th>Income</th><th>Maintenance</th><th>Net</th></tr></thead>
                  <tbody id="ldp-is-property-body"></tbody>
                </table>
              </div>
            </div>
          </div>

          <!-- ── VIEW: ANALYTICS ── -->
          <div class="ldp-view" id="ldp-analytics">
            <div style="margin-bottom:20px;"><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">Analytics</div><div style="font-size:12px;color:var(--stone);margin-top:2px;">Income, occupancy, and yield trends</div></div>
            <div class="ldp-stats" style="grid-template-columns:repeat(2,1fr);">
              <div class="ldp-stat teal"><div class="ldp-stat-label">Current Occupancy</div><div class="ldp-stat-val" id="ldp-an-occupancy">—</div></div>
              <div class="ldp-stat"><div class="ldp-stat-label">Total Income (YTD)</div><div class="ldp-stat-val" id="ldp-an-ytd">—</div></div>
            </div>
            <div class="ldp-card">
              <div class="ldp-card-hdr"><div class="ldp-card-title">Monthly Income (Last 8 months)</div></div>
              <div class="ldp-card-body" id="ldp-income-chart-wrap"></div>
            </div>
          </div>

          <!-- ── VIEW: MAINTENANCE ── -->
          <div class="ldp-view" id="ldp-maintenance">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">Maintenance</div><div style="font-size:12px;color:var(--stone);margin-top:2px;" id="ldp-maint-sub">Loading…</div></div>
              <button class="ldp-btn-gold" onclick="document.getElementById('ldp-maint-form').style.display=document.getElementById('ldp-maint-form').style.display==='none'?'block':'none'">＋ Log Request</button>
            </div>
            <div class="ldp-card" id="ldp-maint-form" style="display:none;margin-bottom:16px;padding:16px;">
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:10px;">
                <select id="ldp-maint-tenant" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;"><option value="">Select tenant…</option></select>
                <input id="ldp-maint-title" placeholder="Issue title" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                <select id="ldp-maint-priority" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-size:13px;">
                  <option value="low">Low</option><option value="medium" selected>Medium</option><option value="high">High</option><option value="urgent">Urgent</option>
                </select>
              </div>
              <button class="ldp-btn-gold" onclick="ldpSubmitMaintenance()">Log Request</button>
            </div>
            <div class="ldp-card">
              <div class="ldp-card-body" style="padding-top:8px;padding-bottom:8px;" id="ldp-maint-full"></div>
            </div>
          </div>

          <!-- ── VIEW: DOCUMENTS ── -->
          <div class="ldp-view" id="ldp-docs">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">Documents</div><div style="font-size:12px;color:var(--stone);margin-top:2px;">Leases, receipts, and compliance documents</div></div>
              <button class="ldp-btn-gold" onclick="document.getElementById('ldp-doc-file-input').click()">＋ Upload</button>
              <input type="file" id="ldp-doc-file-input" style="display:none;" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onchange="ldpUploadDocumentFile(this.files[0]);this.value=''">
            </div>
            <div class="ldp-card" id="ldp-docs-list"></div>
          </div>

          <!-- ── VIEW: MESSAGES ── -->
          <!-- Tenants: the landlord's own tenants -- messages and rent
               reminders by email, OMARI inbox, WhatsApp or SMS
               (src/js/landlord.js, server/tenantMessaging.js).
               Inquiries: everyone else who messaged about a listing
               (the regular /api/messages inbox). -->
          <div class="ldp-view" id="ldp-messages-v">
            <div class="ldp-msg-top">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">Messages</div><div style="font-size:12px;color:var(--stone);margin-top:2px;" id="ldp-msgs-inbox-sub">Inbox</div></div>
              <div class="ldp-msg-top-actions">
                <div class="ldp-msg-tabs" role="tablist" aria-label="Message folders">
                  <button type="button" role="tab" class="ldp-msg-tab ldp-active" id="ldp-msg-tab-tenants" aria-selected="true" onclick="ldpMsgSetTab('tenants')">Tenants <span class="ldp-msg-tab-count" id="ldp-msg-ten-count"></span></button>
                  <button type="button" role="tab" class="ldp-msg-tab" id="ldp-msg-tab-inquiries" aria-selected="false" onclick="ldpMsgSetTab('inquiries')">Inquiries <span class="ldp-msg-tab-count" id="ldp-msg-inq-count"></span></button>
                </div>
                <button class="ldp-btn-gold" id="ldp-msg-broadcast-btn" onclick="ldpOpenBroadcast()">📣 Message all tenants</button>
              </div>
            </div>
            <div class="ldp-card ldp-msg-grid" id="ldp-msg-grid" style="display:grid;grid-template-columns:280px 1fr;overflow:hidden;min-height:460px;">
              <div class="ldp-msg-thread-list" style="border-right:1px solid var(--bdr);overflow-y:auto;max-height:640px;" id="ldp-msg-threads"></div>
              <div class="ldp-msg-conversation" style="display:flex;flex-direction:column;min-width:0;">
                <button class="ldp-btn-gold ldp-msg-back-btn" style="display:none;margin:10px 10px 0;font-size:12px;padding:6px 10px;align-self:flex-start;" onclick="ldpCloseMobileThread()">← Back</button>
                <div id="ldp-msg-head"></div>
                <div class="ldp-msg-body empty" id="ldp-msg-body">Select a conversation</div>
                <div class="ldp-msg-compose" id="ldp-msg-compose">
                  <div class="ldp-msg-templates" id="ldp-msg-templates"></div>
                  <div id="ldp-msg-mode"></div>
                  <textarea id="ldp-msg-input" class="ldp-msg-input" rows="3" placeholder="Type a message…" aria-label="Message" oninput="ldpAutosizeInput()" onkeydown="if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();ldpSendMsg();}"></textarea>
                  <div class="ldp-msg-actions" id="ldp-msg-actions"><button class="ldp-btn-gold" id="ldp-msg-send" onclick="ldpSendMsg()">Send</button></div>
                  <div class="ldp-msg-hint" id="ldp-msg-hint"></div>
                </div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: PROPERTIES ── -->
          <div class="ldp-view" id="ldp-properties">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">
              <div><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">My Properties</div><div style="font-size:12px;color:var(--stone);margin-top:2px;" id="ldp-props-sub">Loading…</div></div>
              <button class="ldp-toggle-btn" id="ldp-vacant-only-btn" onclick="ldpToggleVacantOnly()">Vacant only</button>
              <input type="file" id="ldp-verify-file-input" style="display:none;" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onchange="ldpUploadVerificationFile(this.files[0]);this.value=''">
            </div>
            <div class="ldp-card" id="ldp-props-full"></div>
          </div>

          <!-- ── VIEW: MY PLAN ── -->
          <div class="ldp-view" id="ldp-plan">
            <div style="margin-bottom:20px;"><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">My Plan</div><div style="font-size:12px;color:var(--stone);margin-top:2px;">What OMARI costs you, and paying for it</div></div>
            <div class="ldp-card" style="margin-bottom:16px;max-width:720px;">
              <div class="ldp-card-hdr"><div class="ldp-card-title" data-help="plan">Your OMARI Plan</div></div>
              <div class="ldp-card-body" id="ldp-subscription-body">
                <div style="color:var(--stone);font-size:13px;">Loading…</div>
              </div>
            </div>
          </div>

          <!-- ── VIEW: SETTINGS ── -->
          <div class="ldp-view" id="ldp-settings">
            <div style="margin-bottom:20px;"><div style="font-family:'Playfair Display',serif;font-size:22px;font-weight:700;color:var(--text);">Settings</div></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;">
              <div class="ldp-card">
                <div class="ldp-card-hdr"><div class="ldp-card-title">Profile</div></div>
                <div class="ldp-card-body" style="display:flex;flex-direction:column;gap:13px;">
                  <div><label style="font-size:11px;color:var(--stone);display:block;margin-bottom:4px;text-transform:uppercase;letter-spacing:.04em;">Full Name</label><input id="ldp-set-name" style="width:100%;background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-family:'DM Sans',sans-serif;font-size:13px;outline:none;"></div>
                  <div><label style="font-size:11px;color:var(--stone);display:block;margin-bottom:4px;text-transform:uppercase;letter-spacing:.04em;">Email</label><input id="ldp-set-email" disabled style="width:100%;background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--stone);font-family:'DM Sans',sans-serif;font-size:13px;outline:none;"></div>
                  <div><label style="font-size:11px;color:var(--stone);display:block;margin-bottom:4px;text-transform:uppercase;letter-spacing:.04em;">Phone (M-Pesa)</label><input id="ldp-set-phone" style="width:100%;background:var(--sur2);border:1px solid var(--bdr);border-radius:8px;padding:9px 12px;color:var(--text);font-family:'DM Sans',sans-serif;font-size:13px;outline:none;"></div>
                  <button class="ldp-btn-gold" onclick="ldpSaveProfile()">Save Changes</button>
                </div>
              </div>
              <div class="ldp-card">
                <div class="ldp-card-hdr"><div class="ldp-card-title">Notifications</div></div>
                <div class="ldp-card-body" style="display:flex;flex-direction:column;gap:13px;">
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:var(--text);">Rent payment received</span><input type="checkbox" id="ldp-pref-rent_payment_received"></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:var(--text);">Overdue rent alert</span><input type="checkbox" id="ldp-pref-rent_overdue_alert"></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:var(--text);">Maintenance request</span><input type="checkbox" id="ldp-pref-maintenance_request"></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:var(--text);">New tenant message</span><input type="checkbox" id="ldp-pref-new_tenant_message"></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;font-size:13px;cursor:pointer;"><span style="color:var(--text);">Lease expiry (30 days)</span><input type="checkbox" id="ldp-pref-lease_expiry"></label>
                  <button class="ldp-btn-gold" style="margin-top:6px;" onclick="ldpSaveNotificationPreferences()">Save</button>
                </div>
              </div>
            </div>
          </div>

        </div><!-- /ldp-content-area -->
      </div><!-- /ldp-main -->
    </div>
  `;

  if (typeof window.openLandlordPortal === 'function') window.openLandlordPortal();
}
