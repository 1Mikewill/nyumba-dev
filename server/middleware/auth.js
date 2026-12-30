import jwt from 'jsonwebtoken';
import { db } from '../db.js';

// The one place a sign-in token is read. Tokens made for a single job (the
// Facebook connect state in routes/meta.js, a half-finished Google sign-up)
// are signed with the same secret but carry a `purpose`, and travel in links,
// so they are never accepted as a sign-in. Throws if it isn't one.
export function verifySessionToken(token) {
  const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  if (payload.purpose !== undefined) throw new Error('Not a sign-in token');
  return payload;
}

// Real revocation for an otherwise-stateless JWT: every token embeds the
// token_version its user had at sign time. Bumping users.token_version (e.g.
// on password reset) instantly invalidates every token issued before that
// point, even though they haven't naturally expired yet. This costs one
// extra query per authenticated request -- the standard, unavoidable price
// of revocable JWTs -- so it's worth it only because there was previously no
// way to kill a leaked token short of waiting out its full 7-day expiry.
function safeParse(text) { try { return JSON.parse(text); } catch { return []; } }

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }
  try {
    const payload = verifySessionToken(header.slice(7));
    // The same read also brings what an admin may do (shared/permissions.js),
    // so a change to someone's permissions works on their very next request.
    // The role and email come from the database, not the token, which can be days old.
    const user = await db('users').where({ id: payload.id }).select('token_version', 'suspended', 'role', 'email', 'admin_permissions').first();
    if (!user || (payload.token_version || 0) !== (user.token_version || 0)) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    if (user.suspended) {
      return res.status(403).json({ error: 'This account has been suspended. Contact support for assistance.' });
    }
    const list = typeof user.admin_permissions === 'string' ? safeParse(user.admin_permissions) : user.admin_permissions;
    req.user = { ...payload, access: { role: user.role, email: user.email, permissions: Array.isArray(list) ? list : [] } };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// The signed-in user's id on a public route, or null. Only verifies the
// token's signature, with no database check, so a revoked token still
// decodes: use it only where being wrong costs nothing (POST
// /api/listings/:id/view uses it to skip an owner's views of their own
// listing), never to authorise anything.
export function optionalUserId(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  try {
    const payload = verifySessionToken(header.slice(7));
    return Number.isInteger(payload?.id) ? payload.id : null;
  } catch {
    return null;
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}
