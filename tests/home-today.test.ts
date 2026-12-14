import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout, type Entity, type Snapshot, type Task } from '../packages/domain/contracts';
import type { TaskState } from '../packages/domain/tasks';
import { homePlanChanges, homeQuickTask, homeTodayState, newHomePlan, readHomePlan, readHomeQuick, taskEstimate } from '../apps/client/src/home-today-state';
import { createTaskActions, type TaskJournal } from '../apps/client/src/task-actions';
import { planDayBrief } from '../apps/client/src/assistant-day';

const now = Date.parse('2026-10-19T23:00:00Z');
const entity = <T>(id: string, value: T, revision = 1): Entity<T> => ({ id, value, revision, deviceId: 'fixture', updatedAt: new Date(now).toISOString() });
const task = (id: string, value: Partial<Task> = {}) => entity<Task>(id, { title: id, notes: '', status: 'open', planned: '2026-10-19', due: '', ...value });
const state = (): TaskState => ({ occurrences: [], events: [], routineEvents: [], focus: [], earnedXp: 0, presentation: {} });
const snapshot = (tasks: Entity<Task>[], taskState = state()): Snapshot => ({
 epoch: crypto.randomUUID(), cursor: 0, deviceId: 'fixture', layout: entity('layout', { ...defaultLayout, timezone: 'America/Los_Angeles' }),
 tasks, taskState, drafts: [], projects: [], capabilities: { assistant: false, voice: false, reason: '' },
});
function occurrence(data: TaskState, id: string, date: string, cadence: 'daily' | 'weekly' = 'daily', interval = 1, timezone = 'America/Los_Angeles') {
 data.occurrences.push({ taskId: id, routineId: `routine:${id}`, templateRevision: 1, date, timezone, kind: 'task' });
 data.presentation![id] = { recurrence: { cadence, interval } };
}

test('the day suggestion includes only planned unfinished titles and estimates from the chosen project', () => {
 const data = state();
 occurrence(data, 'daily', '2026-10-19');
 const source = snapshot([
  task('chosen', { projectId:'selected', title:'Finish "intro"\nthen read', notes:'private note', estimateMinutes:20 }),
  task('other', { projectId:'elsewhere' }), task('daily', { projectId:'selected' }),
  task('work-only', { projectId:'work' }), task('removed', { projectId:'deleted' }), task('lost', { projectId:'unknown' }),
  task('unplanned', { planned:'', projectId:'selected' }), task('done', { status:'done', projectId:'selected' }),
  task('tomorrow', { planned:'2026-10-20', projectId:'selected' }),
 ], data);
 source.projects = ['selected','elsewhere','work','deleted'].map(id => entity(id, {name:id, purpose:'', space:id === 'work' ? 'work' as const : 'chat' as const}));
 source.projectOrganization = [{projectId:'deleted',deleted:true}] as Snapshot['projectOrganization'];
 const original = structuredClone(source);
 const text = planDayBrief(source, now, 'selected');
 assert.ok(text.includes(JSON.stringify(source.tasks[0].value.title) + ' (20 min)'));
 assert.doesNotMatch(text, /private note|other|daily|unplanned|done|tomorrow/);
 assert.equal(text.split('\n').length, 2);
 assert.match(planDayBrief(source, now), /"other"/);
 for (const id of [undefined,'work','deleted','unknown']) assert.doesNotMatch(planDayBrief(source, now, id), /work-only|removed|lost/);
 assert.doesNotMatch(planDayBrief(source, now, 'empty'), /Finish|other/);
 assert.deepEqual(source,original);
});

test('the planning prompt states its limit and uses the home day, including near midnight', () => {
 const source = snapshot(Array.from({length:15},(_,i) => task('item'+i)));
 const before = planDayBrief(source, Date.parse('2026-10-20T06:59:00Z'));
 assert.match(before, /first 12 of 15/);
 assert.equal(before.split('\n').length,13);
 assert.doesNotMatch(planDayBrief(source, Date.parse('2026-10-20T07:01:00Z')), /item/);
});

