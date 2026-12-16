import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout, type Task, type Entity, type Snapshot } from '../packages/domain/contracts';
import type { CalendarState } from '../packages/domain/calendar';
import { homeTodayState } from '../apps/client/src/home-today-state';
import { chooseFocus } from '../apps/client/src/today-focus';
import { minute, nextBoundary, prepareFor, readDay, reviewTime, suggestTimes } from '../apps/client/src/day-brief';
const date = '2026-10-15', at = (time: string) => Date.parse(date + 'T' + time + 'Z');
const now = at('08:10'), epoch = crypto.randomUUID(), deviceId = 'sample';
const saved = <T>(id: string, value: T): Entity<T> => ({ id, value, revision: 1, deviceId, updatedAt: new Date(now).toISOString() });
const task = (id: string, minutes?: number, patch: Partial<Task> = {}) =>
  saved<Task>(id, { title: id, status: 'open', planned: date, estimateMinutes: minutes, due: '', notes: '', ...patch });
const sample = () => [task('a', 40, {status:'active'}), task('b', 5), task('c', 15, { plannedTime: '09:40' }),
  task('d', 5, { dependencies:['a'] }), task('e', 5, { status:'waiting' }), task('f')];
const workspace = (tasks = sample(), timezone = 'UTC'): Snapshot => ({
  epoch, deviceId, tasks, layout: saved('layout', { ...defaultLayout, timezone }),
  drafts: [], projects: [], cursor: 1, capabilities: { voice: false, assistant: false, reason: '' },
});
function calendar(start = '08:22', end = '08:45') {
  return { epoch, deviceId, selection: { revision: 1, showLocal:true, showTasks:true, sourceIds:[] },
    range: { from:date, to:'2026-10-16', timezone:'UTC' }, sources: [], localEvents: [{id:'meeting',value:{state:'confirmed'}}],
    accountMessages:[], eventsLimited: false, jobs:[], events: [{ id:'meeting', sourceId:'local', title:'Studio',
      status:'confirmed', interval: {kind:'instant',start:new Date(at(start)).toISOString(),end:new Date(at(end)).toISOString()} }]
  } as unknown as CalendarState;
}
function plan(s = workspace(), state = calendar(), time = now, exclude = new Set<string>()) {
  const today = homeTodayState(s, time), day = readDay(state, s, today, time);
  const focus = chooseFocus(today, s, time, [], nextBoundary(day, time));
  return { ...suggestTimes(day, today, focus, time, 2, exclude), focus, day, today };
}

test('a short opening moves a feasible step ahead of resuming work without changing the saved order', () => {
  const s = workspace(), before = structuredClone(s);
  const result = plan(s);
  assert.equal(result.focus.first.task.id,'b');
  assert.match(result.focus.first.reason,/7 min/);
  assert.deepEqual(result.suggestions.map(i => [i.task.id,i.time]),[['b','08:11'], ['a','08:50']]);
  assert.deepEqual(result.missing.map(i => i.task.id),['f']);
  assert.deepEqual(result.blocks.map(i => i.title),['Studio','c']);
  assert.deepEqual(s,before);
  assert.equal(plan(s,calendar(), at('08:46')).focus.first.task.id, 'a');
  assert.equal(plan(s,calendar(), at('09:43')).focus.first.task.id,'c');
});

test('an explicit deadline leads even when it cannot fit. Exclude follow-ups, blocked, timed and waiting work', () => {
  const s = workspace([task('urgent',20,{due:date,dueTime:'08:30'}), ...sample()]);
  const result = plan(s,calendar(),now,new Set(['b']));
  assert.equal(result.focus.first.task.id, 'urgent');
  assert.deepEqual(result.unscheduled.map(i => i.task.id), ['urgent']);
  assert.deepEqual(result.suggestions.map(i => i.task.id),['a']);
  assert.equal(plan(workspace([task('late',5,{due:date,dueTime:'08:00'}),...sample()])).focus.first.task.id,'late');
});

test('when nothing fits, prepare for the next commitment without obscuring urgent work', () => {
  const next = plan(workspace([task('long',40)]));
  assert.equal(prepareFor(next.day,next.focus,now)?.title, 'Studio');
  const urgent = plan(workspace([task('urgent',40,{due:date,dueTime:'08:30'})]));
  assert.equal(prepareFor(urgent.day,urgent.focus,now),undefined);
  const fixed = plan(workspace([task('long',40),task('short',10,{plannedTime:'08:15'})]));
  assert.equal(prepareFor(fixed.day,fixed.focus,now)?.task?.id,'short');
  const tentative=calendar();
  tentative.events[0].status='tentative';
  const maybe = plan(workspace([task('long',40)]),tentative);
  assert.equal(prepareFor(maybe.day,maybe.focus,now),undefined);
});

