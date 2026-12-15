/** Maintained full-release host bindings. The original delivery owns every
 * effect; read-only facts never claim stopped admission or completed recovery. */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { createPublicKey, verify } from 'node:crypto';
import { assessCapacity, readEvidenceFile, readReleaseInputFile, sha256 } from './release-plan.mjs';
import { releaseTransportSchema, runInstallTransport } from './release-adapters.mjs';
import { verifyRetainedCandidate } from './release-delivery-package.mjs';
import { runtimeAdmissionCapability } from './release-delivery-runtime-qualification.mjs';
import { verifyRuntimeQualificationReference } from './release-delivery-runtime-retained.mjs';
import { runtimeTransition } from './release-runtime-artifact.mjs';
import { verificationOnce } from './release-verification-pass.mjs';
import { retainedPriors, startupReturnProfile, verifyReturnedStartups } from './release-rehearsal-profile.mjs';
import { awaitObservationTime } from './release-observation-clock.mjs';
import { assertStartupQualifiedCandidate, startupQualificationMarker, qualificationMarkerFields, verifyStartupRetainedProjection, SAME_SCHEMA60_STARTUP_HELPERS, RETAINED_BINDINGS_STARTUP_HELPERS, reviewedSameSchemaHelperFamilies } from './release-delivery-startup-retained.mjs';
import {verifyQualifiedApplicationDependencies} from './release-delivery-qualified-dependencies.mjs';
import {frontendRegular} from './frontend-contract.mjs';

const need=(v,r)=>{if(!v)throw Error(r);};
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const hostPath=z.string().regex(/^\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/).refine(p=>!p.split('/').some(x=>x==='.'||x==='..'));
const hostRef=z.object({path:hostPath,sha256:hash}).strict();
const retainedRole=z.object({path:hostPath,device:z.number().int().nonnegative(),inode:z.number().int().positive(),uid:z.number().int().nonnegative(),gid:z.number().int().nonnegative(),mode:z.number().int().min(0).max(4095),nlink:z.number().int().positive()}).strict();
const version=z.string().regex(/^\d+\.\d+\.\d+$/);
export const fullHostOptionsSchema=z.object({format:z.literal(1),hostConfiguration:hostRef,
  helperDirectory:hostPath,acceptedInstallation:hostRef,priorVersion:version,priorBuildVersion:version,priorJobId:z.uuid(),
  priorNoStartFailure:z.object({operation:hostRef,intent:hostRef,preflight:hostRef,
    coordinatorExport:z.object({path:z.string().min(1),sha256:hash}).strict()}).strict().optional(),
  priorUnchangedFailure:z.object({operation:hostRef,intent:hostRef,request:hostRef,result:hostRef,failure:hostRef,
    driverAttempt:hostRef,runnerLog:hostRef,preflights:z.array(hostRef).length(2),installer:hostRef,bundle:hostRef,runnerConfiguration:hostRef,
    coordinatorExport:z.object({path:z.string().min(1),sha256:hash}).strict()}).strict().optional(),
  priorRestoredFailure:z.object({operation:hostRef,intent:hostRef,request:hostRef,result:hostRef,failure:hostRef,
    driverAttempt:hostRef,runnerLog:hostRef,preflights:z.array(hostRef).length(2),installer:hostRef,bundle:hostRef,runnerConfiguration:hostRef,
    snapshotManifest:hostRef,snapshotVerified:hostRef,restoredAcceptance:hostRef,attemptFiles:z.array(hostRef).length(16),
    retainedRoles:z.object({recovery:retainedRole,workspace:retainedRole,failedWorkspace:retainedRole}).strict(),
    coordinatorExport:z.object({path:z.string().min(1),sha256:hash}).strict()}).strict().optional(),
  stageParent:hostPath.refine(p=>p.startsWith('/opt/nova-release-tools/')&&p.length>'/opt/nova-release-tools/'.length),
  excludedIdentities:z.object({candidateIds:z.array(hash).max(64),bundleSha256s:z.array(hash).max(64),rehearsalLeaseIds:z.array(z.uuid()).max(64)}).strict()
    .refine(v=>Object.values(v).every(a=>new Set(a).size===a.length)),
  startupGuardFile:hostPath.nullable()}).strict().refine(v=>[v.priorNoStartFailure,v.priorUnchangedFailure,v.priorRestoredFailure].filter(Boolean).length<=1,'Distinct failed prior authorities are mutually exclusive.');
export function priorNoStartFailureAuthority(options,op){
 fullHostOptionsSchema.parse(options);if(!options.priorNoStartFailure)return null;
 return terminalFailureAuthority(options.priorNoStartFailure,op,131072);
}
function terminalFailureAuthority(failure,op,maximum){
 const exported=JSON.parse(readEvidenceFile(failure.coordinatorExport,{maximum}));
 const intent=exported.intent,phase=exported.installationPhase,old=phase?.input?.coordinatorDescriptor?.input?.operation,observed=intent?.lastObservation;
 need(exported.format===1&&exported.kind==='read-only-original-coordinator-terminal-export'&&exported.readOnly===true&&exported.originalControllerResponseClaimed===false
  &&old?.id===exported.operationId&&old.id!==op.id&&old.candidateId!==op.candidateId&&old.priorCandidateId===op.priorCandidateId&&old.workspaceEpoch===op.workspaceEpoch
  &&intent?.state==='failed'&&observed?.state==='failed'&&observed.reasonCode==='controller-job-terminal-not-installed'
  &&phase.phase==='installation'&&phase.state==='failed'&&phase.current?.state==='failed'&&phase.externalId===intent.externalJobId&&phase.current.externalId===intent.externalJobId
  &&observed.externalJobId===intent.externalJobId&&observed.idempotencyKey===intent.idempotencyKey
  &&['candidateId','priorCandidateId','workspaceEpoch'].every(k=>observed[k]===old[k]),'full-prestage-original-terminal-export-required');
 const authority=z.object({operationId:z.uuid(),idempotencyKey:z.uuid(),jobId:z.uuid(),candidateId:hash,priorCandidateId:hash,workspaceEpoch:z.uuid(),bundleSha256:hash}).strict().parse({operationId:old.id,idempotencyKey:intent.idempotencyKey,jobId:intent.externalJobId,candidateId:old.candidateId,priorCandidateId:old.priorCandidateId,workspaceEpoch:old.workspaceEpoch,bundleSha256:old.bundleSha256});
 return {...failure,authority};
}
/** A started runner with the pinned pre-stop unchanged outcome is a separate
 * predecessor class. It never turns a failed job into an accepted installation. */
export function priorUnchangedFailureAuthority(options,op){
 fullHostOptionsSchema.parse(options);if(!options.priorUnchangedFailure)return null;
 return startedFailureAuthority(options,op,options.priorUnchangedFailure,'941e295816bbb4c5da054928018ee59ae3164d032dffcab63d79f36b79050a59');
}
/** A verified paired restoration retains both the failed target and accepted prior.
 * It is never interpreted as an unchanged or never-started installation. */
