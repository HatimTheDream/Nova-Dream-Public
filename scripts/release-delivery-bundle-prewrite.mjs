/** A first local bundle write after the verified prior-build failure.
 * Neither a missing response nor an absent file is sufficient evidence. */
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve, isAbsolute, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual as same } from 'node:util';
import { z } from 'zod';
import { checkRetainedServicePair } from './release-delivery-startup-retained.mjs';
import { readEvidenceFile, sha256 } from './release-plan.mjs';

const need = (ok, message) => { if (!ok) throw Error(message); };
const canonical = v => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
const digest = v => sha256(canonical(v));
const read = r => JSON.parse(readEvidenceFile(r, {maximum: 2 * 1024 ** 2}));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const ref = z.object({path: z.string().max(4096).refine(isAbsolute), sha256: hash}).strict();
export const prewriteKind = 'nova-expired-bundle-prewrite-request';
export const prewriteBranch = 'operator/verified-bundle-prewrite';
export const childNames = Object.freeze(['dependency-stage','dependency-plan','dependency-intent','dependency-execute','dependency-retrieval','pair']);
export const prewritePhases = Object.freeze(['package', ...[...childNames, 'bundle'].map(n => 'package/' + n)]);
const originalCode = Object.freeze({
  "release-delivery-full.mjs": "ea25e945602d37557c6daa721ba06759467b41b8673f56f28bf3cf62f1e68df1",
  "release-delivery-startup-retained.mjs": "71f92705bc4ec32b4cf34a3b4b0b82730bc94e42e4839f2ade3b92ce22a054af",
  "release-delivery-dependencies.mjs": "57191a56547121560795b846e87f777f0852ab54a54c0f6ae5be6fafd17cece8",
  "release-delivery-full-host.mjs": "8680e4e1bd3f1c882dc99a17bfd348a14783b924c74418f1cca8dc2f99042650",
  "update-bundle.mjs": "a6bf2f8f8b8b6ef948959509e2edab4753e3c3733b0e45f859ed34f3b88142bc",
  "release-delivery-package.mjs": "d281872bd27e76358e32af85edada5ff0f24c86b1e635a157a0972a87e70ffcd",
  "release-deliver.mjs": "98318f501e62c63817222dbfd9e339302601c6ba5d847e3a5542bd8151c36242",
  "release-delivery-journal.mjs": "d3d1bbd305d4542b9e74479b9cb41394f614a675edecbc7257ddbd64444ffe69"
});
export const prewriteAdmission = z.object({plan: ref, review: ref, intent: ref}).strict();
const reservation = z.object({key: z.uuid(), inputSha256: hash, createdAtMs: z.number().int().nonnegative()}).strict();
export const prewriteScope = z.object({
  kind: z.literal('verified-prior-build-prewrite'), parent: reservation, bundle: reservation,
  children: z.array(reservation.extend({phase: z.string(), observationSha256: hash})).length(6),
  pairSha256: hash, observedCount: z.number().int().positive(), observationsSha256: hash,
  directory: z.string().refine(isAbsolute), operatorCodeSha256: hash
}).strict();
export const expectedBundle = z.object({bytes:z.number().int().positive().max(128*1024**2),sha256:hash,runnerSha256:hash}).strict();
export const prewriteStorage = z.object({format:z.literal(1),kind:z.literal('nova-bundle-prewrite-storage-admission'),
  operationId:z.uuid(),grantSha256:hash,dispatch:ref,session:ref,launcher:ref,verifiedAtMs:z.number().int().nonnegative()}).strict();
export const prewriteClaim = z.object({format:z.literal(1),kind:z.literal('nova-bundle-first-write'),
  operationId:z.uuid(),grantSha256:hash,storageSha256:hash,parentKey:z.uuid(),bundleKey:z.uuid(),
  scopeSha256:hash,expected:expectedBundle,claimedAtMs:z.number().int().nonnegative(),writeBeforeMs:z.number().int().positive(),automaticRetry:z.literal(false)}).strict();

