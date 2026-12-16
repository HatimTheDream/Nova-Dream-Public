/** A closed old browser is a prerequisite, never proof of the old transition.
 * This path has no edge samples. It is restricted to the unsent-first-session
 * authority and independently checks recorded exit plus current inactivity. */
import { isDeepStrictEqual as same } from 'node:util';
import { verifyRemoteWindow, verifyRetainedPreparation,fullRemoteWindowMs } from './release-delivery-browser-primitives.mjs';
import { FIRST_SESSION_BRANCH, readSessionRef as json, digest, firstSessionAuthority, firstSessionRequest, verifySessionAdmission } from './release-first-session-policy.mjs';
const need=(v,r)=>{if(!v)throw Error(r);};

export function verifyIdleBrowser(status,original,prepared,originalRef) {
 const b=original.binding,id=b.operationId;
 verifyRemoteWindow(b);verifyRetainedPreparation(b,prepared);
 need(b.route==='full'&&b.options.mode==='remote'&&!Object.hasOwn(b,'sessionId')
   &&!b.publicationContinuation&&!b.browserPredecessor&&b.windowPolicy?.kind==='one-prior-then-two-targets'
   &&b.windowPolicy.targetCandidateId===b.fullTarget.candidateId&&b.windowPolicy.priorCandidateId===b.priorCandidateId
   &&b.options.timeoutMs===fullRemoteWindowMs&&original.deadlineAtMs-original.startedAtMs===fullRemoteWindowMs,
   'first-session-browser-window-changed');
 need(status.state==='observed'&&status.operationId===id&&status.originalSha256===originalRef.sha256
   &&/^ActiveState=inactive$/m.test(status.unitState)&&/^SubState=dead$/m.test(status.unitState)
   &&/^MainPID=0$/m.test(status.unitState)&&same(status.ownedPids,[]),'first-session-browser-still-active');
 const {files}=status,{heartbeat,failed,closed}=files,w=files['worker-identity'],m=files['memory-browser-closed'];
 need(same(files.prepared,prepared)&&prepared.bindingSha256===digest(b)&&prepared.epoch===b.epoch
   &&prepared.windowPolicy===b.windowPolicy.kind&&prepared.health.candidateId===b.priorCandidateId&&prepared.startedAtMs>=original.startedAtMs
   &&prepared.startedAtMs<original.deadlineAtMs&&prepared.priorWindowCount===1&&prepared.twoPriorPages==='unverified-live'
   &&files['launch-result'].returncode===0&&w.operationId===id&&w.originalSha256===originalRef.sha256
   &&w.pid===heartbeat.pid&&Number.isSafeInteger(w.pid)&&w.pid>1&&heartbeat.operationId===id
   &&heartbeat.originalSha256===w.originalSha256&&heartbeat.transport==='remote-direct'&&heartbeat.tunnelAlive===true
   &&typeof heartbeat.browserAlive==='boolean'&&Number.isSafeInteger(heartbeat.atMs)&&heartbeat.atMs>=prepared.startedAtMs
   &&heartbeat.atMs<=failed.atMs&&failed.atMs-heartbeat.atMs<=5000,'first-session-browser-lineage-changed');
 need(failed.operationId===id&&failed.reason==='browser-original-deadline-exhausted'&&failed.detail===failed.reason
   &&closed.operationId===id&&closed.browserClosed===true&&closed.tunnelClosed===true&&closed.transport==='remote-direct'
   &&same(m,closed.memory)&&m.operationId===id&&m.maxBytes===2147483648&&m.peakBytes>0&&m.peakBytes<=m.maxBytes
   &&['oom','oom_kill','oom_group_kill'].every(n=>m.events.split('\n').filter(line=>line.startsWith(n+' ')).join('\n')===n+' 0')
   &&[original.deadlineAtMs,failed.atMs,m.atMs,closed.atMs,status.observedAtMs]
     .every((t,i,all)=>Number.isSafeInteger(t)&&(!i||t>=all[i-1])),'first-session-browser-terminal-changed');
 need(['acceptance','memory-second-page-opened','memory-second-page-ready','memory-new-page-ready',
   'memory-old-page-reloaded','memory-saved-reply-visible'].every(key=>files[key]===null),
   'first-session-original-browser-work-present');
 return {filesSha256:digest(files),observedAtMs:status.observedAtMs};
}

