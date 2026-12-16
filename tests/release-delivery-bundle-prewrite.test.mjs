import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { packageUpdateBundle } from '../scripts/update-bundle.mjs';
import { sha256 } from '../scripts/release-plan.mjs';
import { consumeBundlePrewritePermit } from '../scripts/release-storage-default.mjs';
import { prepackageRequestSchema, planBundlePrewrite } from '../scripts/release-delivery-continuation.mjs';
import { childNames, prewriteBranch, prewriteKind, prewriteSnapshot, verifyDefectiveProducer, verifyPrewriteAuthorization,
  verifyPrewritePlan, verifyRecordedClaim, verifyPrewriteOutput, verifyPrewriteLauncher } from '../scripts/release-delivery-bundle-prewrite.mjs';

// Frozen producer family, independent of whatever code runs this test.
const hashes = {
  "release-delivery-full.mjs": "ea25e945602d37557c6daa721ba06759467b41b8673f56f28bf3cf62f1e68df1",
  "release-delivery-startup-retained.mjs": "71f92705bc4ec32b4cf34a3b4b0b82730bc94e42e4839f2ade3b92ce22a054af",
  "release-delivery-dependencies.mjs": "57191a56547121560795b846e87f777f0852ab54a54c0f6ae5be6fafd17cece8",
  "release-delivery-full-host.mjs": "8680e4e1bd3f1c882dc99a17bfd348a14783b924c74418f1cca8dc2f99042650",
  "update-bundle.mjs": "a6bf2f8f8b8b6ef948959509e2edab4753e3c3733b0e45f859ed34f3b88142bc",
  "release-delivery-package.mjs": "d281872bd27e76358e32af85edada5ff0f24c86b1e635a157a0972a87e70ffcd",
  "release-deliver.mjs": "98318f501e62c63817222dbfd9e339302601c6ba5d847e3a5542bd8151c36242",
  "release-delivery-journal.mjs": "d3d1bbd305d4542b9e74479b9cb41394f614a675edecbc7257ddbd64444ffe69"
};
const graph = Object.entries(hashes).map(([name,sha256])=>({name,sha256}));
const host = {priorVersion:'2.36.5',priorBuildVersion:'1.0.446'};
const release = {version:'2.42.1',buildVersion:'1.0.481'};
const adapterIdentity='8ac728006ba21bf1d8ccc889984895f4c084f535f29c814c1daf17ee4bcbbd5f';
const operation = {...release,agentVersion:'2026.9.8',priorAgentVersion:'2026.9.8',priorCandidateId:sha256('base')};
const producer = {
  release:{compatibility:{fromNovaVersion:host.priorVersion,fromSchemaVersion:60,toSchemaVersion:60}},
  startupQualification:{binding:{targets:{private:release,public:release}}}
};

test('only the exact producer and transition with a deterministically rejected prior build qualify',()=>{
  const verify=(g=graph,p=producer,h=host)=>verifyDefectiveProducer(g,{operation,adapterIdentity},p,h);
  verify();
  assert.throws(()=>verifyDefectiveProducer(graph,{operation,adapterIdentity:sha256('other')},producer,host),/unrecognized-operator/);
  for(const row of graph)assert.throws(()=>verify(graph.map(r=>r===row?{...r,sha256:sha256('other')}:r)),/producer-not-affected/);
  assert.throws(()=>verify(graph,{...producer,runtime:{}}),/wrong-transition/);
  assert.throws(()=>verify(graph,producer,{...host,priorBuildVersion:'1.0.445'}),/wrong-transition/);
  assert.throws(()=>verify(graph,{...producer,startupQualification:{binding:{targets:{public:release}}}}),/wrong-transition/);
});
test('a flag, a copied token or a writable journal never authorizes a plan or a first write',async()=>{
  for(const v of [true,{},null,undefined,{verified:true}])assert.throws(()=>consumeBundlePrewritePermit(v,randomUUID(),sha256('x')),/live-storage-permit/);
  await assert.rejects(planBundlePrewrite({readOnly:false},randomUUID(),{}),/untouched-readonly/);
});

