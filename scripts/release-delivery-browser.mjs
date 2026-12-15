/** Real-browser acceptance uses one retained, pre-publication browser. A lost
 * browser is an explicit gap; resuming never fabricates an old window. */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, openSync, closeSync, fsyncSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { readEvidenceFile, sha256 } from './release-plan.mjs';
import { validateJournalDirectory } from './release-coordinate.mjs';
import { assistantAcceptanceInput } from './release-delivery-assistant.mjs';
import {verifyExistingReplyAcceptance,existingReplyCoverage} from './release-delivery-existing-reply.mjs';
import {prepareRemoteBrowser,remoteBrowserAcceptance,remoteBrowserCall} from './release-delivery-browser-remote.mjs';
import {operatorObservationDeadline,verifyContinuationGrant} from './release-delivery-continuation.mjs';
import {verifyPublicationBrowserContinuation,linkedBrowserBinding,verifyLinkedBrowserRecord,verifyAcceptedBrowserRecord,browserWindowRecoveryProbe,assertBrowserWindowRecoveryUnmaterialized} from './release-delivery-browser-continuation.mjs';
import {fullRemoteWindowMs,normalRemoteLimitMs,verifyRemoteWindow,verifyRemoteBrowserMemory,verifyRetainedWindowPolicy,verifyRetainedPreparation} from './release-delivery-browser-primitives.mjs';
import {ordinaryWindowQualification} from './release-delivery-browser-qualification.mjs';
import {verifyFullBundledIdentity,verifyDocumentIdentity,verifyWindowPairEvidence,browserSelectorDiagnostics} from './release-delivery-browser-checks.mjs';

