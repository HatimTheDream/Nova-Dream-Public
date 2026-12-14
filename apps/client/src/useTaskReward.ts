import { useEffect, useMemo, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import { confirmedCredit } from './confirmed-xp';
import { keepPreparedView, readPreparedView } from './prepared-views';
import { studioRead } from './studio-read';
import type { taskReward } from './task-reward';
import type { useTaskActions } from './useTaskActions';

type Actions = ReturnType<typeof useTaskActions>;
type Result = {
  change: Actions['recent'];
  stamp: string;
  reward: ReturnType<typeof taskReward>;
  historyTotal: number;
};

export function useTaskReward(snapshot: Snapshot, { state, busy, recent }: Actions) {
  const credit = useMemo(() => busy ? undefined : confirmedCredit(snapshot, state), [snapshot, state, busy]);
  const [result, setResult] = useState<Result>();
  const [handled] = useState(() => new WeakSet<NonNullable<Actions['recent']>>());
  const { deviceId, epoch, cursor, taskState } = snapshot;
  const timezone = snapshot.layout.value.timezone;
  const network = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  const change = credit && recent?.deviceId === deviceId && state.epoch === epoch && !network?.saveData
    ? recent : undefined;
  // The recent window can invalidate a notice, never supply lifetime totals.
  const stamp = change ? JSON.stringify([
    timezone, taskState?.earnedXp, taskState?.events.filter(e => e.xpDelta).map(e => e.id),
  ]) : '';

  // A changed ledger retires this receipt even if its old balance returns.
  useEffect(() => {
    setResult(undefined);
    if (!change || !credit || handled.has(change)) return;
    handled.add(change);
    const { before } = change;
    let active = true;
    async function check() {
      const [progress, { taskReward }] = await Promise.all([
        studioRead({ deviceId, epoch, cursor }, 3000),
        import('./task-reward'),
      ]);
      if (!active || !credit || progress.epoch !== epoch || progress.timezone !== timezone ||
          progress.earnedXp - (progress.imported?.xp ?? 0) !== taskState?.earnedXp) return;
      const reward = before && taskReward(before, progress, credit);
      // Refresh a cold or stale baseline for the next task. A newer visit to
      // Profile always wins, even if its request finished before this one.
      const scope = { deviceId, epoch };
      if (readPreparedView(scope, 'profile/progress') === before &&
          (!before || progress.history.total >= before.history.total))
        keepPreparedView(scope, 'profile/progress', progress);
      if (reward) setResult({ change, stamp, reward, historyTotal: progress.history.total });
    }
    // A task receipt stands even if the optional Studio read is unavailable.
    void check().catch(() => { if (active) setResult(undefined); });
    return () => { active = false; };
  }, [change, stamp, handled]);

  const verified = change && result?.change === change && result.stamp === stamp ? result : undefined;
  return { task: credit?.total ?? 0, reward: verified?.reward, announced: verified?.historyTotal };
}
