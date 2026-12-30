# Admin permissions

The owner chooses what each admin may do. Nobody else can.

## The rules

- **The owner** is the admin whose account email matches the `OWNER_EMAIL` server setting. The owner can do everything and has no list. With `OWNER_EMAIL` empty, nobody is the owner.
- **Every other admin** may do only what is ticked on their account (`users.admin_permissions`, a list of keys). No list, or an empty list, means no access.
- **A new admin starts with nothing.** The owner ticks what they may do when inviting them, or afterwards on the Users page.
- **Powers that are never tickable** (the owner's alone): giving, changing or suspending admin access; sending a message to many users; choosing what each admin may do; verifying a landlord's Paybill or bank account; changing prices, fees, commissions and the free period; the audit log.
- **A restricted admin is not told they are restricted.** They simply don't see the sections they can't use. A refused request answers "Not available" with a code, never "sign in" or anything naming a limit.

## Where it lives

| What | Where |
|---|---|
| The list of keys, the three presets, and which section needs which key | `shared/permissions.js` |
| The one check, `can(user, key)`, and the owner check | `server/owner.js` |
| Which key each `/api/admin` route needs. A route with no entry is the owner's alone | `server/adminPolicy.js` |
| Loading an admin's list on every request (same database read as the sign-in check) | `server/middleware/auth.js` |
| Hiding phone numbers and emails unless the admin has `users.contact` | `server/mask.js` |
| Hiding menu entries and refusing sections on the screen | `src/js/admin-ui.js`, `src/js/pages/admin-dashboard.js` |
| The tick boxes and the Finance / Verifier / Support shortcuts | `src/js/admin-users.js` |

`tests/admin-permissions.test.js` fails if a registered admin route has no rule, or a rule matches no route.

## Keys

Each area has `view` and `manage`; `manage` also allows `view`.

`listings`, `verification`, `services`, `bookings`, `users` (plus `users.contact`), `money.view`, `money.receipts`, `money.refunds`, `money.disputes`, `money.prompts`, `money.payouts`, `messages.use`, `ops.use`.

## The presets

Presets only tick boxes on the screen. Nothing stores a preset name, so changing one later never changes anyone's access.

- **Support:** see users, bookings, listings and services; see and stop sent messages.
- **Verifier:** see and decide licences, IDs and provider checks; see listings and services.
- **Finance:** see money screens, check rent receipts, handle refunds; see bookings and users.

## When this was added

The first time the database column is created, every admin that already exists is given the full tickable list, so nothing they could do before stops working. Anyone made an admin later starts with nothing.

## Not covered yet

Stage 1 covers every route under `/api/admin`, the landlord Paybill and bank admin routes, and payment checks on someone else's record. Admin shortcuts elsewhere in the server (for example editing any listing or service job through the normal routes), the ops board, live-update rooms and alerts sent to every admin come in the next stages.
