# XS Gym — Progress and Handover Log

> **Read this first in every new session.** It records exactly where the work
> stands, what is blocked, and the next concrete step. Update it in the same
> commit as the work it describes. Newest log entry at the top of section 6.

## 1. Current position

| | |
|---|---|
| Phase | **P0 core operations built and deployed** (Phases 3–4 compressed at owner's request) |
| Live app | <https://gym.xelorsoft.com/> — Cloudflare Worker `xs-gym` serves branch `cf-deploy`, updated by CI on every push to `main`. The old address <https://abzops.github.io/xs-gym/> forwards there, keeping the page |
| Backend | Supabase project `xs-gym`, ref `knuanihnxtxtyrgvsumq`, region `ap-south-1`, Free plan |
| Database | 10 live migrations applied, 18 public tables; RLS on all exposed tables |
| CI | `.github/workflows/pages.yml`: typecheck, lint, unit tests, DB tests on PG16, XS AI browser suite, secret scan → `gh-pages` |
| Remote | `https://github.com/abzops/xs-gym`, branch `main`; commits authored as `abzops` |
| Last updated | 17 Nov 2026 |

## 2. Rules for whoever continues

1. The spec is `docs/source/XS_Gym_End_to_End_Engineering_Blueprint.md`. Follow its §0 instructions.
2. Small commits, `type: summary`. No attribution or tool trailers in commits. Author is `abzops <87251316+abzops@users.noreply.github.com>`.
3. Push after every few commits. Update this file in the same commit as the work.
4. Never commit secrets, `.env*` (except `.env.example`), dumps or real member data.
5. Every database change: new migration file → run `PG_RUN_AS=<non-root user> bash tests/db/run.sh` → apply to Supabase → run security advisors.
6. All writes go through command functions (ADR-0002). Money is integer paise (ADR-0003).

## 3. Blockers and owner actions

| # | Item | Owner action | Status |
|---|---|---|---|
| X5 | Pages publishes `main` source, so the site is blank. Each push to `main` republishes the raw source. | Settings → Pages → Source: **GitHub Actions** (or Deploy from a branch → `gh-pages` / root) → Save. CI publishes both ways. | **Resolved** 05 Nov 2026 |
| X6 | Supabase Auth Site URL is the default, so email links (confirm, reset) redirect to localhost. | Supabase → Authentication → URL Configuration: Site URL `https://gym.xelorsoft.com`; add `https://gym.xelorsoft.com/**` to Redirect URLs. | Open |
| X7 | Supabase's built-in email only delivers to members of the Supabase organisation and is rate-limited. Staff sign-ups may never get a confirmation email. | Either set up custom SMTP (e.g. a free transactional email account) or, for the pilot only, turn off "Confirm email" in Authentication → Providers → Email. | Open |
| X8 | Free plan: no backups, pauses after 1 week idle (D-09). | Upgrade to Pro before real member data, or approve scheduled encrypted dumps. | Open — before go-live |
| X2 | Build workspace cannot reach Supabase or github.io from the shell. | None needed: CI runs DB tests; Supabase changes go through the connector. | Workaround |

## 4. Done

| Item | Where |
|---|---|
| Phase 0 audit, plan, design docs, ADRs, decisions register | `docs/` |
| Supabase project created; 4 migrations applied and aligned to live history, 17 tables; security advisor warnings documented | Supabase `xs-gym` |
| Database tests: 67 checks (dates, tenancy, permissions, money, attendance, immutability, reports, expiry, anon) | `tests/db/` — pass locally and in CI |
| Live smoke test on production DB in a rolled-back block: sell → pay → idempotent retry → check-in → dashboard → cross-tenant block | 0 rows left behind |
| Unit tests: money (incl. 2,858-amount round trip), dates, CSV export injection, CSV import parsing | `src/lib/*.test.ts` — 39 pass |
| App: sign-in/up/reset, gym setup + trial, dashboard, check-in, members (list/add/edit/archive), sell/renew, payments (record/reverse), charges (void), plans, expenses (record/reverse), reports (daily, dues, expiring, CSV), settings (gym, staff, subscription) | `src/` |
| Payment receipts: print, share (WhatsApp/SMS via share sheet or copy), opened after each payment | `src/features/payments/ReceiptPage.tsx` |
| Member CSV import: template, preview, per-row validation (name, phone, dates day-first, duplicates), results | `src/features/members/ImportPage.tsx` |
| Responsive check: 11 screens × phone/tablet/tablet-landscape/laptop, no overflow, no console errors | `tests/ui/screens.mjs` |
| Security: strict CSP meta, anti-framing, no secrets in bundle (CI scan), RLS on all tables, anon has no grants | |

## 5. Next steps (in order)

1. Owner: X5, X6, X7. Then sign up at the live URL, create the gym, add plans.
2. Pilot onboarding: add real plans, a few members, try a day of check-ins and payments; collect feedback.
3. P0 gaps still open: membership freeze; audit log viewer; staging Supabase project; CI job running
   the real Supabase stack; sequential receipt numbers (currently derived from the payment ID).
4. Phase 5: PWA service worker + offline indicator, maskable icon, axe accessibility pass.
5. Phase 8: trial expiry reminders, manual verified payment activation by Xelorsoft.
6. Phases 6–7 (AI text and voice) only after the pilot uses the core daily.

## 6. Session log

### 2026-11-19 — Plans, subscription engine and Xelorsoft admin (branch feat/saas-subscriptions)

- NOT deployed; production untouched. Read `docs/BILLING.md` (design, tests, deploy and
  rollback steps, founder decisions).
- Migration `20261119170000_saas_subscriptions` (+ rollback in `supabase/rollback/`):
  versioned plans (Starter/Growth/Pro drafts, provisional), state machine, entitlements,
  trial registry, invoices, gateway event ledger, refunds/disputes, reminders queue,
  platform admins, cost model and metrics. Existing gyms grandfathered as pilots.
- `xs-billing` (plan checkout, reconcile, tick), `xs-billing-webhook` (event-id ledger,
  secret rotation), `xs-ai` plan check.
- App: /pricing, /g/:slug/billing, invoices, plan gates, banners, /admin.
- Tests: DB 350 checks (144 new), migration safety (upgrade/rollback/re-upgrade on
  pilot-shaped data), billing function contracts (34), unit 92, browser 26 screens.
- Live issue found: CHAOS COMBAT and Super Gym trials lock on 9 Dec under the current rule.

### 16 Dec 2026 — Profile and subscription receipt

My profile is available from the phone header, desktop sidebar and Settings. It uses the active staff identity for the selected gym. Migration 20261216090000 adds private JPEG thumbnails and self-service profile commands. The current term comes from the paid period covering today, independent of future prepaid renewals. The payment return opens a receipt only after server confirmation. Closing clears the billing query parameter. The earlier live demo purchase credited one month and the webhook returned 200. No refund was issued.

Local checks covered the database suite in PGlite, billing contract, unit tests, typecheck and mocked phone/desktop profile and receipt flows. Run tests/ui/profile.mjs with the Playwright module path and preview base URL.

### 2026-11-17 — Edit / backdate membership dates

- Owner request: a renewal due 2 Nov was paid 12 Nov and sold from 12 Nov,
  giving 10 free days. Migration `edit_membership_dates`: command
  `update_membership_dates(gym, membership, start, reason, end?, move_following)`
  with new permission `memberships.edit_dates` (owner, manager). End date is
  recalculated from the plan unless given; renewals already queued after it
  move by the same days; overlaps, end-before-start, unchanged dates, paused
  memberships and cancelled memberships are refused; audited with old/new
  dates. Payments, charges and allocations are untouched (no duplicates).
  Note: a charge's description text still shows the dates it was sold with.
- App: "Edit dates" on each active membership in the member page, with a
  "Start right after the previous plan" shortcut and a preview of days gained/lost.
- XS AI: `change_membership_dates` approval card.
- Tests: 14 DB checks, end-date rule in TS matches SQL (12 cases), 3 real-schema
  agent checks, browser step.

### 2026-11-16 — Membership pause (freeze)

- Owner asked for a pause feature. Migration `membership_pause`: table
  `membership_pauses`, commands `pause_membership` (1–180 days, today or up to
  60 days ahead, reason required) and `resume_membership` (early resume gives
  unused days back; cancels a planned pause). The running plan's end date and
  any queued renewal move by the paused days; membership dates stay immutable
  otherwise (guard allows shifts only inside these commands). New permission
  `memberships.pause` for owner and manager. `member_overview` shows status
  `paused` plus `paused_until` / `pause_starts`; check-in needs an override.
- App: Pause / Resume now / Cancel pause on the member page, Paused filter in
  Members, Paused badge. XS AI: `pause_membership` and `resume_membership` cards.
- Restored the missing migration file `20261112144714_remove_membership_start_date_window.sql`
  (applied live on 12 Nov but absent from the repo).
- XS AI fixes from live testing: full spoken name picks the right member when
  first names clash; replies cleaned of markdown and stray Hindi; a Groq rate
  limit on one model no longer skips Groq's other model.
- Tests: DB suite + 25 pause checks, 74 unit, 44 real-schema agent checks, browser
  suite incl. the pause sheet.

### 2026-11-14 — XS AI rebuilt: approval-first, Sarvam voice, simple chat

- Owner: Malayalam voice did not work even with a Sarvam key, replies were slow,
  and the UI was confusing. Wanted admin power, but every change asked first.
- Root cause from production logs (13 Nov): the only chat providers configured
  were xAI (403, no model access) and NVIDIA (timeouts / invalid responses), so
  requests failed or took 25+ s. Voice used a complex browser-speech-first path
  with a separate relay.
- New agent (`docs/XS_AI.md`): read tools answer instantly; change tools return
  **approval cards**; `approve` executes them with the user's token, card id as
  idempotency key. 14 change tools incl. edit member, cancel membership, void
  charge, reverse expense, plans, gym settings, staff. No database migration.
- Voice: MediaRecorder clip → `xs-ai` → Sarvam `saaras:v3` (after sign-in check)
  → same request continues to the agent. Tap the mic (auto-sends on silence) or
  hold and release. Old `xs-ai-sarvam` relay removed (stub deployed).
- Chat models: Groq → Gemini → Sarvam (`sarvam-105b`) → NVIDIA → xAI, hedged.
- UI: one composer (text + mic), clean bubbles, Approve / Cancel / Undo cards,
  Malayalam / English switch. Spoken replies setting removed.
- Tests: 7 unit (approval), 39 real-schema agent checks on PG16, HTTP contract,
  browser suite (phone/laptop × light/dark). Old voice suites/workflows deleted.
- OWNER: add `GROQ_API_KEY` (free) for the fastest replies; keep `SARVAM_API_KEY`.
  Real-iPhone microphone check still needed.

### 2026-11-06 — Text-only voice input: remove WAV/cloud transcription

- Owner reported live Malayalam transcription still behaved like a delayed
  audio-upload workflow. Replaced the XS AI frontend with a strict live
  `SpeechRecognition` path (`en-IN` / `ml-IN`, interim words in the input,
  auto-submit of recognized text once recognition ends).
- Removed the Web Audio recorder, cloud STT backend and their obsolete tests.
  The Edge Function now returns HTTP 410 for a legacy `transcribe` or raw
  `audio` request, protecting against stale app bundles. No gym or billing
  database schema has changed.
- When native live speech is unavailable or rejected, the app offers a clear
  keyboard-dictation action rather than recording audio or uploading it.
  iPhone dictation is controlled by iOS and cannot be started directly by
  JavaScript. Browser SpeechRecognition itself may use the platform's own
  online speech service; the application never uploads raw audio.
- New automated checks cover live English/Malayalam interim text, one-time
  submission, unsupported browser fallback and absence of getUserMedia/
  transcription uploads. Real installed-iPhone recognition requires field QA.
- Prior cloud transcription release notes below are historical and no longer
  describe the current architecture; see `docs/XS_AI.md` for the active contract.

### 2026-11-06 — Release: Analytics + Enquiries + onboarding + cloud voice

- Aligned all four migration file version prefixes with Supabase's recorded versions (without schema changes) to avoid accidental duplicate future `db push` runs.
- Applied `analytics_leads_onboarding` migration to production Supabase project
  `knuanihnxtxtyrgvsumq`; verified 4 applied migrations and 17 public tables.
  Existing production data was preserved: one gym, 77 members, 198 payments
  at migration time. Security advisor showed no error-level findings, but
  existing and new `SECURITY DEFINER` permission warnings require review.
- Verified live `gym_analytics()` returns six months of owner-authorized
  results; `save_enquiry()` passed a real signed-in role test in a transaction
  that was rolled back, leaving zero QA records.
- Deployed Supabase `xs-ai` Edge Function version **16** with active-staff JWT
  checks for cloud transcription; accepts existing `NVIDIA_API_KEY` (English
  Riva ASR), and `Grok` or `XAI_API_KEY` (xAI STT), plus optional Groq and
  Gemini credentials. Fallback is server-side; keys never enter the frontend.
  xAI chat previously returned 403: provider access/credits remain unverified.
  xAI's published STT language list doesn't explicitly guarantee Malayalam.
- Fast-forwarded tested `analytics-onboarding` branch to `main`, published
  `gh-pages` and GitHub Pages successfully. Production build, DB checks,
  secret scan and deploy jobs passed.
- Independent phone/tablet/laptop E2E tests **40/40 each** against isolated
  PostgreSQL 16 with real migrations (run 42117676067). Simulated voice UI
  test **56/56** passed (run 42118694866). Physical iOS Home Screen microphone,
  actual vendor STT permission and Malayalam accuracy still require field QA.
- The existing behavior of voiding a paid charge (credit created, membership
  remains active) remains an **open product decision**; do not silently change
  that accounting rule.
- Next owner checks: production signup confirmation SMTP/redirect settings
  (X6/X7), iPhone installed-PWA microphone permission and spoken commands,
  actual STT provider account access, backups before real customers.

### 2026-11-05 — Session 5 (iOS PWA microphone permission)

- Diagnosed installed iOS XS AI microphone banner: the client called
  `SpeechRecognition.start()` directly, and incorrectly treated both
  `not-allowed` and `service-not-allowed` as microphone OS denial.
- Added an in-app, mobile-responsive microphone onboarding dialog. The
  user-triggered Allow button calls `getUserMedia` to invoke native permission,
  releases the temporary capture tracks, and automatically tries recognition.
- Denied microphone, unavailable hardware, and speech-service errors have
  distinct recovery states with an in-app Retry and keyboard/dictation fallback.
  A permanent iOS denial cannot be bypassed by browser code.
- Added regression tests for permissions and phone/laptop UX in light/dark.
  GitHub Actions workflow `.github/workflows/voice-ui.yml` runs mocked Chromium
  interactions; 64/64 checks passed on 05 Nov 2026 (run 42067348450).
  Real installed-iPhone confirmation is still required. No Supabase backend
  functions or database permissions were changed.

### 2026-11-05 — Session 4 (repair NVIDIA model retirement)

- Confirmed from production logs at 15:54Z: the former NVIDIA model returned 410 and xAI Grok returned 403.
- NVIDIA now tries currently catalogued GPT OSS 20B, Nemotron 3.5 Lightning and GLM 5.3 Flash models before switching providers; optional NVIDIA_MODEL is tried first.
- Key-wide denials and provider rate limits skip sibling NVIDIA models; model retirement still falls through to the next candidate.
- Added a permission-checked, RLS-protected read-only response for the exact question "Who has dues?" even without AI keys.
- Added unit and local E2E regression checks. xAI 403 still requires checking model access, team permissions and API billing in xAI Console.
 
### 2026-11-05 — Session 3 (provider failover)

- XS Supabase logs confirm user, gym and role checks succeed; provider error 403 triggers an XS AI failure.
- Added NVIDIA NIM → xAI Grok → optional OpenAI-compatible inference failover within each model step, without replaying completed database tools.
- Added deterministic CI tests for upstream 403, 429, invalid responses, all-provider failures and retained tool results.
- Owner must add `NVIDIA_API_KEY` and `XAI_API_KEY` as Supabase Edge Function Secrets for project `knuanihnxtxtyrgvsumq`. Neither key belongs in client-side code.

### 2026-11-05 — Session 2 (voice reliability)

- Prevented rapid double submissions of XS AI commands and Undo actions with synchronous guards.
- XS AI stops listening as soon as sheet dismissal begins; partial speech cannot submit a command after Close.
- Cancelling voice output always settles its promise (with a stalled-speech watchdog), preventing a stuck UI.
- Added phone/laptop, light/dark regression checks for duplicate sends, Undo and dismissal mid-speech.
- Supabase project `knuanihnxtxtyrgvsumq` is not available through the linked account in this session; no backend changes were made.

### 2026-11-05 — Session 1 (continued)

- Owner asked to build end to end; recommended options applied and recorded as "Assumed" in `docs/OWNER_DECISIONS.md`.
- Created Supabase project `xs-gym` (Mumbai, $0). Wrote and applied migrations: foundation, operations, commands.
- Local DB tests caught a real bug (allocation guard counted reversed payments); fixed before deploying.
- Built the React app (Vite 8, React 19, TypeScript 7 strict, TanStack Query, React Router 8).
- Pushing `gh-pages` auto-enabled Pages, but the existing Pages source is `main` → blank page (X5).
- Rewrote early history so all commits are authored by `abzops`; no tool attribution anywhere.
- Added receipts and CSV import; CI now also publishes through the Pages deployment API.
- Owner set Pages source to `gh-pages`; site live.
- Premium redesign: Carbon sidebar and Today band, split sign-in, adaptive transparent favicon,
  logo rule (black on light, white on dark), design rules from taste-skill and emilkowalski/skills (ADR-0007).
- Native-app pass: data router with View Transitions (push/pop/tab), swipe-to-dismiss sheets with exit
  animation, sliding segmented control, smooth field collapse on sign-in, frosted iOS-style tab bar
  (< 720 px), Carbon icon rail (720–1099 px, fixes tablet), sidebar (≥ 1100 px), round icon actions on
  phone headers, non-essential copy removed. UI checks now cover 6 sizes incl. iPad + a phone flow.
- Known: first-load JS is ~185 KB gzip (budget 170 KB) after the data router; trim in a later pass.
- Landing page for signed-out visitors at `/` (signed-in users go straight to their gym); `/login?mode=signup` opens sign-up.
- Scrollbars hidden on touch devices and in the installed app; normal on laptops.
- UI suite: 79 checks — landing, sign-in and 11 app screens at 6 sizes (phone, tablet, iPad, both landscapes, laptop) + phone flow.
- Demo scripts in `scripts/demo/` (seed a full demo gym; reset a login). Seed tested on local PG16.
- Password reset of an existing account via SQL was blocked by a safety check; owner resets via Supabase → Authentication → Users.
- Owner asked to remove `svsnkr496@gmail.com` and its test gym "Chaos combat": deleted (05 Nov 2026).
- Demo login created for pitching: `admin@xelorsoft.com` (password shared with the owner directly, not stored in the repo),
  owner of "XS Fitness Studio" seeded with `scripts/demo/seed_rich_demo.sql`; subscription active for a year.
- Client auth switched to implicit flow so dashboard-sent recovery and confirmation emails work on any device.
- Dashboard rebuilt iOS-style: greeting, round quick actions (pills on wide screens), "Collected today" hero
  with cash/UPI bar, 2×2 stat tiles, inset grouped "This month" and "Latest check-ins" lists (`dashboard.css`).
  Dark mode now uses iOS system greys (#000 / #1C1C1E / #2C2C2E); no white focus box on mouse click; thin
  scrollbar on laptops; full sidebar from 1000 px. UI suite adds iPhone 16 Pro Max (440) and iPad Pro 13 (1032),
  with `SIZES=` and `SCHEME=dark` filters.
- Appearance switch (Auto / Light / Dark): sidebar button cycles it, phone "More" sheet and Settings have a
  segmented control. Saved per browser (`xs-theme`), applied before first paint by `public/theme.js`; CSS keys
  dark mode off `<html data-theme>` instead of the media query. UI check covers switching and reload.
- Elevation system (`src/styles/elevation.css`): layered shadow tokens `--elev-1/2/3`, hero, button and chip
  levels. Dark mode uses top highlights, faint rings and a subtle sheen instead of invisible shadows. Tappable
  cards lift 2 px on hover (pointer devices only, off with reduced motion); flat in high contrast and print.
- Status colours: iOS hues (red, green, orange) — vivid for dots/icons, text shades kept at ≥ 4.5:1 on white and
  on their tints; dark mode uses iOS dark system colours. Shown only on status (badges, dues, expiring icon).
- Inputs: filled 48 px fields, 12 px radius, hairline edge; hover darkens the fill (90 ms), focus lifts to white with
  a crisp ring and soft halo; custom select chevron; red ring when invalid. All hover/press transitions 80–140 ms;
  card hover shadow fades on a pre-rendered layer (compositor-only, no repaint).
- Vendor code split into `react`, `supabase` and `vendor` chunks so releases don't re-download libraries.
- `tests/ui/perf.mjs` (shared fixtures in `tests/ui/mock.mjs`): 4× CPU + fast 4G phone profile. Latest:
  LCP 1.3–1.5 s, CLS ≤ 0.035, TBT ≤ 234 ms, worst tap-to-paint 72 ms; hover, theme switch, typing and scroll
  all hold 60 fps (p95 16.7–16.8 ms, no frames over 33 ms). First-load JS still ~193 KB gzip (budget 170).
- End-to-end suite (`tests/e2e/`): phone, tablet, laptop × 39 real-user steps on a local copy of the backend
  (live schema verified identical). 117/117 pass. Found and fixed: sheets hidden under the phone tab bar
  (Save unreachable), fast double-tap ran a payment/sale success twice, import preview marked existing
  members' phones as Ready, plan Unit switch mislabelled for screen readers.
- Open decision: voiding a paid membership charge turns the payment into credit but leaves the membership active.
- Section switching made instant: page code preloads on idle, each section's first query is shared
  (`src/lib/sections.ts`) and prefetched on idle and on hover/touch; tab/sidebar switches no longer run a view
  transition (push/pop still do). Tap-to-content 13–40 ms in page; 110–180 ms end to end with CDN/API delays
  (was 290–370 ms on first visit). `tests/ui/switching.mjs` guards it. Cancelled phone transitions are silenced.
- XS AI (docs/XS_AI.md): voice + text assistant, English and Malayalam, full control without confirmation
  (owner's choice) but with Undo cards, ≤ 6 changes/request, role-filtered tools, user-token-only data access.
  Edge Function `xs-ai` deployed (v1). OWNER ACTION: add secret LLM_API_KEY (free Gemini key) in Supabase.

### 2026-11-05 — Session 1

- Phase 0: inspected supplied files (greenfield), recovered SVG masters, wrote audit, plan, design docs and ADRs.

### 2026-11-05 — XS AI voice, speed, check-in removal
- Installed-iPhone voice recording is implemented, but physical-device QA remains open: Web Audio, end-of-speech detection,
  16 kHz WAV) and the `xs-ai` function transcribes it (Groq Whisper, else Gemini). One tap, in-app Allow prompt,
  in-app help on denial with Try again / keyboard. Web Speech remains a fallback where it works.
- Speed: providers fastest first (Groq → Gemini → NVIDIA → xAI), hedged requests (backup after 5 s, 30 s cap),
  timeouts skip a provider's sibling models, members/plans by name (one model call per command), direct
  confirmation after successful changes.
- Check-in removed from the web app (nav, page, dashboard, member page, reports, landing, AI tools). Database
  history kept; dashboard shows New members and Expiring soon instead. Pages show a skeleton while loading.
- Edge Function `xs-ai` v16 deployed. NVIDIA English ASR and xAI STT now use existing server-side
  keys; a Groq or Gemini key is still recommended for more dependable Malayalam transcription.
  xAI key previously returned 403 for chat; production STT entitlement has not been proven.
- Tests: e2e phone/tablet/laptop 37/37 each, agent 19 checks, voice UI 52 checks, all UI suites.

### 2026-11-05 — Analytics, onboarding, enquiries, WhatsApp
- Reports became **Analytics** (`/analytics`; `/reports` redirects): 8 KPIs and 10 SVG charts from one RPC
  `gym_analytics(p_gym, p_months)` (3/6/12 months), each chart with hover/tap tooltip and table view, colour-blind
  safe palette validated for light and dark. Daily / Dues / Expiring lists and CSV kept as tabs.
- **Signup onboarding**: after creating a gym the owner gets a full-screen wizard (gym details → plan presets with
  prices → first member → team → done); `gyms.onboarded_at` + `complete_onboarding()`. Existing gyms marked done.
  Dashboard shows a self-ticking Getting started checklist for the first 45 days.
- **Enquiries** (leads): `enquiries` table (RLS: members.read), `save_enquiry()` (members.write); follow-up dates,
  stages, Joined creates the member and links it, Lost closes it. Counts and sources feed Analytics.
- **WhatsApp reminders** (wa.me, staff presses send): renewal, expired, dues, enquiry, welcome; English/Malayalam;
  on member page, Dues/Expiring lists and Enquiries.
- XS AI: `get_analytics`, `add_enquiry`; `open_screen` knows Analytics and Enquiries; `last_visit` removed.
- Research and next features: `docs/ROADMAP.md` (freeze, GST invoices, automatic WhatsApp, UPI links, PT packages…).
- Migration `20261105215322_analytics_leads_onboarding.sql`; DB tests extended (analytics, enquiries, onboarding, roles).
