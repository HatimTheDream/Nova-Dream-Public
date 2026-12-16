/** Authority checks for a closed installation whose Assistant parent never started. */
import {basename, dirname, join, resolve} from 'node:path';
import {existsSync, readdirSync} from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readEvidenceFile, sha256} from './release-plan.mjs';
import {verifyOperatorCi, verifyContinuationGrant, verifyOriginalOwnerAbsent} from './release-delivery-continuation.mjs';
import {assistantAcceptanceInput} from './release-delivery-assistant.mjs';
import {verifyFirstObservation} from './release-first-session-status.mjs';
import {requireAcceptanceOwner} from './release-storage-default.mjs';
import {verifyInstalledIdentity} from './release-delivery-installed-identity.mjs';
import {FIRST_SESSION_BRANCH, SESSION_MS, SESSION_STEPS, IDLE_CAUSE, readSessionRef as json,
  digest, firstSessionRequest, firstSessionAuthority, validateUnstarted, verifySessionAdmission, sessionWindow} from './release-first-session-policy.mjs';

const need=(v,r)=>{if(!v)throw Error(r);};
const prerequisites=['private-source','public-source','private-ci','public-ci','artifacts','route','package',
  'sign','capacity','recovery','publication','installation'];
const allChildren=[...SESSION_STEPS,'existing-reply'];
const names=['session','launcher','intent','exit','childResult','stdout'];

