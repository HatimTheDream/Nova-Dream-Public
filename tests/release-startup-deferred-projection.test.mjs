import test from 'node:test';
import assert from 'node:assert/strict';
import {sha256} from '../scripts/release-plan.mjs';
import {DEFERRED_CAPTURE_STARTUP_SOURCES,DEFERRED_CAPTURE_STARTUP_HELPERS,
  COMPLETE_CAPTURE_STARTUP_SOURCES,COMPLETE_CAPTURE_STARTUP_HELPERS,PARKED_CAPTURE_STARTUP_HELPERS,
  RETAINED_233_STARTUP_SOURCES,RETAINED_235_STARTUP_SOURCES,RETAINED_2_35_1_STARTUP_SOURCES,RETAINED_2_35_4_STARTUP_SOURCES,RETAINED_2_36_1_STARTUP_SOURCES,RETAINED_2_36_2_STARTUP_SOURCES,RETAINED_2_36_3_STARTUP_SOURCES,RETAINED_2_36_4_STARTUP_SOURCES,RETAINED_2_36_5_STARTUP_SOURCES,RETAINED_BINDINGS_STARTUP_HELPERS,
  verifyStartupRetainedProjection} from '../scripts/release-delivery-startup-retained.mjs';
import {startupCommandFixture,helperBytes} from '../support/startup-command-fixture.mjs';

const digest=v=>sha256(Buffer.from(JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?
  Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)));
const ref=(path,sha=sha256(path))=>({path,sha256:sha,bytes:123});