export function priorRestoredFailureAuthority(options,op){
 fullHostOptionsSchema.parse(options);if(!options.priorRestoredFailure)return null;
 const value=startedFailureAuthority(options,op,options.priorRestoredFailure,'f85ef9249d9722558ad6ab6dccee60b8d4412ca793afeeb1a53d316a85a2e62a');
 need(value.release.bundle.runnerSha256===value.installer.sha256,'restored-original-installer-not-signed');
 return value;
}
function startedFailureAuthority(options,op,failure,installerSha256){
 // Reuse the terminal coordinator identity predicate, without changing its
 // original never-started host predicate or the caller's input.
 const maximum=options.priorRestoredFailure?512*1024:131072;
 const prior=terminalFailureAuthority(failure,op,maximum);
 const exported=JSON.parse(readEvidenceFile(failure.coordinatorExport,{maximum}));
 const input=exported.installationPhase.input.coordinatorDescriptor.input,old=input.operation,publication=input.evidence?.publication;
 const sign=exported.signingPhase,publish=exported.publicationPhase;
 need(sign?.phase==='sign'&&sign.state==='completed'&&sign.current?.state==='completed'
  &&publish?.phase==='publication'&&publish.state==='completed'&&publish.current?.state==='completed','unchanged-original-publication-incomplete');
 const envelope=JSON.parse(readEvidenceFile(publication.feed,{maximum:131072})),payload=Buffer.from(envelope.payload,'base64'),signature=Buffer.from(envelope.signature,'base64');
 need(payload.toString('base64')===envelope.payload&&signature.toString('base64')===envelope.signature
  &&publication.publicKey.sha256===old.trustedPublicKeySha256
  &&verify(null,payload,createPublicKey(readEvidenceFile(publication.publicKey,{maximum:16384})),signature),'unchanged-original-signature-invalid');
 const feed=JSON.parse(payload),release=feed.releases?.[0],signed=sign.current.output,published=JSON.parse(readEvidenceFile(publication.receipt));
 need(feed.releases.length===1&&isDeepStrictEqual(signed?.release,release)&&isDeepStrictEqual(signed?.signedFeed,publication.feed)
  &&signed.bundle?.sha256===old.bundleSha256&&isDeepStrictEqual(publish.current.output?.coordinatorDescriptor?.input?.operation,old)
  &&isDeepStrictEqual(publish.current.output?.coordinatorDescriptor?.input?.evidence?.publication,publication)
  &&isDeepStrictEqual(publish.current.output?.evidence,publication)
  &&published.publicFeedReadVerified===true&&published.publicFeedSha256===publication.feed.sha256&&published.sequence===feed.sequence
  &&published.applicationInstalled===false&&published.repositories?.length===2
  &&['private','public'].every((side,i)=>published.repositories[i].sourceCommit===old.sourceCommits[side]&&published.repositories[i].pushed===true&&published.repositories[i].feedSha256===publication.feed.sha256)
  &&release.candidateId===old.candidateId&&release.fromCandidateId===old.priorCandidateId&&release.novaVersion===old.version
  &&release.agentVersion===old.agentVersion&&release.bundle.sha256===old.bundleSha256&&failure.bundle.sha256===old.bundleSha256
  &&failure.installer.sha256===installerSha256,'unchanged-original-signed-release-changed');
 need(Number.isSafeInteger(feed.sequence)&&feed.sequence>0&&Number.isFinite(Date.parse(feed.expiresAt)),'unchanged-original-feed-invalid');
 return {...failure,authority:prior.authority,release:{...release,manifestSequence:feed.sequence,manifestExpiresAt:Date.parse(feed.expiresAt)}};
}
export function priorFailedInstallationAuthority(options,op){
 return options.priorRestoredFailure?priorRestoredFailureAuthority(options,op):options.priorUnchangedFailure?priorUnchangedFailureAuthority(options,op):priorNoStartFailureAuthority(options,op);
}
export const FULL_HELPERS=Object.freeze({
  'app_dependencies.py':'e7f2617ed8d05b7d83da62e857822b737ff3a1c47b6704af5d3e1783e043b290',
  'codex_log_retention.py':'bc6b09a2b99a9667c9c8fac63f2665362aa3e14b8db10d6be12652250ae2a1f4',
  'install.py':'d417d652163cb134583b1d766c650ad0a8597084bfa25ee876d7cf5155f013c4',
  'operator_rehearsal.py':'cec0f65413550a5872c2e97c0835434647a7aeadccd73e8c812ecda0fe251c3c',
  'recovery.py':'520c337ceb9deb252bdeaaa7d5a4a7ca1e6c4fc09c8d001f91e2e8ad9b3946bf',
  'verify-session-bindings.mjs':'1d51c2af378f27f21c9580a367779ab9192c159c600f02938d780a5de467c5c0',
  'workspace_key.py':'e97ae151ff8208c6831e93ef3281e1b1dbff99f4eea4679aa7f6a8ed06c412d2',
});

// Reviewed application-transition helper bytes; actual startup qualification is still mandatory.
export const FULL_APPLICATION_HELPERS=Object.freeze({"install.py":"522b78eeb6a6d986dde2ac353516c47a987d8283bb030d273b0b4122d08cbe24","recovery.py":"23b7d18d415393a315a8140b674edee4a12cbc1b8f996b439843472208dcbd15","operator_rehearsal.py":"7d06b092c82f7c7c541a02f5193a050a2458a7871ae68cae0c717ba6e0f7ce6d","app_dependencies.py":"e7f2617ed8d05b7d83da62e857822b737ff3a1c47b6704af5d3e1783e043b290","codex_log_retention.py":"bc6b09a2b99a9667c9c8fac63f2665362aa3e14b8db10d6be12652250ae2a1f4","workspace_key.py":"e97ae151ff8208c6831e93ef3281e1b1dbff99f4eea4679aa7f6a8ed06c412d2","verify-session-bindings.mjs":"1d51c2af378f27f21c9580a367779ab9192c159c600f02938d780a5de467c5c0","hosted_retained_configuration.py":"0d1bee70be1094f26f2d5ad1f68cd878b12433f0388938bf78152ca725878573","local-retained-configuration.mjs":"805deb9d388e97fc813fc8305461989e40228a6376a5e7293f454bd0e41391de","hosted_retained_catalog.py":"23fd07da83338b67dfc4905dc74952295fb79432fd6b3db23a4a22f8e2b6854b","hosted-retained-catalog.mjs":"431d5f2741e46a8b2258b6eab22786d369d570c6ec5824434ef0dd2dd4b5f1db"});
// Historical marker-only plans used this exact schema-60 rehearsal family.
export const FULL_SAME_SCHEMA60_HELPERS=SAME_SCHEMA60_STARTUP_HELPERS;
function reviewedHelpers(value){
 const families=[FULL_HELPERS,FULL_APPLICATION_HELPERS,...reviewedSameSchemaHelperFamilies()];
 need(families.some(family=>isDeepStrictEqual(family,value)),'full-helper-qualification-capability-required');
 return value;
}
export const reviewedFullHelperHashes=reviewedHelpers;
export function fullHelpersForQualification(marker=null,helpers){
 qualificationMarkerFields(marker);
 if(marker?.kind==='schema-60-same-runtime'){
  const family=helpers===undefined?FULL_SAME_SCHEMA60_HELPERS:helpers;
  need(reviewedSameSchemaHelperFamilies().some(registered=>isDeepStrictEqual(family,registered)),'full-helper-qualification-capability-required');
  return family;
 }
 const family=marker?FULL_APPLICATION_HELPERS:FULL_HELPERS;
 need(helpers===undefined||isDeepStrictEqual(helpers,family),'full-helper-qualification-capability-required');
 return family;
}
export function fullHelpersForBinding(binding={}){
 const marker=startupQualificationMarker(binding);
 if(marker?.kind!=='schema-60-same-runtime')return fullHelpersForQualification(marker);
 need(binding.helpers,'full-same-schema60-bound-helpers-required');
 return fullHelpersForQualification(marker,binding.helpers);
}
function signedTransition(signed){return startupQualificationMarker(signed?.startupQualification?.binding??{});}
const valueHelpers=value=>reviewedHelpers(value.stageResult?.helperHashes??FULL_HELPERS);
const templates=['collect-facts.py','metadata-stage.py','launch-plan-template.py','observe-plan-template.py','launch-execute-template-r2.py','observe-execute-template.py','collect-completion-template.py','online-capacity.py'];
function primitive(name){
 need(templates.includes(name),'full-host-fixed-program-required');
 const source=readFileSync(new URL('full-host-primitives/'+name,import.meta.url));
 if(name==='collect-completion-template.py'){
  const reader=readFileSync(new URL('full-host-primitives/collect-returned-completion.py',import.meta.url));
  const ordinary=readFileSync(new URL('full-host-primitives/collect-same-schema-return.py',import.meta.url));
  const registry='\nRETAINED_CAPTURE_HELPERS = '+JSON.stringify(RETAINED_BINDINGS_STARTUP_HELPERS)
    +'\nRETAINED_PRIORS = '+JSON.stringify(retainedPriors)+'\n';
  return Buffer.concat([reader,Buffer.from(registry),ordinary,Buffer.from('\n'),source]);
 }
 if(name!=='metadata-stage.py')return source;
 // Ship the reviewed source registry inside the hashed, standalone host program.
 const registry=JSON.stringify(reviewedSameSchemaHelperFamilies());
 return Buffer.concat([Buffer.from('FROZEN_SAME_SCHEMA60_FAMILIES = '+registry+'\n'),source]);
}
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const encoded=v=>Buffer.from(canonical(v).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))+'\n');
export const fullHostImplementation=()=>sha256(encoded({
  module:sha256(readFileSync(new URL(import.meta.url))),
  profiles:sha256(readFileSync(new URL('release-rehearsal-profile.mjs',import.meta.url))),
  primitives:Object.fromEntries(templates.map(n=>[n,sha256(primitive(n))])),
}));
const outcome=(state,reason,context,output=null,receipt=null)=>({state,reason,externalId:context.descriptor.operation.id,output,receipt});
function record(context,store,name,value){return store(context.journal,context.intent.key,name,encoded(value));}
function original(context,name){const p=join(context.journal.directory,'delivery-evidence',`${context.intent.key}-${name}`);return existsSync(p)?JSON.parse(readReleaseInputFile(p)):null;}

