/** Data-only delivery initialization around the existing producers and journal.
 * A caller's stable operation ID owns immutable configuration and any resume.
 * This module never signs, contacts the host, installs or publishes source. */
import {constants,openSync,writeFileSync,fsyncSync,closeSync,existsSync,readFileSync} from 'node:fs';
import {dirname,join,resolve,isAbsolute,posix,relative} from 'node:path';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {z} from 'zod';
import {readEvidenceFile,readReleaseInputFile,releaseTimelineSchema,assessTimeline,sha256} from './release-plan.mjs';
import {validateJournalDirectory} from './release-coordinate.mjs';
import {deliveryDescriptorSchema} from './release-delivery-journal.mjs';
import {deliveryTargetSchema,deliveryAdapterIdentity,deliveryAdapterSourceFiles,deliveryTargetIdentity,validateSourceTools,fixedCommand} from './release-delivery-adapters.mjs';
import {verifyCandidate} from './candidate.mjs';
import {compareDeliverySources, readBothEditions} from './release-source-comparison.mjs';
import {verifyRetainedCandidate} from './release-delivery-package.mjs';
import {frontendRegular,validateFrontendManifest} from './frontend-contract.mjs';
import {loadSelectedFeedContract} from './release-delivery-full.mjs';
import {materializeRetainedFeedDependencies,retainedAcceptedFeedDependencies,retainedAcceptedPairReference} from './release-retained-feed-dependencies.mjs';
import {verifyInstalledIdentity} from './release-delivery-installed-identity.mjs';
import {validateInstalledIdentityRequest} from './release-delivery-assistant-full.mjs';
import {assistantAcceptanceInput,verifySavedAssistantReply} from './release-delivery-assistant.mjs';
import {sessionWindow,sessionTimes} from './release-first-session-policy.mjs';
import {existingAssistantReplySchema,existingReplyOriginal,verifyExistingReplyAcceptance,existingReplyCoverage,EXISTING_REPLY_MODE} from './release-delivery-existing-reply.mjs';
import {nextBrowserOptions} from './release-delivery-browser-qualification.mjs';
import {fullRemoteWindowMs, normalRemoteLimitMs} from './release-delivery-browser-primitives.mjs';
import {verifyBrowserAcceptance} from './release-delivery-browser.mjs';
import {DEADLINE_SCOPE} from './release-browser-history.mjs';
import {verifyAcceptedDeadlineProfile} from './release-delivery-postinstall-browser.mjs';
import { postinstallCoverageSchema, postinstallCoverage, currentPostinstallRecovery, verifyScopedBrowserAcceptance, verifyPostinstallAuthority } from './release-delivery-postinstall-recovery.mjs';
import {verifyFirstSession} from './release-first-session-owner.mjs';
import {verifyRuntimeQualificationReference} from './release-delivery-runtime-retained.mjs';
import {acceptedDependencyBasis, correctionForPhase} from './release-delivery-dependency-correction.mjs';
import {FULL_HELPERS,priorFailedInstallationAuthority} from './release-delivery-full-host.mjs';
import {pairedFullPublicationReceipt} from './release-delivery-full-publication.mjs';
import {predecessorRecoverySchema,verifyRecoveryPredecessor} from './release-delivery-capability-disposition.mjs';

const hash=z.string().regex(/^[a-f0-9]{64}$/),commit=z.string().regex(/^[a-f0-9]{40}$/);
const path=z.string().min(1).max(4096).refine(v=>isAbsolute(v)&&!v.includes('\0'));
const ref=z.object({path,sha256:hash}).strict();
const source=z.object({root:path,repository:z.string(),branch:z.literal('main')}).strict();
export const deliveryStartInputSchema=z.object({format:z.literal(1),operationId:z.uuid(),profile:ref,
 interfaceOnly:z.literal(true).optional(),preparedArtifacts:ref.optional(),sourceCommits:z.object({private:commit,public:commit}).strict(),outputRoot:path,timeline:releaseTimelineSchema,
 predecessorRecovery:predecessorRecoverySchema.optional(),existingAssistantReply:existingAssistantReplySchema.optional(),observationBudgetMs:z.number().int().min(60000).max(86400000)}).strict()
 .refine(v => !v.interfaceOnly || !v.existingAssistantReply, 'Interface-only delivery requires a new Assistant reply.');
// Prior-only evidence. The active recovery request schema is deliberately unchanged.
const priorScope=z.union([postinstallCoverageSchema.shape.acceptanceScope,z.literal(DEADLINE_SCOPE)]);
const priorCoverageSchema=z.union([postinstallCoverageSchema,z.object({
 acceptanceScope:z.literal(DEADLINE_SCOPE),originalTransitionCoverage:z.literal('unverified'),
 transitionCoverageGaps:postinstallCoverageSchema.shape.transitionCoverageGaps,
 mailActivityPolicy:z.literal('blocked'),mailFunctionalityCoverage:z.literal('unverified'),
}).strict()]);
export const deliveryProfileSchema=z.object({format:z.literal(1),target:ref,targetIdentity:hash,
 sources:z.object({private:source,public:source}).strict(),
 accepted:z.object({identity:ref,result:ref,pair:ref,bundle:ref,feedDependencies:z.object({archive:ref,metadata:ref}).strict().optional()}).strict(),
 qualificationEvidence:z.array(ref).max(32).default([]),
  operatorProvenance:ref.optional(),
 previousDelivery:z.object({operationId:z.uuid(),descriptorSha256:hash,assistantReceipt:ref,publicationReceipt:ref,
  sourceCandidates:z.object({private:ref,public:ref}).strict(),assistantAcceptanceMode:z.literal(EXISTING_REPLY_MODE).optional(),nativeRunActivityCoverage:z.literal('unverified-retained-history').optional(),browserAccepted:z.boolean(),browserInput:ref.optional(),browserReceipt:ref.optional(),
  twoPriorPages:z.literal('unverified-live').optional(),acceptanceScope:priorScope.optional(),originalTransitionCoverage:postinstallCoverageSchema.shape.originalTransitionCoverage.optional(),transitionCoverageGaps:postinstallCoverageSchema.shape.transitionCoverageGaps.optional(),mailActivityPolicy:postinstallCoverageSchema.shape.mailActivityPolicy,mailFunctionalityCoverage:postinstallCoverageSchema.shape.mailFunctionalityCoverage}).strict()
  .refine(value=>value.nativeRunActivityCoverage===undefined||value.assistantAcceptanceMode===EXISTING_REPLY_MODE,'Retained history activity coverage requires existing reply mode.')
  .refine(value=>value.acceptanceScope ? value.browserAccepted&&priorCoverageSchema.safeParse({acceptanceScope:value.acceptanceScope,originalTransitionCoverage:value.originalTransitionCoverage,transitionCoverageGaps:value.transitionCoverageGaps,...(value.mailActivityPolicy===undefined?{}:{mailActivityPolicy:value.mailActivityPolicy}),...(value.mailFunctionalityCoverage===undefined?{}:{mailFunctionalityCoverage:value.mailFunctionalityCoverage})}).success : value.originalTransitionCoverage===undefined&&value.transitionCoverageGaps===undefined&&value.mailFunctionalityCoverage===undefined&&value.mailActivityPolicy===undefined,'Explicit browser recovery coverage required.')
  .refine(value=>value.browserAccepted ? Boolean(value.browserInput&&value.browserReceipt) : !value.browserInput&&!value.browserReceipt,
    'Accepted browser evidence must be complete and separate from saved Assistant evidence.').optional()}).strict();
