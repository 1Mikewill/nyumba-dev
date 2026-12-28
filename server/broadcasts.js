// Admin messages to many users (routes/admin/broadcasts.js), in the app, by
// email and by WhatsApp.
//
// Sending one writes a delivery row per person and channel; a sweep in
// server/index.js works through them. Email goes out slowly and stops for the
// day at a limit: it leaves from the same mailbox as password resets and
// receipts, and the mail provider has already paused that mailbox once for
// "unusual sending activity" (see EmailSendError in mailer.js).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { db } from './db.js';
import { notifyUser } from './notify.js';
import { sendMail } from './mailer.js';
import { renderEmailHtml, escapeHtml } from './emailTemplates.js';
import { graphPost } from './metaGraph.js';
import { normalizeKenyanPhone, isValidKenyanPhone } from './phone.js';
import { firstName, nairobiHour } from './tenantMessaging.js';
import { reportError } from './errors.js';

const limit = (name, fallback) => { const n = Number(process.env[name]); return Number.isInteger(n) && n > 0 ? n : fallback; };
export const emailsPerDay = () => limit('BROADCAST_EMAILS_PER_DAY', 200);
export const whatsappsPerDay = () => limit('BROADCAST_WHATSAPP_PER_DAY', 250); // what Meta allows a new number
// Per run of the sweep, which is every 20 seconds.
const PER_RUN = { app: 100, email: 5, whatsapp: 10 };
const MAX_TRIES = 3;
const KENYAN_MOBILE = "regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') ~ '^(254|0|)[17][0-9]{8}$'";

export function whatsappReady() {
  return !!(process.env.BROADCAST_WHATSAPP_PHONE_ID && process.env.BROADCAST_WHATSAPP_TOKEN && process.env.BROADCAST_WHATSAPP_TEMPLATE);
}
// Without a mailbox, development logs emails instead of sending them.
export function emailReady() {
  return process.env.NODE_ENV !== 'production' || !!(process.env.SMTP_USER && process.env.SMTP_PASS);
}
export function unavailableChannel(channels) {
  if (channels.includes('email') && !emailReady()) return 'Email isn\u2019t set up on this server yet';
  if (channels.includes('whatsapp') && !whatsappReady()) return 'WhatsApp isn\u2019t set up yet';
  return null;
}

// ── Who gets it ─────────────────────────────────────────────────────────────
export function recipients(conn, { kind, roles }, channel) {
  const q = conn('users as u').whereIn('u.role', roles).where('u.suspended', false);
  if (channel === 'email') {
    q.whereNot('u.email', '');
    if (kind === 'news') q.where('u.news_email', true);
  }
  if (channel === 'whatsapp') q.where('u.news_whatsapp', true).whereRaw(KENYAN_MOBILE);
  return q;
}

export async function countRecipients(message) {
  const out = { everyone: Number((await recipients(db, message, 'app').count('u.id as n').first()).n) };
  for (const channel of ['app', 'email', 'whatsapp']) {
    out[channel] = Number((await recipients(db, message, channel).count('u.id as n').first()).n);
  }
  return out;
}

// Saves the message and its delivery rows together. The same request_key
// twice (a double tap, a retry) is the same message.
export async function createBroadcast(trx, adminId, message, requestKey) {
  const [row] = await trx('admin_broadcasts').insert({
    admin_id: adminId, kind: message.kind, title: message.title, body: message.body,
    channels: JSON.stringify(message.channels), roles: JSON.stringify(message.roles), request_key: requestKey,
  }).onConflict('request_key').ignore().returning('*');
  if (!row) return { broadcast: await trx('admin_broadcasts').where({ request_key: requestKey }).first(), created: false };
  for (const channel of message.channels) {
    await trx(trx.raw('?? (??, ??, ??)', ['admin_broadcast_deliveries', 'broadcast_id', 'user_id', 'channel']))
      .insert(recipients(trx, message, channel).select(trx.raw('?::int', [row.id]), 'u.id', trx.raw('?::text', [channel])));
  }
  return { broadcast: row, created: true };
}

