# Frame & Faith — Public Platform Launch Plan

Goal: turn the private studio into a platform where creators sign up, get their own
studio, buy credits, and generate faith-based animated episodes for children, safely.
The idea, look and workflow stay the same (write → direct → storyboard → animate → export).

Costs below are estimates, not quotes. AI prices change often; check them before setting prices.

---

## Where it stands today

Working: script, directing, storyboard and animation desks; Gemini writing help; video clips
(Google `gemini-omni-1.2-flash`); episode MP4s, series ZIPs and storyboard movies;
guardian and child profiles; sign-in (Clerk) plus trusted-device lock; local PC setup; tests.

Built for ONE private team:
- The whole app reads "the first project" in the database (15 places in the API).
- Any signed-in, verified user with a trusted browser gets into that same shared studio.
- Any studio user can open any uploaded file.
- There is no billing, no credit balance and no per-user spending limit.

**Phase 1 is now built:** each creator has their own projects and files. Billing (Phase 2) is
still missing, so keep sign-up invite-only until it is done.

**Warning (before Phase 1):** do not open public sign-up on the old code. Every stranger would share your
studio and spend your AI budget. Phase 0 below covers this.

---

## Phase 0 — Lock it down (1 day)
- Set Clerk to "Restricted" sign-up (invite-only) until Phase 2 is done.
- Set a hard monthly budget and alerts on the Google AI (Gemini) account.

## Phase 1 — Accounts & own studios ✅ built (December 2026)
- Add an owner to every project; each user only sees their own projects, episodes,
  characters, shots, clips, assets and exports. Every API route is checked.
- Files are stored per user, and reads check ownership.
- Trusted devices belong to a user.
- "New project" and project switcher; new users start from a starter template
  (today's "The Lightbearer" season as an example to copy).
- Tests that prove user A can never read or change user B's work.

## Phase 2 — Credits & payments (part built, December 2026)
**Built:** credit ledger with charge and refund, per-creator limits, usage display, manual grants.
**Still to do:** Stripe checkout and webhooks, a buy-credits page, an admin page, and your prices.

- Stripe: credit packs and/or monthly plans, Checkout page, webhooks, receipts.
- Credit ledger: reserve credits before a clip starts, charge on success, refund on failure.
- Per-user limits: clips at once, per day, per month.
- Billing page: balance, history, buy more. Simple admin page: users, spend, refunds.

## Phase 3 — Safety, children & legal (about 1–2 weeks of build + lawyer time)
- Recommended: accounts are for adults (18+) who create content; children only watch
  through guardian-managed child profiles. This avoids most COPPA/GDPR-K obligations of
  letting children hold accounts. A lawyer should confirm.
- Content safety: prompt filtering, provider safety settings, review of generated clips
  before they reach child profiles, a "report" button.
- Terms of Service, Privacy Policy, AI-content and acceptable-use policy, age gate.

## Phase 4 — Production hosting (about 1–2 weeks)
- Hosting with ffmpeg available (e.g. Replit Reserved VM, Render, Fly.io or Railway).
- Managed Postgres with daily backups; cloud file storage (Replit App Storage,
  Cloudflare R2 or Google Cloud Storage).
- A background worker + job queue for video generation and exports (survives restarts).
- Error monitoring (e.g. Sentry), uptime checks, logs.
- Your domain, HTTPS, and transactional email ("your episode is ready").

## Phase 5 — Polish & launch (about 2 weeks)
- Public landing page, pricing page, onboarding tour, help pages.
- Private beta with 20–50 invited creators; fix what they hit; check costs per user.
- Open sign-up.
- Later: mobile app, choice of video models, team sharing.

**Total:** roughly 8–12 weeks of focused work.

---

## Costs (estimates)

### One-time
| Item | Estimate |
|---|---|
| Lawyer: terms, privacy, child-safety review | $2,000 – $10,000 |
| Domain + logo/brand polish | $20 – $500 |
| Developer time if hired (8–12 weeks) | varies widely by region and rate |

### Monthly, at launch (small user base)
| Item | Estimate |
|---|---|
| Hosting (app + worker) | $25 – $150 |
| Managed Postgres | $0 – $50 |
| File storage + delivery | $5 – $50 |
| Sign-in (Clerk) | free tier at first, then per active user |
| Error monitoring + email | $0 – $50 |
| Stripe | about 2.9% + 30¢ per payment |
| **Fixed total** | **about $50 – $300 / month** |

### Per use (grows with users) — the big one
| Item | Estimate |
|---|---|
| AI video | about $0.10 – $0.50 per generated second |
| One 10-minute episode incl. retakes (~3× footage) | about $180 – $900 |
| AI text (scripts, ideas) | cents per request |

### Pricing rule of thumb
Charge users for video by the second, at 2–3× your AI cost, to cover retakes, failed jobs,
storage and support. Example: if your cost is $0.15/second, sell at about $0.35–$0.45/second.
A $20/month plan would then include about 45–55 seconds of video, with packs to buy more.
Keep a free trial small (e.g. 10–15 seconds), because every free second costs you money.

---

## Decisions needed from you
1. Who holds accounts: adults only (recommended) or children too?
2. Pricing model: monthly plans, credit packs, or both?
3. Hosting: stay on Replit (simplest, it was built there) or move elsewhere?
4. Accounts you create: Stripe, production Clerk app, Google AI billing, domain.