function identity(row) {
  return reservation.parse({key:row.key,inputSha256:row.inputSha256,createdAtMs:row.createdAtMs});
}
function absent(path) {
  try { lstatSync(path); } catch (e) { if(e.code==='ENOENT') return; throw e; }
  throw Error('bundle-prewrite-output-present');
}
export function requireEmptyDestination(directory,key) {
  z.uuid().parse(key);
  need(isAbsolute(directory) && realpathSync(directory)===directory, 'bundle-prewrite-journal-redirected');
  const path=join(directory,'delivery-full-'+key+'.json');
  absent(path);absent(path+'.metadata.json');
  const found=readdirSync(directory).filter(n=>/^(delivery-package-|delivery-signature-|delivery-full-|dependency-)/i.test(n));
  need(same(found,['dependency-'+key]),'bundle-prewrite-other-output');
  const dependency=join(directory,found[0]);
  need(lstatSync(dependency).isDirectory() && realpathSync(dependency)===dependency,'bundle-prewrite-dependency-redirected');
}
export function verifyDefectiveProducer(original, descriptor, pair, host) {
  // Identical in both shipped source trees. The caller authenticates every
  // source-graph entry against this descriptor and the paired Git blobs.
  need(descriptor.adapterIdentity==='8ac728006ba21bf1d8ccc889984895f4c084f535f29c814c1daf17ee4bcbbd5f','bundle-prewrite-unrecognized-operator');
  const hashes=new Map(original.map(row=>[row.name,row.sha256]));
  need(Object.entries(originalCode).every(([name,h])=>hashes.get(name)===h),'bundle-prewrite-producer-not-affected');
  const op=descriptor.operation,targets=pair.startupQualification?.binding?.targets;
  need(op.version==='2.42.1' && op.buildVersion==='1.0.481' && host?.priorVersion==='2.36.5' && host.priorBuildVersion==='1.0.446'
    && op.agentVersion==='2026.9.8' && op.priorAgentVersion===op.agentVersion && !pair.runtime
    && pair.release.compatibility.fromNovaVersion===host.priorVersion
    && pair.release.compatibility.fromSchemaVersion===60 && pair.release.compatibility.toSchemaVersion===60
    && same(Object.keys(targets??{}).sort(),['private','public'])
    && Object.values(targets).every(t=>t.version===op.version && t.buildVersion===op.buildVersion),
    'bundle-prewrite-wrong-transition');
  // The pinned old consumer could not reach packageUpdateBundle. It constructed this
  // three-field object before the unconditional priorBuild comparison in the pinned validator.
  const old={version:host.priorVersion,schemaVersion:pair.release.compatibility.fromSchemaVersion,apiVersion:1};
  checkRetainedServicePair({...old,buildVersion:host.priorBuildVersion},targets);
  try { checkRetainedServicePair(old,targets); } catch (error) {
    if(error.message==='retained-service-version-or-build-changed')return;
    throw error;
  }
  throw Error('bundle-prewrite-cause-not-proven');
}