function projection(t,sources=DEFERRED_CAPTURE_STARTUP_SOURCES){
  const {proof}=startupCommandFixture(t,{sameSchema60:true,sources});
  const binding=proof.qualificationBinding;
  const release = new Map([
    [RETAINED_233_STARTUP_SOURCES, {version:'2.33.0',buildVersion:'1.0.431'}],
    [RETAINED_235_STARTUP_SOURCES, {version:'2.35.0',buildVersion:'1.0.433'}],
    [RETAINED_2_35_1_STARTUP_SOURCES, {version:'2.35.1',buildVersion:'1.0.434'}],
    [RETAINED_2_35_4_STARTUP_SOURCES, {version:'2.35.4',buildVersion:'1.0.437'}],
    [RETAINED_2_36_1_STARTUP_SOURCES, {version:'2.36.1',buildVersion:'1.0.442'}],
    [RETAINED_2_36_2_STARTUP_SOURCES, {version:'2.36.2',buildVersion:'1.0.443'}],
    [RETAINED_2_36_3_STARTUP_SOURCES, {version:'2.36.3',buildVersion:'1.0.444'}],
    [RETAINED_2_36_4_STARTUP_SOURCES, {version:'2.36.4',buildVersion:'1.0.445'}],
    [RETAINED_2_36_5_STARTUP_SOURCES, {version:'2.36.5',buildVersion:'1.0.446'}],
  ]).get(sources);
  if(release){
    // Only the projection contract is synthetic. No host records or signatures are produced.
    binding.helpers={...RETAINED_BINDINGS_STARTUP_HELPERS};
    binding.prior.version=sources===RETAINED_2_36_5_STARTUP_SOURCES?'2.36.4':'2.29.0';
    for(const target of Object.values(binding.targets))Object.assign(target,release);
    proof.baselineLineage='verified-closed-schema60-target-retained';
    for(const role of ['baselineManifest','baselineVerified','retainedParent','retainedRoles','retainedClosure','retainedSecondPreservation'])
      proof.references[role]=ref('/fixture/evidence/'+role+'.json');
    for(const [i,scenario] of proof.scenarios.entries()){
      scenario.replicaConfigObservation={kind:'closed-selected-replica-config-observation',sourceDevice:1,replicaDevice:2,
        observations:[{mode:'unchanged-original-record',changedFields:[]}],queueExpiry:{ordinaryAcknowledgements:0,
          authenticatedStartSeconds:proof.scenarios[i===1?0:i].startedAtSeconds,retentionDays:30}};
    }
  }else assert.deepEqual(binding.helpers,DEFERRED_CAPTURE_STARTUP_HELPERS);
  proof.deferredCaptureHistory={kind:'signed-prior-capture-windows',priorCandidateId:binding.prior.candidateId,
    epoch:binding.workspaceEpoch,sourceManifestSha256:proof.references.baselineManifest.sha256,
    sourceEvidenceSha256:sha256('original references'),sourceRolesSha256:sha256('original roles'),
    windows:{'target-first-start':[1,2],'target-restart':[4,5]}};
  if(sources===DEFERRED_CAPTURE_STARTUP_SOURCES)for(const [name,file] of [['parent','parent-verified.json'],['preservation','attempt-1/preservation.json'],
    ['proof','attempt-1/capture-continuity.json']])proof.references['capture-template/'+name]=ref('/original/'+file);
  for(const name of ['target-first-start','target-restart'])for(const role of ['started','process','ready','closed'])
    proof.references['capture-history/'+name+'/'+role]=ref('/original/'+name+'/'+role+'.json');
  for(const [i,scenario] of proof.scenarios.entries()){
    const attempt=i+1,physicalRoots=scenario.captureObservation?.physicalRoots??[[1,10,0o40700,999,986],[2,i===2?30:20,0o40700,999,986]];
    delete scenario.captureObservation;
    const retained=Object.fromEntries((i===1?['before','closed']:['before','closed','writer']).map(role=>{
      const value=ref('/saved/attempt-'+attempt+'/startup-'+attempt+'-capture-'+role+'.json');
      proof.references[scenario.scenario+'/deferred/'+role]=value;
      return [role,value.sha256];
    }));
    const previous=i===1?proof.scenarios[0].captureDeferred:null;
    scenario.captureDeferred={kind:'closed-native-deferred-capture',attempt,candidateId:scenario.candidateId,
      workspaceEpoch:binding.workspaceEpoch,ordinaryWindow:[scenario.startedAtSeconds,scenario.closedAtSeconds],
      physicalRoots,baselineSha256:sha256('original baseline'),beforeRosterSha256:previous?.afterRosterSha256??sha256('pristine'),
      afterRosterSha256:sha256('roster '+attempt),beforeSha256:retained.before,closedSha256:retained.closed,
      writerFileSha256:retained.writer??null,addedCount:retained.writer?1:0,removedCount:1,
      historySha256:digest(proof.deferredCaptureHistory),partitionSha256:sha256('partition'),
      admissionsSha256:sha256('admissions'),closedCatalogSha256:sha256('catalog'),predecessorSha256:previous?.closedSha256??null};
  }
  return proof;
}

test('closed native capture projection requires authentic writer, restart continuity and separate pristine roots', t=>{
  const proof=projection(t),verify=p=>verifyStartupRetainedProjection(p,p.request);
  assert.equal(verify(proof),proof);
  for(const change of [
    p=>delete p.deferredCaptureHistory,
    p=>p.deferredCaptureHistory.sourceManifestSha256=sha256('changed'),
    p=>delete p.references['capture-history/target-restart/ready'],
    p=>p.scenarios[0].captureDeferred.writerFileSha256=null,
    p=>p.scenarios[1].captureDeferred.predecessorSha256=sha256('replayed'),
    p=>p.scenarios[1].captureDeferred.beforeRosterSha256=sha256('replaced between starts'),
    p=>p.scenarios[2].captureDeferred.physicalRoots=p.scenarios[0].captureDeferred.physicalRoots,
    p=>p.scenarios[2].captureTransition={},
    p=>delete p.references['pristine-prior-restoration/deferred/writer']]){
    const changed=structuredClone(proof);change(changed);assert.throws(()=>verify(changed));
  }
});

