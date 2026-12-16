import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultLayout, taskSchema, type Entity, type Snapshot, type Task } from '../packages/domain/contracts';
import { appendPlan, dependencyOptions, guidance, noteSteps, projectGuide, starterPlans } from '../apps/client/src/task-guide';

const date = '2026-12-15', deviceId = 'sample', updatedAt = date + 'T10:00:00Z';
const make = (id: string, patch: Partial<Task> = {}): Entity<Task> => ({ id, revision: 1, deviceId, updatedAt,
  value: { title: id, projectId: 'studio', notes: '', planned: date, due: '', status: 'open', ...patch } });
test('review only new note steps without rewriting the note or clearing checked work', () => {
  const notes = '- [x] Driver booked\n1. Location (15 min)\n2.   location   (15 min)\n- [ ] Check the sound (5 minutes)\n  • Test the camera';
  const previous = { id: crypto.randomUUID(), done: true, text: 'Test the camera' };
  const task = make('today', { notes, checklist: [previous] }).value;
  const patch = appendPlan(task, noteSteps(notes), true);
  const next = taskSchema.parse({ ...task, ...patch });
  assert.equal(task.checklist?.length, 1);
  assert.equal(next.notes, notes);
  assert.deepEqual(next.checklist?.[0], previous);
  assert.equal(next.checklist?.length, 3);
  assert.equal(next.estimateMinutes, 20);
  assert.equal(guidance(next, []).step?.text, 'Location (15 min)');
  assert.throws(() => appendPlan(next, noteSteps(notes), true), /space/);
});

test('keep estimates explicit, preserve a saved estimate and reject oversized additions atomically', () => {
  const task = make('today').value;
  const items = starterPlans[1].items.map(([text, minutes]) => ({ text, minutes }));
  assert.equal(appendPlan(task, items, false).estimateMinutes, undefined);
  assert.equal(appendPlan({ ...task, estimateMinutes: 12 }, items, true).estimateMinutes, undefined);
  assert.equal(appendPlan(task, [{ text: 'A', minutes: 10 },{ text: 'B' }], true).estimateMinutes, undefined);
  assert.equal(appendPlan(task, items, true).estimateMinutes, 52);
  assert.throws(() => appendPlan(task, Array.from({length:501}, (_,i) => ({ text: String(i) })), false));
});

test('prevent cycles of any depth, removed links and duplicate prerequisites', () => {
  const task = make('a', { dependencies: ['missing', 'e'] });
  const tasks = [task, make('b',{dependencies:['a']}), make('c',{dependencies:['b']}),
    make('d',{ dependencies: ['c'] }),make('e',{status:'done'}), make('f'), make('gone',{trashed:true})];
  assert.deepEqual(dependencyOptions(task.id, task.value, tasks).map(t => t.id), ['f']);
  assert.equal(guidance(task.value, tasks).ready,false);
  assert.deepEqual(guidance(task.value,tasks).blocked,[undefined]);
  assert.equal(guidance({ ...task.value, dependencies: ['e'] },tasks).ready,true);
});

test('project counts only current tasks and respects prerequisites outside the project and a future start', () => {
  const snapshot = {
    epoch: crypto.randomUUID(), deviceId, cursor: 0, routines: [], projects: [], drafts: [],
    layout: { value: { ...defaultLayout, timezone: 'UTC' }, revision: 1, deviceId, updatedAt, id: 'layout' },
    tasks: [make('blocked', { dependencies: ['outside'], estimateMinutes: 8 }), make('later',{ plannedTime: '12:00' }),
      make('now',{status:'active', estimateMinutes:15}),make('done',{status:'done',estimateMinutes:100}),
      make('skipped',{ status:'skipped' }),make('removed',{ trashed:true }),make('outside',{ projectId:'outside' })],
    capabilities: { assistant:false, voice:false, reason:'' },
  };
  const result = projectGuide(snapshot,'studio',Date.parse(updatedAt));
  assert.deepEqual([result.total, result.done, result.minutes, result.missing], [4,1,23,1]);
  assert.equal(result.first.task.id,'now');
  assert.equal(result.deferred[0].task.id,'later');
  assert.deepEqual(result.waiting.map(t=>t.id),['blocked']);
  assert.equal(projectGuide(snapshot,'another',Date.parse(updatedAt)).total,0);
});
