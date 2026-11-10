import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderAgentDashboardPage } from '../src/js/pages/agent-dashboard.js';

describe('agent CRM access gating', () => {
  let root;
  let originalWindow;
  let originalDocument;

  beforeEach(() => {
    originalWindow = globalThis.window;
    originalDocument = globalThis.document;

    root = {
      dataset: {},
      innerHTML: '',
    };

    globalThis.document = {
      getElementById(id) {
        return id === 'agent-dashboard' ? root : null;
      },
    };

    globalThis.window = {
      currentUser: null,
    };
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }

    if (originalDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  it('renders the agent CRM access denied view for non-agent users', () => {
    renderAgentDashboardPage();

    expect(root.innerHTML).toContain('Agent access only');
    expect(root.innerHTML).toContain('The Agent CRM is restricted');
  });

  it('routes the access denied back button through the portal close handler', () => {
    const calls = [];
    globalThis.window.currentUser = { role: 'buyer' };
    globalThis.window.closeAgentPortal = () => calls.push('closed');

    renderAgentDashboardPage();

    const match = root.innerHTML.match(/<button[^>]*onclick="([^"]+)"[^>]*>Back to OMARI<\/button>/);
    expect(match).not.toBeNull();

    const handler = new Function('closeAgentPortal', `return (function(){${match[1]}}).call(this);`);
    handler.call({}, globalThis.window.closeAgentPortal);

    expect(calls).toEqual(['closed']);
  });

  it('renders the Agent CRM shell for verified agent users', () => {
    globalThis.window.currentUser = { role: 'agent' };

    renderAgentDashboardPage();

    expect(root.dataset.rendered).toBe('1');
    expect(root.innerHTML).toContain('OMARI Agent CRM');
    expect(root.innerHTML).toContain('Lead pipeline, commissions, viewings');
  });

  it('renders the real notification panel and Requests navigation target', () => {
    globalThis.window.currentUser = { role: 'agent' };

    renderAgentDashboardPage();

    expect(root.innerHTML).toContain('onclick="agpToggleNotifications(event)"');
    expect(root.innerHTML).toContain('id="agp-notif-list"');
    expect(root.innerHTML).toContain('id="agp-notif-dot"');
    expect(root.innerHTML).toContain('id="agp-nav-requests"');
    expect(root.innerHTML).not.toContain("T('3 notifications - all read')");
  });

  it('initializes the CRM portal on render for verified agent users', () => {
    globalThis.window.currentUser = { role: 'agent' };
    const calls = [];
    globalThis.window.setCRMTab = (tab) => calls.push(tab);

    renderAgentDashboardPage();

    expect(calls).toEqual(['pipeline']);
  });

  it('wire-ups the CRM nav click handler for switching tabs', () => {
    globalThis.window.currentUser = { role: 'agent' };
    const calls = [];
    globalThis.window.setCRMTab = (tab, navEl) => calls.push({ tab, navEl });

    renderAgentDashboardPage();
    calls.length = 0;

    const match = root.innerHTML.match(/id="agp-nav-leads" onclick="([^"]+)"/);
    expect(match).not.toBeNull();

    const handler = new Function('setCRMTab', `return (function(){${match[1]}}).call(this);`);
    const navEl = { id: 'agp-nav-leads' };
    handler.call(navEl, globalThis.window.setCRMTab);

    expect(calls).toEqual([{ tab: 'leads', navEl }]);
  });
});
