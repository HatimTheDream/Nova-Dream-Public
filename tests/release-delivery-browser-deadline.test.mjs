/** Synthetic, file-backed failure and postinstall receipts. No network or release owner. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { sha256, canonicalBrowser } from '../scripts/release-delivery-browser-primitives.mjs';
import { DEADLINE_SCOPE, DEADLINE_REASON, deadlineTerminal, deadlineGrant, verifyRecoveryScope } from '../scripts/release-delivery-browser-deadline.mjs';
import { DEADLINE_CHECKS, RECOVERY_MAIL_POLICY, RECOVERY_GAPS, verifySavedHistory } from '../scripts/release-delivery-postinstall-browser-worker.mjs';
import { postinstallCoverage } from '../scripts/release-delivery-postinstall-recovery.mjs';
import { verifyPostinstallBrowserRecovery } from '../scripts/release-delivery-postinstall-browser.mjs';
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
 const operationId = randomUUID(), sessionId = randomUUID(), key = randomUUID(), epoch = randomUUID();
 const candidateId = sha256('current'), priorCandidateId = sha256('prior');
 const deadlineAtMs = 1801000, now = deadlineAtMs + 30000;
 const binding = {operationId,epoch,priorCandidateId,route:'full',options:{mode:'remote',timeoutMs:1800000},
   windowPolicy:{kind:'one-prior-then-two-targets',priorCandidateId,targetCandidateId:candidateId}};
 const original = {binding, startedAtMs:1000, deadlineAtMs};
 const prepared = {epoch,bindingSha256:hash(binding),draft:'Synthetic test draft',startedAtMs:3000,
   priorWindowCount:1,windowPolicy:binding.windowPolicy.kind,twoPriorPages:'unverified-live',health:{candidateId:priorCandidateId}};
 const assistant = {key,conversationId:randomUUID(),nativeId:randomUUID(),savedMessageId:randomUUID(),
   replySha256:sha256('Nova verification ' + key + ' passed.')};
 const installedHealth = {candidateId,epoch,frontend:{id:candidateId,source:'bundled',version:'9.8.7',buildVersion:'1.0.33',blocked:true}};
 const input = {operationId,assistant,installed:{installedHealth},original:save('original.json',original),prepared:save('prepared.json',prepared)};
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
 const grant = {sha256:sha256('original grant'),eventId:100,proof:{kind:'nova-same-schema-returned-rehearsal-grant',
   originalHistoryPreserved:true,automaticRenewal:false,expiresAtMs:now+1000}};
 const admission = {eventId:101,recordedAtMs:700,admission:{grantSha256:grant.sha256,session:owner.session}};
 const browser = {state:'gap',externalId:operationId,input,key,createdAtMs:deadlineAtMs+400,
   current:{key,observedAtMs:deadlineAtMs+500,reason:DEADLINE_REASON,receipt:null,output:null}};
 const journal = {deliveryOriginalOperatorContinuation:()=>grant,deliveryReturnedRehearsalAdmission:()=>admission,
   deliveryPhase:()=>({state:'completed',current:{observedAtMs:deadlineAtMs+200}})};
 return {operationId,sessionId,now,original,prepared,input,status,request,grant,admission,browser,journal,bind,save};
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

test('only the same admitted grant with a genuinely late confirmation can explain this gap', t => {
 const f=fixture(t), verify=()=>deadlineGrant(f.journal,f.request,f.browser,f.grant,f.now);
 verify();
 const original=f.admission.admission.session;
 f.admission.admission.session=f.save('other.json',{other:true});
 assert.throws(verify,/admitted-grant/); f.admission.admission.session=original;
 f.grant.proof.browserReservation={};assert.throws(verify,/admitted-grant/);delete f.grant.proof.browserReservation;
 f.browser.current.receipt=original;assert.throws(verify,/original-gap/);f.browser.current.receipt=null;
 f.journal.deliveryPhase=()=>({state:'completed',current:{observedAtMs:f.original.deadlineAtMs-1}});
 assert.throws(verify,/late-confirmation/);
 assert.throws(()=>verifyRecoveryScope(f.request,{acceptanceScope:'current-installed-browser-crash-recovery'}),/proof-request/);
 assert.throws(()=>postinstallCoverage({...scope,mailActivityPolicy:undefined,mailFunctionalityCoverage:undefined}));
 assert.throws(()=>postinstallCoverage({...scope,originalTransitionCoverage:'verified'}));
});

test('fresh history requires the exact existing conversation and one message with matching identity, role and content', t=>{
 const {assistant:a}=fixture(t).input;
 const history={conversationId:a.conversationId,nativeId:a.nativeId,
   messages:[{id:a.savedMessageId,role:'assistant',text:'Nova verification '+a.key+' passed.'}]};
 assert.equal(verifySavedHistory(history,a).replySha256,a.replySha256);
 for(const edit of [h=>h.nativeId='other',h=>h.conversationId='other',h=>h.messages.push(h.messages[0]),
   h=>h.messages[0].role='user',h=>h.messages[0].text='changed',h=>h.messages[0].id='other']){
  const copy=structuredClone(history);edit(copy);assert.throws(()=>verifySavedHistory(copy,a));
 }
});

test('postinstall acceptance needs distinct current windows, source draft, fresh reload and blocked mail', t=>{
 const {input,operationId,sessionId,now,save,request,prepared}=fixture(t);
 const plan=postinstallReadinessFixture(input,{sessionId,now,requestSha256:hash(request),mailPolicy:scope});
 const proof={kind:'nova-postinstall-browser-observation-authority',...scope,operationId,sessionId,
   browserInputSha256:hash(input),request:save('request.json',request),browserReadiness:save('ready.json',plan),
   startedAtMs:now,deadlineAtMs:now+600000,automaticRenewal:false,installationPermitted:false,assistantDispatchPermitted:false};
 const output=postinstallAcceptanceFixture(save,input,proof,save('grant.json',proof));
 output.acceptanceScope=DEADLINE_SCOPE;
 assert.throws(()=>verifyPostinstallBrowserRecovery(output,input),/required-check/);
 const window=timeOrigin=>({document:output.loadedDocument,timeOrigin,epoch:input.installed.installedHealth.epoch,reducedMotion:false});
 const reply=output.checks.find(c=>c.name==='existing-saved-reply-visible').detail;
 const extra={'two-current-documents':{count:2,original:window(1),opened:window(2),draftSha256:sha256(prepared.draft)},
   'saved-reply-after-reload':{before:window(1),after:window(3),reply,screenshotSha256:output.screenshot.sha256}};
 output.checks=DEADLINE_CHECKS.map((name,i)=>({name,passed:true,atMs:now+1000+i,
   detail:extra[name]??output.checks.find(c=>c.name===name).detail}));
 const verify=value=>{
  value.checkReceipts=value.checks.map(c=>save('check.json',c));
  return verifyPostinstallBrowserRecovery(value,input);
 };
 assert.equal(verify(output),output);
 for(const mutate of [v=>v.checks[7].detail.opened.timeOrigin=1,v=>v.checks[7].detail.draftSha256=sha256('other'),
  v=>v.checks[10].detail.after.timeOrigin=1,v=>v.checks[10].detail.reply={...reply,savedMessageId:'other'},
  v=>v.fence.mailRequestsForwarded=1,v=>v.fence.sessionPosts=6,v=>v.newAssistantMessages=1,v=>v.installationDispatched=true]){
  const copy=structuredClone(output); mutate(copy); assert.throws(()=>verify(copy));
 }
});
