# Domain, DNS & Email — where things live and why

Keep this updated whenever a DNS record, registrar, or email provider changes.
Last confirmed against live DNS: 2026-10-23.

## The four places involved

| Role | Provider | Where to log in | What it controls |
|---|---|---|---|
| Domain registration | Safaricom | `domains.safaricom.co.ke` (client area) | Owning/renewing `omariplatform.co.ke`, nameserver assignment, WHOIS contact, registrar lock |
| DNS hosting | Cloudflare | `dash.cloudflare.com` → `omariplatform.co.ke` | The actual DNS records (A/CNAME/TXT/MX) — this is where you add or edit anything below |
| Website hosting | Render | `dashboard.render.com` | Serves the OMARI app itself (`nyumba-zvio.onrender.com`) |
| Email hosting | Zoho Mail | `mail.zoho.com` admin console (or the Zoho mobile admin app) | Mailboxes, sending/receiving mail for `@omariplatform.co.ke` |

**Why Cloudflare is in the chain at all:** the domain is registered at Safaricom, but its nameservers (`major.ns.cloudflare.com`, `ursula.ns.cloudflare.com`) point to Cloudflare, so Cloudflare — not Safaricom — is where DNS records actually get added or changed. Safaricom's own panel has no DNS/zone editor for this domain because of that.

## DNS records currently live, and what each one is for

All of these are added/edited in **Cloudflare → omariplatform.co.ke → DNS → DNS records**.

| Record | Type | Name | Value | Why it matters |
|---|---|---|---|---|
| Website (root) | CNAME | `@` | `nyumba-zvio.onrender.com` | Points `omariplatform.co.ke` at the Render-hosted app. Without this the domain doesn't load the site at all. |
| Website (www) | CNAME | `www` | `nyumba-zvio.onrender.com` | Same, for the `www.` prefix. |
| Domain ownership | TXT | `@` | `zoho-verification=zb53936843.zmverify.zoho.com` | Proves to Zoho that this domain belongs to the OMARI account — required once, at setup, not something to touch again. |
| SPF | TXT | `@` | `v=spf1 include:zoho.com ~all` | Tells receiving mail servers (Gmail, Outlook, etc.) that Zoho is an authorized sender for this domain. Without it, OMARI's outgoing emails (password resets, notifications) are more likely to be flagged as spoofed/spam. |
| DKIM | TXT | `zmail._domainkey` | `v=DKIM1; k=rsa; p=MIGfMA0G...IDAQAB` (full public key — see live DNS for the current value, it's long) | Cryptographically signs outgoing mail so receivers can verify it wasn't altered or forged in transit. Paired with SPF, this is what actually clears the "?" unverified-sender icon in Gmail. |
| MX | MX | `@` | `mx.zoho.com` (priority 10), `mx2.zoho.com` (priority 20), `mx3.zoho.com` (priority 50) | Tells the internet where to deliver mail *sent to* `@omariplatform.co.ke` addresses. Without these, the domain can send mail but can't receive any. |
| DMARC | TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:info@omariplatform.co.ke` | The policy for what receivers should do with mail that fails SPF/DKIM, plus where to send abuse reports. Currently set to `p=none` (monitor only, don't reject/quarantine anything) — deliberately the safe starting point. |

## Things worth revisiting later (not urgent, not blocking anything today)

- **DMARC policy is intentionally loose right now (`p=none`).** Once a few weeks have passed with clean delivery and no SPF/DKIM failures showing up, it's worth tightening to `p=quarantine` and eventually `p=reject` — that's what actually stops someone else from spoofing `@omariplatform.co.ke`. `p=none` alone doesn't block impersonation, it just reports on it.
- **SSL certificate expiry.** Safaricom's panel showed a detected cert expiring **2026-12-08**. This is almost certainly auto-renewed (by Cloudflare or Render, not something manually managed here), but worth a quick check closer to that date if anything SSL-related looks off.
- **Cloudflare proxy is off (grey cloud / "DNS only") on the website CNAMEs.** That's fine as-is — Render handles its own TLS directly, which is simpler and avoids SSL-mode misconfiguration. Only revisit this if Cloudflare's DDoS protection/caching layer becomes something you actually want; turning proxying on would need the SSL/TLS mode set correctly (Full or Full Strict) to avoid redirect loops.

## Quick troubleshooting notes

- A record added in Cloudflare can take anywhere from a few seconds to ~10 minutes to be visible to Zoho's own verification check, even though Cloudflare itself updates almost instantly. If a "Verify" button in Zoho fails right after adding a record, wait a few minutes before assuming something's wrong.
- The most common DKIM mistake: pasting the **full** name Zoho shows (e.g. `zmail._domainkey.omariplatform.co.ke`) into Cloudflare's Name field. Cloudflare auto-appends the root domain, so that becomes `zmail._domainkey.omariplatform.co.ke.omariplatform.co.ke` and silently fails. Only the selector part (`zmail._domainkey`) goes in the Name field.
