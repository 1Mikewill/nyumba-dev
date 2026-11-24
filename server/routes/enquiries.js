import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import { publishMessageCreated } from './messages.js';
import { createLeadForAgent } from '../leads.js';

const router = Router();

const propertyEnquiryLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: req => String(req.user.id),
  message: { error: 'Too many enquiries. Please try again later.' },
});

function optionalText(value, field, maxLength) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw new Error(`${field} must be text`);
  const text = value.trim();
  if (text.length > maxLength) throw new Error(`${field} must be ${maxLength} characters or fewer`);
  return text || null;
}

function validDate(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? false : value;
}

router.get('/property', requireAuth, async (req, res) => {
  try {
    const rows = await db('property_enquiries as pe')
      .join('listings as l', 'pe.listing_id', 'l.id')
      .join('users as sender', 'pe.sender_id', 'sender.id')
      .join('users as recipient', 'pe.recipient_id', 'recipient.id')
      .join('messages as m', 'pe.message_id', 'm.id')
      .where(query => query
        .where('pe.sender_id', req.user.id)
        .orWhere('pe.recipient_id', req.user.id))
      .orderBy('pe.created_at', 'desc')
      .select(
        'pe.id', 'pe.listing_id', 'pe.sender_id', 'pe.recipient_id', 'pe.message_id',
        'pe.message', 'pe.phone', 'pe.move_in_date', 'pe.lease_duration_months', 'pe.created_at',
        'm.read as message_read',
        'l.title as listing_title', 'l.type as listing_type', 'l.county as listing_county', 'l.town as listing_town',
        'sender.name as sender_name', 'recipient.name as recipient_name',
      );
    res.json(rows);
  } catch (err) {
    reportError(err, { route: 'GET /api/enquiries/property', userId: req.user.id });
    res.status(500).json({ error: 'Unable to load enquiries' });
  }
});

router.post('/property', requireAuth, propertyEnquiryLimit, async (req, res) => {
  try {
    const rawListingId = req.body?.listing_id;
    const listingId = typeof rawListingId === 'number' || (typeof rawListingId === 'string' && /^\d+$/.test(rawListingId))
      ? Number(rawListingId)
      : NaN;
    const type = req.body?.type;
    if (!Number.isSafeInteger(listingId) || listingId <= 0) {
      return res.status(400).json({ error: 'A valid listing_id is required' });
    }
    if (!['rent', 'buy', 'land'].includes(type)) {
      return res.status(400).json({ error: 'Enquiries are available for rentals, properties for sale, and land' });
    }
    if (type !== 'rent' && (
      (req.body.move_in_date != null && req.body.move_in_date !== '')
      || (req.body.lease_duration_months != null && req.body.lease_duration_months !== '')
    )) {
      return res.status(400).json({ error: 'Move-in date and lease duration apply to rental enquiries only' });
    }

    let message;
    let phone;
    let moveInDate;
    let leaseDuration;
    try {
      message = optionalText(req.body.message, 'Message', 1000);
      phone = optionalText(req.body.phone, 'Phone', 40);
      moveInDate = type === 'rent' ? validDate(req.body.move_in_date) : null;
      const rawLeaseDuration = req.body.lease_duration_months;
      if (type === 'rent' && rawLeaseDuration != null && rawLeaseDuration !== '') {
        if (typeof rawLeaseDuration !== 'number' && typeof rawLeaseDuration !== 'string') {
          throw new Error('Lease duration must be a number of months');
        }
        leaseDuration = Number(rawLeaseDuration);
      } else {
        leaseDuration = null;
      }
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    if (phone && (phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15)) {
      return res.status(400).json({ error: 'Enter a valid phone number or leave it blank' });
    }
    if (moveInDate === false) {
      return res.status(400).json({ error: 'Enter a valid preferred move-in date' });
    }
    if (moveInDate && moveInDate < new Date().toISOString().slice(0, 10)) {
      return res.status(400).json({ error: 'Preferred move-in date cannot be in the past' });
    }
    if (leaseDuration !== null && (!Number.isInteger(leaseDuration) || leaseDuration < 1 || leaseDuration > 120)) {
      return res.status(400).json({ error: 'Lease duration must be between 1 and 120 months' });
    }

    const listing = await db('listings as l')
      .leftJoin('users as contact', 'l.agent_id', 'contact.id')
      .where({ 'l.id': listingId, 'l.status': 'live', 'l.type': type })
      .select(
        'l.id', 'l.title', 'l.agent_id', 'l.property_type', 'l.county', 'l.price',
        'contact.name as contact_name', 'contact.role as contact_role',
      )
      .first();
    if (!listing) return res.status(404).json({ error: 'This live listing could not be found' });
    if (!listing.agent_id || !listing.contact_name) {
      return res.status(409).json({ error: 'This listing has no available contact for enquiries' });
    }
    if (Number(listing.agent_id) === Number(req.user.id)) {
      return res.status(400).json({ error: 'You cannot enquire about your own listing' });
    }

    const kind = type === 'rent' ? 'rental' : type === 'land' ? 'land' : 'property';
    const body = [
      `I'm interested in this ${kind}: ${listing.title}.`,
      ...(message ? [`Message: ${message}`] : []),
      ...(phone ? [`Phone: ${phone}`] : []),
      ...(moveInDate ? [`Preferred move-in date: ${moveInDate}`] : []),
      ...(leaseDuration ? [`Lease duration: ${leaseDuration} months`] : []),
    ].join('\n');

    const enquiry = await db.transaction(async trx => {
      const [{ id: messageId }] = await trx('messages').insert({
        sender_id: req.user.id,
        recipient_id: listing.agent_id,
        listing_id: listing.id,
        provider_id: null,
        body,
      }).returning('id');
      const [{ id }] = await trx('property_enquiries').insert({
        listing_id: listing.id,
        sender_id: req.user.id,
        recipient_id: listing.agent_id,
        message_id: messageId,
        message,
        phone,
        move_in_date: moveInDate,
        lease_duration_months: leaseDuration,
      }).returning('id');
      return { id, messageId };
    });

    if (listing.contact_role === 'agent') {
      await createLeadForAgent(db, {
        agentId: listing.agent_id,
        buyerId: req.user.id,
        source: 'listing',
        propertyType: listing.property_type,
        preferredLocation: listing.county,
        budgetMin: Number(listing.price),
        budgetMax: Number(listing.price),
        matchedListingId: listing.id,
        notes: `Enquired about "${listing.title}" via the website.`,
        phone,
      }).catch(err => reportError(err, { route: 'POST /api/enquiries/property (create agent lead)', userId: req.user.id }));
    }

    await publishMessageCreated({
      id: enquiry.messageId, sender_id: req.user.id, recipient_id: listing.agent_id,
      listing_id: listing.id, provider_id: null,
    });
    res.status(201).json(enquiry);
  } catch (err) {
    reportError(err, { route: 'POST /api/enquiries/property', userId: req.user.id });
    res.status(500).json({ error: 'Unable to send enquiry' });
  }
});

router.post('/', async (req, res) => {
  try {
    const { listing_id, name, email, phone, message } = req.body;
    if (!listing_id || !name || !phone) {
      return res.status(400).json({ error: 'listing_id, name and phone required' });
    }
    const [{ id }] = await db('enquiries').insert({ listing_id, name, email, phone, message }).returning('id');
    res.status(201).json({ id, message: 'Enquiry sent. Agent will contact you within 2 hours.' });
  } catch (err) { reportError(err, { route: 'POST /api/enquiries', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

export default router;
