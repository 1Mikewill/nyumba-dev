# Domain, DNS & Email — where things live and why

**Historical snapshot, not a current DNS inventory.** The records below were last confirmed against live DNS on 2026-10-23. **Update, 2026-12-02: the possible Render-to-cPanel move flagged below is now confirmed** — the production app, its Postgres database, and a native Git Auto-Deploy connection to this repo's `main` branch were all directly observed in the FortuneDevs cPanel dashboard (`fortunedevs.com:2087`). The DNS records themselves (the CNAME targets below) were NOT re-checked at that time — confirm the actual live DNS before changing anything; do not infer it from this snapshot. Never change mail records as a side effect of moving the website.

## The four places involved

| Role | Provider | Where to log in | What it controls |
|---|---|---|---|
| Domain registration | Safaricom | `domains.safaricom.co.ke` (client area) | Owning/renewing `omariplatform.co.ke`, nameserver assignment, WHOIS contact, registrar lock |
| DNS hosting | Cloudflare | `dash.cloudflare.com` → `omariplatform.co.ke` | The actual DNS records (A/CNAME/TXT/MX) — this is where you add or edit anything below |
| Website hosting | FortuneDevs (cPanel) — confirmed 2026-12-02 | `fortunedevs.com:2087` | Serves the OMARI app (`server/index.js`, PM2-supervised, port 3000) and the production Postgres database (`omariplatform_NyumbaProd`); its own native Git Auto-Deploy auto-deploys `main` on push. Was Render (`nyumba-zvio.onrender.com`) at the time of the original DNS snapshot below — the DNS CNAME targets may still say so; re-check them before trusting this row for DNS purposes. |
| Email hosting | Zoho Mail | `mail.zoho.com` admin console (or the Zoho mobile admin app) | Mailboxes, sending/receiving mail for `@omariplatform.co.ke` |

**Why Cloudflare is in the chain at all:** the domain is registered at Safaricom, but its nameservers (`major.ns.cloudflare.com`, `ursula.ns.cloudflare.com`) point to Cloudflare, so Cloudflare — not Safaricom — is where DNS records actually get added or changed. Safaricom's own panel has no DNS/zone editor for this domain because of that.

## DNS records recorded on 2026-10-23, and what each was for

These were recorded in **Cloudflare → omariplatform.co.ke → DNS → DNS records**. Confirm that Cloudflare remains authoritative and inspect the actual records before making changes.

| Record | Type | Name | Value | Why it matters |
|---|---|---|---|---|
| Website (root) | CNAME | `@` | `nyumba-zvio.onrender.com` | Points `omariplatform.co.ke` at the Render-hosted app. Without this the domain doesn't load the site at all. |
| Website (www) | CNAME | `www` | `nyumba-zvio.onrender.com` | Same, for the `www.` prefix. |
| Domain ownership | TXT | `@` | `zoho-verification=zb53936843.zmverify.zoho.com` | Proves to Zoho that this domain belongs to the OMARI account — required once, at setup, not something to touch again. |
| SPF | TXT | `@` | `v=spf1 include:zoho.com ~all` | Tells receiving mail servers (Gmail, Outlook, etc.) that Zoho is an authorized sender for this domain. Without it, OMARI's outgoing emails (password resets, notifications) are more likely to be flagged as spoofed/spam. |
| DKIM | TXT | `zmail._domainkey` | `v=DKIM1; k=rsa; p=MIGfMA0G...IDAQAB` (full public key — see live DNS for the current value, it's long) | Cryptographically signs outgoing mail so receivers can verify it wasn't altered or forged in transit. Paired with SPF, this is what actually clears the "?" unverified-sender icon in Gmail. |
| MX | MX | `@` | `mx.zoho.com` (priority 10), `mx2.zoho.com` (priority 20), `mx3.zoho.com` (priority 50) | Tells the internet where to deliver mail *sent to* `@omariplatform.co.ke` addresses. Without these, the domain can send mail but can't receive any. |
| DMARC | TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:info@omariplatform.co.ke` | The policy for what receivers should do with mail that fails SPF/DKIM, plus where to send abuse reports. Currently set to `p=none` (monitor only, don't reject/quarantine anything) — deliberately the safe starting point. |

## Historical follow-ups — recheck before acting

- **DMARC policy is intentionally loose right now (`p=none`).** Once a few weeks have passed with clean delivery and no SPF/DKIM failures showing up, it's worth tightening to `p=quarantine` and eventually `p=reject` — that's what actually stops someone else from spoofing `@omariplatform.co.ke`. `p=none` alone doesn't block impersonation, it just reports on it.
- **SSL certificate expiry.** Safaricom's panel previously showed a detected cert expiring **2026-12-08**. Verify the currently served certificate and renewal with the active host; do not assume renewal is configured.
- **Cloudflare proxy was off (grey cloud / "DNS only") on the website CNAMEs.** At the time, Render handled TLS directly. Confirm the current DNS and hosting setup before changing proxy or SSL/TLS settings.

## Quick troubleshooting notes

- A generic web-server 503 is not the same as OMARI's JSON database-health response. Check `GET /api/health` on the app's local port and then through the domain; confirm the host's root-domain reverse proxy before changing DNS.

- A record added in Cloudflare can take anywhere from a few seconds to ~10 minutes to be visible to Zoho's own verification check, even though Cloudflare itself updates almost instantly. If a "Verify" button in Zoho fails right after adding a record, wait a few minutes before assuming something's wrong.
- The most common DKIM mistake: pasting the **full** name Zoho shows (e.g. `zmail._domainkey.omariplatform.co.ke`) into Cloudflare's Name field. Cloudflare auto-appends the root domain, so that becomes `zmail._domainkey.omariplatform.co.ke.omariplatform.co.ke` and silently fails. Only the selector part (`zmail._domainkey`) goes in the Name field.
