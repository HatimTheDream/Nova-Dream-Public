import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
// Load the returned rehearsal module first to exercise its cold import path.
import {completionBranch,completionGrantKind,completionValues,completedRehearsalTransport,verifyReturnedReservation} from '../scripts/release-delivery-returned-rehearsal.mjs';
import {returnedRehearsalRequestSchema,returnedStorageAdmissionSchema} from '../scripts/release-delivery-continuation.mjs';
import {fullHostImplementation} from '../scripts/release-delivery-full-host.mjs';
import {returnedRosterSchema} from '../scripts/release-same-schema-returned-proof.mjs';

const digest='a'.repeat(64);
const ref={path:resolve('sample-rehearsal.json'),sha256:digest};
const operationId=randomUUID(), descriptor={operation:{id:operationId}};
import {mkdtempSync, mkdirSync, writeFileSync, unlinkSync, rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {verifyReturnedStartCapacity} from '../scripts/release-storage-default.mjs';

test('original capacity accepts one bound no-cleanup preflight and rejects altered admissions', t => {
  const root = mkdtempSync(join(tmpdir(), 'nova-storage-check-'));
  const before = join(root, 'before-delivery');
  const batch = join(before, 'batch-001');
  const folder = join(batch, 'preflight');
  const created = [];
  t.after(() => {
    for (const p of created.reverse()) unlinkSync(p);
    for (const p of [folder, batch, before, root]) rmdirSync(p);
  });
  for (const dir of [before, batch, folder]) mkdirSync(dir);
  function save(path, value) {
    const data = JSON.stringify(value);
    writeFileSync(path, data, {flag: 'wx'});
    created.push(path);
    return {path, sha256: createHash('sha256').update(data).digest('hex')};
  }
  const allocations = [{id:'one',bytes:7}];
  const storageBudget = save(join(root, 'budget.json'), {allocations});
  const originalDeadline = new Date(500000).toISOString(), phase = 'before-allocation';
  const profile = {id:'profile'}, configuration = {id:'config'};
  const storageInput = save(join(before, 'input.json'),
    {format:1, phase, originalDeadline, profile, configuration, budget:storageBudget});
  const inventory = save(join(folder, 'inventory.json'),
    {readOnly:true, sourceEvidence:{profile, configuration}, observedAtMilliseconds:10000});
  const expires = 130000;
  const assessment = {format:1, kind:'storage-lifecycle-budget-result', phase, fits:true,
    allocationBudgetAdmissionOnly:true, releaseAdmission:false, stoppedAndPostStartChecksStillRequired:true,
    observationExpiresAtMilliseconds:expires,
    filesystems:[{availableBytes:10, requiredFreeBytes:7, deficitBytes:0, allocations}]};
  const result = save(join(folder, 'preflight.json'), {format:1, kind:'private-storage-preflight', state:'ready',
    phase, originalDeadline, inventory, assessment, cleanupPerformed:false, reclaimedBytes:0});
  const shared = {state:'ready', historical:false, cleanupPerformed:false, result, observationExpiresAtMilliseconds:expires};
  const valid = {format:1, automaticNewOperationPermitted:false, startedAtMilliseconds:12000,
    storageEvidenceContract:'separate-maintenance-and-admission-v1', storageInput, storageMaintenanceInput:storageInput,
    storageMaintenanceResult:{...shared, reclaimedBytes:0, releaseAdmission:false},
    storageResult:{...shared, scope:'fresh-capacity-admission-check-only'}};
  const verify = (d, t = 15000) => verifyReturnedStartCapacity(d, {operationId, storageBudget}, {operationId, profile}, root, t);
  assert.doesNotThrow(() => verify(valid));
  for (const change of [
    d => d.automaticNewOperationPermitted=true, d => delete d.storageEvidenceContract,
    d => d.storageMaintenanceResult.cleanupPerformed=true, d => d.storageMaintenanceResult.reclaimedBytes=1,
    d => d.storageResult.historical=true, d => d.storageResult.scope='changed',
    d => d.storageMaintenanceInput={...storageInput,sha256:'0'.repeat(64)}, d => d.storageResult.result.sha256='1'.repeat(64),
    d => d.startedAtMilliseconds=9999, d => d.startedAtMilliseconds=expires+1,
  ]) {
    const changed = structuredClone(valid);
    change(changed);
    assert.throws(() => verify(changed));
  }
  assert.throws(() => verify(valid, expires+1));
  assert.throws(() => verify(valid, 11000));
});

test('same-schema reconciliation binds the one closed original observer, the real diagnostic, a reviewed remaining budget and the exact roster',()=>{
  const side={root:resolve('source'),repository:'owner/application',branch:completionBranch,commit:'b'.repeat(40)};
  const attempt={launcher:ref,intent:ref,exit:ref,childResult:ref,stdout:ref};
  const roster=Object.fromEntries(Object.keys(returnedRosterSchema.shape).map(n=>[n,{bytes:100,sha256:digest}]));
  const request={format:1,kind:'nova-same-schema-returned-rehearsal-request',operationId,historical:{root:resolve('source'),manifest:ref},
    operatorSources:{private:side,public:side},ciRuns:{private:1,public:2},owner:{request:ref,attempts:[attempt],startSession:ref,
      retirement:{plan:ref,review:ref,intent:ref,outer:ref}},
    diagnostic:ref,remainingBudget:ref,remainingBudgetReview:ref,roster};
  assert.equal(Object.keys(roster).length,17);
  assert.doesNotThrow(()=>returnedRehearsalRequestSchema.parse(request));
  for(const mutate of [
    q=>q.predecessorGrantSha256=digest,q=>q.durationMs=3600000,q=>delete q.diagnostic,
    q=>delete q.remainingBudget,q=>delete q.remainingBudgetReview,q=>delete q.owner.startSession,
    q=>q.owner.attempts.push(attempt),q=>q.owner.resumeSession=ref,
    q=>delete q.owner.retirement,q=>delete q.owner.retirement.intent,q=>delete q.owner.retirement.review,
    q=>q.owner.attempts.pop(),q=>q.operatorSources.public.branch='main',q=>delete q.roster['startup-2-ready.json'],
    q=>q.roster['startup-1-capture-writer.json']={bytes:50,sha256:digest},
  ]){
    const changed=structuredClone(request);mutate(changed);assert.throws(()=>returnedRehearsalRequestSchema.parse(changed));
  }
});

test('the reserve and the prior capacity keep their original implementation, signed selection and execution key',()=>{
  const impl=fullHostImplementation(),key=randomUUID(),capacity={values:{unit:'original'},plan:{logSha256:digest}},signed={candidateId:digest};
  const phases={capacity:{state:'completed',input:{implementationSha256:impl},current:{output:capacity}},
    recovery:{key,input:{implementationSha256:impl,capacity,signed}},sign:{current:{output:signed}}};
  const observe=state=>completionValues({deliveryPhase:(_id,n)=>state[n]},operationId);
  assert.equal(observe(phases).planUnit,'original');
  for(const mutate of [p=>p.capacity.state='uncertain',p=>p.capacity.input.implementationSha256='c'.repeat(64),
    p=>p.recovery.input.signed={candidateId:'d'.repeat(64)},p=>p.recovery.input.capacity={...capacity,values:{unit:'different'}}]){
    const changed=structuredClone(phases);mutate(changed);assert.throws(()=>observe(changed),/original-host-implementation/);
  }
});

test('an ordinary transport is unchanged and recovery cannot acquire a new execution key',()=>{
  const run=async()=>{throw Error('unexpected transport');};
  assert.equal(completedRehearsalTransport({journal:{deliveryOperatorContinuation:()=>null},descriptor,run}),run);
  const proof={kind:completionGrantKind,recovery:{key:randomUUID(),inputSha256:digest}};
  const context={journal:{deliveryOperatorContinuation:()=>({proof}),directory:join(resolve('fixture'),'original')},descriptor,
    intent:{key:randomUUID(),inputSha256:digest}};
  assert.throws(()=>verifyReturnedReservation(context),/original-reservation-changed/);
  context.intent={key:proof.recovery.key,inputSha256:'e'.repeat(64)};
  assert.throws(()=>verifyReturnedReservation(context),/original-reservation-changed/);
});

test('fresh storage admission is distinguished from the original dispatch and a publication admission',()=>{
  const admission={format:1,kind:'nova-returned-rehearsal-storage-admission',operationId,grantSha256:digest,dispatch:ref,session:ref,verifiedAtMs:1};
  assert.doesNotThrow(()=>returnedStorageAdmissionSchema.parse(admission));
  for(const mutate of [a=>a.kind='nova-publication-continuation-storage-admission',a=>delete a.dispatch,a=>delete a.session,a=>a.verifiedAtMs=-1]){
    const changed=structuredClone(admission);mutate(changed);assert.throws(()=>returnedStorageAdmissionSchema.parse(changed));
  }
});