const need=(v,r)=>{if(!v)throw Error(r);};
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const encoded=v=>Buffer.from(canonical(v)+'\n');
const json=(r,maximum=2*1024**2)=>JSON.parse(readEvidenceFile(ref.parse(r),{maximum}));
const reference=(path,raw=frontendRegular(path,128*1024**2))=>({path:resolve(path),sha256:sha256(raw)});
const normalizedRef=r=>({path:resolve(r.path),sha256:r.sha256});
const fullRepository='HatimTheDream/Nova-Dream',publicRepository='HatimTheDream/Nova-Dream-Public';
const gitBlob=raw=>createHash('sha1').update(Buffer.from(`blob ${raw.length}\0`)).update(raw).digest('hex');

/** Equal existing bytes reconcile a lost response; partial/conflicting bytes
 * refuse. No file is overwritten and no unknown external effect is retried. */
function exactFile(path,raw){
 need(raw.length<=2*1024**2,'initialization-record-too-large');
 const r=reference(path,raw);
 if(existsSync(path)){readEvidenceFile(r,{maximum:2*1024**2});return r;}
 let fd;try{fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);}
 catch(error){if(error.code==='EEXIST'){readEvidenceFile(r,{maximum:2*1024**2});return r;}throw error;}
 try{writeFileSync(fd,raw);fsyncSync(fd);}finally{closeSync(fd);}return r;
}
function nextSequence(n){need(Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER,'predecessor-sequence-invalid');return n+1;}
function newerVersion(next,prior){const parse=v=>/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v)?v.split('.').map(Number):null;const a=parse(next),b=parse(prior);return a&&b&&a.some((n,i)=>n>b[i]&&a.slice(0,i).every((x,j)=>x===b[j]));}
function signature(raw,signature,key){need(signature.length===64&&key.asymmetricKeyType==='ed25519'&&verify(null,raw,key,signature),'predecessor-signature-invalid');}

function validateAcceptedBase(profile,target,{candidate=verifyCandidate}={}){
 const bases={};need(target.bases,'accepted-candidates-required');
 for(const side of ['private','public']){
  const base=target.bases[side];need(base.manifest.path===join(base.directory,'dist','candidate.json'),'accepted-manifest-path-changed');
  readEvidenceFile(base.manifest);bases[side]=candidate(base.directory);need(bases[side].id===base.candidateId,'accepted-candidate-changed');
 }
 const identity=json(profile.accepted.identity),request=validateInstalledIdentityRequest(identity.request,{allowLegacyProfile:true});
 verifyInstalledIdentity(identity,request,{allowLegacyProfile:true});const operation=request.operation;
 need(operation.candidateId===bases.private.id&&operation.version===bases.private.manifest.version&&operation.buildVersion===bases.private.manifest.buildVersion,'accepted-service-base-changed');
 need(bases.public.manifest.version===operation.version&&bases.public.manifest.buildVersion===operation.buildVersion,'accepted-public-base-changed');
 const resultRaw=readEvidenceFile(profile.accepted.result,{maximum:4096}),result=JSON.parse(resultRaw);
 need(profile.accepted.result.sha256===identity.installationProof.installerResult?.sha256
  &&identity.installationProof.installerResult.path===`/var/lib/nova-update/staging/${operation.bundleSha256}/attempts/${request.jobId}/result.json`
  &&same(result,{format:1,jobId:request.jobId,candidateId:operation.candidateId,priorCandidateId:operation.priorCandidateId,outcome:'completed',savedWorkVerified:true,accountsVerified:true,recoveryVerified:true,healthVerified:true}),'accepted-original-result-changed');
 const pair=json(profile.accepted.pair),bundle=json(profile.accepted.bundle,128*1024**2);
 need(profile.accepted.bundle.sha256===operation.bundleSha256&&pair.candidateId===operation.candidateId&&pair.priorCandidateId===operation.priorCandidateId
  &&profile.accepted.pair.sha256===identity.installationProof.reviewedPairSha256&&bundle.format===1&&Array.isArray(bundle.files),'accepted-pair-bundle-changed');
 const names=new Set();for(const entry of bundle.files){need(!names.has(entry.name),'accepted-bundle-duplicate-member');names.add(entry.name);const raw=Buffer.from(entry.data,'base64');need(raw.toString('base64')===entry.data&&sha256(raw)===entry.sha256,'accepted-bundle-member-corrupt');
  if(entry.name==='reviewed-pair.json')need(entry.sha256===profile.accepted.pair.sha256,'accepted-pair-member-changed');
  if(entry.name==='app.tgz')need(entry.sha256===pair.archiveSha256&&raw.length===pair.archiveBytes,'accepted-application-member-changed');
 }
 need(names.has('reviewed-pair.json')&&names.has('app.tgz'),'accepted-pair-members-missing');
 need(target.assistantHost&&same(target.assistantHost,request.runtime),'accepted-runtime-target-changed');
 if(target.full?.host)need(same(target.full.host.hostConfiguration,request.runtime.hostConfig),'accepted-host-configuration-changed');
 for(const r of profile.qualificationEvidence)readEvidenceFile(r,{maximum:2*1024**2});
 return {bases,identity,operation,pair};
}

