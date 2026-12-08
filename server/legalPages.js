// Public, standalone pages for the Privacy Policy, Terms of Service and data
// deletion instructions. Meta's app settings (and anyone else who needs a
// link) require real URLs that load as plain HTML without running the app,
// so these are rendered here on the server from the same text the in-app
// pop-ups show (shared/legal-content.js).

import {
  PRIVACY_POLICY_TEXT, TERMS_TEXT, DATA_DELETION_TEXT, legalContentToHtml,
} from '../shared/legal-content.js';

export const LEGAL_PAGES = {
  '/privacy': { title: 'Privacy Policy', text: PRIVACY_POLICY_TEXT },
  '/terms': { title: 'Terms of Service', text: TERMS_TEXT },
  '/data-deletion': { title: 'Delete Your Data', text: DATA_DELETION_TEXT },
};

export function renderLegalPage(path) {
  const page = LEGAL_PAGES[path];
  if (!page) return null;
  const links = Object.entries(LEGAL_PAGES)
    .map(([href, p]) => (href === path
      ? `<span aria-current="page">${p.title}</span>`
      : `<a href="${href}">${p.title}</a>`))
    .join(' · ');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${page.title} | OMARI Platform</title>
<meta name="description" content="${page.title} for the OMARI Platform, operated by Agora Prasis Group Limited.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;600&family=Playfair+Display:wght@700&display=swap" rel="stylesheet">
<style>
:root{--dark:#0F0F0D;--stone:#4F493F}
body{margin:0;background:#F5F0E8;color:#0F0F0D;font-family:'DM Sans',system-ui,sans-serif}
header{background:#0F0F0D;padding:16px 24px}
header a{color:#E8CA78;font-family:'Playfair Display',Georgia,serif;font-weight:700;font-size:22px;letter-spacing:.04em;text-decoration:none}
main{max-width:760px;margin:0 auto;padding:32px 24px 48px}
h1{font-family:'Playfair Display',Georgia,serif;font-size:34px;margin:0 0 20px}
nav{border-top:1px solid rgba(110,100,85,.25);margin-top:32px;padding-top:16px;font-size:14px;color:#4F493F}
nav a{color:#6A5212}
</style>
</head>
<body>
<header><a href="/">OMARI</a></header>
<main>
<h1>${page.title}</h1>
${legalContentToHtml(page.text)}
<nav>${links} · <a href="/">Back to OMARI</a></nav>
</main>
</body>
</html>`;
}
