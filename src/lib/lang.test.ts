// One app language (Abhinand, 24 Dec): English unless someone chose Malayalam.
import { beforeEach, describe, expect, it } from 'vitest';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
};
const { DEFAULT_LANG, getLang } = await import('./lang');

describe('app language', () => {
  beforeEach(() => store.clear());
  it('starts in English when nobody chose', () => { expect(DEFAULT_LANG).toBe('en'); expect(getLang()).toBe('en'); });
  it('a choice in the app wins', () => { store.set('xs-lang', 'ml'); store.set('xs-ai-lang', 'en'); expect(getLang()).toBe('ml'); });
  it('English chosen earlier in XS AI is kept', () => { store.set('xs-ai-lang', 'en'); expect(getLang()).toBe('en'); });
  it("XS AI's old automatic Malayalam is not taken as a choice", () => { store.set('xs-ai-lang', 'ml'); expect(getLang()).toBe('en'); });
});
