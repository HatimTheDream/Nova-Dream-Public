import type { CalendarState, CalendarDisplayEvent } from '../../../packages/domain/calendar';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import type { ApprovalState } from '../../../packages/domain/approvals';
import type { AssignmentState } from '../../../packages/domain/assignments';
import { assignmentTerminal } from '../../../packages/domain/assignments';
import { reminderInstant } from '../../../packages/domain/reminders';
import { taskBlockers } from '../../../packages/domain/task-presentation';
import { stepTime } from './step-plan';
import type { homeTodayState } from './home-today-state';

type Today = ReturnType<typeof homeTodayState>;
type SavedTask = Entity<Task>;
export const clock = (at: number, timezone: string) =>
  new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: 'numeric', minute: '2-digit' }).format(at);

export type Appointment = {
  event: CalendarDisplayEvent;
  start: number;
  end: number;
  local?: { id: string; originalDate?: string };
  generation?: string;
  cached: boolean;
};

/** Mirror the owner's visibility choices. A cached appointment is never proof of a free slot. */
export function appointments(state: CalendarState, now: number): Appointment[] {
  const sources = new Map(state.sources.filter(s => s.selected && state.selection.sourceIds.includes(s.id) &&
    s.state !== 'unavailable').map(s => [s.id, s]));
  const local = new Map(state.localEvents.map(e => [e.id, e]));
  return state.events.flatMap((event): Appointment[] => {
    if (event.taskId || event.contentId || event.routineId || event.status === 'cancelled' ||
        event.interval.kind !== 'instant' || event.warning) return [];
    const start = Date.parse(event.interval.start), end = Date.parse(event.interval.end);
    if (!Number.isFinite(start) || !(end > now && end > start)) return [];
    if (event.sourceId === 'local') {
      const row = local.get(event.id);
      if (!state.selection.showLocal || !row || row.value.state === 'cancelled' || row.excluded ||
          row.cancelledBySeries || row.problem) return [];
      return [{ event, start, end, local: { id: row.eventId, originalDate: row.originalDate }, cached: false }];
    }
    const source = sources.get(event.sourceId);
    if (!source || (source.cache && source.cache.generation !== source.generation)) return [];
    const checkedAt = Date.parse(source.cache?.checkedAt ?? '');
    const cached = source.state !== 'ready' || source.cache?.coverage !== 'complete' ||
      !Number.isFinite(checkedAt) || checkedAt > now || now - checkedAt > 300_000;
    return [{ event, start, end, generation: source.generation, cached }];
  }).sort((a, b) => a.start - b.start || a.end - b.end || a.event.id.localeCompare(b.event.id));
}

/** A confirmed timed entry is calendar evidence, never proof of attendance.
 * Keep the exact occurrence for navigation. Rank active conflicts by end time
 * and keep an expiring owner decision ahead of the calendar. */
export function focusAppointments(agenda: Appointment[], now: number, urgentDecision: boolean) {
  const active = agenda.filter(entry => entry.start <= now && now < entry.end &&
    entry.event.status === 'confirmed' && !entry.cached)
    .sort((a,b) => a.end - b.end || a.start - b.start || a.event.id.localeCompare(b.event.id));
  const current = urgentDecision ? undefined : active[0];
  const remaining = active.filter(item => item !== current);
  const currentSet = new Set(active);
  return { current, remaining, others:agenda.filter(item => !currentSet.has(item)) };
}

export function needsOwner(state: ApprovalState, attempts: AssignmentState['attempts'], epoch: string, now: number) {
  const seen = new Set<string>();
  return state.items.flatMap(item => {
    const attempt = attempts.find(a => a.id === item.conversationId && a.epoch === epoch &&
      a.connectionGeneration === item.connectionGeneration);
    if (!attempt || item.epoch !== epoch || seen.has(item.id)) return [];
    const expires = Math.min(item.snapshot.expiresAtMs, attempt.deadlineAt);
    const uncertain = item.action?.state === 'unknown' || item.action?.state === 'sending';
    if (!uncertain && (item.action || item.snapshot.status !== 'pending' || !(expires > now) ||
        assignmentTerminal(attempt.state) || attempt.stopReason || state.state !== 'ready')) return [];
    seen.add(item.id);
    return [{ id: item.id, attemptId: attempt.id, assignmentId: attempt.assignmentId, title: attempt.title,
      agent: attempt.agentName, expires, uncertain }];
  }).sort((a, b) => Number(a.uncertain) - Number(b.uncertain) || a.expires - b.expires);
}

