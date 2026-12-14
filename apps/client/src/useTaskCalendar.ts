import { useEffect, useMemo, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { CalendarRepeat, CalendarState } from '../../../packages/domain/calendar';
import type { ProviderCalendarEditable } from '../../../packages/domain/calendar-write';
import { addDays } from '../../../packages/domain/calendar';
import { createCalendarSync } from './calendar-sync';
import { calendarTaskRows, loadTaskSeries } from './task-calendar-rows';
import { request } from './api';

type Repeats = Map<string, Pick<CalendarRepeat, 'cadence' | 'interval'> | undefined>;

export function useTaskCalendar(snapshot: Snapshot, from: string, enabled: boolean) {
  const timezone = snapshot.layout.value.timezone, { epoch, deviceId } = snapshot;
  const sync = useMemo(() => createCalendarSync(epoch, deviceId), [epoch, deviceId]);
  const [result, setResult] = useState<{ key: string; state: CalendarState; repeats: Repeats }>();
  const [error, setError] = useState<{key: string; message: string}>();
  const key = JSON.stringify([epoch, deviceId, from, timezone]);
  // Switching views must not pay for the same lookups again on return.
  const { attempted, repeats } = useMemo(() => ({
    attempted: new Map<string, number>(), repeats: new Map() as Repeats,
  }), [key]);
  useEffect(() => {
    if (!enabled) { setResult(undefined); setError(undefined); return; }
    let running = false;
    const controller = new AbortController(), range = { from, to: addDays(from, 60), timezone };
    const { signal } = controller;
    const load = async () => {
      if (signal.aborted || running || document.hidden) return;
      running = true;
      try {
        const state = await sync.load(range, false, signal);
        if (signal.aborted) return;
        setResult({ key, state, repeats: new Map(repeats) });
        setError(undefined);
        const count = await loadTaskSeries(state, attempted, signal, async (target, seriesKey) => {
          const opened = await request<ProviderCalendarEditable>('calendar/write/open', { epoch, target }, signal);
          if (!signal.aborted && opened.epoch === epoch && opened.source.id === target.sourceId &&
              opened.source.generation === target.generation && opened.target.eventId === target.eventId)
            repeats.set(seriesKey, opened.value.repeat);
        });
        if (count && !signal.aborted) setResult({ key, state, repeats: new Map(repeats) });
      } catch (reason) {
        if (!signal.aborted) setError({ key, message: reason instanceof Error ? reason.message : 'Calendar is unavailable. Saved tasks remain ready.' });
      }
      finally { running = false; }
    };
    void load(); const timer = setInterval(() => void load(), 15_000); const visible = () => { if (!document.hidden) void load(); }; document.addEventListener('visibilitychange', visible);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [key, epoch, from, timezone, sync, enabled, attempted, repeats]);
  const current = enabled && result?.key === key ? result : undefined;
  return {
    state: current?.state,
    rows: current ? calendarTaskRows(current.state, current.repeats) : [],
    error: enabled && error?.key === key ? error.message : '',
  };
}
