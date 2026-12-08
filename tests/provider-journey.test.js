import { readFileSync } from 'node:fs';
import dns from 'dns';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../server/mailer.js', () => ({ sendMail: vi.fn(async () => ({ sent: true })) }));
import request from 'supertest';
import { normalizeSkill, normalizeSkills, skillsInCategory, SKILL_CATEGORIES } from '../shared/service-skills.js';

const { app } = await import('./helpers/app.js');
const { ensureTestSchema, truncateAll, db } = await import('./helpers/db.js');
const { makeAuthedUser } = await import('./helpers/auth.js');
const { initExtendedDB } = await import('../server/db.js');

beforeAll(async () => { await ensureTestSchema(); });
beforeEach(async () => {
  await truncateAll();
  // Sign-up checks the email domain has a mail server; no network here.
  vi.spyOn(dns.promises, 'resolveMx').mockResolvedValue([{ exchange: 'mail.example.test', priority: 10 }]);
  vi.spyOn(dns.promises, 'lookup').mockResolvedValue({ address: '192.0.2.1', family: 4 });
});

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]);

async function provider(skills, fields = {}) {
  const { user, token } = await makeAuthedUser({ role: 'provider' });
  const [{ id }] = await db('service_providers').insert({
    user_id: user.id, name: fields.name || user.name, phone: '0712345678',
    skills: JSON.stringify(skills), verified: true, available: true, ...fields,
  }).returning('id');
  return { id, user, token };
}
const list = qs => request(app).get('/api/services/market/providers' + qs);

describe('skills are real skills, whatever was typed', () => {
  it('turns a label or a value in any case into the skill value', () => {
    expect(normalizeSkill('Plumbing')).toBe('plumbing');
    expect(normalizeSkill('  PLUMBING ')).toBe('plumbing');
    expect(normalizeSkill('Solar Installation')).toBe('solar');
    expect(normalizeSkill('pest control')).toBe('pest_control');
    expect(normalizeSkill('Borehole drilling')).toBe('Borehole drilling');
    expect(normalizeSkills('Plumbing, plumbing, Electrical, Cleaning')).toEqual(['plumbing', 'electrical']);
  });

  it('saves a new provider\'s sign-up skills as real skills, two at most', async () => {
    const res = await request(app).post('/api/auth/register').send({
      name: 'Jane Fundi', email: `jf_${Date.now()}@example.com`, password: 'Omari9!Falcon2', terms_accepted: true,
      phone: '0712345678', role: 'provider', skills: ['Plumbing', 'Electrical', 'Cleaning'],
    });
    expect(res.status).toBe(201);
    const sp = await db('service_providers').where({ user_id: res.body.user.id }).first();
    expect(sp.skills).toEqual(['plumbing', 'electrical']);
  });

  it('fixes skills saved as free text before, at startup', async () => {
    const { id } = await provider(['Plumbing', 'HVAC & AC Repair', 'Borehole drilling']);
    await initExtendedDB();
    expect((await db('service_providers').where({ id }).first()).skills).toEqual(['plumbing', 'hvac', 'Borehole drilling']);
  });

  it('refuses a profile save with no skills', async () => {
    const { id, token } = await provider(['plumbing']);
    const res = await request(app).put(`/api/services/market/providers/${id}`).set('Authorization', `Bearer ${token}`).send({ skills: [] });
    expect(res.status).toBe(400);
  });
});

