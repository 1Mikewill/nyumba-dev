import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { sendMail } from '../mailer.js';

const router = Router();
const googleClient = process.env.GOOGLE_CLIENT_ID ? new OAuth2Client(process.env.GOOGLE_CLIENT_ID) : null;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

// Pragmatic format check (local@domain.tld, no whitespace) -- not full RFC
// 5322, which is famously impractical to validate correctly. Only applied
// where a malformed value would cause lasting harm (creating an account with
// an address that can never receive a reset link) or is cheap to reject
// before touching the DB -- not on login, since that could lock out an
// existing account whose email predates this check.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const { name, email, phone, password, role = 'buyer', license_number, agency_name, skills, hourly_rate, location } = req.body;
    const allowedRoles = ['buyer', 'agent', 'landlord', 'provider'];
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email and password are required' });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    if (role === 'provider' && !phone) {
      return res.status(400).json({ error: 'Phone number is required for service providers' });
    }
    const existing = await db('users').where({ email }).first();
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const hash = await bcrypt.hash(password, 12);
    const [{ id }] = await db('users').insert({ name, email, phone, password_hash: hash, role }).returning('id');

    // If registering as an agent and provided agent details, create agents record
    if (role === 'agent') {
      try {
        await db('agents').insert({ user_id: id, license_number: license_number || null, agency_name: agency_name || null });
      } catch (e) {
        console.error('Failed to create agent record:', e.message || e);
      }
    }

    // If registering as a service provider, create a provider profile
    if (role === 'provider') {
      try {
        await db('service_providers').insert({
          user_id: id,
          name,
          phone,
          skills: JSON.stringify(Array.isArray(skills) ? skills : []),
          location: location || null,
          hourly_rate: hourly_rate || 0,
          bio: null,
          verified: false,
          available: true,
          jobs_completed: 0,
          rating: 0,
          subscription_tier: 'free'
        });
      } catch (e) {
        console.error('Failed to create service provider record:', e.message || e);
      }
    }

    const user = await db('users').where({ id }).select('id','name','email','phone','role','token_version').first();
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
      process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

    delete user.token_version;
    res.status(201).json({ token, user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'email and password required' });

    const user = await db('users').where({ email }).first();
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
      process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

    const { password_hash, token_version, ...safeUser } = user;
    res.json({ token, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/forgot-password
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'email is required' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address' });

    // Always return the same response whether or not the account exists --
    // a different response here would let an attacker enumerate registered emails.
    const genericResponse = { message: 'If an account exists for that email, a reset link has been sent.' };

    const user = await db('users').where({ email }).first();
    if (!user) return res.json(genericResponse);

    const rawToken = crypto.randomBytes(32).toString('hex');
    await db('password_resets').where({ user_id: user.id, used: false }).delete();
    await db('password_resets').insert({
      user_id: user.id,
      token_hash: hashToken(rawToken),
      expires_at: new Date(Date.now() + RESET_TOKEN_TTL_MS),
    });

    const resetUrl = `${process.env.ALLOWED_ORIGIN || 'http://localhost:5173'}/?reset_token=${rawToken}`;
    await sendMail({
      to: user.email,
      subject: 'Reset your Nyumba password',
      text: `Hi ${user.name || ''},\n\nSomeone requested a password reset for this account. If this was you, set a new password here (link expires in 1 hour):\n${resetUrl}\n\nIf you didn't request this, you can safely ignore this email.`,
    });

    res.json(genericResponse);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/auth/reset-password
router.post('/reset-password', async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) return res.status(400).json({ error: 'token and password are required' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

    const row = await db('password_resets')
      .where({ token_hash: hashToken(token), used: false })
      .where('expires_at', '>', new Date())
      .first();
    if (!row) return res.status(400).json({ error: 'This reset link is invalid or has expired' });

    const hash = await bcrypt.hash(password, 12);
    // Bumping token_version invalidates every session token issued before this
    // reset -- a compromised/leaked token can't survive a password change.
    await db('users').where({ id: row.user_id }).update({ password_hash: hash, token_version: db.raw('token_version + 1') });
    await db('password_resets').where({ id: row.id }).update({ used: true });

    res.json({ message: 'Password reset successfully' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/auth/google — Sign in with Google (ID-token flow)
router.post('/google', async (req, res) => {
  try {
    if (!googleClient) {
      return res.status(503).json({ error: 'Google Sign-In is not configured on this server' });
    }
    const { credential } = req.body;
    if (!credential) return res.status(400).json({ error: 'credential is required' });

    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    const { email, name } = payload;
    if (!email) return res.status(400).json({ error: 'Google account has no email' });

    let user = await db('users').where({ email }).first();
    if (!user) {
      // Random placeholder the user will never know -- keeps password_hash
      // NOT NULL satisfied without ever enabling password login for this account.
      const placeholderHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
      const [{ id }] = await db('users').insert({
        name: name || email.split('@')[0],
        email,
        password_hash: placeholderHash,
        role: 'buyer',
        provider: 'google',
      }).returning('id');
      user = await db('users').where({ id }).first();
    }

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
      process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

    const { password_hash, token_version, ...safeUser } = user;
    res.json({ token, user: safeUser });
  } catch (err) {
    res.status(401).json({ error: 'Google sign-in failed: ' + err.message });
  }
});

// GET /api/auth/me — goes through requireAuth so a revoked (token_version
// mismatch) token gets rejected here too, not just on other protected routes.
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await db('users').where({ id: req.user.id })
      .select('id','name','email','phone','role','verified','created_at').first();
    res.json(user);
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
});

// PUT /api/auth/me
router.put('/me', requireAuth, async (req, res) => {
  try {
    const allowed = ['name', 'phone'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    if (Object.keys(update).length === 0) return res.status(400).json({ error: 'Nothing to update' });
    update.updated_at = new Date();
    await db('users').where({ id: req.user.id }).update(update);
    const user = await db('users').where({ id: req.user.id })
      .select('id', 'name', 'email', 'phone', 'role', 'verified', 'created_at').first();
    res.json(user);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

export default router;
