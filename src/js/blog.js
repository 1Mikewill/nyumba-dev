// Blog & Insights: the articles themselves, the single "Latest Insights"
// card on the homepage, the "All articles" page, and the article reader.
//
// Everything renders from BLOG_ARTICLES below, so a title, summary or reading
// time lives in exactly one place. Before this module existed the same four
// titles were typed out three times (index.html's blog page, the homepage
// preview in pages/home.js, and the article data in app.js), which is how the
// homepage cards once ended up opening the wrong articles (see WI-22).
//
// The articles live in shared/articles.js, with the rules they follow.
//
// Body markup is a deliberately tiny convention, rendered by
// articleBodyToHtml(): "## " heading, "- " bullet, "1. " numbered step,
// "> " callout, otherwise a paragraph; **bold** and [label](https://...) work
// inline. Text is HTML-escaped before any of that is applied.

import { escapeHtml } from './rendering.js';
import { OM2, CM, T } from './ui-primitives.js';
import { SITE_URL } from '../../shared/site.js';
import { FEATURED_ARTICLE_ID, BLOG_ORDER, BLOG_ARTICLES, articleReadTime, articleBodyToHtml, articlePath } from '../../shared/articles.js';

export { FEATURED_ARTICLE_ID, BLOG_ORDER, BLOG_ARTICLES, articleReadTime, articleBodyToHtml };

// Category labels in the order the filter chips show them. 'all' is always
// first; the rest are only shown if at least one article uses them.
var CATEGORY_LABELS = { 'Buying Guide': 'Buying Guides', 'Financing': 'Financing' };

export function blogCategories() {
  var seen = {};
  BLOG_ORDER.forEach(function (id) { var a = BLOG_ARTICLES[id]; if (a) seen[a.cat] = true; });
  // Known categories in CATEGORY_LABELS order, then any new one as it appears.
  var keys = Object.keys(CATEGORY_LABELS).filter(function (cat) { return seen[cat]; })
    .concat(Object.keys(seen).filter(function (cat) { return !CATEGORY_LABELS[cat]; }));
  return [{ key: 'all', label: 'All' }].concat(
    keys.map(function (cat) { return { key: cat, label: CATEGORY_LABELS[cat] || cat }; })
  );
}

// The whole card opens the article on a click. Keyboards and screen readers get
// a real link on the title (its click bubbles to the card), so the card keeps
// its article structure instead of being announced as one long link.
function cardAttrs(id) {
  return ' data-article="' + id + '"'
    + ' onclick="openBlogArticle(\'' + id + '\')"';
}

function cardTitleHtml(a) {
  // A real link, so search engines find the guide and it can open in a new
  // tab; a plain click opens the reader through the card's own handler.
  var id = Object.keys(BLOG_ARTICLES).find(function (k) { return BLOG_ARTICLES[k] === a; });
  return '<div class="blog-title"><a class="blog-title-btn" href="' + articlePath(id) + '" onclick="if(!event.metaKey&&!event.ctrlKey)event.preventDefault();else event.stopPropagation()">' + escapeHtml(a.title) + '</a></div>';
}

export function blogCardHtml(id) {
  var a = BLOG_ARTICLES[id];
  if (!a) return '';
  return '<article class="blog-card"' + cardAttrs(id) + '>'
    + '<div class="blog-img ' + a.tone + '" aria-hidden="true">' + a.icon + '</div>'
    + '<div class="blog-body">'
      + '<div class="blog-cat">' + escapeHtml(a.cat) + '</div>'
      + cardTitleHtml(a)
      + '<div class="blog-sum">' + escapeHtml(a.summary) + '</div>'
      + '<div class="blog-meta">' + articleReadTime(a) + ' · Facts checked ' + escapeHtml(a.checked) + '</div>'
    + '</div>'
  + '</article>';
}

// The homepage shows exactly one article: FEATURED_ARTICLE_ID, laid out as a
// single wide card. Everything else lives on the "All articles" page.
export function latestInsightCardHtml() {
  var id = BLOG_ARTICLES[FEATURED_ARTICLE_ID] ? FEATURED_ARTICLE_ID : BLOG_ORDER[0];
  var a = BLOG_ARTICLES[id];
  if (!a) return '';
  return '<article class="blog-card blog-feature"' + cardAttrs(id) + '>'
    + '<div class="blog-img ' + a.tone + '" aria-hidden="true">' + a.icon + '</div>'
    + '<div class="blog-body">'
      + '<div class="blog-cat">' + escapeHtml(a.cat) + '</div>'
      + cardTitleHtml(a)
      + '<div class="blog-sum">' + escapeHtml(a.summary) + '</div>'
      + '<div class="blog-meta">' + articleReadTime(a) + ' · Facts checked ' + escapeHtml(a.checked) + '</div>'
      + '<span class="blog-more">Read article →</span>'
    + '</div>'
  + '</article>';
}

