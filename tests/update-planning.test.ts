import test from 'node:test';
import assert from 'node:assert/strict';
import type { SoftwareUpdateStatus } from '../packages/domain/software-update.js';
import { connectionSignals } from '../packages/domain/update-readiness.js';
import { estimateUpdate, rehearseUpdate, type UpdateObservation } from '../packages/domain/update-planning.js';

// Invented durations for exercising the arithmetic, never a production estimate.
const now = Date.UTC(2026,0,1);
const budget = {installMs:240_000,acceptanceMs:180_000,restoreMs:240_000,recoveryCheckMs:120_000,marginMs:120_000};
const length = 900_000;
const uuid = (value:number) => 'c48f8f09-7ad2-418c-b166-' + String(value).padStart(12,'0');
const target = {epoch:uuid(1),sourceCandidateId:'a'.repeat(64),candidateId:'b'.repeat(64),releaseId:'c'.repeat(64),
  sourceAgentVersion:'2026.9.6', agentVersion:'2026.9.8'};
function offer():SoftwareUpdateStatus {
  const agent = {id:'openclaw',name:'OpenClaw',version:'2026.9.8',state:'ready' as const};
  return {
    installed:{candidateId:target.sourceCandidateId,novaVersion:'1.0.0',agent},
    availability:'available',checkedAt:now,installation:{supported:true},
    release:{candidateId:target.candidateId,releaseId:target.releaseId,novaVersion:'1.0.1',agentVersion:'2026.9.8',
      notes:['private-note'],downloadBytes:1},
    readiness:{connection:connectionSignals(agent),activity:{observedAt:now,groups:[]}},
  };
}
function sample():UpdateObservation {
  return {
    observedAt:now,revision:4,coveredUntil:now + 3_600_000,operation:{state:'none'},
    installed:{epoch:target.epoch,candidateId:target.sourceCandidateId,agentVersion:target.sourceAgentVersion},
    target:{...target,signature:'confirmed',expiresAt:now + 4_000_000},
    authorization:{...target,optIn:true,authorized:'confirmed',expiresAt:now + 3_900_000},
    allDevicesKnown:true,expectedDevices:[uuid(2),uuid(3)],
    devices:[{id:uuid(2),epoch:target.epoch,observedAt:now - 500,state:'quiet'},
      {id:uuid(3),epoch:target.epoch,observedAt:now,state:'quiet'}],
    work:{voice:'quiet',agents:'quiet',saves:'quiet',backups:'quiet',requests:'quiet',urgent:'quiet'},
    checks:{pair:'confirmed',plugin:'confirmed',capacity:'confirmed',recovery:'confirmed',unattended:'confirmed',
      novaHold:'confirmed',openClawHold:'confirmed',calendarCoverage:'confirmed'},
    budget:{...budget},slots:[],
  };
}

type Slot = UpdateObservation['slots'][number];
function slot(index:number,start:number,end:number,source:Slot['source']='calendar'):Slot {
  return {id:uuid(100 + index),source,revision:2,start:now + start,end:now + end,timing:'fixed',state:'scheduled'};
}
function flexible(source:Slot['source']='openclaw') {
  const data = sample();
  data.coveredUntil = now + 1_500_000;
  const task = slot(1,660_000,780_000,source);
  const {id,revision,start,end} = task;
  task.timing = 'flexible';
  task.grant = {id,revision,source,start,end,permission:'once',finishBy:now + 1_140_000};
  data.slots = [task,slot(2,1_200_000,1_500_000)];
  return data;
}

test('an offer alone cannot supply a duration, coverage or installation authority', () => {
  const status = offer();
  const unknown = estimateUpdate(status,now);
  assert.equal(unknown.authority,'none');
  assert.deepEqual(unknown.reasons,['budget']);
  assert.equal(unknown.reservedMs,undefined);
  const duration = estimateUpdate(status,now,{budget});
  assert.equal(duration.decision,'estimate');
  assert.equal(duration.ordinaryMs,420_000);
  assert.equal(duration.rollbackMs,360_000);
  assert.equal(duration.reservedMs,length);
  assert.equal(duration.expiresAt,now + 35_000);
  assert.deepEqual(duration.reasons,['coverage']);
  assert.equal(duration.start,undefined);
  for (const bad of [NaN,-1,0,1.5,Infinity,86_400_000]) {
    assert.equal(estimateUpdate(status,now,{budget:{...budget,restoreMs:bad}}).reservedMs,undefined);
    assert.equal(rehearseUpdate({...sample(),budget:{...budget,restoreMs:bad}},now).start,undefined);
  }
  const short = estimateUpdate(status,now,{budget,commitments:[],coveredUntil:now + length - 1});
  assert.equal(short.decision,'wait');
  assert.equal(short.start,undefined);
});

