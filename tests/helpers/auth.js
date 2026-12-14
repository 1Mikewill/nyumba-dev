import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { db } from './db.js';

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
  }).returning('id');
  const user = await db('users').where({ id }).first();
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
