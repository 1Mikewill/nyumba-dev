import nodemailer from 'nodemailer';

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
export async function sendMail({ to, subject, text }) {
  if (!transporter) {
    console.log(`\n📧 [DEV EMAIL — SMTP not configured] To: ${to}\nSubject: ${subject}\n${text}\n`);
    return { devMode: true };
  }
  return transporter.sendMail({ from: process.env.SMTP_USER, to, subject, text });
}
