import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import dns from 'dns';
import request from 'supertest';
import jwt from 'jsonwebtoken';

// Every new account gets a welcome email with the next steps for its role,
// whether it was created with a password (POST /register) or through Google
// (POST /google/complete). The email is sent in the background: it must never
// delay or fail the signup itself.
vi.mock('../server/mailer.js', () => ({
  sendMail: vi.fn(async () => ({ sent: true })),
}));

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { sendMail } = await import('../server/mailer.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([{ exchange: 'mail.example.test', priority: 10 }]);
  vi.spyOn(dns.promises, 'lookup').mockResolvedValue({ address: '192.0.2.1', family: 4 });
  sendMail.mockReset();
  sendMail.mockImplementation(async () => ({ sent: true }));
  await truncateAll();
});

const PASSWORD = 'Omari9!Falcon2';
const origin = () => process.env.ALLOWED_ORIGIN || 'http://localhost:5173';

function register(body) {
  return request(app).post('/api/auth/register').send({ password: PASSWORD, terms_accepted: true, phone: '0712345678', ...body });
}

async function welcomeCall() {
  await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
  return sendMail.mock.calls[0][0];
}

function pendingToken(email, name) {
  return jwt.sign({ email, name, purpose: 'google_signup_pending' }, process.env.JWT_SECRET, { expiresIn: '15m' });
}

describe('welcome email after signing up with a password', () => {
  it('greets a new buyer by first name and points them at browsing', async () => {
    const res = await register({ name: 'Jane Wanjiku', email: 'jane@example.com', role: 'buyer' });
    expect(res.status).toBe(201);

    const mail = await welcomeCall();
    expect(mail.to).toBe('jane@example.com');
    expect(mail.subject).toBe('Welcome to OMARI, Jane');
    expect(mail.text).toContain('Your account is ready.');
    expect(mail.text).toContain(`Start browsing: ${origin()}/`);
    expect(mail.html).toContain('Welcome to OMARI');
    expect(mail.html).toContain('Hi Jane,');
  });

  it('gives agents, providers, landlords and hosts the next steps for their own role', async () => {
    const cases = [
      { role: 'agent', path: '/agent-dashboard', mentions: 'become a featured agent' },
      { role: 'provider', path: '/provider-dashboard', mentions: 'verification documents', extra: { skills: ['plumbing'], hourly_rate: 1500, location: 'Nairobi' } },
      { role: 'landlord', path: '/landlord-dashboard', mentions: 'tenants, rent and maintenance' },
      { role: 'host', path: '/host-dashboard', mentions: 'bookings, your calendar and guest messages' },
    ];
    for (const c of cases) {
      sendMail.mockClear();
      const res = await register({ name: `Test ${c.role}`, email: `${c.role}@example.com`, role: c.role, ...(c.extra || {}) });
      expect(res.status).toBe(201);
      const mail = await welcomeCall();
      expect(mail.to).toBe(`${c.role}@example.com`);
      expect(mail.text).toContain(c.mentions);
      expect(mail.text).toContain(`Open your dashboard: ${origin()}${c.path}`);
    }
  });

  it('escapes the name in the HTML version', async () => {
    await register({ name: '<b>Eve</b> Otieno', email: 'eve@example.com', role: 'buyer' });
    const mail = await welcomeCall();
    expect(mail.html).toContain('Hi &lt;b&gt;Eve&lt;/b&gt;,');
    expect(mail.html).not.toContain('<b>Eve</b>');
  });

  it('is not sent when the signup itself fails', async () => {
    await register({ name: 'First', email: 'taken@example.com', role: 'buyer' });
    await welcomeCall();
    sendMail.mockClear();

    const res = await register({ name: 'Second', email: 'taken@example.com', role: 'buyer' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    await new Promise(r => setTimeout(r, 50));
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('never fails or holds up the signup when the email can\'t be sent', async () => {
    sendMail.mockRejectedValueOnce(new Error('SMTP connection timeout'));
    const res = await register({ name: 'Kamau', email: 'kamau@example.com', role: 'buyer' });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
    expect(await db('users').where({ email: 'kamau@example.com' }).first()).toBeTruthy();
  });
});

describe('signing up through Google', () => {
  it('sends the welcome email too, using the name from the signup form', async () => {
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: pendingToken('gwen@example.com', 'gwen.k'),
      name: 'Gwen Achieng', role: 'buyer', terms_accepted: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.user.name).toBe('Gwen Achieng');

    const mail = await welcomeCall();
    expect(mail.to).toBe('gwen@example.com');
    expect(mail.subject).toBe('Welcome to OMARI, Gwen');
  });

  it('keeps Google\'s name when the form leaves it blank, and never takes the email from the form', async () => {
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: pendingToken('real@example.com', 'Real Name'),
      name: '   ', email: 'attacker@example.com', role: 'buyer', terms_accepted: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.user.name).toBe('Real Name');
    expect(res.body.user.email).toBe('real@example.com');
    expect(await db('users').where({ email: 'attacker@example.com' }).first()).toBeUndefined();
  });

  it('saves an agent\'s starting county, the same as a password signup does', async () => {
    const res = await request(app).post('/api/auth/google/complete').send({
      pending_token: pendingToken('agent.g@example.com', 'Agent G'),
      role: 'agent', terms_accepted: true, license_number: 'EARB-123', agency_name: 'G Homes', location: 'Kiambu',
    });
    expect(res.status).toBe(201);
    const agent = await db('agents').where({ user_id: res.body.user.id }).first();
    expect(agent.location).toBe('Kiambu');
    expect(agent.license_number).toBe('EARB-123');
    const mail = await welcomeCall();
    expect(mail.text).toContain('/agent-dashboard');
  });
});
