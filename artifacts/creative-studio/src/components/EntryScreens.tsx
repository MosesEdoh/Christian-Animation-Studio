import type { ReactNode } from 'react';
import { Link } from 'wouter';
import {
  AlertTriangle,
  Camera,
  Clapperboard,
  Film,
  LoaderCircle,
  PenLine,
  ShieldCheck,
} from 'lucide-react';

/**
 * Entry screens: everything a creator sees before the studio opens
 * (landing, sign-in frame, loading, trust-this-browser, access problems)
 * plus the slim trusted-device bar. Styled by the `.entry-*` rules in index.css.
 */

const ROOMS = [
  { icon: PenLine, label: '01 · Story department', title: 'Script Studio', text: 'Write scenes in plain language with an AI co-writer and an audience safety check.' },
  { icon: Clapperboard, label: "02 · Director's desk", title: 'Directing', text: 'Give each moment a point of view with director notes and emotional beats.' },
  { icon: Camera, label: '03 · Picture department', title: 'Cinematography', text: 'Shape shots and storyboard cards a young eye can follow.' },
  { icon: Film, label: '04 · Animation desk', title: 'Animation', text: 'Turn the sketch into motion, queue clips, and export whole episodes.' },
];

function BrandLockup() {
  return <div className="entry-brand">
    <span className="entry-brand-mark" aria-hidden="true">F&amp;F</span>
    <span>
      <span className="entry-brand-name">FRAME &amp; FAITH</span>
      <span className="entry-brand-kicker">Private animation room</span>
    </span>
  </div>;
}

/** Two-panel frame: dusk story panel on the left, the task on the right. */
export function EntryShell({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="entry-shell">
    <aside className="entry-aside">
      <BrandLockup />
      <div className="entry-aside-body">
        {aside ?? <>
          <p className="entry-aside-eyebrow">Season 01 · In production</p>
          <p className="entry-aside-quote">“Let your light shine before others.”</p>
          <p className="entry-aside-cite">Matthew 5:16</p>
        </>}
      </div>
      <p className="entry-aside-foot"><ShieldCheck size={14} aria-hidden="true" /> Private by design — verified email and trusted browser only.</p>
    </aside>
    <main className="entry-main">{children}</main>
  </div>;
}

/** Public landing page shown before sign-in. */
export function LandingPage() {
  return <EntryShell aside={<>
    <p className="entry-aside-eyebrow">Christian animated action · ages 5–17</p>
    <p className="entry-aside-quote">Make room for <span className="display-script">wonder.</span></p>
    <p className="entry-aside-cite">Brave stories, rooted in the Bible, told with care for young viewers.</p>
  </>}>
    <div className="entry-card entry-card-wide" data-testid="landing">
      <p className="eyebrow">Frame &amp; Faith Creative Studio</p>
      <h1 className="entry-title">Your private writers room and animation control room.</h1>
      <p className="entry-lead">
        Write, direct, storyboard and animate a Bible-grounded action series — with space for the honest
        questions children carry, and clear guidance toward a trusted, safe adult.
      </p>
      <div className="entry-actions">
        <Link className="btn btn-primary entry-btn" href="/sign-in" data-testid="login-btn">Sign in to the studio</Link>
        <Link className="btn btn-quiet entry-btn" href="/sign-up">Create account</Link>
      </div>
      <ul className="entry-rooms" aria-label="Studio rooms">
        {ROOMS.map(({ icon: Icon, label, title, text }) => <li key={title} className="entry-room">
          <span className="entry-room-icon" aria-hidden="true"><Icon size={16} /></span>
          <span>
            <span className="entry-room-label">{label}</span>
            <span className="entry-room-title">{title}</span>
            <span className="entry-room-text">{text}</span>
          </span>
        </li>)}
      </ul>
    </div>
  </EntryShell>;
}

/** Centered wait state used while sign-in or device status resolves. */
export function EntryLoading({ message }: { message: string }) {
  return <div className="entry-loading" role="status" aria-live="polite">
    <BrandLockup />
    <LoaderCircle className="entry-spin" size={22} aria-hidden="true" />
    <p>{message}</p>
  </div>;
}

/** A single-task card inside the entry frame (trust browser, access problems). */
export function EntryPanel({
  icon = 'shield', eyebrow, title, children, actions, error, testId,
}: {
  icon?: 'shield' | 'alert';
  eyebrow: string;
  title: string;
  children: ReactNode;
  actions: ReactNode;
  error?: string;
  testId?: string;
}) {
  const Icon = icon === 'alert' ? AlertTriangle : ShieldCheck;
  return <EntryShell>
    <div className="entry-card" data-testid={testId}>
      <span className={`entry-badge ${icon === 'alert' ? 'is-alert' : ''}`} aria-hidden="true"><Icon size={20} /></span>
      <p className="eyebrow">{eyebrow}</p>
      <h1 className="entry-title">{title}</h1>
      <div className="entry-lead">{children}</div>
      {error && <p className="entry-error" role="alert">{error}</p>}
      <div className="entry-actions">{actions}</div>
    </div>
  </EntryShell>;
}

/** Slim bar above the studio confirming this browser is trusted. */
export function TrustedDeviceBar({ label, onForget, forgetting }: { label: string; onForget: () => void; forgetting: boolean }) {
  return <div className="entry-device-bar" data-testid="trusted-device-banner">
    <span className="entry-device-label"><ShieldCheck size={14} aria-hidden="true" /> Trusted device · {label}</span>
    <button type="button" className="entry-device-forget" data-testid="button-forget-device" disabled={forgetting} onClick={onForget}>
      {forgetting ? 'Removing…' : 'Forget this browser'}
    </button>
  </div>;
}