async function beforeDispatchEffect(context, child) {
  need(typeof context.beforeNewEffect === 'function', 'full-fresh-prerequisites-required');
  // Never reconstruct permission to launch from a missing dispatch file.
  // This also covers a transport crash before the first status response.
  const receipts = child === 'stage' ? ['full-stage-result.json', 'full-plan-dispatch.json', 'full-plan-launch.json']
    : child === 'plan' ? ['full-plan-launch.json'] : ['full-rehearsal-launch.json'];
  for (const name of receipts) {
    need(!existsSync(join(context.journal.directory, 'delivery-evidence', context.intent.key + '-' + name)),
      'running-job-cannot-redispatch');
  }
  await context.beforeNewEffect(child);
}

// Only an acknowledged, original dispatch may share a completed package
// preflight during a read-only poll. A reservation alone cannot identify a job.
export function fullPollIdentity({ journal, descriptor, intent }) {
  if (intent?.state !== 'running' || !intent.externalId || !intent.key) return null;
  const operationId = descriptor.operation.id;
  if (intent.phase === 'installation') {
    const child = journal.intent(operationId);
    if (child?.state !== 'running' || !child.idempotencyKey || child.externalJobId !== intent.externalId) return null;
    return sha256(encoded([child.id, child.idempotencyKey, child.externalJobId, child.inputSha256]));
  }
  if (intent.externalId !== operationId) return null;
  const context = { journal, intent };
  if (intent.phase === 'capacity') {
    const stage = original(context, 'full-stage-dispatch.json');
    const plan = original(context, 'full-plan-dispatch.json');
    if (stage?.leaseId !== fullHostIdentity(intent.key, 'lease') || stage.automaticReplayPermitted !== false
        || plan?.planId !== fullHostIdentity(intent.key, 'plan') || !hash.safeParse(plan.valuesSha256).success) return null;
    return sha256(encoded([stage, plan]));
  }
  if (intent.phase === 'recovery') {
    const dispatch = original(context, 'full-rehearsal-dispatch.json');
    if (dispatch?.executionId !== fullHostIdentity(intent.key, 'execute') || !hash.safeParse(dispatch.valuesSha256).success
        || !dispatch.readiness || dispatch.readinessSha256 !== sha256(encoded(dispatch.readiness))) return null;
    return sha256(encoded(dispatch));
  }
  return null;
}

/** Identity is deterministic inside the original phase. A new caller cannot
 * acquire a new lease by resuming the same parent reservation. */
export function fullHostIdentity(key,role){
  z.uuid().parse(key);need(['lease','plan','execute'].includes(role),'full-host-role-invalid');
  const h=sha256(encoded({key,role,namespace:'maintained-full-host-v1'}));
  return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
}
export function fullFactsSpec(descriptor,options,key,runtime=null,applicationTransition=null,helpers){
  fullHostOptionsSchema.parse(options);const op=descriptor.operation;
  requireRuntimeCapability(op,runtime);
  need(op.changeClass==='application'||op.changeClass==='presentation'||(runtime&&op.changeClass==='runtime'),'full-changed-recovery-qualification-capability-required');
  return {format:2,sourceCommit:descriptor.sources.private.commit,helperDirectory:options.helperDirectory,helperHashes:fullHelpersForQualification(applicationTransition,helpers),...qualificationMarkerFields(applicationTransition),
    hostConfiguration:options.hostConfiguration.path,hostConfigurationSha256:options.hostConfiguration.sha256,
    startupGuardFile:options.startupGuardFile,workspaceEpoch:op.workspaceEpoch,leaseId:fullHostIdentity(key,'lease'),
    acceptedInstallation:options.acceptedInstallation,base:{candidateId:op.priorCandidateId,priorVersion:options.priorVersion,
      priorBuildVersion:options.priorBuildVersion,agentVersion:op.priorAgentVersion,priorJobId:options.priorJobId}};
}
// These schema/API values describe this fixed maintained helper closure, not
// supplied target evidence. hostInput separately verifies both real candidates.
// In particular, authentic runtime archives and synthetic migration results do
// not supply the missing settled target startup/restart qualification.
function requireRuntimeCapability(operation,runtime=null,schemaVersion=55){
  if(operation.priorAgentVersion==='2026.9.6'&&operation.agentVersion==='2026.9.8'){
    verifyRuntimeQualificationReference(runtime,operation,FULL_HELPERS);return;
  }
  const result=runtimeAdmissionCapability({fromVersion:operation.priorAgentVersion,toVersion:operation.agentVersion,schemaVersion,apiVersion:1});
  need(result.supported,result.gaps[0]?.code??'full-runtime-qualification-capability-required');
  need(runtime===null,'full-unexpected-runtime-artifact');
}
export function verifyFullFacts(value,spec,nowMs=Date.now(),fresh=true){
  need(value?.format===2&&value.kind==='current-rehearsal-facts'&&value.readOnly===true&&value.noHostWrites===true
    &&value.sourceCommit===spec.sourceCommit&&isDeepStrictEqual(value.base,spec.base)
    &&isDeepStrictEqual(value.acceptedInstallation,spec.acceptedInstallation),'full-host-facts-identity-changed');
  need(Number.isSafeInteger(value.observedAtMilliseconds)&&(!fresh||nowMs-value.observedAtMilliseconds>=0&&nowMs-value.observedAtMilliseconds<=900000),'full-host-facts-expired');
  const r=value.review,l=value.operatorStatus?.lease;
  need(r?.leaseId===spec.leaseId&&r.candidateId===spec.base.candidateId&&r.novaVersion===spec.base.priorVersion
    &&r.agentVersion===spec.base.agentVersion&&r.workspaceEpoch===spec.workspaceEpoch&&isDeepStrictEqual(r.helperHashes,fullHelpersForQualification(startupQualificationMarker(spec),spec.helperHashes))
    &&r.hostConfiguration===spec.hostConfiguration&&value.protectedHashes?.[spec.hostConfiguration]===spec.hostConfigurationSha256
    &&value.protectedHashes?.[spec.acceptedInstallation.path]===spec.acceptedInstallation.sha256,'full-host-current-binding-changed');
  need(isDeepStrictEqual(startupQualificationMarker(r),startupQualificationMarker(spec)),'full-host-review-qualification-changed');
  need(value.historicalClosedLeaseRetained===true&&value.operatorStatus.held===false&&['released','cancelled'].includes(l?.phase)
    &&l.workspaceEpoch===spec.workspaceEpoch&&l.id!==spec.leaseId&&hash.safeParse(l.candidateId).success,'full-host-idle-lease-required');
  need(value.health?.status==='ready'&&value.health.candidateId===r.candidateId&&value.health.version===r.novaVersion
    &&value.accessContext?.workspaceEpoch===spec.workspaceEpoch,'full-host-live-identity-changed');
  // Resolve the expected evidence before staging or acquiring a hold.
  startupReturnProfile(value);
  return r;
}
/** Fixed source only; request data is parsed as JSON. Facts are bounded by the
 * existing 120-second transport and a shorter read-only alarm. */
