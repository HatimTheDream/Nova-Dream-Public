import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmedXp } from '../apps/client/src/confirmed-xp';
import type { TaskJournal } from '../apps/client/src/task-actions';
import type { Entity, Task } from '../packages/domain/contracts';
import type { TaskEvent } from '../packages/domain/tasks';

function change(id: string, from: Task['status'], to: Task['status'], xpDelta: number, revision = 2) {
  const at = '2026-12-13T11:00:00Z';
  const before: Entity<Task> = {
    id,
    revision: revision - 1,
    updatedAt: at,
    deviceId: 'original',
    value: { title: id, notes: '', status: from, planned: '', due: '' },
  };
  const after: Entity<Task> = { ...before, revision, value: { ...before.value, status: to } };
  const event: TaskEvent = { id: id + ':' + revision, taskId: id, at, from, to, xpDelta };
  return { before, after, event };
}

const done = change('task:x', 'open', 'done', 10);
const second = change('task:y', 'active', 'done', 10);
const reopened = change('task:x', 'done', 'open', -10, 3);

function batch(...rows: ReturnType<typeof change>[]) {
  const receipt: TaskJournal = {
    epoch: 'scope',
    label: 'Tasks updated',
    notice: 'Tasks updated',
    error: '',
    queue: [],
    undo: rows.map(({ before, after }) => ({ before, after })),
  };
  const events = rows.filter((row) => row.event.from !== row.event.to).map((row) => row.event);
  const saved = {
    epoch: 'scope',
    tasks: rows.map((row) => row.after),
    taskState: { events, occurrences: [], routineEvents: [], focus: [], earnedXp: 800 },
  };
  return { receipt, saved };
}

test('confirmed credit follows the original event and declines stale or partial results', () => {
  const { saved, receipt } = batch(done);
  assert.equal(confirmedXp(saved, receipt), 10);
  for (const patch of [
    { epoch: 'other' },
    { notice: '' },
    { error: 'conflict' },
    { queue: [{}] },
    { rejected: ['conflict'] },
    { undo: [] },
    { undo: [...receipt.undo, ...receipt.undo] },
  ]) {
    assert.equal(confirmedXp(saved, { ...receipt, ...patch } as TaskJournal), 0);
  }
  const mismatches: Partial<TaskEvent>[] = [
    { xpDelta: 0 },
    { xpDelta: -10 },
    { xpDelta: 20 },
    { xpDelta: NaN },
    { id: 'task:x:3' },
    { taskId: 'task:y' },
    { to: 'skipped' },
    { from: 'done' },
    { action: 'trash' },
  ];
  for (const patch of mismatches) {
    const result = { ...saved, taskState: { ...saved.taskState, events: [{ ...done.event, ...patch }] } };
    assert.equal(confirmedXp(result, receipt), 0);
  }
  assert.equal(confirmedXp({ ...saved, tasks: [] }, receipt), 0);
  assert.equal(confirmedXp({ ...saved, taskState: undefined }, receipt), 0);
});

test('malformed local undo pairs cannot crash the workspace or claim a stale revision', () => {
  const { saved, receipt } = batch(done);
  for (const undo of [
    null,
    {},
    [null],
    [{}],
    [{ before: {}, after: {} }],
    [{ before: done.before }],
    [{ before: { ...done.before, id: 'another' }, after: done.after }],
    [{ before: { ...done.before, revision: { toString: null } }, after: done.after }],
    [{ before: { ...done.before, revision: 0 }, after: done.after }],
    [{ before: { ...done.before, revision: 4 }, after: done.after }],
  ]) {
    assert.equal(confirmedXp(saved, { ...receipt, undo } as TaskJournal), 0);
  }
});

test('a confirmed reversal shows the actual signed adjustment', () => {
  const { saved, receipt } = batch(reopened);
  saved.taskState.events.push(done.event);
  assert.equal(confirmedXp(saved, receipt), -10);
});

test('bulk credit is net of reversals, unchanged tasks and explicit predecessor zeroes', () => {
  const legacy = change('task:legacy', 'open', 'done', 0);
  const unchanged = change('task:kept', 'done', 'done', 0);
  const { saved, receipt } = batch(done, second, legacy, unchanged);
  saved.taskState.events.reverse();
  const original = structuredClone({ saved, receipt });
  assert.equal(confirmedXp(saved, receipt), 20);
  assert.equal(confirmedXp(saved, receipt), 20);
  assert.deepEqual({ saved, receipt }, original);
  const undo = batch(reopened, change('task:y', 'done', 'active', -10, 3));
  assert.equal(confirmedXp(undo.saved, undo.receipt), -20);
  const net = batch(reopened, second);
  assert.equal(confirmedXp(net.saved, net.receipt), 0);
});

test('a stale, truncated or ambiguous batch never displays a partial credit', () => {
  const unchanged = change('task:kept', 'done', 'done', 0);
  const { saved, receipt } = batch(done, second, unchanged);
  for (const events of [[done.event], [second.event, done.event, done.event]]) {
    assert.equal(confirmedXp({ ...saved, taskState: { ...saved.taskState, events } }, receipt), 0);
  }
  saved.tasks[2] = { ...unchanged.after, revision: 3 };
  assert.equal(confirmedXp(saved, receipt), 0);
});

test('a batch at the selection limit verifies every task, including the oldest event', () => {
  const rows = Array.from({ length: 500 }, (_, i) => change('task:' + i, 'open', 'done', 10));
  const { saved, receipt } = batch(...rows);
  assert.equal(confirmedXp(saved, receipt), 5000);
  saved.taskState.events.shift();
  assert.equal(confirmedXp(saved, receipt), 0);
});
