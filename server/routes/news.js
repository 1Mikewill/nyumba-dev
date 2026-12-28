// The "Stop these emails" link in an OMARI news email. Opening it only shows
// a button, because mail scanners open every link; pressing it (or the mail
// app's own Unsubscribe) turns news emails off. No sign-in needed.
import { Router } from 'express';
import { db } from '../db.js';
import { userFromNewsOffToken } from '../broadcasts.js';
import { reportError } from '../errors.js';

const router = Router();
const page = (title, inner) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="margin:0;background:#F5F0E8;color:#0F0F0D;font-family:Arial,sans-serif;"><main style="max-width:420px;margin:15vh auto 0;padding:0 20px;text-align:center;"><h1 style="font-size:22px;">${title}</h1>${inner}<p><a href="/" style="color:#7A5C12;">Go to OMARI</a></p></main></body></html>`;

router.all('/off/:token', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const userId = userFromNewsOffToken(req.params.token);
  if (!userId) return res.status(404).send(page('This link doesn’t work', '<p>You can turn OMARI news off under Account on the website.</p>'));
  if (req.method !== 'POST') return res.send(page('Stop OMARI news emails?', '<form method="post"><button style="min-height:48px;padding:0 24px;border:0;border-radius:8px;background:#0F0F0D;color:#F5F0E8;font-size:16px;cursor:pointer;">Stop these emails</button></form><p>You’ll still get emails about your account.</p>'));
  try {
    await db('users').where({ id: userId }).update({ news_email: false, news_choice_at: new Date() });
    res.send(page('Done', '<p>You won’t get OMARI news by email any more.</p>'));
  } catch (err) { reportError(err, { route: 'POST /api/news/off' }); res.status(500).send(page('Something went wrong', '<p>Please try again in a few minutes.</p>')); }
});

export default router;
