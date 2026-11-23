# Multi-unit-type buildings for OMARI

**Historical design and build plan.** The `feature/property-unit-types`
branch was included in `staging` as of the 2026-11-17 documentation audit. The building
moderation API exists there; the separate `feature/building-moderation-queue`
branch is not included in that `staging` snapshot. The proposed UI, role
lists, test results, and build-order notes below describe the original plan,
not a guarantee of current behavior. Check the branch and code before using
them as an implementation or release checklist.

## Context

A landlord's apartment building contains several bedsitters and several single
rooms at different prices. Today, `listings` (server/db.js) models one row as
one price and one bedroom count, so there is no way to show "Bedsitters from
KES 8,000, Single Rooms from KES 5,000" under one building, on the public
search side or in the landlord's tenant/rent-collection tools. The county
dropdown fix earlier this session covered where a listing can be; this covers
what a listing can represent.

Scope, confirmed with the user: this must cover **both** the public
marketing/search display (grouped unit types with their own prices under one
building) **and** the existing tenant/rent-collection system, so occupancy per
unit type reflects real tenant records, not just a marketing display.

Investigation (two Explore passes + a Plan pass, cross-checked directly
against `server/db.js`) found that `tenants.unit_label` (free text) and
`tenants.monthly_rent` (its own value, independent of `listings.price`)
**already exist**. A tenant is already identified within one listing by a
free-text label, and already has its own rent. That means **no third
"physical units" table is needed** — a listing becomes a unit *type* with a
capacity (`unit_count`), and occupancy is just
`COUNT(tenants WHERE listing_id=X AND status='active')` against that capacity,
which already works today for the portfolio-wide number
(`GET /api/landlord/overview`) and only needs updating where it's currently a
per-row boolean.

Guiding rule throughout: **additive only**. Every existing listing, booking,
tenant, and test must keep working unchanged, with the new columns left null.

## Database (server/db.js — idempotent `has()`/`hasColumn()` guards, same
idiom as the existing `deposit_amount` addition at line ~108)

```js
// New table — the building. Owned the same way listings are (agent_id,
// no separate landlords table), with its own minimal admin-review status —
// a building's shared photos/title/location are public-facing content the
// same way a listing's are, so they get the same light review gate.
if (!await has('properties')) await db.schema.createTable('properties', t => {
  t.increments('id');
  t.string('title').notNullable();
  t.string('county').notNullable(); t.string('town').notNullable(); t.string('area');
  t.text('description');
  t.json('photos').defaultTo('[]'); t.string('cover_photo');
  t.decimal('lat', 10, 7); t.decimal('lng', 10, 7);
  t.string('status').defaultTo('pending'); // mirrors listings.status
  t.integer('agent_id'); // owner — landlord or agent, same mechanism as listings.agent_id
  t.timestamps(true, true);
});

// Additive, nullable. Every existing listing keeps all three null and
// behaves exactly as today: one row, one standalone unit.
if (await has('listings') && !await db.schema.hasColumn('listings', 'property_id')) {
  await db.schema.alterTable('listings', t => {
    t.integer('property_id'); // -> properties.id, plain column (no FK constraint),
                               // same convention as stays_listings.listing_id
    t.string('unit_type');    // "Bedsitter", "Single Room" — the type's own label
    t.integer('unit_count');  // how many physical units of this type; null/1 = standalone
  });
}
```

**Naming, resolved:** `server/routes/landlord.js` already uses the query
param `?property_id=` to mean a `listings.id` (its income-statement route).
To avoid ever colliding with that, the new building's id is never spelled
`property_id` in a query string — use `building_id`
(e.g. `GET /api/listings?building_id=5`). The DB column `listings.property_id`
itself doesn't collide, since it's a column name, not a query key.
`unit_type` (on `listings`, the type's label) and `unit_label` (on `tenants`,
already existing, naming one physical instance) are kept visibly distinct.

## API routes

**New `server/routes/properties.js`**, mounted in `server/index.js` next to
the existing `app.use('/api/listings', listingsRoutes)`:
- `POST /api/properties` — `requireAuth, requireRole('landlord','agent','admin')`
  (both roles, matching `listings.js`'s own role list — a development with
  several unit types for sale is a plausible agent listing too, not just a
  landlord rental).
- `GET /api/properties/mine` — scoped to `req.user.id`, mirrors
  `listings.js:89-94`.
- `GET /api/properties/:id` — public. Returns the building plus its **live**
  child listings as `unit_types: [...]`. The building detail view fetches
  this fresh rather than relying on the client-side grid cache, which may be
  filtered or paginated.
- `PUT /api/properties/:id` — ownership check identical to `listings.js:128-142`.
- `POST /api/properties/:id/photos` — shared building photos, same
  multer+Cloudinary pattern as `listings.js:148-170`.

