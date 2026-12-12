# KCB Buni payment prompts

An alternative to Safaricom's Daraja for the M-Pesa payment prompt ("STK push").
Customers see KCB's Paybill and the money lands in OMARI's KCB business account.
Safaricom stays the default; nothing changes unless `PAYMENT_PROVIDER=kcb`.

## Status: built from third-party guides, not yet checked against KCB

KCB's own documentation was not available when this was written. The request
and response shapes come from developer guides and open-source SDKs, and they
disagree in places. **Do not switch this on for real customers until each item
under "Check with KCB" below has been confirmed on KCB's UAT system.** The tests
use a stand-in for KCB, so they prove OMARI's handling, not KCB's behaviour.

## How it works

1. `POST /api/mpesa/stk` works as before (OMARI works out the amount from its
   own records, never from the customer). With `PAYMENT_PROVIDER=kcb` the prompt
   goes to KCB (`server/kcbBuni.js`) instead of Safaricom.
2. The payment row in `mpesa_transactions` is stored with `provider = 'kcb'`.
3. KCB reports the result to `POST /api/mpesa/kcb/callback`. It is matched to
   the waiting payment, then applied exactly like a Safaricom result: source
   record marked paid, ledger posted, one transaction, once.
4. The payment pop-up keeps asking `POST /api/mpesa/query`. For a KCB payment
   that answers from OMARI's own record ("still processing" until KCB's result
   arrives), and never calls Safaricom.

The landlord subscription sweep uses the same switch.

## Safety rules built in

- A KCB payment can only be settled by the KCB route, and a Safaricom payment
  only by the Safaricom route.
- Only a payment still waiting can be settled, so a repeated message does
  nothing. The amount applied is OMARI's stored amount, not the message's.
- KCB's result messages are described as unsigned, so `KCB_CALLBACK_SECRET` is
  added to the callback address sent with every prompt and checked on arrival.
- In production `KCB_BUNI_BASE_URL` must be set on purpose. The UAT test system
  is a default only outside production.
- If KCB is switched on but its settings are incomplete, the prompt is refused
  (503) and nothing is recorded. It never falls back to Safaricom.

## Settings

See the `KCB_*` block in `.env.example`. Put them in the server's own settings,
never in the repository.

## Check with KCB (before going live)

- The token address and how the key and secret are sent (assumed `POST /token`,
  `grant_type=client_credentials`, key:secret as Basic auth).
- The prompt address and exact field names (assumed
  `/mm/api/request/1.0.0/stkpush` with `phoneNumber`, `amount`, `invoiceNumber`,
  `sharedShortCode`, `orgShortCode`, `orgPassKey`, `callbackUrl`,
  `transactionDescription`).
- What the prompt's reply contains (assumed `MerchantRequestID`, and a
  `CheckoutRequestID` if there is one) and how a refusal is reported.
- The shape of the result message (assumed Safaricom-style
  `Body.stkCallback`), and which message KCB sends if the customer cancels.
- Whether KCB signs its result messages, and whether it expects the callback
  address to be registered by email (sources say it does for production).
- What `invoiceNumber` must be, and exactly where the money lands and when.
- Whether KCB offers a way to ask for a payment's status. If it does, the
  pop-up could use it as a backup when a result message is lost.
- Fees and settlement times.

## Not covered

Payouts and refunds, KCB bank-notification matching, and the landlord Paybill
rent feature. They are separate and unchanged.
