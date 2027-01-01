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
// WI-22: a "💡 Response Time Score" card used to sit to the right of
// Lead Sources, showing "⭐ 4.8" and a matching 85% progress bar.
// Both were hardcoded -- #response-score was never written to by any
// code, so every agent on the platform saw the same 4.8 regardless of
// how they actually behaved. The card also told them the score
// "determines algorithm ranking", which no ranking code implements.
//
// Removed rather than wired up: OMARI records no response times at
// all (no response_time / first_response column exists anywhere in
// the schema), so there is no real score to show. If enquiry response
// latency is ever tracked, this is where it belongs.
//
// WI-22: a "📈 Price Trends by Area" card used to sit here with
// five hardcoded movements (Kilimani +3.2%, Westlands -1.4%,
// Ruiru +7.1%, Karen +5.6%, Diani Beach +8.2%). #price-trends-list
// was never written to by any code, so those five numbers were
// the same for every agent, every day, since the day they were
// typed -- and agents quote figures like these to clients.
//
// Removed rather than refreshed: OMARI tracks no price history
// and has no market-data source.
//
// CORRECTION, and a warning to whoever reads this next. An earlier
// version of this note claimed the "Comparable Active Listings"
// panel beside it was "the real version of this idea, derived from
// actual live listings". That was wrong, and it conflated two
// unrelated things: server/routes/admin/listings.js genuinely does
// refuse to invent a benchmark below five real comparables, but the
// agent CMA tool here is not that code. runCMAReport()
// (src/js/app.js) is explicitly "// Mock market data" -- ten areas
// of invented price, rent, trend and listing-count, rendered under
// the label "Data: OMARI Market Index Q2 2026", an index that does
// not exist and whose page WI-22 deleted for that reason. Its
// comparables come from the PROPS demo object, and its "download
// PDF" button only fires a toast.
//
// So the CMA is the same defect as the card removed above, not the
// cure for it. It is left in place only because it is a whole
// feature rather than a stray literal; it is logged on the ops
// board for its own decision.

