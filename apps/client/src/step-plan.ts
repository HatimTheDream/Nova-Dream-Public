import type { Task, Entity } from '../../../packages/domain/contracts';

type Item = Entity<Task>;
const suffix = /(?:^|\s)\((\d{1,4})\s*min(?:ute)?s?\)\s*$/i;

/** Only an explicit trailing duration is a step estimate. A time of day,
 * item number or a sentence about how long to wait isn't a duration. */
export function stepTime(text?: string) {
  const minutes = Number(text?.match(suffix)?.[1]);
  if (minutes > 0 && minutes <= 1440 && text?.replace(suffix,'').trim()) return minutes;
}

export function stepKey(text: string) {
  return (stepTime(text) ? text.replace(suffix,'') : text).trim().replace(/\s+/g,' ').toLowerCase();
}

export function nextPiece(value: Task) {
  const remaining = value.checklist?.filter(s => !s.done) ?? [];
  const step = remaining[0], minutes = stepTime(step?.text);
  const durations = remaining.map(s => stepTime(s.text));
  const left = durations.length && durations.every(Boolean) ? durations.reduce<number>((n,v) => n + v!,0) : undefined;
  return { step, minutes, left };
}

/** A task can remove its own prerequisite. It cannot clear another one, accept
 * work, change a waiting status, or bring a task forward in the calendar. */
export function clearsLastPrerequisite(id: string | undefined, tasks: readonly Item[]) {
  if (!id) return [];
  const done = new Set(tasks.filter(t => t.value.status === 'done' && !t.value.trashed).map(t => t.id));
  return tasks.filter(t => t.id !== id && !t.value.trashed && ['open','active'].includes(t.value.status) &&
    t.value.dependencies?.includes(id) && t.value.dependencies.every(key => key === id || done.has(key)));
}
