import crypto from 'crypto';
import fs from 'fs';

// B2C and B2B both authenticate the initiator with a SecurityCredential --
// NOT the buildPassword() base64(shortcode+passkey+timestamp) scheme STK
// collection uses. It's the initiator's own password, RSA-encrypted with
// Safaricom's public certificate (downloaded once per environment from the
// Daraja portal, path configured via MPESA_B2C_CERT_PATH). Read fresh each
// call rather than cached, since it's cheap and this only ever runs for an
// actual payout, never on a hot path.
//
// Lives in its own module (moved out of server/mpesaB2C.js) so the B2C and
// B2B senders share one implementation, and so tests that mock either sender
// don't also have to stub this.
export function buildSecurityCredential() {
  const cert = fs.readFileSync(process.env.MPESA_B2C_CERT_PATH, 'utf8');
  return crypto.publicEncrypt(
    { key: cert, padding: crypto.constants.RSA_PKCS1_PADDING },
    Buffer.from(process.env.MPESA_INITIATOR_PASSWORD),
  ).toString('base64');
}