export function validateAcceptedProfile(profile,target,options){
 const accepted=validateAcceptedBase(profile,target,options);
 const {identity,operation}=accepted;
 if(profile.previousDelivery)for(const r of [profile.previousDelivery.assistantReceipt,profile.previousDelivery.publicationReceipt,...Object.values(profile.previousDelivery.sourceCandidates)])readEvidenceFile(r,{maximum:2*1024**2});
 if(profile.previousDelivery){
  const assistant=json(profile.previousDelivery.assistantReceipt),coverage=existingReplyCoverage(assistant);
  need(same(profile.previousDelivery.assistantAcceptanceMode,coverage.assistantAcceptanceMode)&&same(profile.previousDelivery.nativeRunActivityCoverage,coverage.nativeRunActivityCoverage),'accepted-assistant-mode-changed');
  if(coverage.assistantAcceptanceMode){need(assistant.deliveryOperationId===profile.previousDelivery.operationId&&same(assistant.observationInput.installedHealth,identity.health),'accepted-existing-reply-installation-changed');verifyExistingReplyAcceptance(assistant,assistant.observationInput);}
 }
 if(profile.previousDelivery?.browserAccepted){
  const prior=profile.previousDelivery,input=json(prior.browserInput),output=json(prior.browserReceipt);
  need(input.operationId===prior.operationId&&same(input.assistant,json(prior.assistantReceipt)),'accepted-browser-original-delivery-changed');
  need(prior.twoPriorPages===output.windowCoverage?.twoPriorPages,'accepted-browser-prior-page-coverage-changed');
  if(prior.acceptanceScope===DEADLINE_SCOPE)verifyAcceptedDeadlineProfile(profile,operation,output,input);
  else if(prior.acceptanceScope){need(same(postinstallCoverage(output),postinstallCoverage(prior)),'accepted-browser-recovery-scope-changed');verifyScopedBrowserAcceptance(output,input);}
  else {
   need(output.acceptanceScope===undefined,'accepted-unqualified-browser-scope-refused');
   verifyBrowserAcceptance(output,input,{acceptedPredecessorId:prior.operationId});
  }
 }
 return accepted;
}

// The preview reads Git objects only. It never runs a candidate, creates a
// journal, signs a release or replaces the compiled compatibility decision.
async function compareSources(sources, target, accepted, command) {
 const { git, gitExecPath } = target.sourceTools;
 return compareDeliverySources({ sources, bases: accepted.bases,
   gitFor: side => (args, options) => command(git.path, ['-C', sources[side].root, ...args], { gitExecPath, ...options }) });
}

function previousFrontend(signing, key) {
 if (signing.previousManifest === 'initial') return null;
 const raw = readEvidenceFile(signing.previousManifest, {maximum:128*1024});
 signature(raw, readEvidenceFile(signing.previousSignature, {maximum:64}), key);
 return validateFrontendManifest(JSON.parse(raw), {admission:false});
}

export async function previewDelivery(profilePath, commits) {
 const profile = deliveryProfileSchema.parse(JSON.parse(readReleaseInputFile(resolve(profilePath))));
 const target = deliveryTargetSchema.parse(json(profile.target, 256 * 1024));
 need(deliveryTargetIdentity({ target: profile.target }) === profile.targetIdentity, 'configured-target-identity-changed');
 const accepted = validateAcceptedProfile(profile, target);
 validateSourceTools(target.sourceTools);
 const sources = await readBothEditions(async side => {
   const source = profile.sources[side], repository = side === 'private' ? fullRepository : publicRepository;
   const remote = await fixedCommand(target.sourceTools.git.path, ['-C', source.root, 'remote', 'get-url', '--push', 'origin'],
     { gitExecPath: target.sourceTools.gitExecPath });
   need(source.repository === repository && [`https://github.com/${repository}.git`, `https://github.com/${repository}`,
     `git@github.com:${repository}.git`].includes(remote.trim()), 'source-remote-mismatch');
   return { ...source, commit: commit.parse(commits[side]) };
 });
 const comparison = await compareSources(sources, target, accepted, fixedCommand);
 const previous = target.frontend && target.signing
   ? previousFrontend(target.signing, createPublicKey(readEvidenceFile(target.signing.publicKey, {maximum:16384}))) : null;
 const { version, buildVersion } = comparison.editions.private;
 const newVersion = Boolean(newerVersion(version, accepted.operation.version)
   && newerVersion(buildVersion, accepted.operation.buildVersion)
   && (!previous || (newerVersion(version, previous.frontendVersion) && newerVersion(buildVersion, previous.frontendBuildVersion))));
 return { ...comparison, installedVersion: accepted.operation.version, newVersion,
   status: newVersion ? comparison.recommendation : 'version-required',
   priorSelectorBlocked: accepted.identity.health?.frontend?.blocked === true };
}

/** Exact committed package and adapter blobs. Git calls are read-only. The
 * production graph is compared as raw Git bytes, not normalized working text. */
export async function qualifyDeliverySources(input,profile,target,accepted,{command=fixedCommand,tools=validateSourceTools,adapterFiles=deliveryAdapterSourceFiles,readAdapter=name=>readFileSync(new URL(name,import.meta.url))}={}){
 need(target.sourceTools&&target.artifactTools,'configured-source-tools-required');tools(target.sourceTools);
 for(const value of Object.values(target.artifactTools))if(value?.path)readEvidenceFile(value,{maximum:128*1024**2});
 const names=adapterFiles();
 need(names.length>0&&new Set(names).size===names.length,'adapter-source-list-invalid');
 // Two disjoint histories. Neither check publishes, signs or writes a journal.
 const checked = await readBothEditions(async side => {
  const configured=profile.sources[side],repository=side==='private'?fullRepository:publicRepository,prefix=side==='private'?'edition3/':'';
  need(configured.repository===repository,'canonical-independent-repository-required');
  const baseCommit=accepted.bases[side].manifest.frontendCompatibility?.sourceRevision;commit.parse(baseCommit);
  const value={...configured,commit:input.sourceCommits[side],baseCommit};
  const git=args=>command(target.sourceTools.git.path,['-C',value.root,...args],{gitExecPath:target.sourceTools.gitExecPath});
  need((await git(['rev-parse','--show-object-format'])).trim()==='sha1','unsupported-source-object-format');
  need((await git(['rev-parse','--verify',value.commit+'^{commit}'])).trim()===value.commit,'exact-committed-source-required');
  // Publication needs this exact checkout on main. Refuse before preparing
  // dependencies or opening the old-document browser; publication rechecks it.
  need((await git(['branch','--show-current'])).trim()===value.branch,'configured-source-branch-changed');
  need((await git(['rev-parse','HEAD'])).trim()===value.commit,'configured-source-head-changed');
  need((await git(['status','--porcelain','--untracked-files=no'])).trim()==='','configured-source-index-not-clean');
  await git(['merge-base','--is-ancestor',baseCommit,value.commit]);
  need([`https://github.com/${repository}.git`,`https://github.com/${repository}`,`git@github.com:${repository}.git`].includes((await git(['remote','get-url','--push','origin'])).trim()),'configured-source-remote-changed');
  const expected=new Map(names.map(name=>[posix.normalize(prefix+'scripts/'+name),gitBlob(readAdapter(name))]));
  const rows=(await git(['ls-tree','-r','--format=%(objectname)%x09%(path)',value.commit,'--',...expected.keys()])).trim().split(/\r?\n/).filter(Boolean).map(row=>row.split('\t'));
  need(rows.length===expected.size&&rows.every(([oid,name])=>expected.get(name)===oid)&&new Set(rows.map(x=>x[1])).size===rows.length,'committed-adapter-identity-changed');
  const pkg=JSON.parse(await git(['show',`${value.commit}:${prefix}package.json`]));
  const lock=JSON.parse(await git(['show',`${value.commit}:${prefix}package-lock.json`]));
  need(pkg.name==='nova-dream-edition-3'&&pkg.scripts?.['release:deliver']==='node scripts/release-deliver.mjs'
   &&/^\d+\.\d+\.\d+$/.test(pkg.version??'')&&/^\d+\.\d+\.\d+$/.test(pkg.edition3?.buildVersion??'')
   &&lock.version===pkg.version&&lock.packages?.['']?.version===pkg.version,'committed-package-metadata-invalid');
  return {source:value, pkg, lock};
 });
 need(same(checked.private.pkg,checked.public.pkg)&&same(checked.private.lock,checked.public.lock),'paired-committed-package-mismatch');
 const pkg = checked.private.pkg;
 need(newerVersion(pkg.version,accepted.operation.version)&&newerVersion(pkg.edition3.buildVersion,accepted.operation.buildVersion),'new-installer-version-required');
 return {sources:{private:checked.private.source,public:checked.public.source},package:pkg};
}