describe('filtering providers by category and skill', () => {
  it('a category shows every provider with a skill in it, and no one else', async () => {
    await provider(['plumbing'], { name: 'Pipe Pro' });
    await provider(['Electrical'], { name: 'Spark Co' }); // saved as a label, before the fix
    await provider(['cleaning'], { name: 'Shine Ltd' });
    await provider(['security_cctv'], { name: 'Watch Ke' });
    const repairs = await list('?category=' + encodeURIComponent('Repairs & Installations'));
    expect(repairs.status).toBe(200);
    expect(repairs.body.map(p => p.name).sort()).toEqual(['Pipe Pro', 'Spark Co']);
    const security = await list('?category=Security');
    expect(security.body.map(p => p.name)).toEqual(['Watch Ke']);
    expect(skillsInCategory('Security')).toEqual(['security_cctv']);
  });

  it('a skill matches exactly, not as part of another word', async () => {
    await provider(['painting'], { name: 'Brush' });
    await provider(['plumbing'], { name: 'Pipe' });
    expect((await list('?skill=plumbing')).body.map(p => p.name)).toEqual(['Pipe']);
    expect((await list('?skill=Plumbing')).body.map(p => p.name)).toEqual(['Pipe']);
    expect((await list('?skill=plum')).body).toEqual([]);
  });

  it('refuses a category that doesn\'t exist', async () => {
    expect((await list('?category=Spaceships')).status).toBe(400);
    expect(SKILL_CATEGORIES).toContain('Repairs & Installations');
  });

  it('tells the card how many live fixed-price services a provider has and the cheapest', async () => {
    const { id } = await provider(['plumbing'], { name: 'Pipe' });
    await db('provider_services').insert([
      { provider_id: id, name: 'Fix tap', price: 1500, rate_unit: 'job', status: 'live' },
      { provider_id: id, name: 'Unblock drain', price: 2500, rate_unit: 'job', status: 'live' },
      { provider_id: id, name: 'Pending one', price: 500, rate_unit: 'job', status: 'pending' },
    ]);
    const row = (await list('')).body.find(p => p.id === id);
    expect(row.services_count).toBe(2);
    expect(row.services_from).toBe(1500);
  });
});

describe('fixed-price services', () => {
  const add = (p, body) => request(app).post(`/api/services/market/providers/${p.id}/items`).set('Authorization', `Bearer ${p.token}`).send(body);

  it('are added for review with a checked price and unit', async () => {
    const p = await provider(['plumbing']);
    const res = await add(p, { name: ' Fix a leaking tap ', price: 1500, rate_unit: 'job', description: 'Washers and seals' });
    expect(res.status).toBe(201);
    const row = await db('provider_services').where({ id: res.body.id }).first();
    expect(row).toMatchObject({ name: 'Fix a leaking tap', status: 'pending', rate_unit: 'job', description: 'Washers and seals' });
    expect((await add(p, { name: 'X', price: -5 })).status).toBe(400);
    expect((await add(p, { name: 'X', price: 100, rate_unit: 'forever' })).status).toBe(400);
    expect((await add(p, { name: 'x'.repeat(81), price: 100 })).status).toBe(400);
  });

  it('go back for review when the owner changes a live one, and photos can\'t be set by URL', async () => {
    const p = await provider(['plumbing']);
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: p.id, name: 'Fix tap', price: 1500, status: 'live' }).returning('id');
    const res = await request(app).put(`/api/services/market/providers/${p.id}/items/${itemId}`).set('Authorization', `Bearer ${p.token}`)
      .send({ price: 1800, photos: ['https://evil.example/x.jpg'], cover_photo: 'https://evil.example/x.jpg', status: 'live' });
    expect(res.status).toBe(200);
    const row = await db('provider_services').where({ id: itemId }).first();
    expect(Number(row.price)).toBe(1800);
    expect(row.status).toBe('pending');
    expect(row.photos).toEqual([]);
    expect(row.cover_photo).toBeNull();
  });

  it('only take real image files as photos', async () => {
    const p = await provider(['plumbing']);
    const [{ id: itemId }] = await db('provider_services').insert({ provider_id: p.id, name: 'Fix tap', price: 1500 }).returning('id');
    const res = await request(app).post(`/api/services/market/providers/${p.id}/items/${itemId}/photos`).set('Authorization', `Bearer ${p.token}`)
      .attach('photos', Buffer.from('%PDF-1.4 not an image'), { filename: 'x.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(400);
    expect(JPEG.length).toBeGreaterThan(0);
  });

  it('the dashboard can add and edit them, and the booking form shows their photos', () => {
    const dash = readFileSync(new URL('../src/js/pages/provider-dashboard.js', import.meta.url), 'utf8');
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(dash).toContain('onclick="pdOpenServiceForm()"');
    expect(html).toContain('id="m-provider-service"');
    expect(html).toContain('id="svcrq-item-preview"');
    expect(html).toContain('id="su-skill-1"');
    expect(html).not.toContain('id="su-skills"');
  });
});
