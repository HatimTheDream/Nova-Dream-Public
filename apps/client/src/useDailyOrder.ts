import { inTaskDestination, taskPresentationContext, type TaskPresentationContext } from '../../../packages/domain/task-presentation';
import { useEffect, useRef, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import { sortTasks, type DailyOrderCommand } from '../../../packages/domain/tasks';
import { ApiError, readLocal, request, saveLocal } from './api';
type Kept = { command: DailyOrderCommand; conflict?: boolean; reviewed?: boolean };
export function useDailyOrder(snapshot: Snapshot, date: string, refresh: () => Promise<void>, context: TaskPresentationContext = taskPresentationContext(snapshot.taskState, snapshot.routines)) {
  const [windowId] = useState(() => sessionStorage.getItem('e3:tab') ?? crypto.randomUUID());
  const timezone = snapshot.layout.value.timezone, key = `e3:daily-order:${snapshot.deviceId}:${windowId}:${date}:${timezone}`;
  const [state, setState] = useState<{ key: string; kept?: Kept }>(() => ({ key, kept: readLocal<Kept>(key) }));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''); const currentKey = useRef(key); currentKey.current = key;
  useEffect(() => { setState({ key, kept: readLocal<Kept>(key) }); setError(''); setBusy(false); }, [key]);
  const kept = state.key === key ? state.kept : undefined, host = snapshot.taskState?.orders?.find(o => o.date === date && o.timezone === timezone);
  const scope = JSON.stringify([key, snapshot.epoch, host?.revision ?? 0]);
  const foreign = !!kept && kept.command.epoch !== snapshot.epoch;
  const tasks = snapshot.tasks.filter(t => inTaskDestination(t, 'Today', date, timezone, context));
  const ids = sortTasks(tasks, (!foreign && kept) ? kept.command.taskIds : host?.taskIds).map(t => t.id);
  const persist = (value: Kept) => { if (!saveLocal(key, value)) { setError('Free browser storage before changing the order.'); return false; } setState({ key, kept: value }); return true; };
  const run = async (order?: string[]) => {
    if (busy || foreign || kept?.conflict || (!order && !kept) || (order && kept)) return false;
    const value = kept ?? { command: { requestId: crypto.randomUUID(), epoch: snapshot.epoch, date, timezone, expectedRevision: host?.revision ?? 0, taskIds: order ?? ids } };
    if (!persist(value)) return false;
    setBusy(true);
    setError('');
    try {
      await request('tasks/order', value.command);
      localStorage.removeItem(key);
      if (currentKey.current === key) setState({ key });
      try {
        await refresh();
      } catch {
        if (currentKey.current === key) setError('Order saved. Reload to see the latest tasks.');
      }
      return true;
    } catch (reason) {
      if (currentKey.current === key) {
        setError(reason instanceof Error ? reason.message : 'Order save is unconfirmed.');
        if (reason instanceof ApiError && ['order_changed', 'order_membership', 'epoch_changed', 'validation'].includes(reason.code)) {
          persist({ ...value, conflict: true });
          await refresh().catch(() => setError('Reload to review your order against the latest tasks.'));
        }
      }
      return false;
    } finally {
      if (currentKey.current === key) setBusy(false);
    }
  };
  const review = () => {
    if (busy || foreign || !kept?.conflict) return;
    const command = { requestId: crypto.randomUUID(), epoch: snapshot.epoch, date, timezone, expectedRevision: host?.revision ?? 0, taskIds: ids };
    if (persist({ command, reviewed: true })) setError('Review the order, then save to replace the current order.');
  };
  const discard = () => { localStorage.removeItem(key); setState({ key }); setError(''); };
  return { ids, host, busy, kept, foreign, scope, run, review, discard,
    error: foreign ? 'The pending order belongs to a previous workspace.' : error };

}
