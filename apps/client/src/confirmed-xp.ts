import type { Snapshot } from '../../../packages/domain/contracts';
import type { TaskJournal } from './task-actions';

type XpSnapshot = Pick<Snapshot, 'epoch' | 'taskState' | 'tasks'>;
type Receipt = TaskJournal['undo'][number];

/** Only display a net change when the whole saved batch can be verified. */
export function confirmedXp(snapshot: XpSnapshot, journal: TaskJournal): number {
  if (!journal.notice || journal.error || journal.rejected?.length || journal.epoch !== snapshot.epoch)
    return 0;
  if (!Array.isArray(journal.queue) || journal.queue.length || !Array.isArray(journal.undo)) return 0;
  const events = snapshot.taskState?.events;
  if (!journal.undo.length || journal.undo.length > 500 || !Array.isArray(events)) return 0;

  // The journal may come from local storage. Validate the original pair before
  // trusting it, including rows that did not change status in a mixed selection.
  const batch = new Map<string, Receipt & { current: boolean; delta?: number }>();
  let changesCredit = false;
  for (const pair of journal.undo) {
    const before = pair?.before;
    const after = pair?.after;
    if (!before?.value?.status || !after?.value?.status || before.value.trashed || after.value.trashed)
      return 0;
    if (!before.id || before.id !== after.id || batch.has(before.id)) return 0;
    if (!Number.isSafeInteger(before.revision) || before.revision < 1) return 0;
    if (!Number.isSafeInteger(after.revision) || after.revision !== before.revision + 1) return 0;
    changesCredit ||= (before.value.status === 'done') !== (after.value.status === 'done');
    batch.set(after.id, { before, after, current: false });
  }
  if (!changesCredit) return 0;

  // Index only the selection, even in a large workspace.
  for (const task of snapshot.tasks) {
    const row = batch.get(task.id);
    if (!row) continue;
    if (
      row.current ||
      task.revision !== row.after.revision ||
      task.value.status !== row.after.value.status ||
      task.value.trashed
    )
      return 0;
    row.current = true;
  }
  for (const event of events) {
    const row = batch.get(event.taskId);
    if (!row || event.id !== row.after.id + ':' + row.after.revision) continue;
    if (row.delta !== undefined || event.action) return 0;
    if (event.from !== row.before.value.status || event.to !== row.after.value.status) return 0;
    const amount = event.to === 'done' ? 10 : event.from === 'done' ? -10 : 0;
    // Legacy completions have an explicit zero event, even on reopening.
    if (event.xpDelta !== 0 && event.xpDelta !== amount) return 0;
    row.delta = event.xpDelta;
  }

  let total = 0;
  for (const { before, after, current, delta } of batch.values()) {
    if (!current) return 0;
    if (before.value.status === after.value.status) continue;
    // Older events may have left the snapshot window. Never estimate a partial total.
    if (delta === undefined) return 0;
    total += delta;
  }
  return total;
}