export function blogGridHtml(cat) {
  return BLOG_ORDER
    .filter(function (id) { var a = BLOG_ARTICLES[id]; return a && (!cat || cat === 'all' || a.cat === cat); })
    .map(blogCardHtml)
    .join('');
}

export function blogFiltersHtml(active) {
  var current = active || 'all';
  return blogCategories().map(function (c) {
    var on = c.key === current;
    return '<button type="button" class="fc' + (on ? ' on' : '') + '" data-blog-cat="' + escapeHtml(c.key) + '"'
      + ' aria-pressed="' + (on ? 'true' : 'false') + '"'
      + ' onclick="filterBlog(this.getAttribute(\'data-blog-cat\'))">' + escapeHtml(c.label) + '</button>';
  }).join('');
}

// Each guide has its own address. Links shared before that used
// /?article=<id>, and captureArticleLinkFromUrl() below still opens those.
export function articleShareUrl(id, origin) {
  return String(origin || SITE_URL).replace(/\/+$/, '') + articlePath(id);
}

export function articleIdFromSearch(search) {
  var id = new URLSearchParams(search || '').get('article');
  return id && Object.prototype.hasOwnProperty.call(BLOG_ARTICLES, id) ? id : null;
}

// ── DOM wiring ──────────────────────────────────────────────────────────

var _blogFilter = 'all';

export function renderBlogPage() {
  var filters = document.getElementById('blog-filters');
  var grid = document.getElementById('blog-grid');
  if (filters) filters.innerHTML = blogFiltersHtml(_blogFilter);
  if (grid) grid.innerHTML = blogGridHtml(_blogFilter);
}

export function filterBlog(cat) {
  _blogFilter = cat || 'all';
  renderBlogPage();
}

function articleActionsHtml(id, a) {
  var html = '<div class="ba-actions">'
    + '<button type="button" class="btn bgo" onclick="shareBlogArticle(\'' + id + '\')">📤 Share article</button>';
  if (a.cta === 'mortgage') {
    html += '<button type="button" class="btn bg" onclick="CM(\'m-blog\');OM2(\'m-mortg\');calcMortg()">🧮 Mortgage calculator</button>';
  }
  html += '<button type="button" class="btn bg" onclick="CM(\'m-blog\');SP(\'requests\')">📝 Post a property request</button>'
    + '<button type="button" class="btn bg" onclick="CM(\'m-blog\');SP(\'blog\')">← All articles</button>'
  + '</div>';
  return html;
}

export function openBlogArticle(id) {
  var a = BLOG_ARTICLES[id];
  if (!a) { if (typeof window.SP === 'function') window.SP('blog'); return; }
  var modal = document.getElementById('m-blog');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'm-blog';
    modal.className = 'mo';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.addEventListener('click', function (e) { if (e.target === modal) CM('m-blog'); });
    document.body.appendChild(modal);
  }
  modal.setAttribute('aria-label', a.title);
  modal.innerHTML = '<div class="md mdw blog-modal">'
    + '<div class="mh"><div>'
      + '<div class="ba-kicker">' + escapeHtml(a.cat) + ' · ' + articleReadTime(a) + '</div>'
      + '<h1 class="mt ba-title">' + escapeHtml(a.title) + '</h1>'
      // When the facts were last verified, not a publication date (see the
      // header comment); WI-22 removed invented bylines and dates.
      + '<div class="ba-checked">Facts checked ' + escapeHtml(a.checked) + '</div>'
    + '</div><button class="mx" aria-label="Close article" onclick="CM(\'m-blog\')">✕</button></div>'
    + '<div class="mb"><div class="blog-article">' + articleBodyToHtml(a.body) + '</div>'
      + articleActionsHtml(id, a)
    + '</div>'
  + '</div>';
  OM2('m-blog');
  var md = modal.querySelector('.md');
  if (md) md.scrollTop = 0;
}

export function shareBlogArticle(id) {
  var a = BLOG_ARTICLES[id];
  if (!a) return;
  var url = articleShareUrl(id, window.location.origin);
  if (navigator.share) {
    navigator.share({ title: a.title, text: a.summary, url: url }).catch(function () {});
    return;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(
      function () { T('Article link copied'); },
      function () { T('Share this link: ' + url); }
    );
    return;
  }
  T('Share this link: ' + url);
}

// Opens the article a shared /?article=<id> link points at, on the blog page
// underneath it so closing the article lands somewhere sensible. Same shape
// as app.js's captureNotifLinkFromUrl(): strip the param, then act once the
// rest of the app has booted.
export function captureArticleLinkFromUrl() {
  var id = articleIdFromSearch(window.location.search);
  if (!id) return;
  window.history.replaceState(window.history.state, '', window.location.pathname);
  var open = function () {
    if (typeof window.SP === 'function') window.SP('blog');
    openBlogArticle(id);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', open);
  else setTimeout(open, 0);
}