// Reject an unusable preflight handoff before publishing any source. The
// collector independently obtains the GitHub identities and verifies the
// archives again, against the actual workflow IDs, after source admission.
export function checkPreparedArtifacts(ref, sources) {
 const result = json(ref), directory = dirname(ref.path);
 need(result.format === 1 && result.kind === 'nova-delivery-authenticated-artifacts'
   && result.authenticatedGithubCollection === true && result.rebuilt === false && result.deliveryQualification === false
   && z.uuid().safeParse(result.key).success && ref.path === join(directory, 'result.json')
   && directory === join(dirname(directory), 'delivery-artifacts-' + result.key), 'invalid-prepared-collection');
 for (const side of ['private','public']) {
   const artifact = result.repositories?.[side];
   need(artifact?.repository === sources[side].repository && artifact.sourceCommit === sources[side].commit
     && artifact.zip?.path === join(directory, side, 'artifact.zip')
     && [artifact.runId, artifact.runAttempt].every(v => Number.isSafeInteger(v) && v > 0), 'prepared-source-changed');
   readEvidenceFile(artifact.zip, {maximum:(side === 'private' ? 16 : 128) * 1024**2});
 }
}

export async function deriveDeliveryConfiguration(input,profile,{command=fixedCommand,clock=Date.now,sourceOptions={},acceptedOptions={},feedContract=loadSelectedFeedContract,prepareFeedDependencies=materializeRetainedFeedDependencies,adapterIdentity=deliveryAdapterIdentity}={}){
 const target=deliveryTargetSchema.parse(json(profile.target,256*1024));
 need(deliveryTargetIdentity({target:profile.target})===profile.targetIdentity,'configured-target-identity-changed');
 const accepted=validateAcceptedProfile(profile,target,acceptedOptions);
 if(profile.operatorProvenance)json(profile.operatorProvenance);
 const qualified=await qualifyDeliverySources(input,profile,target,accepted,{command,...sourceOptions});
 if(input.preparedArtifacts) checkPreparedArtifacts(input.preparedArtifacts, qualified.sources);
 if(input.interfaceOnly){
  need(target.frontend && target.frontendHost && target.signing && target.browserCapability === 'available'
   && target.browserTools && !target.browserWindowQualification, 'interface-only-configuration-required');
  const comparison = await compareSources(qualified.sources, target, accepted, command);
  need(comparison.recommendation === 'frontend-candidate', 'interface-only-source-incompatible');
 }
 const version=qualified.package.version,buildVersion=qualified.package.edition3.buildVersion;
 const createdAt=new Date(input.timeline.startedAtMs).toISOString(),expiresAt=new Date(input.timeline.startedAtMs+7*86400000).toISOString();
 const keyRef=target.full?.signing.publicKey??target.signing?.publicKey;need(keyRef,'configured-public-key-required');
 const key=createPublicKey(readEvidenceFile(keyRef,{maximum:16384}));need(key.asymmetricKeyType==='ed25519','configured-public-key-invalid');
 if(target.full){
  need(same(target.full.signing.publicKey,keyRef),'configured-full-key-changed');
  const envelope=json(target.full.signing.previousFeed,128*1024),raw=Buffer.from(envelope.payload,'base64'),sig=Buffer.from(envelope.signature,'base64');
  need(raw.toString('base64')===envelope.payload&&sig.toString('base64')===envelope.signature,'predecessor-envelope-invalid');signature(raw,sig,key);
  if(profile.previousDelivery||profile.accepted.feedDependencies){
   const dependencies=retainedAcceptedFeedDependencies(profile);
   await prepareFeedDependencies({base:target.bases.private,pair:profile.accepted.pair,dependencies,python:target.sourceTools.python,command});
  }
 const contract=await feedContract(target.bases.private,{operation:{priorCandidateId:accepted.operation.candidateId}}),previous=contract.updateManifestSchema.parse(JSON.parse(raw));
  if(target.full.host?.priorNoStartFailure||target.full.host?.priorUnchangedFailure||target.full.host?.priorRestoredFailure){
   // A published release with verified no-start, unchanged or restored failure
   // is the sequence predecessor; the accepted profile remains the live prior.
   const failure=priorFailedInstallationAuthority(target.full.host,{id:input.operationId,candidateId:null,
    priorCandidateId:accepted.operation.candidateId,workspaceEpoch:accepted.operation.workspaceEpoch});
   const oldInput=json(failure.coordinatorExport).installationPhase.input.coordinatorDescriptor.input;
   const old=oldInput.operation,publication=oldInput.evidence?.publication;
   need(same(publication?.feed,target.full.signing.previousFeed)&&same(publication?.publicKey,keyRef)
    &&old.trustedPublicKeySha256===keyRef.sha256,'no-start-published-feed-reference-changed');
   const published=json(publication.receipt);
   need(same(published,pairedFullPublicationReceipt({signed:{signedFeed:publication.feed,sequence:previous.sequence},
    sourceCommits:old.sourceCommits},published.repositories,published)),'no-start-published-feed-proof-changed');
   const release=previous.releases[0],authority=failure.authority;
   need(previous.channel===target.full.feed.channel&&previous.releases.length===1
    &&release.candidateId===authority.candidateId&&release.bundle.sha256===authority.bundleSha256
    &&release.fromCandidateId===authority.priorCandidateId&&release.novaVersion===old.version
    &&release.agentVersion===old.agentVersion&&release.compatibility.fromAgentVersion===old.priorAgentVersion
    &&newerVersion(version,old.version)&&newerVersion(buildVersion,old.buildVersion),'no-start-published-feed-predecessor-changed');
  }else need(previous.channel===target.full.feed.channel&&previous.releases.some(r=>r.candidateId===accepted.operation.candidateId&&r.bundle.sha256===profile.accepted.bundle.sha256),'accepted-feed-predecessor-changed');
  target.full.feed={channel:previous.channel,sequence:nextSequence(previous.sequence),createdAt,expiresAt};
  target.full.bundleUrl=`https://github.com/${fullRepository}/releases/download/nova-v${version}/nova-${version}-operator-bundle.json`;
  target.full.dependenciesUrl=`https://github.com/${fullRepository}/releases/download/nova-v${version}/nova-${version}-app-dependencies.tgz`;
  if(target.full.host)Object.assign(target.full.host,{acceptedInstallation:accepted.identity.installationProof.installerResult,priorVersion:accepted.operation.version,priorBuildVersion:accepted.operation.buildVersion,priorJobId:accepted.identity.jobId});
  // Format3's accepted native anchor is distinct from the selected prior service.
  // The maintained runtime collector validates that configured anchor before admission.
  if(target.full.dependencyTransport&&target.full.dependencyTransport.format!==3)Object.assign(target.full.dependencyTransport,{selectedPair:profile.accepted.pair,selectedInstaller:profile.accepted.result,selectedBundle:profile.accepted.bundle});
 }
 if(target.frontend){
  need(target.signing&&same(target.signing.publicKey,keyRef)&&target.frontendHost,'configured-frontend-target-required');let sequence=1;
  const previous = previousFrontend(target.signing, key);
  if(previous){
   need(newerVersion(version,previous.frontendVersion)&&newerVersion(buildVersion,previous.frontendBuildVersion),'new-frontend-version-required');
   sequence=nextSequence(previous.sequence);
  }
  target.frontend={artifactUrl:`https://github.com/${publicRepository}/releases/download/v${version}/nova-${version}-frontend.tgz`,sequence,createdAt,expiresAt};
  target.frontendHost.baseVersion=accepted.operation.version;
 }
 let agentVersion=accepted.operation.agentVersion;
 if(target.full?.dependencyTransport?.format===3){const runtime=json(target.full.dependencyTransport.runtime.metadata);need(runtime.fromVersion===agentVersion,'configured-runtime-prior-changed');agentVersion=runtime.toVersion;}
 const operation={id:input.operationId,stage:'draft',candidateId:null,publicCandidateId:null,priorCandidateId:accepted.operation.candidateId,workspaceEpoch:accepted.operation.workspaceEpoch,
  version,buildVersion,agentVersion,priorAgentVersion:accepted.operation.agentVersion,sourceCommits:input.sourceCommits,bundleSha256:null,trustedPublicKeySha256:keyRef.sha256,changeClass:agentVersion===accepted.operation.agentVersion?'application':'runtime',helperHashes:null};
 if(target.browserTools)target.browserTools=nextBrowserOptions(target,operation,input.observationBudgetMs);
 return {target:deliveryTargetSchema.parse(target),operation,sources:qualified.sources,adapterIdentity:adapterIdentity(),targetIdentity:profile.targetIdentity,preparedAtMs:clock()};
}

