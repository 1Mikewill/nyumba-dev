import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { sendPushToUser } from '../webPush.js';
import { shouldNotify } from '../notificationPreferences.js';
import { reportError } from '../errors.js';

const router = Router();
let io = null;

function positiveId(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function setMessagesSocketIO(socketIO) {
  io = socketIO;
}

export async function publishMessageCreated({ id, sender_id, recipient_id, listing_id, provider_id, request_id }) {
  try {
    io?.to(`user:${recipient_id}`).emit('message:new', {
      id, sender_id, recipient_id, listing_id, provider_id, request_id,
    });
  } catch (err) {
    reportError(err, { route: 'message:new socket', userId: sender_id });
  }

  // New messages don't go to the notifications bell any more -- they're
  // counted on the Messages button instead (GET /unread-count below, kept
  // live by the message:new event above). A phone push still goes out, so a
  // message isn't missed while OMARI is closed, under the same per-user
  // setting that used to gate the bell entry. Sent straight to the push
  // service rather than through notifyUser(), which would also write the
  // bell row this replaces.
  try {
    if (await shouldNotify(db, recipient_id, 'new_tenant_message')) {
      const sender = await db('users').where({ id: sender_id }).first();
      const origin = process.env.ALLOWED_ORIGIN || 'http://localhost:5173';
      await sendPushToUser(recipient_id, {
        title: 'OMARI',
        body: `${sender?.name || 'Someone'} sent you a message`,
        url: `${origin}/?notif=messages`,
      }).catch(err => console.error(`Push notification failed for user ${recipient_id}:`, err.message || err));
    }
  } catch (err) {
    reportError(err, { route: 'message:new push', userId: sender_id });
  }
}

const sendMessageLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  keyGenerator: req => String(req.user.id),
  message: { error: 'Too many messages. Please try again later.' },
});

