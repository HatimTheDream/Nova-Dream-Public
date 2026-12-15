/** Synthetic, file-backed failure and postinstall receipts. No network or release owner. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { sha256, canonicalBrowser } from '../scripts/release-delivery-browser-primitives.mjs';
import { DEADLINE_SCOPE, DEADLINE_REASON, DEADLINE_CHECKS, deadlineTerminal } from '../scripts/release-browser-history.mjs';
import { RECOVERY_MAIL_POLICY, RECOVERY_GAPS } from '../scripts/release-delivery-postinstall-browser-worker.mjs';
import { verifyPostinstallBrowserRecovery, verifyAcceptedDeadlineProfile } from '../scripts/release-delivery-postinstall-browser.mjs';
import { initializeFixture, completedDeliveryFixture } from '../support/delivery-initialize-fixture.mjs';
import { initializeDeliveryInput, deriveDeliveryConfiguration, validateAcceptedProfile, exportSuccessorProfile }
  from '../scripts/release-delivery-initialize.mjs';
import { postinstallReadinessFixture, postinstallAcceptanceFixture } from '../support/postinstall-browser-fixture.mjs';

const hash = value => sha256(canonicalBrowser(value));
const scope = {acceptanceScope: DEADLINE_SCOPE, originalTransitionCoverage:'unverified',
  transitionCoverageGaps: [...RECOVERY_GAPS], ...RECOVERY_MAIL_POLICY};

function fixture(t) {
 const dir = mkdtempSync(join(tmpdir(), 'nova-deadline-'));
 t.after(() => { assert.equal(dirname(dir), tmpdir()); rmSync(dir, {recursive:true}); });
 let count = 0;
 function save(name, data) {
  const path = join(dir, String(++count) + '-' + name);
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data) + '\n');
  writeFileSync(path, bytes, {flag:'wx'});
  return {path, sha256:sha256(bytes)};
 }
 const f = initializeFixture(t);
 const op = f.request.operation;
 const { operationId, workspaceEpoch:epoch, candidateId, priorCandidateId } = op;
 const sessionId=randomUUID(), key=randomUUID();
 const priorBundledTarget={candidateId:priorCandidateId,version:op.priorVersion,buildVersion:op.priorBuildVersion};
 const fullTarget={candidateId,version:op.version,buildVersion:op.buildVersion};
 const deadlineAtMs = 1801000, now = deadlineAtMs + 30000;
 const binding = {operationId,epoch,priorCandidateId,priorBundledTarget,fullTarget,descriptorSha256:sha256('descriptor'),route:'full',options:{mode:'remote',timeoutMs:1800000},
   windowPolicy:{kind:'one-prior-then-two-targets',priorCandidateId,targetCandidateId:candidateId}};
 const original = {binding, startedAtMs:1000, deadlineAtMs};
 const prepared = {epoch,bindingSha256:hash(binding),draft:'Synthetic test draft',startedAtMs:3000,
   priorWindowCount:1,windowPolicy:binding.windowPolicy.kind,twoPriorPages:'unverified-live',health:{candidateId:priorCandidateId}};
 const assistant = {key,conversationId:randomUUID(),nativeId:randomUUID(),savedMessageId:randomUUID(),
   replySha256:sha256('Nova verification ' + key + ' passed.')};
 const installedHealth={candidateId,epoch,frontend:{id:candidateId,source:'bundled',version:op.version,buildVersion:op.buildVersion,blocked:true}};
 const input={operationId,assistant,fullTarget,installed:{operationId,installedHealth},
   original:save('original.json',original),prepared:save('prepared.json',prepared)};
 const memory = {operationId,atMs:deadlineAtMs+3,maxBytes:2147483648,peakBytes:100,events:'oom 0\noom_kill 0\noom_group_kill 0\n'};
 const worker = {operationId,originalSha256:input.original.sha256,pid:702};
 const status = {state:'observed',operationId,originalSha256:input.original.sha256,observedAtMs:now,
   unitState:'ActiveState=inactive\nSubState=dead\nMainPID=0\n',ownedPids:[],files:{
    prepared,acceptance:null,'worker-identity':worker,heartbeat:{...worker,browserAlive:false},'launch-result':{returncode:0},
    failed:{operationId,reason:DEADLINE_REASON,detail:DEADLINE_REASON,atMs:deadlineAtMs+1},
    closed:{operationId,browserClosed:true,tunnelClosed:true,transport:'remote-direct',atMs:deadlineAtMs+4,memory},
    'memory-browser-closed':memory,'memory-second-page-opened':null,'memory-second-page-ready':null,
    'memory-old-page-reloaded':null,'memory-new-page-ready':null,'memory-saved-reply-visible':null}};
 const owner = {session:save('session.json',{operationId})};
 function bind(value) {
  const response = save('status.json',{exitCode:0,stderr:'',diagnosticsTruncated:false,stdout:JSON.stringify(value)});
  const observation = save('observed.json',{...value,transportElapsedMs:55});
  const review = save('review.json',{status:'passed',independentReview:true,operationId,reason:DEADLINE_REASON,response,observation});
  return {operationId,sessionId,owner,failure:{response,observation,review}};
 }
 const request = bind(status);
 return {f,op,operationId,sessionId,now,original,prepared,input,status,request,bind,save};
}

test('expiry requires independently bound terminal bytes, clean closure and no completed transition', t => {
 const f = fixture(t);
 const valid = req => deadlineTerminal(req, f.input, f.original, f.prepared);
 assert.equal(valid(f.request).filesSha256,hash(f.status.files));
 for(const mutate of [
  s=>s.ownedPids.push(701),s=>s.unitState='ActiveState=active\nMainPID=99\n',
  s=>s.files.acceptance={},s=>s.files['memory-new-page-ready']={},
  s=>s.files.failed.atMs=f.original.deadlineAtMs-1,s=>s.files.failed.reason='browser-dom-or-transport-check-failed',
  s=>s.files.closed.tunnelClosed=false,s=>s.files['memory-browser-closed'].events+='oom_kill 1\n',
  s=>s.files['worker-identity'].pid++,s=>s.files.prepared.draft='other',s=>s.originalSha256=sha256('other')
 ]) {
  const status=structuredClone(f.status); mutate(status);
  assert.throws(()=>valid(f.bind(status)),/deadline-/);
 }
 assert.throws(()=>valid({...f.request,sessionId:f.operationId}),/original-window/);
 const changed=structuredClone(f.request);
 changed.failure.review=f.save('no-review.json',{status:'passed',independentReview:false});
 assert.throws(()=>valid(changed),/transport-review/);
});

function closedHistory(t) {
 const {f,op,input,operationId,sessionId,now,save,request,original,prepared}=fixture(t);
 const source={branch:'operator/project-focus-installed-browser'};
 const operator={sources:{private:source,public:source},adapterIdentity:sha256('test-adapter')};
 Object.assign(request,{format:1,kind:'nova-postinstall-browser-recovery-request',operatorSources:operator.sources,durationMs:1200000});
 const ready=postinstallReadinessFixture(input,{sessionId,now,requestSha256:hash(request),mailPolicy:scope});
 const readiness=save('readiness.json',ready);
 const snapshot={browserKey:randomUUID(),browserInputSha256:hash(input),descriptorSha256:original.binding.descriptorSha256,
   targetIdentity:f.profile.targetIdentity,historySha256:sha256('history'),eventHighWaterMark:12};
 const plan=save('plan.json',{kind:'nova-postinstall-browser-recovery-plan',operationId,request,operator,snapshot,
   browserReadiness:readiness,readOnly:true,hostEffects:false,journalWrites:false,plannedAtMs:now});
 const review=save('independent.json',{kind:'nova-postinstall-browser-plan-review',operationId,plan,readiness,
   historySha256:snapshot.historySha256,eventHighWaterMark:12,status:'passed',independentReview:true,
   originalTransitionCoverage:'unverified',operatorAdapterIdentity:operator.adapterIdentity});
 const intent=save('intent.json',{kind:'nova-postinstall-browser-execution-intent',operationId,sessionId,plan,review,
   browserOnly:true,automaticReplayPermitted:false,issuedAtMs:now,expiresAtMs:now+600000});
 request.admission={plan,review,intent};
 const proof={format:1,kind:'nova-postinstall-browser-observation-authority',...scope,operationId,sessionId,
   browserInputSha256:hash(input),request:save('request.json',request),browserReadiness:readiness,
   browserKey:snapshot.browserKey,operator,plan,snapshot,startedAtMs:now,deadlineAtMs:now+request.durationMs,
   automaticRenewal:false,installationPermitted:false,assistantDispatchPermitted:false};
 const output=postinstallAcceptanceFixture(save,input,proof,save('grant.json',proof));
 output.acceptanceScope=DEADLINE_SCOPE;
 const window=timeOrigin=>({document:output.loadedDocument,timeOrigin,epoch:input.installed.installedHealth.epoch,reducedMotion:false});
 const reply=output.checks.find(c=>c.name==='existing-saved-reply-visible').detail;
 const extra={'two-current-documents':{count:2,original:window(1),opened:window(2),draftSha256:sha256(prepared.draft)},
   'saved-reply-after-reload':{before:window(1),after:window(3),reply,screenshotSha256:output.screenshot.sha256}};
 output.checks=DEADLINE_CHECKS.map((name,i)=>({name,passed:true,atMs:now+1000+i,
   detail:extra[name]??output.checks.find(c=>c.name===name).detail}));
 output.checkReceipts=output.checks.map(c=>save('check.json',c));
 const profile=f.profile;
 profile.accepted.feedDependencies={archive:save('dependencies.tgz',Buffer.from('fixture')),metadata:save('metadata.json',{})};
 profile.operatorProvenance=save('closed.json',{proof,recordedAtMs:now,sha256:hash(proof)});
 profile.previousDelivery={...scope,operationId,browserAccepted:true,descriptorSha256:sha256('descriptor file'),
   assistantReceipt:save('assistant.json',input.assistant),publicationReceipt:save('publication.json',{}),
   sourceCandidates:{private:f.target.bases.private.manifest,public:f.target.bases.public.manifest},
   browserInput:save('browser-input.json',input),browserReceipt:save('browser-receipt.json',output)};
 f.input.profile=save('accepted.json',profile);
 return {profile,f,op,input,output,save,reply,plan};
}

test('a closed deadline observation proves only the old installation and cannot authorize a new one',t=>{
 const {profile,op,input,output,save,reply,plan}=closedHistory(t);
 const verify=value=>{
  value.checkReceipts=value.checks.map(c=>save('check.json',c));
  return verifyAcceptedDeadlineProfile(profile,op,value,input);
 };
 assert.equal(verify(output),output);
 assert.throws(()=>verifyPostinstallBrowserRecovery(output,input));
 for(const change of [{operationId:randomUUID()},{candidateId:sha256('other')},{priorCandidateId:sha256('old')},
   {workspaceEpoch:randomUUID()},{buildVersion:'1.0.300'}]){
  assert.throws(()=>verifyAcceptedDeadlineProfile(profile,{...op,...change},output,input),/installed-target-changed/);
 }
 for(const mutate of [v=>v.checks[7].detail.opened.timeOrigin=1,v=>v.checks[7].detail.draftSha256=sha256('other'),
  v=>v.checks[10].detail.after.timeOrigin=1,v=>v.checks[10].detail.reply={...reply,savedMessageId:'other'},
  v=>v.fence.mailRequestsForwarded=1,v=>v.fence.sessionPosts=6,v=>v.newAssistantMessages=1,v=>v.installationDispatched=true]){
  const copy=structuredClone(output); mutate(copy); assert.throws(()=>verify(copy));
 }

 writeFileSync(plan.path,'{}');
 assert.throws(()=>verify(output),/hash|changed|mismatch/);
});

test('successor export checks deadline history before rotating both bases and keeps the old evidence immutable',async t=>{
 const {profile,f}=closedHistory(t);
 const original=readFileSync(f.input.profile.path);
 const first=await initializeDeliveryInput(f.put('input-history.json',f.input).path,{protect:f.protect,clock:()=>f.now,
   derive:(input,prior)=>deriveDeliveryConfiguration(input,prior,f.options)});
 const c=completedDeliveryFixture(f,first);
 const result=await exportSuccessorProfile(c.journal,f.input.operationId,f.options);
 const next=JSON.parse(readFileSync(result.profile.path));
 assert.equal(next.previousDelivery.operationId,f.input.operationId);
 assert.equal(next.previousDelivery.acceptanceScope,undefined);
 assert.notEqual(next.accepted.identity.sha256,profile.accepted.identity.sha256);
 assert.deepEqual(readFileSync(f.input.profile.path),original);
 validateAcceptedProfile(next,JSON.parse(readFileSync(next.target.path)));
 assert.deepEqual(await exportSuccessorProfile(c.journal,f.input.operationId,f.options),result);
});
