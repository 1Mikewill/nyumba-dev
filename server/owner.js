import { db } from './db.js';

// Only the owner may do the most powerful admin things: hand out, take away or
// freeze admin access, and send a message to many users at once. The owner is
// the admin whose account email matches OWNER_EMAIL, a server setting that
// nothing inside the website can change. With no setting, nobody is the owner
// (fail closed), so those things cannot be done until it is set.
export async function isOwner(userId) {
  const owner = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
  if (!owner) return false;
  const me = await db('users').where({ id: userId }).first('email', 'role');
  return !!me && me.role === 'admin' && String(me.email || '').trim().toLowerCase() === owner;
}
