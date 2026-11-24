import nodemailer from 'nodemailer';
import path from 'path';
import { fileURLToPath } from 'url';
import { LOGO_CID } from './emailTemplates.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.join(__dirname, '..', 'public', 'omari-logo-full.png');

const configured = !!(process.env.SMTP_USER && process.env.SMTP_PASS);

const transporter = configured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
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
export async function sendMail({ to, subject, text, html }) {
  if (!transporter) {
    console.log(`\n📧 [DEV EMAIL — SMTP not configured] To: ${to}\nSubject: ${subject}\n${text}\n`);
    return { devMode: true };
  }
  return transporter.sendMail({
    from: process.env.SMTP_USER,
    to, subject, text, html,
    attachments: html ? [{ filename: 'omari-logo.png', path: LOGO_PATH, cid: LOGO_CID }] : [],
  });
}
