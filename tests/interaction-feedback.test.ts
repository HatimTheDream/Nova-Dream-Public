import test from 'node:test';
import assert from 'node:assert/strict';
import { armSound, confirmedCompletion, intendsCompletion, readFeedback } from '../apps/client/src/interaction-feedback.js';
import type { TaskJournal } from '../apps/client/src/task-actions.js';
import type { Entity, Task } from '../packages/domain/contracts.js';

test('quiet defaults and strict device choices', () => {
  for (const raw of [null,'false','', '{', '{"sound":"yes"}','{"sound":true,"reduceMotion":null}'])
    assert.deepEqual(readFeedback(raw),{sound:false,reduceMotion:false});
  assert.deepEqual(readFeedback('{"sound":true,"reduceMotion":true}'),{sound:true,reduceMotion:true});
});

test('completion feedback requires a real transition on this task, with no pending or partial batch', () => {
  const before = {id:'task:one',revision:1,value:{status:'open'}} as Entity<Task>;
  const after = {id:'task:one',revision:2,value:{status:'done'}} as Entity<Task>;
  const state:TaskJournal={notice:'Saved',error:'',label:'Batch',queue:[],undo:[{before,after}]};
  assert.equal(intendsCompletion([{task:before,value:after.value}]),true);
  assert.equal(intendsCompletion([{task:after,value:after.value}]),false);
  assert.equal(intendsCompletion([{task:before,value:{...after.value,trashed:true}}]),false);
  assert.equal(confirmedCompletion(state),1);
  assert.equal(confirmedCompletion({...state,undo:[{before,after:{...after,id:'other'}}]}),0);
  assert.equal(confirmedCompletion({...state,undo:[{before,after:{...after,revision:1}}]}),0);
  assert.equal(confirmedCompletion({...state,error:'Refresh failed'}),0);
  assert.equal(confirmedCompletion({...state,rejected:['Other task rejected']}),0);
  assert.equal(confirmedCompletion({...state,queue:[{} as TaskJournal['queue'][number]]}),0);
});

test('a cue can be played once, never after expiry, cancellation, losing focus, or a call', async () => {
  let allowed=false, now=10, opens=0, plays=0, closes=0;
  const host={
    allowed:()=>allowed,now:()=>now,
    create:()=>{opens++;return {state:'running' as const,resume:async()=>{},close:async()=>{closes++;}};},
    schedule(){plays++;},
  };
  assert.equal(armSound(host),undefined);assert.equal(opens,0);
  allowed=true;
  const interrupted=armSound(host)!;allowed=false;
  assert.equal(await interrupted.play(),false);
  allowed=true;
  const expired=armSound(host)!;now+=2001;
  assert.equal(await expired.play(),false);
  const cancelled=armSound(host)!;cancelled.stop();
  assert.equal(await cancelled.play(),false);
  const ok=armSound(host)!;
  assert.deepEqual(await Promise.all([ok.play(),ok.play()]),[true,false]);
  ok.stop();ok.stop();
  assert.equal(plays,1);assert.equal(opens,4);assert.equal(closes,4);
});

test('blocked audio and permission failures never escape into a task save', async () => {
  const host={allowed:()=>true,now:()=>0,create:()=>({state:'suspended' as const,resume:async()=>{throw Error('Blocked');},close:async()=>{}}),schedule:()=>assert.fail()};
  assert.equal(await armSound(host)?.play(),false);
  assert.equal(armSound({...host,create:()=>{throw Error('Unavailable');}}),undefined);
  assert.equal(armSound({...host,allowed:()=>{throw Error('Inactive');}}),undefined);
});

test('cancelling a suspended preview releases the control even if resume never settles', async () => {
  const ticket = armSound({
    allowed: () => true, now: () => 0, schedule: () => assert.fail(),
    create: () => ({state:'suspended', resume: () => new Promise<void>(() => {}), close:async()=>{}}),
  })!;
  const played=ticket.play();
  ticket.stop();
  assert.equal(await played,false);
});