**New `server/routes/admin/properties.js`**, mirroring `admin/listings.js`'s
`GET /listings` + `PATCH /listings/:id/status` for `/properties` and
`/properties/:id/status`. Minimal — no fraud-flag computation needed at the
building level, that stays on the listings it contains.

**Changes to `server/routes/listings.js`:**
- `POST /` and `PUT /:id` accept optional `property_id` (validated as a
  `properties.id` owned by `req.user.id`), `unit_type`, `unit_count`.
- `GET /` (public search) adds `LEFT JOIN properties as pr on l.property_id = pr.id`,
  selecting aliased building fields so the grid can group in one round trip.
  Purely additive JSON keys; `property_id IS NULL` rows are untouched.
- New optional filter `building_id` (never `property_id`, per the naming
  decision above).

**Changes to `server/routes/landlord.js`:**
- `GET /overview` gains `total_units` (`sum(coalesce(unit_count,1))` across
  the landlord's listings), alongside the existing `total_properties` and
  `occupied_units`, both left untouched.

## Frontend

**`src/js/landlord.js`:**
- `ldpLoadAll()` — add `fetch('/api/properties/mine')` into a new
  `LDP_BUILDINGS` array; `LDP_PROPERTIES` (`/api/listings/mine`) is untouched.
- `ldpPopulateSelects()` — group the tenant-assignment `<option>`s into an
  `<optgroup>` per building, label as `"{unit_type||title} — KES {price}"`;
  the option's `value` stays `listing.id`, so the add-tenant flow and
  `tenants.unit_label` need no change at all.
- `ldpRenderProperties()` / `ldpUpdateSummaries()` — rows sharing a non-null
  `property_id` group under one building heading, each unit type showing
  `"{active tenant count} of {unit_count||1} occupied"` instead of the
  current boolean pill. Rows with `property_id == null` keep today's exact
  single-row, boolean rendering unchanged — this is what guarantees nothing
  already working changes.

**`index.html` / `src/js/app.js` — new flow, not a rewrite of the existing
one.** The existing `#lp-*` Add Property form and `submitListing()` are left
exactly as they are, since `tests/e2e/three-qa-fixes.spec.js` and
`tests/e2e/session-restore-resilience.spec.js` assert directly against
`#lp-form-wrap`, `#lp-role-gate`, `#photo-input`/`#photo-count`/`#photo-preview`.
A new, separate flow handles the grouped case: building details once
(`POST /api/properties`), then one or more unit-type sub-forms
(`POST /api/listings` each, with `property_id` set), each keeping its own
existing `photos`/`cover_photo` fields — per-unit-type photos fall out for
free from the current schema, no extra work needed there.

**`src/js/app.js`:**
- `realPropCard()` left byte-for-byte unchanged for standalone rows — this is
  what keeps `tests/e2e/save-property.spec.js`'s `.pc[data-pid]`/`#rfv-{id}`
  contract and `tests/no-unwired-backend-fakes.test.js`'s pinned
  `realActMap`/`ORealLand` substrings passing.
- New `buildingPropCard(buildingRow, unitTypeRows)`, co-located near
  `realPropCard` per that file's own comment on why such renderers live
  there. Shows the building photo/location, a "From KES {lowest price}" line
  (the full per-type breakdown lives one tap deeper, in the detail view, so
  the card itself stays simple), and an "N unit types" badge following the
  existing bottom-right "N photos" pill pattern (`src/js/listings.js:110-114`)
  and the inline verified-badge append pattern (`app.js:870`). No per-card
  action button — tapping opens the building detail view instead.
- New `showBuildingQuickView(propertyId)`, fetching `GET /api/properties/:id`
  fresh, listing each unit type with its own action button via the existing
  `realActMap`-style dispatch.

**`src/js/listings.js`:** `loadListingsGrid()` partitions fetched rows by
`property_id` after fetching — `null` rows render through
`renderPropertyCard()` exactly as today; rows sharing a `property_id`
collapse into one `buildingPropCard()` entry.

**`src/js/rendering.js`:** new stateless helpers here (e.g.
`renderUnitTypeCountBadge`), matching this file's existing
`escapeHtml`/`avatarHtml` convention, not `ui-primitives.js`'s
app.js-crossing-wrapper convention.

**`index.html`:** new `#m-building-view` modal, mirroring `#m-real-view`'s
structure.

**Admin:** `src/js/admin-listings.js` unchanged; new, small
`src/js/admin-properties.js` mirrors it for the building-level gate.

## Decisions resolved during planning (stated, not silent — flag if any should go the other way)

- **Buildings get a light admin gate**, reusing the listings' pending/live/
  rejected pattern, rather than being unmoderated. Their public content
  (photos, title, location) is exactly what the existing per-listing review
  exists to catch.
- **New flow, not an in-place rewrite** of the Add Property form, to protect
  the two e2e specs that assert against its current structure.
- **Capacity is a soft signal, not a hard block.** Adding a tenant beyond
  `unit_count` succeeds with a warning, not a rejection — a landlord's real
  arrangement shouldn't be blocked by a typo'd count.
- **Both landlords and agents** can create a building, matching `listings.js`'s
  existing role list and the reality that a multi-unit development for sale
  is a plausible agent listing, not just a rental.
- **Retrofitting already-separate listings into a building is out of scope
  for v1.** Grouping happens at creation time; noted as a known follow-up,
  not blocking this build.
- **Per-unit-type photos already work**, via the existing `listings.photos`/
  `cover_photo` columns — not a new decision, falls out of the additive model.
- **Card shows "From KES X"**; the full price breakdown per unit type is one
  tap away, in the building detail view.

## Build order — each slice independently testable

1. Schema only (`server/db.js`) — additive, all null by default.
   **Verify:** full existing suite passes unchanged.
2. `/api/properties` CRUD + ownership, no frontend wiring yet.
   **Verify:** new `tests/properties-crud.test.js`, following `listings.js`'s
   own test conventions for ownership 403s/404s.
3. Wire `property_id`/`unit_type`/`unit_count` into
   `POST`/`PUT /api/listings`, the `GET /api/listings` left join, and
   `GET /api/properties/:id`.
   **Verify:** extend listings tests; new test for the `unit_types[]` shape;
   confirm `tests/admin-listing-flags.test.js` still passes unchanged
   (same-agent reuse across unit types was already a non-flag case).
4. Admin review for `properties`.
5. Landlord dashboard wiring (`ldpLoadAll`, `ldpPopulateSelects`,
   `ldpRenderProperties`, `/overview`'s new `total_units`).
   **Verify:** a building with 2 unit-type listings and 3 tenants renders
   "3 of {unit_count} occupied" correctly; an untouched standalone listing
   still shows the plain boolean.
6. New "Add Property" building flow.
   **Verify:** `tests/e2e/three-qa-fixes.spec.js` and
   `tests/e2e/session-restore-resilience.spec.js` still pass against the
   untouched existing form.
7. Public search grid grouping + building detail view.
   **Verify:** `tests/e2e/save-property.spec.js` and
   `tests/no-unwired-backend-fakes.test.js` still pass against untouched
   standalone cards; new coverage for the grouped-building card.

Each slice gets committed to its own feature branch off `staging`, tested
(unit + browser suite, memory checked first per this project's standing
rule), and only merged to `staging` with explicit sign-off — same process
already used for every other change this session.

## Tools and skills this build actually uses

- **Knex migrations** in `server/db.js`'s existing idempotent-guard idiom.
- **Express route design**, new route files alongside the existing
  `listings.js`/`landlord.js` pattern.
- **Relational modeling** — the additive-FK decision over a destructive
  rewrite is the load-bearing design choice in this whole plan.
- **Plain JavaScript DOM work**, matching the frontend's existing hand-rolled,
  no-framework style.
- **The existing admin-approval pattern**, extended rather than reinvented.
- **Vitest** for route tests, **Playwright** for the end-to-end specs
  protecting today's behavior.
- **Explore and Plan subagents**, used in this planning pass specifically to
  verify real schema/behavior (e.g. `tenants.unit_label`, `tenants.monthly_rent`)
  rather than assume it, before committing to an architecture.

## Critical files

- `server/db.js` — schema
- `server/routes/listings.js`, `server/routes/landlord.js` — existing routes to extend
- `server/routes/properties.js`, `server/routes/admin/properties.js` — new
- `src/js/landlord.js` — landlord dashboard wiring
- `src/js/app.js`, `src/js/listings.js` — public card/grid/detail rendering
- `index.html` — new form flow + building detail modal

## Landlord private-save follow-up

The landlord dashboard now uses its single top-level **+ Add Property** action
to save building details privately (`properties.status = 'draft'`). The saved
property appears in My Properties as **Saved privately**, with a **List on
Platform** action. Choosing that action adds one or more unit-type listings
and submits the property for review; the parent property and each unit listing
remain subject to the existing admin-approval gate.

Draft properties and their associated listings are excluded from public
property/listing endpoints. Public building and unit detail endpoints require
both the property and at least one associated listing to be live. The agent,
host, and existing standalone-listing flows keep their prior behavior.

Admins review the parent building in the dashboard's **Buildings** queue and
review each unit type separately in **Listings**. The building queue shows
the owner's contact details, location, photos, description, and each unit
listing's current status so moderators can see the separate approval gates
before acting. A building approval alone never makes a unit listing public.

### Rejection reasons follow-up

The current building moderation action records the status change in the audit
log but does not collect or show a rejection reason to the owner. If rejection
reasons are added later, implement the full path together: validate and persist
the reason with the moderation decision, include it in the audit trail, notify
the owner, and show it in the landlord dashboard. A prompt or UI-only reason
would not be durable or visible to the person whose building was rejected.
