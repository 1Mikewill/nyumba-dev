import crypto from 'crypto';
import fs from 'fs';
import axios from 'axios';
import { getMpesaToken, MPESA_BASE } from './mpesaAuth.js';

const INITIATOR_NAME     = process.env.MPESA_INITIATOR_NAME;
const INITIATOR_PASSWORD = process.env.MPESA_INITIATOR_PASSWORD;
const CERT_PATH          = process.env.MPESA_B2C_CERT_PATH;
const B2C_SHORTCODE      = process.env.MPESA_B2C_SHORTCODE;
const RESULT_URL         = process.env.MPESA_B2C_RESULT_URL;
const TIMEOUT_URL        = process.env.MPESA_B2C_TIMEOUT_URL;

// B2C authenticates the initiator with a SecurityCredential -- NOT the
// buildPassword() base64(shortcode+passkey+timestamp) scheme STK collection
// uses. It's the initiator's own password, RSA-encrypted with Safaricom's
// public certificate (downloaded once per environment from the Daraja
// portal, path configured via MPESA_B2C_CERT_PATH). Read fresh each call
// rather than cached, since it's cheap and this only ever runs for an actual
// payout, never on a hot path.
function buildSecurityCredential() {
  const cert = fs.readFileSync(CERT_PATH, 'utf8');
  return crypto.publicEncrypt(
    { key: cert, padding: crypto.constants.RSA_PKCS1_PADDING },
    Buffer.from(INITIATOR_PASSWORD)
  ).toString('base64');
}

// Fires a real B2C payment request against Safaricom. Callers are
// responsible for having already reserved the funds in the ledger before
// calling this -- it only ever talks to Safaricom, it never touches
// ledger_accounts itself, so a caller can safely reverse the reservation on
// a thrown error here without any risk of double-touching the ledger.
export async function initiateB2C({ amount, phone, remarks, occasionRef }) {
  const token = await getMpesaToken();
  const { data } = await axios.post(`${MPESA_BASE}/mpesa/b2c/v1/paymentrequest`, {
    InitiatorName:      INITIATOR_NAME,
    SecurityCredential: buildSecurityCredential(),
    CommandID:          'BusinessPayment',
    Amount:             Math.ceil(Number(amount)),
    PartyA:             B2C_SHORTCODE,
    PartyB:             phone,
    Remarks:            remarks || 'OMARI payout',
    QueueTimeOutURL:    TIMEOUT_URL,
    ResultURL:          RESULT_URL,
    Occasion:           occasionRef || 'OMARI',
  }, { headers: { Authorization: `Bearer ${token}` } });
  return data; // { ConversationID, OriginatorConversationID, ResponseCode, ResponseDescription }
}
