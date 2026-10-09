import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';

const router = Router();

const USER_ROLES = ['buyer', 'agent', 'landlord', 'provider', 'host', 'admin'];

// GET /api/admin/users?search=&role=&suspended=&limit=&offset= — user directory
router.get('/users', async (req, res) => {
  try {
    const { search, role, suspended, limit = 50, offset = 0 } = req.query;
    let query = db('users as u');
    if (search) {
      const s = `%${search}%`;
      query = query.where(b => b.whereILike('u.name', s).orWhereILike('u.email', s));
    }
    if (role && USER_ROLES.includes(role)) query = query.where({ 'u.role': role });
    if (suspended === 'true' || suspended === 'false') query = query.where({ 'u.suspended': suspended === 'true' });

    const total = await query.clone().count('u.id as count').first();
    const rows = await query.clone()
      // Left join only matters for landlord rows -- everyone else's subscription_status
      // comes back null, which the frontend already treats as "not subscribed".
      .leftJoin('landlord_subscriptions as ls', 'u.id', 'ls.landlord_id')
      .orderBy('u.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('u.id', 'u.name', 'u.email', 'u.phone', 'u.role', 'u.provider', 'u.verified', 'u.suspended', 'u.created_at', 'ls.status as subscription_status');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'u.role', label: 'role' }, { column: 'u.suspended', label: 'suspended' }],
      dateColumn: 'u.created_at',
    });
    res.json({ total: Number(total.count), data: rows, summary });
  } catch (err) { reportError(err, { route: 'GET /api/admin/users', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/users/:id/suspend — body: { suspended: boolean }
router.patch('/users/:id/suspend', async (req, res) => {
  try {
    const { suspended } = req.body;
    if (typeof suspended !== 'boolean') return res.status(400).json({ error: 'suspended must be a boolean' });
    if (Number(req.params.id) === req.user.id) {
      return res.status(400).json({ error: 'You cannot suspend your own account' });
    }
    const user = await db('users').where({ id: req.params.id }).first();
    if (!user) return res.status(404).json({ error: 'User not found' });

    // No token_version bump needed here -- requireAuth already re-reads
    // `suspended` fresh from the DB on every request, so this alone kills an
    // active session immediately. Bumping token_version too would make
    // requireAuth's stale-token_version check fire first, masking the specific
    // "suspended" error behind a generic "invalid token" 401.
    await db('users').where({ id: req.params.id }).update({ suspended });
    await logAdminAction(db, req.user.id, 'user.suspend', 'user', user.id, { from: user.suspended, to: suspended });
    res.json({ message: suspended ? 'User suspended' : 'User reactivated' });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/users/:id/suspend', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/users/:id/role — body: { role }
router.patch('/users/:id/role', async (req, res) => {
  try {
    const { role } = req.body;
    if (!USER_ROLES.includes(role)) return res.status(400).json({ error: `role must be one of: ${USER_ROLES.join(', ')}` });
    if (Number(req.params.id) === req.user.id) {
      return res.status(400).json({ error: 'You cannot change your own role' });
    }
    const user = await db('users').where({ id: req.params.id }).first();
    if (!user) return res.status(404).json({ error: 'User not found' });

    // Bump token_version so a role change takes effect immediately -- an
    // already-issued token still carries the old role in its JWT payload
    // otherwise, until it naturally expires.
    await db('users').where({ id: req.params.id }).update({ role, token_version: db.raw('token_version + 1') });
    await logAdminAction(db, req.user.id, 'user.role', 'user', user.id, { from: user.role, to: role });
    res.json({ message: `Role changed to ${role}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/users/:id/role', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

export default router;