function addRetiredTransition(proof,scenario){
  const old=scenario.captureDeferred;
  const previous=old.attempt===2?proof.scenarios[0].captureTransition:null;
  const hashes=['packetSha256','proofSha256','beforeSha256','closedSha256','writerSourcesSha256','baselineManifestSha256',
    'originsSha256','observationRefsSha256','authorityContextSha256','baselineInventorySha256','beforeLiveInventorySha256',
    'closedLiveInventorySha256','baselineClassificationSha256','beforeLiveClassificationSha256','closedLiveClassificationSha256',
    'baselinePartitionSha256','beforePartitionSha256','closedPartitionSha256','canonicalReportsSha256'];
  const outcome={...Object.fromEntries(hashes.map(k=>[k,sha256(k)])),kind:'closed-9.8-retired-capture-transition',
    attempt:old.attempt,candidateId:scenario.candidateId,workspaceEpoch:proof.qualificationBinding.workspaceEpoch,
    ordinaryWindow:old.ordinaryWindow,physicalRoots:old.physicalRoots,selectedRelative:'recovered-workspaces/11111111-1111-4111-8111-111111111111',
    predicateSha256:'df724c3ab3fcbfa53da4ec611603ababe0839c5a41900b606583ffe8a54b27a0',
    predecessorProofSha256:previous?.proofSha256??null,canonicalReportCount:1,unchangedCatalogEarlyReturn:false,canonicalFunctionObserved:true};
  outcome.beforeLiveInventorySha256=previous?.closedLiveInventorySha256??outcome.baselineInventorySha256;
  outcome.beforeLiveClassificationSha256=previous?.closedLiveClassificationSha256??outcome.baselineClassificationSha256;
  outcome.beforePartitionSha256=previous?.closedPartitionSha256??outcome.baselinePartitionSha256;
  scenario.captureTransition=outcome;
  for(const [role,name,key] of [['packet','capture-transition-packet','packetSha256'],['proof','capture-continuity','proofSha256'],
      ['before','capture-before','beforeSha256'],['closed','capture-closed','closedSha256']]){
    const item=ref('/saved/attempt-'+old.attempt+'/'+name+'.json');
    proof.references[scenario.scenario+'/transition/'+role]=item;
    outcome[key]=item.sha256;
  }
  return outcome;
}

test('a pristine restore can use its original retired-only evidence after a measured deferred target restart', t=>{
  const proof=projection(t),scenario=proof.scenarios[2];
  const outcome=addRetiredTransition(proof,scenario);
  delete scenario.captureDeferred;
  for(const role of ['before','closed','writer'])delete proof.references[scenario.scenario+'/deferred/'+role];
  assert.equal(verifyStartupRetainedProjection(proof,proof.request),proof);
  outcome.physicalRoots=proof.scenarios[0].captureDeferred.physicalRoots;
  assert.throws(()=>verifyStartupRetainedProjection(proof,proof.request));
});

