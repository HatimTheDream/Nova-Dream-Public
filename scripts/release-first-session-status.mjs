/** Read-only confirmation that this installed service has no first-send anchor.
 * The browser proof is terminal-only. No inferred transition observations. */
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {readEvidenceFile,sha256} from './release-plan.mjs';
import {buildInstalledIdentityProgram} from './release-delivery-assistant-full.mjs';
import {verifyInstalledIdentity} from './release-delivery-installed-identity.mjs';
import {releaseTransportSchema,runInstallTransport} from './release-adapters.mjs';
import {readSessionRef as json,digest} from './release-first-session-policy.mjs';
import {verifyIdleBrowser} from './release-first-session-terminal.mjs';

const need=(v,r)=>{if(!v)throw Error(r);};
const script=name=>readFileSync(new URL(name,import.meta.url));

export function statusProgram(request,identity,assistantKey) {
 const original=json(request.original),b=original.binding;
 const names=['release-delivery-browser-primitives.mjs','release-delivery-browser-checks.mjs','release-delivery-browser-remote-worker.mjs'];
 const sources=Object.fromEntries(names.map(name=>{
  const bytes=script(name);return [name,{base64:bytes.toString('base64'),sha256:sha256(bytes)}];
 }));
 const helper=script('release-delivery-browser-remote.py'),closure=readEvidenceFile(b.options.playwright,{maximum:2*1024**2});
 const browser=script('release-delivery-postinstall-browser.py');
 const data={operationId:request.operationId,parentKey:assistantKey,helper:helper.toString('base64'),helperSha256:sha256(helper),
   browser:browser.toString('base64'),browserSha256:sha256(browser),
   legacy:{mode:'status',original,sources,closure:closure.toString('base64')}};
 return buildInstalledIdentityProgram(identity.request)
  +"\nfirst_session=json.loads(base64.b64decode('"+Buffer.from(JSON.stringify(data)).toString('base64')+"',validate=True))\n"
  +script('release-first-session-status.py').toString('utf8');
}

export function verifyManager(records,id,end,terminal,now){
 const {files}=terminal,launch=files['launch-result'],worker=files['worker-identity'];
 const admission=files['memory-admission'].atMs,ready=files['memory-tools-verified'].atMs;
 const unit='nova-browser-'+id;
 const count=flag=>launch.argv.filter(a=>a===flag).length;
 const selected=launch.argv.filter(a=>a.startsWith('--property=RuntimeMaxSec='));
 const seconds=Number(selected[0]?.split('=').at(-1));
 // The real launcher takes int(remaining_ms / 1000) after memory admission.
 // Authenticate the start of timeout from the reserved whole seconds and the
 // observed launch interval. The terminal result must still follow closure.
 need(launch.returncode===0&&count('--unit='+unit)===1&&count('--property=KillMode=control-group')===1
   &&count('--property=TimeoutStopSec=15')===1&&selected.length===1&&Number.isSafeInteger(seconds)&&seconds>0
   &&selected[0]==='--property=RuntimeMaxSec='+seconds&&Number.isSafeInteger(admission)&&Number.isSafeInteger(ready)
   &&admission<=ready&&ready<=files.prepared.startedAtMs&&ready<end
   &&seconds===Math.floor((end-admission)/1000)&&worker.pid===files.heartbeat.pid,
   'first-session-real-launch-required');
 const invocation=records?.[0]?.INVOCATION_ID;
 const when=r=>Number(r.__REALTIME_TIMESTAMP),start=records?.[0];
 const firstTick=(admission+seconds*1000)*1000, lastTick=(ready+seconds*1000)*1000;
 need(Array.isArray(records)&&records.length>=2&&records.length<20&&/^[a-f0-9]{32}$/.test(invocation)
   &&records.every((r,i)=>r._PID==='1'&&r.UNIT===unit+'.service'&&r.INVOCATION_ID===invocation
     &&/^\d+$/.test(r.__REALTIME_TIMESTAMP)&&Number.isSafeInteger(when(r))
     &&when(r)>=firstTick&&when(r)<=Math.min(now,end+16000)*1000
     &&(i===0||when(r)>=when(records[i-1]))&&Array.isArray(r.markers)&&!r.markers.includes('oom'))
   &&start.markers.includes('runtime')&&start.markers.includes('time limit')
   &&when(start)<=lastTick&&when(start)<=files.closed.atMs*1000
   &&records.filter(r=>r.markers.includes('time limit')).length===1
   &&records.filter(r=>r.UNIT_RESULT!==undefined).length===1
   &&records.some(r=>r.UNIT_RESULT==='timeout'&&r.markers.includes('timeout')
      &&when(r)>=files.closed.atMs*1000&&when(r)>=end*1000),
   'first-session-expired-manager-record-required');
 return invocation;
}

export function verifyTerminalReview(report,request,identity,snapshot) {
 const {response,observation}=request.failure;
 const source=readEvidenceFile(report.source,{maximum:512*1024}),intent=json(report.intent),call=json(report.statusCall);
 const end=json(report.end),old=json(report.identityResponse),lines=old.stdout.trim().split('\n');
 need(report.format===1&&report.kind==='nova-first-session-terminal-review'&&report.independentReview===true
   &&report.status==='passed'&&report.operationId===request.operationId&&report.source.sha256===sha256(source)
   &&same(report.response,response)&&same(report.observation,observation)
   &&Number.isSafeInteger(report.reviewedAtMs)&&report.reviewedAtMs>=end.atMs
   &&same(end.intent,report.intent)&&same(end.result,observation)&&same(end.saved,report.identityResponse)
   &&end.hostWrites===false&&end.match===true&&end.unused===true&&end.atMs>=intent.atMs
   &&call.mode==='status'&&call.readsExistingOnly===true&&same(call.intent,report.intent)
   &&/^[a-f0-9]{64}$/.test(call.sha256)&&/^[a-f0-9]{64}$/.test(intent.programSha256)
   &&intent.id===request.operationId&&intent.key===snapshot.assistantKey
   &&intent.originalSha===request.original.sha256&&intent.hostWrites===false&&intent.sha===report.source.sha256
   &&old.exitCode===0&&!old.stderr&&!old.uncertain&&old.diagnosticsTruncated===false&&lines.length===2,
   'first-session-terminal-inputs-changed');
 const [installed,absence]=lines.map(s=>JSON.parse(s));
 need(installed.ok===true&&same(installed.value,identity)&&same(absence,{noAnchorDirectory:true,
   operationId:request.operationId,key:snapshot.assistantKey}),'first-session-original-host-evidence-changed');
}