function fixture(t) {
  const directory=realpathSync(mkdtempSync(join(tmpdir(),'nova-prewrite-'))),id=randomUUID(),at=1700010000000;
  const db=new DatabaseSync(':memory:');
  t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true});});
  const save=(name,value)=>{
    const path=join(directory,name);
    writeFileSync(path,Buffer.isBuffer(value)?value:JSON.stringify(value)+'\n',{mode:0o600,flag:'wx'});
    return {path,sha256:sha256(readFileSync(path))};
  };
  const reserve=(input={})=>({key:randomUUID(),input,createdAtMs:at-2000,inputSha256:sha256(JSON.stringify(input)),state:'uncertain',externalId:null});
  const route={route:'full',targetCandidateId:sha256('private'),publicCandidateId:sha256('public')};
  const parent=reserve({route,options:{host}}); parent.externalId=parent.key;
  const pair={...producer,operationId:id,key:parent.key,directory:join(directory,'dependency-'+parent.key,'pair'),
    candidateId:route.targetCandidateId,publicCandidateId:route.publicCandidateId,priorCandidateId:operation.priorCandidateId};
  mkdirSync(pair.directory,{recursive:true});
  const child={parentKey:parent.key,parentInputSha256:parent.inputSha256};
  const bundle=reserve({...child,payload:{pair},priorResultsSha256:sha256('{}')});
  const phases={package:parent,'package/bundle':bundle};
  for(const name of childNames){
    const row=reserve(child),output=name==='pair'?pair:{name};
    row.state='completed';row.current={key:row.key,externalId:row.key,output,receipt:save('step-'+name,output)};
    phases['package/'+name]=row;
  }
  db.exec('CREATE TABLE delivery_observations(id INTEGER PRIMARY KEY,operation_id TEXT,phase TEXT,at_ms INTEGER,observation_hash TEXT,observation_json TEXT)');
  const observe=(phase,patch={})=>{
    const {key,externalId}=phases[phase];
    const raw=JSON.stringify({key,externalId,state:'uncertain',reason:'dependency-response-unavailable',receipt:null,output:null,...patch});
    db.prepare('INSERT INTO delivery_observations VALUES(NULL,?,?,?,?,?)').run(id,phase,at-1000,sha256(raw),raw);
  };
  observe('package/bundle');observe('package');
  const journal={db,directory,loadDelivery:()=>({descriptor:{operation,adapterIdentity}}),deliveryPhase:(op,name)=>op===id?phases[name]:null};
  const scope=prewriteSnapshot(journal,id,graph);
  const destination='delivery-full-'+parent.key+'.json';
  return {journal,at,id,observe,parent,bundle,phases,pair,scope,directory,destination,save};
}

test('first resume must belong to the same waiting launcher, entries, configuration and process tree',t=>{
  const {id,at,save}=fixture(t),ref=save('stub.json',{format:1});
  const runtime={path:ref.path,sha256:ref.sha256};
  const config=save('config.json',{runner:ref,python:runtime});
  const request=save('original.json',{node:runtime,storageBudget:ref,releaseInput:ref});
  const session=save('session.json',{operationId:id,request,config,mode:'resume',issuedAtMilliseconds:at,
    operatorContinuation:{operatorEntry:ref},observationIntent:ref});
  const owner={pid:42,parentPid:35,executable:runtime.path,created:'/Date('+(at-100)+')/',commandLineSha256:sha256('cli')};
  const worker={...owner,pid:43,parentPid:42};
  const launcher={format:1,kind:'verified-waiting-release-launcher',operationId:id,config,mode:'resume',start:ref,budget:ref,
    entry:ref,runner:ref,node:runtime,owner,worker,dispatchAuthority:false};
  const check=(patch={})=>verifyPrewriteLauncher(save('waiting-launcher-'+randomUUID()+'.json',{...launcher,...patch}),session);
  assert.deepEqual(check().launcher,launcher);
  for(const changed of [{worker:{...worker,parentPid:99}},{operationId:randomUUID()},{node:config},{config:request},
    {mode:'start'},{dispatchAuthority:true},{owner:{...owner,created:'/Date('+(at+1)+')/'}}])assert.throws(()=>check(changed),/launcher/);
  assert.throws(()=>verifyPrewriteLauncher(save('other.json',launcher),session),/launcher/);
});