test('purpose-built Today preserves shared membership, original cadence, order and real completion identity without rewriting history', () => {
 const data = state();
 const missed = Array.from({ length: 830 }, (_, i) => { const id = `missed:${i}`;occurrence(data, id, '2026-10-18');return task(id, { status: 'active', planned: '2026-10-19', due: '2026-10-18' }); });
 occurrence(data, 'daily', '2026-10-19');occurrence(data, 'weekly', '2026-10-18', 'weekly');occurrence(data, 'interval', '2026-10-18', 'daily', 2);
 occurrence(data, 'completed-history', '2026-10-18');data.presentation!['completed-history'].completedAt = new Date(now).toISOString();
 data.orders = [{ date: '2026-10-19', timezone: 'America/Los_Angeles', revision: 1, taskIds: ['weekly', 'ordinary', 'daily', 'completed-history', 'interval'] }];
 const source = snapshot([...missed, task('ordinary', { planned: '', bucket: 'anytime', estimateMinutes: 25 }), task('daily'), task('weekly', { planned: '2026-10-18', due: '2026-10-18' }), task('interval', { planned: '2026-10-18' }), task('completed-history', { status: 'done', planned: '2026-10-18' })], data);
 const before = structuredClone(source), today = homeTodayState(source, now);
 assert.deepEqual(today.tasks.map(t => t.id), ['weekly', 'ordinary', 'daily', 'completed-history', 'interval']);
 assert.deepEqual(today.routines.map(t => t.id), ['daily', 'completed-history']);
 assert.deepEqual(today.overdue.map(t => t.id), ['weekly']);
 assert.deepEqual(taskEstimate(today.tasks), { minutes: 25, missing: 3 });
 assert.ok(!today.candidates.some(t => ['daily', 'completed-history'].includes(t.id)));
 assert.deepEqual(homeTodayState(source, Date.parse('2026-10-20T07:00:00Z')).tasks.map(t => t.id).sort(), ['interval', 'ordinary', 'weekly']);
 assert.deepEqual(source, before);
});

test('Today uses original daily timezone while planning dates and deadlines stay distinct', () => {
 const data = state();occurrence(data, 'tokyo', '2026-10-20', 'daily', 1, 'Asia/Tokyo');
 const source = snapshot([task('tokyo', { planned: '2026-10-20' }), task('future-deadline', { planned: '2026-10-23', due: '2026-10-18' })], data);
 assert.deepEqual(homeTodayState(source, now).tasks.map(t => t.id), ['tokyo']);
 assert.deepEqual(homeTodayState(source, now).overdue.map(t => t.id), ['future-deadline']);
});

test('Plan Today changes only explicit exact revisions, preserves deadlines, timezone, dependencies and all other fields', () => {
 const data = state();occurrence(data, 'daily', '2026-10-19');
 const source = snapshot([task('future', { planned: '2026-10-25', plannedTime: '15:30', due: '2026-10-24', dueTime: '18:00', timezone: 'Asia/Tokyo', dependencies: ['parent'], notes: 'Keep', estimateMinutes: 60 }), task('today'), task('daily')], data);
 const plan = newHomePlan(source, now);plan.changes = [{ id: 'future', revision: 1, selected: true }, { id: 'today', revision: 1, selected: false }];
 const changes = homePlanChanges(plan, source, now);
 assert.deepEqual(changes[0], { task: source.tasks[0], value: { ...source.tasks[0].value, planned: '2026-10-19' } });
 assert.deepEqual(changes[1].value, { ...source.tasks[1].value, planned: '', plannedTime: '', bucket: 'anytime' });
 assert.throws(() => homePlanChanges({ ...plan, changes: [{ id: 'daily', revision: 1, selected: true }] }, source, now), /no longer available/);
 assert.throws(() => homePlanChanges(plan, { ...source, epoch: 'other' }, now), /workspace/);
 assert.throws(() => homePlanChanges(plan, source, now + 86400000), /day/);
 assert.throws(() => homePlanChanges(plan, { ...source, tasks: source.tasks.map(t => ({ ...t, revision: 2 })) }, now), /changed/);
 assert.deepEqual(readHomePlan(JSON.stringify(plan)), plan);
 assert.equal(readHomePlan(JSON.stringify({ ...plan, changes: [plan.changes[0], plan.changes[0]] })), undefined);
});

test('the saved plan, not the whole backlog or the pending dialog, determines remaining minutes', () => {
 let source = snapshot(Array.from({ length: 12 }, (_, i) => task(String(i), { planned: '', bucket: 'anytime', estimateMinutes: 20 })));
 const apply = (ids: string[], selected: boolean) => {
  const plan = newHomePlan(source, now);
  plan.changes = ids.map(id => ({ id, revision: source.tasks.find(t => t.id === id)!.revision, selected }));
  const changes = homePlanChanges(plan, source, now);
  source = { ...source, tasks: source.tasks.map(item => {
   const changed = changes.find(change => change.task.id === item.id);
   return changed ? { ...item, revision: item.revision + 1, value: changed.value } : item;
  }) };
 };
 const check = (count: number) => {
  const state = homeTodayState(structuredClone(source), now);
  assert.equal(state.planned.length, count);
  assert.equal(state.other.length, 12 - count);
  assert.deepEqual(taskEstimate(state.planned), { minutes: 20 * count, missing: 0 });
  assert.equal(new Set([...state.planned, ...state.other].map(t => t.id)).size, 12);
 };
 check(0);apply(['0', '1', '2'], true);check(3);apply(['0'], false);check(2);
 assert.equal(source.tasks[0].value.bucket, 'anytime');
 const tomorrow = homeTodayState(source, Date.parse('2026-10-20T07:00:00Z'));
 assert.equal(tomorrow.planned.length, 0);
 assert.equal(tomorrow.other.length, 12);
});

