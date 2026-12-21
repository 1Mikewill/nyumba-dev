import { describe, it, expect } from 'vitest';
import {
  getAssistantResponse, dashboardHelpAnswer, destinationFor, faqAnswer, isHowTo, welcomeHtml, tokens,
} from '../src/js/assistant-help.js';

// Owner's request 2026-12-21: answer dashboard and platform questions, take
// people where they ask to go, and drop the "I answer from real listings"
// disclaimer.
const noData = () => null;

describe('going where the user asks', () => {
  it.each([
    ['agents', 'agents', undefined],
    ['show me bnbs in Naivasha', 'stays', undefined],
    ['airbnb', 'stays', undefined],
    ['land for sale in Kitengela', 'land', undefined],
    ['houses to rent in Kilimani', 'properties', 'rent'],
    ['take me to properties', 'properties', undefined],
    ['find a plumber', 'services', undefined],
  ])('"%s" opens %s', (q, page, tgl) => {
    const res = getAssistantResponse(q, { role: null, dataReply: noData });
    expect(res.go).toBe(true);
    expect(res.action.type).toBe('page');
    expect(res.action.page).toBe(page);
    expect(res.action.tgl).toBe(tgl);
  });

  it('opens the user\'s own dashboard, or sign in for a visitor', () => {
    expect(getAssistantResponse('my dashboard', { role: 'host', dataReply: noData }).action.page).toBe('host-dashboard');
    expect(getAssistantResponse('dashboard', { role: null, dataReply: noData }).action.page).toBe('signin');
  });

  it('does not jump away on a how-to question, but offers the page', () => {
    const res = getAssistantResponse('How do I list a property?', { role: 'agent', dataReply: noData });
    expect(res.go).toBe(false);
    expect(res.html).toMatch(/List a Property/);
    expect(res.action.page).toBe('list-property');
  });

  it('keeps a question about the user\'s own figures on the live answer', () => {
    const res = getAssistantResponse('which tenants are overdue', {
      role: 'landlord', dataReply: () => ({ html: 'Overdue tenants: Ochieng', personal: true }),
    });
    expect(res.go).toBe(false);
    expect(res.html).toContain('Ochieng');
  });
});

describe('dashboard help', () => {
  it("answers a landlord's how-to from their dashboard notes, with the view to open", () => {
    const res = getAssistantResponse('how do I add a tenant', { role: 'landlord', inDashboard: true, dataReply: noData });
    expect(res.action.type).toBe('view');
    expect(res.action.view).toBe('ldp-tenants');
    expect(res.html).toMatch(/Tenants/);
    expect(res.go).toBe(false);
  });

  it('finds the right page for other roles', () => {
    expect(dashboardHelpAnswer('where do I see my payouts', 'host').view).toBe('hd-payments');
    expect(dashboardHelpAnswer('verify my EARB licence', 'agent').view).toBe('crm-panel-earb');
    expect(dashboardHelpAnswer('add photos of my work', 'provider').view).toBe('pd-portfolio');
  });

  it('returns nothing for a role with no dashboard notes or an empty question', () => {
    expect(dashboardHelpAnswer('anything', 'nobody')).toBeNull();
    expect(dashboardHelpAnswer('the', 'landlord')).toBeNull();
  });
});

describe('how OMARI works', () => {
  it.each([
    ['How do I sign up?', 'signup'],
    ['how can I pay with mpesa', undefined],
    ['how do I book a stay', 'stays'],
    ['how do I reset my password', 'signin'],
  ])('%s', (q, to) => {
    const faq = faqAnswer(q);
    expect(faq).toBeTruthy();
    expect(faq.to).toBe(to);
  });

  it('greets, and mentions the dashboard when inside one', () => {
    const res = getAssistantResponse('hi', { role: 'landlord', inDashboard: true, dataReply: noData });
    expect(res.html).toMatch(/Landlord Dashboard/);
  });
});

describe('welcome', () => {
  it('drops the old disclaimer', () => {
    expect(welcomeHtml(null, false)).not.toMatch(/I answer from real listings/);
    expect(welcomeHtml('provider', true)).toMatch(/Provider Dashboard/);
  });
});

describe('helpers', () => {
  it('spots how-to questions', () => {
    expect(isHowTo('How do I add a unit?')).toBe(true);
    expect(isHowTo('where is my plan')).toBe(true);
    expect(isHowTo('agents in Nakuru')).toBe(false);
  });
  it('tokenizes without stop words and with simple stems', () => {
    expect(tokens('How do I add my Tenants?')).toEqual(['add', 'tenant']);
  });
  it('matches whole words, so "stayed" is not "stay" and "landlord" is not "land"', () => {
    expect(destinationFor('I am a landlord')).toBeNull();
  });
});