export function verifyClosedResume(journal,request,grant,parent,now,absent=verifyOriginalOwnerAbsent){
 const id=request.operationId,d=journal.loadDelivery(id).descriptor;
 const refs=request.owner;
 const [s,w,intent,exit,child,out]=names.map(k=>json(refs[k]));
 const admitted=journal.deliveryPrewriteAdmission(id)?.admission;
 need(admitted?.grantSha256===grant.sha256&&same(admitted.session,refs.session)
   &&same(admitted.launcher,refs.launcher)&&same(admitted.dispatch,s.continuationDispatch)
   &&same(json(grant.proof.request).owner.request,s.request),'first-session-prewrite-owner-changed');
 const dir=dirname(refs.intent.path),root=dirname(dirname(dir)),name=basename(dir);
 need(/^observation-[0-9]{4,}$/.test(name)&&resolve(dir)===resolve(root,'observations',name)
   &&resolve(refs.session.path)===resolve(root,'session-'+name+'.json')
   &&resolve(dirname(refs.launcher.path))===resolve(root)&&/^waiting-launcher-[a-f0-9-]{36}\.json$/.test(basename(refs.launcher.path))
   &&readdirSync(join(root,'observations')).filter(n=>/^observation-[0-9]{4,}$/.test(n)).sort().at(-1)===name,
   'first-session-latest-owner-required');
 for(const [key,file] of Object.entries({intent:'intent.json',exit:'exit.json',childResult:'default-child-result.json',stdout:'stdout.json'}))
  need(resolve(refs[key].path)===resolve(dir,file),'first-session-owner-location-changed');
 const op=s.operatorContinuation,delivery=json(s.request),config=json(s.config),launch=json(s.continuationDispatch);
 const graph=json(s.sourceGraph),node=json(d.target).artifactTools.node;
 const init=json(s.initialization),raw=json(s.descriptor);
 // Bind the actual initializer bytes as well as its native absolute roots.
 const initializedRoots=Object.fromEntries(['private','public'].map(side=>{
  const source=raw.sources[side];
  need(source.root===d.sources[side].root||source.root===d.sources[side].root.replaceAll('\\','/'),
    'first-session-initializer-root-changed');
  return [side,{...source,root:resolve(source.root)}];
 }));
 need(s.format===1&&s.kind==='nova-storage-default-session'&&s.operationId===id&&s.mode==='resume'
   &&same(s.observationIntent,refs.intent)&&same(s.request,intent.request)&&same(init.descriptor.reference,s.descriptor)
   &&same(init.descriptor.value,raw)&&same(init.input,json(delivery.releaseInput))
   &&same(journal.normalizedDeliveryDescriptor(raw,s.descriptor.path),d)&&same(initializedRoots,d.sources)
   &&same(s.argv,intent.argv)&&intent.sameReleaseOperation===true
   &&same(s.argv,[node.path,op.operatorEntry.path,'resume',journal.directory,id])
   &&op.grantSha256===grant.sha256&&op.descriptorSha256===grant.proof.descriptorSha256
   &&op.expiresAtMs===grant.proof.expiresAtMs&&same(op.operatorSources,grant.proof.operator.sources)
   &&s.adapterIdentity===grant.proof.operator.adapterIdentity&&s.adapterIdentity===op.operatorAdapterIdentity
   &&s.adapterIdentity===graph.adapterIdentity&&same(s.sourceReview,config.sourceReview)
   &&same(s.storageReview,config.storageReview)&&same(config.operatorContinuation.originalRequest,s.request)
   &&resolve(config.operationsRoot,'release-'+id)===resolve(root)
   &&launch.grantSha256===grant.sha256&&launch.automaticNewOperationPermitted===false
   &&launch.storageResult.state==='ready'&&same(launch.request,s.request),'first-session-resume-authority-changed');
 need(same(graph.sourceFiles,grant.proof.operator.sourceFiles.map(row=>({
   path:resolve(op.operatorRoots[0],'scripts',row.name),sha256:row.sha256}))),
   'first-session-original-operator-graph-changed');
 for(const r of [...graph.sourceFiles,s.sourceReview,s.storageReview,op.operatorEntry])readEvidenceFile(r,{maximum:8*1024**2});
 need(w.kind==='verified-waiting-release-launcher'&&w.mode==='resume'&&w.operationId===id&&w.worker.parentPid===w.owner.pid
   &&same(w.entry,op.operatorEntry)&&same(w.config,s.config)&&same(w.node,node)
   &&same(w.start,delivery.releaseInput)&&same(w.budget,delivery.storageBudget),'first-session-original-launcher-changed');
 for(const who of [w.owner,w.worker])absent(who);
 need(child.originalChildClosed===true&&child.automaticNewOperationPermitted===false&&child.logBoundExceeded===false
   &&child.returnCode===2&&exit.returnCode===2&&Number.isSafeInteger(exit.finishedAtMilliseconds)
   &&exit.finishedAtMilliseconds>=parent.current.observedAtMs&&exit.finishedAtMilliseconds<=now
   &&s.issuedAtMilliseconds<=parent.createdAtMs&&s.issuedAtMilliseconds>=grant.proof.issuedAtMs
   &&out.kind==='nova-release-delivery'&&out.operationId===id&&out.complete===false&&out.closed===false
   &&out.successor?.gap==='installation-and-saved-assistant-reply-required'
   &&out.acceptanceGap==='full-host-prerequisite-observation-unavailable'
   &&same(out.integrationGaps,[out.acceptanceGap])&&same(out.capabilityGaps,[])
   &&same(out.phases.map(p=>p.phase),[...prerequisites,'assistant','browser'])
   &&out.phases.slice(0,-2).every(p=>p.state==='completed'&&p.key===journal.deliveryPhase(id,p.phase).key)
   &&out.phases.at(-2).key===parent.key&&out.phases.at(-2).state==='uncertain'
   &&out.phases.at(-2).reason==='producer-response-unavailable'&&out.phases.at(-2).externalId===null
   &&out.phases.at(-1).state==='pending'&&out.phases.at(-1).key===null
   &&same(out.assistantSubsteps.map(p=>p.name),SESSION_STEPS)
   &&out.assistantSubsteps.every(p=>p.state==='pending'&&p.key===null&&p.externalId===null&&p.createdAtMs===null&&p.observedAtMs===null),
   'first-session-closed-empty-owner-required');
}

export function sessionHistory(journal,id,through=Number.MAX_SAFE_INTEGER) {
 // Checkpoint events are allowed between the reviewed plan and intent. No
 // reservation, observation, disposition or validation may have changed.
 const rows=journal.db.prepare("SELECT id,at_ms,kind,payload_hash FROM delivery_events WHERE operation_id=? AND id<=? AND kind!='timeline' ORDER BY id").all(id,through);
 return {eventHighWaterMark:rows.at(-1)?.id??0,historySha256:digest(rows)};
}

