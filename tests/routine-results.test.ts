import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultLayout, type Entity, type Snapshot, type Task } from '../packages/domain/contracts';
import type { TaskState } from '../packages/domain/tasks';
import type { HomeResource } from '../packages/domain/home-library';
import { defaultSearchFilters, searchMatches, searchProjection } from '../apps/client/src/search-workspace';
import { routineGroups, routinePage } from '../apps/client/src/routine-results';

function fixture() {
  const epoch = crypto.randomUUID(), deviceId = 'test', timezone = 'Pacific/Auckland';
  const day = (n: number) => new Date(Date.UTC(2026, 11, 13 - n)).toISOString().slice(0, 10);
  const tasks: Entity<Task>[] = Array.from({ length: 32 }, (_, n) => ({
    id: 'task:' + n, revision: 1, deviceId, updatedAt: day(n) + 'T12:00:00Z',
    value: { title: n === 31 ? 'Morning walk route planning' : 'Morning walk', notes: '', status: 'open', planned: day(0), due: '' },
  }));
  const taskState: TaskState = { occurrences: [], events: [], routineEvents: [], focus: [], earnedXp: 0, presentation: {} };
  for (const [n, task] of tasks.slice(0, 31).entries()) {
    taskState.occurrences.push({ taskId: task.id, routineId: 'walk', templateRevision: 1, date: day(n), timezone, kind: 'habit' });
    taskState.presentation![task.id] = { recurrence: { cadence: 'daily', interval: 1 } };
  }
  const snapshot: Snapshot = { epoch, deviceId, cursor: 0, layout: { id: 'layout', revision: 1, updatedAt: tasks[0].updatedAt, deviceId, value: defaultLayout },
    tasks, taskState, drafts: [], projects: [], capabilities: { assistant: false, voice: false, reason: '' } };
  const sources: HomeResource[] = tasks.map(task => ({ reference: { kind: 'task', id: task.id, revision: task.revision },
    title: task.value.title, subtitle: 'Task', availability: 'current', updatedAt: task.updatedAt }));
  return { snapshot, taskState, sources, day, rows: searchMatches(searchProjection(snapshot), 'walk', defaultSearchFilters) };
}

test('display grouping retains exact filtered originals, rank and occurrence dates in Search and Library', () => {
  const { snapshot, rows, sources, day } = fixture(), before = structuredClone(snapshot);
  for (const list of [rows, sources]) {
    const groups = routineGroups<(typeof rows | typeof sources)[number]>(list, snapshot);
    assert.deepEqual(groups.map(g => g.items.length), [31, 1]);
    assert.equal(groups[1].items[0].row, list[31]);
    groups[0].items.forEach((item, n) => { assert.equal(item.row, list[n]); assert.equal(item.date, day(n)); });
    const [one, two] = [1, 2].map(limit => routinePage(groups, limit, row => row.title));
    assert.equal(one.remaining, 1);
    assert.equal(two.remaining, 0);
    assert.equal(two.rows[1], 'Morning walk route planning');
    assert.equal(routinePage([...groups].reverse(), 1, row => row.title).remaining, 31);
  }
  assert.deepEqual(snapshot, before);
});

test('a collapsed series defers rendering until opened and restores the selected original after navigation', () => {
  const { snapshot, rows, day } = fixture();
  const groups = routineGroups(rows, snapshot);
  const display = (selected?: typeof rows[number]) => {
    const page = routinePage(groups, 20, (row, date) => createElement('button', { key: row.target.id }, date, row.target.id), selected);
    return { html: renderToStaticMarkup(createElement('div', {}, page.rows)), date: page.date };
  };
  const folded = display(), opened = display(rows[27]);
  assert.match(folded.html, /<summary>.*31 dates/);
  assert.doesNotMatch(folded.html, /task:27/);
  assert.match(folded.html, /task:31/);
  assert.equal(opened.date, day(27));
  assert.equal((opened.html.match(/<button/g) ?? []).length, 32);
  assert.ok(opened.html.includes(day(27) + 'task:27'));
});

test('only unambiguous daily matches at the exact saved revision can share a disclosure', () => {
  const { snapshot, rows, taskState: state, sources } = fixture();
  state.occurrences.push({ ...state.occurrences[0], routineId: 'other' });
  state.occurrences[2].date = state.occurrences[1].date;
  snapshot.tasks[3].revision++;
  delete state.presentation!['task:4'];
  state.presentation!['task:5'].recurrence!.cadence = 'weekly';
  state.presentation!['task:6'].recurrence!.interval = 2;
  snapshot.tasks[7].value.trashed = true;
  snapshot.tasks.push(snapshot.tasks[8]);
  state.occurrences[9].routineId = state.occurrences[10].routineId = 'same-title';
  const groups = routineGroups(rows, snapshot);
  assert.deepEqual(groups.slice(0, 9).map(g => g.id), Array(9).fill(undefined));
  assert.deepEqual(groups.slice(9).map(g => g.items.length), [2, 20, 1]);
  sources[11].availability = 'changed';
  assert.equal(routineGroups(sources, snapshot)[10].id, undefined);
  assert.equal(routineGroups(rows, { ...snapshot, taskState: undefined }).length, rows.length);
});

test('older matching notes survive, and filters exclude nonmatching history before grouping', () => {
  const { snapshot, day } = fixture();
  snapshot.tasks[27].value.notes = 'Blue bridge';
  snapshot.tasks[27].value.status = 'done';
  const all = searchProjection(snapshot);
  const [match] = searchMatches(all, 'blue bridge', defaultSearchFilters);
  const group = routineGroups([match], snapshot)[0];
  assert.equal(group.items[0].date, day(27));
  assert.equal(group.items[0].row.target.id, 'task:27');
  const active = searchMatches(all, 'walk', { ...defaultSearchFilters, status: 'active' });
  assert.equal(routineGroups(active, snapshot)[0].items.length, 30);
});
