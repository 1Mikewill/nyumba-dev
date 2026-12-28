import nodemailer from 'nodemailer';
import path from 'path';
import { fileURLToPath } from 'url';
import { LOGO_CID } from './emailTemplates.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.join(__dirname, '..', 'public', 'omari-logo-full.png');

const configured = !!(process.env.SMTP_USER && process.env.SMTP_PASS);

const smtpConfig = {
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 587,
  secure: Number(process.env.SMTP_PORT) === 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
};

const transporter = configured ? nodemailer.createTransport(smtpConfig) : null;

// A retry reuses the same transporter's default 2-minute connectionTimeout
// by default, so a connection that's genuinely still down makes the retry
// wait the full timeout a second time -- doubling the worst case for every
// caller, including ones that await sendMail() directly on a user-facing
// request (forgot-password) rather than firing it in the background. A
// retry's whole point is a quick "is it back yet" check, not a second full
// wait, so it gets its own transporter with a much shorter timeout instead.
const retryTransporter = configured
  ? nodemailer.createTransport({ ...smtpConfig, connectionTimeout: 15000 })
  : null;

// No SMTP credentials configured (the default for local dev) -- log the
// message instead of failing, so the flow stays fully usable without a real
// mail account. Real credentials in .env switch this to actually send.
//
// `html`, when given, is sent alongside `text` -- `text` stays the fallback
// a spam filter or a plain-text-only client reads instead, `html` is what
// every normal inbox actually shows. The logo is attached as a CID image,
// not loaded from a hosted URL, since most clients block remote images by
// default until the recipient explicitly allows them for that sender; a
// caller that doesn't pass `html` (none today, but kept optional) just
// gets the same plain-text-only email as before, no attachment either.
// A real production failure (Sentry issue 7778513573, 2026-10-17): the
// connection to the SMTP server timed out (ETIMEDOUT) 4 minutes after the
// app booted on a server named "...-hibernate-...", i.e. Render's free tier
// waking from sleep -- the web process itself was up and serving (it had
// already logged "Database ready"), but outbound networking wasn't fully
// stable yet in that first moment. Nodemailer can report the same error
// codes and command after transmitting DATA, so retry only its explicit
// pre-connection timeout and propagate ambiguous delivery failures.
const RETRY_DELAY_MS = 2000;

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// When the mail server answers with a rejection (a numeric SMTP reply such
// as Zoho's "550 5.4.6 Unusual sending activity detected", seen 2026-12-21
// on a landlord's tenant invite), nodemailer's error message is that raw
// reply, HTML links included, and routes that return err.message showed it
// to the user as-is. This keeps the raw reply for logs and Sentry and gives
// callers a plain message instead. Connection-level errors (no reply code)
// pass through unchanged.
export class EmailSendError extends Error {
  constructor(original) {
    const blocked = original.responseCode === 550 && /5\.4\.6|unusual sending activity/i.test(original.response || original.message || '');
    super(blocked
      ? 'Email sending is paused by our mail provider, so this email was not sent. Please try again later.'
      : 'The email could not be sent right now. Please try again later.');
    this.name = 'EmailSendError';
    this.status = 503;
    this.code = blocked ? 'email_sending_blocked' : 'email_rejected';
    this.responseCode = original.responseCode;
    this.smtpResponse = original.response || original.message;
    this.cause = original;
  }
}

function wrapSmtpError(err) {
  return Number.isInteger(err?.responseCode) ? new EmailSendError(err) : err;
}

export async function sendMail({ to, subject, text, html, attachments, replyTo, headers, logDevContent = true }) {
  if (!transporter) {
    if (logDevContent) console.log(`\n📧 [DEV EMAIL — SMTP not configured] To: ${to}\nSubject: ${subject}\n${text}\n`);
    return { devMode: true };
  }
  const message = {
    from: process.env.SMTP_USER,
    to, subject, text, html, replyTo, headers,
    attachments: [
      ...(html ? [{ filename: 'omari-logo.png', path: LOGO_PATH, cid: LOGO_CID }] : []),
      ...(attachments || []),
    ],
  };
  try {
    return await transporter.sendMail(message);
  } catch (err) {
    if (Number.isInteger(err?.responseCode)) throw wrapSmtpError(err);
    // The exact message text ('Connection timeout') is an undocumented
    // nodemailer implementation detail, not part of its public error
    // contract -- confirmed against its source as accurate today, but a
    // future nodemailer version could reword it for the same ETIMEDOUT/CONN
    // case. If that happens, this stops retrying with no loud failure --
    // worth re-checking against nodemailer's actual source if this retry
    // ever appears to stop firing for a real connection-timeout incident.
    if (err.code !== 'ETIMEDOUT' || err.command !== 'CONN' || err.message !== 'Connection timeout') throw err;
    await sleep(RETRY_DELAY_MS);
    try {
      return await retryTransporter.sendMail(message);
    } catch (retryErr) {
      throw wrapSmtpError(retryErr);
    }
  }
}
