// Admin dashboard, Users → Message Users. See server/broadcasts.js.
import { Router } from 'express';
import { db } from '../../db.js';
import { logAdminAction } from './helpers.js';
import { reportError } from '../../errors.js';
import { checkBroadcast, BROADCAST_KINDS, BROADCAST_ROLES } from '../../../shared/broadcasts.js';
import {
  countRecipients, createBroadcast, unavailableChannel, emailReady, whatsappReady, emailsPerDay, whatsappsPerDay,
  broadcastEmail, sendWhatsapp,
} from '../../broadcasts.js';
import { notifyUser } from '../../notify.js';
import { sendMail } from '../../mailer.js';
import { isValidKenyanPhone } from '../../phone.js';
import { isOwner } from '../../owner.js';

const router = Router();
const fail = (res, err, req, route) => { reportError(err, { route, userId: req.user.id }); res.status(500).json({ error: 'Something went wrong. Please try again.' }); };

// GET /api/admin/broadcasts — what can be sent, and what has been
router.get('/broadcasts', async (req, res) => {
  try {
    const rows = await db('admin_broadcasts as b').leftJoin('users as u', 'u.id', 'b.admin_id')
      .orderBy('b.id', 'desc').limit(20)
      .select('b.id', 'b.kind', 'b.title', 'b.body', 'b.channels', 'b.roles', 'b.status', 'b.created_at', 'b.email_paused_until', 'b.whatsapp_paused_until', 'u.name as sent_by');
    const counts = await db('admin_broadcast_deliveries').whereIn('broadcast_id', rows.map(r => r.id))
      .groupBy('broadcast_id', 'channel', 'status').select('broadcast_id', 'channel', 'status').count('id as n');
    res.json({
      is_owner: await isOwner(req.user.id),
      email: { ready: emailReady(), per_day: emailsPerDay() },
      whatsapp: { ready: whatsappReady(), per_day: whatsappsPerDay() },
      broadcasts: rows.map(row => {
        const progress = {};
        for (const c of counts.filter(x => x.broadcast_id === row.id)) (progress[c.channel] ||= {})[c.status] = Number(c.n);
        return { ...row, progress };
      }),
    });
  } catch (err) { fail(res, err, req, 'GET /api/admin/broadcasts'); }
});

// POST /api/admin/broadcasts/count {kind, roles} — how many people each way reaches
router.post('/broadcasts/count', async (req, res) => {
  try {
    const kind = BROADCAST_KINDS.includes(req.body.kind) ? req.body.kind : 'notice';
    const roles = Array.isArray(req.body.roles) ? BROADCAST_ROLES.filter(r => req.body.roles.includes(r)) : [];
    res.json(await countRecipients({ kind, roles }));
  } catch (err) { fail(res, err, req, 'POST /api/admin/broadcasts/count'); }
});

// POST /api/admin/broadcasts/test — the same message, to the admin only
router.post('/broadcasts/test', async (req, res) => {
  try {
    const { message, error } = checkBroadcast(req.body);
    const problem = error || unavailableChannel(message.channels);
    if (problem) return res.status(400).json({ error: problem });
    const me = await db('users').where({ id: req.user.id }).first('id', 'name', 'email', 'phone');
    const results = {};
    for (const channel of message.channels) {
      try {
        if (channel === 'app') await notifyUser(db, { userId: me.id, type: 'announcement', text: `${message.title}\n${message.body}` });
        else if (channel === 'email') await sendMail(broadcastEmail(message, me));
        else if (!isValidKenyanPhone(me.phone)) throw new Error('Add your phone number to your account first');
        else await sendWhatsapp(message, me);
        results[channel] = 'sent';
      } catch (err) { results[channel] = String(err.message || 'failed').slice(0, 200); }
    }
    res.json({ results });
  } catch (err) { fail(res, err, req, 'POST /api/admin/broadcasts/test'); }
});

// POST /api/admin/broadcasts {kind, roles, channels, title, body, request_key}
router.post('/broadcasts', async (req, res) => {
  try {
    // Sending to many people can't be taken back, so only the owner may. This
    // is checked first, before anything is counted or saved.
    if (!(await isOwner(req.user.id))) return res.status(403).json({ error: 'Only the OMARI owner can send messages to users' });
    const { message, error } = checkBroadcast(req.body);
    const problem = error || unavailableChannel(message.channels);
    if (problem) return res.status(400).json({ error: problem });
    const key = String(req.body.request_key || '');
    if (!/^[\w-]{16,64}$/.test(key)) return res.status(400).json({ error: 'Refresh the page and try again' });
    const counts = await countRecipients(message);
    if (!message.channels.some(c => counts[c] > 0)) return res.status(400).json({ error: 'Nobody would get this message' });
    const { broadcast, created } = await db.transaction(async trx => {
      const out = await createBroadcast(trx, req.user.id, message, key);
      if (out.created) {
        await logAdminAction(trx, req.user.id, 'broadcast.send', 'broadcast', out.broadcast.id, {
          title: message.title, kind: message.kind, channels: message.channels, roles: message.roles,
          people: Object.fromEntries(message.channels.map(c => [c, counts[c]])),
        });
      }
      return out;
    });
    res.status(created ? 201 : 200).json({ id: broadcast.id });
  } catch (err) { fail(res, err, req, 'POST /api/admin/broadcasts'); }
});

// POST /api/admin/broadcasts/:id/stop — whatever hasn't gone out yet doesn't
router.post('/broadcasts/:id/stop', async (req, res) => {
  try {
    if (!/^\d{1,9}$/.test(req.params.id)) return res.status(404).json({ error: 'Message not found' });
    const stopped = await db.transaction(async trx => {
      const [row] = await trx('admin_broadcasts').where({ id: req.params.id, status: 'sending' }).update({ status: 'stopped', finished_at: new Date() }).returning('id');
      if (!row) return null;
      const held = await trx('admin_broadcast_deliveries').where({ broadcast_id: row.id, status: 'pending' }).update({ status: 'cancelled', updated_at: new Date() });
      await logAdminAction(trx, req.user.id, 'broadcast.stop', 'broadcast', row.id, { not_sent: held });
      return held;
    });
    if (stopped === null) return res.status(409).json({ error: 'This message has already finished' });
    res.json({ not_sent: stopped });
  } catch (err) { fail(res, err, req, 'POST /api/admin/broadcasts/:id/stop'); }
});

export default router;
