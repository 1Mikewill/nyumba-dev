import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  whatsappLink, smsLink, tenantPhoneDigits, channelSummary, sendOutcome, bulkOutcome,
  shortAgo, tenantBalance, lastReminderFor, tenantThreadList, tenantMessageTemplates,
  broadcastTemplates, nextRentMonthLabel,
} from '../src/js/landlord-portal.js';

// Pure helpers behind the Landlord Portal's tenant threads, reminder buttons
// and toasts (src/js/landlord-portal.js). The rule that matters most: the
// portal never tells a landlord a message was sent on a channel OMARI can't
// confirm.

describe('WhatsApp and SMS links', () => {
  it('turns any common Kenyan number format into one international number', () => {
    for (const phone of ['0712345678', '+254 712 345 678', '254712345678', '712345678', '0712-345-678']) {
      expect(tenantPhoneDigits(phone)).toBe('254712345678');
    }
    expect(tenantPhoneDigits('')).toBeNull();
    expect(tenantPhoneDigits('12')).toBeNull();
  });

  it('fills in the message text, line breaks included', () => {
    expect(whatsappLink('0712345678', 'Hi Jane\nRent is due')).toBe('https://wa.me/254712345678?text=Hi%20Jane%0ARent%20is%20due');
    expect(smsLink('0712345678', 'Hi & thanks')).toBe('sms:+254712345678?&body=Hi%20%26%20thanks');
    expect(whatsappLink(null, 'x')).toBeNull();
    expect(smsLink('n/a', 'x')).toBeNull();
  });
});

describe('channel wording', () => {
  it('only calls an email "Emailed" when it was really sent', () => {
    expect(channelSummary({ email: 'sent' }).map(c => c.label)).toEqual(['Emailed']);
    expect(channelSummary({ email: 'logged' })[0].label).toMatch(/not sent/);
    expect(channelSummary({ email: 'logged' })[0].tone).toBe('warn');
    expect(channelSummary({ email: 'failed' })[0].tone).toBe('bad');
    expect(channelSummary({ whatsapp: 'opened', email: 'sent', app: 'delivered' }).map(c => c.key)).toEqual(['email', 'app', 'whatsapp']);
    expect(channelSummary({ whatsapp: 'opened' })[0].label).toBe('Opened in WhatsApp');
    expect(channelSummary(null)).toEqual([]);
  });

  it('writes an honest toast for one send', () => {
    expect(sendOutcome({ email: 'sent' }, 'Jane Achieng')).toBe('Emailed Jane');
    expect(sendOutcome({ email: 'logged' }, 'Jane')).toMatch(/^Logged only/);
    expect(sendOutcome({ email: 'logged' }, 'Jane')).not.toMatch(/Emailed/);
    expect(sendOutcome({ email: 'sent', app: 'delivered' }, 'Jane')).toBe("Emailed Jane · Delivered to Jane's OMARI inbox");
    expect(sendOutcome({ whatsapp: 'opened' }, 'Jane')).toBe('Saved. Finish sending it in WhatsApp');
  });

  it('summarizes bulk sends and reminder runs', () => {
    expect(bulkOutcome({ reached: 2, sent: 2, unreachable: [{}] })).toBe('Sent to 2 tenants · 2 emailed · 1 with no email: use WhatsApp or SMS');
    expect(bulkOutcome({ reminded: 1, logged: 1, skipped_recent: 2, remaining: 3 }, 'Reminded'))
      .toBe('Reminded 1 tenant · 1 logged only (no real email is configured on this server) · 2 reminded in the last 24 hours, skipped · 3 more still to remind: run it again');
    expect(bulkOutcome({ reminded: 0, unreachable: [] }, 'Reminded')).toBe('Nobody needed a reminder');
  });

  it('never uses an em dash in the new copy', () => {
    const texts = [
      sendOutcome({ email: 'logged', app: 'delivered', whatsapp: 'opened', sms: 'opened' }, 'Jane'),
      bulkOutcome({ reached: 3, sent: 1, logged: 1, failed: 1, app: 1, skipped_recent: 1, unreachable: [{}], remaining: 1 }),
      ...channelSummary({ email: 'logged', app: 'delivered', whatsapp: 'opened', sms: 'opened' }).map(c => c.label),
      ...tenantMessageTemplates({ tenantName: 'Jane', landlordName: 'Grace', property: 'Riverside (3A)' }).map(t => t.text),
      ...broadcastTemplates({ landlordName: 'Grace', now: new Date(2026, 6, 10) }).map(t => t.text),
    ];
    for (const text of texts) expect(text).not.toContain('—');
  });
});