for (const [version, sources] of [
  ['2.33', RETAINED_233_STARTUP_SOURCES],
  ['2.35', RETAINED_235_STARTUP_SOURCES],
  ['2.35.1', RETAINED_2_35_1_STARTUP_SOURCES],
  ['2.35.4', RETAINED_2_35_4_STARTUP_SOURCES],
  ['2.36.1', RETAINED_2_36_1_STARTUP_SOURCES],
  ['2.36.2', RETAINED_2_36_2_STARTUP_SOURCES],
  ['2.36.3', RETAINED_2_36_3_STARTUP_SOURCES],
  ['2.36.4', RETAINED_2_36_4_STARTUP_SOURCES],
  ['2.36.5', RETAINED_2_36_5_STARTUP_SOURCES],
]) test('synthetic '+version+' projection requires separate retained history and all three retired transitions',t=>{
  const proof=projection(t,sources);
  const {references,scenarios,deferredCaptureHistory:history}=proof;
  const originals={parent:references.retainedParent};
  for(const word of ['first','second'])for(const role of ['Before','Closed','Preservation','Proof']){
    const key=word+role;
    originals[key]=ref('/original/'+key+'.json');
    references['retained-target/'+key]={...originals[key]};
  }
  for(const scenario of scenarios){
    const row=scenario.captureDeferred;
    Object.assign(row,{jobId:'22222222-2222-4222-8222-222222222222',beforeDisposition:'all-retired',
      closedDisposition:'all-retired',addedRetiredCount:row.addedCount,addedStageCount:0,addedReleasedCount:0,addedBuildRoleCount:0});
    addRetiredTransition(proof,scenario);
  }
  const first=scenarios[0].captureTransition;
  proof.retainedTargetAntecedent={format:1,kind:'closed-retained-target-capture-antecedent',originals,
    operationId:'33333333-3333-4333-8333-333333333333',jobId:'44444444-4444-4444-8444-444444444444',
    workspaceRootIdentity:first.physicalRoots[0],selectedRelative:first.selectedRelative,
    candidateId:history.priorCandidateId,workspaceEpoch:history.epoch,sourceManifestSha256:history.sourceManifestSha256,
    sourceEvidenceSha256:history.sourceEvidenceSha256,sourceRolesSha256:history.sourceRolesSha256};
  const verify=p=>verifyStartupRetainedProjection(p,p.request);
  assert.equal(verify(proof),proof);
  assert.equal(proof.productionAdmission,false);
  for(const [i,scenario] of scenarios.entries()){
    const missing=structuredClone(proof);
    delete missing.scenarios[i].captureTransition;
    assert.throws(()=>verify(missing),/complete-native-scenario-coverage-changed/,scenario.scenario);
  }
  for(const [change,reason] of [
    [p=>delete p.references['retained-target/secondProof'],/retained-target-original-reference-changed/],
    [p=>p.retainedTargetAntecedent.jobId=p.scenarios[0].captureDeferred.jobId,/complete-native-scenario-coverage-changed/],
    [p=>p.scenarios[1].captureTransition.predecessorProofSha256=null,/capture-transition-predecessor-changed/],
    [p=>delete p.references['pristine-prior-restoration/transition/proof'],/capture-transition-raw-references-required/],
  ]){
    const changed=structuredClone(proof);change(changed);
    assert.throws(()=>verify(changed),reason);
  }
});

