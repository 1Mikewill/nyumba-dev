import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { sendMail } from '../mailer.js';
import { renderEmailHtml, escapeHtml } from '../emailTemplates.js';
import { isValidKenyanPhone } from '../phone.js';
import { normalizeProviderStartingPrice } from '../../shared/provider-pricing.js';
import { readProviderBase } from '../providerLocation.js';
import { normalizeSkills } from '../../shared/service-skills.js';
import {
  EmailDomainVerificationUnavailableError,
  isDisposableEmailDomain,
  hasValidMailDomain,
} from '../emailValidation.js';
import { passwordStrengthMessage } from '../passwordStrength.js';
import { reportError } from '../errors.js';

const router = Router();

// A provider signs up with an optional starting price and unit. A browser
// still running the old bundle sends hourly_rate instead, which carries over
// as a per-hour starting price so nothing a provider typed is lost.
function providerPricingFromBody(body) {
  const { starting_price, price_unit, hourly_rate } = body || {};
  if (starting_price !== undefined && starting_price !== null && starting_price !== '') {
    return normalizeProviderStartingPrice(starting_price, price_unit);
  }
  if (Number(hourly_rate) > 0) return normalizeProviderStartingPrice(hourly_rate, 'hour');
  return { starting_price: null, price_unit: null };
}
const googleClient = process.env.GOOGLE_CLIENT_ID ? new OAuth2Client(process.env.GOOGLE_CLIENT_ID) : null;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Welcome email ─────────────────────────────────────────────────────────
// Sent once, right after an account is created (POST /register and POST
// /google/complete), with the next steps for the role they signed up as.
// Never awaited and never allowed to fail the signup: sendMail() can wait
// out a slow SMTP connection, and the account exists either way. Links use
// ALLOWED_ORIGIN, the same base the password-reset email uses.
const WELCOME_NEXT_STEPS = {
  buyer: {
    text: 'Search and save properties, message agents and hosts, and post a property request so agents can bring you matching listings.',
    cta: 'Start browsing', path: '/',
  },
  agent: {
    text: 'Next, get your agent profile verified so it appears in OMARI\'s agent directory, verify your EARB licence to become a featured agent, add a profile photo if you haven\'t yet, and list your first property.',
    cta: 'Open your dashboard', path: '/agent-dashboard',
  },
  landlord: {
    text: 'Add your properties, then track tenants, rent and maintenance from your landlord dashboard.',
    cta: 'Open your dashboard', path: '/landlord-dashboard',
  },
  host: {
    text: 'List your stay, then manage bookings, your calendar and guest messages from your host dashboard.',
    cta: 'Open your dashboard', path: '/host-dashboard',
  },
  provider: {
    text: 'Next, complete your provider profile, send your verification documents and set your availability. Once you\'re verified, customers can find and book you in the services marketplace.',
    cta: 'Open your dashboard', path: '/provider-dashboard',
  },
};

export function welcomeEmail(user) {
  const steps = WELCOME_NEXT_STEPS[user.role] || WELCOME_NEXT_STEPS.buyer;
  const firstName = String(user.name || '').trim().split(/\s+/)[0] || 'there';
  const ctaUrl = `${process.env.ALLOWED_ORIGIN || 'http://localhost:5173'}${steps.path}`;
  return {
    to: user.email,
    subject: `Welcome to OMARI, ${firstName}`,
    text: `Hi ${firstName},\n\nWelcome to OMARI. Your account is ready.\n\n${steps.text}\n\n${steps.cta}: ${ctaUrl}\n\nThe OMARI team`,
    html: renderEmailHtml({
      preheader: 'Your OMARI account is ready.',
      heading: 'Welcome to OMARI',
      bodyHtml: `Hi ${escapeHtml(firstName)},<br><br>Your account is ready.<br><br>${escapeHtml(steps.text)}`,
      ctaText: steps.cta,
      ctaUrl,
    }),
  };
}

function sendWelcomeEmail(user) {
  if (!user || !user.email) return;
  Promise.resolve()
    .then(() => sendMail(welcomeEmail(user)))
    .catch(err => reportError(err, { route: 'welcome email', userId: user.id }));
}

// The optional "send me news" box on the sign-up form.
function newsChoice(body) {
  return body.news_accepted === true ? { news_email: true, news_whatsapp: true, news_choice_at: new Date() } : {};
}

