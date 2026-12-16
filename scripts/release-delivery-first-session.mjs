/** Finite, audited first-session acceptance for an already installed pair.
 * There is no code path from this command to packaging or installation.
 * The expired browser can only decline. Observing current pages is governed
 * separately by the existing browser-only admission, review and intent.
 */
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFileSync,existsSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {readReleaseInputFile,sha256} from './release-plan.mjs';
import {validateJournalDirectory} from './release-coordinate.mjs';
import {consumeFirstSessionPermit} from './release-storage-default.mjs';
import {createDeliveryRegistry, fixedCommand} from './release-delivery-adapters.mjs';
import {qualifyOperatorSources,verifyOperatorCi} from './release-delivery-continuation.mjs';
import {writeBrowserOnce} from './release-delivery-browser-primitives.mjs';
import {createBrowserAcceptanceAdapter,browserBinding} from './release-delivery-browser.mjs';
import {DEADLINE_REASON} from './release-delivery-browser-deadline.mjs';
import {verifyTerminalReview, observeFirstSession} from './release-first-session-status.mjs';
import {verifiedInstallation, sessionSnapshot, verifyFirstSession} from './release-first-session-owner.mjs';
import {readSessionRef as json,firstSessionRequest,firstSessionAuthority,SESSION_AUTHORITY,SESSION_PLAN,
  SESSION_MS, SESSION_STEPS,digest,verifySessionAdmission} from './release-first-session-policy.mjs';

const need=(v,r)=>{if(!v)throw Error(r);};
const denied=()=>{throw Error('first-session-no-browser-effects');};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function evidenceStore(journal){
 const dir=validateJournalDirectory(join(journal.directory,'delivery-first-session-evidence'),{create:true});
 return (name,value)=>{
  const path=join(dir,name+'-'+digest(value)+'.json');
  writeBrowserOnce(path,value);
  return {path,sha256:sha256(readFileSync(path))};
 };
}

async function qualify(request,d,save,planOnly){
 const operator=await qualifyOperatorSources(request,d);
 const target=json(d.target);
 operator.ci={};
 for(const side of ['private','public']){
  const source=operator.sources[side],runId=request.ciRuns[side];
  if(planOnly){
   const ref=save('ci-request-'+side,{format:1,source,runId,tools:target.sourceTools});
   const args=[fileURLToPath(new URL('release-operator-ci.py',import.meta.url)),'--request',ref.path,'--request-sha256',ref.sha256];
   const result=JSON.parse(await fixedCommand(target.sourceTools.python.path,args,{maximum:8*1024**2,timeoutMs:180000}));
   operator.ci[side]=save('ci-'+side,verifyOperatorCi(result,source));
  }else operator.ci[side]=json(request.admission.plan).operator.ci[side];
  need(verifyOperatorCi(json(operator.ci[side]),source).run.id===runId,'first-session-operator-ci-changed');
 }
 return operator;
}

function validateClosedBrowser(context,request){
 const {descriptor}=context,target=json(descriptor.target),original=json(request.original);
 need(same(browserBinding(context,target.browserTools,target.transport),original.binding)
   &&Date.now()>=original.deadlineAtMs&&!existsSync(join(context.journal.directory,'browser-session','accept-request.json')),
   'first-session-unrequested-expired-browser-required');
 return target;
}

// Use the original adapter's deadline rejection, with both its effect gate
// and transport explicitly disabled. Never construct a synthetic browser gap.
async function originalBrowserGap(context,request){
 const {journal,descriptor}=context,id=descriptor.operation.id;
 const target=validateClosedBrowser(context,request);
 const adapter=createBrowserAcceptanceAdapter({options:target.browserTools,transport:target.transport,run:denied,storeReceipt:denied});
 const input=await adapter.input(context);
 need(same(input.original,request.original)&&same(input.prepared,request.prepared),'first-session-original-browser-input-changed');
 await adapter.validate({...context,input});
 const {intent,newlyReserved}=journal.reserveDeliveryPhase(id,'browser',input,Date.now());
 need(newlyReserved,'first-session-original-browser-already-reserved');
 const safe={...context,input,intent,beforeNewEffect:denied};
 const result=await adapter.execute(safe);
 need(result.state==='gap'&&result.reason===DEADLINE_REASON&&result.externalId===id
   &&result.output===null&&result.receipt===null,'first-session-deadline-response-required');
 await adapter.verify(result,safe);
 journal.recordDeliveryObservation(id,'browser',{key:intent.key,...result},Date.now());
}

