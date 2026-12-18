import { Compass, EllipsisVertical, Share, Smartphone, SquarePlus, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Sheet, useToast } from '../../components/ui';
import { bannerSnoozed, promptInstall, snoozeBanner, useInstallMode, type InstallMode } from '../../lib/install';
import './install.css';

const ICON = `${import.meta.env.BASE_URL}brand/icon-192.png`;

/** One button for every phone: installs at once where the browser allows it, otherwise shows the steps. */
function useInstallAction() {
  const mode = useInstallMode();
  const toast = useToast();
  const [steps, setSteps] = useState<InstallMode | null>(null);
  const start = async () => {
    if (mode === 'prompt') {
      if (await promptInstall()) toast('XS Gym is on your home screen');
      return;
    }
    setSteps(mode);
  };
  const sheet = steps && <InstallSteps mode={steps} onClose={() => setSteps(null)} />;
  return { mode, start, sheet };
}

/** Home screen card for staff on a phone who have not added the app yet. */
export function InstallBanner() {
  const { mode, start, sheet } = useInstallAction();
  const [hidden, setHidden] = useState(bannerSnoozed);
  if (hidden || mode === 'installed' || mode === 'none') return sheet || null;
  return (
    <>
      <section className="install-banner" aria-label="Add XS Gym to your home screen">
        <span className="ib-icon" aria-hidden><img src={ICON} alt="" width={44} height={44} /></span>
        <span className="ib-text">
          <strong>Add XS Gym to your home screen</strong>
          <span>Open it in one tap, full screen, like any app.</span>
        </span>
        <span className="ib-actions">
          <button type="button" className="btn primary" onClick={start}>Add to Home Screen</button>
          <button type="button" className="btn ghost ib-later" onClick={() => { snoozeBanner(); setHidden(true); }}>Not now</button>
        </span>
        <button type="button" className="ib-close" aria-label="Not now" onClick={() => { snoozeBanner(); setHidden(true); }}><X size={18} /></button>
      </section>
      {sheet}
    </>
  );
}

/** Settings entry, always there until the app is installed. */
export function InstallSection() {
  const { mode, start, sheet } = useInstallAction();
  if (mode === 'installed' || mode === 'none') return sheet || null;
  return (
    <section className="card appearance-row">
      <span className="stack" style={{ gap: 2 }}>
        <h2>Home screen app</h2>
        <span className="muted small">Add XS Gym to this phone’s home screen.</span>
      </span>
      <button type="button" className="btn" onClick={start}><Smartphone size={18} aria-hidden /> Add to Home Screen</button>
      {sheet}
    </section>
  );
}

function Step({ n, icon, children }: { n: number; icon: ReactNode; children: ReactNode }) {
  return (
    <li className="install-step">
      <span className="is-n" aria-hidden>{n}</span>
      <span className="is-text">{children}</span>
      <span className="is-icon" aria-hidden>{icon}</span>
    </li>
  );
}

export function InstallSteps({ mode, onClose }: { mode: InstallMode; onClose: () => void }) {
  if (mode === 'in-app') {
    return (
      <Sheet title="Open in your browser first" onClose={onClose}>
        <div className="stack lg">
          <p className="muted">This page is open inside another app (like WhatsApp or Instagram), which can’t add it to the home screen.</p>
          <ol className="install-steps">
            <Step n={1} icon={<EllipsisVertical size={22} />}>Tap the <b>⋮</b> or <b>•••</b> menu at the top of this screen</Step>
            <Step n={2} icon={<Compass size={22} />}>Choose <b>Open in Chrome</b> or <b>Open in Safari</b> (or “Open in browser”)</Step>
            <Step n={3} icon={<SquarePlus size={22} />}>Sign in there and tap <b>Add to Home Screen</b> again</Step>
          </ol>
          <button type="button" className="btn primary" onClick={onClose}>Got it</button>
        </div>
      </Sheet>
    );
  }
  if (mode === 'ios') {
    return (
      <Sheet title="Add to Home Screen" onClose={onClose}>
        <div className="stack lg">
          <ol className="install-steps">
            <Step n={1} icon={<Share size={22} />}>Tap the <b>Share</b> button <span className="muted">(square with an arrow, at the bottom or top of Safari)</span></Step>
            <Step n={2} icon={<SquarePlus size={22} />}>Scroll down and tap <b>Add to Home Screen</b></Step>
            <Step n={3} icon={<img src={ICON} alt="" width={26} height={26} />}>Tap <b>Add</b>. XS Gym appears on your home screen</Step>
          </ol>
          <p className="muted small">Don’t see it? Open this page in Safari, or tap “Edit Actions” at the bottom of the Share menu.</p>
          <button type="button" className="btn primary" onClick={onClose}>Got it</button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet title="Add to Home Screen" onClose={onClose}>
      <div className="stack lg">
        <ol className="install-steps">
          <Step n={1} icon={<EllipsisVertical size={22} />}>Tap the <b>⋮</b> menu at the top right of Chrome</Step>
          <Step n={2} icon={<SquarePlus size={22} />}>Tap <b>Add to Home screen</b> or <b>Install app</b></Step>
          <Step n={3} icon={<img src={ICON} alt="" width={26} height={26} />}>Tap <b>Install</b> (or <b>Add</b>). XS Gym appears on your home screen</Step>
        </ol>
        <p className="muted small">Samsung Internet: tap ☰ at the bottom, then “Add page to” → “Home screen”.</p>
        <button type="button" className="btn primary" onClick={onClose}>Got it</button>
      </div>
    </Sheet>
  );
}