router.post('/register', async (req, res) => {
  try {
    const { name, email, phone, password, role = 'buyer', license_number, agency_name, skills, location, terms_accepted } = req.body;
    const allowedRoles = ['buyer', 'agent', 'landlord', 'provider', 'host'];
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email and password are required' });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }
    // "Credible" email means two things, checked without ever sending
    // anything: not a known disposable/temp-mail provider (a real, if
    // incomplete, abuse signal), and a domain that can actually receive mail
    // at all (catches typos like gmial.com and made-up domains). Neither
    // check confirms the *specific mailbox* is reachable -- that would need
    // a real confirmation-link flow -- but both are cheap, immediate, and
    // catch the overwhelming majority of non-credible signups.
    if (isDisposableEmailDomain(email)) {
      return res.status(400).json({ error: 'Disposable or temporary email addresses are not allowed. Please use a real email address.' });
    }
    if (!(await hasValidMailDomain(email))) {
      return res.status(400).json({ error: "That email domain doesn't appear to accept mail — please check for a typo." });
    }
    // Same real strength floor the reset-password flow now enforces too --
    // length alone let "aaaaaaaa" and "password" through equally. Also
    // checked against the account's own name/email/phone here, since those
    // are all already in hand from the request body -- a password like
    // "johndoe123" clears the character-class and breach checks cleanly but
    // is still trivially guessable by anyone who knows this specific person.
    const pwError = await passwordStrengthMessage(password, { name, email, phone });
    if (pwError) return res.status(400).json({ error: pwError });
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    if (role === 'provider' && !phone) {
      return res.status(400).json({ error: 'Phone number is required for service providers' });
    }
    // Optional for everyone else, but if a phone IS given it has to actually
    // be one -- previously any string passed, silently breaking the M-Pesa/
    // WhatsApp/SMS features that read it back out later.
    if (phone && !isValidKenyanPhone(phone)) {
      return res.status(400).json({ error: 'Please enter a valid Kenyan phone number' });
    }
    const providerPricing = role === 'provider' ? providerPricingFromBody(req.body) : null;
    if (providerPricing?.error) return res.status(400).json({ error: providerPricing.error });
    const existing = await db('users').where({ email }).first();
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    // Checked last, once every other reason to reject has already had its
    // chance to give its own specific message -- a client-side checkbox is
    // trivially bypassable by anyone calling this endpoint directly, so this
    // is the one real, enforced gate, but it shouldn't mask a more useful
    // "your password is too weak" or "that email doesn't exist" error.
    if (terms_accepted !== true) {
      return res.status(400).json({ error: 'You must accept the Terms of Service and Privacy Policy to create an account' });
    }

    const hash = await bcrypt.hash(password, 12);
    const [{ id }] = await db('users').insert({ name, email, phone, password_hash: hash, role, terms_accepted_at: new Date(), ...newsChoice(req.body) }).returning('id');

    if (role === 'agent') {
      try {
        // location is only a day-one bootstrap -- GET /api/agents stops
        // trusting it for a given agent the moment they have a real live
        // listing anywhere (see server/routes/agents.js).
        await db('agents').insert({ user_id: id, license_number: license_number || null, agency_name: agency_name || null, location: location || null });
      } catch (e) {
        console.error('Failed to create agent record:', e.message || e);
      }
    }

    if (role === 'provider') {
      try {
        await db('service_providers').insert({
          user_id: id,
          name,
          phone,
          skills: JSON.stringify(normalizeSkills(skills)),
          location: location || null,
          hourly_rate: 0,
          starting_price: providerPricing?.starting_price ?? null,
          price_unit: providerPricing?.price_unit ?? null,
          bio: null,
          verified: false,
          available: true,
          jobs_completed: 0,
          rating: 0,
          subscription_tier: 'free',
          // Never a reason to refuse a sign-up: anything unusable is left
          // out, and the dashboard asks for it.
          ...((await readProviderBase(req.body, { county: location })).update || {}),
        });
      } catch (e) {
        console.error('Failed to create service provider record:', e.message || e);
      }
    }

    const user = await db('users').where({ id }).select('id','name','email','phone','role','token_version').first();
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
      process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

    delete user.token_version;
    sendWelcomeEmail(user);
    res.status(201).json({ token, user });
  } catch (err) {
    if (err instanceof EmailDomainVerificationUnavailableError) {
      reportError(err, { route: 'POST /api/auth/register' });
      return res.status(503).json({ error: 'We could not verify the email domain right now. Please try again shortly.' });
    }
    reportError(err, { route: 'POST /api/auth/register', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'email and password required' });

    const user = await db('users').where({ email }).first();
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });

    if (user.suspended) {
      return res.status(403).json({ error: 'This account has been suspended. Contact support for assistance.' });
    }

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
      process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

    const { password_hash, token_version, ...safeUser } = user;
    res.json({ token, user: safeUser });
  } catch (err) {
    reportError(err, { route: 'POST /api/auth/login', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'email is required' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address' });
    // Same credibility checks as registration (see the comment there) --
    // these run on the input's shape alone, before the user lookup below, so
    // rejecting here never confirms or denies whether that address actually
    // has an account (no user-enumeration risk added).
    if (isDisposableEmailDomain(email)) {
      return res.status(400).json({ error: 'Disposable or temporary email addresses are not allowed. Please use a real email address.' });
    }
    if (!(await hasValidMailDomain(email))) {
      return res.status(400).json({ error: "That email domain doesn't appear to accept mail — please check for a typo." });
    }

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
    const safeName = escapeHtml(user.name || '');
    await sendMail({
      to: user.email,
      subject: 'Reset your OMARI password',
      text: `Hi ${user.name || ''},\n\nSomeone requested a password reset for this account. If this was you, set a new password here (link expires in 1 hour):\n${resetUrl}\n\nIf you didn't request this, you can safely ignore this email.`,
      html: renderEmailHtml({
        preheader: 'Reset your OMARI password — this link expires in 1 hour.',
        heading: 'Reset your password',
        bodyHtml: `Hi ${safeName},<br><br>Someone requested a password reset for this account. If this was you, set a new password using the button below. This link expires in 1 hour.<br><br>If you didn't request this, you can safely ignore this email.`,
        ctaText: 'Reset Password',
        ctaUrl: resetUrl,
      }),
    });

    res.json(genericResponse);
  } catch (err) {
    if (err instanceof EmailDomainVerificationUnavailableError) {
      reportError(err, { route: 'POST /api/auth/forgot-password' });
      return res.status(503).json({ error: 'We could not verify the email domain right now. Please try again shortly.' });
    }
    reportError(err, { route: 'POST /api/auth/forgot-password', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

router.post('/reset-password', async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) return res.status(400).json({ error: 'token and password are required' });

    // The token has to be resolved to a real user before the strength check
    // can run -- it now also checks the new password against that account's
    // own name/email/phone (see server/passwordStrength.js), which wasn't
    // knowable before this lookup. Moved ahead of the strength check rather
    // than looked up twice.
    const row = await db('password_resets')
      .where({ token_hash: hashToken(token), used: false })
      .where('expires_at', '>', new Date())
      .first();
    if (!row) return res.status(400).json({ error: 'This reset link is invalid or has expired' });

    const user = await db('users').where({ id: row.user_id }).first();
    const pwError = await passwordStrengthMessage(password, user ? { name: user.name, email: user.email, phone: user.phone } : null);
    if (pwError) return res.status(400).json({ error: pwError });

    const hash = await bcrypt.hash(password, 12);
    await db('users').where({ id: row.user_id }).update({ password_hash: hash, token_version: db.raw('token_version + 1') });
    await db('password_resets').where({ id: row.id }).update({ used: true });

    res.json({ message: 'Password reset successfully' });
  } catch (err) { reportError(err, { route: 'POST /api/auth/reset-password', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

const GOOGLE_SIGNUP_PENDING_TTL = '15m';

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

    const user = await db('users').where({ email }).first();

    // No account yet -- this is a real signup, not a sign-in. We don't create
    // the account here: Google never tells us a role, and silently defaulting
    // one (as this endpoint used to) is exactly the "no real consent, no real
    // choice" problem this was built to fix. Instead we hand back a short-
    // lived, signed proof that we already verified this Google identity, and
    // the frontend collects the role + consent in one follow-up screen before
    // /google/complete actually creates the row.
    if (!user) {
      const pending_token = jwt.sign(
        { email, name: name || email.split('@')[0], purpose: 'google_signup_pending' },
        process.env.JWT_SECRET, { expiresIn: GOOGLE_SIGNUP_PENDING_TTL }
      );
      return res.json({ needs_setup: true, pending_token, name: name || email.split('@')[0], email });
    }

    if (user.suspended) {
      return res.status(403).json({ error: 'This account has been suspended. Contact support for assistance.' });
    }

    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
      process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

    const { password_hash, token_version, ...safeUser } = user;
    res.json({ token, user: safeUser });
  } catch (err) {
    reportError(err, { route: 'POST /api/auth/google', userId: req.user?.id });
    res.status(401).json({ error: 'Google sign-in failed: ' + err.message });
  }
});

router.post('/google/complete', async (req, res) => {
  try {
    const { pending_token, name: nameInput, role, phone, license_number, agency_name, skills, location, terms_accepted } = req.body;
    if (!pending_token) return res.status(400).json({ error: 'pending_token is required' });

    let pendingPayload;
    try {
      pendingPayload = jwt.verify(pending_token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ error: 'This sign-up link has expired. Please continue with Google again.' });
    }
    if (pendingPayload.purpose !== 'google_signup_pending') {
      return res.status(401).json({ error: 'Invalid sign-up token' });
    }
    // The email is always the verified Google one. The name starts as Google's
    // too, but the signup form lets them correct it before finishing.
    const { email } = pendingPayload;
    const name = typeof nameInput === 'string' && nameInput.trim() ? nameInput.trim().slice(0, 120) : pendingPayload.name;

    const allowedRoles = ['buyer', 'agent', 'landlord', 'provider', 'host'];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    if (terms_accepted !== true) {
      return res.status(400).json({ error: 'You must accept the Terms of Service and Privacy Policy to create an account' });
    }
    if (role === 'provider' && !phone) {
      return res.status(400).json({ error: 'Phone number is required for service providers' });
    }
    if (phone && !isValidKenyanPhone(phone)) {
      return res.status(400).json({ error: 'Please enter a valid Kenyan phone number' });
    }
    const providerPricing = role === 'provider' ? providerPricingFromBody(req.body) : null;
    if (providerPricing?.error) return res.status(400).json({ error: providerPricing.error });

    // Re-check rather than trust the earlier verification alone -- someone
    // could sit on a 15-minute pending token while a different flow (or a
    // retry) registers the same email first.
    const existing = await db('users').where({ email }).first();
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const placeholderHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
    const [{ id }] = await db('users').insert({
      name, email, phone: phone || null, password_hash: placeholderHash, role,
      provider: 'google', terms_accepted_at: new Date(), ...newsChoice(req.body),
    }).returning('id');

    if (role === 'agent') {
      try {
        await db('agents').insert({ user_id: id, license_number: license_number || null, agency_name: agency_name || null, location: location || null });
      } catch (e) {
        console.error('Failed to create agent record:', e.message || e);
      }
    }

    if (role === 'provider') {
      try {
        await db('service_providers').insert({
          user_id: id,
          name,
          phone,
          skills: JSON.stringify(normalizeSkills(skills)),
          location: location || null,
          hourly_rate: 0,
          starting_price: providerPricing?.starting_price ?? null,
          price_unit: providerPricing?.price_unit ?? null,
          bio: null,
          verified: false,
          available: true,
          jobs_completed: 0,
          rating: 0,
          subscription_tier: 'free',
          // Never a reason to refuse a sign-up: anything unusable is left
          // out, and the dashboard asks for it.
          ...((await readProviderBase(req.body, { county: location })).update || {}),
        });
      } catch (e) {
        console.error('Failed to create service provider record:', e.message || e);
      }
    }

    const user = await db('users').where({ id }).select('id','name','email','phone','role','token_version').first();
    const token = jwt.sign({ id: user.id, email: user.email, role: user.role, token_version: user.token_version || 0 },
      process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });

    delete user.token_version;
    sendWelcomeEmail(user);
    res.status(201).json({ token, user });
  } catch (err) {
    reportError(err, { route: 'POST /api/auth/google/complete', userId: req.user?.id });
    res.status(500).json({ error: err.message });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = await db('users').where({ id: req.user.id })
      .select('id','name','email','phone','role','verified','avatar_url','created_at','news_email','news_whatsapp').first();
    res.json(user);
  } catch (err) {
    reportError(err, { route: 'GET /api/auth/me', userId: req.user?.id });
    res.status(401).json({ error: 'Invalid token' });
  }
});

router.put('/me', requireAuth, async (req, res) => {
  try {
    const allowed = ['name', 'phone'];
    const update = {};
    allowed.forEach(k => { if (req.body[k] !== undefined) update[k] = req.body[k]; });
    const choices = ['news_email', 'news_whatsapp'].filter(k => typeof req.body[k] === 'boolean');
    choices.forEach(k => { update[k] = req.body[k]; });
    if (choices.length) update.news_choice_at = new Date();
    if (Object.keys(update).length === 0) return res.status(400).json({ error: 'Nothing to update' });
    update.updated_at = new Date();
    await db('users').where({ id: req.user.id }).update(update);
    const user = await db('users').where({ id: req.user.id })
      .select('id', 'name', 'email', 'phone', 'role', 'verified', 'avatar_url', 'created_at', 'news_email', 'news_whatsapp').first();
    res.json(user);
  } catch (err) { reportError(err, { route: 'PUT /api/auth/me', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;