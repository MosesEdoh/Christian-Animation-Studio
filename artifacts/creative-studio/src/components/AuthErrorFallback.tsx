import { useState } from 'react';
import { useClerk } from '@clerk/react';
import type { ErrorFallbackProps } from './error-boundary';
import { EntryPanel } from './EntryScreens';

const homeUrl = import.meta.env.BASE_URL.replace(/\/$/, '') || '/';

export function AuthErrorFallback({ error, resetError }: ErrorFallbackProps) {
  const { signOut } = useClerk();
  const [leaving, setLeaving] = useState(false);

  async function returnHome() {
    if (leaving) return;
    setLeaving(true);
    try {
      await signOut({ redirectUrl: homeUrl });
    } catch {
      window.location.assign(homeUrl);
    }
  }

  return (
    <EntryPanel
      icon="alert"
      eyebrow="Something went wrong"
      title="We hit a problem"
      actions={<>
        <button
          type="button"
          onClick={resetError}
          className="btn btn-primary entry-btn"
          data-testid="button-retry-app-error"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={() => void returnHome()}
          disabled={leaving}
          className="btn btn-quiet entry-btn"
          data-testid="button-sign-out-home-app-error"
        >
          {leaving ? 'Returning home…' : 'Sign out and return home'}
        </button>
      </>}
    >
      <p>Your work is saved. Try again, or sign out and return to the home page to restart sign-in.</p>
      {import.meta.env.DEV ? (
        <pre className="mt-4 overflow-x-auto rounded p-3 text-left text-xs" style={{ background: 'var(--canvas)', color: 'var(--ink)' }}>
          {error.message || String(error)}
        </pre>
      ) : null}
    </EntryPanel>
  );
}