test('different runtime on the same app needs exact identities on both sides of an observed operation', () => {
  const data=sample();
  const runtime={...target,candidateId:target.sourceCandidateId};
  Object.assign(data.target,runtime); Object.assign(data.authorization,runtime);
  assert.equal(rehearseUpdate(data,now).decision,'recheck');
  const operation={...runtime,state:'completed' as const,id:uuid(10),revision:3};
  const installed={...data.installed,agentVersion:runtime.agentVersion};
  assert.equal(rehearseUpdate({...data,operation},now).decision,'reconcile');
  assert.equal(rehearseUpdate({...data,operation,installed},now).decision,'recorded');
  assert.equal(rehearseUpdate({...data,operation:{...operation,state:'restored'},installed},now).decision,'reconcile');
  assert.equal(rehearseUpdate({...data,operation:{...operation,state:'held'},
    installed:{...installed,agentVersion:'2026.9.8-1'}},now).decision,'reconcile');
  data.authorization.agentVersion='2026.9.8-1';
  assert.deepEqual(rehearseUpdate(data,now).reasons,['authorization']);
  data.target.agentVersion=data.authorization.agentVersion;
  assert.deepEqual(rehearseUpdate(data,now).reasons,['runtime-profile']);
  data.target.agentVersion=data.authorization.agentVersion=runtime.sourceAgentVersion;
  assert.deepEqual(rehearseUpdate(data,now).reasons,['signed-release']);
});

test('only a distinct listed OpenClaw offer with an unchanged Nova version permits a same-app time estimate',()=>{
  const options={budget,commitments:[],coveredUntil:now + length};
  const status=offer(), release=status.release!;
  status.installed.agent.version='2026.9.6';
  release.candidateId=status.installed.candidateId;
  assert.equal(estimateUpdate(status,now,options).start,undefined);
  release.novaVersion=status.installed.novaVersion;
  assert.equal(estimateUpdate(status,now,options).start,now);
  release.agentVersion='2026.9.8-1';
  assert.equal(estimateUpdate(status,now,options).start,undefined);
  release.agentVersion='2026.9.6';
  assert.equal(estimateUpdate(status,now,options).start,undefined);
  release.agentVersion='2026.9.8';
  status.installed.agent.state='disconnected';
  assert.equal(estimateUpdate(status,now,options).start,undefined);
});

test('activity, freshness, disconnected and changed offers fail closed without leaking job or provider details', () => {
  const options = {budget,commitments:[],coveredUntil:now + length};
  const status = offer();
  assert.equal(estimateUpdate(status,now,options).end,now + length);
  assert.equal(estimateUpdate(status,now + 35_000,options).decision,'unknown');
  assert.equal(estimateUpdate(status,now - 1,options).decision,'unknown');
  for (const patch of [{disconnected:true},{availability:'error'},{readiness:undefined},{release:undefined},
    {release:{...status.release!,releaseId:undefined}},{installation:{supported:false}},
    {release:{...status.release!,candidateId:target.sourceCandidateId}}] as Partial<SoftwareUpdateStatus>[]) {
    assert.equal(estimateUpdate({...status,...patch},now,options).start,undefined);
  }
  assert.equal(estimateUpdate({...status,availability:'current',release:undefined},now).decision,'no-offer');
  status.readiness!.activity!.groups = ['voice','agents'];
  status.blocker = {code:'mail-delivery',message:'private-mail'};
  const work = estimateUpdate(status,now,options);
  assert.equal(work.decision,'wait');
  assert.deepEqual(work.activity,['voice','agents','messages']);
  assert.equal(work.start,undefined);
  assert.doesNotMatch(JSON.stringify(work),/private|mail-delivery|[a-f0-9]{64}/);
  status.readiness!.activity!.groups = [];
  status.blocker.code = 'private-work';
  assert.deepEqual(estimateUpdate(status,now,options).activity,['unknown']);
});

