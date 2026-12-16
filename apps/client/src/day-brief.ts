import { addDays, type CalendarState } from '../../../packages/domain/calendar';
import { dayStart } from '../../../packages/domain/calendar-time';
import { reminderInstant } from '../../../packages/domain/reminders';
import { dayInZone } from '../../../packages/domain/tasks';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import type { chooseFocus } from './today-focus';
import type { homeTodayState } from './home-today-state';
import type { TaskChange } from './task-actions';

type Today = ReturnType<typeof homeTodayState>;
type Focus = ReturnType<typeof chooseFocus>;
type Item = Entity<Task>;
type SavedBlock = { key: string; title: string; start: number; end: number; task?: Item; tentative?: boolean };
type Day = { blocks: SavedBlock[]; hold: string; scope: string; until: number; notBefore: number };
export type Suggestion = { task: Item; start: number; end: number; time: string; scope: string };
export const minute = 60_000;
const margin = 5 * minute;

function wallTime(at: number, timezone: string) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(at);
}

/** Only selected sources can contribute times. A hidden, partial or stale source
 * cannot establish a gap. All-day calendar entries need a human interpretation. */
export function readDay(state: CalendarState | undefined | null, snapshot: Pick<Snapshot,'epoch'|'deviceId'>,
    today: Today, now: number): Day {
  const { date, timezone } = today;
  const until = dayStart(addDays(date, 1), timezone);
  let notBefore = now;
  const hold = (reason: string): Day => ({ blocks: [], hold: reason, scope: '', until, notBefore });
  if (state === undefined) return hold('Checking today’s schedule…');
  if (!state || state.epoch !== snapshot.epoch || state.deviceId !== snapshot.deviceId ||
      state.range.from !== date || state.range.to !== addDays(date, 1) || state.range.timezone !== timezone ||
      dayInZone(timezone, now) !== date || !Number.isFinite(until)) return hold('Open Calendar to check today’s schedule.');
  if (state.eventsLimited || state.accountMessages.some(a => a.limited))
    return hold('Some calendar entries are missing. Check Calendar before choosing times.');
  if (!state.selection.revision && state.sources.some(s => s.primary && s.state !== 'unavailable'))
    return hold('Open Calendar to choose which calendars to include before planning times.');
  if (!state.selection.showLocal || !state.selection.showTasks)
    return hold('Show local events and tasks in Calendar to see time suggestions.');
  const ids = new Set(state.selection.sourceIds);
  const generations: string[] = [];
  for (const id of ids) {
    const source = state.sources.find(s => s.id === id && s.selected);
    const cache = source?.cache, checked = Date.parse(cache?.checkedAt ?? '');
    if (!source || source.state !== 'ready' || !cache || cache.sourceId !== id || cache.generation !== source.generation ||
        cache.coverage !== 'complete' || cache.range.from > date || cache.range.to < state.range.to ||
        cache.range.timezone !== timezone || !Number.isFinite(checked) || checked > now || now - checked > 5 * minute)
      return hold('Refresh the selected calendars before choosing times.');
    generations.push(JSON.stringify([id, source.generation]));
  }
  const blocks: SavedBlock[] = [];
  const tasks = new Map(today.active.map(t => [t.id, t]));
  const local = new Map(state.localEvents.map(e => [e.id, e]));
  const invalid = 'A calendar time needs review before Nova can suggest an opening.';
  for (const event of state.events) {
    const { interval, sourceId, taskId } = event;
    if (event.status === 'cancelled' || (sourceId !== 'tasks' && sourceId !== 'content' &&
        sourceId !== 'local' && !ids.has(sourceId))) continue;
    if (sourceId === 'local') {
      const item = local.get(event.id);
      if (!item || item.problem) return hold(invalid);
      if (item.excluded || item.cancelledBySeries || item.value.state === 'cancelled') continue;
    }
    if (event.warning) return hold(invalid);
    if (interval.kind === 'date') {
      if (sourceId !== 'tasks' && sourceId !== 'content' && interval.start <= date && interval.end > date)
        return hold('Check the all-day entry before choosing a time.');
      continue;
    }
    const start = Date.parse(interval.start), end = Date.parse(interval.end);
    if (!Number.isFinite(start) || !(end > start)) return hold(invalid);
    if (sourceId === 'tasks' && (event.taskStatus === 'done' || event.taskStatus === 'skipped')) continue;
    if (end <= now) { notBefore = Math.max(notBefore, end + margin); continue; }
    if (start >= until) continue;
    const task = sourceId === 'tasks' && taskId ? tasks.get(taskId) : undefined;
    if (task) {
      const value = task.value;
      if (!value.planned || !value.plannedTime || reminderInstant({ date: value.planned, time: value.plannedTime,
          timezone: value.timezone ?? timezone }).instant !== start || end !== start + (value.estimateMinutes || 30) * minute)
        return hold('A planned task time has changed. Refresh Today to see the current plan.');
    }
    blocks.push({ key: JSON.stringify([sourceId, event.id, start]), title: event.title, start, end,
      tentative: event.status === 'tentative', task });
  }
  // The visible task list may have changed since the calendar GET. Preserve
  // both sides of any disagreement until the next read. Match Calendar's 30m default.
  for (const task of today.active) {
    const value = task.value;
    if (!value.planned || !value.plannedTime || value.trashed) continue;
    const start = reminderInstant({ date: value.planned, time: value.plannedTime, timezone: value.timezone ?? timezone }).instant;
    if (start == null) {
      if (value.planned === date) return hold(invalid);
      continue;
    }
    const end = start + (value.estimateMinutes || 30) * minute;
    if (end <= now) { notBefore = Math.max(notBefore, end + margin); continue; }
    if (start >= until || blocks.some(b => b.task === task && b.start === start && b.end === end)) continue;
    blocks.push({ task, key: 'task:' + task.id, title: value.title, start, end });
  }
  blocks.sort((a,b) => a.start - b.start || a.end - b.end || a.key.localeCompare(b.key));
  return { blocks, notBefore, hold: '', until, scope: JSON.stringify([state.epoch, state.deviceId, date, timezone,
    state.selection.revision, generations.sort()]) };
}

