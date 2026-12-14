import { useEffect, useRef, useState } from 'react';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import type { PersonalQuestProgress, ProfileProgress } from '../../../packages/domain/profile-progression';
import {
  studioFocus,
  studioNextWork,
  studioStateSchema,
  type StudioState,
} from '../../../packages/domain/profile-studio';
import { StudioEditor, studioJournalKey } from './profile-studio-client';
import { request } from './api';
import { retainedWindowId } from './useWorkspace';
import { registerRecordDraftNavigation, mayLeaveRecordDrafts } from './record-draft-navigation';
import { Dialog } from './ui';

type StudioProps = {
  snapshot: Snapshot;
  progress: ProfileProgress;
  focusedId: string | null;
  focus: (id: string) => boolean;
  openTask: (task: Entity<Task>) => void;
  reviewQuest: (id: string) => void;
  newQuest: () => void;
  resume?: boolean;
};

function useStudioState(epoch: string) {
  const [state, setState] = useState<StudioState>();
  const [error, setError] = useState('');
  const alive = useRef(true);
  const generation = useRef(0);

  async function load() {
    const own = ++generation.current;
    try {
      const next = studioStateSchema.parse(await request('profile/studio'));
      if (!alive.current || own !== generation.current || next.epoch !== epoch) return;
      setState(next);
      setError('');
    } catch (problem) {
      if (!alive.current || own !== generation.current) return;
      setError(problem instanceof Error ? problem.message : 'Studio is unavailable. Your choices are kept.');
    }
  }

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      generation.current++;
    };
  }, [epoch]);

  return { state, error, load };
}

function FeaturedQuests({
  featured,
  focused,
  focus,
}: {
  featured: PersonalQuestProgress[];
  focused: PersonalQuestProgress | null;
  focus: StudioProps['focus'];
}) {
  return (
    <div className="studio-quest-choices" aria-label="Featured quests">
      {featured.map((quest) => (
        <button key={quest.id} aria-pressed={focused?.id === quest.id} onClick={() => focus(quest.id)}>
          <strong>{quest.title}</strong>
          <span>
            {quest.progress} of {quest.steps.length} steps complete
          </span>
        </button>
      ))}
    </div>
  );
}

export function ProfileStudio({
  snapshot,
  progress,
  focusedId,
  focus,
  openTask,
  reviewQuest,
  newQuest,
  resume,
}: StudioProps) {
  const { state, error, load } = useStudioState(snapshot.epoch);
  const [editing, setEditing] = useState(false);
  const [keptSelection] = useState(() => {
    // Keep recovery available even after every quest has been archived.
    const key = studioJournalKey({ epoch: snapshot.epoch, device: snapshot.deviceId, window: retainedWindowId });
    try {
      return localStorage.getItem(key) !== null;
    } catch {
      return true;
    }
  });
  const { featured, focused } = state
    ? studioFocus(progress.personalQuests, state, focusedId)
    : { featured: [], focused: null };
  const next = focused && studioNextWork(focused, snapshot.tasks);

  function curate() {
    if (!mayLeaveRecordDrafts()) return;
    setEditing(true);
    void load();
  }

  function review() {
    if (focused && mayLeaveRecordDrafts()) reviewQuest(focused.id);
  }

  const choices = progress.personalQuests.some((quest) => !quest.archived);
  const guidance = featured.length
    ? 'Open a step to see its task.'
    : choices
      ? 'Choose up to two quests.'
      : 'Link tasks or create new steps.';

  return (
    <section className="profile-studio" aria-label="My Studio">
      <div className="section-heading">
        <div>
          <h2>Featured Quests</h2>
          <p className="metadata">{guidance}</p>
        </div>
        <div className="button-row">
          <button
            onClick={() => {
              if (mayLeaveRecordDrafts()) newQuest();
            }}
          >
            {resume ? 'Resume Quest Draft' : 'New Quest'}
          </button>
          {(choices || keptSelection || !!state?.curation.questIds.length) && (
            <button disabled={!state} onClick={curate}>
              Choose Quests
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="notice warning" role="alert">
          <p>{error}</p>
          <button onClick={() => void load()}>Retry Studio</button>
        </div>
      )}
      {!state && !error && <p role="status">Loading your Studio…</p>}
      {featured.length > 0 && <FeaturedQuests featured={featured} focused={focused} focus={focus} />}

      {focused && next && (
        <article className="card studio-focus">
          <span className="eyebrow">
            {next.kind === 'revisit' ? 'A finish worth keeping' : 'Your next step'}
          </span>
          <h3>{next.kind === 'task' ? next.task.value.title : focused.title}</h3>
          {focused.description && <p>{focused.description}</p>}
          <div className="button-row">
            {next.kind === 'task' ? (
              <>
                <button
                  className="primary"
                  onClick={() => {
                    if (mayLeaveRecordDrafts()) openTask(next.task);
                  }}
                >
                  Open Task
                </button>
                <button onClick={review}>View Quest</button>
              </>
            ) : (
              <button className="primary" onClick={review}>
                {next.kind === 'revisit' ? 'Revisit Quest' : 'Review Steps'}
              </button>
            )}
          </div>
          {next.kind === 'review' && (
            <p className="metadata">
              Review blocked, skipped or unavailable tasks.
            </p>
          )}
          <div className="studio-progress">
            <progress
              value={focused.progress}
              max={focused.steps.length}
              aria-label={`${focused.title} progress`}
            />
            <span className="metadata">
              {focused.progress} of {focused.steps.length} steps complete
            </span>
          </div>
        </article>
      )}

      {state && state.unavailable.length > 0 && (
        <p className="metadata">
          {state.unavailable.length} saved{' '}
          {state.unavailable.length === 1 ? 'selection is' : 'selections are'} archived or unavailable. Review
          them in Choose Quests.
        </p>
      )}
      {editing && state && (
        <StudioCuration
          snapshot={snapshot}
          progress={progress}
          state={state}
          reload={load}
          close={() => setEditing(false)}
          saved={load}
        />
      )}
    </section>
  );
}

