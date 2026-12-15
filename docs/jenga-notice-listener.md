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

## Not built yet

Matching notices to rent, a landlord screen, one address per landlord, and
checking a notice with Jenga before trusting it. Those depend on what the test
shows.
