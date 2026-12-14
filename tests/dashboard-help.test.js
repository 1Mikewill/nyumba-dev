import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DASHBOARD_HELP, pageTopicKey } from '../src/js/dashboard-help-content.js';
import { helpIconHtml, helpBarHtml, topicHtml } from '../src/js/dashboard-help.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

// Which source file draws each dashboard, and how its pages are marked.
const DASHBOARDS = {
  landlord: { file: 'src/js/pages/landlord-dashboard.js', view: /<div class="ldp-view[^"]*" id="([^"]+)"/g },
  host: { file: 'src/js/pages/host-dashboard.js', view: /<div class="ldp-view[^"]*" id="([^"]+)"/g },
  provider: { file: 'src/js/pages/provider-dashboard.js', view: /<div class="ldp-view[^"]*" id="([^"]+)"/g },
  agent: { file: 'src/js/pages/agent-dashboard.js', view: /id="(crm-panel-[a-z]+)"/g },
  buyer: { file: 'src/js/pages/user-dashboard.js', view: null },
};

const allText = (help) => [
  help.name,
  ...help.guide.flatMap(s => [s.title, s.body]),
  ...Object.values(help.topics).flatMap(t => [t.title, t.intro, ...(t.items || []).flat()]),
];

describe('dashboard help content', () => {
  it('covers every dashboard except admin', () => {
    expect(Object.keys(DASHBOARD_HELP).sort()).toEqual(['agent', 'buyer', 'host', 'landlord', 'provider']);
  });

  for (const [role, { file, view }] of Object.entries(DASHBOARDS)) {
    describe(role, () => {
      const help = DASHBOARD_HELP[role];
      const source = read(file);

      it('has a first-visit guide of 4 to 6 steps, each with a title and words', () => {
        expect(help.guide.length).toBeGreaterThanOrEqual(4);
        expect(help.guide.length).toBeLessThanOrEqual(6);
        for (const step of help.guide) {
          expect(step.title.length).toBeGreaterThan(3);
          expect(step.body.length).toBeGreaterThan(20);
        }
      });

      it('explains every page of the dashboard', () => {
        if (!view) { expect(pageTopicKey(role, null)).toBe('overview'); return; }
        const ids = [...source.matchAll(view)].map(m => m[1]);
        // Messages views built by src/js/portal-inbox.js's portalInboxViewHtml().
        ids.push(...[...source.matchAll(/portalInboxViewHtml\('([^']+)'/g)].map(m => m[1]));
        expect(ids.length).toBeGreaterThan(2);
        for (const id of ids) {
          expect(help.pages[id], `${role}: no help for page ${id}`).toBeTruthy();
          expect(help.topics[help.pages[id]], `${role}: page ${id} points at a missing topic`).toBeTruthy();
        }
      });

      it('has a topic for every section marked with an ⓘ', () => {
        const keys = [...source.matchAll(/data-help="([a-z-]+)"/g)].map(m => m[1]);
        const inline = [...source.matchAll(/helpIconHtml\('([a-z]+)', '([a-z-]+)'\)/g)].map(m => [m[1], m[2]]);
        for (const key of keys) expect(help.topics[key], `${role}: no topic "${key}"`).toBeTruthy();
        for (const [r, key] of inline) expect(DASHBOARD_HELP[r].topics[key], `${r}: no topic "${key}"`).toBeTruthy();
      });

      it('gives every topic a title and an explanation', () => {
        for (const [key, topic] of Object.entries(help.topics)) {
          expect(topic.title, key).toBeTruthy();
          expect(topic.intro, key).toBeTruthy();
          for (const item of topic.items || []) {
            expect(item).toHaveLength(2);
            expect(item[1].length, `${key}: ${item[0]}`).toBeGreaterThan(8);
          }
        }
      });

      it('uses no em dashes', () => {
        for (const text of allText(help)) expect(text, text).not.toMatch(/—/);
      });
    });
  }

  it('does not explain placeholder buttons as if they worked', () => {
    const words = Object.values(DASHBOARD_HELP).flatMap(allText).join(' ');
    // These buttons only show a message today and do nothing else.
    expect(words).not.toMatch(/Download KRA Report|Export Report/);
  });
});

describe('dashboard help markup', () => {
  it('builds an ⓘ button that names what it explains', () => {
    const html = helpIconHtml('landlord', 'paybill');
    expect(html).toContain('class="help-i"');
    expect(html).toContain('data-help-key="paybill"');
    expect(html).toContain('aria-label="What is Your M-Pesa Paybill?"');
    expect(helpIconHtml('landlord', 'no-such-topic')).toBe('');
  });

  it('builds the top bar buttons', () => {
    const html = helpBarHtml('host');
    expect(html).toContain('help-page-btn');
    expect(html).toContain('data-guide-role="host"');
    expect(html).toContain('How it works');
    expect(html).toContain('About this page');
  });

  it('escapes the words it shows', () => {
    expect(topicHtml({ title: 'x', intro: '<b>a</b>', items: [['<i>', 'x & y']] }))
      .toBe('<p>&lt;b&gt;a&lt;/b&gt;</p><ul><li><b>&lt;i&gt;</b> x &amp; y</li></ul>');
  });

  it('opens on every dashboard from the router', () => {
    const router = read('src/js/router.js');
    for (const role of ['buyer', 'agent', 'landlord', 'host', 'provider']) {
      expect(router).toContain(`showDashboardHelp('${role}')`);
    }
  });
});