// This path is only available after the separately admitted, originally
// empty Assistant operation. Authenticate the historical first check even
// when verifying a previous delivery without its open journal.
export function firstSessionTerminal(request,input,original,prepared) {
 const saved=json(request.firstSession),p=firstSessionAuthority.parse(saved.proof),s=p.snapshot;
 const first=firstSessionRequest.parse(json(p.request));
 const a=input.assistant, id=input.operationId;
 need(saved.sha256===digest(p)&&saved.recordedAtMs===p.startedAtMs
   &&p.operationId===id&&id===request.operationId&&first.operationId===id
   &&p.sessionId===first.sessionId&&p.sessionId!==id&&request.sessionId!==id&&request.sessionId!==p.sessionId
   &&p.startedAtMs>original.deadlineAtMs&&s.originalCreatedAtMs<original.deadlineAtMs
   &&original.binding.descriptorSha256===s.descriptorSha256&&original.binding.operationId===id
   &&same(first.admission.plan,p.plan)&&same(first.original,input.original)&&same(first.prepared,input.prepared)
   &&same(first.operatorSources,p.operator.sources)&&Object.values(first.operatorSources).every(r=>r.branch===FIRST_SESSION_BRANCH)
   &&['historical','operatorSources','ciRuns','owner','failure'].every(k=>same(first[k],request[k]))
   &&!request.correction&&request.durationMs===1200000,'first-session-browser-provenance-changed');
 verifySessionAdmission(first,json(p.plan),s,p.operator,p.startedAtMs);
 need(a?.kind==='nova-delivery-saved-assistant-reply'&&a.savedReplyAccepted===true&&a.browserUiVerified===false
   &&a.key===s.assistantKey&&a.inputSha256===s.assistantInputSha256&&a.inputSha256===digest(input.installed)
   &&a.originalDeadlineAtMs===s.originalDeadlineAtMs&&!a.acceptanceMode
   &&input.installed.operationId===id&&input.installed.installedHealth.candidateId===original.binding.fullTarget.candidateId
   &&same(a.firstSession,{authoritySha256:saved.sha256,sessionId:p.sessionId,startedAtMs:p.startedAtMs,deadlineAtMs:p.deadlineAtMs}),
   'first-session-browser-saved-reply-changed');
 const {transportElapsedMs,...status}=json(request.failure.observation),raw=json(request.failure.response);
 const review=json(request.failure.review),ready=json(p.readiness);
 const terminal=verifyIdleBrowser(status,original,prepared,input.original);
 need(Number.isFinite(transportElapsedMs)&&transportElapsedMs>=0&&raw.exitCode===0&&!raw.stderr&&!raw.uncertain
   &&raw.diagnosticsTruncated===false&&same(JSON.parse(raw.stdout),status)
   &&review.kind==='nova-first-session-terminal-review'&&review.independentReview===true&&review.status==='passed'
   &&review.operationId===id&&same(review.observation,request.failure.observation)&&same(review.response,request.failure.response)
   &&review.originalTransitionCoverage==='unverified'&&review.edgeMonitoring==='unavailable'
   &&review.browserAliveAtLastHeartbeat===status.files.heartbeat.browserAlive&&review.originalBrowserClosed===true
   &&review.noAssistantDirectory===true&&review.noBrowserAcceptanceRequest===true
   &&ready.kind==='nova-first-session-readiness'&&ready.hostWrites===false&&ready.operationId===id
   &&ready.assistantKey===s.assistantKey&&ready.inputSha256===s.assistantInputSha256
   &&ready.response.exitCode===0&&ready.response.diagnosticsTruncated===false&&!ready.response.uncertain&&!ready.response.stderr
   &&ready.receivedAtMs<=p.startedAtMs&&p.startedAtMs-ready.receivedAtMs<=120000,'first-session-browser-review-changed');
 const rows=ready.response.stdout.trim().split('\n').map(v=>JSON.parse(v)),v=rows[1];
 need(rows.length===2&&rows[0].ok===true&&v.originalSha256===input.original.sha256&&v.operationId===id
   &&v.parentKey===s.assistantKey&&v.filesSha256===terminal.filesSha256&&v.directoryAbsent===true
   &&v.browserRequestAbsent===true&&v.oldCgroupAbsent===true&&v.profileIdle===true
   &&terminal.observedAtMs<=v.observedAtMs&&v.observedAtMs<=ready.receivedAtMs+30000
   &&/^[0-9a-f]{64}$/.test(v.profileSha256),'first-session-browser-idle-profile-changed');
 return {...terminal,unstartedFirstSession:true,profileSha256:v.profileSha256};
}
