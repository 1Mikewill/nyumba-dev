# Equity (Jenga) rent notices: step 1, listen only

The aim: a tenant pays into the landlord's **own** Equity account, Jenga tells
OMARI, and OMARI marks the rent. OMARI never holds or moves the money and needs
none of the landlord's bank keys.

This step only **records** what Jenga sends. It changes no rent, receipt or
ledger record. We use it to answer two questions before building the rest:

1. Which ways of paying into an Equity account make Jenga send a notice?
2. Does the tenant's rent code survive into the notice?

Neither is documented in anything we could read, so test, don't assume.

## Setting it up

1. Choose a username, and a password of at least 12 characters.
2. In the server's settings add `JENGA_IPN_USERNAME` and `JENGA_IPN_PASSWORD`,
   then restart. Until both are set the address does not exist.
3. The account holder (the landlord, or you as a test landlord) registers on
   Jenga (`developer.jengahq.io` / JengaHQ) and opens **Settings, IPN, New IPN**.
4. Callback address: `https://omariplatform.co.ke/api/jenga/ipn`, with the same
   username and password.

## Testing

Pay about KES 10 each way, writing the tenant's rent code wherever there is a
field for a reference or account:

- M-Pesa to Equity's Paybill 247247 with the account number
- M-Pesa to any Equity or Jenga till or paybill the account holder has
- A transfer from another Equity account, with a narration
- A Jenga payment link, if the account has one

Note the time of each. Then open
`https://omariplatform.co.ke/api/jenga/ipn/recent` and enter the username and
password. It lists the last 20 notices.

- **A notice with your code in it:** that way of paying can be matched.
- **A notice without it:** it could only be matched by phone and amount, with
  the landlord confirming.
- **No notice:** that way of paying cannot be used.
- **A row with `"accepted": false`:** Jenga reached OMARI but signed in
  differently from what we expected. `auth_scheme` says how.

## Privacy

Phone numbers are masked and names removed before storing. At most 200 rows are
kept. When testing is over, remove the two settings and restart: the address
disappears.

## Step 2: rent for landlords (built, switched off)

Set `JENGA_LANDLORD_ENABLED=true` only after step 1 has shown that the way your
tenants will pay really sends a notice.

1. The landlord opens **Rent Collection** and clicks **Set up Equity notices**.
   OMARI shows a callback address, username and password (the password once).
2. The landlord enters them in their own Jenga account under IPN.
3. An admin checks the account against a statement: **Admin, Landlord Paybill,
   Equity accounts, Verify**.
4. A notice becomes a payment in the landlord's lists. As with Paybill, an admin
   verifies each one against the statement before it counts. With automatic
   matching on, it then pays the tenant's oldest unpaid rent by their code;
   otherwise the landlord matches it by hand.

Rules built in: a repeat counts once; a repeat with a different amount, or money
not in shillings, waits for a person; a landlord with a checked Equity account is
no longer charged by OMARI's own M-Pesa prompt for rent, so nobody pays twice.

## Not confirmed with Equity

- Which ways of paying send a notice, and whether the tenant's code survives.
- The notice format. `server/jengaNotices.js` reads the shape third parties
  describe; a notice it cannot read is kept (masked) and creates no payment.
- How Jenga signs in (assumed Basic authentication).
- Whether Jenga offers a way to check a notice back with them. There is none
  here, which is why the admin statement check stays.

Tenant payment instructions are not changed: what a tenant should type depends
on the answers above.
