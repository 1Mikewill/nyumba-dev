import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

// Guards the verified/unverified ring around the agent and provider dashboard avatars.
// The ring is the same teal (verified) and stone (not verified) used by the EARB and
// provider badges. These are source-text checks, like the other guards in this folder:
// they pin the wiring, not the rendered colour.

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(path.join(here, '..', ...p), 'utf8');

const primitives = read('src', 'js', 'ui-primitives.js');
const agentCrm = read('src', 'js', 'agent-crm.js');
const providerDash = read('src', 'js', 'pages', 'provider-dashboard.js');
const css = read('src', 'css', 'main.css');

describe('avatar verified ring', () => {
  it('defines one shared helper that toggles both ring classes', () => {
    expect(primitives).toMatch(/export function setAvatarVerifiedRing\(elId, verified\)/);
    expect(primitives).toMatch(/classList\.toggle\('ring-verified', !!verified\)/);
    expect(primitives).toMatch(/classList\.toggle\('ring-unverified', !verified\)/);
  });

  it('styles both rings in the existing verified teal and not-verified stone', () => {
    expect(css).toMatch(/\.ldp-avatar\.ring-verified\s*\{[^}]*#2A9D8F/);
    expect(css).toMatch(/\.ldp-avatar\.ring-unverified\s*\{[^}]*#8A8070/);
  });

  it('agent dashboard ring comes from the licence status and defaults to not verified', () => {
    expect(agentCrm).toMatch(/import\s*\{[^}]*setAvatarVerifiedRing[^}]*\}\s*from '\.\/ui-primitives\.js'/);
    expect(agentCrm).toMatch(/fetch\('\/api\/crm\/licence'/);
    expect(agentCrm).toMatch(/setAvatarVerifiedRing\('agp-user-avatar', !!licence && licence\.status === 'verified'\)/);
    expect(agentCrm).toMatch(/catch \(err\) \{\s*setAvatarVerifiedRing\('agp-user-avatar', false\);/);
    expect(agentCrm).toMatch(/agpUpdateBadges\(\);\s*loadAgentAvatarRing\(\);/);
  });

  it('provider dashboard ring follows the profile verified flag, grey when there is no profile', () => {
    expect(providerDash).toMatch(/import \{[^}]*setAvatarVerifiedRing[^}]*\} from '\.\.\/ui-primitives\.js'/);
    expect(providerDash).toMatch(/setAvatarVerifiedRing\('pd-user-avatar', !!provider\.verified\)/);
    expect(providerDash).toMatch(/if \(!profileRes\.ok\) \{\s*setAvatarVerifiedRing\('pd-user-avatar', false\);/);
  });
});