export function buildFullHostProgram(name,data){
  const source=primitive(name),payload=Buffer.from(JSON.stringify({source:source.toString('base64'),sha256:sha256(source),data})).toString('base64');
  const action=name==='collect-facts.py'?"n={'__name__':'full_facts'};exec(compile(s,'fixed-full-facts','exec'),n);signal.alarm(110);print(json.dumps(n['collect'](v['data'])))"
    :name==='online-capacity.py'?"n={'__name__':'full_online_capacity'};exec(compile(s,'fixed-full-online-capacity','exec'),n);signal.alarm(110);print(json.dumps(n['collect_capacity'](v['data'])))"
    :name==='metadata-stage.py'?"n={'__name__':'__main__','REQUEST':v['data']};exec(compile(s,'fixed-full-stage','exec'),n)"
    :"n={'__name__':'__main__','V':v['data']['values']};n.update(v['data'].get('readiness',{}));exec(compile(s,'fixed-full-rehearsal','exec'),n)";
  return `import base64,hashlib,json,signal,sys\nv=json.loads(base64.b64decode('${payload}',validate=True))\ns=base64.b64decode(v['source'],validate=True)\nassert hashlib.sha256(s).hexdigest()==v['sha256']\ntry:\n ${action}\nexcept Exception as e:\n print(json.dumps({'state':'uncertain','reason':'full-host-original-result-unavailable','privateDiagnostic':{'type':type(e).__name__[:100],'message':str(e)[:2000]}}));sys.exit(2)\n`;
}
async function invoke(context,{transport,run,storeReceipt},name,data){
  const target=releaseTransportSchema.parse(JSON.parse(readEvidenceFile(transport,{maximum:65536})));readEvidenceFile(target.sshConfig,{maximum:65536});
  const raw=await run(target,buildFullHostProgram(name,data),{captureDiagnostics:true});let value;
  try{value=JSON.parse(raw.stdout);}catch{}
  if(raw.uncertain||raw.exitCode!==0||!value||value.state==='uncertain'){
    const detail={format:1,kind:'private-full-host-failure',operationId:context.descriptor.operation.id,key:context.intent.key,program:name,
      exitCode:raw.exitCode??null,uncertain:raw.uncertain===true,stdout:String(raw.stdout??'').slice(0,120000),stderr:String(raw.stderr??'').slice(0,4000)};
    return {state:'uncertain',diagnostic:record(context,storeReceipt,'full-host-failure-'+sha256(encoded(detail))+'.json',detail)};
  }
  if(['collect-facts.py','collect-completion-template.py','online-capacity.py'].includes(name)){
    const bytes=Buffer.from(raw.stdout,'utf8');need(bytes.length<=131072,'full-host-clock-response-too-large');
    record(context,storeReceipt,'full-host-clock-response-'+sha256(bytes)+'.json',{format:1,program:name,stdoutRawBase64:bytes.toString('base64'),stdoutSha256:sha256(bytes)});
  }
  return value;
}
async function hostObservationTime(context,storeReceipt,value,{clock,monotonic,wait,maximumAgeMilliseconds=300000}){
  const identity=sha256(encoded(value));let timing;
  try{timing=await awaitObservationTime(value.observedAtMilliseconds,{clock,monotonic,wait,maximumAgeMilliseconds});}
  catch(error){
    const diagnostic={format:1,kind:'full-host-clock-refusal',operationId:context.descriptor.operation.id,key:context.intent.key,
      observationSha256:identity,reason:error.message,clockObservation:error.clockObservation,originalTimestampChanged:false};
    record(context,storeReceipt,'full-host-clock-refusal-'+sha256(encoded(diagnostic))+'.json',diagnostic);throw error;
  }
  const result={format:1,kind:'full-host-clock-accepted',operationId:context.descriptor.operation.id,key:context.intent.key,observationSha256:identity,clockObservation:timing};
  record(context,storeReceipt,'full-host-clock-accepted-'+sha256(encoded(result))+'.json',result);return timing;
}

