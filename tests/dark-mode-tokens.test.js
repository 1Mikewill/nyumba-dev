import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

// Dark mode is set in two places, the phone's own setting and the site's
// toggle, and must be the same in both (src/css/main.css).
const css = readFileSync('src/css/main.css', 'utf8');
const js = readdirSync('src/js', { recursive: true }).filter(f => f.endsWith('.js')).map(f => readFileSync(`src/js/${f}`, 'utf8')).join('\n');
const everything = css + js + readFileSync('index.html', 'utf8');
const block = selector => css.slice(css.indexOf(selector)).match(/\{([^}]*)\}/)[1].trim();
const fromPhone = block(':root:not([data-theme="light"]){');
const fromToggle = block(':root[data-theme="dark"]{');

describe('dark mode colours', () => {
  it('are the same whether the phone or the toggle turns it on', () => {
    expect(fromToggle).toBe(fromPhone);
  });

  it('define every dark-only colour that is used, each with a light-mode colour beside it', () => {
    const used = [...everything.matchAll(/var\((--(?:d|f|p|tint)-[a-z]+|--on-accent|--unread|--hover|--ph)\b(,?)/g)];
    expect(used.length).toBeGreaterThan(50);
    for (const [, name, comma] of used) {
      expect(fromToggle, name).toContain(`${name}:`);
      expect(comma, `${name} without a light-mode colour`).toBe(',');
    }
  });

  it('never write text in --dark, which stays black, on a card that turns dark', () => {
    expect(js).not.toMatch(/style="[^"]*(?<![-a-z])color: ?var\(--dark\)/);
    expect(js).not.toMatch(/style\.color ?= ?'var\(--dark\)'/);
  });
});