describe('balances, reminders and thread order', () => {
  const rent = [
    { id: 1, tenant_id: 7, amount: 25000, remaining_balance: 25000, display_status: 'overdue' },
    { id: 2, tenant_id: 7, amount: 25000, remaining_balance: 10000, display_status: 'partial' },
    { id: 3, tenant_id: 7, amount: 25000, remaining_balance: 0, display_status: 'paid' },
    { id: 4, tenant_id: 8, amount: 30000, status: 'pending' },
  ];

  it('adds up what a tenant still owes', () => {
    expect(tenantBalance(rent, 7)).toEqual({ total: 35000, overdue: true, count: 2 });
    expect(tenantBalance(rent, 8)).toEqual({ total: 30000, overdue: false, count: 1 });
    expect(tenantBalance(rent, 9)).toEqual({ total: 0, overdue: false, count: 0 });
    expect(tenantBalance(null, 7).total).toBe(0);
  });

  it('finds the latest reminder that actually went out for a charge', () => {
    const messages = [
      { kind: 'rent_reminder', rent_payment_ids: [1, 2], channels: { email: 'sent' }, created_at: '2026-07-02T08:00:00Z' },
      { kind: 'rent_reminder', rent_payment_ids: [2], channels: { whatsapp: 'opened' }, created_at: '2026-07-05T08:00:00Z' },
      { kind: 'rent_reminder', rent_payment_ids: [1, 2], channels: { email: 'logged' }, created_at: '2026-07-08T08:00:00Z' },
      { kind: 'rent_reminder', rent_payment_ids: [1], channels: { email: 'failed' }, created_at: '2026-07-09T08:00:00Z' },
      { kind: 'message', rent_payment_ids: [], channels: { email: 'sent' }, created_at: '2026-07-06T08:00:00Z' },
    ];
    expect(lastReminderFor(messages, 2)).toBe('2026-07-05T08:00:00Z');
    expect(lastReminderFor(messages, 1)).toBe('2026-07-02T08:00:00Z');
    expect(lastReminderFor(messages, 3)).toBeNull();
  });

  it('lists the latest conversation first, counts unread replies, then the rest by name', () => {
    const tenants = [{ id: 1, name: 'Zed' }, { id: 2, name: 'Amina' }, { id: 3, name: 'Brian' }, { id: 4, name: 'Carol' }];
    const messages = [
      { tenant_id: 3, direction: 'out', created_at: '2026-07-01T08:00:00Z' },
      { tenant_id: 1, direction: 'out', created_at: '2026-07-03T08:00:00Z' },
      { tenant_id: 1, direction: 'in', read: false, created_at: '2026-07-04T08:00:00Z' },
    ];
    const list = tenantThreadList(tenants, messages);
    expect(list.map(t => t.tenant.name)).toEqual(['Zed', 'Brian', 'Amina', 'Carol']);
    expect(list[0].unread).toBe(1);
    expect(list[0].last.direction).toBe('in');
    expect(list[2].last).toBeNull();
  });

  it('shows short relative times', () => {
    const now = new Date('2026-07-10T12:00:00Z');
    expect(shortAgo('2026-07-10T11:59:40Z', now)).toBe('just now');
    expect(shortAgo('2026-07-10T11:15:00Z', now)).toBe('45m ago');
    expect(shortAgo('2026-07-10T07:00:00Z', now)).toBe('5h ago');
    expect(shortAgo('2026-07-07T12:00:00Z', now)).toBe('3d ago');
    expect(shortAgo(null, now)).toBe('');
  });
});

describe('templates', () => {
  it('personalizes tenant templates without placeholders', () => {
    const list = tenantMessageTemplates({ tenantName: 'Jane Achieng', landlordName: 'Grace Wanjiku', property: 'Riverside Court · 3A' });
    expect(list.map(t => t.id)).toEqual(['maintenance', 'received', 'notice']);
    expect(list[0].text).toBe('Hi Jane, we need to arrange a maintenance visit at Riverside Court · 3A. Please reply with a day and time that suits you this week. Thank you. Grace');
    for (const t of list) expect(t.text).not.toMatch(/[[\]{}]/);
  });

  it('names next month for the rent-due notice, or this month on the 1st', () => {
    expect(nextRentMonthLabel(new Date(2026, 6, 10))).toBe('August 2026');
    expect(nextRentMonthLabel(new Date(2026, 7, 1))).toBe('August 2026');
    expect(nextRentMonthLabel(new Date(2026, 11, 15))).toBe('January 2027');
    const rentDue = broadcastTemplates({ landlordName: 'Grace', now: new Date(2026, 6, 10) }).find(t => t.id === 'rent_due');
    expect(rentDue.text).toContain('rent for August 2026 is due on the 1st');
  });
});

describe('portal wiring', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const markup = fs.readFileSync(path.join(root, 'src/js/pages/landlord-dashboard.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'src/js/app.js'), 'utf8');
  const landlord = fs.readFileSync(path.join(root, 'src/js/landlord.js'), 'utf8');

  it('exposes every handler the new markup calls by name', () => {
    const handlers = new Set();
    for (const source of [markup, landlord]) {
      for (const match of source.matchAll(/on(?:click|change|keydown)="[^"]*?\b(ldp[A-Z]\w*)\(/g)) handlers.add(match[1]);
      for (const match of source.matchAll(/onclick="(?:event\.stopPropagation\(\);)?(ldp[A-Z]\w*)\(/g)) handlers.add(match[1]);
    }
    const missing = [...handlers].filter(name => !new RegExp(`window\\.${name}\\s*=`).test(app));
    expect(missing).toEqual([]);
  });

  it('asks for a tenant email and offers automatic reminders', () => {
    expect(markup).toContain('id="ldp-nt-email"');
    expect(markup).toContain('id="ldp-auto-remind"');
    expect(markup).toContain('id="ldp-rent-remind-all"');
    expect(markup).toContain('id="ldp-msg-tab-tenants"');
  });
});
