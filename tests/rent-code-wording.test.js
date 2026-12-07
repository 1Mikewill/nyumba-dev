import { describe, it, expect } from 'vitest';
import { rentReminderText } from '../server/tenantMessaging.js';
import { tenantMessageTemplates } from '../src/js/landlord-portal.js';

const charges = [{ period: '2026-10', due_date: '2026-10-01', remaining_balance: 8000, payment_reference: 'RP9' }];
const reminder = extra => rentReminderText({ tenantName: 'John', property: 'B4', charges, today: '2026-10-10', ...extra });

describe('telling tenants how to pay', () => {
  it('gives the house code, and not the month number, once a tenant has one', () => {
    const text = reminder({ paybillShortcode: '654321', rentCode: 'B4' });
    expect(text).toContain('Paybill 654321, account number B4.');
    expect(text).not.toContain('RP9');
  });

  it('keeps the month numbers for a tenant with no code', () => {
    expect(reminder({ paybillShortcode: '654321' })).toContain('account no. RP9');
  });

  it('never mentions a code without a connected Paybill', () => {
    expect(reminder({ rentCode: 'B4' })).not.toContain('account number');
  });

  it('offers payment instructions only when there is both a Paybill and a code', () => {
    const ids = extra => tenantMessageTemplates({ tenantName: 'John', ...extra }).map(t => t.id);
    expect(ids({ paybill: '654321', rentCode: 'B4' })[0]).toBe('pay');
    expect(ids({ paybill: '654321' })).not.toContain('pay');
    expect(ids({ rentCode: 'B4' })).not.toContain('pay');
  });
});
