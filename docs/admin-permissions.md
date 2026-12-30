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

## Beyond the admin area

The same switches apply wherever an admin could once do something to other people's things:

- **Listings, buildings, facilities and stay details** edited or removed through the normal routes need `listings.manage` (the owner of the item is unaffected).
- **A provider's services and portfolio** need `services.manage`. Reading a service job needs `services.view`; changing one needs `money.disputes`, because it can settle a deposit.
- **Payment checks on someone else's record** need `money.prompts`. The landlord Paybill and bank admin routes use `money.view` and `money.receipts`; verifying an account is the owner's alone.
- **The ops board and its live room** need `ops.use`. The shared secret used by scripts and the commit hook is unchanged.
- **The live room for a service job** (which shows a provider's position) needs `services.view`, checked fresh each time someone joins.
- **Inspection-request alerts** go only to admins who may open inspection requests.
- **Other people's maintenance requests** and the market data are the owner's alone.

Routes that only let an admin use an agent or landlord screen on their own data (the agent CRM, the landlord pages) are left as they are. `tests/admin-permissions.test.js` fails if a new route outside the admin area treats "is an admin" as permission to act on other people's things, or if a new file opens a whole route to every admin.

## Checklist after it goes live

1. Set `OWNER_EMAIL` in the hosting panel's app settings and restart the app. Without it nobody is the owner.
2. Sign in as the owner. Open Users, pick each admin, and tick what they may do. Existing admins start with everything except the owner-only powers.
3. Sign in as a limited admin (or ask them): they should see only their sections, and phone numbers and emails hidden.
