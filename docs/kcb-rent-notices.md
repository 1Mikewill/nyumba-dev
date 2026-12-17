# KCB rent notices (Buni IPN)

A tenant pays rent into the landlord's **own KCB account**, KCB tells OMARI, and
OMARI records the rent. OMARI never holds or moves the money and needs none of
the landlord's bank keys. It works the same way as the Equity feature
(`docs/jenga-notice-listener.md`) and shares its code (`server/bankNotices.js`).

Built from developer blogs and a community guide, not from KCB's own
documentation, which could not be read. Switched off until
`KCB_LANDLORD_ENABLED=true`.

## How it works

1. The landlord opens **Rent Collection** and clicks **Set up KCB notices**. OMARI
   shows a private callback address.
2. KCB registers that address for the landlord's account. For production, sources
   say this is a signed request letter from the account's signatories, with the
   KCB account number and the address, emailed to buni@kcbgroup.com.
3. An admin checks the account against a statement (**Admin, Landlord Paybill,
   Bank accounts, Verify**).
4. A KCB notice becomes a payment in the landlord's lists. An admin verifies each
   one against the statement before it counts. With automatic matching on, it
   pays the tenant's oldest unpaid rent by their code; otherwise the landlord
   matches it by hand.

Same safety rules as Equity: a repeat counts once, a repeat with a different
amount or money not in shillings waits for a person, a notice that cannot be read
is kept (masked) and creates no payment, and once an account is checked OMARI's
own M-Pesa prompt for that landlord's rent is refused so nobody pays twice.

## Signature

KCB is described as signing each notice in a `Signature` header with a key it
gives you. Set `KCB_IPN_PUBLIC_KEY` and OMARI checks every notice against it,
refusing any that fail. **The algorithm is assumed** (RSA, SHA-256, Base64 over the
raw body). With no key set nothing is checked and only the private address
protects the notice, so set it as soon as KCB gives you the key. If real notices
are refused once it is set, the algorithm differs: rows with `accepted: false`
in `bank_notices` show it.

## Check with KCB

- Which payments send a notice: M-Pesa to Paybill 522522, to Lipa na KCB (522533,
  one source says this one is for business collections), bank transfer, branch
  deposit. One source says 522522 is a deposit Paybill.
- Which field carries the tenant's typed reference (assumed `customerReference`,
  then words of the narration).
- Whether one registration can serve many landlords' accounts, or each landlord
  must send their own letter.
- How the signature is made and how to get the key.
- What KCB expects back (assumed `{ transactionID, statusCode: 0, statusMessage }`
  with HTTP 200) and how it retries.
- Fees, documents and approval time.

## Not covered

Payment prompts (see `docs/kcb-buni-payments.md`), payouts, and the instructions
tenants are sent: what a tenant should type depends on the answers above.
