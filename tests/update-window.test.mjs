import test from 'node:test';
import assert from 'node:assert/strict';
import { assessWindow, exampleWindow } from './update-window.mjs';
import { localReview, sourceAdvice } from './update-review.mjs';

const now = 1800000000;
const sample = (name = 'briefing') => exampleWindow(name, now);
const run = (data, time = now) => {
  const before = structuredClone(data), result = assessWindow(data, time);
  assert.deepEqual(data,before); assert.equal(result.authority,'none');
  return result;
};

test('a protected briefing survives the full maintenance, acceptance and restoration budget', () => {
  const plan = run(sample());
  assert.equal(plan.decision,'recheck');
  assert.equal(plan.reservedSeconds,900);
  assert.equal(plan.start,now+960);assert.equal(plan.end,now+1860);
  assert.equal(plan.occurrence,undefined);
  const immediate = sample(); immediate.slots[0].start=now+900;
  assert.equal(run(immediate).start,now,'an exact boundary does not overlap');
});

test('unknown activity or an unqualified separate scheduler prevents timing suggestions', () => {
  assert.deepEqual(run(sample('call')).reasons,['voice','agents','backups']);
  assert.deepEqual(run(sample('unqualified')).reasons,['unattended','openClawHold']);
  for (const section of ['work','checks']) for(const field of Object.keys(sample()[section])) {
    for (const condition of ['unknown',section==='work'?'active':'blocked']) {
      const input=sample();input[section][field]=condition;
      const result=run(input);assert.deepEqual(result.reasons,[field]);assert.equal(result.start,undefined);
    }
  }
  for (const patch of [{devices:[]},{devices:['quiet','active']},{devices:['unknown']},{allDevicesKnown:false},
    {observedAt:now+1},{observedAt:now-10},{reviewUntil:now+900},{knownUntil:now+899},{budget:undefined},
    {slots:[{source:'nova',start:now+2,end:now+1}]},{slots:new Array(513).fill(sample().slots[0])}]) {
    assert.equal(run({...sample(),...patch}).start,undefined);
  }
  assert.equal(run(sample(),now+9).decision,'recheck');
  assert.equal(run(sample(),now+10).decision,'unknown');
});

test('a pending, held or uncertain original operation takes priority over a new review', () => {
  for(const operation of ['pending','held','unknown']) {
    const timing = run({...sample(),operation,observedAt:now-100});
    assert.equal(timing.decision,'reconcile');
    assert.equal(localReview({gaps:['No retained browser target registered']},timing,'synthetic').next,'reconcile-original');
  }
});

test('an explicit single flexible occurrence can fit around a fixed appointment, never by inference', () => {
  const data=sample('flexible'), plan=run(data);
  assert.equal(plan.decision,'consider-one-deferral'); assert.equal(plan.occurrence,0);
  assert.equal(plan.moveTo,now+900); assert.equal(plan.finish,now+1020);
  assert(plan.finish <= data.slots[0].finishBy); assert(plan.finish<=data.slots[1].start);
  for (const patch of [{source:'calendar'},{permission:'none'},{permission:undefined},{timing:'unknown'},{timing:'fixed'},
    {finishBy:undefined},{finishBy:now+1019}]) {
    const blocked=sample('flexible');Object.assign(blocked.slots[0],patch);
    assert.equal(run(blocked).decision,'wait');
  }
  const native = sample('flexible');native.slots[0].source='openclaw';
  assert.equal(run(native).decision,'consider-one-deferral');
  const later=sample('flexible');later.knownUntil=now+3600;
  assert.equal(run(later).start,now+1500);assert.equal(run(later).occurrence,undefined);
  const conflict=sample('flexible');conflict.slots.push({...conflict.slots[0],source:'openclaw'});
  assert.equal(run(conflict).decision,'wait');
});

test('slot search matches a direct second-by-second scan through unordered, overlapping and adjacent fixed intervals', () => {
  const input = sample();
  input.knownUntil=now+24;
  input.budget={maintenance:1,acceptance:1,restore:1,restoreCheck:1,margin:1};
  for(let a=0;a<20;a++) for(let b=0;b<20;b++) {
    input.slots=[{source:'openclaw',start:now+b,end:now+b+5},{source:'nova',start:now+a,end:now+a+6},
      {source:'calendar',start:now+8,end:now+13}];
    let expected;
    for(let at=now;at+5<=input.knownUntil;at++) {
      if (input.slots.every(s=>at>=s.end || at+5<=s.start)) {expected=at;break;}
    }
    const plan=run(input);
    assert.equal(plan.start,expected);assert.equal(plan.occurrence,undefined);
  }
});

test('invalid, private or unexpected observation fields are rejected without echoing the input', () => {
  for (const value of [null,{}, {...sample(),key:'private-token'}, {...sample(),budget:{...sample().budget,margin:-1}},
    {...sample(),slots:[{...sample().slots[0],name:'private-token'}]}]) {
    const result=run(value);
    assert.equal(result.decision,'unknown');assert(!JSON.stringify(result).includes('private-token'));
  }
});

test('a clean timing example cannot substitute for missing source registrations', () => {
  const gaps=['No retained browser target registered for future version','Expected one retained startup case for future version, found 0'];
  const plan=localReview({gaps},run(sample()),'fictional');
  assert.equal(plan.authority,'none');assert.equal(plan.next,'resolve-source-gaps');
  assert.equal(plan.actions.length,2); assert.deepEqual(plan.source.gaps,gaps);
  assert.equal(sourceAdvice(['Helper hash mismatch','Worker digest mismatch']).length,1);
  assert.equal(localReview({gaps:[]},run(sample('flexible')),'fictional').next,'review-one-occurrence');
  assert.equal(localReview({gaps:[]},run(sample('call')),'fictional').next,'wait-for-new-evidence');
  assert.equal(localReview({gaps:[]},run(sample()),'fictional').next,'recheck-before-maintenance');
});