const ref = z.object({ path:z.string().min(1), sha256:z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const localBrowserOptionsSchema = z.object({ format:z.literal(1), node:ref, executable:ref, playwright:ref, ssh:ref,
  baseUrl:z.literal('http://127.0.0.1:4383'), timeoutMs:z.number().int().min(300000).max(7200000),
  suite:z.enum(['tasks-search-escape','tasks-search-focus']) }).strict();
export const browserOptionsSchema=z.union([localBrowserOptionsSchema,z.object({format:z.literal(1),mode:z.literal('remote'),node:ref,executable:ref,playwright:ref,
  baseUrl:z.literal('http://127.0.0.1:4383'),timeoutMs:z.union([z.number().int().min(300000).max(normalRemoteLimitMs),z.literal(fullRemoteWindowMs)]),suite:z.enum(['tasks-search-escape','tasks-search-focus']),
  user:z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/),directoryRoot:z.string().regex(/^\/opt\/[a-z][a-z0-9-]{1,63}$/)}).strict()]);
export const canonicalBrowser = v => JSON.stringify(v, (_key,x) => x && typeof x==='object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])) : x);
const need=(v,r)=>{if(!v)throw Error(r);};
const hash=v=>sha256(canonicalBrowser(v));
const safe=e=>/^[a-z][a-z0-9-]{0,99}$/.test(e?.message??'')?e.message:'browser-producer-response-unavailable';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const read=p=>JSON.parse(readFileSync(p,'utf8'));
export function writeBrowserOnce(path,value) {
  const bytes=canonicalBrowser(value)+'\n';
  if(existsSync(path)){need(readFileSync(path,'utf8')===bytes,'browser-original-file-changed');return;}
  const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
}
export function browserBinding(context,options,transport) {
  const op=context.descriptor.operation;
  let fullTarget,priorBundledTarget,ordinaryPolicy;
  if(context.prior.route.route==='full'){
    const candidateId=context.prior.route.targetCandidateId;
    need(context.prior.sign?.candidateId===candidateId&&context.prior.sign.priorCandidateId===op.priorCandidateId
      &&(op.candidateId==null||op.candidateId===candidateId),'browser-full-target-binding-changed');
    fullTarget={candidateId,version:op.version,buildVersion:op.buildVersion};
    const target=JSON.parse(readEvidenceFile(context.descriptor.target)),base=target.bases?.private;
    need(base?.candidateId===op.priorCandidateId,'browser-prior-bundled-binding-changed');
    const manifest=JSON.parse(readEvidenceFile(base.manifest));
    priorBundledTarget={candidateId:base.candidateId,version:manifest.version,buildVersion:manifest.buildVersion};
    if([options,target.browserTools].some(tools=>tools?.mode==='remote' && tools.timeoutMs>normalRemoteLimitMs)){
      need(canonicalBrowser(options)===canonicalBrowser(target.browserTools)
        &&canonicalBrowser(transport)===canonicalBrowser(target.transport),'browser-full-window-target-changed');
    }
    ordinaryPolicy=ordinaryWindowQualification(context.descriptor,target,context.prior.route);
  }
  const binding={format:1,operationId:context.descriptor.operation.id,descriptorSha256:hash(context.descriptor),
    options:browserOptionsSchema.parse(options),transport,route:context.prior.route.route,
    ...(fullTarget?{fullTarget,priorBundledTarget}:{}),
    priorCandidateId:context.descriptor.operation.priorCandidateId,epoch:context.descriptor.operation.workspaceEpoch};
  const grant=context.journal?.deliveryOperatorContinuation?.(op.id)?.proof;
  if(ordinaryPolicy){
    need(!grant?.browserWindowPolicy&&verifyRetainedWindowPolicy(ordinaryPolicy,binding),'browser-qualification-policy-conflict');
    binding.windowPolicy=ordinaryPolicy;
  }else if(grant?.kind==='nova-prepackage-dependency-correction'&&verifyRetainedWindowPolicy(grant.browserWindowPolicy,binding))
    binding.windowPolicy=grant.browserWindowPolicy;
  if(options.mode==='remote')verifyRemoteWindow(binding);
  return binding;
}
function directory(context) {
  return validateJournalDirectory(join(context.journal.directory,'browser-session'),{create:true});
}
function original(context,options,transport,now=Date.now()) {
  let dir=directory(context),binding=browserBinding(context,options,transport),linkedContinuation=null;
  const saved=context.journal.deliveryOperatorContinuation?.(context.descriptor.operation.id);
  if(saved?.proof.kind==='nova-expired-publication-continuation'){
    const {proof}=verifyContinuationGrant(context.journal,context.descriptor.operation.id,{effect:false,now});
    const browser=verifyPublicationBrowserContinuation(proof.browser,{descriptor:context.descriptor,journal:context.journal,now});
    linkedContinuation=proof;binding=linkedBrowserBinding(binding,browser,proof);
    dir=validateJournalDirectory(join(dir,'successor-'+browser.successorSessionId),{create:true});
  }
  const path=join(dir,'original.json');
  if(!existsSync(path))return {dir,path,binding,record:null,linkedContinuation};
  const record=read(path);need(isDeepStrictEqual(record.binding,binding),'browser-original-binding-changed');
  need(Number.isSafeInteger(record.startedAtMs)&&record.deadlineAtMs===record.startedAtMs+options.timeoutMs,'browser-original-clock-changed');
  verifyLinkedBrowserRecord(record);return {dir,path,binding,record,linkedContinuation};
}
async function waitResult(dir,name,budget=90000) {
  const deadline=Date.now()+budget,path=join(dir,name);
  while(Date.now()<deadline){
    if(existsSync(path))return read(path);
    if(existsSync(join(dir,'failed.json')))throw Error(read(join(dir,'failed.json')).reason);
    if(existsSync(join(dir,'closed.json')))throw Error('browser-original-session-closed');
    await sleep(250);
  }
  throw Error('browser-original-response-unavailable');
}
function proofReference(dir,name) {
  const path=join(dir,name);return {path,sha256:sha256(readFileSync(path))};
}
export function verifyBrowserSessionAlive(dir,record,now=Date.now()) {
  need(now<record.deadlineAtMs,'browser-original-deadline-exhausted');
  need(!existsSync(join(dir,'failed.json'))&&!existsSync(join(dir,'closed.json')),'browser-original-session-closed');
  const heartbeat=read(join(dir,'heartbeat.json'));
  need(heartbeat.originalSha256===sha256(readFileSync(join(dir,'original.json')))&&heartbeat.operationId===record.binding.operationId
    &&heartbeat.browserAlive===true&&heartbeat.tunnelAlive===true&&Number.isSafeInteger(heartbeat.pid)&&heartbeat.pid>1
    &&Number.isSafeInteger(heartbeat.atMs)&&heartbeat.atMs<=now&&now-heartbeat.atMs<=5000,'browser-original-session-unavailable');
  try{process.kill(heartbeat.pid,0);}catch{throw Error('browser-original-worker-unavailable');}
}
export async function prepareDeliveryBrowser(context,{options,transport,launch=spawn,clock=Date.now,inspectOnly=false,run}={}) {
  const kept=original(context,options,transport,clock());
  if(options.mode==='remote'){
    if(kept.linkedContinuation&&(!kept.record||!existsSync(join(kept.dir,'remote-launch-intent.json')))){
      const {proof}=verifyContinuationGrant(context.journal,context.descriptor.operation.id,{effect:true,now:clock()});
      const reservation=proof.browserReservation;
      need(reservation?reservation.deadlineAtMs<=proof.expiresAtMs:kept.record?kept.record.deadlineAtMs<=proof.expiresAtMs:clock()+options.timeoutMs<=proof.expiresAtMs,'browser-successor-budget-exceeds-grant');
    }
    return prepareRemoteBrowser(kept,context,{options,transport,
      deliveryDeadline:()=>operatorObservationDeadline(context.journal,context.descriptor.operation.id),inspectOnly:kept.linkedContinuation?false:inspectOnly,clock,run});
  }
  if(existsSync(join(kept.dir,'prepared.json'))){
    const prepared=read(join(kept.dir,'prepared.json'));
    need(prepared.bindingSha256===hash(kept.binding),'browser-preparation-binding-changed');
    verifyBrowserSessionAlive(kept.dir,kept.record,clock());
    return proofReference(kept.dir,'prepared.json');
  }
  if(!kept.record){
    need(!inspectOnly,'browser-original-preparation-not-dispatched');
    need(typeof context.beforeNewEffect==='function','browser-fresh-effect-gate-required');await context.beforeNewEffect();
    readEvidenceFile(options.node,{maximum:128*1024**2});
    const now=clock();writeBrowserOnce(kept.path,{binding:kept.binding,startedAtMs:now,deadlineAtMs:now+options.timeoutMs});
    // Reservation precedes spawn. Lost launch response is observed, never launched again.
    const output=openSync(join(kept.dir,'worker.log'),'a',0o600);
    try{const child=launch(options.node.path,[fileURLToPath(new URL('./release-delivery-browser-driver.mjs',import.meta.url)),kept.path],
      {cwd:kept.dir,detached:true,windowsHide:true,stdio:['ignore',output,output],shell:false});
      child.on('error',()=>{});child.unref();
    }finally{closeSync(output);}
  }
  const prepared=await waitResult(kept.dir,'prepared.json');
  need(prepared.bindingSha256===hash(kept.binding),'browser-preparation-binding-changed');
  verifyBrowserSessionAlive(kept.dir,read(kept.path),clock());
  return proofReference(kept.dir,'prepared.json');
}
export function browserAcceptanceInput(context,options,transport) {
  const installed=assistantAcceptanceInput(context),assistant=context.prior.assistant;
  need(assistant?.kind==='nova-delivery-saved-assistant-reply'&&typeof assistant.key==='string'
    &&assistant.savedReplyAccepted===true&&assistant.browserUiVerified===false,'browser-saved-assistant-reply-required');
  if(installed.existingAssistantReply)verifyExistingReplyAcceptance(assistant,installed);
  else need(assistant.acceptanceMode===undefined,'browser-assistant-observation-mode-changed');
  const kept=original(context,options,transport);
  need(kept.record&&existsSync(join(kept.dir,'prepared.json')),'browser-pre-promotion-session-required');
  const prepared=read(join(kept.dir,'prepared.json'));
  need(prepared.bindingSha256===hash(kept.binding),'browser-preparation-binding-changed');
  if(installed.route==='full')verifyFullBundledIdentity(installed.installedHealth,kept.binding.fullTarget);
  return {format:1,operationId:installed.operationId,installed,assistant,
    ...(installed.route==='full'?{fullTarget:kept.binding.fullTarget}:{}),
    original:proofReference(kept.dir,'original.json'),prepared:proofReference(kept.dir,'prepared.json')};
}
export function verifyBrowserAcceptance(output,input,{requireCleanup=true,acceptedPredecessorId}={}) {
  if(input.installed.existingAssistantReply)verifyExistingReplyAcceptance(input.assistant,input.installed);
  else need(input.assistant.acceptanceMode===undefined,'browser-assistant-observation-mode-changed');
  need(isDeepStrictEqual(output?.assistantAcceptanceMode,existingReplyCoverage(input.assistant).assistantAcceptanceMode)&&isDeepStrictEqual(output?.nativeRunActivityCoverage,existingReplyCoverage(input.assistant).nativeRunActivityCoverage),'browser-assistant-coverage-changed');
  if(input.installed.existingAssistantReply){const a=input.assistant,expected={connectionGeneration:a.observedConnectionGeneration,historicalConnectionGeneration:a.connectionGeneration,operationId:a.operationId,nativeRunId:a.nativeRunId,accountProfileId:a.observedAccountProfileId};need(isDeepStrictEqual(output.existingReplyObservation,{before:expected,after:expected}),'browser-existing-reply-observation-changed');}
  else need(output.existingReplyObservation===undefined,'browser-unqualified-existing-reply-proof');
  const original=JSON.parse(readEvidenceFile(input.original)),prepared=JSON.parse(readEvidenceFile(input.prepared));
  if(original.binding?.options?.mode==='remote' && original.binding.options.timeoutMs>normalRemoteLimitMs){
    verifyRemoteWindow(original.binding);
    need(Number.isSafeInteger(original.startedAtMs)&&Number.isSafeInteger(original.deadlineAtMs)
      &&original.deadlineAtMs-original.startedAtMs===fullRemoteWindowMs,'browser-original-clock-changed');
  }
  if (acceptedPredecessorId === undefined) verifyLinkedBrowserRecord(original);
  else {
    need(requireCleanup === true && acceptedPredecessorId === input.operationId, 'browser-accepted-operation-changed');
    verifyAcceptedBrowserRecord(original, acceptedPredecessorId);
  }
  const retained=verifyRetainedWindowPolicy(original.binding.windowPolicy,original.binding);
  if(retained){
    verifyRetainedPreparation(original.binding,prepared);verifyWindowPairEvidence(original.binding,prepared,output.windowCoverage);
  }else need(output.windowCoverage===undefined&&output.targetMemory===undefined,'browser-window-policy-unbound');
  need(original.binding.operationId===input.operationId&&original.binding.route===input.installed.route
    &&prepared.bindingSha256===hash(original.binding)&&prepared.epoch===original.binding.epoch
    &&prepared.document.candidateId===original.binding.priorCandidateId,'browser-preparation-proof-changed');
  need(output?.kind==='nova-real-browser-acceptance'&&output.operationId===input.operationId
    &&output.inputSha256===hash(input)&&output.accepted===true&&output.browserUiVerified===true
    &&output.gatewayCoverage==='not-tested-loopback-host-surface'
    &&output.savedReplySha256===input.assistant.replySha256
    &&output.savedMessageId===input.assistant.savedMessageId,'browser-acceptance-binding-changed');
  const expected=input.installed.installedHealth,loaded=output.loadedDocument;
  if(input.installed.route==='full'){
    need(isDeepStrictEqual(input.fullTarget,original.binding.fullTarget),'browser-full-target-binding-changed');
    verifyFullBundledIdentity(expected,input.fullTarget);
    verifyDocumentIdentity(loaded,expected,{route:'full'});
    need(isDeepStrictEqual(output.selectorDiagnostics,browserSelectorDiagnostics(expected)),'browser-selector-diagnostic-proof-changed');
  }else need(!expected.frontend?.blocked,'browser-service-identity-changed');
  need(loaded?.candidateId===expected.candidateId&&loaded.frontendId===expected.frontend.id
    &&loaded.version===expected.frontend.version&&loaded.buildVersion===expected.frontend.buildVersion
    &&isDeepStrictEqual(output.originalDocument,prepared.document),'browser-loaded-document-proof-changed');
  need(output.startedAtMs===prepared.startedAtMs&&output.startedAtMs>=original.startedAtMs
    &&Number.isSafeInteger(output.completedAtMs)&&output.completedAtMs>=output.startedAtMs
    &&output.completedAtMs<=original.deadlineAtMs,'browser-acceptance-original-deadline-changed');
  const names=['old-document-retained',input.installed.route==='frontend'?'old-lazy-module':'old-client-fence','new-document-identity','retained-draft-after-refresh','ui-behavior','saved-assistant-reply-visible','owned-draft-cleaned'];
  need(Array.isArray(output.checks)&&new Set(output.checks.map(c=>c.name)).size===output.checks.length
    &&names.every(name=>output.checks.filter(c=>c.name===name&&c.passed===true).length===1),'browser-required-check-missing');
  readEvidenceFile(output.screenshot,{maximum:16*1024**2});
  const closed=JSON.parse(readEvidenceFile(output.closed));
  need(closed.operationId===input.operationId&&closed.browserClosed===true&&closed.tunnelClosed===true,'browser-owned-process-closeout-incomplete');
  if(original.binding.options.mode==='remote'){
    // Earlier immutable evidence predates the worker's cgroup samples.
    if(retained||prepared.memory!==undefined||closed.memory!==undefined){
      verifyRemoteBrowserMemory(prepared.memory,input.operationId,retained?'prior-draft-ready':'second-page-ready');
      verifyRemoteBrowserMemory(closed.memory,input.operationId,'browser-closed');
      let peak=prepared.memory.peakBytes;
      const sampleMatches=(sample,milestone)=>isDeepStrictEqual(sample,read(join(dirname(input.original.path),'memory-'+milestone+'.json')));
      if(retained)need(sampleMatches(prepared.memory,'prior-draft-ready')&&sampleMatches(closed.memory,'browser-closed'),'browser-memory-evidence-changed');
      if(retained)for(const name of ['new-page-ready','old-page-reloaded','saved-reply-visible']){
        const sample=output.targetMemory?.[name];verifyRemoteBrowserMemory(sample,input.operationId,name);
        need(sampleMatches(sample,name),'browser-memory-evidence-changed');
        need(sample.peakBytes>=peak,'browser-memory-peak-regressed');peak=sample.peakBytes;
      }
      need(closed.memory.peakBytes>=peak,'browser-memory-peak-regressed');
    }
    const unit=JSON.parse(readEvidenceFile(output.remoteUnitCloseout));
    need(unit.operationId===input.operationId&&unit.originalSha256===input.original.sha256
      &&/ActiveState=(inactive|failed)\n/.test(unit.unitState)&&unit.unitState.includes('MainPID=0\n')&&unit.ownedPids?.length===0,'browser-remote-process-closeout-incomplete');
    if(requireCleanup){const cleanup=JSON.parse(readEvidenceFile(output.remoteCleanup));
      need(cleanup.operationId===input.operationId&&cleanup.evidencePreserved===true&&Array.isArray(cleanup.removed)
        &&cleanup.removed.every(name=>['profile','config','cache'].includes(name)),'browser-remote-cleanup-proof-changed');}
  }
}
export function createBrowserAcceptanceAdapter({options,transport,storeReceipt,run:remoteRun}={}) {
  const expected=context=>browserAcceptanceInput(context,options,transport);
  const validate=context=>need(isDeepStrictEqual(context.input,expected(context)),'browser-acceptance-input-changed');
  const run=async(context,observeOnly=false)=>{
    const kept=original(context,options,transport),input=expected(context),path=join(kept.dir,'accept-request.json');
    if(options.mode==='remote'){
      try{const output=await remoteBrowserAcceptance(context,{options,transport,dir:kept.dir,input,observeOnly,run:remoteRun,
        verifyBeforeCleanup:output=>verifyBrowserAcceptance(output,input,{requireCleanup:false})});
        if(!output)return {state:'uncertain',reason:'browser-original-request-not-dispatched',output:null,receipt:null,externalId:input.operationId};
        verifyBrowserAcceptance(output,input);const receipt=storeReceipt(context.journal,context.intent.key,'browser-acceptance.json',Buffer.from(canonicalBrowser(output)+'\n'));
        return {state:'completed',reason:'real-browser-acceptance-passed',output,receipt,externalId:input.operationId};
      }catch(error){return {state:'gap',reason:safe(error),output:null,receipt:null,externalId:input.operationId};}
    }
    if(!existsSync(path)){
      if(observeOnly)return {state:'uncertain',reason:'browser-original-request-not-dispatched',output:null,receipt:null,externalId:input.operationId};
      need(typeof context.beforeNewEffect==='function','browser-fresh-effect-gate-required');await context.beforeNewEffect();
      writeBrowserOnce(path,{key:context.intent.key,input});
    }else need(isDeepStrictEqual(read(path),{key:context.intent.key,input}),'browser-original-request-changed');
    try {
      const output=await waitResult(kept.dir,'acceptance.json',observeOnly?1000:180000);verifyBrowserAcceptance(output,input);
      const receipt=storeReceipt(context.journal,context.intent.key,'browser-acceptance.json',Buffer.from(canonicalBrowser(output)+'\n'));
      return {state:'completed',reason:'real-browser-acceptance-passed',output,receipt,externalId:input.operationId};
    }catch(error){return {state:'gap',reason:safe(error),output:null,receipt:null,externalId:input.operationId};}
  };
  return {input:async context=>expected(context),validate,execute:context=>run(context),observe:context=>run(context,true),inspect:context=>run(context,true),
    verify:async(value,context)=>{if(value.state==='completed'){verifyBrowserAcceptance(value.output,expected(context));
      need(isDeepStrictEqual(JSON.parse(readEvidenceFile(value.receipt)),value.output),'browser-receipt-changed');}}};
}

/** Read-only remote admission before the journal fixes the new authority clock. */
export async function inspectBrowserWindowRecoveryReadiness(context,{options,transport,clock=Date.now,run}={}){
 const original=browserWindowRecoveryProbe({...context,now:clock()});
 need(isDeepStrictEqual(original.binding.options,browserOptionsSchema.parse(options))&&isDeepStrictEqual(original.binding.transport,transport),'browser-window-recovery-target-changed');
 assertBrowserWindowRecoveryUnmaterialized(context.journal,context.request.browser.successorSessionId);
 const remote=await remoteBrowserCall(original,transport,'readiness',{},run);
 assertBrowserWindowRecoveryUnmaterialized(context.journal,context.request.browser.successorSessionId);
 return{format:1,kind:'nova-browser-window-recovery-readiness',operationId:context.descriptor.operation.id,
  descriptorSha256:hash(context.descriptor),requestSha256:hash(context.request),observedAtMs:clock(),original,remote,hostWrites:false,localSessionAbsent:true};
}
