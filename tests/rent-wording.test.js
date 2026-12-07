import { describe, it, expect } from 'vitest';
import { paybillStatus, paymentReason, paymentStatus } from '../src/js/rent-wording.js';

const account = (registration_status, verification_state = 'unverified') => ({ registration_status, verification_state });

describe('paybillStatus', () => {
  it('names the three everyday states and shows setup only until connected', () => {
    expect(paybillStatus(null)).toMatchObject({ label: 'Not connected', showSetup: true });
    expect(paybillStatus(account('registered'))).toMatchObject({ label: 'Waiting for OMARI to check', showSetup: false });
    expect(paybillStatus(account('registered', 'verified'))).toMatchObject({ label: 'Working', showSetup: false });
  });

  it('keeps setup available and offers a retry when connecting went wrong', () => {
    for (const state of ['failed', 'manual_required', 'reconnect_requested']) {
      expect(paybillStatus(account(state))).toMatchObject({ showSetup: true, canRetry: true });
    }
    expect(paybillStatus(account('pending'))).toMatchObject({ label: 'Not finished', canRetry: false });
  });
});

describe('payment wording', () => {
  it('never calls an unchecked payment matched', () => {
    expect(paymentStatus({ status: 'review', verification_state: 'unverified' }).label).toBe('Being checked');
  });

  it('says how much is still to match, and when a payment was not counted', () => {
    expect(paymentStatus({ status: 'partially_allocated', verification_state: 'verified', unallocated_amount: 1500 }).label)
      .toBe('KES 1,500 still to match');
    expect(paymentStatus({ status: 'allocated', verification_state: 'verified' }).label).toBe('Matched to rent');
    expect(paymentStatus({ status: 'rejected', verification_state: 'rejected' }).label).toBe('Not counted');
  });

  it('never shows an internal reason code to a landlord', () => {
    expect(paymentReason({ review_reason: 'no_exact_invoice_reference' })).toMatch(/does not match any rent/);
    expect(paymentReason({ review_reason: 'something_new' })).toBe('This payment needs a look.');
  });
});
