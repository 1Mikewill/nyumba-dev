// Tenant invite/claim tokens -- the one piece of proof that a tenants row
// (server/db.js) actually belongs to the real person signing in, not just a
// landlord's say-so. See server/routes/tenant-invites.js for the routes
// that use these; server/tenantMessaging.js's deliverToTenant() is what
// becomes available once tenants.linked_user_id is set by a successful
// claim.
//
// Same token_hash-not-raw-token pattern as password_resets (server/routes/
// auth.js): the raw 32-byte token only ever exists in the emailed link, so
// a DB leak alone can't be used to claim a tenant record. email is the
// tenant's email at send time, copied onto the invite row itself -- the
// claim check is against THIS stored value, not a fresh read of
// tenants.email, since a landlord could edit that after sending the invite.
import crypto from 'crypto';
import { db } from './db.js';
import { sendMail } from './mailer.js';
import { renderEmailHtml, escapeHtml } from './emailTemplates.js';

export const INVITE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function hashInviteToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Deletes any previous unclaimed invite for this tenant first -- one live
// invite per tenant at a time, same as password_resets does per user.
// Sending a fresh invite is how a landlord "resends" or "cancels and
// replaces" one sent to the wrong address.
export async function createTenantInvite({ tenantId, landlordId, email }, dbOrTrx = db) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  await dbOrTrx('tenant_invites').where({ tenant_id: tenantId, used: false }).delete();
  await dbOrTrx('tenant_invites').insert({
    tenant_id: tenantId,
    landlord_id: landlordId,
    token_hash: hashInviteToken(rawToken),
    email,
    expires_at: new Date(Date.now() + INVITE_TOKEN_TTL_MS),
  });
  return rawToken;
}

export async function findValidInvite(rawToken, dbOrTrx = db) {
  if (typeof rawToken !== 'string' || !rawToken) return null;
  return dbOrTrx('tenant_invites')
    .where({ token_hash: hashInviteToken(rawToken), used: false })
    .where('expires_at', '>', new Date())
    .first();
}

// The actual consent step: req.user must be signed in as the exact email
// the invite was sent to. Idempotent against a tenant that's already
// linked (e.g. a double-submit) as long as it's linked to this same user.
export async function claimTenantInvite(invite, userEmail, userId, dbOrTrx = db) {
  return dbOrTrx.transaction(async trx => {
    const tenant = await trx('tenants').where({ id: invite.tenant_id }).forUpdate().first();
    if (!tenant) return { ok: false, error: 'This tenant record no longer exists.' };
    const current = await trx('tenant_invites').where({ id: invite.id, used: false })
      .where('expires_at', '>', new Date()).forUpdate().first();
    if (!current) return { ok: false, error: 'This invite is invalid or has expired.' };
    if (String(current.email).toLowerCase() !== String(userEmail).toLowerCase()) {
      return { ok: false, error: 'Sign in with the email this invite was sent to.' };
    }
    if (tenant.linked_user_id && Number(tenant.linked_user_id) !== Number(userId)) {
      return { ok: false, error: 'This tenant record is already linked to a different account.' };
    }
    await trx('tenants').where({ id: tenant.id }).update({ linked_user_id: userId });
    await trx('tenant_invites').where({ id: current.id }).update({ used: true });
    return { ok: true, tenantId: tenant.id, listingId: tenant.listing_id };
  });
}

export async function sendTenantInviteEmail({ landlord, tenant, property, rawToken }) {
  const claimUrl = `${process.env.ALLOWED_ORIGIN || 'http://localhost:5173'}/?claim_invite=${rawToken}`;
  const landlordName = landlord.name || 'Your landlord';
  const safeLandlord = escapeHtml(landlordName);
  const safeTenant = escapeHtml(tenant.name || '');
  const safeProperty = escapeHtml(property || 'your home');
  return sendMail({
    to: tenant.email,
    logDevContent: false,
    subject: `${landlordName} invited you to OMARI`,
    text: `Hi ${tenant.name || ''},\n\n${landlordName} has invited you to connect your OMARI account for ${property || 'your home'}, so you can message them and view shared documents in the app. This link expires in 7 days:\n${claimUrl}\n\nIf you weren't expecting this, you can safely ignore this email.`,
    html: renderEmailHtml({
      preheader: `${landlordName} invited you to OMARI — this link expires in 7 days.`,
      heading: 'You’ve been invited to OMARI',
      bodyHtml: `Hi ${safeTenant},<br><br>${safeLandlord} has invited you to connect your OMARI account for ${safeProperty}, so you can message them and view documents they share, right in the app. This link expires in 7 days.<br><br>If you weren't expecting this, you can safely ignore this email.`,
      ctaText: 'Accept invite',
      ctaUrl: claimUrl,
    }),
  });
}
