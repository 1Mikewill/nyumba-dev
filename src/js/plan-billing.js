// The plan card and payment flow shared by the agent dashboard and the
// landlord portal: fetches GET /api/billing/plan, renders it with
// planSummary() (plan-state.js), and pays through the same M-Pesa STK modal
// every other payment in the app uses (source subscription_payments).
import { startStkPayment } from './booking-payment.js';
import { T } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';
import { planSummary } from './plan-state.js';

function authHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  const token = localStorage.getItem('omari_token');
  if (token) headers.Authorization = 'Bearer ' + token;
  return headers;
}

export async function fetchPlan() {
  try {
    const res = await fetch('/api/billing/plan', { headers: authHeaders() });
    return res.ok ? await res.json() : null;
  } catch (err) {
    console.error('Failed to load plan:', err);
    return null;
  }
}

// `payHandler` is the name of a global function taking an interval, so the
// buttons work from inline markup like the rest of the dashboards.
export function planCardHtml(plan, payHandler) {
  const s = planSummary(plan);
  if (!s) return '<div style="color:var(--stone);font-size:13px;">Unable to load your plan right now.</div>';
  const buttons = s.pay.map(p =>
    `<button type="button" class="btn ${p.interval === 'year' ? 'bg' : 'bp'} plan-pay-btn" data-interval="${p.interval}" onclick="${payHandler}('${p.interval}')">${escapeHtml(p.label)}</button>`
  ).join('');
  return `<div class="plan-card plan-${s.tone}">
    <div class="plan-badge">${escapeHtml(s.badge)}</div>
    <div class="plan-title">${escapeHtml(s.title)}</div>
    <div class="plan-detail">${escapeHtml(s.detail)}</div>
    ${buttons ? `<div class="plan-actions">${buttons}</div>` : ''}
  </div>`;
}

// One line across the top of a dashboard. Hidden for a paid-up account,
// which has nothing it needs to be told.
export function planStripHtml(plan, openHandler) {
  const s = planSummary(plan);
  if (!s || s.tone === 'ok' || plan.status === 'free_tier') return '';
  const icon = s.tone === 'due' ? '⚠️' : '🎉';
  return `<div class="plan-strip plan-${s.tone}">${icon} <strong>${escapeHtml(s.badge)}:</strong> ${escapeHtml(s.title)}.`
    + ` <button type="button" class="plan-strip-link" onclick="${openHandler}">${s.tone === 'due' ? 'Pay now' : 'See your plan'} →</button></div>`;
}

export async function startPlanPayment(interval, onSuccess) {
  const phone = prompt('Enter the M-Pesa number to pay from:');
  if (!phone || !phone.trim()) return;
  try {
    const res = await fetch('/api/billing/payments', {
      method: 'POST', headers: authHeaders(), body: JSON.stringify({ interval }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { T(data.error || 'Unable to start the payment'); return; }
    startStkPayment({
      sourceTable: 'subscription_payments',
      sourceId: data.id,
      phone: phone.trim(),
      amount: data.amount,
      description: data.billing_interval === 'year' ? 'OMARI plan — 1 year' : 'OMARI plan — 1 month',
      successMessage: 'Payment received! Your plan is paid up.',
      onSuccess,
    });
  } catch (err) {
    console.error('Plan payment failed to start:', err);
    T('Unable to reach the server — check your connection');
  }
}
