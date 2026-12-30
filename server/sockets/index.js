import { Server } from 'socket.io';
import { db } from '../db.js';
import { can, accessFor } from '../owner.js';
import { verifySessionToken } from '../middleware/auth.js';
import { saveJobPosition, SHARING_STATUSES } from '../jobPosition.js';

// Same revocation check requireAuth uses for HTTP requests (middleware/auth.js)
// -- a socket connection is long-lived, so a token that got revoked (password
// reset, suspension) after the socket opened would otherwise keep working
// until the browser tab closes.
export async function authenticateSocket(socket, next) {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('No token provided'));
    const payload = verifySessionToken(token);
    const user = await db('users').where({ id: payload.id }).select('token_version', 'suspended').first();
    if (!user || (payload.token_version || 0) !== (user.token_version || 0)) {
      return next(new Error('Invalid or expired token'));
    }
    if (user.suspended) return next(new Error('Account suspended'));
    socket.user = payload;
    next();
  } catch {
    next(new Error('Invalid or expired token'));
  }
}

// Same three-way ownership check PATCH /bookings/:id/status already uses --
// only the customer who booked it, the assigned provider, or an admin may
// join a booking's live room (join, not just watch: this also gates who can
// ever see a provider's real-time GPS position).
export async function userCanJoinBooking(user, bookingId) {
  const booking = await db('service_bookings').where({ id: bookingId }).first();
  if (!booking) return false;
  // An admin may watch a job only with the services switch, checked now (not from sign-in time).
  if (user.role === 'admin' && can({ access: await accessFor(user.id) }, 'services.view')) return true;
  if (booking.customer_id === user.id) return true;
  const provider = booking.provider_id
    ? await db('service_providers').where({ id: booking.provider_id }).first()
    : null;
  return !!(provider && provider.user_id === user.id);
}

// The running socket server, so a change to someone's permissions can take effect
// on a connection that is already open (a room, once joined, would otherwise last
// until they disconnect).
let socketServer = null;
export function useSocketServer(io) { socketServer = io; }

// Takes someone out of the ops room and every live job room. Used when an admin's
// permissions or role change: whatever they may still watch, they join again, and
// that join is checked fresh.
export async function dropAdminRooms(userId) {
  if (!socketServer || !userId) return;
  for (const socket of await socketServer.in(`user:${userId}`).fetchSockets()) {
    for (const room of [...socket.rooms]) {
      if (room === 'ops' || room.startsWith('booking:')) socket.leave(room);
    }
  }
}

// The ops board room: an admin with the ops switch (or the owner), checked now, not from sign-in time.
export async function userCanJoinOps(user) {
  return user.role === 'admin' && can({ access: await accessFor(user.id) }, 'ops.use');
}

export function initSockets(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: process.env.NODE_ENV === 'production' ? process.env.ALLOWED_ORIGIN : '*' },
  });

  useSocketServer(io);
  io.use(authenticateSocket);

  io.on('connection', socket => {
    socket.join(`user:${socket.user.id}`);

    socket.on('booking:join', async (bookingId, ack) => {
      try {
        if (!(await userCanJoinBooking(socket.user, bookingId))) {
          return ack?.({ ok: false, error: 'Not your booking' });
        }
        socket.join(`booking:${bookingId}`);
        ack?.({ ok: true });
      } catch (err) { ack?.({ ok: false, error: err.message }); }
    });

    socket.on('booking:leave', bookingId => {
      socket.leave(`booking:${bookingId}`);
    });

    // Ops dashboard: one shared room, admin-only (it's an internal project
    // tracker, not per-user data like the booking rooms above), so routes/ops.js
    // can broadcast work-item changes with a single io.to('ops').emit(...).
    socket.on('ops:join', async (_arg, ack) => {
      try {
        if (!(await userCanJoinOps(socket.user))) return ack?.({ ok: false, error: 'Admins only' });
        socket.join('ops');
        ack?.({ ok: true });
      } catch (err) { ack?.({ ok: false, error: 'Admins only' }); }
    });

    socket.on('ops:leave', () => {
      socket.leave('ops');
    });

    socket.on('location:update', async ({ bookingId, lat, lng }, ack) => {
      try {
        if (socket.user.role !== 'provider') return ack?.({ ok: false, error: 'Providers only' });
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return ack?.({ ok: false, error: 'Invalid coordinates' });
        const provider = await db('service_providers').where({ user_id: socket.user.id }).first();
        if (!provider) return ack?.({ ok: false, error: 'Not a registered provider' });

        const booking = await db('service_bookings').where({ id: bookingId }).first();
        if (!booking || booking.provider_id !== provider.id) {
          return ack?.({ ok: false, error: 'Not your booking' });
        }
        if (!SHARING_STATUSES.includes(booking.status)) {
          return ack?.({ ok: false, error: `Cannot update location while status is ${booking.status}` });
        }

        const now = new Date();
        if (!(await saveJobPosition(provider.id, booking.id, lat, lng, now))) {
          return ack?.({ ok: false, error: 'This job has ended' });
        }

        io.to(`booking:${bookingId}`).emit('provider:location', { bookingId: Number(bookingId), lat, lng, at: now });
        ack?.({ ok: true });
      } catch (err) { ack?.({ ok: false, error: err.message }); }
    });
  });

  return io;
}