function originalObservations(journal,id,parent,bundle,limit) {
  const query="SELECT id,phase,at_ms,observation_hash,observation_json FROM delivery_observations WHERE operation_id=? AND phase IN ('package','package/bundle') ORDER BY id LIMIT ?";
  const rows=journal.db.prepare(query).all(id,limit);
  let began=false, seen=false;
  const result=rows.map(r=>{
    need(sha256(r.observation_json)===r.observation_hash,'bundle-prewrite-observation-digest');
    const value=JSON.parse(r.observation_json), child=r.phase==='package/bundle';
    need(value.key===(child?bundle.key:parent.key) && value.externalId===(child?null:parent.key)
      && value.state==='uncertain' && value.reason==='dependency-response-unavailable'
      && value.output===null && value.receipt===null && r.at_ms>=bundle.createdAtMs,'bundle-prewrite-other-outcome');
    if(child)began=true;
    else { need(began,'bundle-prewrite-missing-child'); seen=true; }
    return [r.id,r.phase,r.at_ms,r.observation_hash];
  });
  need(seen && rows.length<10000,'bundle-prewrite-history-limit');
  return result;
}
export function prewriteSnapshot(journal,id,original,previous=null) {
  const d=journal.loadDelivery(id).descriptor;
  const parent=journal.deliveryPhase(id,'package'),bundle=journal.deliveryPhase(id,'package/bundle');
  need(parent && bundle && parent.input.route.route==='full' && parent.key!==bundle.key,'bundle-prewrite-missing-reservation');
  const children=childNames.map(name=>{
    const phase='package/'+name, row=journal.deliveryPhase(id,phase);
    need(row?.state==='completed' && row.validation?.state!=='failed' && row.current.key===row.key && row.current.externalId===row.key
      && row.input.parentKey===parent.key && row.input.parentInputSha256===parent.inputSha256 && row.current.receipt,
      'bundle-prewrite-child-not-complete');
    readEvidenceFile(row.current.receipt);
    return {...identity(row),phase,observationSha256:digest(row.current)};
  });
  const pair=journal.deliveryPhase(id,'package/pair').current.output;
  need(bundle.input.parentKey===parent.key && bundle.input.parentInputSha256===parent.inputSha256
    && pair.key===parent.key && pair.operationId===id && same(bundle.input.payload,{pair})
    && pair.directory===join(journal.directory,'dependency-'+parent.key,'pair')
    && realpathSync(pair.directory)===pair.directory && pair.priorCandidateId===d.operation.priorCandidateId
    && pair.candidateId===parent.input.route.targetCandidateId && pair.publicCandidateId===parent.input.route.publicCandidateId,
    'bundle-prewrite-pair-substitution');
  verifyDefectiveProducer(original,d,pair,parent.input.options.host);
  const observations=originalObservations(journal,id,parent,bundle,previous?.observedCount??10000);
  const snapshot=prewriteScope.parse({kind:'verified-prior-build-prewrite',parent:identity(parent),bundle:identity(bundle),children,
    pairSha256:digest(pair),observedCount:observations.length,observationsSha256:digest(observations),
    directory:journal.directory,operatorCodeSha256:digest(originalCode)});
  if(previous)need(same(snapshot,previous),'bundle-prewrite-reservations-changed');
  else {
    need(parent.state==='uncertain' && bundle.state==='uncertain' && parent.externalId===parent.key && bundle.externalId===null
      && !parent.validation && !bundle.validation,'bundle-prewrite-invalid-original');
    requireEmptyDestination(journal.directory,parent.key);
  }
  return snapshot;
}

