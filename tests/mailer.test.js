import { describe, it, expect, vi, beforeEach } from 'vitest';
import net from 'node:net';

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

function transientError() {
  return Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT', command: 'CONN' });
}

beforeEach(() => { sendMailMock.mockReset(); });

// Reproduces the real production failure this retry exists for: Sentry
// issue 7778513573 (2026-10-17) -- a connection timeout to the SMTP server,
// 4 minutes after the app booted on a server named "...-hibernate-...",
// i.e. Render's free tier waking from sleep with outbound networking not
// yet fully stable.
describe('sendMail() -- retries a transient SMTP connection failure once', () => {
  it('retries after a single ETIMEDOUT and succeeds, sending exactly twice', async () => {
    sendMailMock.mockRejectedValueOnce(transientError()).mockResolvedValueOnce({ messageId: 'retry-ok' });
    const result = await sendMail({ to: 'buyer@example.com', subject: 'Reset your OMARI password', text: 'link' });
    expect(result.messageId).toBe('retry-ok');
    expect(sendMailMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['ECONNECTION', 'Connection closed unexpectedly'],
    ['ESOCKET', 'Socket error'],
    ['ETIMEDOUT', 'Timeout'],
  ])('does not retry ambiguous %s errors after message transmission', async (code, message) => {
    sendMailMock.mockRejectedValueOnce(Object.assign(new Error(message), { code, command: 'CONN' }));
    await expect(sendMail({ to: 'buyer@example.com', subject: 'x', text: 'y' })).rejects.toThrow(message);
    expect(sendMailMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry a connection timeout without Nodemailer connection metadata', async () => {
    sendMailMock.mockRejectedValueOnce(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }));
    await expect(sendMail({ to: 'buyer@example.com', subject: 'x', text: 'y' })).rejects.toThrow('Connection timeout');
    expect(sendMailMock).toHaveBeenCalledTimes(1);
  });

  it('does not resend a message when the SMTP server disconnects after receiving DATA', async () => {
    let deliveries = 0;
    const server = net.createServer(socket => {
      socket.write('220 localhost ESMTP\r\n');
      let buffer = '';
      let receivingData = false;
      socket.on('data', chunk => {
        buffer += chunk.toString();
        while (buffer.includes('\r\n')) {
          const end = buffer.indexOf('\r\n');
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (receivingData) {
            if (line === '.') {
              deliveries++;
              socket.destroy();
              return;
            }
          } else if (/^(EHLO|HELO)/i.test(line)) socket.write('250 localhost\r\n');
          else if (/^(MAIL FROM|RCPT TO)/i.test(line)) socket.write('250 OK\r\n');
          else if (/^DATA$/i.test(line)) {
            receivingData = true;
            socket.write('354 End data with <CRLF>.<CRLF>\r\n');
          }
        }
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const nodemailer = await vi.importActual('nodemailer');
    const transporter = nodemailer.default.createTransport({
      host: '127.0.0.1', port: server.address().port, ignoreTLS: true,
    });
    sendMailMock.mockImplementation(message => transporter.sendMail(message));
    try {
      await expect(sendMail({ to: 'buyer@example.com', subject: 'x', text: 'y' }))
        .rejects.toMatchObject({ code: 'ECONNECTION', command: 'CONN' });
      expect(deliveries).toBe(1);
      expect(sendMailMock).toHaveBeenCalledTimes(1);
    } finally {
      transporter.close();
      await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    }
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
