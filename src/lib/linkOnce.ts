import { useEffect } from 'react';
import { useSearchParams } from 'react-router';

/**
 * A link can ask a page to open a form (`?new=1`, `?sell=1`, `?edit=1`). It is used once and then leaves the
 * address, before the form opens: with it still there, Back would open a closed or finished form again, and
 * a plan could be sold twice (QA, 25 Dec). While this returns true, the page must not show the form yet.
 */
export function useLinkOnce<K extends string>(names: readonly K[], open: (name: K) => void): boolean {
  const [params, setParams] = useSearchParams();
  const linked = names.find((n) => params.get(n) === '1');
  useEffect(() => {
    if (!linked) return;
    open(linked);
    setParams((p) => { for (const n of names) p.delete(n); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked]);
  return !!linked;
}
