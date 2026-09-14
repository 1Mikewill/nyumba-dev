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
          <img class="ldp-logo-mark" src="/omari-globe.png" alt="OMARI" style="object-fit:cover;">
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
              <div class="ldp-nav-item" onclick="closeAgentPortal();SP('list-property')">
                <span class="ldp-nav-icon">➕</span> List a Property
              </div>
            </div>
          </div>
        </div>

        <div class="ldp-user">
          <div class="ldp-avatar" id="agp-user-avatar">—</div>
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
          <div>
            <div class="ldp-topbar-title">OMARI Agent CRM</div>
            <div class="ldp-topbar-sub">Lead pipeline, commissions, viewings &amp; EARB compliance</div>
          </div>
          <div class="ldp-topbar-right">
            <div class="ldp-searchbar">
              <span style="color:var(--stone);font-size:13px">🔍</span>
              <input type="text" id="agp-search" placeholder="Search leads…" oninput="agpSearchLeads(this.value)">
            </div>
            <div class="ldp-icon-btn" onclick="T('3 notifications - all read')">
              🔔<div class="ldp-dot"></div>
            </div>
            <button class="ldp-btn-outline" onclick="openAddLeadModal()">+ Add Lead</button>
            <button class="ldp-btn-gold" onclick="closeAgentPortal();SP('list-property')">+ New Listing</button>
            <button class="ldp-btn-outline" onclick="closeAgentPortal()">← Exit Portal</button>
          </div>
        </div>

        <!-- SCROLLABLE CONTENT -->
        <div class="ldp-content" id="crm-content-area">

          <div id="crm-panel-pipeline">
            <div style="font-size:12px;color:var(--stone);margin-bottom:16px;">Tap → Next on a lead card to advance it through each stage. Swipe to see every stage — OMARI suggests the next action at each one.</div>
            <div class="hscroll-fade" style="display:grid;grid-template-columns:repeat(7,minmax(150px,1fr));gap:10px;overflow-x:auto;padding-bottom:8px;" id="kanban-board"></div>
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
                <option value="whatsapp">WhatsApp</option>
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
                      <select class="fi" id="view-lead-id" style="font-size:13px;"><option value="">Select lead…</option></select>
                    </div>
                    <div class="fg"><label class="fl">Listing ID</label>
                      <input class="fi" id="view-listing-id" placeholder="e.g. 12" style="font-size:13px;">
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
                    <div style="display:flex;justify-content:space-between;"><span style="color:#E63946);">Ghost rate</span><strong id="v-stat-ghost" style="color:#E63946;">0%</strong></div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div id="crm-panel-listings" style="display:none;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
              <div style="font-size:12px;font-weight:700;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">My Listings</div>
              <button class="btn bp" style="font-size:12px;padding:7px 14px;" onclick="closeAgentPortal();SP('list-property')">+ New Listing</button>
            </div>
            <div id="agp-listings-list"></div>
          </div>

          <div id="crm-panel-commission" style="display:none;">
            <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:18px;margin-bottom:16px;display:flex;align-items:center;gap:28px;flex-wrap:wrap;">
              <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Available Balance</div><div style="font-size:22px;font-weight:700;color:#2A9D8F;" id="comm-balance-available">—</div></div>
              <div><div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.06em;">Pending (held)</div><div style="font-size:22px;font-weight:700;color:var(--dark);" id="comm-balance-pending">—</div></div>
              <button class="btn bp" style="margin-left:auto;font-size:12.5px;" onclick="commWithdraw()">↗ Withdraw</button>
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:24px;">
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">Earned This Month</div>
                <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:#2A9D8F;" id="comm-month">KES 0</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">Pending</div>
                <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:#C8A84B;" id="comm-pending">KES 0</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">Paid YTD</div>
                <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="comm-ytd">KES 0</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:16px;text-align:center;">
                <div style="font-size:11px;color:var(--stone);text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">Pipeline Value</div>
                <div style="font-size:22px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="comm-pipeline">KES 0</div>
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
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:24px;margin-bottom:16px;">
                  <div style="font-size:14px;font-weight:700;margin-bottom:8px;">🏅 EARB Licence Verification</div>
                  <div style="font-size:13px;color:var(--stone);line-height:1.7;margin-bottom:18px;">
                    The Estate Agents Registration Board (EARB) licence is mandatory for practising agents in Kenya. OMARI displays a <strong>Verified Agent</strong> badge on your profile and all your listings - the only Kenya platform that enforces this.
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
                    <button class="btn bp" style="width:100%;justify-content:center;" onclick="submitEARBLicence()">Submit for Verification →</button>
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
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:#2A9D8F;margin-top:1px;">✓</span><span>🏅 "Verified Agent" badge on profile and all listings</span></div>
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:#2A9D8F;margin-top:1px;">✓</span><span>Higher placement in agent search results</span></div>
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:#2A9D8F;margin-top:1px;">✓</span><span>Buyers see your verified status on every listing</span></div>
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:#2A9D8F;margin-top:1px;">✓</span><span>Auto-reminders 90, 30, and 7 days before renewal</span></div>
                    <div style="display:flex;align-items:flex-start;gap:8px;"><span style="color:#2A9D8F;margin-top:1px;">✓</span><span>More trust → higher enquiry-to-close rates</span></div>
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
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="perf-total-leads">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Total Leads</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="perf-month-leads">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">This Month</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="perf-viewings">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Viewings</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:var(--dark);" id="perf-closed">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Closed Deals</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:#2A9D8F;" id="perf-conversion">—%</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Conversion Rate</div>
              </div>
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:12px;padding:14px;text-align:center;">
                <div style="font-size:20px;font-weight:700;font-family:'Playfair Display',serif;color:#C8A84B;" id="perf-commission">—</div>
                <div style="font-size:10.5px;color:var(--stone);margin-top:3px;">Commission Earned</div>
              </div>
            </div>

            <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:20px;">
              <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                <div style="font-size:13px;font-weight:700;margin-bottom:16px;">Lead Sources</div>
                <div id="perf-sources-chart"></div>
              </div>
              <div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:14px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:12px;">💡 Response Time Score</div>
                  <div style="font-size:12.5px;color:var(--stone);line-height:1.7;margin-bottom:12px;">Agents who respond within <strong>1 hour</strong> get better listing placement on OMARI. Your score determines algorithm ranking.</div>
                  <div style="background:var(--sur2);border-radius:8px;padding:12px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                      <span style="font-size:12px;color:var(--stone);">Response Score</span>
                      <span style="font-weight:700;color:#2A9D8F;" id="response-score">⭐ 4.8</span>
                    </div>
                    <div style="height:6px;background:var(--bdr);border-radius:3px;overflow:hidden;">
                      <div style="height:100%;width:85%;background:linear-gradient(90deg,#2A9D8F,#C8A84B);border-radius:3px;"></div>
                    </div>
                  </div>
                </div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:12px;">📢 Share Your Listings</div>
                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;">
                    <button class="btn bg" style="justify-content:center;font-size:12px;" onclick="agentShareTo('whatsapp')">📱 WhatsApp</button>
                    <button class="btn bg" style="justify-content:center;font-size:12px;" onclick="agentShareTo('facebook')">Facebook</button>
                    <button class="btn bg" style="justify-content:center;font-size:12px;" onclick="agentShareTo('instagram')">📷 Instagram</button>
                    <button class="btn bg" style="justify-content:center;font-size:12px;" onclick="agentShareTo('x')">𝕏 Twitter/X</button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div id="crm-panel-market" style="display:none;">
            <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:20px;">
              <div>
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:16px;">
                  <div style="font-size:14px;font-weight:700;margin-bottom:4px;">📊 Comparative Market Analysis (CMA)</div>
                  <div style="font-size:12.5px;color:var(--stone);margin-bottom:14px;">Pull a CMA for any location - share it with sellers to justify pricing or with buyers to validate an offer. Branded with your name.</div>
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
                <div style="background:var(--sur);border:1px solid var(--bdr);border-radius:14px;padding:20px;margin-bottom:14px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:12px;">📈 Price Trends by Area</div>
                  <div style="display:flex;flex-direction:column;gap:10px;" id="price-trends-list">
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;padding:8px;background:var(--sur2);border-radius:8px;"><span>Kilimani</span><span style="color:#2A9D8F;font-weight:600;">+3.2% ↑</span></div>
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;padding:8px;background:var(--sur2);border-radius:8px;"><span>Westlands</span><span style="color:#E63946;font-weight:600;">-1.4% ↓</span></div>
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;padding:8px;background:var(--sur2);border-radius:8px;"><span>Ruiru</span><span style="color:#2A9D8F;font-weight:600;">+7.1% ↑</span></div>
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;padding:8px;background:var(--sur2);border-radius:8px;"><span>Karen</span><span style="color:#2A9D8F;font-weight:600;">+5.6% ↑</span></div>
                    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12.5px;padding:8px;background:var(--sur2);border-radius:8px;"><span>Diani Beach</span><span style="color:#2A9D8F;font-weight:600;">+8.2% ↑</span></div>
                  </div>
                </div>
                <div style="background:linear-gradient(135deg,var(--dark),#2A4C6F);color:#fff;border-radius:14px;padding:20px;">
                  <div style="font-size:13px;font-weight:700;margin-bottom:6px;">✈️ Diaspora Client Portal</div>
                  <div style="font-size:12px;opacity:.85;margin-bottom:14px;line-height:1.6;">Create a private portal for diaspora clients - shortlisted properties, video walkthroughs, documents and M-Pesa/wire transfer initiation. All communication logged.</div>
                  <div style="font-size:11px;opacity:.7;margin-bottom:12px;">KES 3,000–5,000/month · Premium tier feature</div>
                  <button class="btn" style="background:rgba(255,255,255,.15);color:#fff;border:1px solid rgba(255,255,255,.3);width:100%;justify-content:center;font-size:12px;border-radius:8px;padding:10px;cursor:pointer;" onclick="T('Diaspora portal is available on Agent Premium - upgrade to activate')">Upgrade to Activate →</button>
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
