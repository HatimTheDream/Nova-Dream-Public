import test from 'node:test';
import assert from 'node:assert/strict';
import type { Entity, Task } from '../packages/domain/contracts';
import type { CalendarTaskRow } from '../apps/client/src/task-calendar-rows';
import { allVisible, selectedRows, todayLists } from '../apps/client/src/today-list';

function task(id: string, status: Task['status'] = 'open'): Entity<Task> {
  return { id, revision: 1, deviceId: 'test', updatedAt: '2026-10-19T15:00:00Z',
    value: { title: id, status, planned: '', due: '', notes: '' } };
}
function event(key: string, group: CalendarTaskRow['group']): CalendarTaskRow {
  const date = '2026-10-19';
  return { key, group, date, last: date, event: { id: key, title: key, sourceId: 'local',
    notes: '', location: '', status: 'confirmed', interval: { kind: 'date', start: date, end: '2026-10-20' } } };
}

test('Hide finished pages the work that is left without losing the saved order or a routine', () => {
  const saved = Array.from({ length: 60 }, (_, i) => task(String(i), 'done'));
  const tasks = [...saved, task('walk'), task('one', 'active'), task('two', 'waiting'), task('three')];
  const open = todayLists(tasks, new Set(['walk']), [], () => false, { ...allVisible, todos: true }, 2);
  assert.deepEqual(open.todos.tasks.map(t => t.id), ['one', 'two']);
  assert.equal(open.todos.left, 3);
  assert.equal(open.todos.done, 60);
  assert.equal(open.todos.more, 1);
  assert.equal(open.routines.tasks[0].id, 'walk');
  const restored = todayLists(tasks, new Set(['walk']), [], () => false, allVisible, 63);
  assert.deepEqual(restored.todos.tasks, tasks.filter(t => t.id !== 'walk'));
  assert.equal(restored.todos.more, 0);
});

test('calendar items count with their own group and hiding a skipped routine leaves the other group intact', () => {
  const rows = [event('done', 'One-offs'), event('later', 'Daily'), event('earlier', 'Daily')];
  const result = todayLists([task('read', 'skipped')], new Set(['read']), rows,
    row => row.key !== 'later', { ...allVisible, routines: true }, 50);
  assert.deepEqual(result.routines, { hidden: true, left: 1, done: 1, skipped: 1, more: 0, tasks: [], events: [rows[1]] });
  assert.equal(result.todos.done, 1);
  assert.deepEqual(result.todos.events, [rows[0]]);
});

test('selection dispatch excludes hidden, deleted, replaced and unselected tasks', () => {
  const chosen = new Map([['hidden', 1], ['deleted', 1], ['edited', 1], ['same', 1]]);
  const unchanged = task('same');
  const visible = [task('new'), { ...task('edited'), revision: 2 }, unchanged];
  assert.deepEqual(selectedRows(visible, chosen), [unchanged]);
  assert.deepEqual(selectedRows([], chosen), []);
});
