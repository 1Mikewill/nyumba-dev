import knex from 'knex';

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

  if (!await has('messages')) await db.schema.createTable('messages', t => {
    t.increments('id'); t.integer('sender_id'); t.integer('recipient_id');
    t.integer('listing_id'); t.text('body').notNullable();
    t.boolean('read').defaultTo(false); t.timestamps(true, true);
  });

  if (!await has('maintenance')) await db.schema.createTable('maintenance', t => {
    t.increments('id'); t.integer('listing_id'); t.integer('tenant_id');
    t.integer('landlord_id'); t.string('title').notNullable(); t.text('description');
    t.string('priority').defaultTo('medium'); t.string('status').defaultTo('new');
    t.string('assigned_to'); t.decimal('cost', 10, 2); t.timestamps(true, true);
  });

  if (!await has('mpesa_transactions')) await db.schema.createTable('mpesa_transactions', t => {
    t.increments('id'); t.string('checkout_request_id').unique();
    t.string('merchant_request_id'); t.string('phone').notNullable();
    t.decimal('amount', 10, 2).notNullable(); t.string('description');
    t.integer('booking_id'); t.string('status').defaultTo('pending');
    t.string('mpesa_receipt'); t.json('raw_callback'); t.timestamps(true, true);
  });

  // Records who did what in the admin dashboard -- e.g. "which admin approved
  // this listing" was previously unanswerable even though req.user.id was
  // available at every call site, it just never got written down anywhere.
  if (!await has('admin_audit_log')) await db.schema.createTable('admin_audit_log', t => {
    t.increments('id'); t.integer('admin_id').notNullable();
    t.string('action').notNullable(); t.string('target_type').notNullable();
    t.integer('target_id'); t.json('details'); t.timestamps(true, true);
  });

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
    t.string('status').defaultTo('pending'); // pending, confirmed, completed, ghosted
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
    t.string('status').defaultTo('pending'); // pending, paid, overdue
    t.date('expected_date');
    t.date('paid_date');
    t.string('mpesa_ref');
    t.text('notes');
    t.timestamps(true, true);
  });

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
  // Existing databases predate the rejection_reason column -- add it if missing.
  if (await has('agent_licences') && !await db.schema.hasColumn('agent_licences', 'rejection_reason')) {
    await db.schema.alterTable('agent_licences', t => { t.text('rejection_reason'); });
  }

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
    t.decimal('direct_booking_rate', 5, 3).defaultTo(0.03); // 3% commission
    t.timestamps(true, true);
  });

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
    t.timestamps(true, true);
  });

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

  console.log('✅ Extended database tables ready');
}