function timestamp(day: string, time: string | undefined, timezone: string) {
  if (!day || !time) return;
  return reminderInstant({ date: day, time, timezone }).instant ?? undefined;
}
export function progress(task: Task) {
  const list = task.checklist ?? [];
  const step = list.find(item => !item.done);
  return { step, total: list.length, done: list.filter(item => item.done).length };
}

/** Advisory ranking only. Preserve plan order, actual deadlines and recorded checklist text. */
export function chooseFocus(today: Today, snapshot: Pick<Snapshot, 'tasks' | 'drafts'>, now: number,
    agenda: Appointment[] = [], boundary?: { start: number; title: string; activeTask?: string } | null) {
  const event = agenda.find(a => a.start > now && !a.cached);
  const upcoming = boundary === undefined && event ? { start: event.start, title: event.event.title } : boundary;
  const available = upcoming ? Math.max(0, Math.floor((upcoming.start - now) / 60000)) : Infinity;
  const planned = new Set([...today.planned, ...today.routines, ...today.attention, ...today.other]);
  const scheduled = new Set([...today.planned, ...today.routines, ...today.attention]);
  const late = new Set(today.overdue);
  const deferred: { task: SavedTask; start: number }[] = [];
  const options = today.ready.flatMap(task => {
    const value = task.value;
    if (value.trashed || !planned.has(task)) return [];
    const zone = value.timezone ?? today.timezone;
    const start = timestamp(value.planned, value.plannedTime, zone);
    if (value.planned && value.plannedTime && (start === undefined || start > now)) {
      if (start !== undefined) deferred.push({ task, start });
      return [];
    }
    const deadline = timestamp(value.due, value.dueTime, zone);
    const dueSoon = deadline !== undefined && deadline >= now &&
      deadline - now <= Math.max(60, (value.estimateMinutes ?? 0) + 15) * 60000;
    const checklist = progress(value);
    const stepMinutes = stepTime(checklist.step?.text);
    const stepOnly = !!upcoming && !!stepMinutes && stepMinutes + 5 <= available &&
      (!value.estimateMinutes || value.estimateMinutes + 5 > available);
    const minutes = stepOnly ? stepMinutes : value.estimateMinutes;
    const fits = !!minutes && minutes + 5 <= available;
    const reserved = !!boundary?.activeTask && boundary.activeTask === task.id;
    const inGap = fits && !!upcoming && scheduled.has(task);
    const resume = value.status === 'active' || !!value.checklist?.some(i => i.done);
    const rank = dueSoon ? 0 : late.has(task) ? 1 : reserved ? 2 : inGap ? (resume ? 3 : 4)
      : resume ? 5 : scheduled.has(task) ? 6 : 7;
    const reason = dueSoon ? `Due at ${clock(deadline, today.timezone)} · ${Math.ceil((deadline - now) / 60000)} min left`
      : late.has(task) ? `Past its deadline of ${value.due}${value.dueTime ? ' ' + value.dueTime + ' ' + zone : ''}`
      : reserved ? 'This is the time you set aside'
      : inGap ? `${stepOnly ? 'Finish this step' : 'Finish'} with ${available - minutes!} min to spare before ${upcoming.title || 'your next commitment'}.`
      : resume ? 'Pick up where you left off'
      : value.planned === today.date ? 'Next in your plan' : 'Ready to start';
    return [{ task, rank, reason, start, deadline, resume, stepOnly, minutes, ...checklist }];
  });
  options.sort((a, b) => a.rank - b.rank || (a.rank === 0 ? a.deadline! - b.deadline! : 0));
  deferred.sort((a, b) => a.start - b.start);
  const waiting = today.active.filter(t => !t.value.trashed &&
    (['waiting', 'blocked'].includes(t.value.status) || !!taskBlockers(t.value, snapshot.tasks).length));
  const draft = snapshot.drafts.filter(d => d.value.text.trim() || d.value.attachments.length)
    .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return { first: options[0], next: options[1], options, deferred, waiting, draft, available };
}
