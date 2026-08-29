import axios from 'axios';

// Shared by STK collection (server/routes/mpesa.js) and B2C payouts
// (server/mpesaB2C.js) -- Safaricom's OAuth token endpoint is common to every
// Daraja product, so both money-in and money-out flows authenticate the
// exact same way. Previously duplicated only inside mpesa.js; extracted here
// once a second consumer (B2C) needed it too.
const CONSUMER_KEY    = process.env.MPESA_CONSUMER_KEY;
const CONSUMER_SECRET = process.env.MPESA_CONSUMER_SECRET;
const ENV             = process.env.MPESA_ENV || 'sandbox';

export const MPESA_BASE = ENV === 'production'
  ? 'https://api.safaricom.co.ke'
  : 'https://sandbox.safaricom.co.ke';

export async function getMpesaToken() {
  const creds = Buffer.from(`${CONSUMER_KEY}:${CONSUMER_SECRET}`).toString('base64');
  const { data } = await axios.get(`${MPESA_BASE}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${creds}` },
  });
  return data.access_token;
}