export function verifiedInstallation(journal,id) {
 const phases=prerequisites.map(n=>journal.deliveryPhase(id,n)),controller=journal.intent(id);
 need(phases.every(p=>p?.state==='completed'&&p.validation?.state!=='failed'&&p.current?.output),
   'first-session-accepted-prerequisites-required');
 for(const p of phases)if(p.current.receipt)readEvidenceFile(p.current.receipt,{maximum:8*1024**2});
 const prior=Object.fromEntries(phases.map(p=>[p.phase,p.current.output])),installed=prior.installation;
 const identity=verifyInstalledIdentity(json(installed.acceptanceIdentityReceipt),installed.acceptanceIdentity.request);
 const o=identity.request.operation,descriptor=journal.loadDelivery(id).descriptor;
 need(prior.route.route==='full'&&same(identity,installed.acceptanceIdentity)
   &&installed.controllerCompleted===true&&installed.coordinatorOperationId===id
   &&controller?.state==='completed'&&controller.idempotencyKey===installed.idempotencyKey
   &&controller.externalJobId===installed.jobId&&installed.jobId===phases.at(-1).externalId
   &&identity.jobId===installed.jobId&&identity.idempotencyKey===installed.idempotencyKey
   &&identity.operationId===id&&identity.candidateId===prior.route.targetCandidateId
   &&identity.candidateId===prior.sign.candidateId&&identity.priorCandidateId===descriptor.operation.priorCandidateId
   &&identity.health.epoch===descriptor.operation.workspaceEpoch&&o.version===descriptor.operation.version
   &&o.buildVersion===descriptor.operation.buildVersion&&o.agentVersion===descriptor.operation.agentVersion
   &&typeof identity.installationProof.installerResultBytesBase64==='string','first-session-live-installation-changed');
 return {prior,identity,prerequisitesSha256:digest(phases),coordinatorSha256:digest(controller)};
}

export function untouchedObservations(journal,id,parent,before=Number.MAX_SAFE_INTEGER) {
 const rows=journal.db.prepare("SELECT id,at_ms,observation_json,observation_hash FROM delivery_observations WHERE operation_id=? AND phase='assistant' AND at_ms<? ORDER BY id").all(id,before);
 need(rows.length>=2 && rows.every((row,i)=>{
  const v=JSON.parse(row.observation_json);
  return sha256(row.observation_json)===row.observation_hash && digest(v)===row.observation_hash
   &&v.state==='uncertain'&&v.key===parent.key&&v.externalId===null&&v.receipt===null
   &&row.at_ms>=parent.createdAtMs+SESSION_MS&&row.at_ms<=parent.current.observedAtMs
   &&v.reason==='producer-response-unavailable'&&same(v.output,{originalKey:parent.key,originalOutcomeUncertain:true,
     producerErrorCode:i===0?'actual-startup-proof-observation-unavailable':IDLE_CAUSE});
 }),'first-session-ambiguous-observation');
 return digest(rows.map(({id,at_ms,observation_hash})=>({id,at_ms,observation_hash})));
}