export async function observeOneReply(context,adapter,deadline,{clock=Date.now,pause=wait}={}){
 const {descriptor,journal,intent}=context,id=descriptor.operation.id;
 let last;
 while(clock()<deadline){
  let observed;
  try { observed=await adapter.observe(context); }
  catch(error){
   const submit=journal.deliveryPhase(id,'assistant/submit');
   if(error?.readyReadLost!==true||error.message!=='assistant-original-host-response-unavailable'
      ||!submit||!journal.acknowledgedDeliveryJob(id,submit.phase,submit.key,'assistant-submit-dispatched-once')
      ||clock()>=deadline)throw error;
   const report=json(error.privateDiagnostic);
   need(report.kind==='private-full-assistant-transport-failure'&&report.operationId===id
     &&report.parentKey===intent.key&&report.mode==='ready'&&!report.transport.stdout
     &&(report.transport.uncertain===true||report.transport.exitCode===255),'first-session-read-interruption-changed');
   observed={state:'uncertain',reason:'assistant-original-ready-read-interrupted',externalId:id,
     output:{submitKey:submit.key,readDiagnostic:error.privateDiagnostic},receipt:null};
  }
  await adapter.verify(observed,context);
  last=journal.recordDeliveryObservation(id,'assistant',{...observed,key:intent.key},clock());
  if(last.state==='completed'||last.state==='failed'||observed.state!=='uncertain')break;
  // Only read the original ready/submit/history. No new call to a session
  // or mutation whose outcome is uncertain, and no new request ID.
  const submit=journal.deliveryPhase(id,'assistant/submit');
  if(!submit||!['running','uncertain','completed'].includes(submit.state)
    ||!journal.acknowledgedDeliveryJob(id,submit.phase,submit.key,'assistant-submit-dispatched-once'))break;
  const delay=Math.min(4000,deadline-clock());
  if(delay<1000)break;
  await pause(delay);
 }
 return last;
}

export async function reconcileFirstSession(journal,id,requestRef,{planOnly,permit}){
 const request=firstSessionRequest.parse(json(requestRef));
 need(request.operationId===id&&journal.readOnly===planOnly&&Boolean(request.admission)!==planOnly,
   'first-session-separate-plan-and-execution-required');
 const mode=planOnly?'plan-first-session':'reconcile-first-session';
 if(planOnly)consumeFirstSessionPermit(permit,journal,id,requestRef,mode);
 const start=sessionSnapshot(journal,id,request),record=journal.loadDelivery(id),descriptor=record.descriptor;
 need(Date.now()>=journal.deliveryOperatorContinuation(id).proof.expiresAtMs,'first-session-prior-authority-active');
 const {identity,prior}=verifiedInstallation(journal,id);
 verifyTerminalReview(json(request.failure.review),request,identity,start);
 const context={descriptor,prior,journal};
 validateClosedBrowser(context,request);
 const save=evidenceStore(journal);
 const operator=await qualify(request,descriptor,save,planOnly);
 if(!planOnly)verifySessionAdmission(request,json(request.admission.plan),start,operator,Date.now());
 const readiness=await observeFirstSession(request,descriptor,identity,start,save);
 const snapshot=sessionSnapshot(journal,id,request);
 need(same(start,snapshot),'first-session-operation-changed-during-checks');
 if(planOnly){
  const value={format:1,kind:SESSION_PLAN,operationId:id,request,snapshot,operator,readiness,plannedAtMs:Date.now(),
    readOnly:true,hostEffects:false,journalWrites:false};
  return {plan:save('plan',value),value};
 }
 const path=process.env.NOVA_RELEASE_STORAGE_SESSION;
 const storageSession={path,sha256:sha256(readReleaseInputFile(path))};
 const startedAtMs=Date.now(),deadlineAtMs=startedAtMs+SESSION_MS;
 const proof=firstSessionAuthority.parse({format:1,kind:SESSION_AUTHORITY,operationId:id,sessionId:request.sessionId,
   startedAtMs,deadlineAtMs,request:requestRef,plan:request.admission.plan,readiness,storageSession,
   snapshot,operator,automaticRenewal:false,installationPermitted:false,browserDispatchPermitted:false,maximumSubmissions:1});
 const saved=journal.recordFirstSession(id,proof,permit);
 const authority=save('authority',saved);
 const intent=journal.deliveryPhase(id,'assistant');
 const beforeNewEffect=()=>verifyFirstSession(journal,id,{effect:true});
 const adapter=createDeliveryRegistry().adapter('assistant',descriptor,prior,{journal});
 const live={...context,input:intent.input,intent,beforeNewEffect};
 await adapter.validate(live);
 beforeNewEffect();
 const accepted=await observeOneReply(live,adapter,deadlineAtMs);
 const passed=accepted?.state==='completed'&&accepted.current?.output?.savedReplyAccepted===true;
 if(passed){
  need(accepted.current.output.firstSession?.authoritySha256===saved.sha256&&accepted.current.output.browserUiVerified===false,
    'first-session-saved-evidence-binding-changed');
  beforeNewEffect();
  await originalBrowserGap({...context,prior:{...prior,assistant:accepted.current.output}},request);
 }
 const result=journal.deliveryStatus(id,Date.now());
 need(!result.complete&&(!passed||result.assistantSubsteps.length===SESSION_STEPS.length
   &&result.assistantSubsteps.every(c=>c.state==='completed')),'first-session-result-shape-changed');
 return {...result,firstSessionAuthority:authority,firstSessionAccepted:passed,installationDispatched:false,
   browserDispatched:false,automaticReplayPermitted:false,storageCloseoutPerformed:false};
}