function hostInput(descriptor,prior,options){
  fullHostOptionsSchema.parse(options);need(prior.route?.route==='full'&&prior.sign?.route==='full','full-host-signed-package-required');
  requireRuntimeCapability(descriptor.operation,prior.sign.runtime??null);
  const helperHashes=fullHelpersForBinding(prior.sign.startupQualification?.binding),candidates={};
  for(const side of ['private','public']){
    const candidate=candidates[side]=verifyRetainedCandidate(prior.artifacts.repositories[side],descriptor.sources[side]);
    need([55,60].includes(candidate.manifest.schemaVersion)&&candidate.manifest.apiVersion===1,'full-schema-qualification-capability-required');
    requireRuntimeCapability(descriptor.operation,prior.sign.runtime??null,candidate.manifest.schemaVersion);
    for(const [name,digest] of Object.entries(helperHashes))need(prior.artifacts.repositories[side].sourceHashes?.['deploy/update-runner/'+name]?.sha256===digest,'full-helper-qualification-capability-required');
  }
  const compatibility=prior.sign.release?.compatibility;
  need(compatibility&&candidates.private.manifest.schemaVersion===candidates.public.manifest.schemaVersion
    &&compatibility.toSchemaVersion===candidates.private.manifest.schemaVersion,'full-schema-qualification-capability-required');
  if(compatibility.fromSchemaVersion!==compatibility.toSchemaVersion||compatibility.fromSchemaVersion===60){
    const qualification=prior.sign.startupQualification;
    need(qualification,'full-schema-startup-qualification-required');
    const proof=JSON.parse(readEvidenceFile(qualification.projection,{maximum:512*1024}));
    need(isDeepStrictEqual(proof.qualificationBinding,qualification.binding),'full-schema-startup-binding-changed');
    assertStartupQualifiedCandidate(proof,{operation:descriptor.operation,
      prior:{id:descriptor.operation.priorCandidateId,manifest:{version:options.priorVersion,schemaVersion:compatibility.fromSchemaVersion,apiVersion:1}},
      candidates,artifacts:prior.artifacts.repositories,helpers:helperHashes,
      dependencyGraphSha256:JSON.parse(readEvidenceFile(prior.sign.dependencies.metadata)).dependencyGraphSha256,applicationDependencies:prior.sign.dependencies.description});
  }
  need(compatibility.fromSchemaVersion===55||(compatibility.fromSchemaVersion===60&&signedTransition(prior.sign)?.kind==='schema-60-same-runtime'),'full-same-schema60-route-unqualified');
  need(prior.sign.candidateId===prior.route.targetCandidateId&&prior.sign.priorCandidateId===descriptor.operation.priorCandidateId,'full-host-signed-candidate-changed');
  return {format:1,operation:descriptor.operation,sourceCommit:descriptor.sources.private.commit,options,
    artifacts:prior.artifacts.repositories,signed:prior.sign,helperHashes,implementationSha256:fullHostImplementation()};
}
function packetFor(input,facts,key){
  need(isDeepStrictEqual(input.helperHashes,facts.review.helperHashes)
    &&isDeepStrictEqual(input.helperHashes,fullHelpersForBinding(input.signed.startupQualification?.binding)),'full-stage-candidate-helpers-changed');
  const root=input.options.stageParent+'/rehearsal-'+fullHostIdentity(key,'lease');const payload={};
  for(const [name,digest] of Object.entries(reviewedHelpers(input.helperHashes)))payload[name]=readEvidenceFile({path:join(input.artifacts.private.frozenSourceDirectory,'deploy','update-runner',name),sha256:digest},{maximum:2*1024**2});
  payload['operator-review.json']=encoded(facts.review);
  const runnerSha256=sha256(primitive('metadata-stage.py'));
  const packet={format:2,capacityScope:'metadata-stage-only',root,stageParent:input.options.stageParent,leaseId:facts.review.leaseId,sourceCommit:input.sourceCommit,
    files:Object.fromEntries(Object.entries(payload).map(([name,b])=>[name,{path:root+'/'+name,sha256:sha256(b),bytes:b.length}])),facts,runnerSha256};
  return {packet,packetSha256:sha256(encoded(packet)),runnerSha256,files:Object.fromEntries(Object.entries(payload).map(([n,b])=>[n,b.toString('base64')]))};
}
export function verifyFullStage(value,request){
  const p=request.packet;
  need(value?.format===1&&value.staged===p.root&&value.leaseId===p.leaseId&&value.sourceCommit===p.sourceCommit
    &&value.reviewSha256===p.files['operator-review.json'].sha256&&isDeepStrictEqual(value.helperHashes,reviewedHelpers(p.facts.review.helperHashes))
    &&value.metadataOnly===true&&value.leaseAcquired===false&&value.appRestarted===false&&value.sourceSqliteOpened===false
    &&value.capacityScope==='metadata-stage-only'&&value.fullRehearsalCapacityAdmitted===false&&value.fullMaintainedPlanStillRequired===true
    &&value.packetSha256===request.packetSha256&&value.runnerSha256===request.runnerSha256,'full-exact-metadata-stage-required');
  const c=value.capacity;need(c?.scope==='metadata-stage-only'&&c.reserveBytes===1610612736&&c.allowanceBytes===268435456
    &&c.operatingFloorBytes===1879048192&&c.requiredFreeBytes===c.operatingFloorBytes+c.incrementalAllocatedBytesMaximum
    &&c.futureReclaimCreditBytes===0&&c.fullRehearsalCapacityAdmitted===false,'full-stage-capacity-scope-changed');
}
function phaseValues(request,result,key){
  const p=request.packet,f=p.facts,profile=startupReturnProfile(f);
  return {...(profile ? {startupProfile:profile} : {}),stage:p.root,leaseId:p.leaseId,files:Object.fromEntries(Object.entries(p.files).map(([n,r])=>[n,r.sha256])),stageResult:result,
    stageResultSha256:sha256(encoded(result)),releasedLeaseSha256:f.operatorLeaseSha256,releasedLease:f.operatorStatus.lease,
    candidateId:f.review.candidateId,workspaceEpoch:f.review.workspaceEpoch,stateDirectory:f.stateDirectory,sourceCommit:p.sourceCommit,
    planId:fullHostIdentity(key,'plan'),unit:'nova-current-rehearsal-plan-'+fullHostIdentity(key,'plan')};
}
export function verifyFullPlan(value,values){
  need(value?.format===1&&value.planId===values.planId&&value.unit===values.unit&&value.leaseId===values.leaseId
    &&value.readOnlyObserver===true,'full-original-plan-identity-changed');
  const s=value.unitState;
  need(s?.LoadState==='loaded'&&s.Type==='oneshot'&&s.Restart==='no'&&s.UMask==='0077'&&s.RemainAfterExit==='yes'
    &&s.TimeoutStartUSec==='1h','full-plan-effective-profile-changed');
  if(value.planPassed===true){
    need(s.ActiveState==='active'&&s.SubState==='exited'&&s.Result==='success'&&s.ExecMainStatus==='0'&&s.MainPID==='0'&&s.ControlPID==='0','full-plan-terminal-result-changed');
    need(isDeepStrictEqual(value.maintainedPlan,{format:1,kind:'operator-rehearsal-plan',candidateId:values.candidateId,workspaceEpoch:values.workspaceEpoch,
      leaseId:values.leaseId,threeHeldStarts:true,closedCapacityRequired:true,readOnly:true}),'full-plan-shape-changed');
    need(Object.keys(value.planHostReceipts??{}).sort().join(',')==='intentSha256,launchSha256,logSha256'
      &&Object.values(value.planHostReceipts).every(x=>hash.safeParse(x).success)&&value.planHostReceipts.logSha256===value.logSha256,'full-plan-receipt-closure-changed');
  }
}
export function createFullCapacityAdapter({transport,options,storeReceipt,run=runInstallTransport,clock=Date.now,monotonic,wait}){
  const bridge={transport,storeReceipt,run};const expected=({descriptor,prior})=>hostInput(descriptor,prior,options);
  const validate=context=>need(isDeepStrictEqual(context.input,expected(context)),'full-host-input-changed');
  const advance=async context=>{
    const input=context.intent.input,spec=fullFactsSpec(context.descriptor,options,context.intent.key,input.signed.runtime??null,signedTransition(input.signed),fullHelpersForBinding(input.signed.startupQualification?.binding));
    let facts=original(context,'full-facts.json');
    const newFacts=!facts;
    if(newFacts){facts=await invoke(context,bridge,'collect-facts.py',spec);if(facts.state==='uncertain')return outcome('uncertain','full-current-facts-unavailable',context,{diagnostic:facts.diagnostic});}
    verifyFullFacts(facts,spec,clock(),false);
    if(!original(context,'full-stage-dispatch.json'))await hostObservationTime(context,storeReceipt,facts,{clock,monotonic,wait,maximumAgeMilliseconds:900000});
    verifyFullFacts(facts,spec,clock(),!original(context,'full-stage-dispatch.json'));
    if(newFacts)record(context,storeReceipt,'full-facts.json',facts);
    const request=packetFor(input,facts,context.intent.key);let staged=original(context,'full-stage-result.json');
    if(!staged){
      if(original(context,'full-stage-dispatch.json')){
        const observed=await invoke(context,bridge,'metadata-stage.py',{...request,mode:'observe'});
        if(observed.state==='uncertain'||observed.stageVerified!==true)return outcome('uncertain','full-original-stage-unsettled',context,observed.diagnostic?{diagnostic:observed.diagnostic}:null);
        const r=observed.records?.['stage-result.json'];need(r&&hash.safeParse(r.sha256).success,'full-original-stage-record-required');
        const raw=Buffer.from(r.rawBase64,'base64');need(raw.toString('base64')===r.rawBase64&&raw.length===r.bytes&&sha256(raw)===r.sha256,'full-original-stage-raw-changed');staged=JSON.parse(raw);
        need(raw.equals(encoded(staged)),'full-original-stage-canonical-bytes-required');
      }else{
        let plan=original(context,'full-stage-plan.json');
        if(!plan){plan=await invoke(context,bridge,'metadata-stage.py',{...request,mode:'plan'});if(plan.state==='uncertain')return outcome('uncertain','full-stage-plan-unavailable',context,{diagnostic:plan.diagnostic});record(context,storeReceipt,'full-stage-plan.json',plan);}
        need(plan.readOnly===true&&plan.identity?.packetSha256===request.packetSha256&&plan.identity?.runnerSha256===request.runnerSha256
          &&plan.capacityScope==='metadata-stage-only'&&plan.fullRehearsalCapacityAdmitted===false,'full-stage-readonly-plan-required');
        const intent={format:1,kind:'execute-current-rehearsal-metadata-stage',leaseId:spec.leaseId,planSha256:sha256(encoded(plan)),packetSha256:request.packetSha256,runnerSha256:request.runnerSha256,automaticReplayPermitted:false};
        await beforeDispatchEffect(context, 'stage');
        record(context,storeReceipt,'full-stage-dispatch.json',intent);
        staged=await invoke(context,bridge,'metadata-stage.py',{...request,mode:'stage',planRawBase64:encoded(plan).toString('base64'),intent});
        if(staged.state==='uncertain')return outcome('uncertain','full-original-stage-unsettled',context,{diagnostic:staged.diagnostic});
      }
      verifyFullStage(staged,request);record(context,storeReceipt,'full-stage-result.json',staged);
    }
    verifyFullStage(staged,request);const values=phaseValues(request,staged,context.intent.key);
    if(!original(context,'full-plan-dispatch.json')){
      await beforeDispatchEffect(context, 'plan');record(context,storeReceipt,'full-plan-dispatch.json',{format:1,valuesSha256:sha256(encoded(values)),planId:values.planId,unit:values.unit});
      const launched=await invoke(context,bridge,'launch-plan-template.py',{values});
      if(launched.state==='uncertain')return outcome('uncertain','full-original-plan-dispatch-unsettled',context,{diagnostic:launched.diagnostic});
      need(launched.launched===true&&launched.planId===values.planId&&launched.unit===values.unit,'full-plan-launch-changed');record(context,storeReceipt,'full-plan-launch.json',launched);
    }else need(original(context,'full-plan-dispatch.json').valuesSha256===sha256(encoded(values)),'full-original-plan-dispatch-changed');
    const observed=await invoke(context,bridge,'observe-plan-template.py',{values});
    if(observed.state==='uncertain')return outcome('uncertain','full-original-plan-unsettled',context,{diagnostic:observed.diagnostic});verifyFullPlan(observed,values);
    if(!observed.planPassed)return outcome(observed.unitState.ActiveState==='failed'?'failed':'running',observed.unitState.ActiveState==='failed'?'full-maintained-plan-failed':'full-maintained-plan-running',context);
    const output={kind:'nova-delivery-full-capacity',operationId:context.descriptor.operation.id,targetCandidateId:input.signed.candidateId,scope:'metadata-stage-only',fullRehearsalCapacityAdmitted:false,
      facts,spec,stageResult:staged,values,plan:observed,helperHashes:input.helperHashes,phaseKey:context.intent.key,
      review:record(context,storeReceipt,'full-operator-review.json',facts.review),stageReceipt:record(context,storeReceipt,'full-stage-result.json',staged)};
    return outcome('completed','full-metadata-and-maintained-readonly-plan-passed',context,output,record(context,storeReceipt,'full-capacity-result.json',output));
  };
  return {input:async c=>expected(c),validate,execute:advance,observe:advance,verify:async(value,context)=>{
    if(value.state!=='completed')return;need(value.externalId===context.descriptor.operation.id&&isDeepStrictEqual(JSON.parse(readEvidenceFile(value.receipt)),value.output),'full-capacity-receipt-changed');
    const o=value.output;need(o.operationId===context.descriptor.operation.id&&o.phaseKey===context.intent.key&&o.scope==='metadata-stage-only'&&o.fullRehearsalCapacityAdmitted===false,'full-capacity-scope-changed');
    const signed=context.intent.input.signed;
    const spec=fullFactsSpec(context.descriptor,options,context.intent.key,signed.runtime??null,
      signedTransition(signed),fullHelpersForBinding(signed.startupQualification?.binding));
    verifyFullFacts(o.facts,spec,clock(),false);
    const request=packetFor(context.intent.input,o.facts,context.intent.key);
    verifyFullStage(o.stageResult,request);
    need(isDeepStrictEqual(o.values,phaseValues(request,o.stageResult,context.intent.key))
      &&readEvidenceFile(o.review).equals(encoded(o.facts.review)),'full-verified-stage-values-changed');
    verifyFullPlan(o.plan,o.values);
  }};
}

