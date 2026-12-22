import { describe, it, expect } from 'vitest';
import {
  BLOG_ARTICLES, BLOG_ORDER, FEATURED_ARTICLE_ID,
  articleBodyToHtml, articleReadTime, blogCategories, blogGridHtml, blogFiltersHtml,
  latestInsightCardHtml, articleShareUrl, articleIdFromSearch,
} from '../src/js/blog.js';

// The blog was rewritten (November 2026) into detailed, sourced guides, and
// the homepage "Latest Insights" strip cut to one card. These pin the parts
// that are easy to break quietly: the reader's markup handling, the single
// homepage card, the category filter, shared links, and the arithmetic the
// articles quote.

const ids = Object.keys(BLOG_ARTICLES);

describe('article reader markup', () => {
  it('turns the body convention into headings, lists, steps and callouts', () => {
    const html = articleBodyToHtml([
      'Intro paragraph.',
      '## A heading',
      '- first bullet',
      '- second bullet',
      '1. step one',
      '2. step two',
      '> a callout',
    ].join('\n'));
    expect(html).toContain('<p class="ba-p">Intro paragraph.</p>');
    expect(html).toContain('<h3 class="ba-h">A heading</h3>');
    expect(html).toContain('<ul class="ba-ul"><li>first bullet</li><li>second bullet</li></ul>');
    expect(html).toContain('<ol class="ba-ol"><li>step one</li><li>step two</li></ol>');
    expect(html).toContain('<p class="ba-note">a callout</p>');
  });

  it('renders bold text and https links, and opens links in a new tab safely', () => {
    const html = articleBodyToHtml('See **this** at [KMRC](https://kmrc.co.ke) now.');
    expect(html).toContain('<strong>this</strong>');
    expect(html).toContain('<a href="https://kmrc.co.ke" target="_blank" rel="noopener noreferrer">KMRC</a>');
  });

  it('escapes HTML and refuses to link anything but https', () => {
    const html = articleBodyToHtml('<img src=x onerror=alert(1)> [bad](javascript:alert(1)) [plain](http://x.co)');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('href="http://');
  });
});

