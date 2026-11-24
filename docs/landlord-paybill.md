# Landlord Paybill rent collection

Landlord-owned Paybill receipts are recorded separately from OMARI's STK and
withdrawable ledger. This feature does not move landlord funds through OMARI.
Only Paybill accounts are enabled; Till onboarding is intentionally disabled
until its Daraja callback support is verified.

## Configuration

Set these in the server's environment (use the hosting provider's secret
settings in production):

- `PAYBILL_PUBLIC_ORIGIN`: canonical public HTTPS origin, with no path, used
  for `/api/paybill/confirm` and `/api/paybill/validate`.
- `PAYBILL_KMS_MASTER_KEY_ID`: identifier stored with each encrypted secret.
- `PAYBILL_KMS_MASTER_KEY`: 32-byte AES-256 key, supplied as 64 hex characters
  or base64. Generate 32 bytes with
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
  and never commit the result.
- `PAYBILL_KMS_PREVIOUS_KEY_ID` and `PAYBILL_KMS_PREVIOUS_KEY`: optional old
  key pair kept available to decrypt credentials encrypted by an old key.

The app encrypts each consumer key and secret using AES-256-GCM with a random
data key, and wraps that data key with the configured master key. Production
startup fails if the primary key is missing or malformed. Do not log or expose
the credentials or the encryption key. The app does not bulk-rewrap stored
credentials, so retain every previous key until an explicit rotation procedure
has re-encrypted the stored envelopes.

## Setup and reconciliation

1. A landlord saves their Paybill shortcode and Daraja consumer credentials in
   the landlord dashboard. Credentials are sent only to the backend and are
   not returned by the account API.
2. The backend registers the public validation and confirmation URLs with
   Daraja. Safaricom may require existing callback registrations to be removed
   before the request can succeed; the dashboard offers a retry.
   Credential rotation after successful registration requires support so the
   active callback configuration cannot be accidentally orphaned.
3. Safaricom confirmation callbacks are persisted idempotently by receipt
   number. Only masked phone data is stored. Unknown shortcodes are quarantined.
4. A receipt is not trusted just because a callback arrived. An admin must
   verify it against the landlord's Safaricom statement and record an evidence
   note before it can be allocated.
5. After verification, an exact invoice payment-reference match may be
   allocated automatically only when both the landlord's account and the
   auto-allocation option are enabled. All other cases remain in the landlord
   reconciliation queue for manual assignment. Allocations cannot exceed the
   receipt amount or invoice balance. If a matching receipt exceeds the
   invoice balance, only the balance is allocated and the excess remains
   unallocated for reconciliation.
6. Partial allocations update the invoice's remaining balance and recognized
   income. Manual marking as paid is blocked after Paybill allocations exist.

Invoice references are generated per monthly rent invoice and shown in the
landlord rent view. Tenants should use the exact reference as the Paybill
account reference. No polling-based fallback is implemented; no supported
Daraja transaction-pull capability has been confirmed for this integration.

## Operational limits

- Callback registration and payload handling must be validated in the
  Safaricom sandbox before production use.
- Till setup, automatic transaction verification, and Safaricom transaction
  polling are not enabled.
- Callback receipt ingestion alone is not proof of settlement. The admin
  statement-evidence review remains mandatory before allocation.
- Tests that exercise database behavior must run through Vitest with
  `TEST_DATABASE_URL` set, never via an ad hoc database script.
