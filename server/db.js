import { parseAcres } from '../shared/plot-size.js';
import { ALL_ADMIN_PERMISSIONS } from '../shared/permissions.js';
import knex from 'knex';
import { normalizeSkills } from '../shared/service-skills.js';
import crypto from 'crypto';
import { DEFAULT_STAY_COMMISSION_RATE } from './commissionRates.js';
import { freePeriodEnd } from '../shared/plans.js';
import { nairobiDateString } from '../shared/stay-pricing.js';
import { CODE_HOLD_DAYS, cleanRentCode, releaseRentCodes } from './rentCodes.js';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL must be set for PostgreSQL');
}

const dbConfig = {
  client: 'pg',
  connection: DATABASE_URL,
  pool: { min: 2, max: 10 },
};

export const db = knex(dbConfig);

export async function initDB() {
  const has = t => db.schema.hasTable(t);

  if (!await has('users')) await db.schema.createTable('users', t => {
    t.increments('id'); t.string('name').notNullable();
    t.string('email').unique().notNullable(); t.string('phone');
    t.string('password_hash').notNullable(); t.string('role').defaultTo('buyer');
    t.string('provider').defaultTo('local'); // 'local' or 'google'
    t.boolean('verified').defaultTo(false); t.timestamps(true, true);
  });
  // Existing databases predate the provider column -- add it if missing.
  if (await has('users') && !await db.schema.hasColumn('users', 'provider')) {
    await db.schema.alterTable('users', t => { t.string('provider').defaultTo('local'); });
  }
  // Records when a user actually accepted the Terms of Service / Privacy
  // Policy, instead of just implying it in page text. Null for accounts
  // created before this was enforced -- this is a going-forward record, not
  // a retroactive claim about consent nobody actually gave.
  if (await has('users') && !await db.schema.hasColumn('users', 'terms_accepted_at')) {
    await db.schema.alterTable('users', t => { t.timestamp('terms_accepted_at'); });
  }
  // token_version enables real JWT revocation -- bumping it (e.g. on password
  // reset) invalidates every token issued before that point immediately,
  // rather than waiting out the full 7-day expiry.
  if (await has('users') && !await db.schema.hasColumn('users', 'token_version')) {
    await db.schema.alterTable('users', t => { t.integer('token_version').notNullable().defaultTo(0); });
  }
  // Admin-set suspension flag. Checked at login/Google sign-in (clear error
  // message for a fresh login attempt) and in requireAuth (kills an already-
  // active session immediately, the same way a token_version bump does).
  if (await has('users') && !await db.schema.hasColumn('users', 'suspended')) {
    await db.schema.alterTable('users', t => { t.boolean('suspended').notNullable().defaultTo(false); });
  }

  // What each admin may do (shared/permissions.js). No list, or an empty one,
  // means no access: the owner is the only one who can do everything. The one
  // time this column is added, every admin that already exists is given the
  // full list, so nothing they could do yesterday stops working today. Admins
  // made after that always get an explicit list from whoever invites them.
  if (await has('users') && !await db.schema.hasColumn('users', 'admin_permissions')) {
    await db.schema.alterTable('users', t => { t.jsonb('admin_permissions'); });
    await db('users').where({ role: 'admin' }).update({ admin_permissions: JSON.stringify(ALL_ADMIN_PERMISSIONS) });
  }

  // Profile photos (verified agents and providers only). avatar_blocked is set after
  // repeated admin removals; avatar_removed_count counts those removals.
  if (await has('users') && !await db.schema.hasColumn('users', 'avatar_url')) {
    await db.schema.alterTable('users', t => {
      t.string('avatar_url', 500); t.string('avatar_public_id', 255);
      t.boolean('avatar_blocked').notNullable().defaultTo(false);
      t.integer('avatar_removed_count').notNullable().defaultTo(0);
    });
  }
  if (!await has('avatar_reports')) await db.schema.createTable('avatar_reports', t => {
    t.increments('id');
    t.integer('owner_user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('reporter_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('reason', 200); t.string('status').notNullable().defaultTo('open'); // open | upheld | dismissed
    t.timestamps(true, true); t.timestamp('resolved_at').nullable();
  });
  if (!await has('avatar_events')) await db.schema.createTable('avatar_events', t => {
    t.increments('id');
    t.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('actor_id').nullable();
    t.string('action').notNullable(); // uploaded | removed_by_owner | removed_by_admin
    t.string('file_hash', 64); t.string('public_id', 255);
    t.timestamps(true, true);
  });

  if (!await has('listings')) await db.schema.createTable('listings', t => {
    t.increments('id'); t.string('slug').unique(); t.string('title').notNullable();
    t.string('type').notNullable(); t.string('property_type');
    t.string('county').notNullable(); t.string('town').notNullable(); t.string('area');
    t.decimal('price', 14, 2).notNullable(); t.string('price_unit').defaultTo('KES');
    t.integer('bedrooms'); t.integer('bathrooms'); t.string('size');
    t.text('description'); t.json('features').defaultTo('[]');
    t.json('photos').defaultTo('[]'); t.string('cover_photo');
    t.string('status').defaultTo('pending'); t.boolean('verified').defaultTo(false);
    t.string('verification_tier').defaultTo('none'); t.integer('agent_id');
    t.decimal('lat', 10, 7); t.decimal('lng', 10, 7); t.string('zoning');
    t.decimal('nightly_rate', 10, 2); t.decimal('cleaning_fee', 10, 2);
    t.integer('views').defaultTo(0); t.boolean('featured').defaultTo(false);
    t.timestamps(true, true);
  });

  // A property is a building that can hold several unit-type listings under
  // it (e.g. "Bedsitter" and "Single Room" at different prices in the same
  // apartment block) -- purely additive: listings.property_id below is
  // nullable, so every existing listing keeps behaving as one standalone
  // unit, unchanged. Owned and reviewed the same way a listing is (agent_id,
  // pending/live/rejected), since a building's own title/location/photos are
  // public-facing content the same way a listing's are.
  if (!await has('properties')) await db.schema.createTable('properties', t => {
    t.increments('id'); t.string('title').notNullable();
    t.string('county').notNullable(); t.string('town').notNullable(); t.string('area');
    t.text('description');
    t.json('photos').defaultTo('[]'); t.string('cover_photo');
    t.decimal('lat', 10, 7); t.decimal('lng', 10, 7);
    t.string('status').defaultTo('pending'); t.integer('agent_id');
    t.timestamps(true, true);
  });

  if (!await has('agents')) await db.schema.createTable('agents', t => {
    t.increments('id'); t.integer('user_id'); t.string('license_number');
    t.string('agency_name'); t.string('location'); t.decimal('rating', 3, 1).defaultTo(0);
    t.integer('total_sales').defaultTo(0); t.integer('years_experience').defaultTo(0);
    t.json('specialties').defaultTo('[]'); t.text('bio'); t.boolean('verified').defaultTo(false);
    t.timestamps(true, true);
  });

  if (!await has('bookings')) await db.schema.createTable('bookings', t => {
    t.increments('id'); t.string('reference').unique().notNullable();
    t.integer('user_id'); t.integer('listing_id'); t.string('type').notNullable();
    t.string('status').defaultTo('pending'); t.date('check_in'); t.date('check_out');
    t.integer('guests'); t.decimal('total_amount', 14, 2);
    t.string('payment_status').defaultTo('unpaid'); t.string('mpesa_ref');
    t.text('notes'); t.timestamps(true, true);
  });

  // A rent booking's "Due Now" is a deposit (landlord-set, or a 2x-rent
  // estimate for listings that haven't set one) plus an agency fee that only
  // applies when the listing's owner is a real agent -- both re-derived and
  // frozen here at booking-creation time (server/routes/bookings.js), never
  // trusted from the client, so the ledger split at payment time doesn't need
  // to re-fetch the listing and risk drifting from what was actually charged.
  if (await has('bookings') && !await db.schema.hasColumn('bookings', 'deposit_amount')) {
    await db.schema.alterTable('bookings', t => {
      t.decimal('deposit_amount', 14, 2);
      t.decimal('agency_fee_amount', 14, 2);
    });
  }

  // A stay booking's price, frozen when the booking is made
  // (shared/stay-pricing.js): the stay price, OMARI's guest service fee and
  // host commission with the rates they were worked out at, and, when the
  // host lets guests book with a deposit, the part paid up front and the
  // balance due at check-in. The ledger splits each payment from these stored
  // figures rather than re-deriving them, so a later rate change can never
  // alter what a guest was charged or what a host was told they'd earn.
  // All null on bookings made before this existed; those keep the old split
  // in server/routes/mpesa.js. upfront_amount is deliberately not
  // deposit_amount: that column already means a rent booking's security
  // deposit, a different thing that is only part of what a renter pays.
  if (await has('bookings') && !await db.schema.hasColumn('bookings', 'subtotal_amount')) {
    await db.schema.alterTable('bookings', t => {
      t.decimal('subtotal_amount', 14, 2);
      t.decimal('service_fee_amount', 14, 2);
      t.decimal('service_fee_rate', 5, 3);
      t.decimal('commission_amount', 14, 2);
      t.decimal('commission_rate', 5, 3);
      t.integer('deposit_percent');
      t.decimal('upfront_amount', 14, 2);
      t.decimal('balance_amount', 14, 2);
      // none: nothing left after the deposit (paid in full up front)
      // due: owed, payable in the app or to the host at check-in
      // paid: paid in the app, through OMARI
      // paid_to_host: paid to the host directly; the host marked it received
      t.string('balance_status', 16);
      t.timestamp('balance_paid_at');
      t.string('balance_mpesa_ref');
      t.integer('balance_marked_by');
    });
  }

  // Cancellation (shared/stay-cancellation.js): who ended the booking, what is
  // owed back, and what the host kept. hold_expires_at is when an unpaid stay
  // gives its dates up; unpaid stays from before this existed get a day, so
  // nothing disappears the moment this goes live.
  if (await has('bookings') && !await db.schema.hasColumn('bookings', 'cancelled_by')) {
    await db.schema.alterTable('bookings', t => {
      t.timestamp('hold_expires_at');
      t.string('cancelled_by', 16); // guest | host | admin | expired
      t.timestamp('cancelled_at');
      t.string('cancel_reason', 500);
      t.decimal('refund_amount', 14, 2);
      t.decimal('cancellation_host_amount', 14, 2);
      t.timestamp('completed_at');
    });
    await db.raw(`UPDATE bookings SET hold_expires_at = now() + interval '24 hours'
      WHERE type = 'stay' AND status = 'pending' AND payment_status = 'unpaid'`);
  }

  // What seasonal deals took off a stay (shared/stay-pricing.js), frozen on
  // the booking with the deals' names, so the guest's receipt and the host's
  // bookings list can say where the discount came from even after the deal
  // itself is edited or deleted. subtotal_amount is already the discounted
  // stay price; this is the saving on top of it.
  if (await has('bookings') && !await db.schema.hasColumn('bookings', 'discount_amount')) {
    await db.schema.alterTable('bookings', t => {
      t.decimal('discount_amount', 14, 2);
      t.string('deal_summary', 200);
    });
  }

  // WI-15: POST /api/bookings had no check at all for an existing/overlapping
  // 'stay' booking on the same listing -- proven live, 10/10 concurrent
  // trials both succeeded and created duplicate bookings for identical dates.
  // An app-level "check then insert" would still race (two requests can both
  // pass the check before either commits, the exact scenario just proven) --
  // only a real DB-level constraint closes that gap, since Postgres enforces
  // it atomically as part of the insert itself, not as a separate query the
  // app has to remember to run first. Scoped to type='stay' only: that's the
  // only booking type with real, always-populated check_in/check_out dates
  // (rent/land/buy bookings don't collect a date range in this schema at
  // all, so "overlapping dates" isn't a meaningful check for them -- a rental
  // unit being double-let is a listing-availability problem, not a date-
  // range problem, and is out of scope here). Cancelled bookings are excluded
  // so cancelling one always frees the dates for a new booking.
  if (await has('bookings')) {
    await db.raw('CREATE EXTENSION IF NOT EXISTS btree_gist');
    const hasConstraint = await db.raw(`
      SELECT 1 FROM pg_constraint WHERE conname = 'bookings_no_overlapping_stay_dates'
    `);
    if (hasConstraint.rows.length === 0) {
      await db.raw(`
        ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlapping_stay_dates
        EXCLUDE USING gist (
          listing_id WITH =,
          daterange(check_in, check_out, '[)') WITH &&
        )
        WHERE (type = 'stay' AND status != 'cancelled')
      `);
    }
  }

  // Landlord-set per listing -- previously hardcoded to 2x monthly rent for
  // every rental with no way to override it. Null means "not set yet"; the
  // booking flow falls back to that same 2x estimate for such listings.
  if (await has('listings') && !await db.schema.hasColumn('listings', 'deposit_amount')) {
    await db.schema.alterTable('listings', t => { t.decimal('deposit_amount', 14, 2); });
  }

  // Groups this listing under a properties row as one of its unit types (see
  // the properties table above) -- all three null/default means "standalone
  // listing," exactly today's behaviour. unit_type is this listing's own
  // label ("Bedsitter", "Single Room"), distinct from tenants.unit_label
  // below, which names one physical instance of that type. unit_count is how
  // many physical units of this type exist; occupancy is derived by counting
  // active tenants against it, not stored directly.
  if (await has('listings') && !await db.schema.hasColumn('listings', 'property_id')) {
    await db.schema.alterTable('listings', t => {
      t.integer('property_id'); t.string('unit_type'); t.integer('unit_count');
    });
  }

  // Lets a for-sale listing be marked as off-plan / pre-construction -- the
  // Properties page's "Listing Source" filter used to offer this as a choice
  // with nothing behind it (no column, nothing on the creation form ever set
  // it), so it could never match a real listing.
  if (await has('listings') && !await db.schema.hasColumn('listings', 'off_plan')) {
    await db.schema.alterTable('listings', t => { t.boolean('off_plan').notNullable().defaultTo(false); });
  }

  // Browse Stays' mood pills (Beachfront/Safari/Mountain/City/Lakeside) used
  // to be purely decorative -- no column backed them. Derived automatically
  // from county at creation time (server/stayVibe.js), never host-picked.
  // When an agent or host takes a listing off the public site, remember what
  // it was (live or pending review) so relisting puts it back where it was
  // rather than through review again (server/routes/listings.js).
  if (await has('listings') && !await db.schema.hasColumn('listings', 'unlisted_from')) {
    await db.schema.alterTable('listings', t => { t.string('unlisted_from'); });
  }
  if (await has('listings') && !await db.schema.hasColumn('listings', 'stay_vibe')) {
    await db.schema.alterTable('listings', t => { t.string('stay_vibe'); });
  }

  // A host's bookable extras (Sawela Resort's Spa, Go-Karting, a Conference
  // Room) -- deliberately a separate table from provider_services below, not
  // a repurposing of it: provider_services is an independent service
  // business's own catalog (a cleaning company's "Deep Clean" item), with
  // visibility driven entirely by the provider's own skills tags. Facilities
  // instead belong to a listing or its parent property, same ownership model
  // as the listing/property itself, and must never be reachable through a
  // service-category search the way a provider's whole catalog is -- that
  // exact mixing (a Conference Room surfacing under Pest Control because it
  // shared a provider row with real pest-control items) was the bug this
  // table exists to make structurally impossible. Exactly one of
  // property_id/listing_id is ever set: property-level when the listing has
  // one (shared across every room type under that property, matching how
  // listings.property_id already groups unit types), listing-level for a
  // standalone stay with no parent property.
  if (!await has('listing_facilities')) await db.schema.createTable('listing_facilities', t => {
    t.increments('id');
    t.integer('property_id');
    t.integer('listing_id');
    t.string('name').notNullable();
    t.text('description');
    t.decimal('price', 10, 2).notNullable();
    t.string('rate_unit').defaultTo('per_booking'); // per_booking, per_night, per_guest, per_session
    t.json('photos').defaultTo('[]'); t.string('cover_photo');
    // No admin review queue -- a facility belongs to an already-verified
    // property/listing the host already owns, so this is host-managed
    // directly (live/hidden toggle only), unlike provider_services'
    // pending/live/rejected moderation queue for an independent business.
    t.string('status').defaultTo('live'); // live, hidden
    t.timestamps(true, true);
  });

  // Defense in depth behind server/routes/facilities.js's own allowlist
  // checks (OMARI REVIEWER finding, High: rate_unit reached the public
  // booking page's innerHTML unescaped, so an unchecked value here was a
  // real stored-XSS vector, not just a data-quality one). The route is the
  // actual fix; this just means a future write path can't reintroduce the
  // hole by skipping that check. Added as a separate, unconditional step
  // (not inside the createTable block above) the same way
  // bookings_no_overlapping_stay_dates is below -- that block only runs for
  // a brand-new table, so a constraint added there would never reach a
  // database where listing_facilities already exists, like this session's
  // own local/test databases already do.
  if (await has('listing_facilities')) {
    const existing = await db.raw(`
      SELECT conname FROM pg_constraint
      WHERE conname IN ('listing_facilities_rate_unit_check', 'listing_facilities_status_check', 'listing_facilities_price_nonnegative_check')
    `);
    const existingNames = new Set(existing.rows.map(r => r.conname));
    if (!existingNames.has('listing_facilities_rate_unit_check')) {
      await db.raw(`ALTER TABLE listing_facilities ADD CONSTRAINT listing_facilities_rate_unit_check CHECK (rate_unit IN ('per_booking','per_night','per_guest','per_session'))`);
    }
    if (!existingNames.has('listing_facilities_status_check')) {
      await db.raw(`ALTER TABLE listing_facilities ADD CONSTRAINT listing_facilities_status_check CHECK (status IN ('live','hidden'))`);
    }
    if (!existingNames.has('listing_facilities_price_nonnegative_check')) {
      await db.raw(`ALTER TABLE listing_facilities ADD CONSTRAINT listing_facilities_price_nonnegative_check CHECK (price >= 0)`);
    }
  }

  // Snapshots the facilities picked at booking time -- name/price frozen the
  // same "never trust/re-derive live" way deposit_amount/agency_fee_amount
  // above already are, so a later price change to the facility (or its
  // deletion) never retroactively alters what a past booking actually owes.
  if (!await has('booking_facilities')) await db.schema.createTable('booking_facilities', t => {
    t.increments('id');
    t.integer('booking_id').notNullable();
    t.integer('facility_id').notNullable();
    t.string('name').notNullable();
    t.decimal('price', 10, 2).notNullable();
    t.integer('quantity').defaultTo(1);
    t.timestamps(true, true);
  });

  if (!await has('saved_properties')) await db.schema.createTable('saved_properties', t => {
    t.increments('id'); t.integer('user_id').notNullable(); t.integer('listing_id').notNullable();
    t.unique(['user_id', 'listing_id']); t.timestamps(true, true);
  });

  if (!await has('recently_viewed')) await db.schema.createTable('recently_viewed', t => {
    t.increments('id'); t.integer('user_id').notNullable(); t.integer('listing_id').notNullable();
    t.timestamp('viewed_at').defaultTo(db.fn.now()); t.unique(['user_id', 'listing_id']); t.timestamps(true, true);
  });

  if (!await has('alerts')) await db.schema.createTable('alerts', t => {
    t.increments('id'); t.integer('user_id'); t.string('name').notNullable();
    t.string('transaction_type'); t.decimal('min_price', 14, 2);
    t.decimal('max_price', 14, 2); t.integer('min_bedrooms'); t.string('location');
    t.json('notify_via').defaultTo('["email"]'); t.boolean('active').defaultTo(true);
    t.timestamps(true, true);
  });

  // Existing databases predate property_type/paused -- add them if missing.
  if (await has('alerts') && !await db.schema.hasColumn('alerts', 'property_type')) {
    await db.schema.alterTable('alerts', t => { t.string('property_type'); });
  }
  if (await has('alerts') && !await db.schema.hasColumn('alerts', 'paused')) {
    await db.schema.alterTable('alerts', t => { t.boolean('paused').defaultTo(false); });
  }

  if (!await has('enquiries')) await db.schema.createTable('enquiries', t => {
    t.increments('id'); t.integer('listing_id'); t.integer('user_id');
    t.string('name').notNullable(); t.string('email'); t.string('phone').notNullable();
    t.text('message'); t.string('status').defaultTo('new'); t.timestamps(true, true);
  });

  if (!await has('requests')) await db.schema.createTable('requests', t => {
    t.increments('id');
    t.integer('user_id').notNullable();
    t.integer('claimed_by_agent_id');
    t.timestamp('claimed_at');
    t.string('req_type').notNullable();
    t.string('property_type');
    t.integer('min_bedrooms');
    t.decimal('budget_min', 14, 2);
    t.decimal('budget_max', 14, 2);
    t.string('location');
    t.text('features');
    t.string('contact_name').notNullable();
    t.string('contact_phone').notNullable();
    t.text('notes');
    t.string('status').defaultTo('open');
    t.timestamps(true, true);
  });
  if (await has('requests') && !await db.schema.hasColumn('requests', 'claimed_by_agent_id')) {
    await db.schema.alterTable('requests', t => { t.integer('claimed_by_agent_id'); });
  }
  if (await has('requests') && !await db.schema.hasColumn('requests', 'claimed_at')) {
    await db.schema.alterTable('requests', t => { t.timestamp('claimed_at'); });
  }
  // What a request asks for beyond type, bedrooms, budget and county -- the
  // town, land use, stay category and the rest, by kind of request
  // (shared/request-options.js).
  if (await has('requests') && !await db.schema.hasColumn('requests', 'details')) {
    await db.schema.alterTable('requests', t => { t.json('details'); });
  }

  // Audit trail for POST/DELETE /api/requests/:id/claim -- also what the
  // per-agent claim-rate limit counts against. Found necessary after a
  // review showed an unverified "agent" account (the role is
  // self-selectable at signup) could claim a request to read the
  // requester's phone number, release it, and repeat for every open
  // request with nothing to stop or even notice the pattern.
  if (!await has('request_claim_events')) await db.schema.createTable('request_claim_events', t => {
    t.increments('id');
    t.integer('request_id').notNullable();
    t.integer('agent_id').notNullable();
    t.string('action').notNullable(); // 'claim' | 'release'
    t.timestamps(true, true);
    t.index(['agent_id', 'created_at']);
  });

  if (!await has('messages')) await db.schema.createTable('messages', t => {
    t.increments('id'); t.integer('sender_id'); t.integer('recipient_id');
    t.integer('listing_id'); t.integer('provider_id'); t.integer('request_id'); t.text('body').notNullable();
    t.boolean('read').defaultTo(false); t.timestamps(true, true);
  });
  if (await has('messages') && !await db.schema.hasColumn('messages', 'provider_id')) {
    await db.schema.alterTable('messages', t => { t.integer('provider_id'); });
  }
  if (await has('messages') && !await db.schema.hasColumn('messages', 'request_id')) {
    await db.schema.alterTable('messages', t => { t.integer('request_id'); });
  }

  if (!await has('property_enquiries')) await db.schema.createTable('property_enquiries', t => {
    t.increments('id');
    t.integer('listing_id').notNullable().references('id').inTable('listings').onDelete('CASCADE');
    t.integer('sender_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('recipient_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('message_id').notNullable().references('id').inTable('messages').onDelete('CASCADE');
    t.text('message');
    t.string('phone', 40);
    t.date('move_in_date');
    t.integer('lease_duration_months');
    t.timestamps(true, true);
  });

  if (!await has('maintenance')) await db.schema.createTable('maintenance', t => {
    t.increments('id'); t.integer('listing_id'); t.integer('tenant_id');
    t.integer('landlord_id'); t.string('title').notNullable(); t.text('description');
    t.string('priority').defaultTo('medium'); t.string('status').defaultTo('new');
    t.string('assigned_to'); t.decimal('cost', 10, 2); t.timestamps(true, true);
  });
  // WI-9: a real link to the verified provider directory (service_providers),
  // plain reference with no FK constraint -- same convention as
  // stays_listings.listing_id elsewhere in this file. assigned_to (the loose
  // string column above) is left exactly as it was: it was never actually
  // settable through any UI (confirmed before adding this), so nothing reads
  // or writes it today, but removing a column nothing currently depends on
  // breaking isn't this change's job.
  if (await has('maintenance') && !await db.schema.hasColumn('maintenance', 'provider_id')) {
    await db.schema.alterTable('maintenance', t => {
      t.integer('provider_id');
    });
  }

  if (!await has('mpesa_transactions')) await db.schema.createTable('mpesa_transactions', t => {
    t.increments('id'); t.string('checkout_request_id').unique();
    t.string('merchant_request_id'); t.string('phone').notNullable();
    t.decimal('amount', 10, 2).notNullable(); t.string('description');
    t.integer('booking_id'); t.string('status').defaultTo('pending');
    t.string('mpesa_receipt'); t.json('raw_callback'); t.timestamps(true, true);
  });

  // Widen mpesa_transactions so the one collection-audit table can also back
  // service_bookings/rent_payments STK flows, not just bookings. Legacy rows
  // (source_table null) imply 'bookings' via the existing booking_id column,
  // which is kept for backward compatibility rather than migrated away.
  if (await has('mpesa_transactions') && !await db.schema.hasColumn('mpesa_transactions', 'source_table')) {
    await db.schema.alterTable('mpesa_transactions', t => {
      t.string('source_table');
      t.integer('source_id');
    });
  }

  // Which provider (Safaricom's Daraja or KCB Buni) sent each prompt, so a result
  // message is only ever accepted by the provider that owns the payment.
  if (await has('mpesa_transactions') && !await db.schema.hasColumn('mpesa_transactions', 'provider')) {
    await db.schema.alterTable('mpesa_transactions', t => {
      t.string('provider').notNullable().defaultTo('daraja');
    });
  }

  // Notices a bank sends about money arriving in a landlord's own account.
  // Recorded only, for now (routes/jenga-ipn.js).
  if (!await has('bank_notices')) await db.schema.createTable('bank_notices', t => {
    t.increments('id'); t.string('source').notNullable();
    t.boolean('accepted').notNullable(); t.string('auth_scheme'); t.string('content_type');
    t.text('body'); t.timestamps(true, true);
  });

  // NOTE: the service_providers location-tracking columns used to be added
  // here. They now live in initExtendedDB(), immediately after the table is
  // created -- see the comment there (H3).

  // Records who did what in the admin dashboard -- e.g. "which admin approved
  // this listing" was previously unanswerable even though req.user.id was
  // available at every call site, it just never got written down anywhere.
  if (!await has('admin_audit_log')) await db.schema.createTable('admin_audit_log', t => {
    t.increments('id'); t.integer('admin_id').notNullable();
    t.string('action').notNullable(); t.string('target_type').notNullable();
    t.integer('target_id'); t.json('details'); t.timestamps(true, true);
  });

  // Real, per-user in-app notifications -- replaces a frontend-only mock
  // array that showed the same fictional content to every user regardless
  // of role. `link` is a page id (e.g. 'messages', 'bookings') the client
  // already knows how to navigate to via SP(), matching the mock's own
  // per-notification action shape rather than inventing a new routing
  // scheme just for this.
  if (!await has('notifications')) await db.schema.createTable('notifications', t => {
    t.increments('id'); t.integer('user_id').notNullable();
    t.string('type').notNullable(); t.text('text').notNullable();
    t.string('link'); t.boolean('read').defaultTo(false);
    t.timestamps(true, true);
    t.index(['user_id', 'read']);
  });

  // Whether someone agreed to OMARI news by email, and to messages on
  // WhatsApp. Off until they say yes (the Privacy Policy's promise);
  // news_choice_at is when they last chose.
  if (!await db.schema.hasColumn('users', 'news_email')) {
    await db.schema.alterTable('users', t => {
      t.boolean('news_email').notNullable().defaultTo(false);
      t.boolean('news_whatsapp').notNullable().defaultTo(false);
      t.timestamp('news_choice_at');
    });
  }
  // Messages an admin sends to many users, and one row per person and channel
  // (server/broadcasts.js). status: sending | done | stopped, and for a
  // delivery pending | sending | sent | logged | failed | skipped | cancelled.
  if (!await has('admin_broadcasts')) await db.schema.createTable('admin_broadcasts', t => {
    t.increments('id'); t.integer('admin_id').notNullable();
    t.string('kind', 16).notNullable(); t.string('title', 100).notNullable(); t.text('body').notNullable();
    t.jsonb('channels').notNullable(); t.jsonb('roles').notNullable();
    t.string('status', 16).notNullable().defaultTo('sending');
    t.string('request_key', 64).notNullable().unique();
    t.timestamp('email_paused_until'); t.timestamp('whatsapp_paused_until');
    t.timestamp('finished_at'); t.timestamps(true, true);
  });
  if (!await has('admin_broadcast_deliveries')) await db.schema.createTable('admin_broadcast_deliveries', t => {
    t.increments('id');
    t.integer('broadcast_id').notNullable().references('id').inTable('admin_broadcasts').onDelete('CASCADE');
    t.integer('user_id').notNullable(); t.string('channel', 16).notNullable();
    t.string('status', 16).notNullable().defaultTo('pending');
    t.integer('tries').notNullable().defaultTo(0); t.string('error', 200);
    t.timestamps(true, true);
    t.unique(['broadcast_id', 'user_id', 'channel']);
    t.index(['channel', 'status', 'updated_at']);
  });

  // One row per subscribed browser/device (a user can have several) -- the
  // three fields the Push API's PushSubscription object always carries.
  // notifyUser() (server/notify.js) sends a real push to every row here for
  // that user alongside creating the in-app notification, so this table is
  // what makes push notifications "just work" for every event that already
  // creates one, not a separate, parallel preference system.
  if (!await has('push_subscriptions')) await db.schema.createTable('push_subscriptions', t => {
    t.increments('id'); t.integer('user_id').notNullable();
    t.string('endpoint').notNullable().unique();
    t.string('p256dh').notNullable(); t.string('auth').notNullable();
    t.timestamps(true, true);
    t.index(['user_id']);
  });

  // ── Ops dashboard (internal project/task tracker, not customer-facing) ──
  // Modeled after an isometric "bot crossing"-style board: a zone is a real
  // OMARI module (Properties, Payments, Agents, Marketplace, Stays,
  // Services), a work_item is a task/bug/feature moving through it, and
  // work_item_events is the append-only trail that turns "current status"
  // into an actual timeline ("Working, just now") -- without it you can
  // only ever see where a thing stands, never how it got there. Lives in
  // initDB() rather than initExtendedDB() because it's core infrastructure
  // for running the project itself, not part of the CRM/Marketplace/Stays
  // product surface that function is scoped to.
  if (!await has('zones')) await db.schema.createTable('zones', t => {
    t.increments('id');
    t.string('name').notNullable();
    t.string('slug').notNullable().unique(); // e.g. 'properties', 'payments' -- stable key, safe to reference from external_ref/UI without depending on display name
    t.timestamps(true, true);
  });

  if (!await has('work_items')) await db.schema.createTable('work_items', t => {
    t.increments('id');
    t.integer('zone_id').notNullable().references('id').inTable('zones');
    t.string('title').notNullable();
    t.string('status').notNullable().defaultTo('backlog'); // backlog | in_progress | blocked | done
    t.string('kind').notNullable().defaultTo('feature'); // feature | bug | chore
    t.string('owner'); // users.id as a string, or a free-text agent tag (e.g. 'claude') -- deliberately not a users FK since agent-driven work has no user row
    t.timestamp('started_at');
    t.timestamp('completed_at');
    t.string('source'); // how it was created: 'manual' | 'git' | 'claude', etc.
    t.string('external_ref'); // commit SHA, PR URL, or Claude session id -- the audit trail back to the actual work
    t.timestamps(true, true);
    t.index(['zone_id', 'status']);
  });

  // Append-only: never updated or deleted after insert, so it can be trusted
  // as a real history even if work_items.status is later edited by hand.
  if (!await has('work_item_events')) await db.schema.createTable('work_item_events', t => {
    t.increments('id');
    t.integer('work_item_id').notNullable().references('id').inTable('work_items');
    t.string('type').notNullable(); // status_change | comment | commit
    t.jsonb('payload'); // shape depends on type, e.g. {from,to} for status_change
    t.timestamp('created_at').defaultTo(db.fn.now());
    t.index(['work_item_id']);
  });

  // Seed the real OMARI modules exactly once, idempotently -- these are
  // fixed categories, not user-creatable, so there's no admin UI for adding
  // a zone; add another row here if OMARI grows a new module.
  const opsZones = [
    ['Properties', 'properties'], ['Payments', 'payments'], ['Agents', 'agents'],
    ['Marketplace', 'marketplace'], ['Stays', 'stays'], ['Services', 'services'],
    // Internal tooling/infrastructure work -- the admin dashboard, the ops
    // board itself, dev tooling -- doesn't belong to any single product
    // surface above. Without this, that work had nowhere accurate to file
    // against and would get mistagged under whichever product zone happened
    // to be convenient.
    ['Platform', 'platform'],
  ];
  for (const [name, slug] of opsZones) {
    if (!await db('zones').where({ slug }).first()) await db('zones').insert({ name, slug });
  }

  console.log('✅ Database ready:', process.env.DATABASE_URL?.split('@')[1]);
}

// ── Extended schema migrations for Agent CRM, Services Marketplace & Stays ──

export async function initExtendedDB() {
  const has = t => db.schema.hasTable(t);

  // Agent CRM: leads pipeline
  if (!await has('leads')) await db.schema.createTable('leads', t => {
    t.increments('id');
    t.integer('agent_id').notNullable();
    t.string('name').notNullable();
    t.string('phone').notNullable();
    t.string('email');
    t.string('source').defaultTo('direct'); // whatsapp, referral, listing, social
    t.string('stage').defaultTo('new_inquiry'); // new_inquiry, qualified, viewing_booked, viewed, offer_made, closed, lost
    t.string('property_type'); // apartment, villa, land, house
    t.string('preferred_location');
    t.decimal('budget_min', 14, 2);
    t.decimal('budget_max', 14, 2);
    t.text('notes');
    t.integer('matched_listing_id');
    t.boolean('archived').defaultTo(false);
    t.timestamps(true, true);
  });

  // Client preferences (auto-built from interactions)
  if (!await has('client_preferences')) await db.schema.createTable('client_preferences', t => {
    t.increments('id');
    t.integer('user_id').unique();
    t.json('preferred_locations').defaultTo('[]');
    t.json('property_types').defaultTo('[]');
    t.string('timeline'); // browsing, 1_month, 3_months, 6_months
    t.decimal('budget_min', 14, 2);
    t.decimal('budget_max', 14, 2);
    t.json('must_haves').defaultTo('[]'); // parking, borehole, gated, near_sgr
    t.integer('min_beds');
    t.timestamps(true, true);
  });

  // Viewing scheduler
  if (!await has('viewings')) await db.schema.createTable('viewings', t => {
    t.increments('id');
    t.integer('lead_id');
    t.integer('listing_id');
    t.integer('agent_id');
    t.datetime('scheduled_at');
    t.string('status').defaultTo('pending');
    t.boolean('deposit_paid').defaultTo(false);
    t.decimal('deposit_amount', 10, 2).defaultTo(500);
    t.string('deposit_mpesa_ref');
    t.text('feedback');
    t.timestamps(true, true);
  });

  // Commission tracking
  if (!await has('commissions')) await db.schema.createTable('commissions', t => {
    t.increments('id');
    t.integer('agent_id').notNullable();
    t.integer('listing_id');
    t.integer('lead_id');
    t.string('deal_type').defaultTo('sale'); // sale, rental, stay_cohost
    t.decimal('property_price', 14, 2);
    t.decimal('commission_rate', 5, 3); // e.g. 0.025 = 2.5%
    t.decimal('commission_amount', 14, 2);
    t.string('status').defaultTo('pending'); // pending, verified, rejected
    t.date('expected_date');
    t.date('paid_date');
    t.string('mpesa_ref');
    t.text('notes');
    t.timestamps(true, true);
  });
  // Added once admin verification (PATCH /api/admin/commissions/:id/status)
  // replaced the old agent self-service "mark paid" -- a rejected submission
  // needs somewhere to record why, same as agent_licences/listing_verifications.
  if (await has('commissions') && !await db.schema.hasColumn('commissions', 'rejection_reason')) {
    await db.schema.alterTable('commissions', t => { t.text('rejection_reason'); });
  }

  // EARB licence tracking
  if (!await has('agent_licences')) await db.schema.createTable('agent_licences', t => {
    t.increments('id');
    t.integer('agent_id').unique();
    t.string('earb_number');
    t.date('issue_date');
    t.date('expiry_date');
    t.string('status').defaultTo('pending'); // verified, pending, rejected, expired
    t.text('rejection_reason');
    t.timestamps(true, true);
  });
  // An agent's identity document (national ID or passport), required before
  // they can list (server/agentIdentity.js). One submission per agent; a new
  // upload replaces the files and goes back to waiting for review. files is a
  // JSON list of { filename, file_path, file_size, mime } stored privately
  // under data/uploads/identity (server/identityDocs.js), never served publicly.
  if (!await has('agent_id_documents')) await db.schema.createTable('agent_id_documents', t => {
    t.increments('id');
    t.integer('user_id').notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
    t.string('document_type').notNullable(); // national_id, passport
    t.text('files').notNullable();
    t.string('status').notNullable().defaultTo('pending'); // pending, verified, rejected
    t.text('rejection_reason');
    t.integer('reviewed_by');
    t.timestamp('reviewed_at');
    t.timestamps(true, true);
  });
  // Existing databases predate the rejection_reason column -- add it if missing.
  if (await has('agent_licences') && !await db.schema.hasColumn('agent_licences', 'rejection_reason')) {
    await db.schema.alterTable('agent_licences', t => { t.text('rejection_reason'); });
  }
  // Stamped when an admin has actually looked the agent up on EARB's own public
  // directory (members.estateagentsboard.or.ke) -- the real source of truth a
  // typed-in licence number and dates can't provide on their own. Approval
  // requires this to be set first (see PATCH .../status), so the "Verified
  // Agent" badge means someone actually checked, not just that a plausible
  // number was typed in.
  if (await has('agent_licences') && !await db.schema.hasColumn('agent_licences', 'earb_checked_at')) {
    await db.schema.alterTable('agent_licences', t => { t.timestamp('earb_checked_at'); });
  }

  // Featured agents (shared/featuring.js): an agent's card is featured only
  // with a verified EARB licence, unless an admin approves it. One row here
  // per agent an admin has approved; withdrawing deletes it.
  if (!await has('featuring_overrides')) await db.schema.createTable('featuring_overrides', t => {
    t.increments('id');
    t.integer('user_id').notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
    t.integer('granted_by');
    t.timestamps(true, true);
  });

  // Listing ownership verification (title deed / lease agreement review) --
  // mirrors agent_licences's shape/vocabulary. One active submission per
  // listing (unique listing_id); a resubmission overwrites it, matching how
  // agent_licences has one row per agent rather than a submission history.
  if (!await has('listing_verifications')) await db.schema.createTable('listing_verifications', t => {
    t.increments('id');
    t.integer('listing_id').unique().notNullable();
    t.integer('submitted_by').notNullable();
    t.string('document_type').defaultTo('title_deed'); // title_deed, lease_agreement, other
    t.string('filename').notNullable();
    t.string('file_path').notNullable();
    t.integer('file_size');
    t.string('status').defaultTo('pending'); // pending, verified, rejected
    t.text('rejection_reason');
    t.integer('reviewed_by');
    t.timestamp('reviewed_at');
    t.timestamps(true, true);
  });

  // Services marketplace: worker/provider profiles
  if (!await has('service_providers')) await db.schema.createTable('service_providers', t => {
    t.increments('id');
    t.integer('user_id');
    t.string('name').notNullable();
    t.string('phone').notNullable();
    t.json('skills').defaultTo('[]'); // plumbing, electrical, cleaning, carpentry, painting, landscaping
    t.string('location'); // Kilimani, Westlands etc
    t.decimal('rating', 3, 1).defaultTo(0);
    t.integer('jobs_completed').defaultTo(0);
    t.boolean('verified').defaultTo(false);
    t.boolean('top_pro').defaultTo(false);
    t.string('subscription_tier').defaultTo('free'); // free, pro
    t.decimal('hourly_rate', 10, 2);
    t.text('bio');
    t.boolean('available').defaultTo(true);
    t.timestamps(true, true);
  });

  // Live GPS position for the Uber-style provider tracking map -- a provider
  // shares these while a job is in progress so the customer's map can render
  // a moving marker and a real ETA; not a permanent address, just their most
  // recent reported position.
  //
  // H3 (backend architecture audit): this guarded ALTER used to sit in
  // initDB(), which server/index.js runs BEFORE initExtendedDB(). On a fresh
  // database service_providers did not exist yet at that point, so the
  // hasTable() guard was false, the ALTER was skipped, and the createTable
  // above then made the table without these three columns -- permanently,
  // since the guard never fires again on a later boot either. Provider
  // location tracking was therefore dead on arrival in every NEW environment
  // (staging, a DB rebuild, CI, a fresh clone), while production kept working
  // purely because its table predates the ALTER and got the columns once.
  //
  // Kept as an ALTER immediately after the createTable, rather than folded
  // into it, so there is exactly ONE definition of these columns serving both
  // cases: a fresh database (create, then alter) and an existing one (guard
  // passes, alter applies). Two definitions could silently drift apart.
  if (await has('service_providers') && !await db.schema.hasColumn('service_providers', 'current_lat')) {
    await db.schema.alterTable('service_providers', t => {
      t.decimal('current_lat', 10, 7);
      t.decimal('current_lng', 10, 7);
      t.timestamp('last_location_update');
    });
  }

  // Which job that position was shared for (server/jobPosition.js). Positions
  // saved before this column can't be tied to a job, so they are erased; a job
  // in progress sends a new one within seconds.
  if (await has('service_providers') && !await db.schema.hasColumn('service_providers', 'location_booking_id')) {
    await db.schema.alterTable('service_providers', t => { t.integer('location_booking_id'); });
    await db('service_providers').whereNotNull('current_lat')
      .update({ current_lat: null, current_lng: null, last_location_update: null });
  }

  // Where the provider works from and how far they travel, for "near me"
  // searches (shared/near-me.js). Not the live job position above, and never
  // sent to customers. The position is rounded to about 1 km before saving.
  if (await has('service_providers') && !await db.schema.hasColumn('service_providers', 'base_lat')) {
    await db.schema.alterTable('service_providers', t => {
      t.string('base_area', 80);
      t.decimal('base_lat', 10, 7);
      t.decimal('base_lng', 10, 7);
      t.integer('service_radius_km').notNullable().defaultTo(10);
    });
  }

  // A provider's optional starting price, in the unit they really charge in
  // (per visit, per job, per hour or per day). Replaces hourly_rate as the
  // figure shown to customers: most jobs are quoted after the provider sees
  // them, so a flat hourly rate described a price structure that did not
  // exist. hourly_rate stays in the table for old rows and old clients but
  // nothing displays it any more. The backfill runs exactly once, in the same
  // guarded block that adds the columns, so every existing hourly rate carries
  // over as a per-hour starting price and later edits are never overwritten.
  if (await has('service_providers') && !await db.schema.hasColumn('service_providers', 'starting_price')) {
    await db.schema.alterTable('service_providers', t => {
      t.decimal('starting_price', 12, 2);
      t.string('price_unit', 16);
    });
    await backfillProviderStartingPrices(db);
  }

  // Service-provider verification documents (national ID, business permit,
  // trade certification) -- mirrors listing_verifications's shape/vocabulary
  // exactly (see that table's comment above): a real submission-and-review
  // pipeline replacing what used to be a pure admin boolean toggle on
  // service_providers.verified. One active submission per provider (unique
  // provider_id); a resubmission overwrites it and resets status to pending,
  // same as listing_verifications having one row per listing.
  if (!await has('provider_verifications')) await db.schema.createTable('provider_verifications', t => {
    t.increments('id');
    t.integer('provider_id').unique().notNullable();
    t.integer('submitted_by').notNullable();
    t.string('document_type').defaultTo('id_document'); // id_document, business_permit, certification, other
    t.string('filename').notNullable();
    t.string('file_path').notNullable();
    t.integer('file_size');
    t.string('status').defaultTo('pending'); // pending, verified, rejected
    t.text('rejection_reason');
    t.integer('reviewed_by');
    t.timestamp('reviewed_at');
    t.timestamps(true, true);
  });

  // A provider now keeps two documents, one per "slot" (shared/provider-
  // documents.js): an ID, and a trade permit or accredited certificate. The
  // old one-per-provider unique key gives way to one per provider per slot,
  // existing rows are given the slot their document_type implies, and new
  // uploads store up to 3 files (both sides of an ID) in `files`, privately
  // (server/identityDocs.js). issuer names the institution on a certificate.
  if (await has('provider_verifications') && !await db.schema.hasColumn('provider_verifications', 'slot')) {
    await db.schema.alterTable('provider_verifications', t => {
      t.string('slot');
      t.string('issuer');
      t.text('files');
    });
    await db('provider_verifications').whereNull('slot').update({
      slot: db.raw("CASE WHEN document_type IN ('business_permit', 'certification') THEN 'trade' ELSE 'identity' END"),
    });
    const { rows: uniques } = await db.raw(`
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'provider_verifications'::regclass AND contype = 'u'
        AND conname = 'provider_verifications_provider_id_unique'`);
    if (uniques.length) {
      await db.schema.alterTable('provider_verifications', t => { t.dropUnique(['provider_id']); });
    }
    await db.schema.alterTable('provider_verifications', t => { t.unique(['provider_id', 'slot']); });
  }

  // A provider's bookable catalog items -- mirrors listings.property_id's
  // relationship to properties exactly (see that ALTER's comment above): a
  // provider with no rows here still works exactly as before, priced off
  // their own single hourly_rate. Born from the host role's corporate-
  // facilities need (a hotel offering a Boardroom at one rate and a Training
  // Room at another, as genuinely separate bookable things), but deliberately
  // modeled as a provider-level feature, not a host-specific one -- any
  // provider with more than one distinct offering benefits the same way a
  // landlord with more than one unit type does.
  // Skills saved before sign-up used the skill pickers were free text
  // ("Plumbing, Electrical"). Turn any that name a real skill into its value
  // (shared/service-skills.js), so those providers show under their
  // category. Runs only on rows that still need it.
  if (await has('service_providers') && await db.schema.hasColumn('service_providers', 'skills')) {
    const rows = await db('service_providers').select('id', 'skills');
    for (const row of rows) {
      const before = Array.isArray(row.skills) ? row.skills : [];
      const after = normalizeSkills(before, 10);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await db('service_providers').where({ id: row.id }).update({ skills: JSON.stringify(after) });
      }
    }
  }

  if (!await has('provider_services')) await db.schema.createTable('provider_services', t => {
    t.increments('id');
    t.integer('provider_id').notNullable();
    t.string('name').notNullable(); // "Boardroom", "Training Room", "Deep Cleaning"
    t.text('description');
    t.decimal('price', 10, 2).notNullable();
    t.string('rate_unit').defaultTo('hour'); // hour, day, event -- a meeting room bills
                                              // differently from an event space or a flat-fee job
    t.integer('capacity'); // how many people the item holds, where that applies -- null if N/A
    t.json('photos').defaultTo('[]'); t.string('cover_photo');
    t.string('status').defaultTo('pending'); // pending, live, rejected -- same review vocabulary as listings
    t.timestamps(true, true);
  });

  // A provider's work portfolio: photos of past jobs (uploaded to Cloudinary
  // and AI-moderated, like profile photos) and links to videos of their work
  // on TikTok, YouTube or Instagram -- linked, never hosted. See
  // server/routes/provider-portfolio.js. Shown publicly only for verified
  // providers, the same as their card.
  if (!await has('provider_portfolio')) await db.schema.createTable('provider_portfolio', t => {
    t.increments('id');
    t.integer('provider_id').notNullable().index();
    t.string('kind').notNullable(); // 'photo' | 'video_link'
    t.string('url', 600).notNullable();
    t.string('public_id', 255); // Cloudinary id, photos only -- used to delete the stored copy
    t.string('platform', 20); // 'tiktok' | 'youtube' | 'instagram', video links only
    t.string('caption', 140);
    t.timestamps(true, true);
  });

  // Services bookings
  if (!await has('service_bookings')) await db.schema.createTable('service_bookings', t => {
    t.increments('id');
    t.string('reference').unique().notNullable();
    t.integer('customer_id');
    t.integer('provider_id');
    t.string('service_category'); // plumbing, electrical, cleaning etc
    t.text('description');
    t.string('location');
    t.datetime('scheduled_at');
    t.integer('estimated_hours').defaultTo(2);
    t.decimal('quoted_amount', 10, 2);
    t.decimal('final_amount', 10, 2);
    t.string('status').defaultTo('pending'); // pending, confirmed, in_progress, completed, cancelled
    t.integer('rating');
    t.text('review');
    t.string('payment_status').defaultTo('unpaid');
    t.string('mpesa_ref');
    t.boolean('emergency').defaultTo(false);
    t.timestamps(true, true);
  });

  // WI-46: deposit + provider-quote flow for open/custom bookings (a
  // provider or category picked with no fixed service_item_id -- catalog
  // items keep their existing, already-known-price flow untouched).
  // deposit_amount is charged at request time instead of a guessed
  // quoted_amount; quoted_amount is repurposed, for these open bookings
  // only, to mean "the remaining balance after the deposit" once the
  // provider actually quotes it -- catalog-item bookings keep quoted_amount
  // meaning the item's own price, unchanged. provider_confirmed_at /
  // customer_confirmed_at are each side's own independent "job done" mark;
  // the booking only reaches 'completed' once both are set.
  if (await has('service_bookings') && !await db.schema.hasColumn('service_bookings', 'deposit_amount')) {
    await db.schema.alterTable('service_bookings', t => {
      t.decimal('deposit_amount', 10, 2);
      t.timestamp('provider_confirmed_at');
      t.timestamp('customer_confirmed_at');
    });
  }
  // WI-47: set once, the moment a booking's status first reaches 'confirmed'
  // (catalog-item bookings via the generic status route, open bookings via
  // /approve-quote) -- gives the provider revenue aggregation a stable
  // "when was this really committed" instant that the booking's own status
  // (which keeps moving forward afterward) can't provide on its own.
  if (await has('service_bookings') && !await db.schema.hasColumn('service_bookings', 'confirmed_at')) {
    await db.schema.alterTable('service_bookings', t => { t.timestamp('confirmed_at'); });
  }

  // The commitment deposit (server/serviceDeposits.js). deposit_terms is
  // 'commitment' on requests that use it; null with a deposit_amount means the
  // older deposit-and-quote flow above.
  if (await has('service_bookings') && !await db.schema.hasColumn('service_bookings', 'deposit_terms')) {
    await db.schema.alterTable('service_bookings', t => {
      t.string('deposit_terms', 16);
      t.string('deposit_outcome', 16); // to_provider | refunded | split
      t.timestamp('deposit_settled_at');
    });
  }

  // One table, one admin queue, for both "customer wants the deposit back
  // after rejecting a quote" and "provider says the job's done, customer
  // disagrees" -- same claim+evidence+admin-resolution shape, distinguished
  // only by `kind` and which resolution action it triggers.
  if (!await has('service_booking_disputes')) await db.schema.createTable('service_booking_disputes', t => {
    t.increments('id');
    t.integer('booking_id').notNullable();
    t.string('kind').notNullable(); // deposit_refund, completion_dispute
    t.integer('raised_by').notNullable();
    t.text('reason');
    t.json('evidence_urls').defaultTo('[]');
    t.string('status').defaultTo('pending'); // pending, approved, rejected
    t.text('admin_notes');
    t.integer('resolved_by');
    t.timestamps(true, true);
  });

  // Captured once at request time (Places Autocomplete pick, or an explicit
  // "Use my current location" tap) -- a real, precise job-site pin instead of
  // re-geocoding the free-text `location` on every tracking-map open, which
  // only ever resolved to a vague neighborhood centroid. Nullable: a booking
  // made before this existed, or one where the customer skipped both options,
  // still falls back to that same geocode-on-open behavior.
  if (await has('service_bookings') && !await db.schema.hasColumn('service_bookings', 'pickup_lat')) {
    await db.schema.alterTable('service_bookings', t => {
      t.decimal('pickup_lat', 10, 7);
      t.decimal('pickup_lng', 10, 7);
    });
  }

  // Null means "today's exact behaviour": price derived from
  // provider.hourly_rate * estimated_hours, as it always has been. Set means
  // this booking is for one specific catalog item (provider_services above),
  // priced off that item's own rate instead -- additive, no existing booking
  // or code path that ignores this column needs to change.
  if (await has('service_bookings') && !await db.schema.hasColumn('service_bookings', 'service_item_id')) {
    await db.schema.alterTable('service_bookings', t => { t.integer('service_item_id'); });
  }

  // Stays: medium-term / extended stays
  if (!await has('stays_listings')) await db.schema.createTable('stays_listings', t => {
    t.increments('id');
    t.integer('listing_id'); // links to main listings table
    t.string('stay_category').defaultTo('short'); // short (1-6 nights), medium (7-30), long (30-90)
    t.decimal('weekly_rate', 10, 2);
    t.decimal('monthly_rate', 10, 2);
    t.string('target_guest'); // digital_nomad, corporate, diaspora, ngo_embassy, tourist
    t.integer('min_nights').defaultTo(1);
    t.integer('max_nights').defaultTo(90);
    t.integer('wifi_speed_mbps');
    t.boolean('no_cleaning_fee_monthly').defaultTo(true);
    t.string('verification_tier').defaultTo('listed'); // listed, verified, select
    t.string('direct_booking_link');
    // Default lives in server/commissionRates.js so the column default and
    // every place that reports a commission can never drift apart (M6).
    t.decimal('direct_booking_rate', 5, 3).defaultTo(DEFAULT_STAY_COMMISSION_RATE);
    t.timestamps(true, true);
  });
  // Direct booking links used to be built on omari.co.ke, a domain OMARI
  // doesn't own. Repoint any stored ones at the real site (shared/site.js);
  // a no-op once they've all been rewritten.
  await db('stays_listings')
    .where('direct_booking_link', 'like', 'omari.co.ke/%')
    .update({ direct_booking_link: db.raw("'https://omariplatform.co.ke/' || substr(direct_booking_link, 13)") });

  // A host's seasonal deals (shared/stay-pricing.js): a named discount for
  // every night between starts_on and ends_on, inclusive -- a percentage off
  // the nightly rate, or a lower nightly price. listing_id null means every
  // stay the host lists (percentage deals only: one fixed price can't fit
  // listings at different rates). Shown publicly with the old price struck
  // through, and applied night by night when a stay is booked.
  if (!await has('stay_deals')) await db.schema.createTable('stay_deals', t => {
    t.increments('id');
    t.integer('host_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('listing_id').references('id').inTable('listings').onDelete('CASCADE');
    t.string('name', 60).notNullable();
    t.date('starts_on').notNullable();
    t.date('ends_on').notNullable();
    t.string('discount_type', 10).notNullable(); // percent | price
    t.integer('percent_off');
    t.decimal('deal_price', 12, 2);
    t.timestamps(true, true);
    t.index(['listing_id', 'ends_on']);
    t.index(['host_id', 'ends_on']);
  });

  // Links to videos a host posted of a stay on YouTube, TikTok, Instagram or
  // Facebook, shown on the listing as links that open on that platform --
  // never uploads or an embedded player, same reasoning as the provider
  // portfolio (server/routes/provider-portfolio.js).
  if (!await has('listing_videos')) await db.schema.createTable('listing_videos', t => {
    t.increments('id');
    t.integer('listing_id').notNullable().references('id').inTable('listings').onDelete('CASCADE');
    t.string('url', 600).notNullable();
    t.string('platform', 20).notNullable();
    t.string('caption', 120);
    t.timestamps(true, true);
    t.unique(['listing_id', 'url']);
  });

  // Keeping linked videos honest (owner request 2026-12-17; see
  // server/videoTrust.js). Both kinds of video link get:
  //   status       live | reported (a report hides it until an admin looks)
  //                | removed (an admin upheld a report) | dead (the platform
  //                says the video is gone)
  //   author_name  the account the platform says posted it, from the first
  //                successful weekly check; a later change flags the link
  //   checked_at / check_failures  for the weekly re-check
  for (const table of ['listing_videos', 'provider_portfolio']) {
    if (await has(table) && !await db.schema.hasColumn(table, 'status')) {
      await db.schema.alterTable(table, t => {
        t.string('status', 12).notNullable().defaultTo('live');
        t.string('author_name', 150);
        t.timestamp('checked_at');
        t.integer('check_failures').notNullable().defaultTo(0);
      });
    }
  }
  // A report on a linked video. kind 'listing' points at listing_videos,
  // 'portfolio' at provider_portfolio. reporter_id is null when the weekly
  // check raised it (the account behind the link changed).
  if (!await has('video_reports')) await db.schema.createTable('video_reports', t => {
    t.increments('id');
    t.string('kind', 10).notNullable();
    t.integer('video_id').notNullable();
    t.integer('reporter_id').references('id').inTable('users').onDelete('SET NULL');
    t.string('reason', 300);
    t.string('status', 12).notNullable().defaultTo('open'); // open | upheld | dismissed
    t.timestamp('resolved_at');
    t.integer('resolved_by');
    t.timestamps(true, true);
    t.index(['kind', 'video_id']);
  });

  // How much a host's guests pay to book (shared/stay-pricing.js). One row per
  // host, read when a stay booking is created and frozen onto that booking,
  // so changing it never touches bookings already made. No row means the
  // default: full payment up front, exactly as before deposits existed.
  // A host asking OMARI to inspect one of their stays for the OMARI Verified
  // badge (Host Dashboard -> Pricing & Reports). Admins see the queue in the
  // admin dashboard and move each request along; the host sees its status.
  if (!await has('stay_inspection_requests')) {
    await db.schema.createTable('stay_inspection_requests', t => {
      t.increments('id');
      t.integer('host_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.integer('listing_id').notNullable().references('id').inTable('listings').onDelete('CASCADE');
      t.text('note');
      t.string('status').notNullable().defaultTo('pending'); // pending, scheduled, done, declined
      t.text('admin_note');
      t.integer('handled_by').references('id').inTable('users').onDelete('SET NULL');
      t.timestamp('handled_at');
      t.timestamps(true, true);
      t.index(['status', 'created_at']);
      t.index(['host_id']);
    });
  }

  // Services, owner's decisions 2026-12-19 (shared/service-pricing.js):
  // clients pay providers directly, open requests get a cost range and then
  // a price both sides enter, reviews are public with a provider reply, a
  // provider with no reviews shows 5.0, and providers state their experience.
  if (await has('service_providers')) {
    if (!await db.schema.hasColumn('service_providers', 'years_experience')) {
      await db.schema.alterTable('service_providers', t => { t.integer('years_experience'); });
    }
    if (!await db.schema.hasColumn('service_providers', 'review_count')) {
      await db.schema.alterTable('service_providers', t => { t.integer('review_count').notNullable().defaultTo(0); });
      await db.raw(`UPDATE service_providers sp SET review_count = (
        SELECT count(*) FROM service_bookings sb WHERE sb.provider_id = sp.id AND sb.rating IS NOT NULL)`);
    }
  }
  if (await has('service_bookings')) {
    const add = async (col, fn) => {
      if (!await db.schema.hasColumn('service_bookings', col)) await db.schema.alterTable('service_bookings', fn);
    };
    await add('range_min', t => { t.decimal('range_min', 12, 2); });
    await add('range_max', t => { t.decimal('range_max', 12, 2); });
    await add('range_note', t => { t.text('range_note'); });
    await add('range_sent_at', t => { t.timestamp('range_sent_at'); });
    await add('provider_agreed_amount', t => { t.decimal('provider_agreed_amount', 12, 2); });
    await add('customer_agreed_amount', t => { t.decimal('customer_agreed_amount', 12, 2); });
    await add('agreed_at', t => { t.timestamp('agreed_at'); });
    await add('reviewed_at', t => { t.timestamp('reviewed_at'); });
    await add('review_reply', t => { t.text('review_reply'); });
    await add('review_reply_at', t => { t.timestamp('review_reply_at'); });
    await add('review_hidden', t => { t.boolean('review_hidden').notNullable().defaultTo(false); });
    await add('review_hidden_reason', t => { t.text('review_hidden_reason'); });
    await add('review_hidden_by', t => { t.integer('review_hidden_by'); });
  }

  // Why OMARI rejected a provider's service, shown to the provider.
  if (await has('provider_services') && !await db.schema.hasColumn('provider_services', 'review_note')) {
    await db.schema.alterTable('provider_services', t => { t.text('review_note'); });
  }

  // A stay's badge tier (shared/stay-tiers.js): listed, verified (passed an
  // OMARI inspection) or select (OMARI's top stays). Admin-set from the
  // inspection queue. Not stays_listings.verification_tier, an older column
  // nothing ever filled in, kept off listings to avoid a third "verified".
  if (await has('listings') && !await db.schema.hasColumn('listings', 'stay_tier')) {
    await db.schema.alterTable('listings', t => { t.string('stay_tier').notNullable().defaultTo('listed'); });
  }

  // Property tour (shared/property-tour.js): the lister's photos in walking
  // order, [{ stop, label, url }]. Optional, so empty for most listings.
  if (await has('listings') && !await db.schema.hasColumn('listings', 'tour_photos')) {
    await db.schema.alterTable('listings', t => { t.json('tour_photos').defaultTo('[]'); });
  }
  // How many guests a stay sleeps. Null until the host says.
  if (await has('listings') && !await db.schema.hasColumn('listings', 'max_guests')) {
    await db.schema.alterTable('listings', t => { t.integer('max_guests'); });
  }
  // A plot's size in acres, read from the size text (shared/plot-size.js), so
  // land can be filtered by size. Filled for existing land once, when the
  // column is added.
  if (await has('listings') && !await db.schema.hasColumn('listings', 'acres')) {
    await db.schema.alterTable('listings', t => { t.decimal('acres', 12, 4); });
    const land = await db('listings').where({ type: 'land' }).whereNotNull('size').select('id', 'size');
    for (const row of land) {
      const acres = parseAcres(row.size);
      if (acres !== null) await db('listings').where({ id: row.id }).update({ acres });
    }
  }

  // Star ratings clients give an agent: one per client per agent, and only
  // after the two have messaged each other on OMARI (server/routes/agents.js).
  // agents.rating holds the average and review_count how many there are.
  if (!await has('agent_ratings')) await db.schema.createTable('agent_ratings', t => {
    t.increments('id');
    t.integer('agent_id').notNullable().references('id').inTable('agents').onDelete('CASCADE');
    t.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('stars').notNullable();
    t.timestamps(true, true);
    t.unique(['agent_id', 'user_id']);
  });
  if (await has('agents') && !await db.schema.hasColumn('agents', 'review_count')) {
    await db.schema.alterTable('agents', t => { t.integer('review_count').notNullable().defaultTo(0); });
  }

  // Landlord repair bookings (server/maintenanceBookings.js): a service job
  // booked for a maintenance request, and when that request was finished
  // (the Income Statement dates the repair's cost by it).
  if (await has('service_bookings') && !await db.schema.hasColumn('service_bookings', 'maintenance_id')) {
    await db.schema.alterTable('service_bookings', t => { t.integer('maintenance_id'); t.index('maintenance_id'); });
  }
  if (await has('maintenance') && !await db.schema.hasColumn('maintenance', 'completed_at')) {
    await db.schema.alterTable('maintenance', t => { t.timestamp('completed_at'); });
  }

  if (!await has('host_booking_settings')) {
    await db.schema.createTable('host_booking_settings', t => {
      t.increments('id');
      t.integer('host_id').notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
      t.integer('deposit_percent').notNullable().defaultTo(100);
      t.timestamps(true, true);
    });
    // The December 2026 fee change moved the standard stay commission from 3%
    // to 4% (shared/commission-rates.js). Listings still on the old standard
    // rate move with it; a listing an admin set to any other rate keeps its
    // own. It lives in the block that creates this table so it runs exactly
    // once per database and can never undo a rate someone later sets to 3%
    // on purpose.
    await db('stays_listings').where('direct_booking_rate', 0.03)
      .update({ direct_booking_rate: DEFAULT_STAY_COMMISSION_RATE, updated_at: new Date() });
  }

  // createTable above only sets the column default on a brand-new database;
  // an existing one keeps whatever default it was created with. Re-pointed
  // here whenever it differs, so a newly configured stay listing always
  // starts on the current standard rate.
  {
    const { rows } = await db.raw(`
      SELECT column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'stays_listings' AND column_name = 'direct_booking_rate'
    `);
    const current = rows[0] ? Number(String(rows[0].column_default ?? '').replace(/[^0-9.]/g, '')) : null;
    if (rows[0] && current !== DEFAULT_STAY_COMMISSION_RATE) {
      await db.raw('ALTER TABLE stays_listings ALTER COLUMN direct_booking_rate SET DEFAULT ' + Number(DEFAULT_STAY_COMMISSION_RATE));
    }
  }

  // Corporate accounts for stays
  if (!await has('corporate_accounts')) await db.schema.createTable('corporate_accounts', t => {
    t.increments('id');
    t.string('company_name').notNullable();
    t.string('kra_pin');
    t.string('contact_email');
    t.string('contact_phone');
    t.integer('monthly_nights_booked').defaultTo(0);
    t.decimal('negotiated_discount', 5, 3).defaultTo(0.05);
    t.string('subscription_status').defaultTo('active');
    t.timestamps(true, true);
  });

  // Market intelligence / CMA data
  if (!await has('market_data')) await db.schema.createTable('market_data', t => {
    t.increments('id');
    t.string('location').notNullable();
    t.string('property_type');
    t.decimal('avg_price_psm', 14, 2);
    t.decimal('avg_rent', 14, 2);
    t.decimal('avg_nightly_rate', 10, 2);
    t.decimal('occupancy_rate', 5, 2);
    t.decimal('price_change_pct', 5, 2);
    t.string('trend').defaultTo('stable'); // up, down, stable
    t.string('period'); // 2025-Q1, 2025-Q2 etc
    t.timestamps(true, true);
  });

  // Landlord portal: tenants
  if (!await has('tenants')) await db.schema.createTable('tenants', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable();
    t.integer('listing_id').notNullable();
    t.string('name').notNullable();
    t.string('phone').notNullable();
    t.string('email');
    t.string('unit_label');
    t.decimal('monthly_rent', 12, 2).notNullable();
    t.date('lease_start');
    t.date('lease_end');
    t.string('status').defaultTo('active'); // active, ended, notice
    t.timestamps(true, true);
  });
  // Set only by a claimed tenant_invites row (server/routes/tenant-invites.js)
  // -- the tenant explicitly proved they own this record's email by signing
  // in with it after clicking a landlord-sent invite link, not by the
  // landlord's own say-so. Plain int, no FK, matching landlord_id/listing_id
  // above on this same table -- this table has never declared a FK to
  // another table.
  if (await has('tenants') && !await db.schema.hasColumn('tenants', 'linked_user_id')) {
    await db.schema.alterTable('tenants', t => { t.integer('linked_user_id'); });
  }

  // Permanent rent payment codes (server/rentCodes.js). rent_code is what the
  // tenant is shown; rent_code_key is what a typed account number is matched on.
  if (!await has('rent_code_releases')) await db.schema.createTable('rent_code_releases', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable();
    t.integer('tenant_id').notNullable();
    t.string('code_key').notNullable();
    t.timestamp('released_at').notNullable().defaultTo(db.fn.now());
    t.index(['landlord_id', 'code_key']);
  });
  if (await has('tenants') && !await db.schema.hasColumn('tenants', 'rent_code')) {
    // One transaction, so a failed backfill is retried whole on the next boot.
    await db.transaction(async trx => {
      await trx.schema.alterTable('tenants', t => { t.string('rent_code'); t.string('rent_code_key'); });
      // Only current tenants whose house number is theirs alone get a code.
      // Anyone sharing one is left blank for the landlord to settle.
      const current = await trx('tenants').whereNot({ status: 'ended' }).select('id', 'landlord_id', 'unit_label');
      const byHouse = new Map();
      for (const tenant of current) {
        const cleaned = cleanRentCode(tenant.unit_label);
        if (!cleaned.ok) continue;
        const house = `${tenant.landlord_id}:${cleaned.key}`;
        byHouse.set(house, [...(byHouse.get(house) || []), { id: tenant.id, ...cleaned }]);
      }
      for (const matches of byHouse.values()) {
        if (matches.length !== 1) continue;
        const [{ id, code, key }] = matches;
        await trx('tenants').where({ id }).update({ rent_code: code, rent_code_key: key });
      }
      const recentlyEnded = await trx('tenants')
        .where({ status: 'ended' })
        .where('updated_at', '>=', new Date(Date.now() - CODE_HOLD_DAYS * 24 * 60 * 60 * 1000));
      for (const tenant of recentlyEnded) await releaseRentCodes(trx, tenant, [tenant.unit_label]);
    });
  }
  if (await has('tenants')) {
    await db.raw(`CREATE UNIQUE INDEX IF NOT EXISTS tenants_current_rent_code_unique
      ON tenants (landlord_id, rent_code_key) WHERE status <> 'ended' AND rent_code_key IS NOT NULL`);
  }

  // Landlord portal: rent collection
  if (!await has('rent_payments')) await db.schema.createTable('rent_payments', t => {
    t.increments('id');
    t.integer('tenant_id').notNullable();
    t.integer('landlord_id').notNullable();
    t.decimal('amount', 12, 2).notNullable();
    t.date('due_date').notNullable();
    t.date('paid_date');
    t.string('status').defaultTo('pending'); // pending, paid, overdue
    t.string('mpesa_ref');
    t.string('period'); // '2026-05'
    t.string('payment_reference').unique();
    t.timestamps(true, true);
  });
  if (await has('rent_payments') && !await db.schema.hasColumn('rent_payments', 'payment_reference')) {
    await db.schema.alterTable('rent_payments', t => {
      t.string('payment_reference').unique();
    });
  }
  const rentRowsMissingReference = await db('rent_payments').whereNull('payment_reference').select('id');
  for (const rent of rentRowsMissingReference) {
    await db('rent_payments').where({ id: rent.id }).update({
      payment_reference: `RP${Number(rent.id).toString(36).toUpperCase()}`,
    });
  }

  // Direct-to-landlord Paybill receipts are reconciliation records, not
  // OMARI-held funds. Their encrypted credentials and allocations are kept
  // separate from the existing STK transaction and payout ledger.
  if (!await has('landlord_mpesa_accounts')) await db.schema.createTable('landlord_mpesa_accounts', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
    t.string('shortcode').notNullable().unique();
    t.string('account_type').notNullable().defaultTo('paybill');
    t.text('encrypted_consumer_key').notNullable();
    t.text('encrypted_consumer_secret').notNullable();
    t.string('registration_status').notNullable().defaultTo('pending');
    t.timestamp('registered_at');
    t.timestamp('last_verified_at');
    t.boolean('auto_allocate_enabled').notNullable().defaultTo(false);
    t.string('verification_state').notNullable().defaultTo('unverified');
    t.integer('verification_admin_id').references('id').inTable('users').onDelete('SET NULL');
    t.text('verification_note');
    t.timestamps(true, true);
  });

  // The Paybill confirmation webhook (server/routes/mpesa-c2b.js) used to
  // have no secret of any kind in its address -- anyone could POST a
  // fabricated payment confirmation to it. Every account's callback URL
  // now embeds this per-account secret; a request without a matching one
  // is rejected before it ever gets near the receipts table. Existing
  // accounts (none yet live in production as of this change) are backfilled
  // with a fresh secret and reset to registration_status 'pending', since
  // their old, secret-less registered URL no longer does anything -- they
  // need to re-register to pick up the new one.
  if (await has('landlord_mpesa_accounts') && !await db.schema.hasColumn('landlord_mpesa_accounts', 'callback_secret')) {
    await db.schema.alterTable('landlord_mpesa_accounts', t => { t.string('callback_secret'); });
  }
  // Deliberately unconditional, not nested in the one-time ALTER above --
  // this catches any row that ends up with a null secret for any reason,
  // not just the one at the moment this column was first added. Cheap:
  // a no-op select when nothing is null, which is true on every normal boot.
  if (await has('landlord_mpesa_accounts')) {
    const rows = await db('landlord_mpesa_accounts').whereNull('callback_secret').select('id');
    for (const row of rows) {
      await db('landlord_mpesa_accounts').where({ id: row.id }).update({
        callback_secret: crypto.randomBytes(24).toString('hex'),
        registration_status: 'pending',
        registered_at: null,
      });
    }
  }

  if (!await has('landlord_mpesa_receipts')) await db.schema.createTable('landlord_mpesa_receipts', t => {
    t.increments('id');
    t.integer('landlord_id').nullable().references('id').inTable('users').onDelete('SET NULL');
    t.string('shortcode').notNullable();
    t.string('receipt_number').notNullable().unique();
    t.decimal('amount', 12, 2).notNullable();
    t.string('phone_masked');
    t.string('bill_ref_raw');
    t.string('bill_ref_normalized');
    t.timestamp('trans_time');
    t.string('status').notNullable().defaultTo('received');
    t.string('verification_state').notNullable().defaultTo('unverified');
    t.string('processing_state').notNullable().defaultTo('queued');
    t.string('review_reason');
    t.jsonb('raw_payload_sanitized').notNullable().defaultTo('{}');
    t.integer('verification_admin_id').references('id').inTable('users').onDelete('SET NULL');
    t.text('verification_note');
    t.timestamp('verified_at');
    t.timestamps(true, true);
    t.index(['landlord_id', 'status']);
    t.index(['shortcode']);
    t.index(['processing_state', 'created_at']);
  });

  // A landlord's bank-notice address (Equity through Jenga, KCB through Buni).
  // No bank keys: only what the bank needs to reach OMARI. An Equity login is
  // kept as a digest; KCB signs its notices instead, so has none.
  if (await has('landlord_equity_accounts') && !await has('landlord_bank_accounts')) {
    // The same table under its first name, before there was a second bank.
    await db.schema.renameTable('landlord_equity_accounts', 'landlord_bank_accounts');
    await db.schema.alterTable('landlord_bank_accounts', t => { t.string('provider').notNullable().defaultTo('equity'); });
    await db.raw(`
      DO $$
      DECLARE c record;
      BEGIN
        FOR c IN SELECT conname FROM pg_constraint
          WHERE conrelid = 'landlord_bank_accounts'::regclass AND contype = 'u'
            AND array_length(conkey, 1) = 1
            AND conkey[1] = (SELECT attnum FROM pg_attribute WHERE attrelid = 'landlord_bank_accounts'::regclass AND attname = 'landlord_id')
        LOOP EXECUTE format('ALTER TABLE landlord_bank_accounts DROP CONSTRAINT %I', c.conname); END LOOP;
      END $$;`);
    await db.schema.alterTable('landlord_bank_accounts', t => { t.unique(['landlord_id', 'provider']); });
    await db.raw('ALTER TABLE landlord_bank_accounts ALTER COLUMN username DROP NOT NULL, ALTER COLUMN password_hash DROP NOT NULL');
  }
  if (!await has('landlord_bank_accounts')) await db.schema.createTable('landlord_bank_accounts', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('provider').notNullable();
    t.string('public_key').notNullable().unique();
    t.string('username');
    t.string('password_hash');
    t.boolean('auto_allocate_enabled').notNullable().defaultTo(false);
    t.string('verification_state').notNullable().defaultTo('unverified');
    t.integer('verification_admin_id').references('id').inTable('users').onDelete('SET NULL');
    t.text('verification_note');
    t.timestamp('last_notice_at');
    t.timestamps(true, true);
    t.unique(['landlord_id', 'provider']);
  });

  if (!await has('landlord_receipt_allocations')) await db.schema.createTable('landlord_receipt_allocations', t => {
    t.increments('id');
    t.integer('receipt_id').notNullable().references('id').inTable('landlord_mpesa_receipts').onDelete('RESTRICT');
    t.integer('rent_payment_id').notNullable().references('id').inTable('rent_payments').onDelete('RESTRICT');
    t.integer('landlord_id').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.decimal('amount', 12, 2).notNullable();
    t.integer('allocated_by').nullable().references('id').inTable('users').onDelete('SET NULL');
    t.string('allocation_type').notNullable();
    t.timestamps(true, true);
    t.index(['receipt_id']);
    t.index(['rent_payment_id']);
  });

  await db.raw(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'landlord_mpesa_receipts_amount_positive') THEN
        ALTER TABLE landlord_mpesa_receipts
          ADD CONSTRAINT landlord_mpesa_receipts_amount_positive CHECK (amount > 0);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'landlord_receipt_allocations_amount_positive') THEN
        ALTER TABLE landlord_receipt_allocations
          ADD CONSTRAINT landlord_receipt_allocations_amount_positive CHECK (amount > 0);
      END IF;
    END $$;
  `);

  // Landlord portal: documents (lease agreements, ID copies, receipts)
  if (!await has('documents')) await db.schema.createTable('documents', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable();
    t.integer('tenant_id');
    t.integer('listing_id');
    t.string('category').defaultTo('other'); // lease, id, receipt, compliance, other
    t.string('filename').notNullable();
    t.string('file_path').notNullable();
    t.integer('file_size');
    t.timestamps(true, true);
  });

  if (!await has('tenant_document_shares')) await db.schema.createTable('tenant_document_shares', t => {
    t.integer('document_id').notNullable().references('id').inTable('documents').onDelete('CASCADE');
    t.integer('tenant_id').notNullable().references('id').inTable('tenants').onDelete('CASCADE');
    t.timestamps(true, true);
    t.primary(['document_id', 'tenant_id']);
  });

  // Set each time a document is emailed to tenants (POST /documents/:id/send)
  // -- just enough for the landlord portal to show "Sent <date>", not a
  // full per-tenant delivery-audit trail.
  if (await has('documents') && !await db.schema.hasColumn('documents', 'last_broadcast_at')) {
    await db.schema.alterTable('documents', t => { t.timestamp('last_broadcast_at'); });
  }

  // Notification preferences -- one row per user, created lazily on first
  // save. Originally landlord-only (WI-34, hence the table's original name),
  // extended to hosts too (WI-42, new_booking_received below) once it became
  // clear the table had no role column to begin with -- just user_id -- so
  // renamed to notification_preferences to stop implying it's landlord-only,
  // the exact wrong assumption that caused a real cross-role leak bug this
  // session (see server/notificationPreferences.js's own header comment).
  // This rename step preserves any real data already sitting in the old
  // table name on an existing database; a brand-new database never has the
  // old name, so this is a no-op there and the createTable below runs
  // instead. Order matters: rename first, so the createTable guard below
  // correctly sees the table as already existing post-rename.
  if (await has('landlord_notification_preferences') && !await has('notification_preferences')) {
    await db.schema.renameTable('landlord_notification_preferences', 'notification_preferences');
  }
  if (!await has('notification_preferences')) await db.schema.createTable('notification_preferences', t => {
    t.increments('id');
    t.integer('user_id').notNullable().unique();
    t.boolean('rent_payment_received').notNullable().defaultTo(true);
    t.boolean('rent_overdue_alert').notNullable().defaultTo(true);
    t.boolean('maintenance_request').notNullable().defaultTo(true);
    t.boolean('new_tenant_message').notNullable().defaultTo(true);
    t.boolean('lease_expiry').notNullable().defaultTo(false);
    t.timestamps(true, true);
  });
  // Host Dashboard's own preference, added later (WI-42) -- additive, same
  // guard shape as every other column added to an existing table in this
  // file.
  if (await has('notification_preferences') && !await db.schema.hasColumn('notification_preferences', 'new_booking_received')) {
    await db.schema.alterTable('notification_preferences', t => {
      t.boolean('new_booking_received').notNullable().defaultTo(true);
    });
  }

  // Landlord portal: real per-landlord activity feed (WI-34) -- replaces the
  // dashboard's static "Activity feed coming soon" card. Shape mirrors
  // work_item_events exactly (see that table's own comment near the top of
  // this file): id, the id of the owning entity, `type`, a jsonb `payload`
  // whose shape depends on `type`, created_at, indexed. Append-only -- never
  // updated or deleted after insert. landlord_id is a plain column rather
  // than a `.references().inTable('users')` FK to match every other
  // landlord-scoped table here (tenants, rent_payments, documents), none of
  // which declare that FK either.
  if (!await has('landlord_activity')) await db.schema.createTable('landlord_activity', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable();
    t.string('type').notNullable(); // rent_charged | rent_paid | maintenance_created | maintenance_status_change | tenant_added | tenant_updated | tenant_ended
    t.jsonb('payload');
    t.timestamp('created_at').defaultTo(db.fn.now());
    t.index(['landlord_id']);
  });

  // Landlord portal: every message and rent reminder a landlord sends a
  // tenant (server/tenantMessaging.js). Tenants are records a landlord keeps,
  // not OMARI accounts, so this can't just be a `messages` row: one row here
  // per tenant per send, with `channels` recording what actually happened on
  // each channel it went out on ({ email: 'sent'|'logged'|'failed',
  // app: 'delivered', whatsapp: 'opened', sms: 'opened' }). Append-only apart
  // from adding a WhatsApp/SMS channel to an existing row. rent_payment_ids
  // lists the charges a rent reminder covered, so the Rent view can show when
  // each charge was last reminded and the automatic sweep can cap reminders
  // per charge.
  if (!await has('tenant_messages')) await db.schema.createTable('tenant_messages', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable();
    t.integer('tenant_id').notNullable().references('id').inTable('tenants').onDelete('CASCADE');
    t.string('kind').notNullable().defaultTo('message'); // message | rent_reminder
    t.string('trigger').notNullable().defaultTo('manual'); // manual | auto
    t.string('audience').notNullable().defaultTo('tenant'); // tenant | listing | all
    t.text('body').notNullable();
    t.jsonb('channels').notNullable().defaultTo('{}');
    t.jsonb('rent_payment_ids');
    t.decimal('amount_due', 12, 2);
    t.integer('app_message_id');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(db.fn.now());
    t.index(['landlord_id', 'created_at']);
    t.index(['tenant_id', 'kind', 'created_at']);
  });

  // One row per landlord, created on first save. auto_remind turns on the
  // hourly automatic rent-reminder sweep for that landlord's tenants
  // (sendAutomaticRentReminders in server/tenantMessaging.js). Off by
  // default: OMARI never emails a landlord's tenants unless the landlord
  // asked it to.
  if (!await has('landlord_reminder_settings')) await db.schema.createTable('landlord_reminder_settings', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable().unique();
    t.boolean('auto_remind').notNullable().defaultTo(false);
    t.timestamps(true, true);
  });

  // Password reset tokens. token_hash stores a SHA-256 digest, never the raw
  // token -- the raw value only ever exists in the emailed link, so a DB leak
  // alone can't be used to hijack a pending reset.
  if (!await has('password_resets')) await db.schema.createTable('password_resets', t => {
    t.increments('id');
    t.integer('user_id').notNullable();
    t.string('token_hash').notNullable().unique();
    t.timestamp('expires_at').notNullable();
    t.boolean('used').defaultTo(false);
    t.timestamps(true, true);
  });

  // Tenant invite/claim tokens -- same token_hash-not-raw-token reasoning as
  // password_resets just above. email is the tenant's email at send time,
  // locked in: the claim check is "does the signed-in caller's own email
  // match this", never a re-read of tenants.email (which the landlord could
  // still edit after sending the invite).
  if (!await has('tenant_invites')) await db.schema.createTable('tenant_invites', t => {
    t.increments('id');
    t.integer('tenant_id').notNullable();
    t.integer('landlord_id').notNullable();
    t.string('token_hash').notNullable().unique();
    t.string('email').notNullable();
    t.timestamp('expires_at').notNullable();
    t.boolean('used').defaultTo(false);
    t.timestamps(true, true);
  });

  // ── Payment ledger ──────────────────────────────────────────────────────
  // Double-entry ledger: one row per party (a user, the platform, or the
  // M-Pesa collection till) whose money the platform tracks. Balances are
  // materialized here (not summed from ledger_entries on every read) since
  // dashboards poll this frequently and there's no cache layer -- the only
  // code allowed to write available_balance/pending_balance is server/ledger.js.
  if (!await has('ledger_accounts')) await db.schema.createTable('ledger_accounts', t => {
    t.increments('id');
    t.string('owner_type').notNullable(); // user | platform | mpesa_suspense
    t.integer('owner_id'); // users.id when owner_type='user'; null for the two singleton accounts
    t.string('currency').defaultTo('KES');
    t.decimal('available_balance', 14, 2).notNullable().defaultTo(0);
    t.decimal('pending_balance', 14, 2).notNullable().defaultTo(0);
    t.unique(['owner_type', 'owner_id']);
    t.timestamps(true, true);
  });

  // One row per real-world money event (a booking paid, a payout sent).
  // unique(source_table, source_id, type) makes posting idempotent against a
  // retried Safaricom webhook or a duplicate trigger firing twice.
  if (!await has('ledger_transactions')) await db.schema.createTable('ledger_transactions', t => {
    t.increments('id');
    t.string('reference').unique().notNullable();
    t.string('type').notNullable(); // booking_payment | booking_balance | booking_overpayment | service_payment | rent_payment | landlord_subscription | subscription_payment | commission | payout | refund | refund_payable
    t.string('source_table');
    t.integer('source_id');
    t.decimal('amount', 14, 2).notNullable();
    t.decimal('commission_rate', 5, 3); // frozen at posting time, not re-derived later
    t.string('status').defaultTo('posted'); // posted | reversed
    t.integer('reversed_transaction_id'); // self-referencing: the refund/reversal that undid this one
    t.integer('created_by');
    t.text('notes');
    t.timestamps(true, true);
    t.unique(['source_table', 'source_id', 'type']);
    t.index(['type']);
    t.index(['status']);
  });

  // The actual double entry. Every ledger_transaction posts >=2 rows here
  // whose debits and credits sum to zero.
  if (!await has('ledger_entries')) await db.schema.createTable('ledger_entries', t => {
    t.increments('id');
    t.integer('transaction_id').notNullable().references('id').inTable('ledger_transactions');
    t.integer('account_id').notNullable().references('id').inTable('ledger_accounts');
    t.string('direction').notNullable(); // debit | credit
    t.decimal('amount', 14, 2).notNullable(); // always positive; direction carries the sign
    t.string('balance_state').notNullable(); // pending | available
    t.timestamp('released_at');
    t.timestamps(true, true);
    t.index(['transaction_id']);
    t.index(['account_id', 'balance_state']);
  });

  if (!await has('payout_requests')) await db.schema.createTable('payout_requests', t => {
    t.increments('id');
    t.string('reference').unique().notNullable();
    t.integer('account_id').notNullable().references('id').inTable('ledger_accounts');
    t.integer('requested_by').notNullable();
    t.decimal('amount', 14, 2).notNullable();
    t.string('destination_phone').notNullable();
    t.string('status').defaultTo('requested'); // requested | pending_approval | processing | completed | failed | rejected
    t.boolean('requires_approval').defaultTo(false);
    t.integer('approved_by');
    t.timestamp('approved_at');
    t.integer('ledger_transaction_id');
    t.string('mpesa_conversation_id').unique();
    t.string('mpesa_originator_conversation_id');
    t.string('mpesa_transaction_id'); // B2C receipt from the result callback
    t.text('failure_reason');
    t.json('raw_result_callback');
    t.timestamp('completed_at');
    t.timestamps(true, true);
    t.index(['status']);
    t.index(['account_id']);
  });

  // A guest refund on a cancelled booking is the same real-world event as a
  // withdrawal -- money leaving the platform over M-Pesa B2C -- so it reuses
  // this table and its approval threshold rather than getting a second,
  // parallel payout system. `kind` tells the two apart; `booking_id` is the
  // cancelled booking being refunded (null for an ordinary payout). Added by
  // ALTER rather than in the CREATE above so databases that already shipped
  // payout_requests pick the columns up too.
  if (await has('payout_requests') && !await db.schema.hasColumn('payout_requests', 'kind')) {
    await db.schema.alterTable('payout_requests', t => {
      t.string('kind').notNullable().defaultTo('payout'); // payout | refund
      t.integer('booking_id').references('id').inTable('bookings');
      t.index(['kind']);
      t.index(['booking_id']);
    });
  }

  // Where each user's withdrawals go: an M-Pesa number, a Paybill (with the
  // account number at it) or a Till (server/payoutMethods.js). One row per
  // user; no row means their verified account phone, as before. changed_at
  // is when the destination last actually changed, which starts the hold
  // during which every withdrawal waits for an admin.
  if (!await has('payout_methods')) await db.schema.createTable('payout_methods', t => {
    t.increments('id');
    t.integer('user_id').notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
    t.string('method', 10).notNullable(); // mpesa | paybill | till
    t.string('phone', 15);
    t.string('business_number', 10);
    t.string('account_number', 20);
    t.string('account_name', 60);
    t.timestamp('changed_at');
    t.timestamps(true, true);
  });

  // A payout request records the destination it was sent to, frozen at
  // request time like every other money figure. destination_phone becomes
  // optional because a Paybill or Till payout has none. hold_reason says why
  // a payout waits for an admin: 'amount' (over the approval threshold) or
  // 'new_payout_details' (requested soon after the destination changed).
  if (await has('payout_requests') && !await db.schema.hasColumn('payout_requests', 'destination_type')) {
    await db.schema.alterTable('payout_requests', t => {
      t.string('destination_type', 10).notNullable().defaultTo('mpesa'); // mpesa | paybill | till
      t.string('destination_business_number', 10);
      t.string('destination_account_number', 20);
      t.string('hold_reason', 30);
    });
    await db.raw('ALTER TABLE payout_requests ALTER COLUMN destination_phone DROP NOT NULL');
  }

  // Landlords pay OMARI a recurring monthly premium for the rent-collection
  // feature rather than a per-payment commission -- rent itself is never cut.
  if (!await has('landlord_subscriptions')) await db.schema.createTable('landlord_subscriptions', t => {
    t.increments('id');
    t.integer('landlord_id').notNullable().unique();
    t.decimal('amount', 10, 2).notNullable();
    t.string('status').defaultTo('active'); // active | lapsed
    t.timestamp('next_charge_at');
    t.timestamp('last_charged_at');
    t.timestamps(true, true);
  });

  // One row per billing cycle for a landlord_subscriptions row -- needed
  // because ledger_transactions' idempotency key is (source_table, source_id,
  // type), so a recurring monthly charge can never key off the subscription's
  // own id directly (a second month's charge would be silently treated as a
  // duplicate of the first and never post). This is the same "per-event row"
  // shape rent_payments already uses (one row per period) for the same reason.
  if (!await has('landlord_subscription_charges')) await db.schema.createTable('landlord_subscription_charges', t => {
    t.increments('id');
    t.integer('subscription_id').notNullable().references('id').inTable('landlord_subscriptions');
    t.integer('landlord_id').notNullable();
    t.decimal('amount', 10, 2).notNullable();
    t.string('period').notNullable(); // 'YYYY-MM'
    t.string('status').defaultTo('pending'); // pending | paid | failed
    t.string('mpesa_ref');
    t.timestamps(true, true);
    t.unique(['subscription_id', 'period']);
  });

  // ── Subscriptions: December 2026 pricing (shared/plans.js) ────────────────
  // Platform-wide settings an admin can change without a deploy. The first is
  // free_until: the last day of the launch free period, during which agents
  // and landlords pay nothing for their plans and hosts pay no commission on
  // stays booked in that time (server/billing.js). The guest service fee is
  // still charged.
  if (!await has('platform_settings')) await db.schema.createTable('platform_settings', t => {
    t.string('key').primary();
    t.text('value');
    t.integer('updated_by');
    t.timestamps(true, true);
  });
  // Seeded once, by the first boot that has this table: two months from the
  // day this pricing goes live, not from the day the code was written. Never
  // overwrites a date already there (an admin may have moved it). Skipped in
  // tests, which set the period themselves when they need one, so every other
  // test sees standard pricing.
  if (process.env.NODE_ENV !== 'test') {
    await db('platform_settings')
      .insert({ key: 'free_until', value: freePeriodEnd(nairobiDateString()) })
      .onConflict('key').ignore();
  }

  // One row per agent or landlord who has ever paid. paid_through is the last
  // day their payments cover; the free period and their trial are worked out
  // from platform_settings and users.created_at, so nobody needs a row just
  // to be on a trial.
  if (!await has('subscriptions')) await db.schema.createTable('subscriptions', t => {
    t.increments('id');
    t.integer('user_id').notNullable().unique().references('id').inTable('users').onDelete('CASCADE');
    t.string('plan', 20).notNullable(); // agent_pro | landlord
    t.date('paid_through');
    t.string('billing_interval', 10); // month | year
    t.timestamps(true, true);
  });

  // One row per payment an agent or landlord starts from their dashboard,
  // charged by STK push through /api/mpesa/stk (source subscription_payments).
  // The amount is fixed by the server when the row is made; the period it
  // buys is fixed when the payment succeeds, from whatever is covered then, so
  // two payments always buy two periods.
  if (!await has('subscription_payments')) await db.schema.createTable('subscription_payments', t => {
    t.increments('id');
    t.integer('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('plan', 20).notNullable();
    t.string('billing_interval', 10).notNullable();
    t.integer('units'); // landlords: billable units when the payment was started
    t.decimal('amount', 12, 2).notNullable();
    t.string('status', 16).notNullable().defaultTo('pending'); // pending | paid | failed
    t.date('period_start');
    t.date('period_end');
    t.string('mpesa_ref');
    t.timestamp('paid_at');
    t.timestamps(true, true);
    t.index(['user_id', 'status']);
  });

  // Every Property Request an agent has claimed, kept even after they release
  // it, so a free agent's 3 replies a month can't be stretched by claiming,
  // reading the requester's number and releasing again.
  if (!await has('agent_request_claims')) await db.schema.createTable('agent_request_claims', t => {
    t.increments('id');
    t.integer('agent_id').notNullable();
    t.integer('request_id').notNullable();
    t.timestamp('claimed_at').notNullable().defaultTo(db.fn.now());
    t.unique(['agent_id', 'request_id']);
    t.index(['agent_id', 'claimed_at']);
  });

  // Seed the two singleton non-user accounts exactly once, idempotently.
  if (!await db('ledger_accounts').where({ owner_type: 'platform' }).first()) {
    await db('ledger_accounts').insert({ owner_type: 'platform', owner_id: null });
  }
  if (!await db('ledger_accounts').where({ owner_type: 'mpesa_suspense' }).first()) {
    await db('ledger_accounts').insert({ owner_type: 'mpesa_suspense', owner_id: null });
  }

  // Map Search's real listing pins and its "search area or landmark" box both
  // turn free text (a listing's county/town, or whatever a visitor types)
  // into coordinates via LocationIQ -- this caches that lookup by the exact
  // query text so the same place (many listings share a town) is only ever
  // looked up once, persisted across server restarts and shared by every
  // visitor, not just one session. `query` is the cache key, normalized
  // (lowercased, trimmed) by the route before every read and write.
  if (!await has('geocode_cache')) await db.schema.createTable('geocode_cache', t => {
    t.increments('id');
    t.string('query').notNullable().unique();
    t.decimal('lat', 10, 7).notNullable();
    t.decimal('lng', 10, 7).notNullable();
    t.timestamps(true, true);
  });

  // ── Leads from Meta (Facebook/Instagram lead forms) and, from phase 2,
  // WhatsApp. Leads from people without an OMARI account record where they
  // came from; see server/externalLeads.js and server/metaLeads.js.
  if (await has('leads')) {
    const leadCols = {
      meta_lead_id: t => t.string('meta_lead_id'),
      ad_id: t => t.string('ad_id'),
      form_id: t => t.string('form_id'),
      campaign: t => t.string('campaign'),
      ctwa_clid: t => t.string('ctwa_clid'),
      source_detail: t => t.string('source_detail'),
    };
    for (const [col, add] of Object.entries(leadCols)) {
      if (!await db.schema.hasColumn('leads', col)) await db.schema.alterTable('leads', add);
    }
  }

  // One row per Facebook Page an agent has connected. The Page token is
  // encrypted (server/metaTokens.js) and wiped on disconnect.
  if (!await has('agent_meta_connections')) await db.schema.createTable('agent_meta_connections', t => {
    t.increments('id');
    t.integer('agent_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('page_id').notNullable();
    t.string('page_name');
    t.text('encrypted_token');
    t.string('status').notNullable().defaultTo('active'); // active | disconnected | error
    t.string('last_error');
    t.timestamp('connected_at').defaultTo(db.fn.now());
    t.timestamp('last_lead_at');
    t.timestamps(true, true);
    t.unique(['agent_id', 'page_id']);
    t.index(['page_id', 'status']);
  });

  // Which of the agent's listings each lead form advertises, chosen by the
  // agent in the CRM; leads from that form are matched to it.
  if (!await has('meta_form_listings')) await db.schema.createTable('meta_form_listings', t => {
    t.increments('id');
    t.integer('agent_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('page_id').notNullable();
    t.string('form_id').notNullable();
    t.string('form_name');
    t.integer('listing_id').references('id').inTable('listings').onDelete('SET NULL');
    t.timestamps(true, true);
    t.unique(['agent_id', 'form_id']);
  });

  // Every webhook notification from Meta, recorded once by its own id so a
  // retried webhook never files a lead twice, with the outcome of filing it.
  if (!await has('meta_webhook_events')) await db.schema.createTable('meta_webhook_events', t => {
    t.increments('id');
    t.string('kind').notNullable();        // leadgen (phase 2 adds whatsapp_message)
    t.string('external_id').notNullable(); // Meta's leadgen_id / message id
    t.string('page_id');
    t.integer('agent_id');
    t.integer('lead_id');
    t.json('payload');
    t.string('status').notNullable().defaultTo('pending'); // pending | done | ignored | retry | failed
    t.integer('attempts').notNullable().defaultTo(0);
    t.string('error', 500);
    t.timestamps(true, true);
    t.unique(['kind', 'external_id']);
    t.index(['status']);
  });

  // ── WhatsApp chats into the CRM (server/whatsappLeads.js). An agent's
  // WhatsApp Business number, connected with Coexistence so they keep using
  // the app on their phone. The business token is encrypted
  // (server/metaTokens.js) and wiped on disconnect.
  if (!await has('agent_whatsapp_connections')) await db.schema.createTable('agent_whatsapp_connections', t => {
    t.increments('id');
    t.integer('agent_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('waba_id').notNullable();
    t.string('phone_number_id').notNullable();
    t.string('display_phone');
    t.string('verified_name');
    t.text('encrypted_token');
    t.string('status').notNullable().defaultTo('active'); // active | disconnected | error
    t.string('last_error');
    // Off until the agent turns it on: outside the free window after an ad
    // click, Meta charges the agent for every automated reply.
    t.boolean('auto_reply').notNullable().defaultTo(false);
    t.timestamp('connected_at').defaultTo(db.fn.now());
    t.timestamps(true, true);
    t.index(['phone_number_id', 'status']);
  });

  // One row per person chatting with an agent: their lead, when they last
  // wrote (WhatsApp only allows free-form replies within 24 hours of that),
  // and how far the auto-reply's questions have got.
  if (!await has('whatsapp_threads')) await db.schema.createTable('whatsapp_threads', t => {
    t.increments('id');
    t.integer('agent_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.integer('lead_id');
    t.string('customer_wa_id').notNullable();
    t.timestamp('last_inbound_at');
    t.string('qualifier_step'); // null | budget | area | move_in | done
    t.timestamps(true, true);
    t.unique(['agent_id', 'customer_wa_id']);
  });

  // Every message in or out, shown in the lead detail.
  if (!await has('whatsapp_messages')) await db.schema.createTable('whatsapp_messages', t => {
    t.increments('id');
    t.integer('agent_id').notNullable();
    t.integer('lead_id');
    t.integer('connection_id');
    t.string('direction').notNullable(); // in | out
    t.string('wa_message_id').notNullable().unique();
    t.string('msg_type');
    t.text('body');
    t.boolean('auto').notNullable().defaultTo(false);
    t.string('error', 300);
    t.timestamp('sent_at').defaultTo(db.fn.now());
    t.timestamps(true, true);
    t.index(['lead_id']);
  });

  if (await has('leads')) {
    if (!await db.schema.hasColumn('leads', 'move_in')) await db.schema.alterTable('leads', t => t.string('move_in'));
    if (!await db.schema.hasColumn('leads', 'auto_qualified_at')) await db.schema.alterTable('leads', t => t.timestamp('auto_qualified_at'));
  }

  // Conversions API: CRM progress reported back to Meta (server/capi.js),
  // one row per lead per event, with whether and when it was sent.
  if (!await has('capi_events')) await db.schema.createTable('capi_events', t => {
    t.increments('id');
    t.integer('lead_id').notNullable();
    t.integer('agent_id');
    t.string('kind').notNullable();        // crm | messaging
    t.string('event_name').notNullable();
    t.json('payload').notNullable();
    t.string('status').notNullable().defaultTo('pending'); // pending | retry | sent | failed
    t.integer('attempts').notNullable().defaultTo(0);
    t.string('last_error', 500);
    t.string('fbtrace_id');
    t.timestamp('next_attempt_at');
    t.timestamp('sent_at');
    t.timestamps(true, true);
    t.unique(['lead_id', 'event_name']);
    t.index(['status']);
  });

  console.log('✅ Extended database tables ready');
}

// Copies each provider's old hourly rate into the starting-price columns as a
// per-hour price, for rows that have a rate and no starting price yet. Called
// once by the migration above; exported so tests can prove the carry-over on
// rows they insert themselves.
export async function backfillProviderStartingPrices(conn) {
  // A table rebuilt by hand without the legacy column has nothing to copy.
  if (!await conn.schema.hasColumn('service_providers', 'hourly_rate')) return 0;
  return conn('service_providers')
    .whereNull('starting_price')
    .where('hourly_rate', '>', 0)
    .update({ starting_price: conn.ref('hourly_rate'), price_unit: 'hour' });
}
