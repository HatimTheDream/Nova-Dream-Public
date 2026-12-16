import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout, type Task, type Entity, type Snapshot } from '../packages/domain/contracts';
import type { CalendarState } from '../packages/domain/calendar';
import type { ApprovalState } from '../packages/domain/approvals';
import type { AssignmentAttempt } from '../packages/domain/assignments';
import { homeTodayState } from '../apps/client/src/home-today-state';
import { appointments, chooseFocus, focusAppointments, needsOwner, type Appointment } from '../apps/client/src/today-focus';
import { createCalendarSync } from '../apps/client/src/calendar-sync';
const day = '2026-10-15', now = Date.parse(day + 'T08:10Z'), epoch = crypto.randomUUID(), deviceId = 'sample';
const saved = <T>(id: string, value: T): Entity<T> => ({ id, value, revision: 1, deviceId, updatedAt: new Date(now).toISOString() });
const task = (id: string, patch: Partial<Task> = {}) => saved<Task>(id, { title: id, status: 'open', planned: day, due: '', notes: '', ...patch });
const workspace = (tasks: Entity<Task>[]): Snapshot => ({
  epoch, deviceId, tasks, layout: saved('layout', { ...defaultLayout, timezone: 'UTC' }),
  drafts: [], projects: [], cursor: 1, capabilities: { voice: false, assistant: false, reason: '' },
});
function focus(s: Snapshot) { return chooseFocus(homeTodayState(s, now), s, now); }

test('imminent work leads without changing order, then resume at the first unfinished step', () => {
  const s = workspace([task('a', { status: 'active', checklist: ['one', 'two', 'three'].map((text, i) =>
    ({ id: crypto.randomUUID(), text, done: i !== 1 })) }), task('b', { due: day, dueTime: '09:00' }),
    task('c', { due: day, dueTime: '09:00', timezone: 'Europe/Paris' })]);
  const before = structuredClone(s), result = focus(s);
  assert.equal(result.first.task.id, 'b');
  assert.equal(result.next.task.id, 'c');
  assert.deepEqual(s, before);
  s.tasks.splice(1);
  assert.equal(focus(s).first.step?.text, 'two');
  assert.equal(focus(s).first.done, 2);
});

test('waiting, absent dependencies, trash, history and planned start times are never immediate actions', () => {
  const s = workspace([task('a', { status: 'waiting' }), task('b', { dependencies: ['gone'] }),
    task('c', { plannedTime: '08:11' }), task('d', { status: 'done' }), task('e', { trashed: true }),
    task('f', { planned: '2026-10-16' }), task('g', { status: 'blocked' })]);
  const result = focus(s);
  assert.equal(result.first, undefined);
  assert.deepEqual(result.waiting.map(t => t.id), ['a','b','g']);
  assert.equal(result.deferred[0].task.id, 'c');
  s.tasks.push(task('gone', { status: 'done' }));
  assert.equal(focus(s).first.task.id, 'b');
});

test('plan order wins ties and a fall-back wall time is not guessed', () => {
  const s = workspace([task('a'), task('b'), task('c', { planned: '', estimateMinutes: 5 })]);
  s.taskState = { events: [], occurrences: [], routineEvents: [], focus: [], earnedXp: 0, presentation: {},
    orders: [{ revision: 1, date: day, timezone: 'UTC', taskIds: ['c', 'b', 'a'] }] };
  assert.equal(focus(s).first.task.id, 'b');
  const autumn = Date.parse('2026-11-01T08:55:00Z');
  const overlap = workspace([task('repeat', { timezone: 'America/Los_Angeles', planned: '2026-11-01', plannedTime: '01:30' })]);
  assert.equal(chooseFocus(homeTodayState(overlap, autumn), overlap, autumn).first, undefined);
});