const premaintenanceNamespace={};
/** Immutable byte facts can share one read-only pass. Current feed time is
 * checked on every call; the returned review always carries the actual time. */
export function verifyFullPremaintenanceArtifacts(input,descriptor,nowMs=Date.now(),context={}){
  const facts=verificationOnce(context,premaintenanceNamespace,{input,descriptor,journalDirectory:context.journal?.directory??null},()=>{
  const s=input.signed,op=descriptor.operation;
  need(s?.route==='full'&&s.priorCandidateId===op.priorCandidateId&&s.candidateId===input.capacity?.targetCandidateId
    &&(op.candidateId===null||s.candidateId===op.candidateId),'full-readiness-package-required');
  requireRuntimeCapability(op,s.runtime??null);
  if(s.runtime)runtimeTransition(s.runtime,s.release);
  need(isDeepStrictEqual(s.sourceCommits,op.sourceCommits)&&['private','public'].every(side=>s.sourceCommits[side]===descriptor.sources[side].commit),'full-readiness-source-changed');
  const feedRaw=readEvidenceFile(s.signedFeed,{maximum:256*1024}),feed=JSON.parse(feedRaw),key=createPublicKey(readEvidenceFile(s.publicKey,{maximum:16384}));
  need(s.publicKey.sha256===op.trustedPublicKeySha256&&key.asymmetricKeyType==='ed25519'&&typeof feed.payload==='string'&&typeof feed.signature==='string','full-readiness-trusted-key-required');
  const payload=Buffer.from(feed.payload,'base64'),signature=Buffer.from(feed.signature,'base64');
  need(payload.toString('base64')===feed.payload&&signature.length===64&&signature.toString('base64')===feed.signature&&verify(null,payload,key,signature),'full-readiness-signature-invalid');
  const manifest=JSON.parse(payload);need(manifest.sequence===s.sequence&&manifest.channel===s.channel,'full-readiness-signed-feed-expired');
  const release=manifest.releases?.filter(r=>r.candidateId===s.candidateId);need(release?.length===1&&isDeepStrictEqual(release[0],s.release)
    &&s.release.fromCandidateId===op.priorCandidateId&&s.release.novaVersion===op.version&&s.release.agentVersion===op.agentVersion,'full-readiness-signed-release-changed');
  const bundle=readEvidenceFile(s.bundle,{maximum:128*1024**2}),description=s.dependencies.description;
  need(sha256(bundle)===s.release.bundle.sha256&&bundle.length===s.release.bundle.bytes&&s.bundle.sha256===s.release.bundle.sha256,'full-readiness-bundle-changed');
  const archive=(s.dependencies.newNativeDependenciesQualified===true?frontendRegular(s.dependencies.archive.path,512*1024**2):readEvidenceFile(s.dependencies.archive,{maximum:128*1024**2})),metadata=JSON.parse(readEvidenceFile(s.dependencies.metadata));
  need(isDeepStrictEqual(metadata,description)&&archive.length===description.archiveBytes&&sha256(archive)===description.archiveSha256
    &&s.release.applicationDependenciesBundle.sha256===description.archiveSha256&&s.release.applicationDependenciesBundle.bytes===archive.length,'full-readiness-dependencies-changed');
  if(s.dependencies.newNativeDependenciesQualified===true){
   need(signedTransition(s)&&s.dependencies.unchangedNativeDependencies===false,'full-qualified-dependency-proof-required');
   const proof=JSON.parse(readEvidenceFile(s.startupQualification.projection,{maximum:512*1024}));
   verifyStartupRetainedProjection(proof,proof.request);need(isDeepStrictEqual(proof.qualificationBinding,s.startupQualification.binding),'full-qualified-dependency-binding-changed');
   const b=proof.qualificationBinding,qualified=verifyQualifiedApplicationDependencies({archive:s.dependencies.archive,metadata:s.dependencies.metadata,execution:s.dependencies.execution},b,
    {producerSha256:fullHelpersForBinding(s.startupQualification?.binding)['app_dependencies.py'],packageSha256:b.targets.private.packageSha256,packageLockSha256:b.targets.private.packageLockSha256});
   need(isDeepStrictEqual(qualified,s.dependencies),'full-qualified-dependency-record-changed');
  }else{
  need(s.dependencies.unchangedNativeDependencies===true&&s.dependencies.qualification&&s.dependencies.nativeQualification,'full-native-qualification-producer-required');
  const qualification=JSON.parse(readEvidenceFile(s.dependencies.qualification));readEvidenceFile(s.dependencies.nativeQualification);
  need(qualification.passed===true&&qualification.everyRetainedMemberIdentical===true&&qualification.newNativeExecutionClaimed===false
    &&qualification.newTargetStartupClaimed===false&&qualification.freshFullRehearsalStillRequired===true
    &&isDeepStrictEqual(qualification.archive,s.dependencies.archive)&&isDeepStrictEqual(qualification.metadata,s.dependencies.metadata)
    &&isDeepStrictEqual(qualification.description,description)&&isDeepStrictEqual(qualification.originalNativeQualificationReused,s.dependencies.nativeQualification),'full-native-qualified-reuse-required');
  }
  const helperHashes=fullHelpersForBinding(s.startupQualification?.binding),files=JSON.parse(bundle).files;
  const expectedNames=[...Object.keys(helperHashes).filter(n=>signedTransition(s)||n!=='operator_rehearsal.py'),'app.tgz','reviewed-pair.json',...(signedTransition(s)?['startup-qualification.json']:[])].sort();
  need(Array.isArray(files)&&isDeepStrictEqual(files.map(f=>f.name).sort(),expectedNames),'full-flat-bundle-required');
  for(const [name,digest] of Object.entries(helperHashes).filter(([n])=>signedTransition(s)||n!=='operator_rehearsal.py')){
    const rows=files.filter(f=>f.name===name);need(rows.length===1&&rows[0].sha256===digest&&sha256(Buffer.from(rows[0].data,'base64'))===digest,'full-reviewed-helper-changed');
  }
  if(signedTransition(s)){
   const row=files.find(f=>f.name==='startup-qualification.json'),raw=Buffer.from(row.data,'base64');
   need(raw.toString('base64')===row.data&&sha256(raw)===row.sha256&&row.sha256===s.startupQualification.projection.sha256
    &&raw.equals(readEvidenceFile(s.startupQualification.projection,{maximum:512*1024})),'full-signed-startup-proof-changed');
   const pairRow=files.find(f=>f.name==='reviewed-pair.json'),pairRaw=Buffer.from(pairRow.data,'base64');
   need(pairRaw.toString('base64')===pairRow.data&&sha256(pairRaw)===pairRow.sha256,'full-signed-pair-changed');
   const pair=JSON.parse(pairRaw);need(isDeepStrictEqual(startupQualificationMarker(pair),signedTransition(s))&&isDeepStrictEqual(pair.startupQualification,{projection:{path:'startup-qualification.json',sha256:row.sha256},binding:s.startupQualification.binding})
    &&isDeepStrictEqual(pair.applicationDependencies,description),'full-signed-application-transition-changed');
  }
  return {createdAt:manifest.createdAt,expiresAt:manifest.expiresAt,bytes:{bundle:bundle.length,dependencies:archive.length,manifest:feedRaw.length},review:{format:1,kind:'automated-full-premaintenance-check',operationId:op.id,candidateId:s.candidateId,priorCandidateId:s.priorCandidateId,
    sourceCommits:s.sourceCommits,bundleSha256:s.bundle.sha256,dependenciesSha256:description.archiveSha256,signedFeedSha256:s.signedFeed.sha256,
    qualificationSha256:s.dependencies.qualification.sha256,helperHashes,
    humanReviewClaimed:false,stoppedCapacityStillRequired:true,freshFullRehearsalStillRequired:true}};
  });
  need(Date.parse(facts.createdAt)<=nowMs&&Date.parse(facts.expiresAt)>nowMs,'full-readiness-signed-feed-expired');
  return {review:{...facts.review,evaluatedAtMilliseconds:nowMs},bytes:{...facts.bytes}};
}
export function verifyFullPremaintenance(input,descriptor,nowMs=Date.now(),context={}){
  return verifyFullPremaintenanceArtifacts(input,descriptor,nowMs,context).review;
}

