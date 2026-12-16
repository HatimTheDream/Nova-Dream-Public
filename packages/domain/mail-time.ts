import { z } from 'zod';
import { clockTime, localDate, timezone } from './tasks.js';
import { reminderInstant } from './reminders.js';
import { addDays, type CalendarState, type CalendarRange } from './calendar.js';

export const mailTimeSchema = z.object({
  date: localDate, start: clockTime.min(5), end: clockTime.min(5), timezone,
}).strict();
export type MailTime = z.infer<typeof mailTimeSchema>;
export const checkedTimeSchema = mailTimeSchema.extend({
  selectionRevision: z.number().int().nonnegative(),
  showLocal: z.boolean(), showTasks: z.boolean(),
  sources: z.array(z.object({ id: z.string().min(1).max(100), generation: z.string().min(1).max(200) }).strict()).max(50),
}).strict();
export type CheckedTime = z.infer<typeof checkedTimeSchema>;
export function mailRange(slot: MailTime): CalendarRange {
  return { from: slot.date, to: addDays(slot.date, 1), timezone: slot.timezone };
}
export type WindowResult = { message: string; overlaps: string[]; checked?: CheckedTime; next?: { title: string; start: number } };

/** One civil day. Never infer a free interval from missing, stale, ambiguous or incomplete events. */
export function inspectMailTime(slot: MailTime, state: CalendarState, now: number): WindowResult {
  const fail = (message: string, overlaps: string[] = []): WindowResult => ({ message, overlaps });
  const input = mailTimeSchema.safeParse({ date: slot.date, start: slot.start, end: slot.end, timezone: slot.timezone });
  if (!input.success) return fail('Choose a date, start time and end time.');
  const { date, timezone } = slot, range = mailRange(slot);
  if (state.range.from !== date || state.range.to !== range.to || state.range.timezone !== timezone)
    return fail('The selected day or time zone changed. Check it again.');
  const start = reminderInstant({ date, timezone, time: slot.start }).instant;
  const end = reminderInstant({ date, timezone, time: slot.end }).instant;
  if (start === null || end === null) return fail('This time repeats or is skipped by the clock change. Choose a different time.');
  if (start <= now || end <= start) return fail('Choose a future start and a later end on the same day.');
  const { selection } = state;
  const sources = state.sources.filter(s => s.selected);
  if (!selection.showLocal && !selection.sourceIds.length) return fail('Select a calendar before checking a time.');
  if (state.eventsLimited || selection.sourceIds.length !== sources.length ||
      selection.sourceIds.some(id => !sources.some(s => s.id === id)) || sources.some(s =>
        s.state !== 'ready' || s.cache?.coverage !== 'complete' || s.cache.generation !== s.generation ||
        s.cache.sourceId !== s.id || !Number.isFinite(Date.parse(s.cache.checkedAt)) ||
        Math.abs(now - Date.parse(s.cache.checkedAt)) > 300000))
    return fail('Some selected calendars are incomplete or out of date. Refresh them in Calendar before checking again.');
  const overlaps: string[] = [];
  let next: WindowResult['next'];
  for (const event of state.events) {
    if (event.status === 'cancelled' || event.taskStatus === 'done' || event.taskStatus === 'skipped') continue;
    if (event.sourceId === 'local' && !selection.showLocal) continue;
    if (event.warning) return fail('An event has an unresolved time. Review it in Calendar.');
    const title = event.title || 'Untitled appointment';
    const { interval } = event;
    if (interval.kind === 'date') {
      if (!event.taskId && !event.contentId && interval.start <= date && date < interval.end) overlaps.push(title);
      continue;
    }
    const from = Date.parse(interval.start), to = Date.parse(interval.end);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return fail('An appointment has an invalid time.');
    if (from < end && to > start) overlaps.push(title);
    if (from >= end && (!next || from < next.start)) next = { title, start: from };
  }
  if (overlaps.length) return fail('This time overlaps with other work.', overlaps);
  return { message: 'No overlap in the selected calendars.', overlaps, next, checked: {
    ...input.data, selectionRevision: selection.revision, showLocal: selection.showLocal, showTasks: selection.showTasks,
    sources: sources.map(s => ({ id: s.id, generation: s.generation })).sort((a,b) => a.id.localeCompare(b.id)),
  } };
}
