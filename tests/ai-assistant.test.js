import { describe, it, expect } from 'vitest';
import { getAIReply, LANDLORD_ROLES, CRM_ROLES } from '../src/js/ai-assistant.js';

// WI-22. Two defects, both live on a production platform:
//
//  1. The assistant answered "what stays do you have?" out of a hardcoded demo
//     object (PROPS/AGENTS in app.js), handing real users specific, named,
//     priced properties that do not exist and cannot be booked.
//  2. It had no role check of its own. It is reachable from the PUBLIC
//     homepage chat tile, not only the Landlord Portal, so the tenant, rent,
//     CRM and analytics branches would answer for a signed-out visitor.
//
// The strings below are the actual fabrications that used to be returned --
// asserting on them directly means these tests fail if anyone reintroduces the
// demo data, rather than passing on a vaguely-worded replacement.

const FABRICATED_STAYS = [
  'Luxury Beachfront Villa',
  'Safari Lodge — Kilimanjaro View',
  'Mt. Kenya Forest Retreat',
  'Mombasa Old Town Riad',
  'Naivasha Lake House',
];
const FABRICATED_AGENTS = [
  'Amina Kamau', 'James Mutua', "Charles Ndung'u",
  'Fatuma Wanjiku', 'Ruth Ochieng', 'David Kiplagat',
];
const FABRICATED_LAND = [
  'Prime Residential Plot', '2-Acre Agricultural Land',
  'Beachside Commercial Plot', '5-Acre Farm — Nakuru',
];

function expectNoFabrication(reply) {
  for (const name of [...FABRICATED_STAYS, ...FABRICATED_AGENTS, ...FABRICATED_LAND]) {
    expect(reply).not.toContain(name);
  }
}

const REAL_STAYS = [
  { id: 11, type: 'stay', title: 'Garden Cottage', price: 6000, town: 'Nanyuki', county: 'Laikipia' },
  { id: 12, type: 'stay', title: 'Beach Bungalow', price: 9000, town: 'Diani', county: 'Kwale' },
];
const REAL_LAND = [
  { id: 21, type: 'land', title: 'Quarter Acre Plot', price: 2500000, town: 'Juja', county: 'Kiambu' },
];
const REAL_AGENTS = [
  { id: 1, name: 'Wanjiru Kariuki', location: 'Nakuru', rating: 4.5 },
];

const landlordCtx = {
  role: 'landlord',
  landlord: {
    tenants: [{ id: 1, listing_id: 5, status: 'active' }],
    rent: [
      { status: 'paid', tenant_name: 'Paid Tenant' },
      { status: 'overdue', tenant_name: 'Late Tenant' },
    ],
    maintenance: [{ id: 3, title: 'Leaking tap', priority: 'high', listing_id: 5, status: 'open' }],
    properties: [{ id: 5, title: 'Kilimani Flat', price: 45000 }],
    overview: { total_properties: 2, occupied_units: 1, monthly_income: 45000, outstanding: 45000 },
    propTitle: () => 'Kilimani Flat',
  },
};

const agentCtx = {
  role: 'agent',
  crm: {
    leads: [{ id: 1, stage: 'new' }, { id: 2, stage: 'closed' }],
    stages: [{ id: 'new', label: 'New' }, { id: 'closed', label: 'Closed' }],
    viewings: [{ id: 1 }],
    commissions: [{ status: 'pending', commission_amount: 120000 }],
  },
};

