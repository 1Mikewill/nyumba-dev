import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { db } from './db.js';
import { ALL_ADMIN_PERMISSIONS } from '../../shared/permissions.js';

let counter = 0;

// Creates a real row in the test DB and a matching, correctly-signed token --
// mirrors exactly what server/routes/auth.js issues, so tests exercise the
// real requireAuth path (including the token_version revocation check)
// rather than a shortcut that could drift from what production actually does.
export async function makeUser(overrides = {}) {
  counter += 1;
  const email = overrides.email || `test_user_${Date.now()}_${counter}@example.com`;
  const password_hash = await bcrypt.hash('Omari9!Falcon2', 4); // low cost factor -- speed, not security, in tests
  const [{ id }] = await db('users').insert({
    name: overrides.name || 'Test User',
    email,
    phone: overrides.phone || '0700000000',
    password_hash,
    role: overrides.role || 'buyer',
    token_version: overrides.token_version ?? 0,
    // An admin in a test may do everything the way admins did before permissions
    // existed, unless the test passes adminPermissions (a list, or null for none).
    ...((overrides.role === 'admin') && { admin_permissions: JSON.stringify(overrides.adminPermissions === undefined ? ALL_ADMIN_PERMISSIONS : overrides.adminPermissions) }),
  }).returning('id');
  const user = await db('users').where({ id }).first();
  // owner: true makes this user the OMARI owner (OWNER_EMAIL), who alone may do the most powerful admin things.
  // tests/setup.js clears it after every test.
  if (overrides.owner) process.env.OWNER_EMAIL = user.email;
  // Agents must have an ID document on file before they can list
  // (server/agentIdentity.js). Most tests are about something else, so test
  // agents get one waiting for review; pass agentId: false for an agent
  // without one (the tests of that rule itself).
  if (user.role === 'agent' && overrides.agentId !== false) {
    await db('agent_id_documents').insert({ user_id: user.id, document_type: 'national_id', files: '[]', status: 'pending' });
  }
  return user;
}

export function tokenFor(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

export async function makeAuthedUser(overrides = {}) {
  const user = await makeUser(overrides);
  return { user, token: tokenFor(user) };
}