function authorized(t) {
  const f=fixture(t),{at,id,scope,save,journal}=f;
  const requestRef=save('original.json',{id});
  const seed={format:1,kind:prewriteKind,operationId:id,historical:{root:f.directory,manifest:requestRef},
    owner:{request:requestRef,session:requestRef,attempts:[{launcher:requestRef,intent:requestRef,exit:requestRef,childResult:requestRef,stdout:requestRef}]},
    operatorSources:Object.fromEntries(['private','public'].map(key=>[key,{branch:prewriteBranch,root:f.directory,repository:key,commit:'a'.repeat(40)}])),
    ciRuns:{private:98,public:99},durationMs:1000000};
  const expected={bytes:3,sha256:sha256('abc'),runnerSha256:sha256('runner')},graphId=sha256('operator');
  const snapshot={bundlePrewrite:scope,descriptorSha256:sha256('descriptor'),targetIdentity:sha256('target'),prerequisites:[],ownerPids:[21,22]};
  const plan=save('plan.json',{format:1,kind:'nova-bundle-prewrite-plan',readOnly:true,hostEffects:false,journalWrites:false,request:seed,
    scope,descriptorSha256:snapshot.descriptorSha256,targetIdentity:snapshot.targetIdentity,prerequisites:[],ownerPids:[21,22],
    operatorIdentity:graphId,expected,at:at-5000});
  const review=save('review.json',{independentReview:true,status:'passed',reviewer:'synthetic',operationId:id,plan,singleUse:true,reviewedAtMs:at-1000});
  const intent=save('intent.json',{kind:'nova-bundle-prewrite-intent',operationId:id,plan,review,parentKey:scope.parent.key,
    bundleKey:scope.bundle.key,automaticRetry:false,at,expiresAtMs:at+600000});
  const request=prepackageRequestSchema.parse({...seed,admission:{plan,review,intent}});
  const grant={proof:{...snapshot,expectedBundle:expected,operationId:id,request:save('request.json',request),admission:request.admission,issuedAtMs:at,expiresAtMs:at+seed.durationMs},
    sha256:sha256('grant')};
  const dispatch=save('dispatch.json',{storageResult:{observationExpiresAtMilliseconds:at+120000}});
  const session=save('session.json',{operationId:id,request:seed.owner.request,continuationDispatch:dispatch,operatorContinuation:{grantSha256:grant.sha256},
    issuedAtMilliseconds:at+1,mode:'resume'});
  const storage={admission:{operationId:id,grantSha256:grant.sha256,session,dispatch,verifiedAtMs:at+2},sha256:sha256('storage')};
  const authorize=(time=at+3,s=storage)=>verifyPrewriteAuthorization(journal,id,grant,s,time);
  return {...f,grant,storage,request,expected,snapshot,graphId,authorize};
}
test('a plan needs its own independent review, finite separate intent and exact operator, scope, owner and bytes',t=>{
  const {request,snapshot,expected,at,graphId,save}=authorized(t);
  const check=(req=request,snap=snapshot,metadata=expected,time=at,graph=graphId)=>verifyPrewritePlan(req,snap,metadata,time,graph);
  check();
  assert.throws(()=>check({...request,durationMs:1000011}),/plan-changed/);
  assert.throws(()=>check(request,{...snapshot,ownerPids:[21,23]}),/plan-changed/);
  assert.throws(()=>check(request,snapshot,{...expected,bytes:42}),/plan-changed/);
  assert.throws(()=>check(request,snapshot,expected,at,sha256('wrong')),/plan-changed/);
  assert.throws(()=>check(request,snapshot,expected,at+600000),/intent-invalid/);
  const bad=(name,patch)=>({...request,admission:{...request.admission,[name]:save('bad-'+name,{...JSON.parse(readFileSync(request.admission[name].path)),...patch})}});
  assert.throws(()=>check(bad('review',{independentReview:false})),/not-reviewed/);
  assert.throws(()=>check(bad('intent',{automaticRetry:true})),/intent-invalid/);
  assert.throws(()=>check(bad('plan',{journalWrites:true})),/plan-changed/);
  const {admission,...seed}=request;
  assert.equal(prepackageRequestSchema.safeParse(seed).success,false);
  assert.equal(prepackageRequestSchema.safeParse({...request,kind:'nova-expired-prepackage-request'}).success,false);
});
test('reserved child, six prior steps, producer observations and their receipts are bound',t=>{
  const {journal,id,scope,phases,observe}=fixture(t);
  assert.deepEqual(prewriteSnapshot(journal,id,graph,scope),scope);
  assert.throws(()=>prewriteSnapshot(journal,id,graph,{...scope,pairSha256:sha256('different')}),/reservations-changed/);
  phases['package/pair'].state='failed';
  assert.throws(()=>prewriteSnapshot(journal,id,graph),/child-not-complete/);
  phases['package/pair'].state='completed';
  observe('package/bundle',{reason:'other-unknown-outcome'});
  assert.throws(()=>prewriteSnapshot(journal,id,graph),/other-outcome/);
  writeFileSync(phases['package/pair'].current.receipt.path,'mutated');
  assert.throws(()=>prewriteSnapshot(journal,id,graph,scope));
});