export function sessionSnapshot(journal,id,request,{now=Date.now(),assertAbsent}={}) {
 const retained=journal.loadDelivery(id),d=retained.descriptor;
 need(request.operationId===id&&request.sessionId!==id&&retained.state==='active'&&!d.existingAssistantReply
   &&!journal.deliveryDisposition(id)&&!journal.deliveryPostinstallRecovery(id)&&!journal.deliveryPostinstallCorrection(id)
   &&!journal.deliveryFirstSession(id),'first-session-active-unclaimed-operation-required');
 const grant=verifyContinuationGrant(journal,id,{now,assertAbsent});
 need(grant.proof.kind==='nova-expired-prepackage-continuation'&&grant.proof.bundlePrewrite
   &&journal.deliveryPrewriteClaim(id),'first-session-closed-bundle-grant-required');
 const parent=journal.deliveryPhase(id,'assistant'),browser=journal.deliveryPhase(id,'browser');
 validateUnstarted(parent,allChildren.map(name=>journal.deliveryPhase(id,'assistant/'+name)),browser,now);
 const original=json(request.original),prepared=json(request.prepared),dir=resolve(journal.directory,'browser-session');
 need(resolve(request.original.path)===join(dir,'original.json')&&resolve(request.prepared.path)===join(dir,'prepared.json')
   &&!['accept-request','acceptance','cleanup','close-request'].some(n=>existsSync(join(dir,n+'.json')))
   &&original.binding.descriptorSha256===retained.descriptor_hash&&original.binding.operationId===id
   &&original.deadlineAtMs<=now&&original.startedAtMs<=parent.createdAtMs&&parent.createdAtMs<original.deadlineAtMs
   &&prepared.bindingSha256===digest(original.binding)&&original.binding.options.mode==='remote'
   &&original.binding.route==='full'&&same(original.binding.options,json(d.target).browserTools)
   &&same(original.binding.transport,json(d.target).transport),'first-session-original-window-changed');
 verifyClosedResume(journal,request,grant,parent,now,assertAbsent);
 const {prior,prerequisitesSha256,coordinatorSha256}=verifiedInstallation(journal,id);
 need(same(parent.input,assistantAcceptanceInput({descriptor:d,prior}))
   &&original.binding.fullTarget.candidateId===prior.route.targetCandidateId
   &&original.binding.epoch===parent.input.installedHealth.epoch,'first-session-original-input-changed');
 return {descriptorSha256:retained.descriptor_hash,targetIdentity:d.targetIdentity,previousGrantSha256:grant.sha256,
   assistantKey:parent.key,assistantInputSha256:parent.inputSha256,originalCreatedAtMs:parent.createdAtMs,
   originalDeadlineAtMs:parent.createdAtMs+SESSION_MS,observationsSha256:untouchedObservations(journal,id,parent),
   prerequisitesSha256,coordinatorSha256,...sessionHistory(journal,id)};
}

export function verifySessionOwnerProof(request,proof,now,view) {
 const p=firstSessionAuthority.parse(proof), snap=p.snapshot;
 const refs=json(p.request),plan=json(p.plan);
 need(same(refs,request)&&request.sessionId===p.sessionId&&request.operationId===p.operationId
   &&same(request.admission?.plan,p.plan)&&same(p.operator.sources,request.operatorSources),
   'first-session-authority-changed');
 verifySessionAdmission(request,plan,snap,p.operator,p.startedAtMs);
 const storage=json(p.storageSession),config=json(storage.config),graph=json(storage.sourceGraph);
 need(storage.operationId===p.operationId&&storage.kind==='nova-storage-first-session-reconciliation-session'
   &&storage.mode==='reconcile-first-session'&&same(storage.reconciliationRequest,p.request)
   &&storage.issuedAtMilliseconds<=p.startedAtMs&&p.startedAtMs-storage.issuedAtMilliseconds<=SESSION_MS
   &&config.firstSessionRecovery===true&&config.postinstallBrowserRecovery===true
   &&config.operatorContinuation.operationId===p.operationId&&same(storage.request,config.operatorContinuation.originalRequest)
   &&same(storage.sourceReview,config.sourceReview)&&same(storage.storageReview,config.storageReview)
   &&graph.adapterIdentity===p.operator.adapterIdentity&&storage.adapterIdentity===p.operator.adapterIdentity
   &&same(graph.sourceFiles,p.operator.sourceFiles.map(row=>({
     path:resolve(p.operator.sources.private.root,'edition3/scripts',row.name),sha256:row.sha256}))),
   'first-session-storage-authority-changed');
 const {operator}=p;
 need(operator.adapterIdentity===digest(operator.sourceFiles)
   &&new Set(operator.sourceFiles.map(r=>r.name)).size===operator.sourceFiles.length,
   'first-session-graph-changed');
 for(const side of ['private','public']){
  const source=operator.sources[side];
  need(source.branch===FIRST_SESSION_BRANCH&&verifyOperatorCi(json(operator.ci[side]),source).run.id===request.ciRuns[side],
    'first-session-exact-ci-changed');
  const root=resolve(source.root,side==='private'?'edition3/scripts':'scripts');
  for(const r of operator.sourceFiles)readEvidenceFile({path:resolve(root,r.name),sha256:r.sha256},{maximum:8*1024**2});
 }
 if(view.current)for(const row of operator.sourceFiles)
  readEvidenceFile({path:fileURLToPath(new URL(row.name,import.meta.url)),sha256:row.sha256},{maximum:8*1024**2});
 const identity=view.identity;
 need(verifyFirstObservation(json(plan.readiness),request,identity,snap,plan.plannedAtMs,{checkProgram:view.current})
   ===verifyFirstObservation(json(p.readiness),request,identity,snap,p.startedAtMs,{checkProgram:view.current}),
   'first-session-readiness-changed');
 need(p.startedAtMs<=now,'first-session-authority-clock-changed');
 return p;
}

