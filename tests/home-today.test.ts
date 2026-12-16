import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout, type Entity, type Snapshot, type Task } from '../packages/domain/contracts';
import type { TaskState } from '../packages/domain/tasks';
import { homePlanChanges, homeQuickTask, homeTodayState, newHomePlan, readHomePlan, readHomeQuick, taskEstimate } from '../apps/client/src/home-today-state';
import { createTaskActions, type TaskJournal } from '../apps/client/src/task-actions';
import { dayOptions, draftSelection, planDayBrief } from '../apps/client/src/assistant-day';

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

test('reviewed day options expose only titles and estimates, and use the selected time and tasks in Today order', () => {
 const data = state(), projectId = 'private-project';
 data.orders = [{ date: '2026-10-19', timezone: 'America/Los_Angeles', revision: 1, taskIds: ['omit', 'first-id', 'second-id'] }];
 const title = 'Print "draft"\nthen file it';
 const source = snapshot([
  task('second-id', { projectId, title: 'Pack supplies' }),
  task('first-id', { projectId, title, estimateMinutes: 45, notes: 'private note', dependencies: ['private-link'],
   due: '2026-10-21', dueTime: '17:30', plannedTime: '14:00', timezone: 'Europe/Paris' }),
  task('omit', { projectId, title: 'Excluded title', estimateMinutes: 80 }),
  task('outside', { title: 'Different project', estimateMinutes: 90 }),
 ], data);
 source.projects = [entity(projectId, { name: 'Internal project', purpose: 'Private purpose' })];
 const original = structuredClone(source);
 const shown = dayOptions(source, now, projectId);
 assert.deepEqual(shown.items, [
  { id: 'omit', revision: 1, title: 'Excluded title', minutes: 80 },
  { id: 'first-id', revision: 1, title, minutes: 45 },
  { id: 'second-id', revision: 1, title: 'Pack supplies', minutes: 0 },
 ]);
 const selected = new Set(['second-id', 'outside', 'first-id']);
 const text = planDayBrief(source, now, projectId, { shown, selected, time: 30 });
 assert.match(text, /45 min estimated for 1 of 2 tasks\. I have 30 min\./);
 assert.match(text, /up to 30 min on the first task/);
 assert.deepEqual(text.split('\n').slice(1), ['• ' + JSON.stringify(title) + ' (45 min)', '• "Pack supplies"']);
 assert.doesNotMatch(text, /Excluded|Different|private|Internal|first-id|second-id|2026-10-21|17:30|14:00|Paris|80 min|90 min/i);
 assert.deepEqual(source, original);
});

test('unchecking all reviewed work shares no tasks, even when a time was supplied', () => {
 const source = snapshot([task('hidden', { estimateMinutes: 55 })]);
 const shown = dayOptions(source, now);
 for (const time of [0, 15]) {
  const empty = planDayBrief(source, now, undefined, { shown, selected: new Set(), time });
  assert.doesNotMatch(empty, /hidden|55 min|•/);
  assert.match(empty, /Leave my schedule unchanged/);
  if (time) assert.match(empty, /^I have 15 min\. Ask what I want to finish today\./);
  else assert.equal(empty, planDayBrief(snapshot([]), now));
 }
});

test('a review must still match the exact revision, project, workspace, device, day and planning zone', () => {
 const source = snapshot([task('same-title', { projectId: 'project' })]);
 source.projects = [entity('project', { name: 'Project', purpose: '' })];
 const shown = dayOptions(source, now, 'project');
 const review = { shown, selected: new Set(['same-title']), time: 0 };
 const brief = (s: Snapshot, at = now) => planDayBrief(s, at, 'project', review);
 const changed = /plan changed/i;
 assert.match(brief(source, Date.parse('2026-10-20T06:59:59Z')), /"same-title"/);
 assert.throws(() => brief(source, Date.parse('2026-10-20T07:00:00Z')), changed);
 assert.throws(() => brief({ ...source, tasks: [{ ...source.tasks[0], revision: 2 }] }), changed);
 assert.throws(() => brief({ ...source, epoch: 'other' }), changed);
 assert.throws(() => brief({ ...source, deviceId: 'another-device' }), changed);
 // These changes preserve the visible titles and day. The old review is still out of scope.
 assert.throws(() => planDayBrief(source, now, undefined, review), changed);
 const otherZone = structuredClone(source);
 otherZone.layout.value.timezone = 'America/Vancouver';
 assert.equal(dayOptions(otherZone, now, 'project').date, shown.date);
 assert.throws(() => brief(otherZone), changed);
});

