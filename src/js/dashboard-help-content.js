// Plain-language help for every dashboard: what each page and each button
// is for. One file, so the words can be reviewed and changed in one place
// without touching the dashboards themselves (src/js/dashboard-help.js
// shows them).
//
// Per role:
//   name   -- shown in the guide's heading
//   guide  -- the first-visit walkthrough (also behind "How it works")
//   pages  -- which topic explains each dashboard view ("About this page")
//   topics -- { title, intro, items: [[button or section, what it does]] }
//
// Only describe what a button really does. A button that is still a
// placeholder is left out rather than explained as if it worked.

import { DEFAULT_STAY_COMMISSION_RATE, STAY_GUEST_SERVICE_FEE_RATE } from '../../shared/commission-rates.js';

// OMARI's fees as a share of what the guest pays, always paid when booking.
const BOOKING_FEE_SHARE = Math.ceil(((DEFAULT_STAY_COMMISSION_RATE + STAY_GUEST_SERVICE_FEE_RATE) / (1 + STAY_GUEST_SERVICE_FEE_RATE)) * 100);
const GUEST_FEE_ONLY_SHARE = Math.ceil((STAY_GUEST_SERVICE_FEE_RATE / (1 + STAY_GUEST_SERVICE_FEE_RATE)) * 100);