test('the owner estimate never competes with a pending, unconfirmed or previously attempted update', () => {
  const status = offer();
  assert.equal(estimateUpdate(status,now,{unresolved:true,budget}).decision,'reconcile');
  status.job = {id:uuid(4),candidateId:target.candidateId,releaseId:target.releaseId,
    state:'waiting',requestedAt:now - 1,updatedAt:now,message:'private-result'};
  for (const state of ['waiting','preparing','restarting','checking','interrupted','moved','unknown']) {
    const value = {...status,job:{...status.job,state}} as SoftwareUpdateStatus;
    assert.equal(estimateUpdate(value,now,{budget}).decision,'reconcile');
  }
  status.job.state = 'completed';
  assert.equal(estimateUpdate(status,now,{budget}).decision,'reconcile');
  status.job.state = 'restored';
  assert.equal(estimateUpdate(status,now,{budget}).decision,'review');
  status.job.candidateId = target.sourceCandidateId;
  status.job.state = 'completed';
  assert.equal(estimateUpdate(status,now,{budget}).decision,'estimate');
});

test('both searches agree with an independent exhaustive occupancy grid, including touching boundaries', () => {
  const tiny = {installMs:1,acceptanceMs:1,restoreMs:1,recoveryCheckMs:1,marginMs:1};
  const status = offer();
  for (let mask = 0; mask < 256; mask++) {
    const expected = [0,1,2,3].find(i => (mask & (31 << i)) === 0);
    const data = sample();
    data.budget = tiny;
    data.coveredUntil = now + 8;
    for (let i=7;i>=0;i--) if (mask & (1 << i)) data.slots.push(slot(i,i,i + 1));
    const commitments = data.slots.map(({start,end}) => ({start,end}));
    const estimate = estimateUpdate(status,now,{budget:tiny,commitments,coveredUntil:data.coveredUntil});
    const rehearsal = rehearseUpdate(data,now);
    assert.equal(estimate.start,expected === undefined ? undefined : now + expected);
    assert.equal(rehearsal.start,estimate.start);
    assert.equal(rehearsal.authority,'none');
  }
  const data = sample();
  data.slots = [slot(1,50,200),slot(2,-30,150),slot(3,90,110),slot(4,200,230),slot(5,230 + length,230 + length + 1)];
  assert.equal(rehearseUpdate(data,now).start,now + 230);
});

test('all devices must be fresh, quiet and independently accounted for, including the oldest heartbeat', () => {
  const data = sample();
  const clear = rehearseUpdate(data,now);
  assert.equal(clear.decision,'recheck');
  assert.equal(clear.expiresAt,now + 9500);
  assert.equal(clear.reservedMs,length);
  for (const edit of [
    (v:UpdateObservation) => {v.devices.pop();},
    (v:UpdateObservation) => {v.devices[1].id = v.devices[0].id;},
    (v:UpdateObservation) => {v.expectedDevices[0] = uuid(8);},
    (v:UpdateObservation) => {v.expectedDevices.push(uuid(2));},
    (v:UpdateObservation) => {v.allDevicesKnown = false;},
    (v:UpdateObservation) => {v.devices[0].observedAt = now + 1;},
    (v:UpdateObservation) => {v.devices[0].epoch = uuid(7);},
    (v:UpdateObservation) => {v.devices[0].observedAt = now - 10_000;},
    (v:UpdateObservation) => {v.devices[1].state = 'active';},
    (v:UpdateObservation) => {v.devices[1].state = 'unknown';},
    (v:UpdateObservation) => {v.observedAt = now + 1;},
  ]) {
    const copy = sample(); edit(copy);
    assert.equal(rehearseUpdate(copy,now).start,undefined);
  }
  assert.equal(rehearseUpdate(data,now + 9500).decision,'unknown');
});

test('all checks remain independent, with exact signed pair authorization through rollback and verification', () => {
  const data = sample();
  for (const name of Object.keys(data.work)) {
    assert.deepEqual(rehearseUpdate({...data,work:{...data.work,[name]:'active'}},now).reasons,[name]);
  }
  for (const name of Object.keys(data.checks)) {
    for (const state of ['blocked','unknown']) {
      assert.deepEqual(rehearseUpdate({...data,checks:{...data.checks,[name]:state}},now).reasons,[name]);
    }
  }
  for (const patch of [{epoch:uuid(8)},{sourceCandidateId:'f'.repeat(64)},{candidateId:'f'.repeat(64)},
    {releaseId:'f'.repeat(64)},{optIn:false},{authorized:'unknown'}]) {
    assert.deepEqual(rehearseUpdate({...data,authorization:{...data.authorization,...patch}},now).reasons,['authorization']);
  }
  assert.deepEqual(rehearseUpdate({...data,target:{...data.target,signature:'unknown'}},now).reasons,['signed-release']);
  data.coveredUntil = now + length;
  assert.equal(rehearseUpdate(data,now).end,data.coveredUntil);
  for (const key of ['target','authorization'] as const) {
    const value = {...data,[key]:{...data[key],expiresAt:now + length}};
    assert.deepEqual(rehearseUpdate(value,now).reasons,['review-expiry']);
  }
  data.coveredUntil--;
  assert.deepEqual(rehearseUpdate(data,now).reasons,['coverage']);
});