/** Called after rehearsal by the fixed publication adapter immediately before
 * coordinator preparation. No old stage/closed receipt is relabeled as fresh. */
export async function collectFullOnlineCapacity(context,{transport,options,storeReceipt,run=runInstallTransport,clock=Date.now,monotonic,wait}){
  const prior=context.prior,completed=prior.recovery;
  // Refuse unavailable runtime qualification before even observing an old
  // rehearsal. Its successful prior-runtime starts cannot qualify the target.
  requireRuntimeCapability(context.descriptor.operation,prior.sign?.runtime??null);
  need(completed?.kind==='nova-delivery-full-rehearsal','full-current-rehearsal-required');verifyFullCompletion(completed.completion,completed.values);
  let recoveryEvidence=completed.evidence;
  if(completed.completion.observedAtMilliseconds>clock())await hostObservationTime(context,storeReceipt,completed.completion,{clock,monotonic,wait});
  if(clock()-completed.completion.observedAtMilliseconds>55*60000){
    // Re-observe the original completed operation; never repeat a rehearsal or
    // replace its proof to refresh an expired observation.
    const current=await invoke(context,{transport,storeReceipt,run},'collect-completion-template.py',{values:completed.values});
    if(current.state==='uncertain')return current;
    const raw=verifyFullCompletion(current,completed.values);
    need(raw.proofRaw.equals(readEvidenceFile(completed.evidence.proof))&&current.rehearsalEvidenceSha256===completed.completion.rehearsalEvidenceSha256
      &&current.completedProof.reviewSha256===completed.evidence.review.sha256
      &&isDeepStrictEqual(current.relatedStartupReceiptHashes,completed.completion.relatedStartupReceiptHashes)
      &&isDeepStrictEqual(current.actualStartupCapacityReceiptRefs,completed.completion.actualStartupCapacityReceiptRefs),
      'full-original-completed-rehearsal-changed');
    await hostObservationTime(context,storeReceipt,current,{clock,monotonic,wait});
    recoveryEvidence={...completed.evidence,observation:record(context,storeReceipt,'full-rehearsal-reobservation-'+sha256(encoded(current))+'.json',current)};
  }
  const metadata=JSON.parse(readEvidenceFile(prior.artifacts.repositories.private.metadata));
  const input={spec:fullFactsSpec(context.descriptor,options,context.intent.key,prior.sign.runtime??null,signedTransition(prior.sign),fullHelpersForBinding(prior.sign.startupQualification?.binding)),collectorSource:primitive('collect-facts.py').toString('base64'),
    collectorSha256:sha256(primitive('collect-facts.py')),application:Object.fromEntries(['archiveBytes','expandedBytes','fileCount'].map(k=>[k,metadata[k]])),
    dependencies:prior.sign.dependencies.description,bundleBytes:prior.sign.release.bundle.bytes,
    ...(prior.sign.runtime?{runtime:runtimeTransition(prior.sign.runtime,prior.sign.release)}: {}),
    recoveryEvidence:{path:completed.values.stateDirectory+'/operator-maintenance/'+completed.leaseId+'/rehearsal.json',sha256:completed.completion.rehearsalEvidenceSha256}};
  const value=await invoke(context,{transport,storeReceipt,run},'online-capacity.py',input);
  if(value.state==='uncertain')return value;
  need(value.format===(prior.sign.runtime?2:1)&&value.kind==='measured-full-online-capacity'&&value.readOnly===true&&value.hostEffects===false
    &&value.workspaceEpoch===context.descriptor.operation.workspaceEpoch&&value.health?.status==='ready'
    &&value.health.candidateId===context.descriptor.operation.priorCandidateId&&value.runtime?.agentVersion===context.descriptor.operation.priorAgentVersion
    &&value.sourceCommit===context.descriptor.sources.private.commit&&isDeepStrictEqual(value.helperHashes,reviewedHelpers(input.spec.helperHashes))
    &&isDeepStrictEqual(value.originalClosedEvidence,input.recoveryEvidence)&&value.expectedReclaimBytes===0&&value.dependencyReuseCreditBytes===0
    &&value.authoritativeStoppedAdmission===false&&value.stoppedAndPostStartChecksStillRequired===true,'full-measured-capacity-authority-changed');
  await hostObservationTime(context,storeReceipt,value,{clock,monotonic,wait});
  if(prior.sign.runtime){
    const p=value.runtimeProjection,d=prior.sign.runtime.description;
    need(p?.kind==='conservative-runtime-online-projection'&&p.fromVersion===d.fromVersion&&p.toVersion===d.toVersion
      &&p.archiveSha256===d.archiveSha256&&p.runtimeReuseCreditBytes===0&&p.actualTargetStartupQualified===false
      &&p.runtimeAdmission===false&&p.runtimeArchiveBytes>=2*d.archiveBytes&&p.runtimeExpansionBytes>=d.expandedBytes
      &&p.nativeMigrationBytes>=0&&p.managedCompanionBytes>0,'full-runtime-online-projection-incomplete');
  }else need(!value.runtimeProjection,'full-unexpected-runtime-projection');
  const assessed=assessCapacity(value.capacity);need(assessed.fits&&assessed.lifecycle==='online'&&assessed.requiredFreeBytes===value.capacity.requiredFreeBytes,'full-measured-capacity-incomplete');
  return {state:'completed',evidence:{observation:record(context,storeReceipt,'full-online-capacity-'+sha256(encoded(value))+'.json',value)},recoveryEvidence,output:value};
}
export function verifyFullCompletion(value,values){
  const s=value?.unit,p=value?.completedProof?.proof;
  need(value?.format===1&&value.readOnlyObservation===true&&value.hostDataWritten===false&&value.sourceSqliteOpened===false
    &&value.unitName===values.executionUnit&&s?.LoadState==='loaded'&&s.Type==='oneshot'&&s.Restart==='no'&&s.UMask==='0077'
    &&s.RemainAfterExit==='yes'&&s.TimeoutStartUSec==='1h'&&s.ActiveState==='active'&&s.SubState==='exited'&&s.Result==='success'
    &&s.ExecMainStatus==='0'&&s.MainPID==='0'&&s.ControlPID==='0','full-rehearsal-terminal-profile-required');
  const proofRaw=Buffer.from(value.proofRawBase64??'','base64'),detailRaw=Buffer.from(value.evidenceRawBase64??'','base64');
  need(proofRaw.toString('base64')===value.proofRawBase64&&detailRaw.toString('base64')===value.evidenceRawBase64
    &&proofRaw.length<=1024**2&&detailRaw.length<=1024**2&&sha256(proofRaw)===value.completedProof.proofSha256
    &&sha256(detailRaw)===value.rehearsalEvidenceSha256&&isDeepStrictEqual(JSON.parse(proofRaw),p),'full-rehearsal-raw-proof-changed');
  const detail=JSON.parse(detailRaw);
  need(p?.format===1&&p.kind==='operator-maintenance-acceptance'&&p.outcome==='rehearsed'&&p.leaseId===values.leaseId
    &&p.candidateId===values.candidateId&&p.workspaceEpoch===values.workspaceEpoch&&p.evidenceSha256===sha256(detailRaw)
    &&['savedWorkVerified','accountsVerified','healthVerified','recoveryVerified'].every(n=>p[n]===true),'full-rehearsal-acceptance-incomplete');
  need(value.completedProof.reviewSha256===values.files['operator-review.json']&&value.completedProof.originalReturned===true
    &&value.completedProof.nativeLeaseReleaseSettled===true&&value.completedProof.automaticRehearsalPassed===true
    &&value.status?.lastPhase==='complete'&&value.operator?.id===values.leaseId&&value.operator.phase==='released'
    &&value.operator.releaseKind==='rehearsed'&&value.operator.proofSha256===sha256(proofRaw)&&value.socketStatus?.held===false
    &&isDeepStrictEqual(value.socketStatus.lease,value.operator)&&value.requestFailure===null&&isDeepStrictEqual(value.helperHashes,valueHelpers(values)),'full-rehearsal-original-return-required');
  need(detail.manualResumption!==true&&detail.automaticRehearsalPassed!==false&&detail.deliveryQualification!==false
    &&detail.reviewSha256===values.files['operator-review.json']&&detail.leaseId===values.leaseId&&detail.outcome==='rehearsed'
    &&detail.snapshotManifestSha256===value.completedProof.snapshotManifestSha256&&isDeepStrictEqual(detail.sourceRootIdentity,detail.returnedRootIdentity)
    &&isDeepStrictEqual(value.status.roles?.live,value.status.originalRootIdentity)&&value.status.roles?.original===null
    &&value.status.roles?.trial===null&&value.status.roles?.restore===null,'full-rehearsal-restoration-or-native-proof-changed');
  verifyReturnedStartups(value,values,detail);
  return {proofRaw,detailRaw};
}
function rehearsalValues(intent) {
  const {capacity} = intent.input;
  const executionId = fullHostIdentity(intent.key,'execute');
  return {...capacity.values,planUnit:capacity.values.unit,planLogSha256:capacity.plan.logSha256,
    executionId,executionUnit:'nova-current-rehearsal-'+executionId};
}

