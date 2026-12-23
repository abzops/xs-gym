# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions follow semantic versioning from the first app release.

## [Unreleased]

### Changed — XS AI engine: privacy and AI calls are now shared (23 Dec 2026)

- The check for birthday, address, emergency contact and gender, the history filter and the AI
  provider calls moved from `xs-ai/agent.ts` to `_shared/xs-engine`, so XS Arena and XS Salon get them too.
- The engine itself stops a personal message before any rule or AI model sees it.
- "Anu's birthday is 5 May" now opens Anu's Edit form (the month was read as part of the name).
All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions follow semantic versioning from the first app release.

## [Unreleased]

### Security — XS AI privacy (23 Dec 2026)


### Added — XS AI engine: fixed commands first, AI second (22 Dec 2026)

- Shared engine `supabase/functions/_shared/xs-engine` (reusable by XS Arena and XS Salon): text rules
  ported from XS Arena's parse.ts, rule runner, approval hand-off, usage counting.
- XS Gym rules (`xs-ai/rules.ts`) answer without any AI model: dues, today's/this month's collection,
  expenses, profit, member count, plans ending soon, find member, greetings, help; and prepare approval
  cards for "Rahul paid 1500 UPI", "Renew Rahul on Monthly", "Add member Anu 9876543210" (English,
  Malayalam, Manglish). A wrong payment method is asked, never guessed.
- The AI model runs only when no rule understands. Every change still needs Approve.
- XS AI use is counted per gym per month in `xs_ai_usage` (rule answers, AI answers, model calls).
  Counting never blocks an answer; no limits are added.
- Without AI keys, XS AI still answers the fixed commands and shows what it can do.

### Changed — three plans approved for sale (18 Dec 2026)

- After a paid plan ends: **3 extra days** with full access, then read-only (was 3 + 7; Abhinand, 23 Dec 2026). Members' own grace days in a gym are unchanged.
- New gyms get a **14-day** free trial (was 30; Abhinand, 22 Dec 2026). Trials already running keep their end date.

- Starter ₹499 / ₹4,990, Growth ₹999 / ₹9,990, Pro ₹1,999 / ₹19,990 a branch (monthly / yearly),
  approved by Abhinand; version 1 of each plan is active, not provisional.
- Existing gyms keep what they have: paid gyms stay on their paid period, trials keep their end date
  with Pro features, gyms made active by hand stay complimentary only until their paid date, and an
  ended trial stays ended. Nobody gets open-ended free access.
- Xelorsoft test gyms (`billing_test`) still get access from Razorpay test payments; real gyms never do.
- Confirmed-payment receipt sheet moved to the new Subscription page; profile shows the plan name.
- Billing support address is support@xelorsoft.com.

### Added — XS Gym plans and subscription engine (branch feat/saas-subscriptions, not deployed)

- Starter, Growth and Pro plans as versioned, **provisional** prices (draft until a Xelorsoft
  owner activates them); the earlier single price is kept as the hidden launch plan.
- Subscription states TRIALING, ACTIVE, PAST_DUE, GRACE_PERIOD, CANCELED, EXPIRED with
  validated transitions and an event log; trial once per email/phone; upgrades with credit,
  scheduled downgrades, cancel/resume; expiry never deletes data.
- Member/staff limits and Analytics, Enquiries and XS AI gated by plan on the server.
- Invoices/receipts with gapless numbering per financial year and configurable GST.
- Replay-safe Razorpay webhook ledger, refunds, disputes, failed payments, reconciliation.
- Public /pricing, Settings → Subscription, invoices, Xelorsoft /admin (MRR, ARR, churn,
  margins, customers, prices, settings, cost model, audit, CSV).
- Every existing gym grandfathered as a complimentary pilot. Reversible migration with a
  tested rollback. See docs/BILLING.md.

### Security — XS AI privacy (23 Dec 2026)