test('a later free gap always wins, otherwise one exact future occurrence may be considered without modifying input', () => {
  for (const source of ['nova','openclaw'] as const) {
    const data = flexible(source);
    const before = structuredClone(data);
    const result = rehearseUpdate(data,now);
    assert.equal(result.decision,'consider-one-deferral');
    assert.equal(result.expiresAt,now + 9500);
    assert.equal(result.authority,'none');
    assert.deepEqual(result.deferral,{index:0,source,moveTo:now + length,finish:now + 1_020_000,delayMs:240_000});
    assert.deepEqual(data,before);
    data.coveredUntil = now + 2_400_000;
    const later = rehearseUpdate(data,now);
    assert.equal(later.decision,'recheck');
    assert.equal(later.start,now + 1_500_000);
    assert.equal(later.deferral,undefined);
  }
});

test('calendar work, stale or mismatched grants, changed runs and chained deferrals remain protected', () => {
  assert.equal(rehearseUpdate(flexible('calendar'),now).decision,'wait');
  const blocked = [
    (s:Slot) => {s.timing = 'fixed';}, (s:Slot) => {s.timing = 'unknown';},
    (s:Slot) => {s.grant = undefined;}, (s:Slot) => {s.grant!.id = uuid(8);},
    (s:Slot) => {s.grant!.revision++;}, (s:Slot) => {s.grant!.start--;},
    (s:Slot) => {s.grant!.end++;}, (s:Slot) => {s.grant!.source = 'nova';},
    (s:Slot) => {s.grant!.finishBy = now + 1_019_999;},
    (s:Slot) => {s.state = 'moved';}, (s:Slot) => {s.state = 'running';},
    (s:Slot) => {s.state = 'unknown';}, (s:Slot) => {s.state = 'interrupted';},
    (s:Slot) => {s.start = s.grant!.start = now;},
  ];
  for (const edit of blocked) {
    const data = flexible();
    edit(data.slots[0]);
    assert.equal(rehearseUpdate(data,now).start,undefined);
  }
  const data = flexible();
  const other = flexible('nova').slots[0];
  other.id = other.grant!.id = uuid(6);
  data.slots.push(other);
  assert.equal(rehearseUpdate(data,now).decision,'wait');
  data.slots.push(other);
  assert.equal(rehearseUpdate(data,now).decision,'unknown');
});

test('a recheck rejects a changed proposal, expired report or out-of-order heartbeat, even when the next view looks quiet', () => {
  const prior = flexible();
  const next = structuredClone(prior);
  next.observedAt++;
  next.devices.reverse(); next.expectedDevices.reverse(); next.slots.reverse();
  const fresh = rehearseUpdate(next,now + 1,prior);
  assert.equal(fresh.decision,'consider-one-deferral');
  assert.equal(fresh.deferral?.index,1);
  assert.equal(fresh.deferral?.moveTo,now + 1 + length);
  const changes = [
    (v:UpdateObservation) => {v.revision++;}, (v:UpdateObservation) => {v.slots[1].revision++;},
    (v:UpdateObservation) => {v.target.releaseId = v.authorization.releaseId = 'd'.repeat(64);},
    (v:UpdateObservation) => {v.devices[0].observedAt--;}, (v:UpdateObservation) => {v.work.urgent = 'active';},
    (v:UpdateObservation) => {v.authorization.optIn = false;}, (v:UpdateObservation) => {v.budget.restoreMs++;},
    (v:UpdateObservation) => {v.slots.pop();}, (v:UpdateObservation) => {v.coveredUntil--;},
  ];
  for (const edit of changes) {
    const copy = structuredClone(next); edit(copy);
    assert.equal(rehearseUpdate(copy,now + 1,prior).start,undefined);
  }
  next.observedAt = now + 9500;
  next.devices.forEach(d => {d.observedAt = next.observedAt;});
  assert.deepEqual(rehearseUpdate(next,now + 9500,prior).reasons,['expired-report']);
  assert.equal(rehearseUpdate(next,now + 9500,{}).decision,'reconcile');
});

