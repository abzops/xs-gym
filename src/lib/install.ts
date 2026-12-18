/**
 * "Add to Home Screen" support.
 *
 * Chrome, Edge and Samsung Internet on Android (and Chrome/Edge on a computer)
 * fire `beforeinstallprompt`: we keep that event and show the browser's own
 * install dialog when the user taps our button — one tap, then "Install".
 * iPhone/iPad never fire it, so there we show the three Share-menu steps.
 * Inside WhatsApp/Instagram/Facebook's own browser nothing can be installed,
 * so we ask the user to open the page in Chrome or Safari first.
 */
import { useSyncExternalStore } from 'react';

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

export type InstallMode =
  | 'installed'   // already running from the home screen
  | 'prompt'      // the browser's install dialog is ready (one tap)
  | 'ios'         // iPhone / iPad: Share → Add to Home Screen
  | 'in-app'      // inside another app's browser: open in Chrome/Safari first
  | 'android'     // Android without a ready dialog: browser menu → Install app / Add to Home screen
  | 'none';       // computer without install support: hide the button

let deferred: PromptEvent | null = null;
let installedNow = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function isStandalone(): boolean {
  if (installedNow) return true;
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.matchMedia?.('(display-mode: fullscreen)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function detectPlatform(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints ?? 0) {
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1);
  const android = /Android/i.test(ua);
  const inApp = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|; wv\)/i.test(ua);
  return { ios, android, inApp, mobile: ios || android };
}

export function installMode(): InstallMode {
  if (isStandalone()) return 'installed';
  const p = detectPlatform();
  if (p.inApp) return 'in-app';
  if (deferred) return 'prompt';
  if (p.ios) return 'ios';
  if (p.android) return 'android';
  return 'none';
}

/** Call once, as early as possible: the event fires soon after the page loads. */
export function listenForInstall() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep the browser's mini-bar away; our button opens the dialog
    deferred = e as PromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => { deferred = null; installedNow = true; emit(); });
}

/** Opens the browser's install dialog. Resolves true when the user accepts. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null; // a prompt event can be used only once
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') installedNow = true;
  emit();
  return outcome === 'accepted';
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  const mq = window.matchMedia?.('(display-mode: standalone)');
  mq?.addEventListener?.('change', l);
  return () => { listeners.delete(l); mq?.removeEventListener?.('change', l); };
};

export function useInstallMode(): InstallMode {
  return useSyncExternalStore(subscribe, installMode, () => 'none');
}

// "Not now" on the Home banner hides it for two weeks (the Settings entry stays).
const SNOOZE_KEY = 'xs-install-snoozed-until';
export function bannerSnoozed(now = Date.now()): boolean {
  try { return Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > now; } catch { return false; }
}
export function snoozeBanner(days = 14, now = Date.now()) {
  try { localStorage.setItem(SNOOZE_KEY, String(now + days * 864e5)); } catch { /* private mode: banner just comes back */ }
}