describe('the articles themselves', () => {
  it('every article is complete: title, summary, category, facts-checked month and a body', () => {
    expect([...ids].sort()).toEqual(['b2', 'b3', 'b5', 'b6']);
    for (const id of ids) {
      const a = BLOG_ARTICLES[id];
      expect(a.title, id).toBeTruthy();
      expect(a.summary, id).toBeTruthy();
      expect(a.cat, id).toBeTruthy();
      expect(a.checked, id).toMatch(/^[A-Z][a-z]+ \d{4}$/);
      expect(a.body.length, id).toBeGreaterThan(3000);
    }
  });

  it('every article is detailed enough to be worth a click', () => {
    for (const id of ids) {
      const minutes = parseInt(articleReadTime(BLOG_ARTICLES[id]), 10);
      expect(minutes, id).toBeGreaterThanOrEqual(4);
    }
  });

  it('every article lists its sources, with real links', () => {
    for (const id of ids) {
      const body = BLOG_ARTICLES[id].body;
      const sources = body.split('## Sources')[1];
      expect(sources, `${id} has a Sources section`).toBeTruthy();
      expect(sources, id).toMatch(/\]\(https:\/\//);
    }
  });

  it('makes no claims about OMARI features that do not exist', () => {
    // The virtual tour is a demo-only mock and "video call" was a toast that
    // sent nothing; the old diaspora guide advertised both. M-Pesa GlobalPay
    // is a card for paying merchants abroad, not a way to send money home.
    for (const id of ids) {
      const body = BLOG_ARTICLES[id].body.toLowerCase();
      expect(body, id).not.toMatch(/virtual tour|video call|globalpay/);
    }
  });

  it('describes the Verified badge as what it is: a document review, not a search', () => {
    const mentions = ids.filter(id => /Verified badge/.test(BLOG_ARTICLES[id].body));
    expect(mentions.length).toBeGreaterThan(0);
    for (const id of mentions) {
      expect(BLOG_ARTICLES[id].body, id).toMatch(/ownership document/);
      expect(BLOG_ARTICLES[id].body, id).toMatch(/official search/);
    }
  });
});

describe('the repayments the articles quote match the arithmetic', () => {
  const pmt = (principal, annualRate, years) => {
    const r = annualRate / 12;
    const n = years * 12;
    return principal * r * (1 + r) ** n / ((1 + r) ** n - 1);
  };
  const near = (quoted, exact) => Math.abs(quoted - exact) / exact < 0.001;
  const kes = s => Number(s.replace(/,/g, ''));

  it('the rent-vs-buy example (KES 7.2M over 20 years)', () => {
    const body = BLOG_ARTICLES.b5.body;
    const at95 = kes(body.match(/about KES ([\d,]+) at 9\.5% fixed/)[1]);
    const at135 = kes(body.match(/or about KES ([\d,]+) at 13\.5%/)[1]);
    expect(near(at95, pmt(7_200_000, 0.095, 20))).toBe(true);
    expect(near(at135, pmt(7_200_000, 0.135, 20))).toBe(true);
  });

  it('the KMRC comparison (KES 7M over 20 years) and Co-op Bank\'s published figures', () => {
    const body = BLOG_ARTICLES.b3.body;
    const at95 = kes(body.match(/At 9\.5%:\*\* about KES ([\d,]+) a month/)[1]);
    const at135 = kes(body.match(/At 13\.5%:\*\* about KES ([\d,]+) a month/)[1]);
    expect(near(at95, pmt(7_000_000, 0.095, 20))).toBe(true);
    expect(near(at135, pmt(7_000_000, 0.135, 20))).toBe(true);
    // Co-op Bank's KES 3M figures are only quoted because they match 9.5%.
    expect(near(63_005, pmt(3_000_000, 0.095, 5))).toBe(true);
    expect(near(38_819, pmt(3_000_000, 0.095, 10))).toBe(true);
    expect(near(26_210, pmt(3_000_000, 0.095, 25))).toBe(true);
  });

  it('the tax relief figure is the deduction cap at the 30% band', () => {
    expect(BLOG_ARTICLES.b3.body).toContain('KES 360,000');
    expect(BLOG_ARTICLES.b3.body).toContain('KES 108,000');
    expect(360_000 * 0.30).toBe(108_000);
  });
});

describe('homepage and blog page rendering', () => {
  it('the homepage card is the featured article, alone', () => {
    const card = latestInsightCardHtml();
    expect((card.match(/class="blog-card/g) || []).length).toBe(1);
    expect(card).toContain(`openBlogArticle('${FEATURED_ARTICLE_ID}')`);
    expect(card).toContain('Read article');
  });

  it('cards are keyboard-reachable', () => {
    const card = latestInsightCardHtml();
    // A real link on the title: keyboards and screen readers get one control,
    // and the card keeps its article structure.
    expect(card).toContain('<a class="blog-title-btn" href="/blog/');
    expect(card).not.toContain('role="button"');
  });

  it('the blog page lists every article in order, and the filter narrows it', () => {
    const all = blogGridHtml('all');
    const order = [...all.matchAll(/data-article="(b\d)"/g)].map(m => m[1]);
    expect(order).toEqual(BLOG_ORDER);
    const financing = [...blogGridHtml('Financing').matchAll(/data-article="(b\d)"/g)].map(m => m[1]);
    expect(financing).toEqual(BLOG_ORDER.filter(id => BLOG_ARTICLES[id].cat === 'Financing'));
    expect(financing.length).toBeGreaterThan(0);
  });

  it('filter chips come from the categories actually in use, with the active one pressed', () => {
    const cats = blogCategories().map(c => c.key);
    expect(cats[0]).toBe('all');
    for (const id of ids) expect(cats).toContain(BLOG_ARTICLES[id].cat);
    const html = blogFiltersHtml('Financing');
    expect(html).toMatch(/class="fc on" data-blog-cat="Financing"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/class="fc" data-blog-cat="all"[^>]*aria-pressed="false"/);
  });
});

describe('shared article links', () => {
  it('point at the app root with the article id', () => {
    expect(articleShareUrl('b3', 'https://omari.example/')).toBe('https://omari.example/blog/kmrc-home-loans');
    expect(articleShareUrl('b3', 'https://omari.example')).toBe('https://omari.example/blog/kmrc-home-loans');
  });

  it('only open real articles', () => {
    expect(articleIdFromSearch('?article=b2')).toBe('b2');
    expect(articleIdFromSearch('?article=b1')).toBe(null); // removed in WI-22
    expect(articleIdFromSearch('?article=toString')).toBe(null);
    expect(articleIdFromSearch('?article=__proto__')).toBe(null);
    expect(articleIdFromSearch('')).toBe(null);
  });
});