// Only the exact read-only plan may be approved. A changing checkpoint must
// not hide a change to the producer, input, branch or original reservations.
export function verifyPrewritePlan(request, snapshot, expected, at, graphIdentity) {
  const {admission,...seed}=request;
  const plan=read(admission.plan),review=read(admission.review),intent=read(admission.intent);
  need(plan.format===1 && plan.kind==='nova-bundle-prewrite-plan' && plan.readOnly===true && plan.hostEffects===false
    && plan.journalWrites===false && same(plan.request,seed) && same(plan.scope,snapshot.bundlePrewrite)
    && plan.descriptorSha256===snapshot.descriptorSha256 && plan.targetIdentity===snapshot.targetIdentity
    && same(plan.prerequisites,snapshot.prerequisites) && same(plan.ownerPids,snapshot.ownerPids)
    && plan.operatorIdentity===graphIdentity && same(expectedBundle.parse(plan.expected),expected)
    && Number.isSafeInteger(plan.at) && at>=plan.at && at-plan.at<=900000,'bundle-prewrite-plan-changed-or-expired');
  need(review.independentReview===true && review.status==='passed' && typeof review.reviewer==='string' && review.reviewer.trim()
    && review.operationId===request.operationId && same(review.plan,admission.plan) && review.singleUse===true
    && Number.isSafeInteger(review.reviewedAtMs) && review.reviewedAtMs>=plan.at && review.reviewedAtMs<=at,
    'bundle-prewrite-plan-not-reviewed');
  need(intent.kind==='nova-bundle-prewrite-intent' && intent.operationId===request.operationId && same(intent.plan,admission.plan)
    && same(intent.review,admission.review) && intent.parentKey===plan.scope.parent.key && intent.bundleKey===plan.scope.bundle.key
    && intent.automaticRetry===false && Number.isSafeInteger(intent.at) && intent.at>=review.reviewedAtMs
    && at>=intent.at && at<intent.expiresAtMs && intent.expiresAtMs===intent.at+600000,'bundle-prewrite-intent-invalid');
}
// The reviewed private runner captures the two immutable Windows identities
// before launching a child. A saved session by itself is not a live permit.
export function verifyPrewriteLauncher(launcherRef,sessionRef) {
  const session=read(sessionRef),launcher=read(launcherRef),request=read(session.request),config=read(session.config);
  const root=resolve(session.request.path,'..');
  need(/^waiting-launcher-[a-f0-9-]{36}\.json$/.test(relative(root,launcherRef.path))
    && launcher.format===1 && launcher.kind==='verified-waiting-release-launcher' && launcher.dispatchAuthority===false
    && launcher.mode==='resume' && session.mode==='resume' && launcher.operationId===session.operationId
    && same(launcher.config,session.config) && same(launcher.runner,config.runner) && same(launcher.entry,session.operatorContinuation.operatorEntry)
    && same(launcher.start,request.releaseInput) && same(launcher.budget,request.storageBudget) && same(launcher.node,request.node)
    && launcher.worker.parentPid===launcher.owner.pid && launcher.worker.executable===config.python.path
    && launcher.owner.executable===request.node.path,'bundle-prewrite-launcher-mismatch');
  for(const p of [launcher.owner,launcher.worker])need(Number.isSafeInteger(p.pid)&&p.pid>0
    && hash.safeParse(p.commandLineSha256).success && /^\/Date\([0-9]+\)\/$/.test(p.created)
    && Number(p.created.slice(6,-2))<=session.issuedAtMilliseconds,'bundle-prewrite-launcher-identity-invalid');
  return {launcher,session};
}
export function requirePrewriteOwner(launcherRef,sessionRef) {
  const {launcher,session}=verifyPrewriteLauncher(launcherRef,sessionRef);
  need(process.platform==='win32' && process.ppid===launcher.worker.pid,'bundle-prewrite-live-runner-required');
  const dir=resolve(session.observationIntent.path,'..');
  absent(join(dir,'exit.json'));absent(join(dir,'default-child-result.json'));
  requireLiveRunnerPair(launcher);
}

