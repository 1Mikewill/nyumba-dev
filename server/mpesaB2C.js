import { payoutCallbackUrl } from './payoutCallback.js';
import axios from 'axios';
import { getMpesaToken, MPESA_BASE } from './mpesaAuth.js';
import { buildSecurityCredential } from './mpesaSecurityCredential.js';

const INITIATOR_NAME     = process.env.MPESA_INITIATOR_NAME;
const B2C_SHORTCODE      = process.env.MPESA_B2C_SHORTCODE;
const RESULT_URL         = process.env.MPESA_B2C_RESULT_URL;
const TIMEOUT_URL        = process.env.MPESA_B2C_TIMEOUT_URL;

// The SecurityCredential builder moved to server/mpesaSecurityCredential.js,
// shared with the B2B sender (server/mpesaB2B.js).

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
    QueueTimeOutURL:    payoutCallbackUrl(TIMEOUT_URL),
    ResultURL:          payoutCallbackUrl(RESULT_URL),
    Occasion:           occasionRef || 'OMARI',
  }, { headers: { Authorization: `Bearer ${token}` } });
  return data; // { ConversationID, OriginatorConversationID, ResponseCode, ResponseDescription }
}
