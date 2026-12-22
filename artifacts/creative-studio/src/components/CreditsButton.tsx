import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Coins, X } from 'lucide-react';
import { getGetStudioCreditsQueryKey, useGetStudioCredits, type CreditSummary } from '@workspace/api-client-react';
import { ModalScrim, useDialogBehavior } from './Dialog';

/** Shows the creator's generation allowance, and their credits once charging is on. */
export function CreditsButton() {
  const [open, setOpen] = useState(false);
  const query = useGetStudioCredits({ query: { queryKey: getGetStudioCreditsQueryKey(), refetchInterval: 60_000 } });
  const summary = query?.data;
  if (!summary?.limits) return null;
  const left = Math.max(0, summary.limits.perDay - summary.usage.today);
  const label = summary.enabled ? `${summary.balance} credits` : `${left} clips left today`;
  return <>
    <button type="button" className="btn btn-quiet" data-testid="button-open-credits" aria-label={`Usage: ${label}`} onClick={() => { setOpen(true); void query.refetch(); }}>
      <Coins size={14} aria-hidden="true" /> <span className="hide-sm">{label}</span>
    </button>
    {open ? createPortal(<CreditsDialog summary={summary} onClose={() => setOpen(false)} />, document.body) : null}
  </>;
}

function CreditsDialog({ summary, onClose }: { summary: CreditSummary; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogBehavior(dialogRef, onClose, { initialFocus: 'dialog' });
  const { usage, limits } = summary;
  return <ModalScrim onClose={onClose}>
    <div ref={dialogRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-labelledby="credits-title" data-testid="modal-credits">
      <div className="modal-header">
        <h2 id="credits-title">{summary.enabled ? 'Credits and usage' : 'Usage'}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={15} /></button>
      </div>
      {summary.enabled ? <p className="credits-balance" data-testid="text-credit-balance"><strong>{summary.balance}</strong> credits available</p> : null}
      <dl className="credits-usage">
        <div><dt>Running now</dt><dd>{usage.active} of {limits.concurrent}</dd></div>
        <div><dt>Last 24 hours</dt><dd>{usage.today} of {limits.perDay}</dd></div>
        <div><dt>Last 30 days</dt><dd>{usage.month} of {limits.perMonth}</dd></div>
      </dl>
      {summary.enabled && summary.entries.length ? <>
        <h3 className="credits-heading">Recent activity</h3>
        <ul className="credits-entries">
          {summary.entries.map(entry => <li key={entry.id}>
            <span>{entry.note || entry.kind}<small>{new Date(entry.createdAt).toLocaleString()}</small></span>
            <strong>{entry.delta > 0 ? `+${entry.delta}` : entry.delta}</strong>
          </li>)}
        </ul>
      </> : null}
      {summary.enabled ? <p className="credits-note">Credits are returned if a clip fails.</p> : null}
    </div>
  </ModalScrim>;
}