export function nextBoundary(day: Day, now: number) {
  if (day.hold) return null;
  const active = day.blocks.find(b => b.start <= now);
  const next = day.blocks.find(b => b.start > now);
  return active ? { activeTask: active.task?.id, start: now, title: active.title } : next ?? null;
}

/** Protect a short transition if nothing will fit. An expiring decision,
 * overdue work, a live appointment or an imminent deadline still leads. */
export function prepareFor(day: Day, focus: Focus, now: number) {
  const first = day.blocks[0], next = focus.first;
  if (!first || first.start <= now || first.tentative || first.start > now + 15 * minute ||
      (next && (next.rank <= 2 || (next.minutes ?? Infinity) + 5 <= focus.available))) return;
  if (first.task && !focus.deferred.some(i => i.task === first.task && i.start === first.start)) return;
  return first;
}

function eligible(task: Item, today: Today, excluded: ReadonlySet<string>) {
  const t = task.value;
  return !!t.estimateMinutes && !t.plannedTime && t.planned === today.date &&
    (!t.timezone || t.timezone === today.timezone) && !today.context.occurrences.has(task.id) &&
    !excluded.has(task.id) && task.revision > 0 && !t.trashed;
}

/** Fill the near future in priority order, keeping five minutes on either side
 * of a fixed commitment. This is a proposal, never a calendar reservation. */
export function suggestTimes(day: Day, today: Today, focus: Focus, now: number, hours: 2 | 4,
    excluded: ReadonlySet<string>) {
  const limit = Math.min(day.until, now + hours * 60 * minute);
  const blocks = day.blocks.filter(b => b.start < limit);
  const suggestions: Suggestion[] = [];
  const gaps: { start: number; end: number }[] = [];
  let cursor = Math.max(Math.floor(now / minute) + 1, Math.ceil(day.notBefore / minute)) * minute;
  const pending = focus.options.filter(({ task }) => eligible(task, today, excluded));
  if (!day.hold) {
    for (const block of day.blocks) {
      if (block.start - margin > cursor) gaps.push({ start: cursor, end: Math.min(limit, block.start - margin) });
      cursor = Math.max(cursor, Math.ceil(block.end / minute) * minute + margin);
      if (cursor >= limit) break;
    }
    if (cursor < limit) gaps.push({ start: cursor, end: limit });
    for (const { task, deadline } of pending) {
      const duration = task.value.estimateMinutes! * minute;
      if (task.value.dueTime && deadline === undefined) continue;
      for (const gap of gaps) {
        const rounded = Math.ceil(gap.start / margin) * margin;
        const start = rounded + duration <= Math.min(gap.end, deadline ?? Infinity) ? rounded : gap.start;
        const end = start + duration;
        if (end > gap.end || (deadline !== undefined && end > deadline)) continue;
        const time = wallTime(start, today.timezone);
        if (reminderInstant({ date: today.date, time, timezone: today.timezone }).instant !== start) continue;
        // Never show one wall-clock duration while saving another across a clock change.
        const expectedEnd = (Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) + task.value.estimateMinutes!) % 1440;
        const finish = wallTime(end, today.timezone);
        if (Number(finish.slice(0,2)) * 60 + Number(finish.slice(3)) !== expectedEnd) continue;
        suggestions.push({ task, start, end, time, scope: day.scope });
        gap.start = end;
        break;
      }
      if (suggestions.length === 8) break;
    }
  }
  const used = new Set(suggestions.map(s => s.task.id));
  return { blocks, suggestions: suggestions.sort((a,b) => a.start - b.start), limit,
    unscheduled: pending.filter(p => !used.has(p.task.id)), missing: focus.options.filter(p =>
      !p.task.value.plannedTime && !p.task.value.estimateMinutes && !excluded.has(p.task.id)) };
}

export function reviewTime(selected: Suggestion, day: Day, today: Today, focus: Focus, now: number,
    excluded: ReadonlySet<string>): TaskChange {
  const row = focus.options.find(i => i.task.id === selected.task.id);
  const start = reminderInstant({ date: today.date, time: selected.time, timezone: today.timezone }).instant;
  if (!row || row.task.revision !== selected.task.revision || !eligible(row.task, today, excluded) ||
      day.hold || selected.scope !== day.scope || start == null || start !== selected.start || start <= now || start < day.notBefore ||
      selected.end !== start + row.task.value.estimateMinutes! * minute || selected.end > day.until ||
      (row.task.value.dueTime && row.deadline === undefined) || (row.deadline !== undefined && selected.end > row.deadline) ||
      day.blocks.some(b => b.start < selected.end + margin && b.end + margin > start))
    throw Error('The plan changed. Review the latest times before saving.');
  return { task: row.task, value: { ...row.task.value, plannedTime: selected.time, timezone: today.timezone } };
}
