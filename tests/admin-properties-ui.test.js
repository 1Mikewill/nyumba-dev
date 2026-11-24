import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminSetPropertyStatus, loadAdminProperties } from '../src/js/admin-properties.js';

const elements = {};

function mockElement(id) {
  if (!elements[id]) elements[id] = { innerHTML: '', textContent: '', disabled: false };
  return elements[id];
}

function response(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

describe('admin building moderation UI', () => {
  beforeEach(() => {
    Object.keys(elements).forEach(key => delete elements[key]);
    vi.stubGlobal('document', {
      getElementById: mockElement,
      querySelectorAll: () => [],
    });
    vi.stubGlobal('localStorage', { getItem: () => 'admin-token' });
    vi.stubGlobal('window', {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders building details and unit listing statuses separately', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({
      total: 1,
      summary: { status: { pending: 1, live: 0 } },
      data: [{
        id: 21,
        title: '<Riverside Apartments>',
        county: 'Nairobi',
        town: 'Westlands',
        agent_name: 'A & B',
        agent_email: 'owner@example.test',
        created_at: '2026-01-02T00:00:00.000Z',
        cover_photo: 'https://images.example.test/building.jpg',
        photos: ['https://images.example.test/courtyard.jpg', 'javascript:alert(1)'],
        unit_types: [
          { id: 1, title: 'Bedsitter', unit_type: 'Bedsitter', type: 'rent', price: 8000, unit_count: 5, status: 'pending' },
          { id: 2, title: 'One Bedroom', unit_type: 'One Bedroom', type: 'rent', price: 18000, status: 'live' },
        ],
      }],
    })));

    await loadAdminProperties('pending');

    const html = mockElement('ad-properties').innerHTML;
    expect(html).toContain('&lt;Riverside Apartments&gt;');
    expect(html).toContain('A &amp; B');
    expect(html).toContain('Review photos (2)');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('5 units');
    expect(html).toContain('Listing status: <strong>pending</strong>');
    expect(html).toContain('Listing status: <strong>live</strong>');
    expect(html).toContain('Approving a building does not approve its unit listings');
    expect(mockElement('ad-property-pending-count').textContent).toBe(1);
    expect(mockElement('ad-property-pending-tab-count').textContent).toBe(1);
  });

  it('updates the building status then refreshes the current queue', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({ message: 'Property marked live' }))
      .mockResolvedValueOnce(response({ total: 0, summary: {}, data: [] }));
    vi.stubGlobal('fetch', fetch);

    await adminSetPropertyStatus(21, 'live');

    expect(fetch).toHaveBeenNthCalledWith(1, '/api/admin/properties/21/status', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ status: 'live' }),
    }));
    expect(fetch).toHaveBeenNthCalledWith(2, expect.stringContaining('/api/admin/properties?'), expect.any(Object));
    expect(mockElement('ad-properties').innerHTML).toContain('No pending buildings.');
  });
});
