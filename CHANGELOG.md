# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions follow semantic versioning from the first app release.


## Unreleased — payment text (feat/legal-payment-text)
- Final Terms and Refund Policy, version 2026-12-27-v1, with the support email only (Abhinand, 27 Dec 2026).
- No phone number is shown on the Terms, the Refund policy or the receipt (Abhinand, 25 Dec 2026). The new business number will be added in one place later. No address.
- xs-billing refuses an old app build that sends only `price` (no plan, no Terms tick) with "please refresh the app" (XS426).

## 30-day free trial (26 Dec 2026)
- New gyms get a **30-day** free trial (was 14; Abhinand, 26 Dec 2026). The setting and every text changed together. Trials already running keep their end date.

## Unreleased — plan-end rule (feat/trial-end-notice)
- UX review fixes, second part: view only keeps the write buttons in place but grey, and a tap (or opening Add member directly, or a save the server refuses) opens one "View only for now" sheet in both languages; the price shows on plan buttons and the pay page shows extra days from unused credit; plan buttons under the price at every size while a notice is active; Expense icon with the rupee sign.
- QA G4 fixes (24 Dec 2026): main 9494c5c merged (live XS AI privacy fix); a plan paid early starts with its period, the trial or old plan stays until then; upgrade credit counts every paid day ahead, and credit worth more than the new price becomes extra days, shown on the pay page; months counted on the India calendar; free access and hand-made periods end on their date, then the 2-day rule; a smaller plan can be paid during the 2 days; the pay link closes at the end of the last day; admin settings text no longer says 3 days. Tests with QA's numbers in `tests/db/test_qa_g4.sql` (fail on a4b0b9f).
- UX review fixes, first part (24 Dec 2026): popup in one language at a time with a മലയാളം / English switch (starts in Malayalam unless a language is saved; `src/lib/lang.ts`); price line from the pricing data; two-line banners (English, Malayalam) with a bigger Pay; no banner and no XS AI button on the Subscription page; plans straight after the card while a notice is active, buttons with the price; black card says what happened; pay sheet in three rows (To pay, Starts, Ends) with Pay fixed at the bottom; one date function for the pay sheet, card, payment message and receipt; new back-from-Razorpay messages with no Pay above them.
- Same rule for every gym: when a trial or paid plan ends, 2 extra days of normal work (one setting, `past_due_days`, now 2), then view-only. The last day ends 23:59 India time.
- Before the end: banner "Your plan / free trial ends in 2 days", "tomorrow", "today" with Pay for the owner. After the end: popup once a day (English and Malayalam) and a banner; staff see "Please tell the owner".
- The extra days are not free: paid before or during them, the new period starts at the old end; paid after view-only began, at the payment time.
- The payment time is Razorpay's (`paid_at`); when it reached us is `confirmed_at`. A late confirmation is worked out as if on time.
- The pay page shows the exact start, end and amount from the same database function that applies the payment; the server refuses a link if they changed while the page was open.
- Shared, wordless banner and popup in `src/components/end-notice/` for Salon and Arena to copy.

## [Unreleased]

### Added — legal text before payment, receipt without GST (23 Dec 2026, legal drafts v2)

- All legal wording, its version and seller details in one file: `supabase/functions/_shared/legal.ts`.
- Pay sheet: approved short refund text, links to Terms, Refund and Cancellation Policy and Privacy Policy,
  and a Terms tick box that starts empty; Pay stays disabled until it is ticked.
- xs-billing refuses a payment unless the current terms version was accepted, and records who, which gym,
  when and which version (`saas_terms_acceptances`, migration 20261223120000); each payment points at it.
- Receipt: "Payment receipt", seller "Abhinand, trading as Xelorsoft", Razorpay payment ID,
  "GST not charged. The supplier is not registered under GST."; never "Tax invoice" or a GST line.
- `npm run check:legal` fails while any [placeholder] is left; the deploy job runs it before publishing.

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
### Fixed — sheets on phones (23 Dec 2026, from XS Arena via XS Salon)

- The phone Back gesture closes the open sheet instead of leaving the page; closing a sheet with X leaves no extra history step.
- A sheet keeps the keyboard and the field being typed in when the page behind it refreshes.
- A tap that lands on the backdrop in the first moment after opening no longer closes the sheet.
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