/** No journal or host effect here. An existing complete request can be reopened
 * after a lost response without resetting the operation or original timeline. */
export async function initializeDeliveryInput(inputPath,{clock=Date.now,protect=validateJournalDirectory,derive=deriveDeliveryConfiguration,afterWrite=()=>{}}={}){
 const raw=readReleaseInputFile(resolve(inputPath)),input=deliveryStartInputSchema.parse(JSON.parse(raw)),inputSha256=sha256(encoded(input));
 const profile=deliveryProfileSchema.parse(json(input.profile,256*1024));
 if(input.existingAssistantReply)existingReplyOriginal(input.existingAssistantReply,{profile});
 for(const source of Object.values(profile.sources)){
  const nested=relative(resolve(source.root),resolve(input.outputRoot));
  need(nested!==''&&(nested.startsWith('..'+posix.sep)||nested.startsWith('..\\')||isAbsolute(nested)),'private-output-overlaps-source-checkout');
 }
 const root=protect(resolve(input.outputRoot),{create:true}),directory=join(root,'request-'+input.operationId),journalDirectory=join(root,'journal-'+input.operationId);
 protect(directory,{create:true});const recordPath=join(directory,'initialization.json');let record;
 if(existsSync(recordPath)){
  record=JSON.parse(frontendRegular(recordPath,2*1024**2));
  need(record.format===1&&record.kind==='nova-delivery-initialization'&&record.inputSha256===inputSha256&&same(record.input,input)
   &&same(record.profile,input.profile)&&record.adapterIdentity===deliveryAdapterIdentity()&&record.directory===directory&&record.journalDirectory===journalDirectory,'original-initialization-input-changed');
 }else{
  need(!existsSync(journalDirectory),'existing-journal-without-initialization');
  need(input.timeline.startedAtMs===input.timeline.original.issuedAtMs&&input.timeline.lastCheckpointAtMs===input.timeline.startedAtMs
   &&input.timeline.revisions.length===0&&input.timeline.reviews.length===0&&clock()>=input.timeline.startedAtMs-5000&&clock()-input.timeline.startedAtMs<=300000,'actual-original-start-required');assessTimeline(input.timeline,{nowMs:clock()});
  const prepared=await derive(input,profile,{clock});assessTimeline(input.timeline,{nowMs:clock()});
  const targetRaw=encoded(prepared.target),target=reference(join(directory,'target.json'),targetRaw);
  if(input.predecessorRecovery)await verifyRecoveryPredecessor(input.predecessorRecovery,prepared.operation,{targetIdentity:prepared.targetIdentity});
  const descriptor=deliveryDescriptorSchema.parse({format:1,operation:prepared.operation,sources:prepared.sources,target,targetIdentity:prepared.targetIdentity,adapterIdentity:prepared.adapterIdentity,timeline:input.timeline,observationBudgetMs:input.observationBudgetMs,...(input.interfaceOnly?{interfaceOnly:true}:{}),...(input.preparedArtifacts?{preparedArtifacts:input.preparedArtifacts}:{}),...(input.predecessorRecovery?{predecessorRecovery:input.predecessorRecovery}:{}),...(input.existingAssistantReply?{existingAssistantReply:input.existingAssistantReply}:{})});
  record={format:1,kind:'nova-delivery-initialization',input,inputSha256,profile:input.profile,adapterIdentity:prepared.adapterIdentity,directory,journalDirectory,
   target:{reference:target,value:prepared.target},descriptor:{reference:reference(join(directory,'descriptor.json'),encoded(descriptor)),value:descriptor}};
  exactFile(recordPath,encoded(record));afterWrite('initialization');
 }
 const parsed=deliveryDescriptorSchema.parse(record.descriptor.value);deliveryTargetSchema.parse(record.target.value);
 need(parsed.operation.id===input.operationId&&same(parsed.operation.sourceCommits,input.sourceCommits)&&same(parsed.timeline,input.timeline)
  &&same(parsed.target,record.target.reference)&&record.target.reference.path===join(directory,'target.json')&&record.descriptor.reference.path===join(directory,'descriptor.json')
  &&sha256(encoded(record.target.value))===record.target.reference.sha256&&sha256(encoded(parsed))===record.descriptor.reference.sha256,'original-initialization-record-changed');
 need(same(parsed.preparedArtifacts,input.preparedArtifacts),'original-prepared-artifacts-changed');
 need(parsed.interfaceOnly===input.interfaceOnly,'original-interface-only-constraint-changed');
 need(same(parsed.predecessorRecovery,input.predecessorRecovery),'original-predecessor-lineage-changed');
 need(same(parsed.existingAssistantReply,input.existingAssistantReply),'original-existing-reply-input-changed');
 if(input.predecessorRecovery)await verifyRecoveryPredecessor(input.predecessorRecovery,parsed.operation,{targetIdentity:parsed.targetIdentity});
 exactFile(record.target.reference.path,encoded(record.target.value));afterWrite('target');
 need(deliveryTargetIdentity(parsed)===parsed.targetIdentity&&parsed.targetIdentity===profile.targetIdentity,'configured-target-identity-changed');
 exactFile(record.descriptor.reference.path,encoded(parsed));afterWrite('descriptor');
 return {operationId:input.operationId,journalDirectory,descriptor:record.descriptor.reference,initialization:reference(recordPath),preparedOnly:true};
}

