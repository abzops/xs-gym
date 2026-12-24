// Words of the screens in the app's one language (xs-lang): English, or Malayalam when chosen.
// English text is the key; src/lib/ml.ts holds the Malayalam. A missing key shows English, and
// tests/ui/one-language.mjs then fails, so every Malayalam screen has no English left in it.
// Values are put into "{name}" places after translating.
import { getLang } from './lang';
import { ML } from './ml';

export function tr(en: string, vars?: Record<string, string | number>): string {
  const s = getLang() === 'ml' ? (ML[en] ?? en) : en;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Singular or plural English key, one Malayalam form ("1 member" / "3 members"). */
export function trN(n: number, one: string, many: string, vars?: Record<string, string | number>): string {
  return tr(n === 1 ? one : many, { n: n.toLocaleString('en-IN'), ...vars });
}
