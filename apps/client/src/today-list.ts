import type { Entity, Task } from '../../../packages/domain/contracts';
import type { CalendarTaskRow } from './task-calendar-rows';

export type TodayGroupKey = 'todos' | 'routines';
export const allVisible = { todos: false, routines: false };
export const isFinished = (status: Task['status']) => status === 'done' || status === 'skipped';

function group(hidden: boolean) {
  return { hidden, left: 0, done: 0, skipped: 0, more: 0, tasks: [] as Entity<Task>[], events: [] as CalendarTaskRow[] };
}
export type TodayGroup = ReturnType<typeof group>;

function include(list: TodayGroup, status: Task['status']) {
  if (status === 'done') list.done++;
  else if (status === 'skipped') list.skipped++;
  else list.left++;
  return !list.hidden || !isFinished(status);
}

// Each column gets a page. Apply visibility first so a long run of completed
// tasks never pushes the next open item or the first routine off the screen.
export function todayLists(
  rows: Entity<Task>[],
  daily: ReadonlySet<string>,
  events: CalendarTaskRow[],
  completed: (row: CalendarTaskRow) => boolean,
  hidden: Record<TodayGroupKey, boolean>,
  limit: number
) {
  const todos = group(hidden.todos);
  const routines = group(hidden.routines);
  for (const task of rows) {
    const list = daily.has(task.id) ? routines : todos;
    if (!include(list, task.value.status)) continue;
    if (list.tasks.length < limit) list.tasks.push(task);
    else list.more++;
  }
  for (const row of events) {
    const list = row.group === 'Daily' ? routines : todos;
    if (include(list, completed(row) ? 'done' : 'open')) list.events.push(row);
  }
  return { todos, routines };
}

export function selectedRows(shown: Entity<Task>[], selected: ReadonlyMap<string, number>) {
  return shown.filter(task => selected.get(task.id) === task.revision);
}
