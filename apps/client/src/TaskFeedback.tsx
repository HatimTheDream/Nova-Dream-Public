import { reversalLabel } from './task-actions';
import type { useTaskReward } from './useTaskReward';
import { Sparkles, X } from './icons';
import type { useTaskActions } from './useTaskActions';

type Props = {
  actions: ReturnType<typeof useTaskActions>;
  credit: ReturnType<typeof useTaskReward>;
};

const signed = (xp: number) => (xp < 0 ? '−' : xp > 0 ? '+' : '') + Math.abs(xp);

/** Keep the receipt, retry and undo controls together across workspace views. */
export function TaskFeedback({ actions, credit }: Props) {
  const { state, busy } = actions;
  const waiting = state.queue.length > 0;
  const { task, reward } = credit;
  const xp = reward?.total ?? task;

  if (!state.error && !state.notice && !waiting) return null;

  let message = state.notice;
  if (message === 'Changes undone') message = 'Undone';
  if (message === 'Changes redone') message = 'Redone';
  if (waiting) message = 'Task changes are waiting for confirmation.';
  if (busy) message = 'Saving task changes...';

  return (
    <div className="connection-banner task-feedback" role={state.error ? 'alert' : 'status'}>
      <span className="task-result">
        <span>{state.error || message}</span>
        {xp !== 0 && (
          <strong className="task-credit">
            {!reward?.changes.length && 'Task '}{signed(xp)} XP
          </strong>
        )}
      </span>
      {!!reward?.changes.length && (
        <span className="task-milestone">
          <Sparkles size={16} aria-hidden="true" />
          <span>
            <b>{reward.changes.join(' · ')}</b>
            {reward.bonus !== 0 && (
              <span>Task {signed(task)} XP · Badge {signed(reward.bonus)} XP</span>
            )}
          </span>
        </span>
      )}
      {waiting && !busy && <button onClick={() => void actions.retry()}>Retry task changes</button>}
      {!waiting && state.undo.length > 0 && (
        <button disabled={busy} onClick={() => void actions.undo()}>
          {reversalLabel(state)}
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