test('the visible schedule is bounded by selected, complete, recent and correctly scoped calendars', () => {
  const c=calendar();
  c.selection.sourceIds=['work'];
  c.sources=[{ id:'work', generation:'a', selected:true, state:'ready', cache:{
    checkedAt: new Date(now - 5*minute).toISOString(), coverage:'complete', range:{ ...c.range },sourceId:'work',generation:'a'
  }}] as CalendarState['sources'];
  const s=workspace();
  assert.equal(plan(s,c).suggestions.length,2);
  for (const change of [
    (x:CalendarState) => x.epoch = 'stale', (x:CalendarState) => x.deviceId = 'other',
    (x:CalendarState) => x.range.timezone = 'America/Chicago', (x:CalendarState) => x.eventsLimited = true,
    (x:CalendarState) => x.selection.showLocal=false, (x:CalendarState) => x.selection.showTasks=false,
    (x:CalendarState) => x.sources=[], (x:CalendarState) => x.sources[0].generation='b',
    (x:CalendarState) => x.sources[0].cache!.coverage='partial',
    (x:CalendarState) => x.sources[0].cache!.range.to = date,
    (x:CalendarState) => x.sources[0].cache!.checkedAt=new Date(now + 1).toISOString(),
    (x:CalendarState) => x.sources[0].cache!.checkedAt=new Date(now - 300001).toISOString(),
    (x:CalendarState) => x.sources[0].state='refreshing',
    (x:CalendarState) => x.events[0].interval={kind:'date',start:date,end:x.range.to},
    (x:CalendarState) => x.events[0].warning='invalid', (x:CalendarState) => x.localEvents=[]
  ]) {
    const copy = structuredClone(c);
    change(copy);
    const result = plan(s,copy);
    assert.ok(result.day.hold);
    assert.equal(result.suggestions.length,0);
    assert.equal(result.focus.first.task.id,'a');
  }
});

test('only a reviewed, current ordinary task may receive a suggested time. Never overwrite a deadline', () => {
  const s = workspace([task('target', 5, { due:date, dueTime:'08:28', notes:'Preserve this', projectId:'studio' })]);
  const result = plan(s), choice = result.suggestions[0];
  const apply = (input = result, current = now, excluded = new Set<string>()) =>
    reviewTime(choice,input.day,input.today,input.focus,current,excluded);
  assert.deepEqual(apply(), { task:s.tasks[0], value:{...s.tasks[0].value,plannedTime:'08:11',timezone:'UTC'} });
  assert.throws(() => apply(result, choice.start));
  assert.throws(() => apply(result,now,new Set(['target'])));
  assert.throws(() => apply(plan(s, calendar('08:19'))));
  const another = calendar();
  another.selection.revision++;
  assert.throws(() => apply(plan(s,another)));
  const changed = structuredClone(s);
  changed.tasks[0].revision++;
  assert.throws(() => apply(plan(changed)));
  const blocked = structuredClone(s);
  blocked.tasks[0].value.status = 'waiting';
  assert.throws(() => apply(plan(blocked)));
  assert.equal(s.tasks[0].value.plannedTime,undefined);
});

test('protect overlapping and tentative commitments, stop at midnight and leave enough transition time', () => {
  const c=calendar('08:12','08:55');
  c.events[0].status='tentative';
  c.events.push({ ...calendar('08:40','09:10').events[0], sourceId:'content', id:'content' });
  const result = plan(workspace(),c);
  assert.equal(result.suggestions[0].start, at('09:15'));
  assert.equal(result.suggestions[0].task.id,'b');
  assert.equal(plan(workspace(),c,at('23:56')).suggestions.length,0);
  assert.deepEqual(plan(workspace([task('other',5,{timezone:'Asia/Tokyo'})])).suggestions, []);
});

test('keep the buffer after a meeting disappears, and hold suggestions until initial source selection', () => {
  const s = workspace([task('quick',5)]);
  const c = calendar('08:00','08:48');
  const asOf = at('08:48') + 30000;
  const result = plan(s,c,asOf), earlier = plan(s,calendar('08:00','08:35'),asOf);
  assert.equal(result.blocks.length,0);
  assert.equal(earlier.suggestions[0].time,'08:50');
  assert.ok(result.suggestions[0].start >= at('08:53'));
  assert.throws(() => reviewTime(earlier.suggestions[0],result.day,result.today,result.focus,asOf,new Set()));
  c.selection.revision = 0;
  c.sources = [{id:'a',primary:true,state:'ready',selected:false}] as CalendarState['sources'];
  assert.match(plan(s,c,asOf).day.hold,/choose/);
  c.selection.revision = 1;
  assert.equal(plan(s,c,asOf).day.hold,'');
});

test('a stale calendar projection cannot claim an untimed task is reserved or authorize a second time', () => {
  const c = calendar('08:08','08:13');
  Object.assign(c.events[0], {sourceId:'tasks',taskId:'b'});
  const result = plan(workspace(),c);
  assert.match(result.day.hold,/changed/);
  assert.equal(result.suggestions.length,0);
  assert.doesNotMatch(result.focus.first.reason,/set aside/);
  const matching = plan(workspace([task('b',5,{plannedTime:'08:08'})]),c);
  assert.equal(matching.day.hold,'');
  assert.match(matching.focus.first.reason,/set aside/);
});

test('proposals around a clock change never store repeated or nonexistent wall times', () => {
  for (const [day,next,time] of [['2026-11-01','2026-11-02','08:00'],['2026-03-08','2026-03-09','09:52']]) {
    const s = workspace([task('quick', 20, {planned:day})], 'America/Los_Angeles');
    const c = calendar();
    c.range={from:day,to:next,timezone:'America/Los_Angeles'};
    c.events=[];
    assert.deepEqual(plan(s,c,Date.parse(day+'T'+time+'Z')).suggestions,[]);
  }
});

test('across different lengths and start minutes, each proposal stays clear of commitments and other proposals', () => {
  for (let i = 0; i < 35; i++) {
    const s = workspace([task('work',2+i),task('rest',5),task('later',10),task('last',17)]);
    const t = now + i * minute + 45_900;
    const { blocks,suggestions,limit }=plan(s,calendar(),t);
    let end=t;
    for (const item of suggestions) {
      assert.ok(item.start >= end && item.end <= limit && item.start > t);
      assert.ok(blocks.every(b => b.end + 5*minute <= item.start || b.start - 5*minute >= item.end));
      end=item.end;
    }
  }
});