describe('AI assistant — fabricated inventory (WI-22 part 1)', () => {
  it('does not invent stays when no real stay listings are loaded', () => {
    const reply = getAIReply('what stays do you have in Diani?', { role: 'buyer' });
    expectNoFabrication(reply);
    // No invented price, either -- the old reply quoted "KES 18,000/night".
    expect(reply).not.toMatch(/KES\s[\d,]+/);
    expect(reply).toMatch(/Stays/i);
  });

  it('answers stays from real listings when they are loaded', () => {
    const reply = getAIReply('any stays available?', {
      role: 'buyer',
      listings: { stays: REAL_STAYS },
    });
    expect(reply).toContain('Garden Cottage');
    expect(reply).toContain('Beach Bungalow');
    expect(reply).toContain('KES 6,000/night');
    expect(reply).toContain('Diani, Kwale');
    expectNoFabrication(reply);
  });

  it('does not invent agents when none are loaded', () => {
    const reply = getAIReply('tell me about your agents', { role: 'buyer' });
    expectNoFabrication(reply);
    // The old reply claimed a precise headcount ("Our Agents (6)") and made-up
    // per-agent sales figures and star ratings.
    expect(reply).not.toMatch(/\(\d+\)/);
    expect(reply).not.toMatch(/⭐\s*4\.\d/);
  });

  it('answers agents from the real verified-agent list when loaded', () => {
    const reply = getAIReply('show me your agents', { role: 'buyer', agents: REAL_AGENTS });
    expect(reply).toContain('Wanjiru Kariuki');
    expect(reply).toContain('Nakuru');
    expectNoFabrication(reply);
  });

  it('does not invent land listings when none are loaded', () => {
    const reply = getAIReply('what land do you have?', { role: 'buyer' });
    expectNoFabrication(reply);
    expect(reply).not.toMatch(/KES\s[\d,]+/);
    // The genuinely-true advice should survive.
    expect(reply).toContain('Ardhi Sasa');
  });

  it('answers land from real listings when they are loaded', () => {
    const reply = getAIReply('any plots for sale?', { role: 'buyer', listings: { land: REAL_LAND } });
    expect(reply).toContain('Quarter Acre Plot');
    expect(reply).toContain('KES 2,500,000');
    expectNoFabrication(reply);
  });

  it('refuses to quote market trends it does not measure', () => {
    const reply = getAIReply('what are the market trends?', { role: 'buyer' });
    // The old reply invented per-area YoY percentages and "best ROI" rankings.
    expect(reply).not.toMatch(/[+-]?\d+(\.\d+)?%/);
    expect(reply).not.toMatch(/Ruiru \(\+/);
    expect(reply).toMatch(/don't publish a market index/i);
  });

  it('refuses to quote mortgage rates it has no feed for', () => {
    const reply = getAIReply('what are mortgage rates?', { role: 'buyer' });
    // Old reply: "13-15% p.a. (KCB, Equity, NCBA)" and "KES 10M at 13% ... KES 117K/month".
    expect(reply).not.toMatch(/\d+(\.\d+)?%/);
    expect(reply).not.toContain('KCB');
    expect(reply).toMatch(/don't have a live rate feed/i);
  });

  it('summary reports only real counts, never PROPS/AGENTS totals', () => {
    const reply = getAIReply('give me a summary', { role: 'buyer' });
    expectNoFabrication(reply);
    // PROPS had 22 entries and AGENTS 6 -- the old summary printed both as
    // "22 properties" and "6 verified agents".
    expect(reply).not.toMatch(/\b22 properties\b/);
    expect(reply).not.toMatch(/\b6 verified agents\b/);
  });

  it('escapes real listing titles, which are agent-supplied and rendered as HTML', () => {
    const reply = getAIReply('any stays?', {
      role: 'buyer',
      listings: { stays: [{ id: 9, type: 'stay', title: '<img src=x onerror=alert(1)>', price: 100, county: 'Nairobi' }] },
    });
    expect(reply).not.toContain('<img src=x');
    expect(reply).toContain('&lt;img src=x');
  });
});

describe('AI assistant — role scoping (WI-22 part 2)', () => {
  // The response function is reachable from the public homepage chat tile, so
  // "the page is already gated" is not a guarantee it can rely on.

  describe('landlord-only data', () => {
    const questions = [
      ['tenant list', 'who are my tenants?'],
      ['overdue rent', 'who is overdue on rent?'],
      ['portfolio income', 'what is my rental income?'],
      ['occupancy', 'what is my occupancy rate?'],
    ];

    for (const [label, q] of questions) {
      it(`refuses ${label} for a signed-out visitor, with a reason and no data`, () => {
        const reply = getAIReply(q, {});
        expect(reply).toContain('🔒');
        expect(reply).toMatch(/signed-out visitor/i);
        expect(reply).toMatch(/landlord account/i);
        // Not silence.
        expect(reply.length).toBeGreaterThan(40);
        // And not a fabricated or hollow "0 tenants" summary that reads as if
        // the asker simply has an empty portfolio.
        expect(reply).not.toMatch(/Tenant Overview/);
        expect(reply).not.toMatch(/Portfolio Analytics/);
      });

      it(`refuses ${label} for a signed-in buyer, naming their actual role`, () => {
        const reply = getAIReply(q, { role: 'buyer' });
        expect(reply).toContain('🔒');
        expect(reply).toContain('buyer');
        expect(reply).not.toMatch(/Tenant Overview/);
        expect(reply).not.toMatch(/Portfolio Analytics/);
      });
    }

    it('refuses tenant data for an agent — adjacent role, still not theirs', () => {
      const reply = getAIReply('who is overdue on rent?', agentCtx);
      expect(reply).toContain('🔒');
      expect(reply).not.toMatch(/Tenant Overview/);
    });

    it('answers tenant data for a landlord, from real landlord-scoped data', () => {
      const reply = getAIReply('who is overdue on rent?', landlordCtx);
      expect(reply).toContain('Tenant Overview (1 total)');
      expect(reply).toContain('Late Tenant');
      expect(reply).not.toContain('🔒');
    });

    it('answers portfolio analytics for a landlord, with real figures', () => {
      const reply = getAIReply('what is my rental income?', landlordCtx);
      expect(reply).toContain('KES 45,000');
      expect(reply).toContain('50%'); // 1 occupied of 2 properties
      expect(reply).toContain('Kilimani Flat');
      expect(reply).not.toContain('🔒');
    });

    it('answers for an admin too, matching the server guard', () => {
      const reply = getAIReply('who are my tenants?', { ...landlordCtx, role: 'admin' });
      expect(reply).toContain('Tenant Overview');
      expect(reply).not.toContain('🔒');
    });

    it('exports a role set matching server/routes/landlord.js', () => {
      expect(LANDLORD_ROLES).toEqual(['landlord', 'admin']);
    });
  });

  describe('agent-only CRM data', () => {
    it('refuses the CRM pipeline for a signed-out visitor', () => {
      const reply = getAIReply('show me the CRM pipeline', {});
      expect(reply).toContain('🔒');
      expect(reply).toMatch(/agent account/i);
      expect(reply).not.toMatch(/Pipeline Commission/);
    });

    it('refuses the CRM pipeline for a landlord — the server scopes CRM to agents', () => {
      const reply = getAIReply('how many leads do I have?', landlordCtx);
      expect(reply).toContain('🔒');
      expect(reply).not.toMatch(/Pipeline Commission/);
    });

    it('answers the CRM pipeline for an agent, with real figures', () => {
      const reply = getAIReply('show me the CRM pipeline', agentCtx);
      expect(reply).toContain('New: 1 leads');
      expect(reply).toContain('Closed: 1 leads');
      expect(reply).toContain('KES 120,000');
      expect(reply).not.toContain('🔒');
    });

    it('exports a role set matching server/routes/crm.js', () => {
      expect(CRM_ROLES).toEqual(['agent', 'admin']);
    });
  });

  describe('maintenance — any signed-in user, matching requireAuth', () => {
    it('refuses for a signed-out visitor', () => {
      const reply = getAIReply('I have a leaking pipe', {});
      expect(reply).toContain('🔒');
      expect(reply).not.toMatch(/Maintenance Requests \(/);
    });

    it('answers for a signed-in landlord with their real requests', () => {
      const reply = getAIReply('any maintenance open?', landlordCtx);
      expect(reply).toContain('Maintenance Requests (1 open)');
      expect(reply).toContain('Leaking tap');
      expect(reply).not.toContain('🔒');
    });
  });

  describe('public categories stay public', () => {
    it.each([
      ['stays', 'what stays do you have?'],
      ['agents', 'show me your agents'],
      ['land', 'any land for sale?'],
      ['services', 'I need a cleaner'],
      ['greeting', 'habari'],
      ['diaspora', 'buying from abroad'],
    ])('answers %s for a signed-out visitor without a refusal', (_label, q) => {
      const reply = getAIReply(q, {});
      expect(reply).not.toContain('🔒');
      expect(reply.length).toBeGreaterThan(40);
      expectNoFabrication(reply);
    });
  });

  describe('robustness', () => {
    it('does not throw on a missing context', () => {
      expect(() => getAIReply('hello')).not.toThrow();
    });

    it('does not throw on empty or non-string input', () => {
      expect(() => getAIReply('')).not.toThrow();
      expect(() => getAIReply(null, {})).not.toThrow();
      expect(() => getAIReply(undefined, { role: 'landlord' })).not.toThrow();
    });

    it('does not throw when a role is present but its data arrays are missing', () => {
      const reply = getAIReply('who is overdue on rent?', { role: 'landlord' });
      expect(reply).toContain('Tenant Overview (0 total)');
    });
  });
});

describe('replies link to the real pages', () => {
  it('links each stay to its page and the list to the Stays page', () => {
    const reply = getAIReply('any bnbs?', { listings: { stays: [
      { id: 41, title: 'Garden Cottage', price: 6000, town: 'Diani', county: 'Kwale' },
    ] } });
    expect(reply).toContain('<a href="/listing/41" data-page-link>Garden Cottage</a>');
    expect(reply).toContain('href="/stays"');
  });

  it('narrows to the county the question names and links that county\'s page', () => {
    const reply = getAIReply('bnbs in Kwale please', { listings: { stays: [
      { id: 41, title: 'Garden Cottage', price: 6000, town: 'Diani', county: 'Kwale' },
      { id: 42, title: 'Lake View', price: 8000, town: 'Naivasha', county: 'Nakuru' },
    ] } });
    expect(reply).toContain('Garden Cottage');
    expect(reply).not.toContain('Lake View');
    expect(reply).toContain('href="/stays/kwale"');
  });

  it('still links the Stays page when no stays are loaded', () => {
    expect(getAIReply('show me stays', {})).toContain('href="/stays"');
  });

  it('links agents to their cards', () => {
    const reply = getAIReply('find an agent', { agents: [{ id: 7, name: 'Wanjiru Kariuki', location: 'Nakuru' }] });
    expect(reply).toContain('href="/agent/7"');
    expect(reply).toContain('href="/agents"');
  });
});