export function validateSessionGrant(journal,id,proof) {
 const now=Date.now();
 const p=firstSessionAuthority.parse(proof),request=firstSessionRequest.parse(json(p.request));
 need(p.operationId===id&&now>=p.startedAtMs&&now-p.startedAtMs<=30000,
   'first-session-stale-reservation');
 need(same(p.snapshot,sessionSnapshot(journal,id,request,{now})),'first-session-snapshot-changed');
 const grant=journal.deliveryOperatorContinuation(id);
 need(now>=grant.proof.expiresAtMs,'first-session-prior-grant-still-live');
 requireTimeline(journal,id,now);
 verifySessionOwnerProof(request,p,now,{current:true,identity:verifiedInstallation(journal,id).identity});
 requireAcceptanceOwner(p.storageSession,'reconcile-first-session',p.request);
 const storage=json(p.storageSession),fresh=json(p.readiness),plan=json(p.plan);
 const checked=Date.now();
 verifySessionAdmission(request,plan,p.snapshot,p.operator,checked);
 requireTimeline(journal,id,checked);
 need(checked>=now&&checked-p.startedAtMs<=30000&&checked< p.deadlineAtMs
   &&checked-storage.issuedAtMilliseconds<=SESSION_MS&&checked-fresh.receivedAtMs<=120000
   &&Date.now()<json(request.admission.intent).expiresAtMs,'first-session-admission-expired-before-claim');
 return p;
}

function requireTimeline(journal,id,now){
 const {eta}=journal.deliveryTimeline(id,now);
 need(!eta.dueReviews.length&&!eta.suspendNewAttemptsFor.length,'first-session-deadline-review-required');
}

export function verifyFirstSession(journal,id,{now=Date.now(),effect=false}={}){
 const saved=journal.deliveryFirstSession(id);
 need(saved&&saved.sha256===digest(saved.proof),'first-session-claim-required');
 const p=saved.proof,original=journal.loadDelivery(id),s=p.snapshot;
 const request=firstSessionRequest.parse(json(p.request));
 const installed=verifiedInstallation(journal,id);
 const parent=journal.deliveryPhase(id,'assistant');
 sessionWindow(journal,id,parent);
 const records=sessionHistory(journal,id,s.eventHighWaterMark);
 need(untouchedObservations(journal,id,parent,p.startedAtMs)===s.observationsSha256,
   'first-session-previous-observations-changed');
 need(p.operationId===id&&p.sessionId===request.sessionId&&s.descriptorSha256===original.descriptor_hash
   &&s.targetIdentity===original.descriptor.targetIdentity&&s.previousGrantSha256===journal.deliveryOperatorContinuation(id)?.sha256
   &&s.historySha256===records.historySha256&&s.eventHighWaterMark===records.eventHighWaterMark
   &&s.prerequisitesSha256===installed.prerequisitesSha256&&s.coordinatorSha256===installed.coordinatorSha256
   &&same(parent.input,assistantAcceptanceInput({descriptor:original.descriptor,prior:installed.prior})),
   'first-session-retained-proofs-changed');
 verifySessionOwnerProof(request,p,now,{current:true,identity:installed.identity});
 if(effect){
   requireAcceptanceOwner(p.storageSession,'reconcile-first-session',p.request);
   now=Date.now();
   requireTimeline(journal,id,now);
  const storage=json(p.storageSession);
  need(now>=p.startedAtMs&&now<p.deadlineAtMs&&original.state==='active'
    &&!journal.deliveryPostinstallRecovery(id)&&!journal.deliveryDisposition(id)
    &&storage.runnerPid===process.ppid&&process.env.NOVA_RELEASE_STORAGE_SESSION===p.storageSession.path
    &&storage.mode==='reconcile-first-session','first-session-dispatch-scope-changed');
 }
 return saved;
}
