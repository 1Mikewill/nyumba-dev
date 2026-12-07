// Shared HTML wrapper for every transactional email the app sends (see
// sendMail() in mailer.js). Table-based layout and inline styles throughout
// -- not a stylistic choice, it's what actually renders consistently across
// real email clients. Outlook desktop in particular renders HTML through
// Word's engine, which ignores flexbox/grid and most non-inline CSS
// entirely, so a table is still the one layout primitive every client
// agrees on.
//
// Colors are copied from src/css/main.css's :root block, not redefined
// independently, so the email and the site itself can't quietly drift apart
// from each other over time.
const GOLD = '#C8A84B';
const GOLD_DARK = '#A8882B';
const DARK = '#0F0F0D';
const STONE = '#8A8070';
const CREAM = '#F5F0E8';
const SURFACE = '#ffffff';
const BORDER = '#E4DED2';

// The logo is attached to the message itself and referenced by this fixed
// Content-ID (see mailer.js), never loaded from a hosted URL -- most email
// clients block remote images by default until the recipient explicitly
// allows them for that sender, so a CID-embedded image is the only way the
// logo reliably shows up on first open.
export const LOGO_CID = 'omari-logo';

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// heading/bodyHtml are trusted template strings the caller builds (escaping
// any user-controlled values itself with escapeHtml above before
// interpolating them in) -- same convention server/seo.js already uses for
// injecting untrusted values into HTML it builds.
// footerHtml replaces the default "doesn't read replies" line for the one kind
// of email where replies do reach a person: a landlord's message to a tenant
// (server/tenantMessaging.js), sent with the landlord as Reply-To. Trusted
// markup, same rule as heading/bodyHtml.
export function renderEmailHtml({ preheader = '', heading, bodyHtml, ctaText, ctaUrl, footerHtml }) {
  const cta = ctaText && ctaUrl ? `
                <tr>
                  <td align="center" style="padding:28px 0 4px;">
                    <a href="${ctaUrl}" style="display:inline-block;background:${GOLD};border:1px solid ${GOLD_DARK};color:${DARK};font-weight:700;font-size:14px;text-decoration:none;padding:13px 32px;border-radius:999px;font-family:'DM Sans',Arial,sans-serif;">${ctaText}</a>
                  </td>
                </tr>` : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OMARI</title>
</head>
<body style="margin:0;padding:0;background:${CREAM};font-family:'DM Sans',Arial,sans-serif;">
  <!-- Preheader: the short preview line inbox lists show before opening -- hidden on screen, read by every client. -->
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:480px;" cellpadding="0" cellspacing="0">
          <tr>
            <td align="center" style="padding-bottom:24px;">
              <img src="cid:${LOGO_CID}" width="160" alt="OMARI Platform" style="display:block;max-width:160px;height:auto;">
            </td>
          </tr>
          <tr>
            <td style="background:${SURFACE};border:1px solid ${BORDER};border-radius:16px;padding:36px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="font-size:20px;font-weight:700;color:${DARK};padding-bottom:14px;font-family:'DM Sans',Arial,sans-serif;">${heading}</td>
                </tr>
                <tr>
                  <td style="font-size:14.5px;line-height:1.65;color:${DARK};font-family:'DM Sans',Arial,sans-serif;">${bodyHtml}</td>
                </tr>${cta}
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding-top:24px;font-size:12px;color:${STONE};line-height:1.6;font-family:'DM Sans',Arial,sans-serif;">
              OMARI Platform &middot; Nairobi, Kenya<br>
              ${footerHtml || "This is an automated message from a system that doesn't read replies."}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