// ── Turning news off from an email ──────────────────────────────────────────
// Signed separately from sign-in tokens, so a forwarded email can turn news
// off and nothing else.
const sign = id => createHmac('sha256', String(process.env.JWT_SECRET)).update(`news-off:${id}`).digest('base64url');
export const newsOffToken = id => `${id}.${sign(id)}`;
export function userFromNewsOffToken(token) {
  const [id, given = ''] = String(token).split('.');
  if (!/^\d{1,9}$/.test(id)) return null;
  const a = Buffer.from(given), b = Buffer.from(sign(id));
  return a.length === b.length && timingSafeEqual(a, b) ? Number(id) : null;
}

// ── What each channel sends ─────────────────────────────────────────────────
// The text is an admin's, but is escaped like anyone else's. Web addresses
// become links.
function bodyHtml(text) {
  return escapeHtml(text)
    .replace(/https?:\/\/[^\s<]*[^\s<.,;:!?)]/g, url => `<a href="${url}" style="color:#7A5C12;">${url}</a>`)
    .replace(/\n/g, '<br>');
}

export function broadcastEmail(broadcast, user) {
  const origin = process.env.ALLOWED_ORIGIN || 'http://localhost:5173';
  const hello = firstName(user.name) || 'there';
  const news = broadcast.kind === 'news';
  const off = `${origin}/api/news/off/${newsOffToken(user.id)}`;
  const why = news ? 'You get OMARI news because you turned it on.' : 'You got this because you have an OMARI account.';
  return {
    to: user.email,
    subject: broadcast.title,
    text: `Hi ${hello},\n\n${broadcast.body}\n\nThe OMARI team\n\n--\n${why}${news ? `\nStop these emails: ${off}` : ''}`,
    html: renderEmailHtml({
      preheader: escapeHtml(broadcast.body.replace(/\s+/g, ' ').slice(0, 110)),
      heading: escapeHtml(broadcast.title),
      bodyHtml: `Hi ${escapeHtml(hello)},<br><br>${bodyHtml(broadcast.body)}`,
      footerHtml: why + (news ? `<br><a href="${off}" style="color:#8A8070;">Stop these emails</a>` : ''),
    }),
    headers: news ? { 'List-Unsubscribe': `<${off}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
    logDevContent: false,
  };
}

// Businesses can only open a WhatsApp conversation with a template Meta has
// approved: {{1}} is the person's first name, {{2}} the message. A variable
// can't hold line breaks.
export function sendWhatsapp(broadcast, user) {
  const parameters = [firstName(user.name) || 'there', broadcast.body.replace(/\s+/g, ' ')].map(text => ({ type: 'text', text }));
  return graphPost(`${process.env.BROADCAST_WHATSAPP_PHONE_ID}/messages`, {
    token: process.env.BROADCAST_WHATSAPP_TOKEN,
    body: {
      messaging_product: 'whatsapp', to: normalizeKenyanPhone(user.phone), type: 'template',
      template: {
        name: process.env.BROADCAST_WHATSAPP_TEMPLATE,
        language: { code: process.env.BROADCAST_WHATSAPP_LANGUAGE || 'en' },
        components: [{ type: 'body', parameters }],
      },
    },
  });
}

async function deliver(channel, broadcast, user) {
  if (channel === 'app') {
    await notifyUser(db, { userId: user.id, type: 'announcement', text: `${broadcast.title}\n${broadcast.body}` });
    return 'sent';
  }
  if (channel === 'email') return (await sendMail(broadcastEmail(broadcast, user)))?.devMode ? 'logged' : 'sent';
  await sendWhatsapp(broadcast, user);
  return 'sent';
}

// A refusal of one address is that person's failure. Anything else (mailbox
// paused, wrong password, Meta's limit, no connection) would hit everyone
// after them too, so the whole channel rests and tries again. Minutes to rest,
// or 0.
function restFor(channel, err) {
  if (err.code === 'email_sending_blocked') return 6 * 60;
  if (channel === 'email') return err.responseCode >= 550 && err.responseCode <= 554 ? 0 : 60;
  // Meta: unreachable number, template mismatch for this person, engagement limit.
  if (channel === 'whatsapp') return [131026, 131047, 131049, 131050, 131021, 100].includes(Number(err.code)) ? 0 : 60;
  return 0;
}

// ── The sweep ───────────────────────────────────────────────────────────────
let running = false;
export async function sendQueuedBroadcasts({ now = new Date() } = {}) {
  if (running) return;
  running = true;
  try {
    // Taken but never finished: the server stopped mid-send. It may have gone
    // out, so it is not sent again.
    await db('admin_broadcast_deliveries').where({ status: 'sending' }).where('updated_at', '<', new Date(now.getTime() - 10 * 60000))
      .update({ status: 'failed', error: 'Interrupted. It may have been sent.', updated_at: now });
    for (const channel of ['app', 'email', 'whatsapp']) await sendChannel(channel, now);
    await db('admin_broadcasts').where({ status: 'sending' })
      .whereNotExists(db('admin_broadcast_deliveries as d').select(db.raw('1')).whereRaw('d.broadcast_id = admin_broadcasts.id').whereIn('d.status', ['pending', 'sending']))
      .update({ status: 'done', finished_at: now });
  } finally { running = false; }
}

async function sendChannel(channel, now) {
  if (unavailableChannel([channel])) return;
  let room = PER_RUN[channel];
  if (channel !== 'app') {
    const resting = await db('admin_broadcasts').where(`${channel}_paused_until`, '>', now).first('id');
    if (resting) return;
    const sent = await db('admin_broadcast_deliveries').where({ channel }).whereIn('status', ['sent', 'logged', 'failed', 'sending'])
      .where('updated_at', '>', new Date(now.getTime() - 86400000)).count('id as n').first();
    room = Math.min(room, (channel === 'email' ? emailsPerDay() : whatsappsPerDay()) - Number(sent.n));
  }
  if (room <= 0) return;
  const hour = nairobiHour(now);
  const daytime = hour >= 8 && hour < 20;

  const next = db('admin_broadcast_deliveries as d').join('admin_broadcasts as b', 'b.id', 'd.broadcast_id')
    .where({ 'd.channel': channel, 'd.status': 'pending', 'b.status': 'sending' })
    .orderBy('d.id').limit(room).forUpdate('d').skipLocked().select('d.id');
  // A long list runs over several days; news doesn't arrive at night.
  if (channel !== 'app' && !daytime) next.where('b.kind', 'notice');
  const taken = await db('admin_broadcast_deliveries').whereIn('id', next)
    .update({ status: 'sending', tries: db.raw('tries + 1'), updated_at: now }).returning('*');
  if (!taken.length) return;

  const broadcasts = new Map((await db('admin_broadcasts').whereIn('id', taken.map(d => d.broadcast_id))).map(b => [b.id, b]));
  const finish = (d, status, error = null) => db('admin_broadcast_deliveries').where({ id: d.id }).update({ status, error, updated_at: new Date() });
  const queue = taken.sort((a, b) => a.id - b.id);
  while (queue.length) {
    const d = queue.shift();
    const b = broadcasts.get(d.broadcast_id);
    // Checked again now: they may have left, been suspended or turned it off.
    const user = await recipients(db, { kind: b.kind, roles: b.roles }, channel).where('u.id', d.user_id).first('u.id', 'u.name', 'u.email', 'u.phone');
    if (!user || (channel === 'whatsapp' && !isValidKenyanPhone(user.phone))) { await finish(d, 'skipped'); continue; }
    try {
      await finish(d, await deliver(channel, b, user));
    } catch (err) {
      const minutes = restFor(channel, err);
      if (!minutes) { await finish(d, 'failed', String(err.message || err).slice(0, 200)); continue; }
      reportError(err, { route: `broadcast ${channel}`, detail: `broadcast ${b.id}` });
      await finish(d, d.tries >= MAX_TRIES ? 'failed' : 'pending', String(err.message || err).slice(0, 200));
      await db('admin_broadcast_deliveries').whereIn('id', queue.map(x => x.id)).update({ status: 'pending', tries: db.raw('tries - 1') });
      await db('admin_broadcasts').where({ id: b.id }).update({ [`${channel}_paused_until`]: new Date(now.getTime() + minutes * 60000) });
      return;
    }
  }
}
