import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  BLOG_ARTICLES, FEATURED_ARTICLE_ID, blogGridHtml, latestInsightCardHtml,
} from '../src/js/blog.js';

// WI-22 Phase 5. OMARI published market research under its own name that
// nothing in the platform measured:
//
//   * A "Market Trends" page (index.html, id="market") presenting itself as a
//     "Kenya property price index - updated quarterly (Q1 2026)", with nine
//     cards of per-area KES/m² prices, YoY movements and rental yields, a
//     "Q1 2026 Market Summary" citing sector growth against national GDP, and
//     two "Download" links that downloaded nothing.
//   * Two blog articles -- "Kenya property market grows 5.3% in 2025" and
//     "Ruiru vs Kitengela vs Juja - best ROI" -- built entirely from invented
//     appreciation and yield figures, bylined "OMARI Research".
//
// There is no market-index table, no price-history tracking, and no external
// market-data source anywhere in this app. All of it was removed rather than
// refreshed, since a new set of numbers would be the same defect with a later
// date on it.
//
// These assert on shipped source because the values only ever existed as
// literals in markup -- which is exactly why they went unnoticed for so long.

const read = p => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
const stripComments = src => src
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const indexMarkup = () => stripComments(read('index.html'));
const homeMarkup = () => stripComments(read('src/js/pages/home.js'));
const appSrc = () => read('src/js/app.js');
// The articles moved out of app.js into their own module, which now renders
// the blog page and the homepage card too.
const blogSrc = () => read('shared/articles.js') + read('src/js/blog.js');
const articlesBlock = () => blogSrc().match(/var BLOG_ARTICLES = \{[\s\S]*?\n\};/)[0];