export function createFullRehearsalAdapter({transport,options,storeReceipt,run=runInstallTransport,clock=Date.now,monotonic,wait,beforeDispatch}){
  const bridge={transport,storeReceipt,run};const expected=({descriptor,prior})=>{
    const c=prior.capacity;need(prior.route?.route==='full'&&c?.kind==='nova-delivery-full-capacity'&&c.operationId===descriptor.operation.id,'full-maintained-plan-required');
    verifyFullPlan(c.plan,c.values);need(c.plan.planPassed===true,'full-maintained-plan-not-passed');
    if(isDeepStrictEqual(c.values.stageResult?.helperHashes,RETAINED_BINDINGS_STARTUP_HELPERS)){
      const profile=startupReturnProfile(c.facts),binding=prior.sign.startupQualification?.binding;
      need(profile && isDeepStrictEqual(profile,c.values.startupProfile)
        &&isDeepStrictEqual(binding?.helpers,RETAINED_BINDINGS_STARTUP_HELPERS)
        &&binding.prior.version===profile.version && binding.prior.candidateId===c.values.candidateId
        &&isDeepStrictEqual(startupQualificationMarker(binding),startupQualificationMarker(c.facts.review))
        &&c.review.sha256===c.values.files['operator-review.json'],'full-rehearsal-startup-source-changed');
    }
    return {format:1,capacity:c,signed:prior.sign,implementationSha256:fullHostImplementation()};
  };
  const validate=context=>need(isDeepStrictEqual(context.input,expected(context)),'full-rehearsal-input-changed');
  const advance=async context=>{
    const input=context.intent.input,c=input.capacity,v=rehearsalValues(context.intent);
    let dispatch=original(context,'full-rehearsal-dispatch.json');
    if(!dispatch){
      const checked=verifyFullPremaintenance(input,context.descriptor,clock());
      const staticRef=record(context,storeReceipt,'full-static-'+sha256(encoded(checked))+'.json',checked);
      const readiness={format:1,kind:'operator-rehearsal-dispatch-readiness',targetVersion:context.descriptor.operation.version,targetCandidateId:input.signed.candidateId,
        leaseId:v.leaseId,sourceCommit:v.sourceCommit,priorCandidateId:v.candidateId,workspaceEpoch:v.workspaceEpoch,planHostReceipts:c.plan.planHostReceipts,
        evidenceFiles:{package:input.signed.preparation,probes:input.signed.dependencies.qualification,static:staticRef,signing:input.signed.signedFeed},
        rootReview:{conclusion:'ready-for-automatic-rehearsal',reviewedAtMilliseconds:clock(),authority:'existing-owner-hosted-update-standing-authorization',
          reviewer:'qualified-automated-full-release-policy',kind:'automated-prerequisite-evaluation',humanReviewClaimed:false,policySha256:fullHostImplementation()}};
      for(const r of Object.values(readiness.evidenceFiles))readEvidenceFile(r);
      await beforeDispatchEffect(context, 'rehearsal');
      // A reservation can survive an interrupted client without a dispatch.
      // Run the final time check here, never while observing a held service.
      await beforeDispatch(context);
      verifyFullPremaintenance(input,context.descriptor,clock());
      need(clock()-readiness.rootReview.reviewedAtMilliseconds<=600000,'full-readiness-expired-before-dispatch');
      dispatch={format:1,valuesSha256:sha256(encoded(v)),readiness,readinessSha256:sha256(encoded(readiness)),executionId:v.executionId,unit:v.executionUnit};
      record(context,storeReceipt,'full-rehearsal-dispatch.json',dispatch);
      const launched=await invoke(context,bridge,'launch-execute-template-r2.py',{values:v,readiness:{READINESS:readiness,READINESS_SHA256:dispatch.readinessSha256}});
      if(launched.state==='uncertain')return outcome('uncertain','full-original-rehearsal-dispatch-unsettled',context,{diagnostic:launched.diagnostic});
      need(launched.launched===true&&launched.executionId===v.executionId&&launched.unit===v.executionUnit&&launched.leaseId===v.leaseId,'full-rehearsal-launch-identity-changed');record(context,storeReceipt,'full-rehearsal-launch.json',launched);
    }
    need(dispatch.valuesSha256===sha256(encoded(v))&&dispatch.executionId===v.executionId&&dispatch.unit===v.executionUnit
      &&dispatch.readinessSha256===sha256(encoded(dispatch.readiness)),'full-original-rehearsal-dispatch-changed');
    const status=await invoke(context,bridge,'observe-execute-template.py',{values:v});
    if(status.state==='uncertain')return outcome('uncertain','full-original-rehearsal-unsettled',context,{diagnostic:status.diagnostic});
    need(status.executionId===v.executionId&&status.unit===v.executionUnit&&status.leaseId===v.leaseId&&status.readOnlyObserver===true,'full-rehearsal-observation-identity-changed');
    if(!status.automaticRehearsalPassed){const terminal=status.unitState?.ActiveState==='failed';return outcome(terminal?'failed':'running',terminal?'full-original-rehearsal-failed':'full-original-rehearsal-running',context,{status});}
    const completed=await invoke(context,bridge,'collect-completion-template.py',{values:v});
    if(completed.state==='uncertain')return outcome('uncertain','full-original-completion-unavailable',context,{diagnostic:completed.diagnostic});
    const raw=verifyFullCompletion(completed,v);await hostObservationTime(context,storeReceipt,completed,{clock,monotonic,wait});
    const evidence={observation:record(context,storeReceipt,'full-rehearsal-completion.json',completed),review:c.review,
      proof:storeReceipt(context.journal,context.intent.key,'full-rehearsal-proof.json',raw.proofRaw)};
    const output={kind:'nova-delivery-full-rehearsal',operationId:context.descriptor.operation.id,leaseId:v.leaseId,executionId:v.executionId,unit:v.executionUnit,
      helperHashes:valueHelpers(v),values:v,evidence,completion:completed,originalReturned:true,savedReplyAccepted:false,browserAccepted:false};
    return outcome('completed','maintained-full-rehearsal-completed-and-restored',context,output,record(context,storeReceipt,'full-recovery-result.json',output));
  };
  return {input:async c=>expected(c),validate,execute:advance,observe:advance,verify:async(value,context)=>{
    if(value.state!=='completed')return;need(value.externalId===context.descriptor.operation.id&&isDeepStrictEqual(JSON.parse(readEvidenceFile(value.receipt)),value.output),'full-recovery-receipt-changed');
    const o=value.output,v=rehearsalValues(context.intent);
    need(o.operationId===context.descriptor.operation.id&&o.leaseId===v.leaseId
      &&o.executionId===v.executionId&&o.unit===v.executionUnit&&isDeepStrictEqual(o.helperHashes,valueHelpers(v))
      &&isDeepStrictEqual(o.values,v)&&isDeepStrictEqual(o.evidence.review,context.intent.input.capacity.review),
      'full-recovery-operation-changed');
    const raw=verifyFullCompletion(o.completion,o.values);need(readEvidenceFile(o.evidence.proof).equals(raw.proofRaw)
      &&isDeepStrictEqual(JSON.parse(readEvidenceFile(o.evidence.observation)),o.completion),'full-recovery-evidence-changed');readEvidenceFile(o.evidence.review);
  }};
}