- XS AI no longer sends members', enquiries' or staff's phone, email, gender, birthday, address, emergency
  contact, payment references or notes to outside AI providers. Read tools use allow-lists; a deep filter
  and a final mask on the request body back them up. Typed phones and emails become placeholders and are
  restored on our server, so "Add member Anu 9876543210" still works.

### Fixed — Razorpay test mode can no longer give a real gym paid time (19 Nov 2026)

- `gym_subscriptions.billing_test` (Xelorsoft-only; demo gym = true). With test keys,
  `xs-billing` refuses to make a link for any other gym, `apply_saas_payment` refuses a
  test-mode payment for it, and the webhook acknowledges the refusal so Razorpay stops retrying.
- Settings → Subscription hides prices and pay buttons for real gyms until live keys exist,
  and says access continues until the trial/paid date.
- Repo migration `staff_logins` renamed to its production version (20261119080643).
- Tests: 6 DB checks, 8 billing function contract checks (new, in CI).

### Added — Pay for XS Gym with Razorpay (19 Nov 2026)

- Settings → Subscription: the gym owner picks Monthly or Yearly and pays on Razorpay's
  page (UPI, card, net banking), then returns to XS Gym. The paid period starts when the
  trial or current period ends, so no days are lost. Works when the subscription has
  ended (the "Subscription ended" banner links to it).
- Edge Function `xs-billing` makes the Razorpay payment link and confirms payment with
  Razorpay before anything changes; `xs-billing-webhook` applies payments even if the
  owner closes the browser (Razorpay `payment_link.paid`, signature checked).
- Migration `saas_billing`: `saas_prices` (change prices here), `saas_payments`,
  `prepare_saas_payment` (owner only), `apply_saas_payment` (server only, idempotent, audited).
- Secrets: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
- DB tests: tests/db/test_billing.sql (19 checks).

### Added — Staff logins made by the owner (19 Nov 2026)

- Settings → Staff → Add staff: the owner enters name, WhatsApp number and access
  (Reception, Trainer or Manager). XS Gym makes a username (e.g. `ravi.chaos`) and a
  password, shown once, with a ready WhatsApp message in English or Malayalam
  (one tap to send; it includes a sign-in link with the username filled in).
- Staff sign in with their username — no email or sign-up needed. The owner can edit
  name, phone, access, switch access off, reset the password (old one stops working),
  or remove them (logins made in XS Gym are deleted; email accounts are only unlinked).
- Edge Function `staff-login`: every check runs in the database as the owner
  (`prepare_staff_login`, `attach_staff_login`, `prepare_staff_password_reset`,
  `update_staff`, `remove_staff`); the service key only creates the account or sets its password.
  Accounts are rolled back if linking fails. Passwords are never stored or logged by XS Gym.
- Adding an existing account by email still works ("Add by email").
- Tests: 30 database checks, 14 function contract checks, 3 browser steps on phone, tablet, laptop.

### Added — P0 core operations (05 Nov 2026)

- Supabase backend: tenants, staff roles and permissions, 30-day trial, append-only audit log,
  members, plans, memberships, charges/payments/allocations/reversals ledger, attendance, expenses.
- Command functions for every write (authorise, validate, idempotent, audited) and report functions.
- App: sign-in, sign-up, password reset, gym setup, dashboard, front-desk check-in, members,
  sell/renew, payments, plans, expenses, reports with CSV, settings and staff.
- Tests: 67 database checks, 29 unit tests, responsive checks of 9 screens at 4 sizes.
- CI publishes to GitHub Pages after all checks and a secret scan pass.

### Added — Phase 0 (05 Nov 2026)

- Engineering blueprint v1.0 as the source specification.
- Supplied Xelorsoft brand assets (unchanged, with checksums) and three SVG masters
  recovered from the vector PDF.
- Phase 0 project audit, implementation plan, owner decisions register.
- Design drafts: architecture, database (13 date vectors verified on PostgreSQL 16),
  security, AI and voice, test plan, deployment, product requirements.
- ADR-0001 to ADR-0008.
- Status page and GitHub Pages workflow.
- `PROGRESS.md` handover log.
