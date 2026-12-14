import { useState, type ReactNode } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { HomeResource } from '../../../packages/domain/home-library';
import type { SearchResult } from './search-workspace';

type Result = SearchResult | HomeResource;
type Match<T> = { row: T; date?: string };
type Group<T> = { id?: string; items: Match<T>[] };

function unique<T>(rows: T[], key: (row: T) => string) {
  const index = new Map<string, T | undefined>();
  for (const row of rows) {
    const id = key(row);
    index.set(id, index.has(id) ? undefined : row);
  }
  return index;
}

/** Apply after ranking and filtering. A series is a disclosure, never an openable source. */
export function routineGroups<T extends Result>(rows: T[], snapshot: Snapshot): Group<T>[] {
  const groups: Group<T>[] = [], series = new Map<string, Group<T>>();
  const occurrences = snapshot.taskState?.occurrences ?? [];
  if (!rows.length || !occurrences.length || !snapshot.taskState?.presentation) return rows.map(row => ({ items: [{ row }] }));
  const tasks = unique(snapshot.tasks, t => t.id), links = unique(occurrences, o => o.taskId);
  const slot = (o: typeof occurrences[number]) => JSON.stringify([o.routineId, o.date]);
  const dates = unique(occurrences, slot);
  for (const row of rows) {
    const ref = 'target' in row ? row.target : row.reference;
    const occurrence = links.get(ref.id), task = tasks.get(ref.id);
    // Only use original recurrence facts. Never guess from today's routine or a shared title.
    const rule = snapshot.taskState.presentation[ref.id]?.recurrence;
    if (ref.kind !== 'task' || ('availability' in row && row.availability !== 'current') ||
        !task || task.value.trashed || task.revision !== ref.revision || !occurrence?.routineId ||
        !occurrence.date || !occurrence.timezone || dates.get(slot(occurrence)) !== occurrence ||
        rule?.cadence !== 'daily' || rule.interval !== 1) {
      groups.push({ items: [{ row }] });
      continue;
    }
    const id = occurrence.routineId;
    let group = series.get(id);
    if (!group) { group = { id, items: [] }; series.set(id, group); groups.push(group); }
    group.items.push({ row, date: occurrence.date });
  }
  return groups;
}

/** Keep the selected occurrence mounted when returning from its original. */
function Dates<T extends Result>({ items, render, selected }: {
  items: Match<T>[]; render: (row: T, date?: string) => ReactNode; selected?: T;
}) {
  const active = !!selected && items.some(item => item.row === selected);
  const [open, setOpen] = useState(active);
  return <details className="routine-dates" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><strong>{items[0].row.title}</strong> <small>Daily Routine · {items.length} dates</small></summary>
    {(open || active) && <div>{items.map(item => render(item.row, item.date))}</div>}
  </details>;
}

export function routinePage<T extends Result>(groups: Group<T>[], limit: number, render: (row: T, date?: string) => ReactNode, selected?: T) {
  let date;
  if (selected) for (const group of groups) {
    const match = group.items.find(item => item.row === selected);
    if (match) { date = match.date; break; }
  }
  return {
    date,
    rows: groups.slice(0, limit).map(({ id, items }) => items.length > 1
      ? <Dates key={id} items={items} selected={selected} render={render}/>
      : render(items[0].row, items[0].date)),
    remaining: groups.slice(limit).reduce((total, group) => total + group.items.length, 0),
  };
}