test('fresh storage, no later observation, exact keys and an active grant are mandatory',t=>{
  const {authorize,at,storage,grant,id,parent,bundle,observe}=authorized(t);
  const claim=authorize();
  assert.equal(claim.parentKey,parent.key);
  assert.equal(claim.bundleKey,bundle.key);
  assert.equal(claim.automaticRetry,false);
  assert.equal(claim.writeBeforeMs,at+120001);
  assert.throws(()=>verifyRecordedClaim(id,grant,storage,{...claim,writeBeforeMs:at+300000}),/claim-changed/);
  assert.deepEqual(verifyRecordedClaim(id,grant,storage,claim),claim);
  assert.throws(()=>verifyRecordedClaim(id,grant,storage,{...claim,bundleKey:randomUUID()}),/claim-changed/);
  assert.throws(()=>authorize(at+3,null),/admission-required/);
  assert.throws(()=>authorize(at+120001),/first-write-expired/);
  assert.throws(()=>authorize(grant.proof.expiresAtMs),/admission-required/);
  assert.throws(()=>authorize(at+3,{...storage,admission:{...storage.admission,grantSha256:sha256('wrong')}}),/admission-required/);
  bundle.inputSha256=sha256('substituted');
  assert.throws(()=>authorize(),/intent-changed/);
  bundle.inputSha256=claim.expected.sha256; // Still different from the reservation.
  assert.throws(()=>authorize(),/intent-changed/);
  bundle.inputSha256=grant.proof.bundlePrewrite.bundle.inputSha256;
  observe('package/bundle');
  assert.throws(()=>authorize(),/later-observation/);
});
test('each partial output, competing directory or previously completed parent prevents a write',t=>{
  for(const part of ['','.metadata.json']){
    const {destination,authorize,save}=authorized(t);
    save(destination+part,Buffer.from('partial'));
    assert.throws(()=>authorize(),/output-present/);
  }
  const {directory,parent,authorize}=authorized(t);
  parent.state='completed';assert.throws(()=>authorize(),/intent-changed/);parent.state='uncertain';
  mkdirSync(join(directory,'dependency-'+randomUUID()));
  assert.throws(()=>authorize(),/other-output/);
});
test('normal observation must verify output bytes and exact metadata against the first-write claim',t=>{
  const {authorize,save,directory,destination,expected}=authorized(t);
  const claim=authorize(),bundle=save(destination,Buffer.from('abc')),bundleMetadata=save(destination+'.metadata.json',expected);
  verifyPrewriteOutput(claim,{bundle,bundleMetadata},directory);
  assert.throws(()=>verifyPrewriteOutput(claim,{bundle,bundleMetadata:save('other.json',expected)},directory),/output-mismatch/);
  writeFileSync(bundle.path,'abd');
  assert.throws(()=>verifyPrewriteOutput(claim,{bundle,bundleMetadata},directory));
});
test('an extra or substituted member between preview and encoding prevents both exclusive writes',t=>{
  const {pair,destination,directory}=fixture(t),path=join(directory,destination),runner=join(pair.directory,'install.py');
  writeFileSync(runner,'original',{flag:'wx'});
  const bytes=Buffer.from(JSON.stringify({format:1,files:[{name:'install.py',data:Buffer.from('original').toString('base64'),sha256:sha256('original')}]}));
  const expected={bytes:bytes.length,sha256:sha256(bytes),runnerSha256:sha256('original')};
  const deny=()=>{
    assert.throws(()=>packageUpdateBundle(pair.directory,path,expected),/produced-bytes-changed/);
    assert.equal(existsSync(path),false);
    assert.equal(existsSync(path+'.metadata.json'),false);
  };
  writeFileSync(runner,'replaced');deny();
  writeFileSync(runner,'original');const extra=join(pair.directory,'extra.py');
  writeFileSync(extra,'extra');deny();rmSync(extra);
  assert.throws(()=>packageUpdateBundle(pair.directory,path,expected,Date.now()-1),/first-write-expired/);
  assert.equal(existsSync(path),false);
  assert.equal(existsSync(path+'.metadata.json'),false);
  assert.deepEqual(packageUpdateBundle(pair.directory,path,expected),expected);
  assert.throws(()=>packageUpdateBundle(pair.directory,path,expected),{code:'EEXIST'});
  assert.deepEqual(readFileSync(path),bytes);
});
