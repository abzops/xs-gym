// Plan-end banner and popup. Shared and wordless: the app passes every word and date in.
// Copy this folder as it is into XS Salon or XS Arena; only the words file is per app.
import { CreditCard } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NavLink } from 'react-router';
import './end-notice.css';

export type BannerWords = { text: string; tone: 'info' | 'warn' | 'bad'; action?: { label: string; href: string }; hint?: string };
export type PopupSection = { lang: string; title: string; lines: ReactNode[] };
export type PopupWords = { sections: PopupSection[]; primary: string; secondary?: string };

/** Small banner in the page flow: it never covers the tab bar, XS AI or a save button. */
export function EndNoticeBanner({ words }: { words: BannerWords }) {
  return (
    <div className={`end-banner ${words.tone}`} role="status" data-testid="end-banner">
      <span className="end-banner-text">{words.text}</span>
      {words.action
        ? <NavLink className="end-banner-pay" to={words.action.href}><CreditCard size={16} aria-hidden /> {words.action.label}</NavLink>
        : words.hint && <span className="end-banner-hint">{words.hint}</span>}
    </div>
  );
}

const readSeen = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeSeen = (key: string, day: string) => { try { localStorage.setItem(key, day); } catch { /* private mode */ } };

// The last field someone typed in. React keeps a field's default in step with what is typed,
// so "changed from its default" can't be read from the page; this remembers it instead.
let lastTyped: WeakRef<Element> | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('input', (e) => { if (e.target instanceof Element) lastTyped = new WeakRef(e.target); }, true);
}
/** A sheet or dialog is open, someone is in a field, or a form has something typed in it. */
function busy(): boolean {
  if (document.querySelector('.overlay, [role="dialog"]:not(.end-dialog), [role="alertdialog"]:not(.end-dialog)')) return true;
  const a = document.activeElement;
  if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement) return true;
  // A sheet that just closed still has its history entry for a moment; wait until it is gone,
  // or its clean-up "Back" would close this popup.
  if ((window.history.state as { xsSheet?: boolean } | null)?.xsSheet) return true;
  const t = lastTyped?.deref();
  return !!(t && t.isConnected && (t as HTMLInputElement).value);
}

/**
 * Shows once per `day` (the server's India date) for `seenKey`, never over an open sheet or a
 * half-filled form. Closed with one tap, phone Back or Escape. `onPrimary` runs after it closes.
 */
export function EndNoticePopup({ show, seenKey, day, words, onPrimary }:
  { show: boolean; seenKey: string; day: string | null | undefined; words: PopupWords; onPrimary?: () => void }) {
  const [open, setOpen] = useState(false);
  const pushed = useRef(false);
  const primary = useRef(false);
  const due = show && !!day && readSeen(seenKey) !== day;

  useEffect(() => {
    if (!due || open) return;
    const tryOpen = () => {
      if (busy()) return false;
      writeSeen(seenKey, day!);
      setOpen(true);
      return true;
    };
    if (tryOpen()) return;
    const t = window.setInterval(() => { if (tryOpen()) window.clearInterval(t); }, 1000);
    return () => window.clearInterval(t);
  }, [due, open, seenKey, day]);

  // Callers pass a new onPrimary on every render; keep the latest in a ref so the history entry
  // below is pushed once per opening, not once per render.
  const onPrimaryRef = useRef(onPrimary);
  useEffect(() => { onPrimaryRef.current = onPrimary; }, [onPrimary]);
  const finish = useCallback(() => {
    pushed.current = false;
    setOpen(false);
    if (primary.current) { primary.current = false; onPrimaryRef.current?.(); }
  }, []);

  const close = useCallback((isPrimary = false) => {
    primary.current = isPrimary;
    const marked = !!(window.history.state as { xsEndNotice?: boolean } | null)?.xsEndNotice;
    if (pushed.current && marked) { window.history.back(); return; }   // popstate finishes
    finish();
  }, [finish]);

  useEffect(() => {
    if (!open) return;
    try { window.history.pushState({ ...(window.history.state ?? {}), xsSheet: undefined, xsEndNotice: true }, ''); pushed.current = true; } catch { /* ignore */ }
    const onPop = () => { if (!(window.history.state as { xsEndNotice?: boolean } | null)?.xsEndNotice) finish(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('popstate', onPop);
    document.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('popstate', onPop); document.removeEventListener('keydown', onKey); };
  }, [open, close, finish]);

  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) first.current?.focus({ preventScroll: true }); }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="end-overlay">
      <div className="end-backdrop" onClick={() => close()} aria-hidden />
      <div className="end-dialog" role="alertdialog" aria-modal="true" aria-labelledby="end-title-0">
        {words.sections.map((s, i) => (
          <section key={s.lang} lang={s.lang}>
            <h2 id={`end-title-${i}`}>{s.title}</h2>
            {s.lines.map((l, j) => <p key={j}>{l}</p>)}
          </section>
        ))}
        <div className="end-actions">
          <button ref={first} className="btn primary" onClick={() => close(!!words.secondary)}>{words.primary}</button>
          {words.secondary && <button className="btn" onClick={() => close()}>{words.secondary}</button>}
        </div>
      </div>
    </div>,
    document.body);
}
