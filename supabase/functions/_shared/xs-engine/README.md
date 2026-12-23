# XS AI engine (shared by XS Gym, XS Arena, XS Salon)

Source app: **XS Gym** (`supabase/functions/_shared/xs-engine`). Command rules
and text helpers come from XS Arena's `src/features/ai/parse.ts`. Copy this
folder unchanged into the other apps; change it here first (XS Standard §4).

## How a message is answered
1. `said(text, lang)` normalises it: lower case, spoken numbers → digits,
   Manglish and Malayalam words for units and payment methods mapped.
2. The app's **rules** run in order. A rule returns
   - `{ kind: 'reply', reply }` — answered from the database, **no AI cost**, or
   - `{ kind: 'change', tool, args }` — one change the person asked for.
   A question (`?`, "who/how/what…", "എത്ര/ആര്…") is never turned into a change.
3. A change goes through the app's own `prepare` step → an **approval card**.
   Nothing changes until the person taps Approve. The AI path uses the same
   `prepare`, so cards look the same either way.
4. Only when no rule understands, `ai()` runs the AI model (Groq → Gemini →
   Sarvam failover in XS Gym's `xs-ai`). No AI key set: the help text is shown.
5. `count('rules' | 'ai')` adds one to that tenant's monthly usage.

## Privacy (default for every app)
Nothing personal goes to an outside AI company. `privacy.ts` (re-exported by `engine.ts`):
- **Allow-lists:** each read tool returns only the fields the AI needs (`pick`). Never phone, email,
  gender, birthday, address, emergency contact, payment reference or free-text notes. Asked for
  one, open the person's screen in the app instead.
- **`scrubResult`** on every tool result before it goes to the AI: drops those field names anywhere.
- **`hideContacts` / `restore`:** phones and emails the person types (history too) become
  `[phone 1]` / `[email 1]`; put them back in tool arguments and the reply on your server.
- **`maskBody(payload)`** builds the JSON sent to every AI provider (backup providers too), masking each string first.
- **Test:** copy `src/lib/xsAiPrivacy.test.ts` (XS Gym). It runs every read tool on rows full of
  marker values, captures every provider request and fails if one marker appears. Keep it in CI.
- **History:** drop earlier personal messages (birthday, address, emergency contact, gender…) and the reply after them before the AI call (`withoutPersonalHistory`). Free text can never be caught fully.
- **Personal messages:** `answer()` itself stops a message about birthday, address, emergency contact or gender
  (`isPersonalMessage`) before any rule or AI. Each app must give `personal`, which opens the person's screen.
- **Model calls:** use only `requestLlmWithFailover` (`model.ts`). It masks every request, so no app can forget it.

Rule answers never reach an AI at all.

## Files
| File | What it is |
|---|---|
| `text.ts` | `normalize`, `has`, `isQuestion`, `minutesIn`, `rupeesIn`, `methodIn`, `phoneIn`, `leftover` |
| `engine.ts` | `said`, `answer`, types `Rule`, `RuleOutcome`, `EngineDeps`, `Card`; re-exports the privacy filter |
| `privacy.ts` | `pick`, `scrubResult`, `hideContacts`, `restore`, `maskBody`, `PERSONAL_KEYS`, `isPersonalMessage`, `withoutPersonalHistory` |
| `model.ts` | `requestLlmWithFailover`, `LlmProvider`, `ApiError` |

## What each app brings
| | XS Gym (done) | XS Arena | XS Salon |
|---|---|---|---|
| Rules | `xs-ai/rules.ts`: dues, collection (today/month/expenses/profit), member count, expiring, payment, renew, add member, find member, greetings, help | from `parse.ts`: start, extend, pause, resume, stop, add snack, status, waiting, free, today's numbers, layout | book, bill, find client, today's sales |
| Tools (`prepare` + `exec`) | `xs-ai/agent.ts` WRITE_TOOLS | start/extend/stop/bill/add item | book, bill |
| Usage table | `xs_ai_usage` (gym_id) | same table shape, `centre_id` | same, `salon_id` |
| Monthly limit | none (count only) | Growth 300 commands, Pro unlimited | when built |

## Rules for rules
- A rule must be sure. If it is not, return `null` and let the AI decide.
- Never guess money, a person or a payment method: ask instead
  (`{ kind: 'reply', reply: 'Cash or UPI?' }`).
- Check permissions before reading money or member data.
- Write replies in the person's language (`s.lang`): English or Malayalam.
- Every rule needs a unit test with real phrases in both languages.