// GET /api/messages/unread-count — how many messages are waiting for the
// signed-in user, for the red count on the Messages button. A single count
// query, so the nav can refresh it often without loading the whole inbox.
router.get('/unread-count', requireAuth, async (req, res) => {
  try {
    const row = await db('messages').where({ recipient_id: req.user.id, read: false }).count('* as count').first();
    res.json({ count: Number(row?.count) || 0 });
  } catch (err) { reportError(err, { route: 'GET /api/messages/unread-count', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/messages — all messages involving the authenticated user
router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await db('messages as m')
      .leftJoin('users as sender', 'm.sender_id', 'sender.id')
      .leftJoin('users as recipient', 'm.recipient_id', 'recipient.id')
      .leftJoin('listings as l', 'm.listing_id', 'l.id')
      .leftJoin('service_providers as sp', 'm.provider_id', 'sp.id')
      .leftJoin('requests as property_request', 'm.request_id', 'property_request.id')
      .where(query => query
        .where('m.recipient_id', req.user.id)
        .orWhere('m.sender_id', req.user.id))
      .andWhere(query => query
        .whereNull('m.request_id')
        .orWhere('property_request.user_id', req.user.id)
        .orWhere('property_request.claimed_by_agent_id', req.user.id))
      .orderBy('m.created_at', 'asc')
      .select(
        'm.*',
        'sender.name as sender_name',
        'recipient.name as recipient_name',
        'l.title as listing_title',
        'l.type as listing_type',
        'sp.name as provider_name',
      );
    res.json(rows);
  } catch (err) { reportError(err, { route: 'GET /api/messages', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// POST /api/messages
router.post('/', requireAuth, sendMessageLimit, async (req, res) => {
  try {
    const {
      recipient_id,
      listing_id: rawListingId,
      provider_id: rawProviderId,
      request_id: rawRequestId,
      body: rawBody,
    } = req.body;
    const recipientId = positiveId(recipient_id);
    const listingId = rawListingId == null || rawListingId === '' ? null : positiveId(rawListingId);
    const providerId = rawProviderId == null || rawProviderId === '' ? null : positiveId(rawProviderId);
    const requestId = rawRequestId == null || rawRequestId === '' ? null : positiveId(rawRequestId);
    const body = typeof rawBody === 'string' ? rawBody.trim() : '';
    if (recipientId === null || !body) {
      return res.status(400).json({ error: 'recipient_id and a non-empty body are required' });
    }
    if (body.length > 4000) return res.status(400).json({ error: 'Message must be 4000 characters or fewer' });
    if (rawListingId != null && rawListingId !== '' && listingId === null) {
      return res.status(400).json({ error: 'Invalid listing_id' });
    }
    if (rawProviderId != null && rawProviderId !== '' && providerId === null) {
      return res.status(400).json({ error: 'Invalid provider_id' });
    }
    if (rawRequestId != null && rawRequestId !== '' && requestId === null) {
      return res.status(400).json({ error: 'Invalid request_id' });
    }
    if ([listingId, providerId, requestId].filter(value => value !== null).length > 1) {
      return res.status(400).json({ error: 'Choose a listing, service provider, or property request' });
    }
    if (recipientId === req.user.id) return res.status(400).json({ error: 'You cannot message yourself' });

    const existingThread = await db('messages')
      .where({ listing_id: listingId, provider_id: providerId, request_id: requestId })
      .andWhere(query => query
        .where({ sender_id: req.user.id, recipient_id: recipientId })
        .orWhere({ sender_id: recipientId, recipient_id: req.user.id }))
      .first();
    let propertyRequest = null;
    if (requestId !== null) {
      propertyRequest = await db('requests').where({ id: requestId }).first();
      if (!propertyRequest) return res.status(404).json({ error: 'Property request not found' });
      if (propertyRequest.status !== 'open') {
        return res.status(409).json({ error: 'This property request is no longer open' });
      }
      const requesterToAgent = Number(propertyRequest.user_id) === req.user.id &&
        Number(propertyRequest.claimed_by_agent_id) === recipientId;
      const agentToRequester = req.user.role === 'agent' &&
        Number(propertyRequest.claimed_by_agent_id) === req.user.id &&
        Number(propertyRequest.user_id) === recipientId;
      if (!requesterToAgent && !agentToRequester) {
        return res.status(403).json({ error: 'Only the requester and the agent who currently claims this request can message each other' });
      }
    }
    if (!existingThread) {
      if (requestId === null && listingId === null && providerId === null) {
        // No listing/provider/request anchor -- the one remaining legitimate
        // case is messaging a verified agent directly from their public
        // profile or the home dashboard's agent card, same trust level
        // already given to a live listing's agent or a verified provider.
        const agent = await db('agents').where({ user_id: recipientId, verified: true }).first();
        if (!agent) {
          return res.status(403).json({ error: 'Start a conversation from a listing, provider profile, claimed property request, or a verified agent profile' });
        }
      } else if (requestId === null && listingId !== null) {
        const listing = await db('listings')
          .where({ id: listingId, status: 'live', agent_id: recipientId })
          .first();
        if (!listing) {
          return res.status(403).json({ error: 'You can only start a conversation with the contact for a live listing' });
        }
      } else if (requestId === null) {
        // Any verified provider -- the same set the public provider list
        // shows. A provider who has switched their availability off (or is on
        // a job) is still listed, marked "Not available", and can still be
        // messaged, e.g. to ask when they're free; only booking is blocked.
        const provider = await db('service_providers')
          .where({ id: providerId, user_id: recipientId, verified: true })
          .first();
        if (!provider) {
          return res.status(403).json({ error: 'You can only start a conversation with a verified service provider' });
        }
      }
    }

    const [{ id }] = await db('messages').insert({
      sender_id: req.user.id, recipient_id: recipientId, listing_id: listingId,
      provider_id: providerId, request_id: requestId, body,
    }).returning('id');
    await publishMessageCreated({
      id, sender_id: req.user.id, recipient_id: recipientId,
      listing_id: listingId, provider_id: providerId, request_id: requestId,
    });
    res.status(201).json({ id });
  } catch (err) { reportError(err, { route: 'POST /api/messages', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/messages/:id/read -- fetches first so a bad or foreign id gets
// a real 404 instead of a false 200 (WI-16); scoped to id+recipient_id only,
// not read:false, so re-marking an already-read message still succeeds.
router.patch('/:id/read', requireAuth, async (req, res) => {
  try {
    const msg = await db('messages').where({ id: req.params.id, recipient_id: req.user.id }).first();
    if (!msg) return res.status(404).json({ error: 'Message not found' });
    await db('messages').where({ id: msg.id }).update({ read: true });
    res.json({ message: 'Marked as read' });
  } catch (err) { reportError(err, { route: 'PATCH /api/messages/:id/read', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