describe('the fabricated Market Trends page is gone (WI-22)', () => {
  it('no longer ships a market page', () => {
    expect(indexMarkup()).not.toMatch(/id="market"/);
  });

  it('no longer claims a quarterly price index it never computed', () => {
    const markup = indexMarkup();
    expect(markup).not.toMatch(/price index/i);
    expect(markup).not.toMatch(/Q1 2026/);
    expect(markup).not.toMatch(/Market Summary/);
  });

  it('no longer prints per-area prices or YoY movements', () => {
    const markup = indexMarkup();
    expect(markup).not.toMatch(/YoY/);
    expect(markup).not.toMatch(/\d+,?\d*\/m²/);
    // The specific invented figures that used to be on screen.
    for (const n of ['178,000', '208,000', '131,000', '93,000', '162,000', '74,000']) {
      expect(markup).not.toContain(n);
    }
    for (const y of ['7.2% yield', '5.8% yield', '9.4% yield']) {
      expect(markup).not.toContain(y);
    }
  });

  it('leaves no navigation pointing at the removed page', () => {
    // A dead entry point would route the user to a blank screen, which is its
    // own kind of dishonesty.
    for (const file of ['index.html', 'src/js/pages/home.js', 'src/js/app.js', 'src/js/routing.js']) {
      expect(stripComments(read(file))).not.toMatch(/SP\(\s*['"]market['"]/);
    }
    expect(indexMarkup()).not.toMatch(/id="nl-market"/);
  });

  it('drops the removed page from the route metadata table', () => {
    const routing = stripComments(read('src/js/routing.js'));
    expect(routing).not.toMatch(/^\s*market:/m);
  });
});

describe('fabricated market-research articles are gone (WI-22)', () => {
  it('removes the two invented research pieces', () => {
    const block = articlesBlock();
    expect(block).not.toMatch(/\bb1:\{/);
    expect(block).not.toMatch(/\bb4:\{/);
    expect(block).not.toContain('5.3%');
    expect(block).not.toContain('Kitengela');
    expect(block).not.toMatch(/73% of urban/);
  });

  it('keeps the legitimate process guidance', () => {
    const block = articlesBlock();
    // Ardhi Sasa, KMRC, rent-vs-buy and the diaspora guide all survive.
    for (const id of ['b2:{', 'b3:{', 'b5:{', 'b6:{']) expect(block).toContain(id);
    expect(block).toContain('Ardhi Sasa');
    expect(block).toContain('lands.go.ke');
  });

  it('strips the borrowed statistics the surviving articles opened on', () => {
    const block = articlesBlock();
    // The diaspora guide led on "Over 4 million Kenyans abroad send KES 650B+",
    // a figure nothing measures; rent-vs-buy repeated b1's invented "73%".
    expect(block).not.toMatch(/4 million/);
    expect(block).not.toMatch(/650B/);
    expect(block).not.toMatch(/73%/);
  });

  it('labels the buy-vs-rent worked example as illustrative, not a quote', () => {
    const block = articlesBlock();
    // An illustration that says so is honest; the same numbers presented as
    // measured fact are not.
    expect(block).toMatch(/illustrative figures, not a quote/);
  });

  it('no longer stamps every article with an invented byline and date', () => {
    expect(appSrc()).not.toContain("'OMARI Research · '");
    expect(blogSrc()).not.toContain('OMARI Research');
    const block = articlesBlock();
    expect(block).not.toMatch(/date:\s*'/);
  });

  it('leaves no link pointing at a removed article', () => {
    // openBlogArticle() falls back to the blog page for an unknown id, so a
    // stale link fails quietly rather than loudly -- worth pinning.
    for (const file of ['index.html', 'src/js/pages/home.js', 'src/js/app.js', 'src/js/blog.js', 'shared/articles.js', 'shared/site-pages.js']) {
      const src = stripComments(read(file));
      expect(src).not.toMatch(/openBlogArticle\(\s*['"]b1['"]/);
      expect(src).not.toMatch(/openBlogArticle\(\s*['"]b4['"]/);
    }
  });
});

describe('blog cards open the article they name (WI-22)', () => {
  it('the blog page opens real articles instead of a fake toast', () => {
    expect(indexMarkup()).not.toContain("T('Opening article…')");
    // The cards are rendered from BLOG_ARTICLES now; every article gets one,
    // and each card opens its own article.
    const grid = blogGridHtml('all');
    for (const id of Object.keys(BLOG_ARTICLES)) {
      expect(grid).toContain(`openBlogArticle('${id}')`);
    }
    expect(grid).not.toContain("T('Opening article…')");
  });

  it('the blog page drops the invented editorial bylines', () => {
    const markup = indexMarkup();
    for (const desk of ['OMARI Research', 'Legal Team', 'Finance Desk', 'Research Desk', 'OMARI Editors', 'Diaspora Desk']) {
      expect(markup).not.toContain(desk);
    }
  });

  it('the homepage shows one insight, and it opens the article it names', () => {
    // The three hard-coded preview cards used to open the wrong articles (the
    // "Ardhi Sasa" card called b3, the "Diaspora guide" card called b4). The
    // strip now shows a single card rendered from BLOG_ARTICLES, so the title
    // and the article it opens come from the same record.
    expect(homeMarkup()).not.toMatch(/class="blog-card"/);
    expect(homeMarkup()).toContain('latestInsightCardHtml()');
    const card = latestInsightCardHtml();
    const opens = [...card.matchAll(/openBlogArticle\('(b\d)'\)/g)].map(m => m[1]);
    expect(new Set(opens)).toEqual(new Set([FEATURED_ARTICLE_ID]));
    const title = card.match(/blog-title-btn"[^<]*">([^<]+)</)[1];
    expect(title).toBe(BLOG_ARTICLES[FEATURED_ARTICLE_ID].title);
  });

  it('the homepage no longer previews invented research or fake bylines', () => {
    const markup = homeMarkup();
    expect(markup).not.toContain('5.3%');
    expect(markup).not.toMatch(/OMARI Research/);
    expect(markup).not.toMatch(/Diaspora Desk/);
  });
});
