# XS Gym — AI Assistant and Voice (Phases 6–7)

Not started until core operations pass their gate (blueprint §17 step 6). This
fixes the boundaries now so earlier phases are built to support them.

## 1. What the AI may do

Answer questions and perform actions **only through typed tools** that call the
same command functions the UI uses, as the signed-in user. The model never gets
database credentials, SQL access or the service-role key. Money, dates and counts
always come from tool results, never from the model.

Order of delivery: read-only reports → draft preparation → confirmed writes.

## 2. Confirm-then-execute

Every write tool has two steps:

1. `prepare_*` validates the request server-side and returns a summary plus a
   **confirmation token** bound to user, gym, tool, arguments hash and a short
   expiry.
2. The UI shows a confirmation card (amount, member, dates read back). Only the
   user's tap — not the model — calls `execute` with the token and an idempotency
   key.

If the response fails after execution, the action is never re-run; status is
looked up by idempotency key. Low-confidence transcripts cannot reach step 2.

## 3. Privacy boundary (as built, 23 Dec 2026)

- Read tools send the model only an allow-list of fields: member name, XS number,
  status, plan, dates and money; enquiry name, source, status and follow-up date;
  staff name, role and status. **Never** phone, email, gender, birthday, address,
  emergency contact, payment reference or free-text notes. Asked for one of those,
  XS AI opens the member's screen in the app instead.
- `scrubResult` drops those field names from any tool result, in case a tool forgets.
- Phone numbers and emails the user types (history too) go to the model as
  `[phone 1]` / `[email 1]`; our server puts the real value back into tool
  arguments and the reply. Finding a member by phone runs inside our server.
- Last safety net: anything that looks like a phone number or email is masked in
  the full request body sent to every provider, including the backup provider.
- Birthday, address, emergency contact and gender are never taken by XS AI tools.
  When a message is about them, XS AI opens the member's Edit screen without
  calling any AI model (English and Malayalam). Such messages (birthday, born,
  address, lives at, emergency contact, in an emergency, gender) and the reply after
  them are also removed from the history sent with later messages, typed or spoken.
- **Limit:** free text can never be caught fully. A detail typed in an unusual way
  (for example an address with no trigger word) can still reach the AI. The filters
  above reduce this; they cannot rule it out.
- **Voice:** spoken audio is sent to **Sarvam** to turn speech into text. So a
  phone number or any detail that staff *say aloud* reaches Sarvam. The text that
  comes back is then filtered like typed text before any AI model sees it.
- Code: `supabase/functions/_shared/xs-engine/privacy.ts`. Test:
  `src/lib/xsAiPrivacy.test.ts` (runs every read tool on marker data and fails if
  any marker reaches any provider; part of CI).
- Each provider's current data-use terms (free tiers may allow training on
  prompts) are reviewed before any tenant data is sent. Logged: provider, model,
  tokens, latency, tool name — not prompts by default.

## 4. Gateway (blueprint §9, option C)

One Supabase Edge Function with provider adapters (Gemini → Groq → OpenRouter,
configurable). Retry only on 429/5xx/timeouts with backoff and jitter, respect
`Retry-After`, circuit breaker per provider, per-gym and per-user quotas, schema
validation of every tool call. No parallel fan-out. A fallback model is used only
if it supports the required tools and privacy level. Model IDs, quotas and
tool-calling support are re-verified at implementation time.

## 5. Voice

Push-to-talk only (no always-listening). States: idle, connecting, listening,
processing, speaking, confirming, error — each visible. Transcript editable
before any write. Browser Web Speech API used as the no-cost prototype; Malayalam
(`ml-IN`) support differs by browser, so one managed STT + TTS pipeline is
compared in a proof of concept on Malayalam, English and Manglish samples before
choosing. No raw audio retained. Text input always available.

## 6. Exit criteria

Phase 6: approved queries correct against DB fixtures; unauthorised tools rejected;
injection set (malicious notes, crafted names) causes no unconfirmed write.
Phase 7: blueprint §24 AI and voice checklist complete on target devices.

## Release steps: XS AI privacy fix (release candidate 860d374, on its own)

Release candidate: branch `fix/xs-ai-privacy`, commit
`860d37498a82df2ee969639ec3d403ab1882290c`. QA tests exactly this commit. It goes
live **first and alone**, before the three plans. XS AI stays switched on.

**What changes**
| Part | Files | How it goes live |
|---|---|---|
| Edge Function `xs-ai` (Supabase, project xs-gym) | `supabase/functions/xs-ai/agent.ts`, new `supabase/functions/_shared/xs-engine/privacy.ts` | Deploy only `index.ts`, with its import pinned to the commit (below). `agent.ts` and `privacy.ts` load from GitHub at that commit; `agent.ts` imports `../_shared/xs-engine/privacy.ts` relative to itself, so no other file is uploaded |
| Website | `src/features/members/MemberDetail.tsx` (`?edit=1` opens Edit member) | Merge to `main`: CI tests and publishes gym.xelorsoft.com |
| No database change | — | — |

**Steps (each needs Abhinand's OK)**
1. Save the live `index.ts` (version 31, pin `ac52638cd4bd77c1ced1fefcb0a24b51275af9b9`) as the rollback copy.
2. Deploy `xs-ai` with one file, `index.ts` = the repo's `supabase/functions/xs-ai/index.ts` at 860d374, with
   line 16 `import { … } from './agent.ts';` replaced by
   ```ts
   // Deployed build: agent.ts is pinned to repo commit 860d374 (same file as ./agent.ts).
   import { ApiError, runAgent, type AgentRequest, type LlmProvider } from 'https://raw.githubusercontent.com/abzops/xs-gym/860d37498a82df2ee969639ec3d403ab1882290c/supabase/functions/xs-ai/agent.ts';
   ```
   Keep `verify_jwt: true`. The function becomes version 32. If the pin is not changed, the live function keeps running the old code.
3. Check on the test gym (XS Fitness Studio): "who has dues?" works; "Rahul paid 1500 UPI" shows a card;
   "Change Rahul's birthday" opens the member and makes no AI call; function logs show no errors.
4. Merge `fix/xs-ai-privacy` into `main` (website: Edit member opens from XS AI). Until this is live,
   XS AI's link `members/<id>?edit=1` just opens the member page; nothing breaks, the owner taps Edit member.
   Before merging, rebase onto the current `main`; do not change the code under test.
5. Update this file's pin note and `claude/xs-gym-billing-audit.md`.

**Go back to version 31**
1. Deploy `xs-ai` again with the saved version 31 `index.ts` (pin `ac52638…`). Supabase makes it version 33 with the old code.
2. If the website was merged, revert that merge commit on `main`; CI publishes the old app. (Optional: `?edit=1` is harmless on its own.)
3. No database steps.

## Release step for later XS AI changes

The live `xs-ai` `index.ts` loads `agent.ts` from a pinned GitHub commit. Every
release must update that pin (full SHA) to the new commit; files imported by
`agent.ts` (such as `_shared/xs-engine/*`) load from the same commit. Otherwise the
live function keeps running the old code. After deploying, check the version and
send one test message to confirm the new behaviour.
