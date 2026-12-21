// Admin → System → Pricing & Free Period: the launch free period's last day
// (GET/PUT /api/admin/billing) and a quick read of who is paying. Moving the
// date is how OMARI "communicates otherwise": extend it and no agent or
// landlord is charged until the new date; set it in the past and charging
// starts tomorrow. It never affects stay fees.
import { adAuthHeaders } from './admin-ui.js';
import { escapeHtml } from './rendering.js';
import { T } from './ui-primitives.js';
import { formatYmd } from './plan-state.js';
import {
  AGENT_PRO_MONTHLY_KES, AGENT_PRO_YEARLY_KES, LANDLORD_UNIT_PRICE_KES, LANDLORD_LARGE_UNIT_PRICE_KES, PROVIDER_MONTHLY_KES,
} from '../../shared/plans.js';

export async function loadAdminBilling() {
  const el = document.getElementById('ad-billing-body');
  if (!el) return;
  el.innerHTML = '<div style="color:var(--stone);font-size:13px;">Loading…</div>';
  try {
    const res = await fetch('/api/admin/billing', { headers: adAuthHeaders() });
    const data = await res.json();
    if (!res.ok) { el.innerHTML = '<div style="color:var(--stone);font-size:13px;">' + escapeHtml(data.error || 'Unable to load') + '</div>'; return; }
    const status = !data.free_until
      ? 'There is no free period: agent, landlord and provider plans and host commission are charged.'
      : data.free_period_active
        ? `Agent, landlord and provider plans and host commission on stays are free until ${formatYmd(data.free_until)}. Charging starts the day after.`
        : `The free period ended on ${formatYmd(data.free_until)}. Agent, landlord and provider plans and host commission are charged.`;
    const paying = data.paying || {};
    el.innerHTML = `
      <div class="hd-card" style="max-width:640px;">
        <div class="hd-card-title">🎉 Launch free period</div>
        <div class="hd-card-sub" id="ad-billing-status">${escapeHtml(status)}</div>
        <label class="fl" for="ad-free-until">Last free day</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input class="fi" type="date" id="ad-free-until" value="${escapeHtml(data.free_until || '')}" style="max-width:200px;">
          <button class="btn bp" style="font-size:12.5px;" onclick="adminSaveFreeUntil()">Save</button>
        </div>
        <div class="hd-card-sub" style="margin-top:10px;margin-bottom:0;">While it runs, agents, landlords and service providers pay nothing for their plans, and hosts pay no commission on stays booked in that time (each booking keeps the rate it was made at). Guests still pay the service fee.</div>
      </div>
      <div class="hd-card" style="max-width:640px;margin-top:16px;">
        <div class="hd-card-title">💳 Plans</div>
        <div class="hd-bal-row"><span>Agents paying for Agent Pro</span><strong>${Number(paying.agent_pro || 0)}</strong></div>
        <div class="hd-bal-row"><span>Landlords paying for their plan</span><strong>${Number(paying.landlord || 0)}</strong></div>
        <div class="hd-bal-row"><span>Service providers paying for their plan</span><strong>${Number(paying.provider || 0)}</strong></div>
        <div class="hd-bal-row"><span>Collected this month</span><strong>KES ${Number(data.collected_this_month || 0).toLocaleString('en-KE')}</strong></div>
        <div class="hd-card-sub" style="margin-top:10px;margin-bottom:0;">Agent Pro: KES ${AGENT_PRO_MONTHLY_KES.toLocaleString('en-KE')} a month or KES ${AGENT_PRO_YEARLY_KES.toLocaleString('en-KE')} a year, after 60 free days. Landlords: first unit free, KES ${LANDLORD_UNIT_PRICE_KES} per unit for units 2 to 20 and KES ${LANDLORD_LARGE_UNIT_PRICE_KES} above 20, after 30 free days. Service providers: KES ${PROVIDER_MONTHLY_KES.toLocaleString('en-KE')} a month after 30 free days.</div>
      </div>`;
  } catch (err) {
    console.error('Failed to load billing settings:', err);
    el.innerHTML = '<div style="color:var(--stone);font-size:13px;">Unable to reach the server — check your connection.</div>';
  }
}

export async function adminSaveFreeUntil() {
  const value = document.getElementById('ad-free-until')?.value;
  if (!value) { T('Pick the last free day'); return; }
  try {
    const res = await fetch('/api/admin/billing/free-period', {
      method: 'PUT', headers: adAuthHeaders(), body: JSON.stringify({ free_until: value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Unable to save'); return; }
    T(data.free_period_active ? `Free until ${formatYmd(data.free_until)}` : 'Free period ended — charging starts tomorrow');
    loadAdminBilling();
  } catch (err) {
    console.error('Failed to save free period:', err);
    T('Unable to reach the server — check your connection');
  }
}