// All identities, retained documents and timestamps below belong to the synthetic fixture.
function heldProjection(t){
  const {proof}=startupCommandFixture(t,{sameSchema60:true,sources:COMPLETE_CAPTURE_STARTUP_SOURCES});
  const binding=proof.qualificationBinding;
  assert.deepEqual(binding.helpers,COMPLETE_CAPTURE_STARTUP_HELPERS);
  const origin='/fixture/evidence/';
  const job='11111111-1111-4111-8111-111111111110';
  const selected=proof.scenarios[0].captureObservation.selectedRelative;
  const role=selected+'/openclaw-runtime/state/tmp/plugin-captures/11111111-1111-4111-8111-111111111112/owner.sqlite';
  proof.references.warmSource=ref(origin+'warm-source.json');
  proof.references['warm-source/workspaceManifest']=ref(origin+'warm-source-workspace-manifest.json');
  for(const item of ['started','process','ready','bootstrap','startup-0-capture-writer',
    'held-prior-native-capture','prior-stop','stopped-source','closed']){
    proof.references['warm-source/'+item]=ref(origin+'warm-origin/'+item+'.json');
  }
  proof.deferredCaptureHistory={kind:'held-prior-capture-origin',jobId:job,priorCandidateId:binding.prior.candidateId,
    epoch:binding.workspaceEpoch,selectedRole:role,sourceStatus:'stage',windows:{[role]:[10,20]},
    sourceManifestSha256:proof.references['warm-source/workspaceManifest'].sha256,
    sourceEvidenceSha256:proof.references['warm-source/held-prior-native-capture'].sha256,
    sourceRolesSha256:sha256('role'),sourceRosterSha256:sha256('original roster'),priorEvidenceSha256:sha256('prior proof')};
  const after=['all-retired','staging-present','released-present'];
  for(const [i,scenario] of proof.scenarios.entries()){
    const attempt=i+1,physicalRoots=scenario.captureObservation.physicalRoots;
    delete scenario.captureObservation;
    const docs={};
    for(const item of i===0?['before','closed']:['before','closed','writer']){
      const file=ref(origin+'attempt-'+attempt+'/startup-'+attempt+'-capture-'+item+'.json');
      proof.references[scenario.scenario+'/deferred/'+item]=file;
      docs[item]=file.sha256;
    }
    const previous=i===1?proof.scenarios[0].captureDeferred:null;
    scenario.captureDeferred={kind:'closed-native-deferred-capture',attempt,jobId:job,candidateId:scenario.candidateId,
      workspaceEpoch:binding.workspaceEpoch,physicalRoots,ordinaryWindow:[scenario.startedAtSeconds,scenario.closedAtSeconds],
      baselineSha256:sha256('baseline'),beforeRosterSha256:previous?.afterRosterSha256??sha256('original roster'),
      afterRosterSha256:sha256('after '+attempt),beforeSha256:docs.before,closedSha256:docs.closed,
      writerFileSha256:docs.writer??null,addedCount:1,removedCount:1,historySha256:digest(proof.deferredCaptureHistory),
      partitionSha256:sha256('partition'),admissionsSha256:sha256('admissions'),closedCatalogSha256:sha256('catalog'),
      predecessorSha256:previous?.closedSha256??null,beforeDisposition:previous?.closedDisposition??'staging-present',
      closedDisposition:after[i],addedRetiredCount:Number(i===0),addedStageCount:Number(i===1),
      addedReleasedCount:Number(i===2),addedBuildRoleCount:0};
  }
  return proof;
}

test('complete capture binds each held prior and retired, staged, or released closure to its original evidence',t=>{
  const initial=heldProjection(t);
  const verify=p=>verifyStartupRetainedProjection(p,p.request);
  for(const [source,disposition] of Object.entries({stage:'staging-present',released:'released-present',retired:'all-retired'})){
    const proof=structuredClone(initial);
    proof.deferredCaptureHistory.sourceStatus=source;
    for(const [i,s] of proof.scenarios.entries()){
      s.captureDeferred.historySha256=digest(proof.deferredCaptureHistory);
      if(i!==1)s.captureDeferred.beforeDisposition=disposition;
    }
    assert.equal(verify(proof),proof);
    for(const change of [
      p=>delete p.references['warm-source/stopped-source'],
      p=>p.qualificationBinding.helpers['operator_rehearsal.py']=DEFERRED_CAPTURE_STARTUP_HELPERS['operator_rehearsal.py'],
      p=>p.scenarios[1].captureDeferred.jobId='22222222-2222-4222-8222-222222222222',
      p=>p.scenarios[1].captureDeferred.writerFileSha256=null,
      p=>p.scenarios[2].captureDeferred.writerFileSha256=null,
      p=>p.scenarios[0].captureDeferred.addedBuildRoleCount=1,
      p=>p.scenarios[0].captureTransition={},
      p=>p.scenarios[2].captureDeferred.predecessorSha256=sha256('replayed')]){
      const changed=structuredClone(proof);change(changed);
      assert.throws(()=>verify(changed));
    }
  }
});

test('the previously shipped parked producer retains its exact helper bytes',()=>{
  for(const [name,expected] of Object.entries(PARKED_CAPTURE_STARTUP_HELPERS)){
    assert.equal(sha256(helperBytes(name,expected)),expected,name);
  }
  assert.notEqual(PARKED_CAPTURE_STARTUP_HELPERS['recovery.py'],COMPLETE_CAPTURE_STARTUP_HELPERS['recovery.py']);
});
