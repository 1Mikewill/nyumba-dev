import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { db } from '../db.js';

// Same revocation check requireAuth uses for HTTP requests (middleware/auth.js)
// -- a socket connection is long-lived, so a token that got revoked (password
// reset, suspension) after the socket opened would otherwise keep working
// until the browser tab closes.
async function authenticateSocket(socket, next) {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('No token provided'));
    const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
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
async function userCanJoinBooking(user, bookingId) {
  const booking = await db('service_bookings').where({ id: bookingId }).first();
  if (!booking) return false;
  if (user.role === 'admin') return true;
  if (booking.customer_id === user.id) return true;
  const provider = booking.provider_id
    ? await db('service_providers').where({ id: booking.provider_id }).first()
    : null;
  return !!(provider && provider.user_id === user.id);
}

export function initSockets(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: process.env.NODE_ENV === 'production' ? process.env.ALLOWED_ORIGIN : '*' },
  });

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
    socket.on('ops:join', (_arg, ack) => {
      if (socket.user.role !== 'admin') return ack?.({ ok: false, error: 'Admins only' });
      socket.join('ops');
      ack?.({ ok: true });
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
        // 'accepted': the provider is on the way to see an open request's job.
        if (!['accepted', 'confirmed', 'in_progress'].includes(booking.status)) {
          return ack?.({ ok: false, error: `Cannot update location while status is ${booking.status}` });
        }

        const now = new Date();
        await db('service_providers').where({ id: provider.id }).update({
          current_lat: lat, current_lng: lng, last_location_update: now,
        });

        io.to(`booking:${bookingId}`).emit('provider:location', { bookingId: Number(bookingId), lat, lng, at: now });
        ack?.({ ok: true });
      } catch (err) { ack?.({ ok: false, error: err.message }); }
    });
  });

  return io;
}
