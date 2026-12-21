import { payoutCallbackUrl } from './payoutCallback.js';
import axios from 'axios';
import { getMpesaToken, MPESA_BASE } from './mpesaAuth.js';
import { buildSecurityCredential } from './mpesaSecurityCredential.js';

// Withdrawals to a Paybill or Till number (a host's or agent's own business
// account) go over Safaricom's B2B API, not B2C: B2C can only pay a phone.
// Same initiator and SecurityCredential as B2C. The sending shortcode needs
// Safaricom's B2B product (and the initiator the "Org Business Pay Bill" /
// "Buy Goods" API roles), which may be a different shortcode from the B2C
// one, so it has its own variable and falls back to the B2C one.
//
// Results come back to the same handler as B2C (POST /api/payouts/b2c/result)
// unless MPESA_B2B_RESULT_URL says otherwise: both carry the request's
// OriginatorConversationID, which is how the handler finds the payout.
const INITIATOR_NAME = process.env.MPESA_INITIATOR_NAME;
const B2B_SHORTCODE  = process.env.MPESA_B2B_SHORTCODE || process.env.MPESA_B2C_SHORTCODE;
const RESULT_URL     = process.env.MPESA_B2B_RESULT_URL || process.env.MPESA_B2C_RESULT_URL;
const TIMEOUT_URL    = process.env.MPESA_B2B_TIMEOUT_URL || process.env.MPESA_B2C_TIMEOUT_URL;

// Safaricom's limit on AccountReference for B2B.
export const B2B_ACCOUNT_REFERENCE_MAX = 13;

// kind: 'paybill' (BusinessPayBill, needs accountNumber) or 'till'
// (BusinessBuyGoods). Callers must have reserved the funds in the ledger
// first, exactly as with initiateB2C(); this only ever talks to Safaricom.
export async function initiateB2B({ amount, kind, businessNumber, accountNumber, remarks, occasionRef }) {
  if (kind !== 'paybill' && kind !== 'till') throw new Error(`Unknown B2B destination '${kind}'`);
  const token = await getMpesaToken();
  const { data } = await axios.post(`${MPESA_BASE}/mpesa/b2b/v1/paymentrequest`, {
    Initiator:              INITIATOR_NAME,
    SecurityCredential:     buildSecurityCredential(),
    CommandID:              kind === 'paybill' ? 'BusinessPayBill' : 'BusinessBuyGoods',
    SenderIdentifierType:   '4',
    RecieverIdentifierType: '4', // Safaricom's own spelling
    Amount:                 Math.ceil(Number(amount)),
    PartyA:                 B2B_SHORTCODE,
    PartyB:                 String(businessNumber),
    // A Paybill needs the recipient's account number; a Till ignores it, so
    // it carries our own reference instead.
    AccountReference:       String(kind === 'paybill' ? accountNumber : (occasionRef || 'OMARI')).slice(0, B2B_ACCOUNT_REFERENCE_MAX),
    Remarks:                remarks || 'OMARI payout',
    QueueTimeOutURL:        payoutCallbackUrl(TIMEOUT_URL),
    ResultURL:              payoutCallbackUrl(RESULT_URL),
  }, { headers: { Authorization: `Bearer ${token}` } });
  return data; // { ConversationID, OriginatorConversationID, ResponseCode, ResponseDescription }
}