test('separate unplanned deadlines and active work, retain same-day completion and original daily cadence', () => {
 const data = state();occurrence(data, 'missed', '2026-10-18');occurrence(data, 'routine', '2026-10-19');
 data.presentation!.finished = { completedAt: new Date(now).toISOString() };
 const source = snapshot([
  task('later', { planned: '2026-10-26', due: '2026-10-17' }),
  task('doing', { planned: '', status: 'active' }),
  task('anytime', { planned: '', bucket: 'anytime' }),
  task('tokyo', { planned: '', due: '2026-10-20', dueTime: '16:00', timezone: 'Asia/Tokyo' }),
  task('finished', { status: 'done', planned: '', estimateMinutes: 30 }),
  task('earlier', { planned: '2026-10-18' }),
  task('routine', { estimateMinutes: 60 }), task('missed', { due: '2026-10-18' }),
  task('scheduled', { due: '2026-10-18' }), task('deleted', { trashed: true, due: '2026-10-18' }),
 ], data);
 const before = structuredClone(source);
 const s = homeTodayState(source, now);
 const ids = (rows: Entity<Task>[]) => rows.map(row => row.id).sort();
 assert.deepEqual(ids(s.planned), ['finished', 'scheduled']);
 assert.deepEqual(taskEstimate(s.planned), { minutes: 0, missing: 1 });
 assert.deepEqual(ids(s.routines), ['routine']);
 assert.deepEqual(ids(s.attention), ['doing', 'later', 'tokyo']);
 assert.deepEqual(ids(s.other), ['anytime', 'earlier']);
 assert.deepEqual(ids(s.overdue), ['later', 'scheduled']);
 assert.deepEqual(source, before);
});

test('original queue keeps partial confirmations and retries only the exact remaining plan request', async () => {
 const source = snapshot([task('first', { planned: '' }), task('second', { planned: '' })]), plan = newHomePlan(source, now);
 plan.changes = source.tasks.map(t => ({ id: t.id, revision: t.revision, selected: true }));
 let kept: TaskJournal | undefined, unknown = true;const sent: any[] = [];
 const make = () => createTaskActions({ epoch: source.epoch, initial: kept, persist(value) { kept = structuredClone(value);return true; }, changed() {}, async refresh() {}, async commit(command) {
  sent.push(structuredClone(command));if (command.entityId === 'second' && unknown) throw Error('Connection closed after sending');
  return { ...source.tasks.find(t => t.id === command.entityId)!, revision: command.expectedRevision + 1, value: command.payload as Task };
 } });
 assert.equal(await make().run(homePlanChanges(plan, source, now), 'Plan saved'), false);
 assert.equal(kept!.undo.length, 1);assert.equal(kept!.queue.length, 1);const remaining = structuredClone(kept!.queue[0].command);
 unknown = false;assert.equal(await make().retry(), true);
 assert.deepEqual(sent.map(c => c.entityId), ['first', 'second', 'second']);assert.deepEqual(sent[2], remaining);
 assert.equal(kept!.queue.length, 0);assert.equal(kept!.undo.length, 2);
});

test('quick capture keeps its original stable ID and refuses to duplicate a saved task', () => {
 const source = snapshot([]), quick = { id: 'task:' + crypto.randomUUID(), title: '  Keep this exact draft  ' };
 assert.deepEqual(readHomeQuick(JSON.stringify(quick)), quick);
 const original = homeQuickTask(quick, source, now);
 assert.equal(original.id, quick.id);assert.equal(original.revision, 0);assert.equal(original.value.planned, '2026-10-19');assert.equal(original.value.due, '');
 assert.equal(original.value.title, 'Keep this exact draft');
 assert.throws(() => homeQuickTask(quick, { ...source, tasks: [{ ...original, revision: 1 }] }, now), /already has/);
 assert.equal(readHomeQuick('{"id":"other","title":"keep"}'), undefined);
});
