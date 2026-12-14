import type { CalendarDisplayEvent, CalendarRepeat, CalendarState } from '../../../packages/domain/calendar';
import type { ProviderCalendarTarget } from '../../../packages/domain/calendar-write';
import { eventDates } from '../../../packages/domain/calendar-time';
import { cadenceGroup, type CadenceGroup } from '../../../packages/domain/task-presentation';
export type CalendarTaskRow = { key: string; event: CalendarDisplayEvent; date: string; last: string; group: CadenceGroup | 'One-offs'; repeatKey?: string; projectId?: string | null; localId?: string; originalDate?: string };
export const calendarSeriesKey = (sourceId: string, generation: string, seriesId: string) => JSON.stringify([sourceId, generation, seriesId]);

/** Prefer unseen series, then the oldest eligible retry. Only a dispatched
 * request starts the cooldown, even if the batch is interrupted. */
export async function loadTaskSeries(
  state: Pick<CalendarState, 'sources' | 'events'>,
  attempted: Map<string, number>,
  signal: AbortSignal,
  open: (target: ProviderCalendarTarget, key: string) => Promise<void>,
  now = Date.now
) {
  const time = now();
  const sources = new Map(state.sources.filter(s => s.selected && s.state !== 'unavailable').map(s => [s.id, s.generation]));
  const queue = new Map<string, { last: number; target: ProviderCalendarTarget }>();
  for (const { sourceId, seriesId, status } of state.events) {
    const generation = sources.get(sourceId);
    if (!generation || !seriesId || status === 'cancelled') continue;
    const key = calendarSeriesKey(sourceId, generation, seriesId);
    const last = attempted.get(key);
    if (queue.has(key) || (last !== undefined && time - last < 60_000)) continue;
    queue.set(key, {
      last: last ?? -1,
      target: { sourceId, generation, eventId: seriesId, seriesId, scope: 'series' },
    });
  }
  const pending = [...queue].sort((a, b) => a[1].last - b[1].last).slice(0, 40);
  let index = 0;
  await Promise.all([0, 1].map(async () => {
    while (!signal.aborted && index < pending.length) {
      const [key, { target }] = pending[index++];
      attempted.set(key, now());
      try { await open(target, key); }
      catch { /* Keep the event under Custom when the rule is unavailable. */ }
    }
  }));
  return index;
}

export function calendarTaskRows(state: CalendarState, repeats: Map<string, Pick<CalendarRepeat, 'cadence' | 'interval'> | undefined>): CalendarTaskRow[] {
  return state.events.flatMap(event => {
    if (['tasks', 'content'].includes(event.sourceId) || event.status === 'cancelled') return [];
    const local = state.localEvents.find(item => event.sourceId === 'local' && item.id === event.id);
    const source = state.sources.find(item => item.id === event.sourceId);
    if (!local && (!source || !source.selected)) return [];
    const repeatKey = source && event.seriesId ? calendarSeriesKey(source.id, source.generation, event.seriesId) : undefined;
    const repeat = local?.value.repeat ?? local?.series?.value.repeat ?? (repeatKey ? repeats.get(repeatKey) : undefined);
    const dates = eventDates(event.interval, state.range.timezone);
    return [{ key: `${event.sourceId}:${event.id}`, event, date: dates.first, last: dates.last, group: repeat ? cadenceGroup(repeat) : event.seriesId ? 'Custom' : 'One-offs', repeatKey, projectId: local?.value.projectId, localId: local?.eventId, originalDate: local?.originalDate }];
  });
}