test('the day brief calculates only the remaining estimates in Today order, including after reopening', () => {
 const data = state(), at = new Date(now).toISOString();
 data.presentation = { delivered: { completedAt: at }, postponed: { skippedAt: at } };
 data.orders = [{ date: '2026-10-19', timezone: 'America/Los_Angeles', revision: 1, taskIds: ['delivered','postponed','write','edit','send'] }];
 const source = snapshot([
  task('edit', {estimateMinutes: 15}), task('write', {status: 'active', estimateMinutes: 40, due: '2026-10-21', dueTime: '12:45', plannedTime: '10:15', timezone: 'Europe/London', notes: 'confidential'}),
  task('delivered', {status: 'done', estimateMinutes: 30}), task('postponed', {status: 'skipped', estimateMinutes: 90}), task('send', {estimateMinutes: 0}),
 ], data);
 assert.equal(homeTodayState(source, now).planned.length, 5);
 const text = planDayBrief(source, now);
 assert.match(text, /55 min estimated for 2 of 3 tasks/);
 assert.match(text, /up to 40 min/);
 assert.deepEqual(text.split('\n').slice(1), ['• "write" (40 min)', '• "edit" (15 min)', '• "send"']);
 assert.doesNotMatch(text, /delivered|postponed|2026-10-21|12:45|10:15|London|confidential/);
 source.tasks[2] = task('delivered', {estimateMinutes: 30});
 const reopened = planDayBrief(source, now);
 assert.match(reopened, /85 min estimated for 3 of 4 tasks/);
 assert.match(reopened, /up to 30 min/);
});

test('unestimated work and empty plans ask for direction without inferring free time or exposing excluded work', () => {
 const unknown = planDayBrief(snapshot([task('draft'), task('review', {estimateMinutes: 0})]), now);
 assert.match(unknown, /No estimates yet/);
 assert.match(unknown, /how long the first task/);
 assert.doesNotMatch(unknown, /\d+ min/);
 const empty = planDayBrief(snapshot([]), now);
 assert.equal(empty, planDayBrief(snapshot([task('hidden', {projectId:'unavailable', estimateMinutes: 999}), task('removed', {trashed:true})]), now));
 for (const prompt of [unknown, empty]) {
  assert.match(prompt, /how much time I have/);
  assert.match(prompt, /Leave my schedule unchanged/);
 }
});

test('the planning prompt totals only its visible tasks and uses the home day, including near midnight', () => {
 const source = snapshot(Array.from({length:15},(_,i) => task('item'+(10+i), {estimateMinutes: i < 12 ? 5 : 900})));
 const before = planDayBrief(source, Date.parse('2026-10-20T06:59:00Z'));
 assert.match(before, /first 12 of 15/);
 assert.match(before, /60 min estimated/);
 assert.doesNotMatch(before, /900|item22|item23|item24/);
 assert.equal(before.split('\n').length,13);
 const shown = dayOptions(source, now);
 assert.equal(shown.count, 15);
 assert.equal(shown.items.length, 12);
 const all = new Set(source.tasks.map(item => item.id));
 assert.equal(planDayBrief(source, now, undefined, { shown, selected: all, time: 0 }), before);
 const one = planDayBrief(source, now, undefined, { shown, selected: new Set(['item10', 'item22']), time: 60 });
 assert.match(one, /this unfinished task\. 5 min estimated\. I have 60 min\./);
 assert.match(one, /up to 5 min/);
 assert.doesNotMatch(one, /first 12|item22|900/);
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

test('fitting a draft narrows checked estimates in Today order and skips fixed, blocked and missing estimates', () => {
  const source = snapshot([
    task('first', { estimateMinutes: 15 }),
    task('large', { estimateMinutes: 45 }),
    task('no-estimate'),
    task('later', { plannedTime: '19:30', estimateMinutes: 5 }),
    task('waiting', { status: 'waiting', estimateMinutes: 5 }),
    task('blocked', { status: 'blocked', estimateMinutes: 5 }),
    task('unselected', { estimateMinutes: 5 }),
    task('last', { estimateMinutes: 15 }),
  ]);
  const shown = dayOptions(source, now);
  const selected = new Set(shown.items.map(row => row.id).filter(id => id !== 'unselected'));
  const original = structuredClone(shown);
  const result = draftSelection(shown, selected, 30);
  assert.deepEqual([...result.fit].sort(), ['first', 'last']);
  assert.equal(result.minutes, 90);
  assert.equal(result.over, 60);
  assert.equal(result.missing, 1);
  assert.equal(selected.size, 7);
  assert.deepEqual(shown, original);
  const text = planDayBrief(source, now, undefined, { shown, selected: result.fit, time: 30 });
  assert.match(text, /30 min estimated/);
  assert.doesNotMatch(text, /large|later|waiting|blocked|unselected|no-estimate/);
  const empty = draftSelection(shown, new Set(), 15);
  assert.equal(empty.fit.size, 0);
  assert.match(empty.summary, /No task titles/);
  assert.equal(draftSelection(shown, selected, 0).fit.size, 0);
});

test('a fit gives the imminent deadline priority and never brings back an unchecked task', () => {
  const data = state();
  data.orders = [{ revision: 1, date: '2026-10-19', timezone: 'America/Los_Angeles', taskIds: ['early', 'due'] }];
  const source = snapshot([task('early', { estimateMinutes: 25 }), task('due', {
    estimateMinutes: 30, due: '2026-10-19', dueTime: '16:45', timezone: 'America/Los_Angeles' })], data);
  const shown = dayOptions(source, now);
  assert.equal(shown.items[0].id, 'early');
  assert.deepEqual([...draftSelection(shown, new Set(['early', 'due']), 30).fit], ['due']);
  assert.deepEqual([...draftSelection(shown, new Set(['early']), 30).fit], ['early']);
});