// Both guarded consumers operate under the original verified Windows waiter.
// Only numeric process IDs can reach the fixed inspection command.
export function requireLiveRunnerPair(launcher) {
  need(process.platform==='win32'&&process.ppid===launcher.worker.pid&&launcher.worker.parentPid===launcher.owner.pid
    &&[launcher.owner,launcher.worker].every(p=>Number.isSafeInteger(p.pid)&&p.pid>0
      &&hash.safeParse(p.commandLineSha256).success),'reviewed-live-runner-required');
  const script="$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';$h=[Security.Cryptography.SHA256]::Create();"+
    "$rows=foreach($p in Get-CimInstance -ClassName Win32_Process -Filter 'ProcessId="+launcher.worker.pid+" OR ProcessId="+launcher.owner.pid+"'){"+
    "@{pid=[int]$p.ProcessId;parentPid=[int]$p.ParentProcessId;created=$p.CreationDate;executable=$p.ExecutablePath;"+
    "commandLineSha256=[BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($p.CommandLine))).Replace('-','').ToLowerInvariant()}};"+
    "ConvertTo-Json -InputObject @($rows) -Compress";
  const bytes=execFileSync(join(process.env.SystemRoot??'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
  const identities=JSON.parse(bytes);
  need(Array.isArray(identities)&&identities.length===2
    && [launcher.owner,launcher.worker].every(p=>identities.some(q=>same(p,{...q,executable:realpathSync(q.executable)}))),'bundle-prewrite-live-runner-changed');
}

function writeBefore(proof,storage) {
  const session=read(storage.admission.session),dispatch=read(storage.admission.dispatch),intent=read(proof.admission.intent);
  const limits=[proof.expiresAtMs,intent.expiresAtMs,session.issuedAtMilliseconds+300001,dispatch.storageResult.observationExpiresAtMilliseconds+1];
  need(limits.every(Number.isSafeInteger),'bundle-prewrite-invalid-window');
  return Math.min(...limits);
}
export function verifyRecordedClaim(id,grant,storage,raw) {
  const claim=prewriteClaim.parse(raw),p=grant.proof,scope=p.bundlePrewrite;
  need(scope && claim.operationId===id && claim.grantSha256===grant.sha256 && claim.storageSha256===storage?.sha256
    && claim.parentKey===scope.parent.key && claim.bundleKey===scope.bundle.key && claim.scopeSha256===digest(scope)
    && same(claim.expected,p.expectedBundle) && claim.claimedAtMs>=storage.admission.verifiedAtMs && claim.writeBeforeMs===writeBefore(p,storage)
    && claim.claimedAtMs<claim.writeBeforeMs,
    'bundle-prewrite-claim-changed');
  return claim;
}
export function verifyPrewriteOutput(claim,output,directory) {
  const bundle=join(directory,'delivery-full-'+claim.parentKey+'.json');
  need(output?.bundle?.path===bundle && output.bundle.sha256===claim.expected.sha256
    && output.bundleMetadata?.path===bundle+'.metadata.json' && same(read(output.bundleMetadata),claim.expected),
    'bundle-prewrite-output-mismatch');
  readEvidenceFile(output.bundle,{maximum:128*1024**2});
}
export function verifyPrewriteAuthorization(journal, id, grant, storage, at) {
  const p=grant.proof;
  need(p.bundlePrewrite && p.operationId===id && storage?.admission.operationId===id
    && storage.admission.grantSha256===grant.sha256 && storage.admission.verifiedAtMs>=p.issuedAtMs
    && at>=storage.admission.verifiedAtMs && at<p.expiresAtMs,'bundle-prewrite-admission-required');
  const session=read(storage.admission.session),request=read(p.request),writeBeforeMs=writeBefore(p,storage);
  need(at>=session.issuedAtMilliseconds && at<writeBeforeMs,'bundle-prewrite-first-write-expired');
  need(session.operationId===id && same(session.request,request.owner.request)
    && session.operatorContinuation.grantSha256===grant.sha256 && session.mode==='resume'
    && same(session.continuationDispatch,storage.admission.dispatch),'bundle-prewrite-admission-drift');
  const parent=journal.deliveryPhase(id,'package'),bundle=journal.deliveryPhase(id,'package/bundle');
  const scope=p.bundlePrewrite;
  need(parent.state==='uncertain' && bundle.state==='uncertain' && !parent.validation && !bundle.validation
    && same(identity(parent),scope.parent) && same(identity(bundle),scope.bundle),'bundle-prewrite-intent-changed');
  const observations=originalObservations(journal,id,parent,bundle,10000);
  need(observations.length===scope.observedCount && digest(observations)===scope.observationsSha256,'bundle-prewrite-later-observation');
  requireEmptyDestination(journal.directory,parent.key);
  return prewriteClaim.parse({format:1,kind:'nova-bundle-first-write',operationId:id,grantSha256:grant.sha256,storageSha256:storage.sha256,
    parentKey:parent.key,bundleKey:bundle.key,scopeSha256:digest(scope),expected:p.expectedBundle,claimedAtMs:at,writeBeforeMs,automaticRetry:false});
}
