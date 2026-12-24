// View only (plan ended, extra days over): the write buttons stay in place but grey, and a tap
// opens one small sheet instead of a form (UX review fixes 15 and 16). The server rule is the real
// lock; this is only for clarity. Buttons that change data carry `data-write`.
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Sheet } from '../../components/ui';
import { useLang } from '../../lib/lang';
import { billingWords } from './billingWords';
import { VIEW_ONLY_EVENT } from './viewOnlyEvent';
import './view-only.css';


export function ViewOnlyGuard({ viewOnly, isOwner, base }: { viewOnly: boolean; isOwner: boolean; base: string }) {
  const [open, setOpen] = useState(false);
  const [lang] = useLang();
  const w = billingWords(lang);
  const navigate = useNavigate();
  const location = useLocation();

  // Grey look for every write button while view only.
  useEffect(() => {
    document.body.classList.toggle('view-only', viewOnly);
    return () => document.body.classList.remove('view-only');
  }, [viewOnly]);

  // A tap on a write button opens the sheet, never the form.
  useEffect(() => {
    if (!viewOnly) return;
    const onClick = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target.closest('[data-write]') : null;
      if (!t) return;
      e.preventDefault(); e.stopPropagation();
      setOpen(true);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [viewOnly]);

  // The server refused a save: same sheet (fix 16).
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(VIEW_ONLY_EVENT, on);
    return () => window.removeEventListener(VIEW_ONLY_EVENT, on);
  }, []);

  // A form opened directly (bookmark, back button): show the list with the sheet instead.
  useEffect(() => {
    if (!viewOnly) return;
    const p = location.pathname, q = new URLSearchParams(location.search);
    if (p === `${base}/members/new`) { navigate(`${base}/members`, { replace: true }); setOpen(true); }
    else if (p === `${base}/expenses` && q.get('new') === '1') { navigate(`${base}/expenses`, { replace: true }); setOpen(true); }
  }, [viewOnly, location.pathname, location.search, base, navigate]);

  if (!open) return null;
  return (
    <Sheet title={w.viewOnlyTitle} onClose={() => setOpen(false)} closeLabel={lang === 'ml' ? 'അടയ്ക്കൂ' : 'Close'}>
      <div className="stack view-only-sheet" lang={lang} data-testid="view-only-sheet">
        <p>{isOwner ? w.viewOnlyOwner : w.viewOnlyStaff}</p>
        <div className="view-only-actions">
          {isOwner ? (
            <>
              <button type="button" className="btn primary" onClick={() => { setOpen(false); navigate(`${base}/billing`); }}>{w.payBtn}</button>
              <button type="button" className="btn" onClick={() => setOpen(false)}>{w.later}</button>
            </>
          ) : <button type="button" className="btn primary" onClick={() => setOpen(false)}>{w.ok}</button>}
        </div>
      </div>
    </Sheet>
  );
}
