// The app's language for screens that have both English and Malayalam (plan-end popup,
// Subscription page, pay sheet). XS Gym has no app language setting yet.
import { useCallback, useEffect, useState } from 'react';

export type Lang = 'en' | 'ml';

/**
 * Starting language when nothing is saved. Malayalam, like XS AI (Abhinand to confirm).
 * This is the only place to change it.
 */
export const DEFAULT_LANG: Lang = 'ml';

const KEY = 'xs-lang';            // same name XS Salon uses
const AI_KEY = 'xs-ai-lang';      // the choice XS AI saved on this phone
const EVENT = 'xs-lang-change';

const read = (k: string): Lang | null => { try { const v = localStorage.getItem(k); return v === 'en' || v === 'ml' ? v : null; } catch { return null; } };

export function getLang(): Lang { return read(KEY) ?? read(AI_KEY) ?? DEFAULT_LANG; }

export function setLang(l: Lang) {
  try { localStorage.setItem(KEY, l); } catch { /* storage blocked */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: l }));
}

/** Current language; every screen using it switches together. */
export function useLang(): [Lang, (l: Lang) => void] {
  const [lang, set] = useState<Lang>(getLang);
  useEffect(() => {
    const on = () => set(getLang());
    window.addEventListener(EVENT, on);
    window.addEventListener('storage', on);
    return () => { window.removeEventListener(EVENT, on); window.removeEventListener('storage', on); };
  }, []);
  const change = useCallback((l: Lang) => { set(l); setLang(l); }, []);
  return [lang, change];
}