type CurationProps = Pick<StudioProps, 'snapshot' | 'progress'> & {
  state: StudioState;
  reload: () => Promise<void>;
  close: () => void;
  saved: () => Promise<void>;
};

function SelectionConflict({
  state,
  progress,
  review,
}: Pick<CurationProps, 'state' | 'progress'> & { review: () => void }) {
  const titles = state.curation.questIds.map(
    (id) => progress.personalQuests.find((quest) => quest.id === id)?.title ?? 'Unavailable quest'
  );
  return (
    <div className="notice warning">
      <p>The saved Studio selection changed. Your proposed choices are still here.</p>
      <p className="metadata">Saved selection includes {titles.join(', ') || 'no featured quests'}.</p>
      <button type="button" onClick={review}>
        Keep My Choices for This Version
      </button>
    </div>
  );
}

export function StudioCuration({ snapshot, progress, state, reload, close, saved }: CurationProps) {
  const [, render] = useState(0);
  const [editor] = useState(
    () =>
      new StudioEditor(
        localStorage,
        { epoch: snapshot.epoch, device: snapshot.deviceId, window: retainedWindowId },
        state,
        (input) => request('profile/studio', input),
        () => render((value) => value + 1)
      )
  );

  useEffect(() => {
    editor.active = true;
    const unregister = registerRecordDraftNavigation(() => editor.retain());
    return () => {
      unregister();
      editor.retire();
    };
  }, [editor]);

  const { journal } = editor;
  const changed = journal.baseRevision !== state.curation.revision || editor.conflict;
  const choices = progress.personalQuests.filter((quest) => !quest.archived);
  const unavailable = journal.questIds.filter((id) => !choices.some((quest) => quest.id === id));
  const saveDisabled =
    editor.busy || editor.slot.invalid || (!journal.pending && (changed || !journal.dirty));
  const status = journal.pending
    ? 'Original save awaiting confirmation'
    : journal.dirty
      ? 'Your choices are kept in this window'
      : 'Studio selection saved';

  function choose(id: string, checked: boolean) {
    editor.choose(checked ? [...journal.questIds, id] : journal.questIds.filter((value) => value !== id));
  }

  async function submit() {
    const result = await editor.save(state);
    if (result && editor.active) await saved();
  }

  return (
    <Dialog
      title="Choose Featured Quests"
      close={() => {
        if (editor.retain()) close();
      }}
    >
      <form
        className="studio-curation"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p>
          Feature up to two quests across devices. Tasks and progress stay intact.
        </p>
        {state.unavailable.length > 0 && (
          <p className="metadata">
            The saved selection includes {state.unavailable.length} archived or unavailable{' '}
            {state.unavailable.length === 1 ? 'quest' : 'quests'}. Saving the choices below replaces only that
            selection.
          </p>
        )}
        <fieldset disabled={editor.busy || !!journal.pending || editor.slot.invalid}>
          {choices.map((quest) => {
            const selected = journal.questIds.includes(quest.id);
            return (
              <label key={quest.id}>
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={!selected && journal.questIds.length >= 2}
                  onChange={(event) => choose(quest.id, event.target.checked)}
                />
                <span>
                  <strong>{quest.title}</strong>
                  <small>
                    {quest.progress}/{quest.steps.length} steps complete
                  </small>
                </span>
              </label>
            );
          })}
          {!choices.length && <p>No active quests. Close this window and choose New Quest.</p>}
          {unavailable.map((id) => (
            <label key={id}>
              <input type="checkbox" checked onChange={() => choose(id, false)} />
              <span>
                Kept quest · unavailable<small>Remove this reference from your proposed selection.</small>
              </span>
            </label>
          ))}
        </fieldset>

        {changed && !journal.pending && (
          <SelectionConflict state={state} progress={progress} review={() => editor.review(state)} />
        )}
        {editor.slot.invalid && (
          <details>
            <summary>Original kept record</summary>
            <pre>{editor.slot.original ?? 'Browser storage could not be read.'}</pre>
          </details>
        )}
        {editor.error && (
          <p className="field-error" role="alert">
            {editor.error}
          </p>
        )}

        <div className="record-editor-footer">
          <span className="metadata">{status}</span>
          <div className="button-row">
            <button type="button" disabled={editor.busy} onClick={() => void reload()}>
              Refresh Saved Selection
            </button>
            <button className="primary" disabled={saveDisabled}>
              {editor.busy ? 'Saving…' : journal.pending ? 'Check Original Save' : 'Save Selection'}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
