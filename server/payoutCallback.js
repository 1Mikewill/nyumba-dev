import crypto from 'node:crypto';

// Withdrawal results can't be checked back with Safaricom the way a payment
// prompt can, so the address OMARI gives Safaricom carries a secret that no
// user ever sees. It is derived from the server's own signing secret, so there
// is no new setting to manage.
const secret = () => crypto.createHmac('sha256', String(process.env.JWT_SECRET)).update('payout-result').digest('hex').slice(0, 40);

export function payoutCallbackUrl(url) {
  if (!url) return url;
  const withSecret = new URL(url);
  withSecret.searchParams.set('k', secret());
  return withSecret.toString();
}

export function payoutCallbackAllowed(req) {
  const given = Buffer.from(String(req.query?.k || ''));
  const real = Buffer.from(secret());
  return given.length === real.length && crypto.timingSafeEqual(given, real);
}
