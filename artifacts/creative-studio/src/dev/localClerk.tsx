/**
 * LOCAL PREVIEW LOGIN — stand-in for "@clerk/react", "@clerk/react/internal" and "@clerk/themes".
 *
 * vite.config.ts swaps this in ONLY for `vite dev` with LOCAL_DEV_AUTH=1 and no REPL_ID.
 * The visitor is always signed in as one fixed local creator, matching the API's
 * local stand-in. Never part of a production build.
 */
import type { ReactNode } from 'react';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

const localUser = {
  id: 'local-dev-user',
  externalId: 'local-dev-user',
  firstName: 'Local',
  lastName: 'Creator',
  imageUrl: '',
  primaryEmailAddress: { emailAddress: 'creator@localhost' },
};

export function ClerkProvider({ children }: { children: ReactNode; [key: string]: unknown }) {
  return <>{children}</>;
}

// "Sign out" in local preview just flips this browser flag, so the landing page can be seen.
const SIGNED_OUT_KEY = 'localPreviewSignedOut';
function isSignedOut() {
  try { return window.localStorage.getItem(SIGNED_OUT_KEY) === '1'; } catch { return false; }
}
function setSignedOut(value: boolean) {
  try {
    if (value) window.localStorage.setItem(SIGNED_OUT_KEY, '1');
    else window.localStorage.removeItem(SIGNED_OUT_KEY);
  } catch { /* storage unavailable: stay signed in */ }
}

export function useUser() {
  return isSignedOut()
    ? { isLoaded: true, isSignedIn: false, user: null }
    : { isLoaded: true, isSignedIn: true, user: localUser };
}

export function useClerk() {
  return {
    addListener(listener: (event: { user: typeof localUser | null }) => void) {
      listener({ user: isSignedOut() ? null : localUser });
      return () => {};
    },
    async signOut(options?: { redirectUrl?: string }) {
      setSignedOut(true);
      window.location.assign(options?.redirectUrl ?? (basePath || '/'));
    },
  };
}

function LocalAuthNotice() {
  return <div className="entry-card" data-testid="local-preview-login">
    <p className="eyebrow">Local preview login</p>
    <h1 className="entry-title">Sign in as the local creator</h1>
    <p className="entry-lead">Clerk is switched off on this PC (LOCAL_DEV_AUTH=1), so there is no password. Real sign-in returns when you add your Clerk keys.</p>
    <div className="entry-actions">
      <button type="button" className="btn btn-primary entry-btn" onClick={() => {
        setSignedOut(false);
        window.location.assign(`${basePath}/studio`);
      }}>Continue to the studio</button>
    </div>
  </div>;
}
export const SignIn = (_props: Record<string, unknown>) => <LocalAuthNotice />;
export const SignUp = (_props: Record<string, unknown>) => <LocalAuthNotice />;

// "@clerk/react/internal"
export function publishableKeyFromHost(_host: string, key?: string) {
  return key || 'pk_local_preview';
}

// "@clerk/themes"
export const shadcn = {};

console.warn('[local preview login] Clerk is replaced by a fixed local creator. For local development only.');