/** Export only actual completed producer records. Browser proof is deliberately
 * separate. This is an immutable returned profile, never a selected global pointer. */
function retainedSavedReply(journal,descriptor,parent,prior){
 const id=descriptor.operation.id,input=assistantAcceptanceInput({descriptor,prior});
 need(parent.current.externalId===id&&same(parent.input,input)&&parent.inputSha256===sha256(canonical(input))
  &&Number.isSafeInteger(parent.createdAtMs),'successor-assistant-parent-changed');
 if(input.existingAssistantReply){
  const child=journal.deliveryPhase(id,'assistant/existing-reply');
  need(child?.state==='completed'&&child.validation?.state!=='failed'&&child.current.externalId===child.key&&child.input.parentKey===parent.key&&child.input.parentInputSha256===parent.inputSha256&&child.input.deadlineAtMs===parent.createdAtMs+300000&&child.input.priorResultsSha256===sha256(canonical({}))&&same(child.input.payload,{original:input.existingAssistantReply})&&same(json(child.current.receipt),child.current.output),'successor-existing-reply-child-changed');
  need(parent.current.output.observationKey===parent.key&&parent.current.output.observationChildKey===child.key&&parent.current.output.observationStartedAtMs===parent.createdAtMs&&same(parent.current.output.observationReceipt,child.current.receipt),'successor-existing-reply-parent-changed');
  verifyExistingReplyAcceptance(parent.current.output,input);return;
 }
 if(journal.deliveryFirstSession?.(id))verifyFirstSession(journal,id);
 const children={};
 for(const name of ['session','create','draft','submit','saved-reply']){
  const child=journal.deliveryPhase(id,'assistant/'+name);
  need(child?.state==='completed'&&child.validation?.state!=='failed'&&child.current?.externalId===child.key&&child.current.receipt
   &&same(json(child.current.receipt),child.current.output)&&child.input.parentKey===parent.key&&child.input.parentInputSha256===parent.inputSha256
   &&child.input.deadlineAtMs===sessionWindow(journal,id,parent).deadlineAtMs&&child.input.priorResultsSha256===sha256(canonical(children)),'successor-assistant-child-changed');
  children[name]=child.current.output;
 }
 const proof=verifySavedAssistantReply(children['saved-reply'].evidence,{input,session:children.session,conversation:children.create.conversation,
  submission:children.submit.requestBody,expectedReply:`Nova verification ${parent.key} passed.`,originalOperationId:children.submit.operationId});
 // The saved command operationId is intentionally distinct from the outer
 // delivery ID, matching the maintained Assistant producer's exact spread order.
 need(same(parent.current.output,{format:1,kind:'nova-delivery-saved-assistant-reply',operationId:id,key:parent.key,inputSha256:parent.inputSha256,
  ...sessionTimes(journal,id,parent),...proof}),'successor-saved-assistant-proof-changed');
}
export async function exportSuccessorProfile(journal,id,{command=fixedCommand,feedContract=loadSelectedFeedContract,prepareFeedDependencies=materializeRetainedFeedDependencies,operatorAuthority=async args=>(await import('./release-delivery-continuation.mjs')).verifyContinuationStorageAuthority(args)}={}){
 const descriptor=journal.loadDelivery(id).descriptor,directory=dirname(descriptor.target.path),recordPath=join(directory,'initialization.json');
 if(!existsSync(recordPath))return {gap:'data-profile-initialization-unavailable'};
 const record=JSON.parse(frontendRegular(recordPath,2*1024**2));
 need(record.kind==='nova-delivery-initialization'&&record.input.operationId===id&&same(record.descriptor.reference,reference(join(directory,'descriptor.json'))),'successor-original-initialization-changed');
 const profile=deliveryProfileSchema.parse(json(record.profile,256*1024)),target=deliveryTargetSchema.parse(json(descriptor.target,256*1024));
 const phase=name=>{const p=journal.deliveryPhase(id,name);need(p?.state==='completed'&&p.validation?.state!=='failed'&&p.current?.output,'successor-phase-not-accepted');return p;};
 const installation=journal.deliveryPhase(id,'installation'),assistant=journal.deliveryPhase(id,'assistant');
 if(installation?.state!=='completed'||assistant?.state!=='completed')return {gap:'installation-and-saved-assistant-reply-required'};
 const accepted=phase('assistant');need(accepted.current.receipt&&same(json(accepted.current.receipt),accepted.current.output),'successor-saved-assistant-evidence-changed');
 const route=phase('route').current.output,sign=phase('sign').current.output,installed=phase('installation').current.output;
 const publication=phase('publication');need(publication.current.receipt&&same(json(publication.current.receipt),publication.current.output)
  &&publication.current.output.operationId===id,'successor-publication-evidence-changed');
 retainedSavedReply(journal,descriptor,accepted,{route,sign,installation:installed,publication:publication.current.output});
 // Historical browser and Assistant receipts belong to the currently accepted
 // installation. Check them before either side of the pair is advanced.
 if(profile.previousDelivery){
  const previousTarget=deliveryTargetSchema.parse(json(profile.target,256*1024));
  need(same(previousTarget.bases,target.bases),'successor-original-bases-changed');
  validateAcceptedProfile(profile,previousTarget);
 }
 const repositories=phase('artifacts').current.output.repositories,actualBases={},sourceCandidates={};
 for(const side of ['private','public']){
  const actual=verifyRetainedCandidate(repositories[side],descriptor.sources[side]);
  need(actual.manifest.version===descriptor.operation.version&&actual.manifest.buildVersion===descriptor.operation.buildVersion,'successor-candidate-version-changed');
  const manifest=reference(join(repositories[side].applicationDirectory,'dist','candidate.json'));
  actualBases[side]={directory:repositories[side].applicationDirectory,candidateId:actual.id,manifest};sourceCandidates[side]=manifest;
 }
 if(route.route==='full'){
  const identity=verifyInstalledIdentity(installed.acceptanceIdentity,validateInstalledIdentityRequest(installed.acceptanceIdentity?.request));
  need(installed.acceptanceIdentityReceipt&&same(json(installed.acceptanceIdentityReceipt),identity),'successor-installed-identity-receipt-changed');
  need(identity.operationId===id&&identity.candidateId===actualBases.private.candidateId&&identity.request.operation.version===descriptor.operation.version
   &&identity.request.operation.buildVersion===descriptor.operation.buildVersion,'successor-accepted-operation-changed');
  const rawBase64=identity.installationProof.installerResultBytesBase64;
  if(typeof rawBase64!=='string')return {gap:'original-installer-result-bytes-unavailable'};
  const result=Buffer.from(rawBase64,'base64');need(result.length<=4096&&result.toString('base64')===rawBase64&&sha256(result)===identity.installationProof.installerResult.sha256,'successor-original-result-bytes-changed');
  target.bases=actualBases;
  const published=publication.current.output;
  need(published.kind==='nova-delivery-full-publication'&&same(published.evidence?.feed,sign.signedFeed)
   &&same(published.evidence?.publicKey,sign.publicKey)&&same(sign.publicKey,target.full.signing.publicKey),'successor-published-feed-changed');
  readEvidenceFile(sign.signedFeed,{maximum:128*1024});readEvidenceFile(published.evidence.receipt);
  const pair=retainedAcceptedPairReference(journal,id,sign,identity.installationProof.reviewedPairSha256);need(pair.sha256===identity.installationProof.reviewedPairSha256&&sign.bundle.sha256===identity.request.operation.bundleSha256,'successor-signed-pair-changed');
  if(target.full.dependencyTransport?.format===3){
   need(identity.request.operation.agentVersion===descriptor.operation.agentVersion&&descriptor.operation.agentVersion==='2026.9.8'
    &&identity.request.operation.priorAgentVersion===descriptor.operation.priorAgentVersion&&descriptor.operation.priorAgentVersion==='2026.9.6',
   'successor-runtime-installation-changed');
   const proof=verifyRuntimeQualificationReference(sign.runtime,descriptor.operation,FULL_HELPERS),original=target.full.dependencyTransport;
   need(sign.runtime.qualificationBinding.candidateId===actualBases.private.candidateId
    &&same(proof.request.parent,original.runtimeQualification.parent)&&same(proof.request.producer,original.runtimeQualification.producer)
    &&proof.qualifiedTarget.candidateId===original.nativeAnchor.candidateId,'successor-original-runtime-qualification-changed');
   const qualification=normalizedRef(sign.runtime.qualification);
   if(!profile.qualificationEvidence.some(r=>same(r,qualification)))profile.qualificationEvidence.push(qualification);
   // A completed transition's accepted service is now9.8. The successor uses the
   // existing unchanged-runtime route; the original descriptor/proof stays intact.
   const {nativeAnchor,runtimeQualification,runtime,...unchanged}=original;
   target.full.dependencyTransport={...unchanged,format:2,mode:'retained-native-metadata-successor'};
  }
  profile.accepted={identity:normalizedRef(installed.acceptanceIdentityReceipt),result:exactFile(join(directory,'accepted-installer-result.json'),result),pair,bundle:normalizedRef(sign.bundle)};
  const feedDependencies={archive:normalizedRef(sign.dependencies.archive),metadata:normalizedRef(sign.dependencies.metadata)};
  await prepareFeedDependencies({base:actualBases.private,pair,dependencies:feedDependencies,python:target.sourceTools.python,command});
  await feedContract(actualBases.private,{operation:{priorCandidateId:actualBases.private.candidateId}});
  // Existing exports retain their exact bytes; readiness does not rewrite history.
  const oldSuccessor=join(directory,'successor-profile.json');
  if(!existsSync(oldSuccessor)||json(reference(oldSuccessor)).accepted.feedDependencies)profile.accepted.feedDependencies=feedDependencies;
  target.full.signing.previousFeed=normalizedRef(sign.signedFeed);
  if(target.full.host){
   Object.assign(target.full.host,{acceptedInstallation:identity.installationProof.installerResult,priorVersion:identity.request.operation.version,priorBuildVersion:identity.request.operation.buildVersion,priorJobId:identity.jobId});
   // The accepted job is now the active prior. Its original failed predecessor
   // remains in the immutable input/descriptor, not the successor's authority.
   delete target.full.host.priorNoStartFailure;
   delete target.full.host.priorUnchangedFailure;
   delete target.full.host.priorRestoredFailure;
  }
  if(target.full.dependencyTransport)Object.assign(target.full.dependencyTransport,{selectedPair:pair,selectedInstaller:profile.accepted.result,selectedBundle:profile.accepted.bundle});
  if(correctionForPhase(journal,id)){
   const base=actualBases.private,transport=target.full.dependencyTransport;
   const basis=acceptedDependencyBasis({transport,accepted:profile.accepted,sign,base,
    packageRef:reference(join(base.directory,'package.json')),lockRef:reference(join(base.directory,'package-lock.json'))});
   transport.nativeInput=exactFile(join(directory,'accepted-native-dependency-basis.json'),encoded(basis));
  }
  if(target.frontendHost)target.frontendHost.baseVersion=identity.request.operation.version;
 }else{
  need(route.route==='frontend'&&target.signing&&sign.manifest&&sign.signature,'successor-frontend-evidence-unavailable');
  if(!profile.accepted.feedDependencies&&profile.previousDelivery&&!existsSync(join(directory,'successor-profile.json')))
   profile.accepted.feedDependencies=retainedAcceptedFeedDependencies(profile);
  const raw=readEvidenceFile(sign.manifest,{maximum:128*1024}),manifest=validateFrontendManifest(JSON.parse(raw),{admission:false});
  signature(raw,readEvidenceFile(sign.signature,{maximum:64}),createPublicKey(readEvidenceFile(target.signing.publicKey,{maximum:16384})));
  need(manifest.base.candidateId===target.bases.private.candidateId&&manifest.sourceRevision===descriptor.sources.private.commit
   &&manifest.frontendVersion===descriptor.operation.version&&manifest.frontendBuildVersion===descriptor.operation.buildVersion,'successor-frontend-source-changed');
  const published=publication.current.output;
  need(published.kind==='nova-delivery-frontend-publication'&&published.frontendId===manifest.frontendId&&['manifest','signature'].every(role=>
   published.assets?.some(a=>a.role===role&&a.asset?.sha256===sign[role].sha256&&a.asset.authenticatedDownloadVerified===true)),'successor-published-frontend-changed');
  target.signing.previousManifest=normalizedRef(sign.manifest);target.signing.previousSignature=normalizedRef(sign.signature);
 }
 // Validate the new installation against its own inputs. Its Assistant proof
 // has already been checked and its browser evidence is verified below.
 validateAcceptedBase(profile,target);
 const browser=journal.deliveryPhase(id,'browser');let browserEvidence={browserAccepted:false};
 if(browser?.state==='completed'&&browser.validation?.state!=='failed'){
  need(browser.current.receipt&&same(json(browser.current.receipt),browser.current.output)
   &&browser.input.operationId===id&&same(browser.input.assistant,accepted.current.output),'successor-browser-original-evidence-changed');
  const coverage=postinstallCoverage(browser.current.output);
  if(coverage.acceptanceScope)verifyScopedBrowserAcceptance(browser.current.output,browser.input);else verifyBrowserAcceptance(browser.current.output,browser.input);
  browserEvidence={browserAccepted:true,browserInput:exactFile(join(directory,'accepted-browser-input.json'),encoded(browser.input)),
   browserReceipt:normalizedRef(browser.current.receipt),...(browser.current.output.windowCoverage?{twoPriorPages:browser.current.output.windowCoverage.twoPriorPages}:{}),...coverage};
 }
 profile.previousDelivery={operationId:id,descriptorSha256:record.descriptor.reference.sha256,assistantReceipt:normalizedRef(accepted.current.receipt),
  publicationReceipt:normalizedRef(publication.current.receipt),sourceCandidates,...existingReplyCoverage(accepted.current.output),...browserEvidence};
 const operatorGrant=journal.deliveryOperatorContinuation?.(id);
 const postinstall=currentPostinstallRecovery(journal,id);
 if(postinstall){verifyPostinstallAuthority(journal,id);}
 else if(operatorGrant){
  await operatorAuthority({journal,operationId:id});
  profile.operatorProvenance=exactFile(join(directory,'accepted-operator-continuation.json'),encoded(operatorGrant));
 }
 // Qualification describes the accepted pair. Future targets need their own evidence.
 delete target.browserWindowQualification;
 // A fresh qualification is required before another full-window reservation.
 if(target.browserTools?.mode==='remote' && target.browserTools.timeoutMs===fullRemoteWindowMs)
  target.browserTools={...target.browserTools,timeoutMs:normalRemoteLimitMs};
 profile.target=exactFile(join(directory,'successor-target.json'),encoded(deliveryTargetSchema.parse(target)));
 // Late browser acceptance creates a new immutable successor. It does not
 // rewrite an earlier profile which accurately recorded an acceptance gap.
 const output=persistSuccessorProfile(directory,profile,postinstall,browserEvidence);
 return {profile:output,operationId:id,browserAccepted:browserEvidence.browserAccepted,...(browserEvidence.twoPriorPages?{twoPriorPages:browserEvidence.twoPriorPages}:{}),...existingReplyCoverage(accepted.current.output),...postinstallCoverage(browserEvidence),mutableSelectionUpdated:false};
}

