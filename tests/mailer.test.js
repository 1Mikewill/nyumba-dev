import { describe, it, expect, vi, beforeEach } from 'vitest';

// sendMail() reads SMTP_USER/SMTP_PASS and builds its transporter once at
// import time (server/mailer.js), so both these env vars and the nodemailer
// mock below have to be in place before that first import -- the same
// reason push.test.js reaches server/webPush.js through a top-level await
// import rather than a static one.
process.env.SMTP_USER = 'test@example.com';
process.env.SMTP_PASS = 'test-app-password';
process.env.SMTP_HOST = 'smtp.test.example.com';

const { sendMailMock } = vi.hoisted(() => ({ sendMailMock: vi.fn() }));
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail: sendMailMock }) },
}));

const { sendMail } = await import('../server/mailer.js');

function transientError(code = 'ETIMEDOUT') {
  return Object.assign(new Error('Connection timeout'), { code });
}

beforeEach(() => { sendMailMock.mockReset(); });

// Reproduces the real production failure this retry exists for: Sentry
// issue 7778513573 (2026-10-17) -- a connection timeout to the SMTP server,
// 4 minutes after the app booted on a server named "...-hibernate-...",
// i.e. Render's free tier waking from sleep with outbound networking not
// yet fully stable.
describe('sendMail() -- retries a transient SMTP connection failure once', () => {
  it('retries after a single ETIMEDOUT and succeeds, sending exactly twice', async () => {
    sendMailMock.mockRejectedValueOnce(transientError('ETIMEDOUT')).mockResolvedValueOnce({ messageId: 'retry-ok' });
    const result = await sendMail({ to: 'buyer@example.com', subject: 'Reset your OMARI password', text: 'link' });
    expect(result.messageId).toBe('retry-ok');
    expect(sendMailMock).toHaveBeenCalledTimes(2);
  });

  it.each(['ESOCKET', 'ECONNECTION'])('also retries a transient %s failure', async (code) => {
    sendMailMock.mockRejectedValueOnce(transientError(code)).mockResolvedValueOnce({ messageId: 'retry-ok' });
    const result = await sendMail({ to: 'buyer@example.com', subject: 'x', text: 'y' });
    expect(result.messageId).toBe('retry-ok');
    expect(sendMailMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a non-transient failure -- fails immediately', async () => {
    sendMailMock.mockRejectedValueOnce(Object.assign(new Error('Invalid login'), { code: 'EAUTH' }));
    await expect(sendMail({ to: 'buyer@example.com', subject: 'x', text: 'y' })).rejects.toThrow('Invalid login');
    expect(sendMailMock).toHaveBeenCalledTimes(1);
  });

  it('still fails if the retry itself also times out -- never retries a second time', async () => {
    sendMailMock.mockRejectedValueOnce(transientError()).mockRejectedValueOnce(transientError());
    await expect(sendMail({ to: 'buyer@example.com', subject: 'x', text: 'y' })).rejects.toThrow('Connection timeout');
    expect(sendMailMock).toHaveBeenCalledTimes(2);
  });

  it('sends normally with no retry when the first attempt succeeds', async () => {
    sendMailMock.mockResolvedValueOnce({ messageId: 'first-try' });
    const result = await sendMail({ to: 'buyer@example.com', subject: 'x', text: 'y' });
    expect(result.messageId).toBe('first-try');
    expect(sendMailMock).toHaveBeenCalledTimes(1);
  });
});
