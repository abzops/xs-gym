// XS AI model calls — shared by XS Gym, XS Arena and XS Salon.
//
// Sends one chat request to the first AI company that answers. A slow one is
// overtaken by the next; a failed one is skipped. Every request body goes
// through the privacy filter here, so no app can forget it.
import { maskBody } from './privacy.ts';

type Json = Record<string, unknown>;

export type LlmProvider = {
  name: string; baseUrl: string; apiKey: string; model: string;
  group?: string; // shared key and quota across candidates
  headers?: Record<string, string>;
};

/** An error whose message may be shown to the person. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

// Retry only LLM inference; database tools already run are never repeated.
export async function requestLlmWithFailover(
  providers: LlmProvider[], convo: Json[], llmTools: Json[], fetcher: typeof fetch,
  timing: { hedgeMs?: number; perMs?: number; totalMs?: number } = {},
): Promise<Json> {
  if (!providers.length) throw new ApiError('XS AI is not set up yet. Add an AI key (Sarvam, Groq or Gemini) in Supabase Edge Function secrets.', 503);
  const HEDGE_MS = timing.hedgeMs ?? 2_500; // start a backup provider after this
  const PER_MS = timing.perMs ?? 15_000;
  const TOTAL_MS = timing.totalMs ?? 25_000;
  const deadline = Date.now() + TOTAL_MS;
  const failures: string[] = [];
  const blocked = new Set<string>();
  const tried = new Set<number>();
  const live = new Map<number, { ctl: AbortController; group: string }>();
  const groupOf = (p: LlmProvider, i: number) => p.group ?? `#${i}`;

  const attempt = async (p: LlmProvider, i: number, signal: AbortSignal): Promise<Json> => {
    let response: Response;
    try {
      response = await fetcher(`${p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${p.apiKey}`, 'content-type': 'application/json', ...(p.headers ?? {}) },
        // Last safety net: nothing that looks like a phone number or email leaves for an AI provider.
        body: maskBody({ model: p.model, messages: convo, tools: llmTools, tool_choice: 'auto', temperature: 0.1, max_tokens: 800 }),
        signal,
      });
    } catch {
      blocked.add(groupOf(p, i));
      throw signal.aborted ? 'timeout' : 'network error';
    }
    if (!response.ok) {
      const hints: Record<number, string> = { 401: 'invalid key', 402: 'no API credits', 403: 'key lacks model access', 404: 'model not found', 410: 'model retired', 429: 'rate limit' };
      if ([401, 402, 403].includes(response.status)) blocked.add(groupOf(p, i));
      const detail = (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160);
      throw `${response.status}${hints[response.status] ? ` ${hints[response.status]}` : ''}${detail ? `: ${detail}` : ''}`;
    }
    const payload = await response.json().catch(() => null) as { choices?: { message?: Json }[] } | null;
    const msg = payload?.choices?.[0]?.message;
    const calls = msg?.tool_calls;
    const hasCalls = Array.isArray(calls) && calls.length > 0 && calls.every((call) =>
      !!call && typeof call === 'object' && typeof call.id === 'string' &&
      typeof call.function?.name === 'string' && typeof call.function?.arguments === 'string');
    const malformed = calls !== undefined && calls !== null && (!Array.isArray(calls) || (calls.length > 0 && !hasCalls));
    if (!msg || malformed || (!hasCalls && !(typeof msg.content === 'string' && msg.content.trim()))) throw 'invalid response';
    return msg;
  };

  return await new Promise<Json>((resolve, reject) => {
    let settled = false;
    let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (ok: Json | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(hedgeTimer); clearTimeout(totalTimer);
      for (const { ctl } of live.values()) ctl.abort();
      if (ok) return resolve(ok);
      console.error(`XS AI: no provider completed the request: ${failures.join(' → ')}`);
      reject(new ApiError('XS AI can\'t reach its AI service right now. Please try again in a minute.', 503));
    };
    const totalTimer = setTimeout(() => { failures.push('overall time limit'); finish(null); }, TOTAL_MS);
    const launch = (hedge: boolean) => {
      if (settled) return;
      clearTimeout(hedgeTimer);
      const running = new Set([...live.values()].map((x) => x.group));
      const i = providers.findIndex((p, k) => !tried.has(k) && !blocked.has(groupOf(p, k)) && !(hedge && running.has(groupOf(p, k))));
      const left = deadline - Date.now();
      if (i < 0 || left < 2_000) { if (live.size === 0) finish(null); return; }
      tried.add(i);
      const p = providers[i];
      const ctl = new AbortController();
      live.set(i, { ctl, group: groupOf(p, i) });
      const timer = setTimeout(() => ctl.abort(), Math.min(PER_MS, left));
      hedgeTimer = setTimeout(() => launch(true), HEDGE_MS);
      const started = Date.now();
      attempt(p, i, ctl.signal)
        .then((msg) => { console.log('XS AI provider', p.name, Date.now() - started, 'ms'); finish(msg); })
        .catch((reason) => {
          if (settled) return;
          failures.push(`${p.name} (${reason})`);
          console.warn('XS AI provider failed', p.name, reason);
          live.delete(i);
          launch(false);
        })
        .finally(() => { clearTimeout(timer); live.delete(i); });
    };
    launch(false);
  });
}