export const DASHBOARD_HELP = {
  landlord: {
    name: 'Landlord Dashboard',
    guide: [
      { title: 'Welcome to your Landlord Dashboard', body: 'This is where you run your rentals: your properties, your tenants, the rent they pay and the repairs they ask for. The menu (☰ on a phone) takes you to each part.' },
      { title: 'Add your properties and tenants', body: 'Start with ＋ Add Property at the top. Then add each tenant under Tenants. Each tenant can have a payment code to use when they pay rent, so their payment is matched to them.' },
      { title: 'Collect rent into your own Paybill', body: 'Under Rent Collection, connect your M-Pesa Paybill once. Rent goes straight to your Paybill. OMARI records each payment and matches it to the right tenant and month.' },
      { title: 'Stay on top of the month', body: 'Generate each month’s rent, remind tenants who haven’t paid, and log repairs under Maintenance. Income Statement and Analytics show how your properties are doing.' },
      { title: 'Help is on every page', body: 'Tap About this page at the top, or the ⓘ next to a section, to see what each button does. You can open this guide again any time from How it works.' },
    ],
    pages: {
      'ldp-dashboard': 'overview', 'ldp-properties': 'properties', 'ldp-tenants': 'tenants', 'ldp-rent': 'rent',
      'ldp-income-statement': 'income', 'ldp-analytics': 'analytics', 'ldp-docs': 'docs',
      'ldp-maintenance': 'maintenance', 'ldp-messages-v': 'messages', 'ldp-settings': 'settings', 'ldp-plan': 'plan',
    },
    topics: {
      overview: {
        title: 'Dashboard',
        intro: 'A summary of your rentals on one screen.',
        items: [
          ['Record Payment', 'Opens Rent Collection, where payments are matched to tenants.'],
          ['Add Tenant', 'Opens Tenants, so you can add someone to a unit.'],
          ['Log Request', 'Opens Maintenance, so you can record a repair.'],
          ['Total Properties and Occupied Units', 'How many properties you have, and how many units have a tenant in them.'],
          ['Monthly Income', 'Rent collected so far this month.'],
          ['Outstanding', 'Rent your tenants still owe.'],
          ['My Properties', 'Each property with how full it is and its rent. View All opens the full list.'],
          ['Occupancy', 'How many of your units have a tenant right now, and how many are vacant.'],
          ['Recent Activity', 'The latest things that happened, such as payments, new tenants and repair requests.'],
        ],
      },
      properties: {
        title: 'My Properties',
        intro: 'Every property you own, with its units and whether each is let or vacant.',
        items: [
          ['＋ Add Property', 'Saves a new property privately. Nobody else sees it until you list it.'],
          ['List on Platform', 'Puts the property in front of renters and buyers on OMARI, after OMARI reviews it.'],
          ['＋ Add Unit Type', 'Adds another kind of unit to the same property, for example a bedsitter and a one-bedroom.'],
          ['Edit', 'Changes a property’s or unit’s details and adds photos.'],
          ['Vacant only', 'Shows only units with no tenant, so you can see what to fill.'],
        ],
      },
      tenants: {
        title: 'Tenants',
        intro: 'The people renting your units, with what they owe and how to reach them.',
        items: [
          ['＋ Add Tenant', 'Adds a tenant to a unit. Their payment code is taken from the unit label if no one else is using it; otherwise set one yourself.'],
          ['Payment code', 'The code a tenant uses when paying, so OMARI can match the money to them.'],
          ['Invite', 'Sends the tenant a link to join OMARI, so they can see their documents and message you in the app.'],
        ],
      },
      rent: {
        title: 'Rent Collection',
        intro: 'Where rent is billed, received and matched to each tenant.',
        items: [
          ['Generate This Month’s Rent', 'Creates this month’s rent for every tenant, so you can see who has paid and who hasn’t.'],
          ['Your M-Pesa Paybill', 'Connect your Paybill once. Rent goes straight to it; OMARI only records payments and never holds your money.'],
          ['Match payments automatically', 'Matches each payment to rent using the tenant’s payment code, oldest unpaid month first.'],
          ['Needs attention', 'Payments OMARI couldn’t match on its own. Pick which tenant and month each one belongs to.'],
          ['Payments received', 'Every payment that came in. OMARI checks each one against your statement before it counts.'],
          ['Balance Overview', 'Money OMARI holds for you, if any, and what you can withdraw. Rent paid to your own Paybill goes straight to you, so it doesn’t show here.'],
          ['Remind unpaid', 'Sends a reminder to every tenant who hasn’t paid this month. You can also turn on automatic reminders.'],
        ],
      },
      paybill: {
        title: 'Your M-Pesa Paybill',
        intro: 'Rent goes straight to your own Paybill. OMARI records each payment and never holds your money.',
        items: [
          ['Paybill number', 'The business number your tenants pay to.'],
          ['Consumer key and secret', 'From your Paybill’s app on Safaricom’s Daraja portal, under My Apps. They let OMARI see payments to your Paybill.'],
          ['Connect Paybill', 'Saves the details and starts recording payments.'],
        ],
      },
      payments: {
        title: 'Payments received',
        intro: 'Every payment that came into your Paybill. OMARI checks each one against your statement before it counts.',
        items: [
          ['Matched to rent', 'Payments already counted against a tenant’s rent.'],
          ['Needs attention', 'Payments OMARI couldn’t match on its own, for example a code typed wrongly. Choose the tenant and month for each.'],
          ['Not fully matched', 'Payments only partly used, for example a payment bigger than what was owed.'],
        ],
      },
      balance: {
        title: 'Balance Overview',
        intro: 'Money OMARI holds for you, if any.',
        items: [
          ['Available', 'What you can withdraw to M-Pesa now.'],
          ['Pending (held)', 'Money that hasn’t cleared yet.'],
          ['Outstanding', 'Rent your tenants still owe.'],
          ['Withdraw', 'Sends your available balance to your M-Pesa.'],
        ],
      },
      income: {
        title: 'Income Statement',
        intro: 'Money in and money out, month by month and property by property.',
        items: [
          ['Property filter', 'Shows one property, or all of them together.'],
          ['Export CSV', 'Downloads the statement as a spreadsheet file, for your records or your accountant.'],
          ['Monthly Breakdown', 'Income, maintenance costs, your OMARI subscription and what’s left, for each month.'],
          ['Per-Property Breakdown', 'The same, split by property. Your subscription isn’t split, because it’s billed once per landlord.'],
        ],
      },
      analytics: {
        title: 'Analytics',
        intro: 'How full your properties are and how your income is moving.',
        items: [
          ['Current Occupancy', 'The share of your units that have a tenant today.'],
          ['Total Income (YTD)', 'Rent collected since the start of the year.'],
          ['Monthly Income', 'Rent collected in each of the last 8 months.'],
        ],
      },
      docs: {
        title: 'Documents',
        intro: 'Leases, receipts and other papers, kept in one place.',
        items: [
          ['＋ Upload', 'Adds a document.'],
          ['↓ Download', 'Opens a copy of the document.'],
          ['✉ Send', 'Sends the document to the tenants you pick. They get it by email, and in their own account once they’ve joined OMARI.'],
          ['✕', 'Deletes the document.'],
        ],
      },
      maintenance: {
        title: 'Maintenance',
        intro: 'Repairs your tenants need, from reported to fixed.',
        items: [
          ['＋ Log Request', 'Records a repair for a tenant, with how urgent it is.'],
          ['Priority', 'Low, Medium, High or Urgent, so the most pressing jobs stand out.'],
          ['Mark done', 'Closes the request once the repair is finished.'],
        ],
      },
      messages: {
        title: 'Messages',
        intro: 'Conversations with your tenants and with people asking about your listings.',
        items: [
          ['Tenants', 'Messages with your tenants. Send in the app or by email, or open WhatsApp or SMS on your phone with the message ready.'],
          ['Inquiries', 'Questions from people interested in your listings.'],
          ['Message all tenants', 'Sends one message to every tenant at once.'],
        ],
      },
      settings: {
        title: 'Settings',
        intro: 'Your details and which alerts you get.',
        items: [
          ['Profile', 'Your name, email and M-Pesa phone number.'],
          ['Notifications', 'Choose which alerts you get: rent received, overdue rent, repair requests, tenant messages and leases ending soon.'],
        ],
      },
      plan: {
        title: 'My Plan',
        intro: 'What OMARI costs you for managing your rentals.',
        items: [
          ['Your OMARI Plan', 'Your first unit is free; after that you pay per unit each month. It is free for everyone during the launch period.'],
          ['Pay', 'Pays for a month by M-Pesa. Paying early starts your paid month when the free time ends.'],
        ],
      },
    },
  },

  host: {
    name: 'Host Dashboard',
    guide: [
      { title: 'Welcome to your Host Dashboard', body: 'This is where you run your stays: the rooms guests book, their bookings, and the money you earn. The menu (☰ on a phone) takes you to each part.' },
      { title: 'Add your BnB or stay, then list it', body: 'Add your place and its room types with Add BnBs/Stays. Then go to Listings & Sharing, pick a room type and choose Configure Stay Listing so guests can book it.' },
      { title: 'Share your own booking link', body: 'Each listed room gets a direct booking link. Copy it or send it on WhatsApp to repeat guests and followers.' },
      { title: 'Bookings and payments', body: 'Bookings shows every booking. Under Payments & Deposits, choose whether guests pay in full or a deposit to book, and withdraw what you’ve earned to M-Pesa.' },
      { title: 'Extras that win bookings', body: 'Add bookable extras like a spa or a boat ride under Facilities. Run seasonal deals and add videos under Deals & Videos.' },
      { title: 'Help is on every page', body: 'Tap About this page at the top, or the ⓘ next to a section, to see what each button does. You can open this guide again from How it works.' },
    ],
    pages: {
      'hd-dashboard': 'overview', 'hd-sharing': 'sharing', 'hd-bookings': 'bookings', 'hd-facilities': 'facilities',
      'hd-promote': 'promote', 'hd-payments': 'payments', 'hd-pricing': 'pricing', 'hd-messages': 'messages',
    },
    topics: {
      messages: {
        title: 'Messages',
        intro: 'Your OMARI conversations with guests about your stays, in one inbox.',
        items: [
          ['Conversations', 'Each one shows who it’s with and what it’s about. A number means unread messages.'],
          ['Reply', 'Open a conversation, type below it and tap Send.'],
          ['Messages count', 'The number on Messages in the side menu is how many messages are waiting to be read.'],
        ],
      },
      overview: {
        title: 'Host Dashboard',
        intro: 'This month at a glance, and your properties.',
        items: [
          ['Gross this month', 'What guests paid for bookings this month.'],
          ['Net this month', 'What you keep this month after OMARI’s commission.'],
          ['Bookings and Occupancy', 'How many bookings you had this month, and how many of your nights were booked.'],
          ['Add BnBs/Stays', 'Adds a BnB or other stay with its room types.'],
        ],
      },
      sharing: {
        title: 'Listings & Sharing',
        intro: 'Turn a room type into a stay guests can book, and share its link.',
        items: [
          ['List on OMARI Stays', 'Pick a room type and who it’s best for, then Configure Stay Listing makes it bookable and creates its direct link.'],
          ['Your Direct Booking Link', 'A link straight to that room’s booking page.'],
          ['Copy Link', 'Copies the link, to paste anywhere.'],
          ['WhatsApp', 'Opens WhatsApp with the link ready to send.'],
        ],
      },
      bookings: {
        title: 'Bookings',
        intro: 'Every booking across your rooms, newest first, with what each guest has paid.',
        items: [
          ['Notify me of new bookings', 'Sends you an alert each time a guest books.'],
          ['Mark balance received', 'For a deposit booking: record that the guest paid the rest at check-in.'],
        ],
      },
      facilities: {
        title: 'Facilities',
        intro: 'Bookable extras guests can add to their stay, like a spa, a pool or a boat ride.',
        items: [
          ['Add a Facility', 'Adds an extra with its price, how it’s charged (per booking, night, guest or session) and photos.'],
          ['Hide / Unhide', 'Takes a facility off guests’ view without deleting it, or brings it back.'],
          ['Delete', 'Removes the facility.'],
        ],
      },
      promote: {
        title: 'Deals & Videos',
        intro: 'Ways to make your stays stand out to guests.',
        items: [
          ['Seasonal deals', 'A discount for set dates: a percentage off or a new nightly price. Guests see it on your stay.'],
          ['Videos', 'Add a YouTube, TikTok, Instagram or Facebook link so guests can see the place before booking.'],
          ['Remove', 'Takes a deal or video down.'],
        ],
      },
      deposit: {
        title: 'Deposit to book',
        intro: 'How much a guest pays through OMARI when they book. The rest is due by check-in, in the app or to you in person.',
        items: [
          ['Full payment', 'Guests pay everything when they book.'],
          ['50%, 30%, 20% or your own', 'Guests pay that share now and the rest by check-in. Type any whole number from 0 to 100 in the box to choose your own.'],
          ['0%', `Guests pay only OMARI’s booking fee (about ${BOOKING_FEE_SHARE}% of the total, or about ${GUEST_FEE_ONLY_SHARE}% while OMARI’s launch free period pauses your commission) to book, and everything you earn is due at check-in. If a guest doesn’t turn up, you’re paid nothing.`],
          ['Every booking', 'Your choice applies to every booking, however soon the stay starts. Changes apply to new bookings only.'],
        ],
      },
      balance: {
        title: 'Your balance',
        intro: 'What OMARI holds for you from bookings.',
        items: [
          ['Available to withdraw', 'Money you can send to your M-Pesa now.'],
          ['Held until check-in', 'Money for bookings whose guests haven’t checked in yet.'],
          ['Withdraw to M-Pesa', 'Sends your available balance to your M-Pesa.'],
        ],
      },
      payments: {
        title: 'Payments & Deposits',
        intro: 'How guests pay to book, and the money you’ve earned.',
        items: [
          ['Deposit to book', 'Choose full payment or a deposit when guests book.'],
          ['Your balance', 'What you can withdraw now and what’s held until check-in.'],
          ['Withdraw to M-Pesa', 'Sends your available balance to your M-Pesa.'],
        ],
      },
      pricing: {
        title: 'Pricing & Reports',
        intro: 'Check your rates and get your tax figures.',
        items: [
          ['Dynamic Pricing Check', 'Pick one of your stays to compare its nightly rate with similar stays nearby and see a suggested rate.'],
          ['Verification Tiers', 'Listed is what your stays are today. Verified and Select are badges still to come.'],
          ['Request Property Inspection', 'Asks OMARI to visit and inspect one of your stays. It doesn’t add a badge yet. Pick the stay and add a note if you like. Your requests and where they stand show underneath.'],
          ['KRA Tax Report', 'Pick a year and Generate to get your rental income for that year, for KRA self-assessment.'],
        ],
      },
    },
  },

  provider: {
    name: 'Provider Dashboard',
    guide: [
      { title: 'Welcome to your Provider Dashboard', body: 'This is where you run your service business on OMARI: the jobs customers send you, your services and prices, and what you earn.' },
      { title: 'Finish the setup steps', body: 'The Get ready to take jobs card lists what’s left, such as adding a service, your photos and your ID. Customers find and book you more once it’s done.' },
      { title: 'Add your services', body: 'Use ＋ Add a service to list a fixed-price service, for example a full house clean. OMARI reviews it before customers see it.' },
      { title: 'Answer requests quickly', body: 'New requests appear under Upcoming Service Requests. Send a quote or confirm, start the job, then mark it done. Quick replies keep your rating high.' },
      { title: 'Get paid', body: 'Your balance shows what you’ve earned. Withdraw sends it to your M-Pesa.' },
      { title: 'Help is on every page', body: 'Tap About this page at the top, or the ⓘ next to a section, to see what each button does. You can open this guide again from How it works.' },
    ],
    pages: { 'pd-dashboard': 'overview', 'pd-availability': 'availability', 'pd-portfolio': 'portfolio', 'pd-messages': 'messages' },
    topics: {
      messages: {
        title: 'Messages',
        intro: 'Your OMARI conversations with customers about your services, in one inbox.',
        items: [
          ['Conversations', 'Each one shows who it’s with and what it’s about. A number means unread messages.'],
          ['Reply', 'Open a conversation, type below it and tap Send.'],
          ['Messages count', 'The number on Messages in the side menu is how many messages are waiting to be read.'],
        ],
      },
      overview: {
        title: 'Provider Dashboard',
        intro: 'Your jobs, earnings and services in one place.',
        items: [
          ['Get ready to take jobs', 'The steps left before customers can find and book you. It goes away once they’re done.'],
          ['Available Balance', 'What you can withdraw now. Pending is money that hasn’t cleared yet.'],
          ['Withdraw', 'Sends your available balance to your M-Pesa.'],
          ['Export', 'Downloads your job history as a spreadsheet file.'],
          ['Rating', 'Your average from customer reviews. New providers show New until the first review.'],
          ['Upcoming Service Requests', 'Jobs customers sent you, with the next step for each.'],
          ['My Service Listings', 'Your fixed-price services. ＋ Add a service adds one; Edit changes one.'],
        ],
      },
      requests: {
        title: 'Upcoming Service Requests',
        intro: 'Jobs customers sent you. The button on each shows the next step.',
        items: [
          ['Submit Quote', 'Send your price for the job. The customer approves it before you start.'],
          ['Confirm', 'Accept a job at the price the customer chose.'],
          ['Decline', 'Turn down a job you can’t take.'],
          ['Start Job', 'Tell the customer you’ve started.'],
          ['Mark Done', 'Tell the customer the job is finished, so they can confirm it.'],
        ],
      },
      services: {
        title: 'My Service Listings',
        intro: 'Fixed-price services customers can book straight away.',
        items: [
          ['＋ Add a service', 'Adds a service with its price, how it’s charged and photos. OMARI reviews it before customers see it.'],
          ['Edit', 'Changes a service. It goes back for review after a change.'],
        ],
      },
      earnings: {
        title: 'Available Balance',
        intro: 'What you’ve earned through OMARI.',
        items: [
          ['Available', 'What you can withdraw now.'],
          ['Pending', 'Money that hasn’t cleared yet.'],
          ['Withdraw', 'Sends your available balance to your M-Pesa.'],
          ['Export', 'Downloads your job history as a spreadsheet file.'],
        ],
      },
      availability: {
        title: 'Availability & Skills',
        intro: 'Whether you’re taking new jobs, and what you do.',
        items: [
          ['Availability', 'Turn it off when you can’t take new jobs; customers can’t book you until you turn it back on.'],
          ['Verification', 'Upload your national ID or passport, and a trade permit or a certificate from an accredited institution for your trade. Once OMARI verifies both, customers see you’re verified and your services can go live.'],
          ['Top Skills', 'The skills customers find you by.'],
        ],
      },
      portfolio: {
        title: 'Portfolio',
        intro: 'Your past work, so customers can see what you do before they book.',
        items: [
          ['Add photos', 'Adds photos of jobs you’ve done (JPG, PNG or WebP).'],
          ['Add link', 'Adds a TikTok, YouTube or Instagram video of your work.'],
          ['Remove', 'Takes a photo or video down.'],
        ],
      },
    },
  },

  agent: {
    name: 'Agent CRM',
    guide: [
      { title: 'Welcome to your Agent CRM', body: 'This is where you run your agency work on OMARI: your leads, the viewings you book, the deals you close and your licence.' },
      { title: 'Track every lead', body: 'Add a lead with + Add Lead. Pipeline shows each one by stage; tap Next on a card to move it along, from first enquiry to closed.' },
      { title: 'Win buyers and renters', body: 'Property Requests are people describing what they want. Claim one to contact them. Free agents get 3 a month; Agent Pro is unlimited.' },
      { title: 'Viewings and commission', body: 'Book viewings with your leads under Viewings. Record deals under Commission. Agora Prasis Group agents withdraw commission there once OMARI approves it.' },
      { title: 'Get verified', body: 'Submit your EARB licence under EARB Licence. Once it’s checked, a Verified Agent badge shows on your profile and listings.' },
      { title: 'Help is on every page', body: 'Tap About this page at the top, or the ⓘ next to a section, to see what each button does. You can open this guide again from How it works.' },
    ],
    pages: {
      'crm-panel-pipeline': 'pipeline', 'crm-panel-leads': 'leads', 'crm-panel-viewings': 'viewings',
      'crm-panel-requests': 'requests', 'crm-panel-listings': 'listings', 'crm-panel-commission': 'commission',
      'crm-panel-earb': 'earb', 'crm-panel-performance': 'performance', 'crm-panel-market': 'market',
      'crm-panel-plan': 'plan', 'crm-panel-sources': 'sources', 'crm-panel-messages': 'messages',
    },
    topics: {
      messages: {
        title: 'Messages',
        intro: 'Your OMARI conversations with buyers and renters about your listings and property requests, in one inbox.',
        items: [
          ['Conversations', 'Each one shows who it’s with and what it’s about. A number means unread messages.'],
          ['Reply', 'Open a conversation, type below it and tap Send.'],
          ['Messages count', 'The number on Messages in the side menu is how many messages are waiting to be read.'],
        ],
      },
      pipeline: {
        title: 'Pipeline',
        intro: 'Every lead, in columns by stage: New Inquiry, Qualified, Viewing Booked, Viewed, Offer Made, then Closed or Lost.',
        items: [
          ['Next', 'Moves a lead to the next stage. OMARI suggests what to do at each one.'],
          ['+ Add Lead', 'Adds someone you’re working with: their name, contact and what they want.'],
        ],
      },
      sources: {
        title: 'Lead Sources',
        intro: 'Connect your Facebook Page and WhatsApp Business number, and the people who respond to your ads land in your pipeline on their own.',
        items: [
          ['Connect Facebook', 'Links your Facebook Page, and the Instagram account tied to it. Everyone who fills in one of your lead-form ads becomes a lead in New Inquiry, and you get an alert.'],
          ['Match forms to listings', 'Pick the listing each form advertises, so its leads arrive already matched to that listing.'],
          ['Connect WhatsApp', 'Links your WhatsApp Business number. You keep chatting from the app on your phone, and every new chat becomes a lead, matched to the listing when it came from your ad or an OMARI share link.'],
          ['Auto-reply to new chats', 'Off until you turn it on. It asks budget, area and move-in date with tap buttons and saves the answers. Meta charges your WhatsApp account for each reply outside the free window after an ad tap.'],
          ['Disconnect', 'Stops new leads from that Page or number straight away. Leads you already have stay in your CRM.'],
        ],
      },
      leads: {
        title: 'Leads',
        intro: 'All your leads as a list you can filter.',
        items: [
          ['Stage filter', 'Shows leads at one stage only.'],
          ['Source filter', 'Shows leads by where they came from: a Facebook or Instagram form, WhatsApp, an OMARI enquiry or share link, a referral, a listing, social media or direct.'],
          ['Search leads', 'The search box at the top finds a lead by name.'],
        ],
      },
      viewings: {
        title: 'Viewings',
        intro: 'Property viewings you’ve booked with leads.',
        items: [
          ['Schedule a Viewing', 'Pick a lead, the listing and a time.'],
          ['✓ Completed / No-show', 'Record how the viewing went. Completed moves the lead to Viewed.'],
          ['Viewing Stats', 'How many viewings were scheduled, completed or missed.'],
        ],
      },
      requests: {
        title: 'Property Requests',
        intro: 'Buyers and renters describing what they’re looking for. Claiming one is how you reach them.',
        items: [
          ['Claim request', 'Take the request on, so you can contact the person about properties that fit. Free agents get 3 a month; Agent Pro is unlimited.'],
          ['Release', 'Let a request go, so another agent can take it.'],
        ],
      },
      listings: {
        title: 'My Listings',
        intro: 'Properties you’ve listed on OMARI.',
        items: [
          ['+ New Listing', 'Lists a new property for sale or rent.'],
          ['Unlist', 'Takes a listing off OMARI without deleting it. Its photos, enquiries and bookings stay.'],
          ['Relist', 'Puts an unlisted listing back: live again if it was live, or back to review if it was waiting.'],
        ],
      },
      commission: {
        title: 'Commission',
        intro: 'What you’ve earned and what’s on the way.',
        items: [
          ['Available Balance', 'What you can withdraw now. Pending (held) is money not cleared yet.'],
          ['Withdraw', 'Agora Prasis Group agents: sends your available balance to your M-Pesa. Other agents collect commission from their clients directly.'],
          ['Export CSV', 'Downloads your commission records as a spreadsheet file.'],
          ['+ Record a Deal', 'Records a sale, rental or stay you closed, with the price and your rate. For Agora Prasis Group agents it shows as expected income until OMARI approves it; for other agents it is your own record.'],
        ],
      },
      earb: {
        title: 'EARB Licence',
        intro: 'Practising as an estate agent in Kenya needs an EARB licence. Verifying it here earns you the Verified Agent badge and makes you a featured agent on OMARI, unless OMARI admin has already approved featuring for you.',
        items: [
          ['Your ID document', 'Upload your national ID or passport before you list. You can list while OMARI reviews it; a rejected ID needs a new upload. Only you and OMARI’s reviewers can see it.'],
          ['Submit for Verification', 'Sends your licence number and dates for OMARI to check.'],
          ['Licence Status', 'Whether your licence is waiting, verified or needs attention, and whether you’re a featured agent.'],
          ['Renewal Reminders', 'Once your expiry date is in, you’re reminded before it runs out.'],
        ],
      },
      performance: {
        title: 'Performance',
        intro: 'How your work is going: leads, viewings, closed deals, how many leads turn into deals, and where your leads come from.',
        items: [],
      },
      market: {
        title: 'Market Intel',
        intro: 'A comparative market analysis (CMA) for an area: comparable listings and price ranges. Check the note at the top of the page for whether the figures are live.',
        items: [
          ['Generate CMA', 'Pick an area to see comparable listings there.'],
        ],
      },
      plan: {
        title: 'Plan & Billing',
        intro: 'What’s free for every agent, what Agent Pro adds, and paying for it.',
        items: [],
      },
    },
  },

  buyer: {
    name: 'Your Dashboard',
    guide: [
      { title: 'Welcome to your dashboard', body: 'This is your home on OMARI: the places you’ve saved, the requests you’ve posted and the stays you’ve booked.' },
      { title: 'Save and compare', body: 'Tap ♡ on any property to save it. Saved Properties keeps them together, and you can compare up to three side by side.' },
      { title: 'Tell agents what you want', body: 'Post a Property Request with what you’re looking for and your budget. Agents with a match reach out to you.' },
      { title: 'Your bookings', body: 'Stays you’ve booked show at the top, with what you’ve paid and anything still due.' },
      { title: 'Help on this page', body: 'Tap About this page at the top, or the ⓘ next to a section, to see what it’s for. You can open this guide again from How it works.' },
    ],
    pages: {},
    topics: {
      bookings: {
        title: 'Your bookings',
        intro: 'Stays and other bookings you’ve made, with what you’ve paid.',
        items: [
          ['Pay', 'Pays what’s due on a booking with M-Pesa.'],
        ],
      },
      overview: {
        title: 'Your Dashboard',
        intro: 'Your home on OMARI. Tap a box to open it.',
        items: [
          ['Browse Properties', 'Opens homes, land and stays on OMARI.'],
          ['My Requests', 'What you’ve asked agents to find for you, and posting a new request.'],
          ['Saved Properties', 'Places you saved with ♡.'],
          ['My Enquiries', 'Questions you’ve sent about listings.'],
          ['Messages', 'Your conversations with agents, landlords and hosts.'],
          ['Recently Viewed', 'How many properties you’ve opened lately.'],
        ],
      },
      recent: {
        title: 'Recently Viewed',
        intro: 'Properties you opened lately, so you can go back to them.',
        items: [
          ['Clear', 'Empties the list.'],
        ],
      },
      quickstart: {
        title: 'Quick Start',
        intro: 'Shortcuts to the things most people do next.',
        items: [
          ['Post a Property Request', 'Tell agents what you want and your budget.'],
          ['Search by Map', 'Find properties on a map of the area you want.'],
          ['Mortgage Calc', 'Work out monthly payments for a price, deposit and loan term.'],
        ],
      },
    },
  },
};

// The topic for the dashboard view that's showing, or the dashboard's own
// overview when a view has no topic of its own.
export function pageTopicKey(role, viewId) {
  const help = DASHBOARD_HELP[role];
  if (!help) return null;
  return help.pages[viewId] || (help.topics.overview ? 'overview' : null);
}