export function renderAgentDashboardPage() {
  const root = document.getElementById('agent-dashboard');
  if (!root) return;

  const user = window.currentUser;
  if (!user || user.role !== 'agent') {
    root.dataset.rendered = '';
    root.innerHTML = `
      <div style="max-width:480px;margin:100px auto;text-align:center;padding:32px;">
        <div style="font-size:32px;margin-bottom:12px;">🔒</div>
        <h2 style="margin-bottom:8px;">Agent access only</h2>
        <p style="color:var(--stone);font-size:13.5px;margin-bottom:20px;">
          The Agent CRM is restricted to verified agent accounts.
        </p>
        <button class="btn bg" onclick="closeAgentPortal()">Back to OMARI</button>
      </div>`;
    return;
  }

  if (root.dataset.rendered === '1') return;
  root.dataset.rendered = '1';
  root.innerHTML = `
    <div id="agent-portal">

      <div class="ldp-sidebar-backdrop" onclick="togglePortalSidebar()"></div>

      <!-- SIDEBAR -->
      <aside class="ldp-sidebar">
        <div class="ldp-logo">
          <img class="ldp-logo-mark" src="/omari-mark.png" alt="OMARI" style="object-fit:cover;">
          <div>
            <div class="ldp-logo-text">OMARI</div>
            <div class="ldp-logo-sub">Agent CRM</div>
          </div>
          <button class="ldp-exit" onclick="closeAgentPortal()" title="Back to OMARI">✕</button>
        </div>

        <div class="ldp-nav">
          <div class="ldp-nav-group">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Pipeline <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item ldp-active" onclick="setCRMTab('pipeline',this)">
                <span class="ldp-nav-icon">📋</span> Pipeline
              </div>
              <div class="ldp-nav-item" id="agp-nav-leads" onclick="setCRMTab('leads',this)">
                <span class="ldp-nav-icon">👥</span> Leads
                <span class="ldp-badge amber" id="agp-badge-leads">—</span>
              </div>
              <div class="ldp-nav-item" onclick="setCRMTab('viewings',this)">
                <span class="ldp-nav-icon">📅</span> Viewings
                <span class="ldp-badge" id="agp-badge-viewings">—</span>
              </div>
              <div class="ldp-nav-item" id="agp-nav-requests" onclick="setCRMTab('requests',this)">
                <span class="ldp-nav-icon">🏘️</span> Requests
                <span class="ldp-badge" id="agp-badge-requests">—</span>
              </div>
              <div class="ldp-nav-item" id="agp-nav-sources" onclick="setCRMTab('sources',this)">
                <span class="ldp-nav-icon">🔗</span> Lead Sources
              </div>
              <div class="ldp-nav-item" id="agp-nav-messages" onclick="setCRMTab('messages',this)">
                <span class="ldp-nav-icon">💬</span> Messages
                <span class="ldp-badge" id="agp-badge-msgs" style="display:none;"></span>
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Business <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="setCRMTab('commission',this)">
                <span class="ldp-nav-icon">💰</span> Commissions
              </div>
              <div class="ldp-nav-item" onclick="setCRMTab('performance',this)">
                <span class="ldp-nav-icon">📊</span> Performance
              </div>
              <div class="ldp-nav-item" onclick="setCRMTab('market',this)">
                <span class="ldp-nav-icon">🧠</span> Market Intel
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Compliance <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="setCRMTab('earb',this)">
                <span class="ldp-nav-icon">🏅</span> EARB
              </div>
            </div>
          </div>

          <div class="ldp-nav-group collapsed">
            <div class="ldp-nav-label" onclick="toggleNavGroup(this)">Account <span class="ldp-nav-chevron">▾</span></div>
            <div class="ldp-nav-group-items">
              <div class="ldp-nav-item" onclick="setCRMTab('listings',this)">
                <span class="ldp-nav-icon">🏠</span> My Listings
              </div>
              <div class="ldp-nav-item" id="agp-nav-plan" onclick="setCRMTab('plan',this)">
                <span class="ldp-nav-icon">💳</span> Plan &amp; Billing
              </div>
              <div class="ldp-nav-item" onclick="closeAgentPortal();SP('list-property')">
                <span class="ldp-nav-icon">➕</span> List a Property
              </div>
            </div>
          </div>
        </div>

        <div class="ldp-user">
          <div class="ldp-avatar" id="agp-user-avatar" role="button" tabindex="0" title="My account" onclick="openAccountPanel()" style="cursor:pointer;">—</div>
          <div>
            <div class="ldp-user-name" id="agp-user-name">—</div>
            <div class="ldp-user-role">Agent</div>
          </div>
        </div>
      </aside>

      <!-- MAIN AREA -->
      <div class="ldp-main">

        <!-- TOPBAR -->
        <div class="ldp-topbar">
          <div class="ldp-hamburger" onclick="togglePortalSidebar()">☰</div>
          <div id="agp-topbar-info">
            <div class="ldp-topbar-title">OMARI Agent CRM</div>
            <div class="ldp-topbar-sub">Lead pipeline, commissions, viewings &amp; EARB compliance</div>
          </div>
          <div class="ldp-topbar-right">
            <div class="ldp-searchbar">
              <span style="color:var(--stone);font-size:13px">🔍</span>
              <input type="text" id="agp-search" placeholder="Search leads…" oninput="agpSearchLeads(this.value)">
            </div>
            <div class="ldp-icon-btn" onclick="toggleTheme()" title="Toggle dark mode"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg></div>
            <div class="ldp-icon-btn" id="agp-notif-btn" onclick="agpToggleNotifications(event)">
              🔔<span class="msg-badge" id="agp-notif-dot" hidden></span>
              <div class="ldp-notif-panel agp-notif-panel" id="agp-notif-panel" onclick="event.stopPropagation()">
                <div class="notif-header">
                  <div class="notif-title">Notifications <span id="agp-notif-count" style="background:var(--sur2);color:var(--stone);font-size:11px;padding:1px 7px;border-radius:20px;margin-left:5px;font-weight:600;">0</span></div>
                  <div class="notif-clear" onclick="clearAllNotifs()">Mark all read</div>
                </div>
                <div class="notif-list" id="agp-notif-list"></div>
              </div>
            </div>
            <button class="ldp-btn-outline" onclick="openAddLeadModal()">+ Add Lead</button>
            <button class="ldp-btn-gold" onclick="closeAgentPortal();SP('list-property')">+ New Listing</button>
            <button class="ldp-btn-outline" onclick="closeAgentPortal()">← Exit Portal</button>
          </div>
        </div>

        <!-- SCROLLABLE CONTENT -->
        <div class="ldp-content" id="crm-content-area">

          <!-- Launch free period / trial / payment-due notice (plan-billing.js). -->
          <div id="agp-plan-strip"></div>

          <div id="crm-panel-plan" style="display:none;">
            <div id="agp-plan-card"></div>
            <div class="plan-features">
              <div class="plan-features-col">
                <div class="plan-features-title">Free for every agent</div>
                <ul><li>Unlimited listings</li><li>Enquiries and messages</li><li>Your public profile</li><li>3 Property Request replies a month</li></ul>
              </div>
              <div class="plan-features-col">
                <div class="plan-features-title">Agent Pro</div>
                <ul><li>Unlimited Property Request replies</li><li>CRM pipeline</li><li>Viewing scheduler and reminders</li><li>Listing stats</li><li>Pro placement in Find an Agent</li></ul>
              </div>
            </div>
          </div>

          <div id="crm-panel-pipeline">
            <div style="font-size:12px;color:var(--stone);margin-bottom:16px;">Tap → Next on a lead card to advance it through each stage. Swipe to see every stage — OMARI suggests the next action at each one.</div>
            <div class="hscroll-fade" id="kanban-board"></div>
          </div>

          <div id="crm-panel-sources" style="display:none;">
            <div style="font-size:12px;color:var(--stone);margin-bottom:16px;">Connect the accounts your ads run from, and new contacts arrive in your pipeline on their own.</div>
            <div id="lead-sources-body"></div>
          </div>

          <div id="crm-panel-messages" style="display:none;">
            <div style="font-size:12px;color:var(--stone);margin-bottom:16px;">Conversations with buyers and renters about your listings and property requests.</div>
            <div id="agp-msg-mount"></div>
          </div>

          <div id="crm-panel-leads" style="display:none;">
            <div style="display:flex;gap:10px;margin-bottom:18px;flex-wrap:wrap;">
              <input class="fi" id="lead-search" placeholder="Search by name or phone…" style="flex:1;font-size:13px;" oninput="filterLeads(this.value)">
              <select class="fi" id="lead-stage-filter" style="font-size:13px;" onchange="filterLeadsByStage(this.value)">
                <option value="">All stages</option>
                <option value="new_inquiry">New Inquiry</option>
                <option value="qualified">Qualified</option>
                <option value="viewing_booked">Viewing Booked</option>
                <option value="viewed">Viewed</option>
                <option value="offer_made">Offer Made</option>
                <option value="closed">Closed</option>
                <option value="lost">Lost</option>
              </select>
              <select class="fi" id="lead-source-filter" style="font-size:13px;" onchange="filterLeadsBySource(this.value)">
                <option value="">All sources</option>
                <option value="facebook_form">Facebook form</option>
                <option value="instagram_form">Instagram form</option>
                <option value="whatsapp_ad">WhatsApp ad</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="omari_share">OMARI share link</option>
                <option value="enquiry">OMARI enquiry</option>
                <option value="referral">Referral</option>
                <option value="listing">Listing</option>
                <option value="social">Social Media</option>
                <option value="direct">Direct</option>
              </select>
            </div>
            <div id="leads-list"></div>
          </div>

          <div id="crm-panel-viewings" style="display:none;">
            <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:20px;">
              <div>
                <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;margin-bottom:14px;">Upcoming Viewings</div>
                <div id="viewings-list"></div>
              </div>
              <div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:14px;">📅 Schedule a Viewing</div>
                  <div style="display:flex;flex-direction:column;gap:10px;">
                    <div class="fg"><label class="fl">Lead</label>
                      <select class="fi" id="view-lead-id" style="font-size:13px;" onchange="onViewingLeadChange()"><option value="">Select lead…</option></select>
                    </div>
                    <div class="fg"><label class="fl" for="view-listing-id">Listing</label>
                      <select class="fi" id="view-listing-id" style="font-size:13px;"><option value="">Loading your listings…</option></select>
                      <div style="font-size:11.5px;color:var(--stone);margin-top:4px;">Filled in from the listing the lead enquired about, when there is one.</div>
                    </div>
                    <div class="fg"><label class="fl">Date & Time</label>
                      <input class="fi" id="view-datetime" type="datetime-local" style="font-size:13px;">
                    </div>
                    <div style="background:#FFF3CD;border-radius:8px;padding:10px;font-size:12px;color:#633806;">
                      💡 <strong>M-Pesa Deposit:</strong> KES 500 refundable commitment deposit reduces ghost viewings by ~70%. Returned if buyer attends, forfeited if they ghost.
                    </div>
                    <button class="btn bp" style="width:100%;justify-content:center;" onclick="scheduleViewing()">Schedule Viewing</button>
                  </div>
                </div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-top:14px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:10px;">📊 Viewing Stats</div>
                  <div style="display:flex;flex-direction:column;gap:8px;font-size:13px;">
                    <div style="display:flex;justify-content:space-between;"><span style="color:var(--stone);">Scheduled</span><strong id="v-stat-scheduled">0</strong></div>
                    <div style="display:flex;justify-content:space-between;"><span style="color:var(--stone);">Completed</span><strong id="v-stat-completed">0</strong></div>
                    <div style="display:flex;justify-content:space-between;"><span style="color:#E63946);">Ghost rate</span><strong id="v-stat-ghost" style="color:var(--d-red,#E63946);">0%</strong></div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div id="crm-panel-requests" style="display:none;">
            <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;margin-bottom:14px;">Open Property Requests</div>
            <div id="agp-requests-list"></div>
          </div>

          <div id="crm-panel-listings" style="display:none;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
              <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">My Listings</div>
              <button class="btn bp" style="font-size:12px;padding:7px 14px;" onclick="closeAgentPortal();SP('list-property')">+ New Listing</button>
            </div>
            <div id="agp-listings-list"></div>
          </div>

          <div id="crm-panel-commission" style="display:none;">
            <!-- Filled by renderCommissions(): Agora Prasis Group agents are paid
                 commission through OMARI; everyone else tracks their own. -->
            <div id="comm-mode-note" style="background:var(--sur2);border:1px solid var(--bdr);border-radius:12px;padding:12px 16px;margin-bottom:16px;font-size:12.5px;color:var(--stone);display:none;"></div>
            <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:16px;display:flex;align-items:center;gap:28px;flex-wrap:wrap;">
              <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Available Balance</div><div style="font-size:22px;font-weight:700;color:var(--d-green,#2A9D8F);" id="comm-balance-available">—</div></div>
              <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Pending (held)</div><div style="font-size:22px;font-weight:700;color:var(--text);" id="comm-balance-pending">—</div></div>
              <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Outstanding</div><div style="font-size:22px;font-weight:700;color:var(--d-amber,#C8963C);" id="comm-balance-outstanding">—</div></div>
              <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Monthly Revenue</div><div style="font-size:22px;font-weight:700;color:var(--text);" id="comm-balance-monthly">—</div></div>
              <button class="btn bg" style="margin-left:auto;font-size:12.5px;" onclick="commExportCsv()">⬇ Export CSV</button>
              <button class="btn bp" style="font-size:12.5px;" id="comm-withdraw-btn" onclick="commWithdraw()">↗ Withdraw</button>
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:24px;">
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">Earned This Month</div>
                <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--d-green,#2A9D8F);" id="comm-month">KES 0</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;" id="comm-pending-label">Pending</div>
                <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:#C8A84B;" id="comm-pending">KES 0</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">Paid YTD</div>
                <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--text);" id="comm-ytd">KES 0</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">Pipeline Value</div>
                <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--text);" id="comm-pipeline">KES 0</div>
              </div>
            </div>

            <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:20px;">
              <div>
                <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;margin-bottom:14px;">Commission Records</div>
                <div id="commissions-list"></div>
              </div>
              <div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:14px;">+ Record a Deal</div>
                  <div style="display:flex;flex-direction:column;gap:10px;">
                    <div class="fg"><label class="fl">Deal Type</label>
                      <select class="fi" id="comm-deal-type" style="font-size:13px;">
                        <option value="sale">Sale</option>
                        <option value="rental">Rental</option>
                        <option value="stay_cohost">Stay Co-host</option>
                      </select>
                    </div>
                    <div class="fg"><label class="fl">Property Price (KES)</label>
                      <input class="fi" id="comm-price" type="number" placeholder="e.g. 12000000" style="font-size:13px;" oninput="calcCommissionPreview()">
                    </div>
                    <div class="fg"><label class="fl">Commission Rate (%)</label>
                      <input class="fi" id="comm-rate" type="number" value="2.5" min="0.5" max="5" step="0.5" style="font-size:13px;" oninput="calcCommissionPreview()">
                    </div>
                    <div style="background:var(--sur2);border-radius:8px;padding:10px;font-size:13px;display:flex;justify-content:space-between;">
                      <span style="color:var(--stone);">Commission amount:</span>
                      <strong id="comm-preview">KES 0</strong>
                    </div>
                    <div class="fg"><label class="fl">Expected Date</label>
                      <input class="fi" id="comm-date" type="date" style="font-size:13px;">
                    </div>
                    <button class="btn bp" style="width:100%;justify-content:center;" onclick="recordCommission()">Record Deal</button>
                  </div>
                </div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-top:14px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:8px;">🧾 KRA Annual Export</div>
                  <div style="font-size:12.5px;color:var(--stone);margin-bottom:12px;">Commission income report formatted for KRA self-assessment</div>
                  <button class="btn bg" style="width:100%;justify-content:center;font-size:12.5px;" onclick="T('KRA commission report downloaded - check your downloads folder')">Download KRA Report →</button>
                </div>
              </div>
            </div>
          </div>

          <div id="crm-panel-earb" style="display:none;">
            <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:20px;">
              <div>
                <div id="agent-id-card" style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:24px;margin-bottom:16px;"></div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:24px;margin-bottom:16px;">
                  <div style="font-size:14px;font-weight:700;margin-bottom:8px;">🏅 EARB Licence Verification</div>
                  <div style="font-size:13px;color:var(--stone);line-height:1.7;margin-bottom:18px;">
                    The Estate Agents Registration Board (EARB) licence is mandatory for practising agents in Kenya. Before granting the <strong>Verified Agent</strong> badge on your profile and listings, OMARI cross-checks your registration against EARB's own public directory - not just the number you submit. A verified EARB licence also makes you a <strong>featured agent</strong>, with your card shown in OMARI’s featured agents, unless OMARI admin approves featuring for you first.
                  </div>
                  <div style="display:flex;flex-direction:column;gap:10px;">
                    <div class="fg"><label class="fl">EARB Licence Number</label>
                      <input class="fi" id="earb-number" placeholder="e.g. EARB/2021/001234" style="font-size:13px;">
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                      <div class="fg"><label class="fl">Issue Date</label>
                        <input class="fi" id="earb-issue" type="date" style="font-size:13px;">
                      </div>
                      <div class="fg"><label class="fl">Expiry Date</label>
                        <input class="fi" id="earb-expiry" type="date" style="font-size:13px;">
                      </div>
                    </div>
                    <button class="btn bp" id="earb-submit-btn" style="width:100%;justify-content:center;" onclick="submitEARBLicence()">Submit for Verification →</button>
                  </div>
                </div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:12px;">Licence Status</div>
                  <div id="earb-status-display">
                    <div style="display:flex;align-items:center;gap:10px;padding:12px;background:var(--sur2);border-radius:8px;">
                      <div style="font-size:24px;">⏳</div>
                      <div>
                        <div style="font-size:13px;font-weight:600;">Not yet verified</div>
                        <div style="font-size:12px;color:var(--stone);">Submit your EARB number to get the verified badge</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:14px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:12px;">✅ Verified Agent Benefits</div>
                  <div style="display:flex;flex-direction:column;gap:10px;font-size:12.5px;">
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:var(--d-green,#2A9D8F);margin-top:1px;">✓</span><span>🏅 "Verified Agent" badge on profile and all listings</span></div>
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:var(--d-green,#2A9D8F);margin-top:1px;">✓</span><span>Higher placement in agent search results</span></div>
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:var(--d-green,#2A9D8F);margin-top:1px;">✓</span><span>Buyers see your verified status on every listing</span></div>
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:var(--d-green,#2A9D8F);margin-top:1px;">✓</span><span>Auto-reminders 90, 30, and 7 days before renewal</span></div>
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:var(--d-green,#2A9D8F);margin-top:1px;">✓</span><span>More trust → higher enquiry-to-close rates</span></div>
                  </div>
                </div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:12px;">⏰ Renewal Reminders</div>
                  <div id="earb-renewal-countdown">
                    <div style="font-size:12.5px;color:var(--stone);">Enter your expiry date above to see your renewal countdown and receive automatic alerts.</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div id="crm-panel-performance" style="display:none;">
            <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin-bottom:24px;" id="perf-kpi-row">
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--text);" id="perf-total-leads">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Total Leads</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--text);" id="perf-month-leads">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">This Month</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--text);" id="perf-viewings">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Viewings</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--text);" id="perf-closed">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Closed Deals</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--d-green,#2A9D8F);" id="perf-conversion">—%</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Conversion Rate</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:#C8A84B;" id="perf-commission">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Commission Earned</div>
              </div>
            </div>

            <div style="display:grid;grid-template-columns:1fr;gap:20px;">
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                <div style="font-size:13px;font-weight:700;margin-bottom:16px;">Lead Sources</div>
                <div id="perf-sources-chart"></div>
              </div>
            </div>
          </div>

          <div id="crm-panel-market" style="display:none;">
            <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:20px;">
              <div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:16px;">
                  <div style="font-size:14px;font-weight:700;margin-bottom:4px;">📊 Comparative Market Analysis (CMA)</div>
                  <!-- The numbers below are placeholder sample data, not real
                       listings data -- this panel's description used to invite
                       agents to "share it with sellers/buyers", which would
                       mean handing a client fabricated figures believing
                       they're real. Relabeled honestly until a real,
                       database-backed version replaces this. -->
                  <div style="font-size:11.5px;font-weight:700;color:var(--d-amber,#A8882B);background:rgba(200,168,75,.12);border:1px solid rgba(200,168,75,.35);border-radius:8px;padding:6px 10px;margin-bottom:10px;display:inline-block;">⚠️ Sample data for preview only — not yet connected to real listings. Do not share these figures with clients.</div>
                  <div style="font-size:12.5px;color:var(--stone);margin-bottom:14px;">Preview how a CMA report would look for a given location. Real, data-backed reports are coming soon.</div>
                  <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;">
                    <select class="fi" id="cma-location" style="flex:1;font-size:13px;">
                      <option value="">Select neighbourhood…</option>
                      <option value="Kilimani">Kilimani</option>
                      <option value="Westlands">Westlands</option>
                      <option value="Karen">Karen</option>
                      <option value="Kileleshwa">Kileleshwa</option>
                      <option value="Parklands">Parklands</option>
                      <option value="Ruiru">Ruiru</option>
                      <option value="Thika Road">Thika Road</option>
                      <option value="Ngong Road">Ngong Road</option>
                      <option value="Ruaka">Ruaka</option>
                      <option value="Syokimau">Syokimau</option>
                      <option value="Diani">Diani</option>
                      <option value="Nyali">Nyali</option>
                      <option value="Nakuru">Nakuru</option>
                    </select>
                    <button class="btn bg" style="font-size:12.5px;" onclick="runCMAReport()">Generate CMA →</button>
                  </div>
                  <div id="cma-result" style="display:none;"></div>
                </div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:12px;">Comparable Active Listings</div>
                  <div id="cma-comparables" style="font-size:12.5px;color:var(--stone);">Run a CMA above to see comparable listings in that area.</div>
                </div>
              </div>
              <div>

                <div style="background:linear-gradient(135deg,var(--dark),#2A4C6F);color:#fff;border-radius:14px;padding:20px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:6px;">✈️ Diaspora Client Portal</div>
                  <div style="font-size:12px;opacity:.85;margin-bottom:14px;line-height:1.6;">Create a private portal for diaspora clients - shortlisted properties, video walkthroughs, documents and M-Pesa/wire transfer initiation. All communication logged.</div>
                  <div style="font-size:11px;opacity:.7;margin-bottom:12px;">KES 3,000–5,000/month · Premium tier feature</div>
                  <button class="btn" style="background:rgba(255,255,255,.15);color:#fff;border:1px solid rgba(255,255,255,.3);width:100%;justify-content:center;font-size:12px;border-radius:8px;padding:10px;cursor:default;opacity:.8;" disabled aria-disabled="true" title="The Diaspora Client Portal isn't available yet">Coming soon</button>
                </div>
              </div>
            </div>
          </div>

        </div><!-- /crm-content-area -->
      </div><!-- /ldp-main -->
    </div>
  `;

  if (typeof window.setCRMTab === 'function') window.setCRMTab('pipeline');
}