/** Immutable write tail only. The caller completes all accepted-profile and authority validation first. */
export function persistSuccessorProfile(directory,profile,postinstall,browserEvidence){
 need(!postinstall?.correction||(browserEvidence.browserAccepted===true&&profile.previousDelivery?.browserAccepted===true&&browserEvidence.acceptanceScope===postinstall.proof.acceptanceScope&&browserEvidence.acceptanceScope==='current-installed-browser-crash-recovery'&&browserEvidence.mailActivityPolicy==='blocked'&&browserEvidence.mailFunctionalityCoverage==='unverified'&&same(postinstallCoverage(browserEvidence),postinstallCoverage(profile.previousDelivery))),'postinstall-correction-export-requires-accepted-browser');
 const value={...profile};
 if(postinstall)value.operatorProvenance=exactFile(join(directory,postinstall.correction?'accepted-operator-postinstall-correction.json':'accepted-operator-postinstall-recovery.json'),encoded(postinstall));
 const name=postinstall?.correction?'successor-profile-browser-mail-excluded-accepted.json':browserEvidence.acceptanceScope?'successor-profile-browser-recovery-accepted.json':browserEvidence.browserAccepted?'successor-profile-browser-accepted.json':'successor-profile.json';
 return exactFile(join(directory,name),encoded(deliveryProfileSchema.parse(value)));
}
