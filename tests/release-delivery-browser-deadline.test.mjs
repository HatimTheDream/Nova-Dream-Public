/** Synthetic, file-backed failure and postinstall receipts. No network or release owner. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { sha256, canonicalBrowser } from '../scripts/release-delivery-browser-primitives.mjs';
import { verifyDeadlineHistory } from '../scripts/release-browser-history.mjs';
import { DEADLINE_BRANCH, DEADLINE_SCOPE, DEADLINE_REASON, deadlineTerminal, verifyExpiredWindow, verifyRecoveryScope } from '../scripts/release-delivery-browser-deadline.mjs';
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
 const deadlineAtMs = 2701000, now = deadlineAtMs + 30000;
 const priorBundledTarget={candidateId:priorCandidateId,version:'2.36.4',buildVersion:'1.0.445'};
 const fullTarget={candidateId,version:'2.36.5',buildVersion:'1.0.446'};
 const binding = {operationId,epoch,descriptorSha256:sha256("descriptor"),priorCandidateId,priorBundledTarget,fullTarget,route:'full',
   options:{mode:'remote',suite:'tasks-search-focus',timeoutMs:2700000},
   windowPolicy:{kind:'one-prior-then-two-targets',priorCandidateId,targetCandidateId:candidateId,
     qualification:{reviewSha256:sha256('review'),planSha256:sha256('plan'),terminalSha256:sha256('terminal')}}};
 const original = {binding, startedAtMs:1000, deadlineAtMs};
 const document={...priorBundledTarget,frontendId:priorCandidateId,assets:'/__bundled/'+priorCandidateId+'/'};
 const prepared = {epoch,bindingSha256:hash(binding),draft:'Nova release verification '+operationId+' — retained unsent draft',
   document,memory:{operationId,milestone:'prior-draft-ready',maxBytes:2147483648,peakBytes:12345,
     events:'oom 0\noom_kill 0\noom_group_kill 0\n'},priorWindow:{epoch,reducedMotion:true,timeOrigin:20,document},startedAtMs:3000,
   priorWindowCount:1,windowPolicy:binding.windowPolicy.kind,twoPriorPages:'unverified-live',health:{candidateId:priorCandidateId}};
 const assistant = {key,conversationId:randomUUID(),nativeId:randomUUID(),savedMessageId:randomUUID(),
   replySha256:sha256('Nova verification ' + key + ' passed.')};
 const installedHealth = {candidateId,epoch,frontend:{id:candidateId,source:'bundled',version:fullTarget.version,buildVersion:fullTarget.buildVersion,blocked:true}};
 const input = {operationId,assistant,installed:{installedHealth},original:save('original.json',original),prepared:save('prepared.json',prepared)};
 const memory = {operationId,atMs:deadlineAtMs+3,maxBytes:2147483648,peakBytes:100,events:'oom 0\noom_kill 0\noom_group_kill 0\n'};
 const worker = {operationId,originalSha256:input.original.sha256,pid:702};
 const status = {state:'observed',operationId,originalSha256:input.original.sha256,observedAtMs:now,
   unitState:'ActiveState=inactive\nSubState=dead\nMainPID=0\n',ownedPids:[],files:{
    prepared,acceptance:null,'worker-identity':worker,heartbeat:{...worker,browserAlive:true,transport:'remote-direct',tunnelAlive:true,atMs:deadlineAtMs},'launch-result':{returncode:0},
    failed:{operationId,reason:DEADLINE_REASON,detail:DEADLINE_REASON,atMs:deadlineAtMs+1},
    closed:{operationId,browserClosed:true,tunnelClosed:true,transport:'remote-direct',atMs:deadlineAtMs+4,memory},
    'memory-browser-closed':memory,'memory-second-page-opened':null,'memory-second-page-ready':null,
    'memory-old-page-reloaded':null,'memory-new-page-ready':null,'memory-saved-reply-visible':null}};
 const owner = {session:save('session.json',{operationId})};
 const unit = 'nova-browser-' + operationId + '.service', invocation = '1'.repeat(32);
 const manager = {ActiveState:'active',SubState:'running',MainPID:'702',ControlGroup:'/system.slice/'+unit,InvocationID:invocation};
 const kernel = {'cgroup.procs':'702\n703'};
 const event = {_PID:'1',INVOCATION_ID:invocation,UNIT:unit,__REALTIME_TIMESTAMP:String((deadlineAtMs+6)*1000)};
 const edges = [
   {kind:'running',unit,invocation,tracked:[702,703],manager,kernel,atMs:deadlineAtMs-20000},
   {kind:'edge',manager,kernel,atMs:deadlineAtMs-1000},
   {kind:'end',atMs:deadlineAtMs+40,exited:[{pid:703,atMs:deadlineAtMs+3},{pid:702,atMs:deadlineAtMs+5}],stillTracked:[],
    manager:{ActiveState:'inactive',SubState:'dead',MainPID:'0'},lastCgroup:{'cgroup.procs':'','cgroup.events':'populated 0',
      'memory.peak':String(memory.peakBytes),'memory.max':String(memory.maxBytes),'memory.events':memory.events.trim()}},
   {kind:'events',atMs:deadlineAtMs+50,managerStatus:0,records:[{...event,markers:['runtime','time limit']},
    {...event,markers:['timeout'],UNIT_RESULT:'timeout'}]}
 ];
 function bind(value, samples=edges) {
  const processExit=save('exit-proof.json',{exitCode:0,stderr:save('err',Buffer.alloc(0)),
   stdout:save('observations',Buffer.from(samples.map(e=>JSON.stringify(e)).join('\n')))});
  const response = save('status.json',{exitCode:0,stderr:'',diagnosticsTruncated:false,stdout:JSON.stringify(value)});
  const observation = save('observed.json',{...value,transportElapsedMs:55});
  const review = save('review.json',{status:'passed',independentReview:true,operationId,reason:DEADLINE_REASON,response,observation,
    browserAliveAtLastHeartbeat:true,processExit});
  return {operationId,sessionId,owner,failure:{response,observation,review}};
 }
 const request = bind(status);
 const grant = null;
 const browser = {state:'gap',externalId:operationId,input,key,createdAtMs:deadlineAtMs+400,
   current:{key,observedAtMs:deadlineAtMs+500,reason:DEADLINE_REASON,receipt:null,output:null}};
 const journal = {deliveryOriginalOperatorContinuation:()=>grant,deliveryOperatorContinuation:()=>grant,
   deliveryPhase:()=>({state:'completed',current:{observedAtMs:deadlineAtMs+200}})};
 return {operationId,sessionId,now,original,prepared,input,status,request,grant,browser,journal,bind,save,edges};
}

test('expiry requires independently bound terminal bytes, clean closure and no completed transition', t => {
 const f = fixture(t);
 const valid = req => deadlineTerminal(req, f.input, f.original, f.prepared);
 assert.equal(valid(f.request).filesSha256,hash(f.status.files));
 for(const mutate of [
  s=>s.files.heartbeat.browserAlive=false,s=>s.files.heartbeat.atMs-=5000,s=>s.files.heartbeat.atMs+=2,
  s=>s.files.heartbeat.transport='other',s=>s.files.heartbeat.tunnelAlive=false,
  s=>s.ownedPids.push(701),s=>s.unitState='ActiveState=active\nMainPID=99\n',
  s=>s.files.acceptance={},s=>s.files['memory-new-page-ready']={},
  s=>s.files.failed.atMs=f.original.deadlineAtMs-1,s=>s.files.failed.reason='browser-dom-or-transport-check-failed',
  s=>s.files.closed.tunnelClosed=false,s=>s.files['memory-browser-closed'].events+='oom_kill 1\n',
  s=>s.files['worker-identity'].pid++,s=>s.files.prepared.draft='other',s=>s.originalSha256=sha256('other')
 ]) {
  const status=structuredClone(f.status); mutate(status);
  assert.throws(()=>valid(f.bind(status)),/deadline-/);
 }
 for(const mutate of [
  e=>e[0].invocation='2'.repeat(32),e=>e[1].kernel['cgroup.procs']='702',e=>e[1].atMs-=6000,
  e=>e[2].exited.pop(),e=>e[2].exited[1].atMs-=2,e=>e[2].stillTracked.push(703),
  e=>e[2].lastCgroup['memory.peak']='101',e=>e[2].lastCgroup['cgroup.events']='populated 1',
  e=>e[3].records[0].UNIT='another.service',e=>e[3].records[1].UNIT_RESULT='error',
  e=>e[3].records[0]._PID='22',e=>e[3].records[1].__REALTIME_TIMESTAMP='1'
 ]){
  const edges=structuredClone(f.edges);mutate(edges);
  assert.throws(()=>valid(f.bind(f.status,edges)),/deadline-/);
 }
 assert.throws(()=>valid({...f.request,sessionId:f.operationId}),/original-window/);
 const changed=structuredClone(f.request);
 changed.failure.review=f.save('no-review.json',{status:'passed',independentReview:false});
 assert.throws(()=>valid(changed),/transport-review/);
});

test('only a qualified ordinary start followed by a genuinely late confirmation explains this gap', t => {
 const f=fixture(t), verify=()=>verifyExpiredWindow(f.journal,f.request,f.browser,f.grant,f.now);
 verify();
 for(const name of ['deliveryOperatorContinuation','deliveryOriginalOperatorContinuation']){
   f.journal[name]=()=>({proof:{}});assert.throws(verify,/without-continuation/);f.journal[name]=()=>null;
 }
 f.grant={sha256:sha256('another')};assert.throws(verify,/without-continuation/);f.grant=null;
 for(const change of [b=>b.options.timeoutMs=1800000,b=>b.fullTarget.buildVersion='other',
   b=>b.sessionId=randomUUID(),b=>delete b.windowPolicy.qualification]){
   const changed=structuredClone(f.original);change(changed.binding);
   assert.throws(()=>deadlineTerminal(f.request,f.input,changed,f.prepared));
 }
 const original=f.request.owner.session;
 f.browser.current.receipt=original;assert.throws(verify,/original-gap/);f.browser.current.receipt=null;
 f.journal.deliveryPhase=()=>({state:'completed',current:{observedAtMs:f.original.deadlineAtMs-1}});
 assert.throws(verify,/late-confirmation/);
 assert.throws(()=>verifyRecoveryScope(f.request,{snapshot:{previousGrantSha256:null},acceptanceScope:'current-installed-browser-crash-recovery'}),/proof-request/);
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

test('history pins the ordinary 45-minute source, exact planned snapshot and 20-minute observation', t=>{
 const f=fixture(t),{input,original,sessionId,operationId,save,now}=f;
 const {priorBundledTarget:prior,fullTarget,epoch}=original.binding;
 const operation={operationId,workspaceEpoch:epoch,...fullTarget,priorCandidateId:prior.candidateId,
  priorVersion:prior.version,priorBuildVersion:prior.buildVersion};
 input.fullTarget=fullTarget;
 input.installed.operationId=operationId;
 const browserKey=f.browser.key, browserInputSha256=hash(input);
 const sources={private:{branch:DEADLINE_BRANCH},public:{branch:DEADLINE_BRANCH}};
 const request={format:1,kind:'nova-postinstall-browser-recovery-request',...f.request,operatorSources:sources,durationMs:1200000};
 const snapshot={previousGrantSha256:null,browserKey,browserInputSha256,descriptorSha256:original.binding.descriptorSha256,
  targetIdentity:sha256('target'),eventHighWaterMark:12,historySha256:sha256('events')};
 const operator={sources,adapterIdentity:sha256('qualified')};
 const readiness={kind:'nova-postinstall-browser-readiness',sessionId,operationId,hostWrites:false,originalClosed:true,
  remoteRecoveryAbsent:true,requestSha256:hash(request),inputSha256:hash(input),observedAtMs:now+1,
  profile:'original',sessions:'closed',sessionDatabase:'original',health:input.installed.installedHealth};
 const first=save('readiness.json',readiness);
 const plan=save('plan.json',{kind:'nova-postinstall-browser-recovery-plan',request,operationId,snapshot,operator,browserReadiness:first,
  plannedAtMs:now+2,readOnly:true,hostEffects:false,journalWrites:false});
 const review=save('review.json',{kind:'nova-postinstall-browser-plan-review',operationId,plan,status:'passed',independentReview:true,
  operatorAdapterIdentity:operator.adapterIdentity,readiness:first,originalTransitionCoverage:'unverified',
  eventHighWaterMark:snapshot.eventHighWaterMark,historySha256:snapshot.historySha256});
 const intent=save('intent.json',{kind:'nova-postinstall-browser-execution-intent',operationId,sessionId,plan,review,
  issuedAtMs:now+3,expiresAtMs:now+30000,browserOnly:true,automaticReplayPermitted:false});
 const authority={...scope,sessionId,snapshot,operator,browserKey,browserInputSha256,plan,
  startedAtMs:now+4,deadlineAtMs:now+4+request.durationMs,request:save('request.json',{...request,admission:{plan,review,intent}})};
 const profile={previousDelivery:{...scope,operationId},targetIdentity:snapshot.targetIdentity,
  operatorProvenance:save('provenance.json',{proof:authority,sha256:hash(authority),recordedAtMs:authority.startedAtMs})};
 const output={sessionId,checks:[{atMs:now+6}]};
 const data={profile,operation,input,output,authority,readiness};
 const verify=d=>verifyDeadlineHistory(d.profile,d.operation,d.input,d.output,d.authority,d.readiness);
 verify(data);
 for(const mutate of [
  d=>d.profile.previousDelivery.twoPriorPages='verified',d=>d.operation.version='changed',
  d=>d.readiness.profile='replacement',d=>d.output.sessionId=randomUUID(),d=>d.readiness.observedAtMs=now-1,
  d=>d.authority.snapshot.previousGrantSha256=sha256('another'),d=>d.authority.deadlineAtMs++,
  d=>d.authority.snapshot.eventHighWaterMark++,d=>d.operation.workspaceEpoch=randomUUID(),
  d=>d.profile.previousDelivery.mailFunctionalityCoverage='verified'
 ]){
  const copy=structuredClone(data);mutate(copy);assert.throws(()=>verify(copy));
 }
});
