import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronsUpDown, FolderPlus, LoaderCircle } from 'lucide-react';
import {
  getListStudioProjectsQueryKey,
  useActivateStudioProject,
  useCreateStudioProject,
  useListStudioProjects,
  type Project,
} from '@workspace/api-client-react';

/** Called after the active project changes, so the studio reloads from scratch. */
export const ProjectSwitchedContext = createContext<() => void>(() => undefined);

type Template = 'starter' | 'blank';

export function ProjectSwitcher({ project }: { project?: Project }) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [template, setTemplate] = useState<Template>('blank');
  const [error, setError] = useState<string | null>(null);
  const popoverId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const onSwitched = useContext(ProjectSwitchedContext);
  const projectsQuery = useListStudioProjects({ query: { queryKey: getListStudioProjectsQueryKey(), enabled: open } });
  const activate = useActivateStudioProject();
  const create = useCreateStudioProject();
  const projects: Project[] = Array.isArray(projectsQuery?.data) ? projectsQuery.data : [];
  const busy = Boolean(activate?.isPending || create?.isPending);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  // Drop everything cached for the old project (keep the trusted-device check).
  const reloadStudio = () => {
    queryClient.removeQueries({ predicate: query => !String(query.queryKey[0] ?? '').includes('trusted-device') });
    setOpen(false);
    setCreating(false);
    onSwitched();
  };

  const switchTo = async (id: number) => {
    if (id === project?.id) { setOpen(false); return; }
    setError(null);
    try {
      await activate.mutateAsync({ id });
      reloadStudio();
    } catch {
      setError('That project could not be opened. Try again.');
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) { setError('Give the new project a title.'); return; }
    setError(null);
    try {
      await create.mutateAsync({ data: { title: trimmed, template } });
      setTitle('');
      reloadStudio();
    } catch (caught) {
      const message = (caught as { data?: { error?: string } })?.data?.error;
      setError(message ?? 'The project could not be created. Try again.');
    }
  };

  return (
    <div className="project-switcher" ref={rootRef}>
      <button
        type="button"
        className="project-switcher-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popoverId}
        data-testid="button-project-switcher"
        onClick={() => { setOpen(value => !value); setError(null); }}
      >
        <span className="project-switcher-text">
          <span className="project-switcher-label">Project</span>
          <span className="project-switcher-title" data-testid="text-active-project">{project?.title ?? 'Loading…'}</span>
        </span>
        <ChevronsUpDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="project-switcher-popover" id={popoverId} role="dialog" aria-label="Your projects">
          <div className="project-switcher-heading">Your projects</div>
          {projectsQuery?.isLoading ? (
            <p className="project-switcher-note"><LoaderCircle size={13} className="spin" /> Loading projects…</p>
          ) : (
            <ul className="project-switcher-list">
              {projects.map(item => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={item.id === project?.id ? 'is-active' : ''}
                    disabled={busy}
                    data-testid={`button-open-project-${item.id}`}
                    onClick={() => void switchTo(item.id)}
                  >
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.seasonLabel}</small>
                    </span>
                    {item.id === project?.id ? <Check size={14} aria-label="Current project" /> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {creating ? (
            <form className="project-switcher-form" onSubmit={event => void submit(event)}>
              <label className="field">
                <span>Series title</span>
                <input
                  value={title}
                  maxLength={120}
                  autoFocus
                  onChange={event => setTitle(event.target.value)}
                  placeholder="e.g. The Shepherd's Lantern"
                  data-testid="input-new-project-title"
                />
              </label>
              <fieldset className="project-switcher-templates">
                <legend>Start from</legend>
                <label>
                  <input type="radio" name="project-template" checked={template === 'blank'} onChange={() => setTemplate('blank')} />
                  A blank season (one empty episode)
                </label>
                <label>
                  <input type="radio" name="project-template" checked={template === 'starter'} onChange={() => setTemplate('starter')} />
                  The sample season, to learn the studio
                </label>
              </fieldset>
              <div className="project-switcher-actions">
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => setCreating(false)} disabled={busy}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy} data-testid="button-create-project">
                  {create?.isPending ? <LoaderCircle size={13} className="spin" /> : null} Create project
                </button>
              </div>
            </form>
          ) : (
            <button type="button" className="project-switcher-new" onClick={() => setCreating(true)} disabled={busy} data-testid="button-new-project">
              <FolderPlus size={14} /> New project
            </button>
          )}
          {error ? <p className="project-switcher-error" role="alert">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
