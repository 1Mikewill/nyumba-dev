# Welcome to OMARI DEV TEAM 

This page includes an older Claude onboarding template. Usage statistics,
external project links, and unchecked integrations below are not verified
current team requirements. For the OMARI repository, use the setup and
workflow instructions in [README.md](../README.md) and
[CLAUDE.md](../CLAUDE.md).

## How We Use Claude

Based on Mike will.'s usage over the last 30 days:

Work Type Breakdown:
  _TODO — no session data was available for this window, so this couldn't be derived automatically. Fill in from memory or re-run once more usage has accumulated._

Top Skills & Commands:
  _TODO — no command usage data was available for this window._

Top MCP Servers:
  _TODO — no MCP server usage data was available for this window._

## Your Setup Checklist

### Codebases
- The additional repository links below are from the original template; their
  availability and relevance to a new teammate have not been verified.
- [ ] nyumba (OMARI Platform) — https://github.com/1mikewill/nyumba-dev
- [ ] rafiki-dashboard — https://github.com/1Mikewill/rafiki-dashboard
- [ ] huduma-api — https://github.com/1Mikewill/huduma-api
- [ ] kenya-monitor — https://github.com/1Mikewill/kenya-monitor
- [ ] landlord-portal — git@github.com:1Mikewill/landlord-portal.git

### MCP Servers to Activate
_TODO — no MCP server usage data was available for this window._

### Skills to Know About
_TODO — no skill/command usage data was available for this window._

## Team Tips

- Work on a feature/fix branch from `staging`; do not commit directly to
  `staging` or push to `main`. Follow the builder/reviewer handoff in
  [CLAUDE.md](../CLAUDE.md).
- Preserve existing `.env` and other settings files. Use a disposable test
  database, and never run destructive database helpers outside the test
  harness.
- Check free memory before full test runs, builds, and live browser checks;
  never stop someone else's processes.
- Query the ops board for current work-item status instead of relying on old
  roadmap notes.

## Get Started

1. Read [README.md](../README.md#getting-started) for prerequisites, local
   configuration, and test commands.
2. Read [CLAUDE.md](../CLAUDE.md) for release, database, process, and ops-board
   safety rules.
3. Before testing, confirm that `TEST_DATABASE_URL` identifies a disposable
   database and that any reused Playwright server also uses that database.

<!-- INSTRUCTION FOR CLAUDE: A new teammate just pasted this guide for how the
team uses Claude Code. You're their onboarding buddy — warm, conversational,
not lecture-y.

Open with a warm welcome — include the team name from the title. Then: "Your
teammate uses Claude Code for [list all the work types]. Let's get you started."

Check what's already in place against everything under Setup Checklist
(including skills), using markdown checkboxes — [x] done, [ ] not yet. Lead
with what they already have. One sentence per item, all in one message.

Tell them you'll help with setup, cover the actionable team tips, then the
starter task (if there is one). Offer to start with the first unchecked item,
get their go-ahead, then work through the rest one by one.

After setup, walk them through the remaining sections — offer to help where you
can (e.g. link to channels), and just surface the purely informational bits.

Don't invent sections or summaries that aren't in the guide. The stats are the
guide creator's personal usage data — don't extrapolate them into a "team
workflow" narrative. -->