test('an interrupted hold stays with the original operation and repeated outcomes never open another window', () => {
  const data = sample();
  const op = {...target,id:uuid(5),revision:1,state:'held' as const};
  const held = {...data,operation:op};
  for (const state of ['unknown','moved']) {
    assert.equal(rehearseUpdate({...data,operation:{state}},now).decision,'reconcile');
  }
  assert.equal(rehearseUpdate({...data,operation:{...op,state:'pending'}},now).decision,'reconcile');
  assert.equal(rehearseUpdate(data,now,held).decision,'reconcile');
  data.work.urgent = 'active';
  data.authorization.optIn = false;
  for (const state of ['held','interrupted','recovering']) {
    const current = {...data,operation:{...op,state,revision:2}};
    const result = rehearseUpdate(current,now,held);
    assert.equal(result.decision,'resume-original');
    assert.equal(result.authority,'none');
    assert.equal(result.start,undefined);
    assert.doesNotMatch(JSON.stringify(result),/c48f|[a-f0-9]{64}/);
  }
  for (const state of ['completed','restored','failed','cancelled']) {
    const installed = state === 'completed' ? {epoch:target.epoch,candidateId:target.candidateId,agentVersion:target.agentVersion} : data.installed;
    const terminal = {...data,installed,operation:{...op,state,revision:3}};
    assert.equal(rehearseUpdate(terminal,now,held).decision,'recorded');
    assert.equal(rehearseUpdate(terminal,now,terminal).decision,'recorded');
    for (const patch of [{state:'held',revision:4},{id:uuid(8),state,revision:4},{state,revision:2},
      {state,releaseId:'f'.repeat(64),revision:4}]) {
      assert.equal(rehearseUpdate({...data,operation:{...op,...patch}},now,terminal).decision,'reconcile');
    }
  }
});

test('the observed installation must match a reviewed source, live workspace and completed result', () => {
  const data = sample();
  const completed = {...target,id:uuid(5),revision:2,state:'completed' as const};
  assert.deepEqual(rehearseUpdate({...data,operation:completed},now).reasons,['unexpected-installation']);
  for (const installed of [{...data.installed,epoch:uuid(7)},
    {...data.installed,candidateId:'f'.repeat(64)}, {...data.installed,agentVersion:'2026.9.2'}]) {
    assert.deepEqual(rehearseUpdate({...data,installed},now).reasons,['changed-installation']);
    assert.equal(rehearseUpdate({...data,installed,operation:{...completed,state:'held'}},now).decision,'reconcile');
  }
  const old = {...data,operation:{...completed,state:'recovering'}};
  assert.equal(rehearseUpdate({...data,operation:{...completed,state:'held',revision:3}},now,old).decision,'reconcile');
});

test('a gap expires as soon as recovery stops fitting, even when the work report is still fresh', () => {
  const data = sample();
  data.slots = [slot(1,length + 50,3_600_000)];
  const commitments = data.slots.map(({start,end}) => ({start,end}));
  const options = {budget,commitments,coveredUntil:data.coveredUntil};
  const status = offer();
  assert.equal(estimateUpdate(status,now,options).expiresAt,now + 51);
  assert.equal(rehearseUpdate(data,now).expiresAt,now + 51);
  assert.equal(estimateUpdate(status,now + 51,options).start,undefined);
  assert.equal(rehearseUpdate(data,now + 51).start,undefined);
  const shift = flexible();
  shift.slots[0].grant!.finishBy = now + 1_020_050;
  assert.equal(rehearseUpdate(shift,now).expiresAt,now + 51);
  assert.equal(rehearseUpdate(shift,now + 51).start,undefined);
});

test('malformed, stale, overlarge and partially understood rehearsal inputs cannot return a recommendation', () => {
  for (const input of [null,{}, {...sample(),install:true}, {...sample(),observedAt:now - 10_000},
    {...sample(),slots:[slot(1,30,30)]}, {...sample(),slots:Array.from({length:513},(_,i) => slot(i,1,2))},
    {...sample(),target:{...sample().target,releaseId:'bad'}}, {...sample(),operation:{state:'unexpected'}}]) {
    const result = rehearseUpdate(input,now);
    assert.equal(result.decision,'unknown');
    assert.equal(result.start,undefined);
    assert.equal(result.authority,'none');
  }
});
