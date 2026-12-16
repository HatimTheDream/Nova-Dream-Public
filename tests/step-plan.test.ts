import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultLayout, taskSchema, type Entity, type Snapshot, type Task } from '../packages/domain/contracts';
import { clearsLastPrerequisite, nextPiece, stepTime } from '../apps/client/src/step-plan';
import { appendPlan, draftSteps, freshOutline, starterPlans, suggestOutline } from '../apps/client/src/task-guide';
import { homeTodayState } from '../apps/client/src/home-today-state';
import { chooseFocus } from '../apps/client/src/today-focus';
import { syncTaskSubtasks } from '../packages/domain/task-subtasks';

const date = '2026-10-14', now = Date.parse(date+'T08:10Z'), deviceId = 'sample';
const saved = <T>(id:string,value:T):Entity<T> => ({id,value,revision:1,deviceId,updatedAt:new Date(now).toISOString()});
const make = (id:string,patch:Partial<Task>={}) => saved<Task>(id, {title:id,notes:'',status:'open',planned:date,due:'',...patch});
const step = (text:string,done=false) => ({id:crypto.randomUUID(),text,done});

test('concrete notes beat a title match, including a single bullet. Actual work stays editable', () => {
  const t=make('Reply to the producer',{notes:'- [x] Open email\n- [ ] Check the date (2 min)'}).value;
  assert.equal(suggestOutline(t),'notes');
  assert.deepEqual(freshOutline(t,'notes'),[{text:'Check the date (2 min)',minutes:2}]);
  assert.equal(suggestOutline({...t,notes:'I have attached the quote.'}),'Reply And Follow Up');
  assert.equal(suggestOutline({...t,title:'Unknown',notes:''}),'');
});

test('all starting points produce valid optional checklists with no duplicate additions', () => {
  for (const plan of starterPlans) {
    const value=make('Task').value, source=freshOutline(value,plan.title);
    assert.ok(source.length>=3);
    for (const timed of [true,false]) {
      const items=draftSteps(source,timed);
      const changed=taskSchema.parse({...value,...appendPlan(value,items,true)});
      assert.deepEqual(freshOutline(changed,plan.title),[]);
      assert.equal(!!nextPiece(changed).minutes,timed);
      assert.equal(changed.estimateMinutes,items.reduce((n,s)=>n+s.minutes!,0));
    }
  }
  for (const [name,expected] of [['Study grammar','Study A Topic'],['Call the studio','Make A Call'],['Book an appointment','Book An Appointment'],
    ['Return an item','Return An Item'],['Compare phone plans','Compare Options'],['Compare flights','Compare Options'],['Return a call','Make A Call'],['Prepare for an interview','Prepare For A Meeting']]) {
    assert.equal(suggestOutline(make(name).value),expected);
  }
});

test('time for a step is explicit. Do not infer a duration from prose, item numbers, ranges or dates', () => {
  for (const v of ['Wait for 45 minutes','Add 3 min to the timer','short (0 min)','long (1500 min)','(3 min)','Test (3–9 min)','Deadline 12:00']) {
    assert.equal(stepTime(v),undefined);
  }
  assert.equal(stepTime('Check (7 minutes)'),7);
  const t=make('Return',{checklist:[step('Find receipt (5 min)'),step('Check hours'),step('Pack (12 min)',true)]}).value;
  assert.equal(nextPiece(t).left,undefined);
  assert.equal(nextPiece({...t, checklist:t.checklist!.slice(0,1)}).left,5);
});

test('a five-minute step from a longer task may fit. Progress survives and only the last step can complete the task', () => {
  const a=make('Return the lens',{estimateMinutes:50,checklist:[step('Find receipt (5 min)'),step('Pack (10 min)')]});
  const b=make('Write',{estimateMinutes:30,status:'active'});
  const s:Snapshot={deviceId,epoch:crypto.randomUUID(),tasks:[a,b],projects:[],drafts:[],cursor:1,
    layout:saved('layout',{...defaultLayout,timezone:'UTC'}),capabilities:{voice:false,assistant:false,reason:''}};
  const focus=chooseFocus(homeTodayState(s,now),s,now,[],{start:now+12*60000,title:'Meeting'});
  assert.equal(focus.first.task.id,a.id);
  assert.equal(focus.first.stepOnly,true);
  assert.equal(focus.first.minutes,5);
  const next=syncTaskSubtasks({...a.value,checklist:a.value.checklist!.map((v,i)=>({...v,done:!i}))},a.value);
  assert.equal(next.status,'open');
  assert.equal(nextPiece(next).left,10);
  assert.equal(next.estimateMinutes,50);
  assert.equal(syncTaskSubtasks({...next,checklist:next.checklist!.map(v=>({...v,done:true}))},next).status,'done');
});

test('only show active dependents when the last prerequisite would be cleared', () => {
  const tasks=[make('a'),make('b',{status:'done'}),make('c',{dependencies:['a','b']}),make('d',{dependencies:['a','missing']}),
    make('e',{dependencies:['a'],status:'waiting'}), make('f',{dependencies:['a'],trashed:true})];
  assert.deepEqual(clearsLastPrerequisite('a',tasks).map(t=>t.id),['c']);
  tasks[1].value.trashed=true;
  assert.deepEqual(clearsLastPrerequisite('a',tasks),[]);
});