export function verifyFirstObservation(doc,request,identity,snapshot,now,{checkProgram=true}={}){
 const old=json(request.original),prepared=json(request.prepared);
 const {transportElapsedMs,...terminal}=json(request.failure.observation),raw=json(request.failure.response);
 const t=verifyIdleBrowser(terminal,old,prepared,request.original),prior=json(request.failure.review);
 verifyTerminalReview(prior,request,identity,snapshot);
 const r=doc.response;
 need(Number.isFinite(transportElapsedMs)&&transportElapsedMs>=0&&raw.exitCode===0&&!raw.stderr&&!raw.uncertain
   &&raw.diagnosticsTruncated===false&&same(JSON.parse(raw.stdout),terminal)
   &&prior.kind==='nova-first-session-terminal-review'&&prior.independentReview===true&&prior.status==='passed'
   &&prior.operationId===request.operationId&&same(prior.response,request.failure.response)&&same(prior.observation,request.failure.observation)
   &&prior.originalTransitionCoverage==='unverified'&&prior.edgeMonitoring==='unavailable'
   &&prior.browserAliveAtLastHeartbeat===terminal.files.heartbeat.browserAlive
   &&prior.originalBrowserClosed===true&&prior.noAssistantDirectory===true&&prior.noBrowserAcceptanceRequest===true,
   'first-session-independent-terminal-review-required');
 need(doc.kind==='nova-first-session-readiness'&&doc.operationId===request.operationId&&doc.hostWrites===false
   &&doc.assistantKey===snapshot.assistantKey&&doc.inputSha256===snapshot.assistantInputSha256
   &&(!checkProgram||doc.programSha256===sha256(statusProgram(request,identity,snapshot.assistantKey)))
   &&r.exitCode===0&&!r.uncertain&&r.diagnosticsTruncated===false&&r.stderr===''
   &&Number.isSafeInteger(doc.receivedAtMs)&&doc.receivedAtMs<=now&&now-doc.receivedAtMs<=120000,
   'first-session-readiness-transport-changed');
 const lines=r.stdout.trim().split('\n');
 need(lines.length===2,'first-session-readiness-unavailable');
 const [result,v]=lines.map(line=>JSON.parse(line));
 need(result.ok===true&&same(verifyInstalledIdentity(result.value,identity.request),identity)
   &&identity.operationId===request.operationId&&same(identity.health.epoch,old.binding.epoch)
   &&identity.candidateId===old.binding.fullTarget.candidateId,'first-session-installed-identity-changed');
 need(v.format===1&&v.operationId===request.operationId&&v.parentKey===snapshot.assistantKey
   &&v.hostWrites===false&&v.originalSha256===request.original.sha256&&v.filesSha256===t.filesSha256
   &&v.profileIdle===true&&Number.isSafeInteger(v.profileCount)&&v.profileCount>0&&v.profileCount<=20000
   &&/^[0-9a-f]{64}$/.test(v.profileSha256)
   &&v.directoryAbsent===true&&v.browserRequestAbsent===true&&v.oldCgroupAbsent===true
   &&v.originalState===terminal.unitState&&Number.isSafeInteger(v.availableBytes)&&v.availableBytes>=2147483648+67108864
   &&Number.isSafeInteger(v.freeInodes)&&v.freeInodes>128&&Number.isSafeInteger(v.observedAtMs)
   &&v.observedAtMs>=t.observedAtMs&&v.observedAtMs<=doc.receivedAtMs+30000&&doc.receivedAtMs-v.observedAtMs<=120000,
   'first-session-original-state-changed');
 verifyManager(v.records,v.operationId,old.deadlineAtMs,terminal,v.observedAtMs);
 return digest({operation:v.operationId,parent:v.parentKey,service:identity,original:v.originalSha256,
   profile:v.profileSha256,manager:v.records,files:v.filesSha256,program:doc.programSha256});
}

export async function observeFirstSession(request,descriptor,identity,snapshot,save,{run=runInstallTransport,clock=Date.now}={}){
 const target=json(descriptor.target),transport=releaseTransportSchema.parse(json(target.transport));
 need(same(target.transport,json(request.original).binding.transport)&&request.operationId===descriptor.operation.id,
   'first-session-original-transport-changed');
 readEvidenceFile(transport.sshConfig,{maximum:65536});
 const source=statusProgram(request,identity,snapshot.assistantKey);
 const response=await run(transport,source,{captureDiagnostics:true});
 const doc={format:1,kind:'nova-first-session-readiness',operationId:request.operationId,assistantKey:snapshot.assistantKey,
   inputSha256:snapshot.assistantInputSha256,programSha256:sha256(source),response,receivedAtMs:clock(),hostWrites:false};
 const reference=save('readiness',doc);
 verifyFirstObservation(json(reference),request,identity,snapshot,clock());
 return reference;
}