test('one calendar GET, no writes or discovery, same visible recurring event, different workspace refused', async () => {
  const range = { from: day, to: '2026-10-16', timezone: 'UTC' };
  const event = { id: 'morning', sourceId: 'local', status: 'confirmed', interval: { kind: 'instant', start: day+'T08:50Z', end: day+'T09:20Z' } };
  const state = { epoch, deviceId, range, sources: [], selection: { showLocal: true, sourceIds: [] },
    localEvents: [{ id: event.id, eventId: 'series', originalDate: day, value: { state: 'confirmed' } }],
    events: [event, { ...event, status: 'cancelled' }, { ...event, sourceId: 'not-selected' }, { ...event, taskId: 'a' }] } as unknown as CalendarState;
  let calls = 0;
  const api = async <T>(path: string, body?: unknown) => {
    assert.match(path, /^calendar\/state\?/);
    assert.equal(body, undefined);
    calls++;
    return state as T;
  };
  const result = await createCalendarSync(epoch, deviceId, api).read(range);
  const list = appointments(result, now);
  assert.equal(calls, 1);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].local, { id: 'series', originalDate: day });
  const s = workspace([task('a', { estimateMinutes: 50 }), task('b', { estimateMinutes: 10 })]);
  assert.equal(chooseFocus(homeTodayState(s,now),s,now,list).first.task.id, 'b');
  state.selection.showLocal = false;
  assert.deepEqual(appointments(state, now), []);
  await assert.rejects(createCalendarSync('other', deviceId, api).read(range), /Reconnect/);
});

test('approvals require the exact workspace, attempt and generation, with no repeated prompts after a lost response', () => {
  const item = { id: 'request', epoch, connectionGeneration: 'g', conversationId: 'run',
    snapshot: { status: 'pending', expiresAtMs: now + 4000 } };
  const state = { state: 'ready', items: [item, item, { ...item, id: 'other', epoch: 'other' }] } as unknown as ApprovalState;
  const attempt = { id: 'run', epoch, assignmentId: 'plan', connectionGeneration: 'g', deadlineAt: now + 3000, state: 'running' } as AssignmentAttempt;
  assert.equal(needsOwner(state,[attempt],epoch,now).length, 1);
  assert.deepEqual(needsOwner(state,[attempt],epoch,now + 3000), []);
  assert.deepEqual(needsOwner(state,[{ ...attempt, connectionGeneration: 'old' }],epoch,now), []);
  state.items[0].action = { requestId: 'outgoing', decision: 'deny', state: 'unknown' };
  assert.equal(needsOwner(state,[attempt],epoch,now)[0].uncertain, true);
});

test('an in-progress occurrence moves ahead of proactive tasks and stays behind an urgent owner decision', () => {
  const item = (id:string, start:number, end:number):Appointment => ({
    event:{id, sourceId:'local', title:id, status:'confirmed', notes:'', location:'',
      interval:{kind:'instant',start:new Date(start).toISOString(),end:new Date(end).toISOString()}},
    start,end,cached:false,local:{id:'series',originalDate:day},
  });
  const longer=item('ongoing',now-60_000,now+300_000), shorter=item('just started',now,now+90_000);
  const upcoming=item('next',now+300_000,now+400_000);
  const agenda=[longer,shorter,upcoming];
  const before=structuredClone(agenda);
  const focus=focusAppointments(agenda,now,false);
  assert.equal(focus.current,shorter);assert.deepEqual(focus.current.local,{id:'series',originalDate:day});
  assert.deepEqual(focus.remaining,[longer]);assert.deepEqual(focus.others,[upcoming]);
  const urgent=focusAppointments(agenda,now,true);
  assert.equal(urgent.current,undefined);assert.deepEqual(urgent.remaining,[shorter,longer]);
  assert.equal(focusAppointments(agenda,shorter.end,false).current,longer);
  assert.equal(focusAppointments([shorter],shorter.end,false).current,undefined);
  assert.deepEqual(agenda,before);
});

test('tentative or stale evidence cannot push the task out of focus', () => {
  const event = {id:'test',sourceId:'provider',status:'confirmed',title:'Appointment',
    interval:{kind:'instant',start:day+'T08:00Z',end:day+'T08:30Z'}};
  const calendar = (checkedAt:string, status:string) => ({
    events:[{...event,status}],localEvents:[],selection:{sourceIds:['provider']},
    sources:[{id:'provider',selected:true,generation:'same',state:'ready',cache:{coverage:'complete',generation:'same',checkedAt}}]
  } as unknown as CalendarState);
  for(const [at,status,current] of [[now,'confirmed',true],[now-300_000,'confirmed',true],
    [now-300_001,'confirmed',false],[now+1,'confirmed',false],[now,'tentative',false],[now,'cancelled',false]] as const) {
    const agenda=appointments(calendar(new Date(at).toISOString(),status),now);
    assert.equal(!!focusAppointments(agenda,now,false).current,current);
  }
  const bad=appointments(calendar('missing','confirmed'),now);
  assert.equal(bad[0].cached,true);assert.equal(focusAppointments(bad,now,false).current,undefined);
});
