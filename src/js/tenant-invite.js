// Tenant invite/claim deep link -- a landlord's "Invite to OMARI" button
// (src/js/landlord.js's ldpInviteTenant -> POST /api/landlord/tenants/:id/
// invite) emails the tenant a /?claim_invite=<token> link. This module owns
// that whole visitor-facing flow. The claim itself (POST /api/tenant-invites/
// :token/claim) is the real consent step -- server/tenantMessaging.js only
// turns on in-app delivery for a tenant row once this succeeds, never on the
// landlord's own say-so. See server/tenantInvites.js's header comment.
//
// Same capture-token-before-anything-else-runs shape as auth.js's
// RESET_TOKEN (see that file's header comment for why navigate() can't run
// synchronously here) -- deferred the same way, and cleared the same way
// (only once the flow actually finishes, not on every navigation away).
import { T, navigate } from './ui-primitives.js';
import { escapeHtml } from './rendering.js';

let CLAIM_TOKEN = null;

(function captureClaimInviteTokenFromUrl(){
  const params = new URLSearchParams(window.location.search);
  const token = params.get('claim_invite');
  if (!token) return;
  CLAIM_TOKEN = token;
  window.history.replaceState(window.history.state, '', window.location.pathname);
  const open = () => navigate('claim-invite');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', open);
  else setTimeout(open, 0);
})();

// router.js's SP() reads this to bounce a token-less /claim-invite visit
// away, same as auth.js's hasResetToken() does for /reset-password.
export function hasClaimInviteToken(){ return CLAIM_TOKEN !== null; }

// auth.js's persistAuthSession() reads this: a sign-in/signup that completes
// *while* a claim is pending returns here to finish the claim, instead of
// landing on the normal role dashboard.
export function pendingClaimInviteToken(){ return CLAIM_TOKEN; }

// router.js's SP() calls this on every navigation to 'claim-invite' --
// first arrival and any return trip (e.g. after signing in) alike -- since
// each one needs a fresh read of both the invite and window.currentUser.
export async function renderClaimInvitePage(){
  const body = document.getElementById('claim-invite-body');
  if (!body || !CLAIM_TOKEN) return;
  body.innerHTML = '<div style="text-align:center;padding:12px 0;color:var(--stone);font-size:12.5px;">Loading your invite…</div>';
  try {
    const res = await fetch('/api/tenant-invites/' + encodeURIComponent(CLAIM_TOKEN));
    const data = await res.json();
    if (!res.ok) { body.innerHTML = ciNotice(data.error || 'This invite is invalid or has expired'); return; }
    body.innerHTML = ciInviteHtml(data);
  } catch (err) {
    console.error(err);
    body.innerHTML = ciNotice('Unable to load this invite — check your connection');
  }
}

function ciNotice(text){
  return '<p style="font-size:12.5px;color:var(--stone);line-height:1.6;margin-bottom:16px;">' + escapeHtml(text) + '</p>'
    + '<button class="btn bg" style="width:100%;justify-content:center;" onclick="SP(\'home\')">Back to OMARI</button>';
}

function ciInviteHtml(info){
  var who = escapeHtml(info.tenant_name || 'there');
  var landlord = escapeHtml(info.landlord_name || 'Your landlord');
  var property = info.property ? ' for <strong>' + escapeHtml(info.property) + '</strong>' : '';
  var rawEmail = String(info.email || '');
  var email = escapeHtml(rawEmail);
  if (info.already_linked) {
    return '<p style="font-size:12.5px;color:var(--stone);line-height:1.6;margin-bottom:16px;">Hi ' + who + ', this invite from ' + landlord + property + ' has already been accepted.</p>'
      + '<button class="btn bp" style="width:100%;justify-content:center;" onclick="SP(\'home\')">Go to OMARI</button>';
  }
  var intro = '<p style="font-size:12.5px;color:var(--stone);line-height:1.6;margin-bottom:16px;">Hi ' + who + ', ' + landlord + ' invited you to connect your OMARI account' + property + '. Accept it to get your landlord’s messages and any documents they share, right here on OMARI.</p>';
  var signedIn = !!window.currentUser;
  var rightAccount = signedIn && String(window.currentUser.email || '').toLowerCase() === rawEmail.toLowerCase();
  if (signedIn && rightAccount) {
    return intro + '<button class="btn bp" id="ci-accept-btn" style="width:100%;justify-content:center;" onclick="handleClaimInvite()">Accept invite</button>';
  }
  if (signedIn && !rightAccount) {
    return intro
      + '<p style="font-size:12.5px;color:var(--stone);line-height:1.6;margin-bottom:16px;">You’re signed in as ' + escapeHtml(window.currentUser.email) + ', but this invite was sent to ' + email + '. Sign out and sign back in with that email to accept it.</p>'
      + '<button class="btn bg" style="width:100%;justify-content:center;" onclick="handleSignOut()">Sign out</button>';
  }
  return intro
    + '<p style="font-size:12.5px;color:var(--stone);margin-bottom:16px;">Sign in or create a free account with <strong>' + email + '</strong> to accept.</p>'
    + '<button class="btn bp" style="width:100%;justify-content:center;margin-bottom:10px;" onclick="SP(\'signin\')">Sign in</button>'
    + '<button class="btn bg" style="width:100%;justify-content:center;" onclick="SP(\'signup\')">Create account</button>';
}

export async function handleClaimInvite(){
  if (!CLAIM_TOKEN) return;
  var btn = document.getElementById('ci-accept-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Connecting…'; }
  try {
    const res = await fetch('/api/tenant-invites/' + encodeURIComponent(CLAIM_TOKEN) + '/claim', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + (localStorage.getItem('omari_token') || '') },
    });
    const data = await res.json();
    if (!res.ok) {
      T(data.error || 'Unable to accept this invite');
      if (btn) { btn.disabled = false; btn.textContent = 'Accept invite'; }
      return;
    }
    CLAIM_TOKEN = null;
    T('Connected ✓');
    navigate('my-tenancy');
  } catch (err) {
    console.error(err);
    T('Unable to accept this invite — check your connection');
    if (btn) { btn.disabled = false; btn.textContent = 'Accept invite'; }
  }
}
