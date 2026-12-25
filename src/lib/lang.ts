// The app's one language setting (Abhinand, 24 Dec): English unless someone chose Malayalam.
// Settings → Language, the switch in the plan-end popup, the Subscription page and XS AI all
// change this same setting. Screens not yet translated stay in English.
import { useCallback, useEffect, useState } from 'react';

export type Lang = 'en' | 'ml';

/** Starting language when nobody chose one. This is the only place to change it. */
export const DEFAULT_LANG: Lang = 'en';

const KEY = 'xs-lang';            // same name XS Salon uses
const AI_KEY = 'xs-ai-lang';      // the choice XS AI saved on this phone
const EVENT = 'xs-lang-change';

const read = (k: string): Lang | null => { try { const v = localStorage.getItem(k); return v === 'en' || v === 'ml' ? v : null; } catch { return null; } };

/**
 * A saved choice wins. XS AI used to save 'ml' by itself (its old default), so only an 'en' saved
 * there is known to be a real choice; a saved 'ml' there may be the old default and is not used.
 */
export function getLang(): Lang { return read(KEY) ?? (read(AI_KEY) === 'en' ? 'en' : null) ?? DEFAULT_LANG; }

/** The page says its language (screen readers, and the Malayalam text sizes in app.css). */
function markPage(l: Lang) { if (typeof document !== 'undefined') document.documentElement.lang = l === 'ml' ? 'ml' : 'en'; }
markPage(getLang());

export function setLang(l: Lang) {
  try { localStorage.setItem(KEY, l); } catch { /* storage blocked */ }
  markPage(l);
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
