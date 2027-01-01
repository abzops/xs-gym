import {
  BarChart3, ClipboardList, CreditCard, Home, Inbox, LogOut, Menu, ReceiptIndianRupee, Settings, Users, Wallet,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { AppearanceButton, AppearanceControl } from '../components/Appearance';
import { Logo, Notice, Sheet } from '../components/ui';
import { todayInGym } from '../lib/dates';
import { isComplimentary, loadPricing } from '../lib/billingApi';
import { useLang } from '../lib/lang';
import { XS_AI_OPEN } from '../features/ai/openEvent';
import { noticePrice, biggerGym } from '../features/billing/noticePrice';
import { ViewOnlyGuard } from '../features/billing/ViewOnly';
import { setTransition } from '../lib/motion';
import { pageModules, prefetchSection } from '../lib/sections';
import { supabase } from '../lib/supabase';
import { ROLE_LABEL } from '../lib/types';
import { XsOrb } from '../components/xs-ai/Orb';
import { useGym } from './gym';
import { EndNoticeBanner, EndNoticePopup } from '../components/end-notice/EndNotice';
import { bannerWords, popupWords } from '../features/billing/endNoticeWords';
import { ProfileButton } from '../features/settings/Profile';
import { subWords } from '../features/billing/subscriptionWords';
import { daysLeftTo, endDay } from '../features/billing/periodDates';

const XsAiPanel = lazy(() => import('../features/ai/XsAi').then((m) => ({ default: m.XsAiPanel })));

type NavItem = { to: string; label: string; icon: ComponentType<{ size?: number; strokeWidth?: number }>; perm: string };

const NAV: NavItem[] = [
  { to: '', label: 'Home', icon: Home, perm: 'reports.operational' },
  { to: 'members', label: 'Members', icon: Users, perm: 'members.read' },
  { to: 'payments', label: 'Payments', icon: Wallet, perm: 'payments.read' },
  { to: 'analytics', label: 'Analytics', icon: BarChart3, perm: 'reports.financial' },
  { to: 'enquiries', label: 'Enquiries', icon: Inbox, perm: 'members.read' },
  { to: 'plans', label: 'Plans', icon: ClipboardList, perm: 'plans.read' },
  { to: 'expenses', label: 'Expenses', icon: ReceiptIndianRupee, perm: 'expenses.read' },
  { to: 'settings', label: 'Settings', icon: Settings, perm: 'staff.read' },
  { to: 'billing', label: 'Subscription', icon: CreditCard, perm: 'billing.manage' },
];

// Transparent badge: black on light backgrounds, white on dark (brand rule).
const mark = `${import.meta.env.BASE_URL}brand/badge-black.svg`;
const markOnDark = `${import.meta.env.BASE_URL}brand/badge-white.svg`;

export function Shell() {
  const { gym, role, can, canWrite, subscription, entitlements: ent, has } = useGym();
  const [more, setMore] = useState(false);
  const [ai, setAi] = useState(false);
  function openAi() {
    // React Router may still be displaying a view-transition snapshot from
    // the last route. It lives in the top layer and can swallow the first mic
    // touch even though the real XS AI sheet is already rendered beneath.
    // Finish only those decorative pseudo-element animations, not the app's
    // actual content or all ongoing animations.
    for (const animation of document.getAnimations()) {
      const effect = animation.effect as KeyframeEffect | null;
      if (!effect?.pseudoElement?.startsWith('::view-transition')) continue;
      try { animation.finish(); } catch { animation.cancel(); }
    }
    setMore(false);
    // Allow the transition top-layer to be cleared before showing the sheet.
    requestAnimationFrame(() => setAi(true));
  }
  const location = useLocation();
  const items = NAV.filter((n) => can(n.perm));
  // XS AI is the middle tab (spec section 2): Home, Members, XS AI, Payments, More; Analytics moves to More.
  // Without XS AI in the plan it is hidden, and the next allowed item takes its place (no gap).
  const aiOn = has('xs_ai');
  const primary = aiOn ? items.filter((n) => n.to !== 'analytics').slice(0, 3) : items.slice(0, 4);
  const overflow = items.filter((n) => !primary.includes(n));
  const base = `/g/${gym.slug}`;
  const link = (n: NavItem) => (n.to ? `${base}/${n.to}` : base);
  const onOverflowRoute = overflow.some((n) => location.pathname.startsWith(link(n)));
  const notice = ent?.end_notice ?? null;
  const navigate = useNavigate();
  const [lang, setLang] = useLang();
  const onBilling = location.pathname === `${base}/billing`;
  // The popup's price comes from the pricing data (owner only); left out if it does not load.
  const pricing = useQuery({ queryKey: ['public-pricing'], queryFn: loadPricing, staleTime: 5 * 60_000,
    enabled: !!notice && can('billing.manage') && (notice.stage === 'pay_by' || notice.stage === 'last_day') });
  const trialEnds = ent ? (ent.effective_state === 'TRIALING' && (!notice || notice.stage === 'ending') ? ent.trial_ends_at : null)
    : subscription?.status === 'trial' ? subscription.trial_ends_at : null;
  // Server date when it sends one, so a wrong phone clock does not change the count.
  const trialDays = trialEnds ? daysLeftTo(trialEnds, ent?.today_ist ?? todayInGym(gym.timezone)) : null;   // same count as the Subscription page
  const sw = subWords(lang);
  const billingLink = can('billing.manage') ? <> <NavLink to={`${base}/billing`}><b>{canWrite ? sw.seePlans : sw.renewNow}</b></NavLink></> : null;
  const day = (iso: string | null | undefined) => (iso ? endDay(iso, lang) : '');   // these banner dates are all ends
  // The Subscription page's own card says the same, and its Pay would point at itself.
  const banner = notice && onBilling ? null
    : notice
    ? <EndNoticeBanner words={bannerWords(notice, can('billing.manage') ? `${base}/billing` : null, lang, biggerGym(ent, pricing.data)?.contact)} />
    : !canWrite
    ? <Notice tone="warn">{sw.bannerEnded}{can('billing.manage') ? billingLink : sw.bannerAskOwner}</Notice>
    : ent && !isComplimentary(ent) && (ent.effective_state === 'PAST_DUE' || ent.effective_state === 'GRACE_PERIOD')
      ? <Notice tone="warn">{sw.bannerPastDue(day(ent.current_period_end), day(ent.grace_ends_at))}{billingLink}</Notice>
      : ent && ent.effective_state === 'TRIALING' && trialDays !== null && trialDays <= 7 && can('billing.manage')
        ? <Notice tone="info">{sw.bannerTrial(trialDays)}{billingLink}</Notice>
        : null;
  const tab = () => setTransition('tab');

  // Make every section open instantly: once the app is idle, fetch the code and
  // first data of each section this role can open; repeat on touch/hover.
  const qc = useQueryClient();
  const warm = (n: NavItem) => { void prefetchSection(qc, gym, n.to, has); };
  useEffect(() => {
    let cancelled = false;
    const idle = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 2500 }) : setTimeout(fn, 900));
    idle(async () => {
      for (const load of Object.values(pageModules)) { if (cancelled) return; await load().catch(() => {}); }
      for (const n of items) { if (cancelled) return; await prefetchSection(qc, gym, n.to, has)?.catch(() => {}); }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gym.id]);
  const warmProps = (n: NavItem) => ({ onPointerEnter: () => warm(n), onPointerDown: () => warm(n), onFocus: () => warm(n) });

  // Liquid Glass tab bar: an indicator glides to the active tab.
  const tabbar = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const active = tabbar.current?.querySelector<HTMLElement>('a.active, button.active');
      const ind = indicator.current;
      if (!ind) return;
      if (!active) { ind.style.opacity = '0'; return; }
      ind.style.opacity = '1';
      ind.style.width = `${active.offsetWidth}px`;
      ind.style.transform = `translateX(${active.offsetLeft}px)`;
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [location.pathname, more]);

  // XS AI's places (spec section 2). A tap opens the present chat sheet.
  const warmAi = () => void import('../features/ai/XsAi');
  const aiSide = (
    <button type="button" className={`xsai-nav${ai ? ' active' : ''}`} onClick={openAi} title="XS AI" onPointerEnter={warmAi} onFocus={warmAi}>
      <XsOrb size={22} /> <span className="xsai-label">XS AI</span>
    </button>
  );
  const aiTab = (
    <button type="button" className={`xsai-tab${ai ? ' active' : ''}`} onClick={openAi} onPointerDown={warmAi} aria-haspopup="dialog">
      <XsOrb size={24} /> <span>XS AI</span>
    </button>
  );
  // The Home row ("Ask XS AI", phone only) asks the shell to open the same sheet.
  useEffect(() => {
    const open = () => { if (aiOn) openAi(); };
    window.addEventListener(XS_AI_OPEN, open);
    return () => window.removeEventListener(XS_AI_OPEN, open);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiOn]);

  return (
    <div className="shell">
      {/* Laptop and tablet landscape: full sidebar. Tablet portrait: icon rail. */}
      <nav className="sidebar" aria-label="Main">
        <Logo onDark width={148} className="logo full" />
        <img className="rail-mark" src={markOnDark} alt="Xelorsoft" width={36} height={36} />
        <div className="gym-block">
          <strong>{gym.name}</strong>
          <span>{ROLE_LABEL[role]}</span>
          {trialDays !== null && <span>Trial ends {trialDays <= 0 ? 'today' : trialDays === 1 ? 'tomorrow' : `in ${trialDays} days`}</span>}
        </div>
        {items.map((n, i) => (
          <Fragment key={n.label}>
            {/* XS AI: third item of the side menu (spec section 2). The menu never scrolls away or lies over the page. */}
            {aiOn && i === 2 && aiSide}
            <NavLink to={link(n)} end={!n.to} onClick={tab} title={n.label} {...warmProps(n)}>
              <n.icon size={20} strokeWidth={1.9} /> <span className="nav-label">{n.label}</span>
            </NavLink>
          </Fragment>
        ))}
        {aiOn && items.length < 3 && aiSide}
        <div className="grow" />
        <ProfileButton placement="side" />
        <AppearanceButton className="signout" />
        <button className="signout" onClick={() => supabase.auth.signOut()} title="Sign out">
          <LogOut size={20} strokeWidth={1.9} /> <span className="nav-label">Sign out</span>
        </button>
      </nav>

      <div className="content">
        <header className="topbar">
          <img className="brand-mark only-light" src={mark} alt="" width={26} height={26} />
          <img className="brand-mark only-dark" src={markOnDark} alt="" width={26} height={26} />
          <span className="gym">{gym.name}</span>
          <ProfileButton placement="phone" />
        </header>
        <main className="main">
          {banner && <div style={{ marginBottom: 20 }}>{banner}</div>}
          <Outlet />
        </main>
      </div>

      {/* Phone: iOS-style tab bar */}
      <nav className="tabbar" aria-label="Main" ref={tabbar}>
        <span className="tab-indicator" ref={indicator} aria-hidden />
        {primary.map((n, i) => (
          <Fragment key={n.label}>
            {aiOn && i === 2 && aiTab}
            <NavLink to={link(n)} end={!n.to} onClick={tab} {...warmProps(n)}>
              <n.icon size={23} strokeWidth={1.8} /> <span>{n.label}</span>
            </NavLink>
          </Fragment>
        ))}
        {aiOn && primary.length < 3 && aiTab}
        <button onClick={() => setMore(true)} onPointerDown={() => overflow.forEach(warm)} className={onOverflowRoute || more ? 'active' : ''} aria-haspopup="dialog">
          <Menu size={23} strokeWidth={1.8} /> <span>More</span>
        </button>
      </nav>

      {ai && <Suspense fallback={null}><XsAiPanel onClose={() => setAi(false)} /></Suspense>}

      <ViewOnlyGuard viewOnly={!!ent && !canWrite} isOwner={can('billing.manage')} base={base} />
      {notice && (
        <EndNoticePopup
          // Never on the Subscription page: it has the same facts, and on the page back from Razorpay
          // the popup would cover "don't pay again" with a Pay button (QA 7).
          show={(notice.stage === 'pay_by' || notice.stage === 'last_day') && !onBilling} seenKey={`xs-end-notice:${gym.id}`} day={ent?.today_ist}
          words={popupWords(notice, can('billing.manage'), noticePrice(ent, pricing.data))} lang={lang} onLang={setLang}
          onPrimary={() => { const big = biggerGym(ent, pricing.data);
            if (big && can('billing.manage')) window.location.href = `mailto:${big.contact}`; else navigate(`${base}/billing`); }} />
      )}

      {more && (
        <Sheet title="More" onClose={() => setMore(false)}>
          <div className="appearance-row">
            <span>Appearance</span>
            <AppearanceControl />
          </div>
          <ul className="list grouped">
            {overflow.map((n) => (
              <li key={n.label}>
                <NavLink className="item" to={link(n)} onClick={() => { tab(); setMore(false); }} {...warmProps(n)}>
                  <n.icon size={20} /> <span className="main-col"><span className="title">{n.label}</span></span>
                </NavLink>
              </li>
            ))}
            <li>
              <button className="item" onClick={() => supabase.auth.signOut()}>
                <LogOut size={20} /> <span className="main-col"><span className="title">Sign out</span></span>
              </button>
            </li>
          </ul>
        </Sheet>
      )}
    </div>
  );
}
