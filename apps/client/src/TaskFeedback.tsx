import { useMemo } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import { confirmedXp } from './confirmed-xp';
import { X } from './icons';
import type { useTaskActions } from './useTaskActions';

type Props = {
  actions: ReturnType<typeof useTaskActions>;
  snapshot: Snapshot;
};

/** Keep the receipt, retry and undo controls together across workspace views. */
export function TaskFeedback({ actions, snapshot }: Props) {
  const { state, busy } = actions;
  const waiting = state.queue.length > 0;
  const xp = useMemo(() => (busy ? 0 : confirmedXp(snapshot, state)), [snapshot, state, busy]);

  if (!state.error && !state.notice && !waiting) return null;

  let message = state.notice;
  if (waiting) message = 'Task changes are waiting for confirmation.';
  if (busy) message = 'Saving task changes...';

  return (
    <div className="connection-banner task-feedback" role={state.error ? 'alert' : 'status'}>
      <span>
        {state.error || message}
        {xp !== 0 && (
          <strong className="task-credit">
            {xp > 0 ? '+' : ''}
            {xp} XP
          </strong>
        )}
      </span>
      {waiting && !busy && <button onClick={() => void actions.retry()}>Retry task changes</button>}
      {!waiting && state.undo.length > 0 && (
        <button disabled={busy} onClick={() => void actions.undo()}>
          Undo
        </button>
      )}
      <button
        className="icon-button"
        disabled={busy}
        aria-label="Dismiss task notice"
        onClick={actions.dismiss}
      >
        <X size={16} />
      </button>
    </div>
  );
}
