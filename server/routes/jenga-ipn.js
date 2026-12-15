import { Router } from 'express';
import crypto from 'node:crypto';
import { db } from '../db.js';

// Step 1 of Equity (Jenga) rent notices: a LISTEN-ONLY address. It records what
// Jenga sends so we can see which kinds of payment into an Equity account
// produce a notice and whether a tenant's rent code survives. It never touches
// rent, receipts or the ledger, and OMARI never holds or moves any money here.
// See docs/jenga-notice-listener.md.
//
// Off unless JENGA_IPN_USERNAME and JENGA_IPN_PASSWORD are both set.

const router = Router();
const KEEP_ROWS = 200;

// Read per request so a settings change needs only a restart, and tests can set
// their own.
function credentials() {
  const username = process.env.JENGA_IPN_USERNAME;
  const password = process.env.JENGA_IPN_PASSWORD;
  // A short password would be guessable on a public address.
  return username && password && password.length >= 12 ? { username, password } : null;
}

// Compares digests so neither the length nor the first wrong character leaks.
function same(a, b) {
  const digest = v => crypto.createHash('sha256').update(String(v)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

function authorised(req, creds) {
  const [scheme, encoded] = String(req.headers.authorization || '').split(' ');
  if (!/^basic$/i.test(scheme) || !encoded) return false;
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const split = decoded.indexOf(':');
  if (split < 0) return false;
  const userOk = same(decoded.slice(0, split), creds.username);
  const passOk = same(decoded.slice(split + 1), creds.password);
  return userOk && passOk;
}

// Only the shape of a notice matters for this step, so phone numbers and
// people's names are masked before anything is stored.
export function maskNotice(text) {
  return String(text)
    .replace(/(?:254|0)[17]\d{8}/g, number => '*'.repeat(number.length - 3) + number.slice(-3))
    .replace(/("[A-Za-z_]*name"\s*:\s*)"(?:[^"\\]|\\.)*"/gi, '$1"(name)"')
    .replace(/((?:^|&)[A-Za-z_.]*name=)[^&]*/gi, '$1(name)');
}

async function record(req, { accepted, body }) {
  const [{ id }] = await db('bank_notices').insert({
    source: 'jenga',
    accepted,
    // The kind of sign-in only, never its value: if Jenga turns out to use
    // something other than Basic, this is how we find out.
    auth_scheme: String(req.headers.authorization || '').split(' ')[0].slice(0, 20) || 'none',
    content_type: String(req.headers['content-type'] || '').slice(0, 100),
    body,
  }).returning('id');
  // A public address can be hit by anyone, so the table never grows without end.
  await db('bank_notices').where('id', '<=', id - KEEP_ROWS).delete();
}

router.post('/ipn', async (req, res) => {
  const creds = credentials();
  if (!creds) return res.status(404).json({ error: 'Not found' });
  try {
    if (!authorised(req, creds)) {
      await record(req, { accepted: false, body: null });
      return res.status(401).json({ error: 'Not authorised' });
    }
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    await record(req, { accepted: true, body: maskNotice(raw) });
    res.status(200).json({ status: 'received' });
  } catch (err) {
    console.error('Jenga notice could not be recorded:', err.message);
    res.status(500).json({ error: 'Could not record the notice' });
  }
});

// The last notices, for whoever is running the test. A browser asks for the
// same username and password.
router.get('/ipn/recent', async (req, res) => {
  const creds = credentials();
  if (!creds) return res.status(404).json({ error: 'Not found' });
  if (!authorised(req, creds)) {
    res.set('WWW-Authenticate', 'Basic realm="OMARI Jenga notices"');
    return res.status(401).json({ error: 'Not authorised' });
  }
  try {
    const rows = await db('bank_notices').where({ source: 'jenga' }).orderBy('id', 'desc').limit(20)
      .select('id', 'created_at', 'accepted', 'auth_scheme', 'content_type', 'body');
    res.set('Cache-Control', 'no-store').json({ notices: rows });
  } catch (err) {
    console.error('Jenga notices could not be read:', err.message);
    res.status(500).json({ error: 'Could not read the notices' });
  }
});

export default router;
