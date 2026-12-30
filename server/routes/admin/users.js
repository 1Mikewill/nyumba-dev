import { Router } from 'express';
import { db } from '../../db.js';
import { computeListSummary, logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { csvRow, sendCsv } from '../../csv.js';
import { sendMail } from '../../mailer.js';
import { isOwner, isOwnerUser } from '../../owner.js';
import { dropAdminRooms } from '../../sockets/index.js';
import { maskEmail, maskPhone } from '../../mask.js';
import { cleanPermissions } from '../../../shared/permissions.js';

const router = Router();

const USER_ROLES = ['buyer', 'agent', 'landlord', 'provider', 'host', 'admin'];

const OWNER_ONLY = 'Only the OMARI owner can give, change or suspend admin access';

// The Users screen shows contact details hidden until an admin presses Show
// (POST /users/:id/reveal, which is written to the audit log), so the list
// itself never carries a full email or phone number.
export { maskEmail, maskPhone };

// Someone waiting on an admin to verify them as an agent: a licence or an ID
// document that is still pending.
function agentsWaiting() {
  return db.raw(`(select count(*) from (
      select a.user_id from agent_licences al join agents a on a.id = al.agent_id where al.status = 'pending'
      union select user_id from agent_id_documents where status = 'pending') w) as count`);
}

// Same filters for the list, the CSV and the summary.
function filteredUsers(q) {
  const { search, role, suspended } = q;
  let query = db('users as u');
  if (search) {
    const s = `%${search}%`;
    query = query.where(b => b.whereILike('u.name', s).orWhereILike('u.email', s));
  }
  if (role && USER_ROLES.includes(role)) query = query.where({ 'u.role': role });
  if (suspended === 'true' || suspended === 'false') query = query.where({ 'u.suspended': suspended === 'true' });
  return query;
}

// A spreadsheet runs a cell that starts with = or @ (or +/- followed by text)
// as a formula, so a name someone typed in could do something when opened.
function safeCell(value) {
  const s = String(value ?? '');
  return /^[=@\t\r]|^[+-](?!\d)/.test(s) ? `'${s}` : s;
}

// GET /api/admin/users?search=&role=&suspended=&limit=&offset= — user directory
router.get('/users', async (req, res) => {
  try {
    const { limit = 50, offset = 0 } = req.query;
    const query = filteredUsers(req.query);
    const total = await query.clone().count('u.id as count').first();
    const rows = await query.clone()
      // Left join only matters for landlord rows -- everyone else's subscription_status
      // comes back null, which the frontend already treats as "not subscribed".
      .leftJoin('landlord_subscriptions as ls', 'u.id', 'ls.landlord_id')
      .orderBy('u.created_at', 'desc').limit(Math.min(Number(limit) || 50, 100)).offset(Number(offset) || 0)
      .select('u.id', 'u.name', 'u.email', 'u.phone', 'u.role', 'u.provider', 'u.verified', 'u.suspended', 'u.created_at', 'u.avatar_url', 'u.avatar_blocked', 'ls.status as subscription_status');
    const summary = await computeListSummary(query, {
      breakdowns: [{ column: 'u.role', label: 'role' }, { column: 'u.suspended', label: 'suspended' }],
      dateColumn: 'u.created_at',
    });
    // The page header and the role buttons always describe everyone, not just
    // the current search.
    const everyone = await computeListSummary(db('users as u'), { breakdowns: [{ column: 'u.role', label: 'role' }], dateColumn: 'u.created_at' });
    const allTotal = await db('users').count('id as count').first();
    const waiting = await db.select(agentsWaiting()).first();
    const pendingLicences = await db('agent_licences').where({ status: 'pending' }).count('* as count').first();
    res.json({
      total: Number(total.count),
      data: rows.map(({ email, phone, avatar_url, avatar_blocked, ...u }) => ({ ...u, avatar_url: avatar_blocked ? null : (avatar_url || null), email_masked: maskEmail(email), phone_masked: maskPhone(phone), has_phone: !!phone })),
      summary,
      overall: {
        total: Number(allTotal.count),
        byRole: everyone.role,
        trend: everyone.trend,
        joinedLast30Days: everyone.trend.reduce((sum, d) => sum + d.count, 0),
        agentsWaiting: Number(waiting.count) || 0,
        // Which existing screen "Review now" should open.
        reviewSection: Number(pendingLicences.count) > 0 ? 'licences' : 'agent-ids',
        // Lets the screen hide the admin-granting controls from everyone else.
        isOwner: await isOwner(req.user.id),
      },
    });
  } catch (err) { reportError(err, { route: 'GET /api/admin/users', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/users/export.csv — same filters as the list. Full contact
// details are included, so the download itself is written to the audit log.
router.get('/users/export.csv', async (req, res) => {
  try {
    const rows = await filteredUsers(req.query)
      .orderBy('u.created_at', 'desc').limit(5000)
      .select('u.id', 'u.name', 'u.email', 'u.phone', 'u.role', 'u.provider', 'u.verified', 'u.suspended', 'u.created_at');
    await logAdminAction(db, req.user.id, 'user.export', 'user', null, {
      rows: rows.length, role: req.query.role || null, suspended: req.query.suspended || null, searched: !!req.query.search,
    });
    sendCsv(res, 'omari-users.csv', [
      csvRow(['Name', 'Email', 'Phone', 'Role', 'Signed up with', 'Status', 'Joined']),
      ...rows.map(u => csvRow([
        safeCell(u.name), safeCell(u.email), safeCell(u.phone), u.role, u.provider || 'local',
        u.suspended ? 'Suspended' : 'Active', new Date(u.created_at).toISOString().slice(0, 10),
      ])),
    ]);
  } catch (err) { reportError(err, { route: 'GET /api/admin/users/export.csv', userId: req.user.id }); res.status(500).json({ error: 'Could not export users' }); }
});

// GET /api/admin/users/:id — what the details panel shows besides the name.
router.get('/users/:id(\\d+)', async (req, res) => {
  try {
    const user = await db('users').where({ id: req.params.id }).first('id', 'name', 'role', 'provider', 'verified', 'suspended', 'created_at', 'admin_permissions');
    if (!user) return res.status(404).json({ error: 'User not found' });
    const count = async q => Number((await q.count('* as count').first()).count) || 0;
    const listings = await count(db('listings').where({ agent_id: user.id }));
    const claimed = await count(db('requests').where({ claimed_by_agent_id: user.id }));
    let status = user.suspended ? 'Suspended' : 'Active';
    let review = null; // the existing screen that settles this person's verification
    if (user.role === 'agent') {
      const agent = await db('agents').where({ user_id: user.id }).first('id', 'verified');
      const licence = agent ? await db('agent_licences').where({ agent_id: agent.id }).first('status') : null;
      const idDoc = await db('agent_id_documents').where({ user_id: user.id }).first('status');
      if (licence?.status === 'pending') review = 'licences';
      else if (idDoc?.status === 'pending') review = 'agent-ids';
      status = agent?.verified ? 'Verified' : review ? 'Waiting for review' : 'Unverified';
    } else if (user.role === 'provider') {
      const provider = await db('service_providers').where({ user_id: user.id }).first('verified');
      status = provider?.verified ? 'Verified' : 'Unverified';
    }
    // What an admin may do is shown only to the owner, who is the only one who can change it.
    const permissions = user.role === 'admin' && isOwnerUser(req.user) ? cleanPermissions(user.admin_permissions) : undefined;
    res.json({ id: user.id, listings, claimed_requests: claimed, status_label: status, review, permissions });
  } catch (err) { reportError(err, { route: 'GET /api/admin/users/:id', userId: req.user.id }); res.status(500).json({ error: 'Could not load this user' }); }
});

// POST /api/admin/users/:id/reveal — the real email and phone, only on request,
// and every request is recorded (who looked at whom, never the values).
router.post('/users/:id(\\d+)/reveal', async (req, res) => {
  try {
    const user = await db('users').where({ id: req.params.id }).first('id', 'email', 'phone');
    if (!user) return res.status(404).json({ error: 'User not found' });
    await logAdminAction(db, req.user.id, 'user.contact_view', 'user', user.id);
    res.json({ email: user.email, phone: user.phone || null });
  } catch (err) { reportError(err, { route: 'POST /api/admin/users/:id/reveal', userId: req.user.id }); res.status(500).json({ error: 'Could not load contact details' }); }
});

// POST /api/admin/users/invite-admin — body: { email }. Gives an existing
// account admin access (the same change the Role menu makes) and tells them by
// email. Someone with no account yet has to sign up first.
router.post('/users/invite-admin', async (req, res) => {
  try {
    if (!(await isOwner(req.user.id))) return res.status(403).json({ error: OWNER_ONLY });
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
    const user = await db('users').whereRaw('lower(email) = ?', [email]).first();
    if (!user) return res.status(404).json({ error: 'No OMARI account uses that email yet. Ask them to sign up first, then invite them.' });
    if (user.role === 'admin') return res.status(409).json({ error: `${user.name} is already an admin` });
    if (user.suspended) return res.status(409).json({ error: 'That account is suspended. Reactivate it first.' });
    // What they may do is chosen here, by the owner. Nothing ticked means nothing allowed.
    const permissions = cleanPermissions(req.body.permissions);
    await db('users').where({ id: user.id }).update({ role: 'admin', admin_permissions: JSON.stringify(permissions), token_version: db.raw('token_version + 1') });
    await logAdminAction(db, req.user.id, 'user.invite_admin', 'user', user.id, { from: user.role, to: 'admin', permissions });
    let emailed = true;
    try {
      await sendMail({
        to: user.email, subject: 'You now have admin access on OMARI',
        text: `Hi ${user.name},\n\n${req.user.name || 'An OMARI admin'} has given your account admin access. Sign in again to see the admin dashboard.\n\nIf you did not expect this, reply to this email.`,
      });
    } catch (mailErr) { emailed = false; reportError(mailErr, { route: 'POST /api/admin/users/invite-admin (email)', userId: req.user.id }); }
    res.json({ message: emailed ? `${user.name} is now an admin and has been emailed` : `${user.name} is now an admin. The email could not be sent, so tell them directly.`, emailed });
  } catch (err) { reportError(err, { route: 'POST /api/admin/users/invite-admin', userId: req.user.id }); res.status(500).json({ error: 'Could not give admin access' }); }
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
    if (user.role === 'admin' && !(await isOwner(req.user.id))) return res.status(403).json({ error: OWNER_ONLY });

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
    if ((role === 'admin' || user.role === 'admin') && !(await isOwner(req.user.id))) return res.status(403).json({ error: OWNER_ONLY });

    // Bump token_version so a role change takes effect immediately -- an
    // already-issued token still carries the old role in its JWT payload
    // otherwise, until it naturally expires.
    // Becoming an admin starts with nothing allowed (the owner then ticks what they may do);
    // leaving admin clears the list.
    const permissions = role === 'admin' ? (user.role === 'admin' ? undefined : JSON.stringify([])) : null;
    const change = { role, token_version: db.raw('token_version + 1') };
    if (permissions !== undefined) change.admin_permissions = permissions;
    await db('users').where({ id: req.params.id }).update(change);
    if (user.role === 'admin') await dropAdminRooms(user.id);
    await logAdminAction(db, req.user.id, 'user.role', 'user', user.id, { from: user.role, to: role });
    res.json({ message: `Role changed to ${role}` });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/users/:id/role', userId: req.user.id }); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/users/:id/permissions — body: { permissions: [keys] }. The
// owner chooses what another admin may do. Takes effect on their next request.
router.patch('/users/:id/permissions', async (req, res) => {
  try {
    if (!(await isOwner(req.user.id))) return res.status(403).json({ error: 'Not available', code: 'no_permission' });
    if (!Array.isArray(req.body.permissions)) return res.status(400).json({ error: 'permissions must be a list' });
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'The owner can already do everything' });
    const user = await db('users').where({ id: req.params.id }).first('id', 'role', 'admin_permissions');
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.role !== 'admin') return res.status(409).json({ error: 'Only an admin has permissions to choose' });
    const permissions = cleanPermissions(req.body.permissions);
    await db('users').where({ id: user.id }).update({ admin_permissions: JSON.stringify(permissions) });
    await dropAdminRooms(user.id);
    await logAdminAction(db, req.user.id, 'user.permissions', 'user', user.id, { from: cleanPermissions(user.admin_permissions), to: permissions });
    res.json({ permissions });
  } catch (err) { reportError(err, { route: 'PATCH /api/admin/users/:id/permissions', userId: req.user.id }); res.status(500).json({ error: 'Could not save what they may do' }); }
});

export default router;
