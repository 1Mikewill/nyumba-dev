import { db } from './db.js';
import { listAllows } from '../shared/permissions.js';

// Only the owner may do the most powerful admin things: hand out, take away or
// freeze admin access, send a message to many users, and choose what each
// admin can do. The owner is the admin whose account email matches
// OWNER_EMAIL, a server setting that nothing inside the website can change.
// With no setting, nobody is the owner (fail closed), so those things cannot
// be done until it is set.
const ownerEmail = () => String(process.env.OWNER_EMAIL || '').trim().toLowerCase();

function emailIsOwner(email) {
  const owner = ownerEmail();
  return !!owner && String(email || '').trim().toLowerCase() === owner;
}

export async function isOwner(userId) {
  if (!ownerEmail()) return false;
  const me = await db('users').where({ id: userId }).first('email', 'role');
  return !!me && me.role === 'admin' && emailIsOwner(me.email);
}

// The same answer without another database read, for a request that has been
// through requireAuth (which loads req.user.access from the database).
export function isOwnerUser(user) {
  return !!user?.access && user.access.role === 'admin' && emailIsOwner(user.access.email);
}

// May this signed-in user do `key`? The owner may do everything. Any other
// admin may do only what is ticked on their account. Anyone who is not an admin
// in the database may do nothing, whatever an old sign-in token says.
export function can(user, key) {
  if (!user?.access || user.access.role !== 'admin') return false;
  if (isOwnerUser(user)) return true;
  if (key === 'owner') return false;
  return listAllows(user.access.permissions, key);
}

// Middleware: let through only a user who may do `key` ('owner' means the
// owner alone). The refusal is deliberately quiet and different from "not
// signed in": the screen quietly returns to the Overview and says nothing.
export function requirePermission(key) {
  return (req, res, next) => {
    if (can(req.user, key)) return next();
    res.status(403).json({ error: 'Not available', code: 'no_permission' });
  };
}

// What someone may do, read fresh from the database. For places that keep a
// connection open (live rooms), where the access loaded at sign-in would go
// stale if the owner changes someone's permissions.
export async function accessFor(userId) {
  const me = await db('users').where({ id: userId }).first('role', 'email', 'admin_permissions');
  if (!me) return null;
  const list = typeof me.admin_permissions === 'string' ? (() => { try { return JSON.parse(me.admin_permissions); } catch { return []; } })() : me.admin_permissions;
  return { role: me.role, email: me.email, permissions: Array.isArray(list) ? list : [] };
}

// Ids of the admins who may do `key`, for alerts that should reach only them.
export async function adminsWho(key) {
  const admins = await db('users').where({ role: 'admin', suspended: false }).select('id', 'role', 'email', 'admin_permissions');
  return admins
    .filter(a => can({ access: { role: a.role, email: a.email, permissions: Array.isArray(a.admin_permissions) ? a.admin_permissions : [] } }, key))
    .map(a => a.id);
}
