/** One execution owner, resumable fixed producer phases around ReleaseJournal.
 * Existing reservations are only observed. The separately authorized bundle
 * repair has its own one-winner claim and never re-dispatches a producer. */
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ReleaseJournal } from './release-coordinate.mjs';
import { DELIVERY_PHASES, normalizedDeliveryDescriptor } from './release-delivery-journal.mjs';
import { readEvidenceFile, readReleaseInputFile, sha256 } from './release-plan.mjs';
import { reconcilePostinstallBrowser } from './release-delivery-postinstall-recovery.mjs';
import { reconcileFailedDelivery } from './release-delivery-disposition.mjs';
import { reconcileCapabilityGap } from './release-delivery-capability-disposition.mjs';
import { withVerificationPass, verificationEffect } from './release-verification-pass.mjs';
import { routeStorageDelivery } from './release-storage-default.mjs';
import { isDeepStrictEqual } from 'node:util';
import { packageUpdateBundle } from './update-bundle.mjs';
import { assertDeliveryOperator, operatorObservationDeadline, planBundlePrewrite, reconcileExpiredPrepackage, reconcileExpiredPublication, verifyContinuationGrant } from './release-delivery-continuation.mjs';

const need = (v, code) => { if (!v) throw Error(code); };
const verificationReason = error => /^[a-z][a-z0-9-]{0,99}$/.test(error?.message ?? '') ? error.message : 'producer-verification-rejected';
const producerErrorCode = error => typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code
  : typeof error?.message === 'string' && /^[a-z][a-z0-9-]{0,99}$/.test(error.message) ? error.message : 'producer-response-unavailable';
const groups = [['private-source'], ['public-source'], ['private-ci', 'public-ci'], ...DELIVERY_PHASES.slice(4).map(p => [p])];
// Consumed at most once, in the same invocation. No journal entry, CI
// result or process restart can recreate a previous poll's in-memory hint.
const lastFullPoll = Symbol('last-full-poll');
const runningJobs = new Map([
  ['capacity', 'full-maintained-plan-running'],
  ['recovery', 'full-original-rehearsal-running'],
  ['installation', 'original-controller-operation-observed'],
]);
// Stage and plan have distinct dispatches inside one capacity reservation.
// An uncertain stage may still finish and authorize the first plan.
const planUncertainty = ['full-original-plan-dispatch-unsettled', 'full-original-plan-unsettled'];
const uncertainDispatches = new Map([
  ['stage', ['full-original-stage-unsettled', ...planUncertainty]],
  ['plan', planUncertainty],
  ['rehearsal', ['full-original-rehearsal-dispatch-unsettled', 'full-original-rehearsal-unsettled', 'full-original-completion-unavailable']],
]);
const observingFullJob = row => row?.state === 'running' && row.externalId
  && runningJobs.has(row.phase) && runningJobs.get(row.phase) === row.current?.reason;
async function performBundlePrewrite(context,adapter,grant,permit) {
  const {journal,descriptor,intent}=context,id=descriptor.operation.id;
  need(permit && !journal.deliveryPrewriteClaim(id),'bundle-prewrite-live-storage-permit-required');
  need(intent.key===grant.proof.bundlePrewrite.parent.key && typeof adapter.prewritePreview==='function','bundle-prewrite-parent-changed');
  await context.beforeNewEffect('package/bundle');
  const expected=await adapter.prewritePreview(context);
  need(isDeepStrictEqual(expected,grant.proof.expectedBundle),'bundle-prewrite-bytes-changed');
  const directory=journal.deliveryPhase(id,'package/pair').current.output.directory;
  await verificationEffect(context,()=>{
    // Commit before touching either exclusive output. After a crash or lost
    // response nobody may make a second write, even if both paths are absent.
    const claim=journal.claimBundlePrewrite(id,permit,expected);
    const path=join(journal.directory,'delivery-full-'+claim.parentKey+'.json');
    need(isDeepStrictEqual(packageUpdateBundle(directory,path,claim.expected,claim.writeBeforeMs),claim.expected),'bundle-prewrite-produced-bytes-changed');
  });
}

export async function stepDelivery(journal, operationId, registry, { clock = Date.now, progress = () => {}, verificationScope = new Map(), prewritePermit } = {}) {
  const previousPoll = verificationScope.get(lastFullPoll);
  verificationScope.delete(lastFullPoll);
  if (journal.deliveryDisposition(operationId)) return journal.deliveryStatus(operationId,clock());
  const descriptor = journal.loadDelivery(operationId).descriptor;
  readEvidenceFile(descriptor.target, { maximum: 256 * 1024 });
  await assertDeliveryOperator(journal,operationId,registry,{clock});
  need(await registry.targetIdentity(descriptor) === descriptor.targetIdentity, 'delivery-target-changed');
  const integrationGaps = await registry.preflight?.(descriptor) ?? [];
  const capabilityGaps = await registry.capabilityGaps?.(descriptor) ?? [];
  if (integrationGaps.length) return { ...journal.deliveryStatus(operationId, clock()), integrationGaps, capabilityGaps, acceptanceGap: integrationGaps[0] };
  const fingerprint = intent => sha256(JSON.stringify({ operationId, phase: intent.phase, key: intent.key, inputSha256: intent.inputSha256,
    current: intent.current, validation: intent.validation }));
  const sameFullPoll = rows => {
    if (!previousPoll || previousPoll.operationId !== operationId || !registry.fullPollIdentity) return false;
    const active = rows.find(row => row?.state !== 'completed');
    if (!observingFullJob(active) || fingerprint(active) !== previousPoll.observation) return false;
    for (const row of rows) {
      if (row === active) break;
      if (row.validation?.state === 'failed' || verificationScope.get(row.phase) !== previousPoll.validated.get(row.phase)
          || verificationScope.get(row.phase) !== fingerprint(row)) return false;
    }
    return registry.fullPollIdentity({ journal, descriptor, intent: active }) === previousPoll.dispatch;
  };
  const verifyPrerequisites = phase => withVerificationPass({}, async scope => {
    for (const dependency of DELIVERY_PHASES.filter(p => p !== phase && journal.deliveryPhase(operationId, p)?.state === 'completed')) {
      const verified = await advance(dependency, true, scope);
      if (verified.state !== 'completed') return verified;
    }
    return null;
  }, { readOnly: true });
  const freshDependencies = async (phase, prior) => {
    readEvidenceFile(descriptor.target, { maximum: 256 * 1024 });
    await assertDeliveryOperator(journal,operationId,registry,{clock,effect:true});
    need(await registry.targetIdentity(descriptor) === descriptor.targetIdentity, 'delivery-target-changed');
    need((await registry.phasePreflight?.(phase,descriptor,prior,{journal}) ?? []).length===0,'delivery-phase-capability-unavailable');
    need(await verifyPrerequisites(phase) === null, 'delivery-prerequisite-verification-failed');
  };
  const advance = async (phase, forceVerification = false, scope = {}) => {
    const existing = journal.deliveryPhase(operationId, phase);
    if (existing?.state === 'failed') return existing;
    const grant=journal.deliveryOperatorContinuation(operationId);
    if(!existing&&grant&&clock()>=operatorObservationDeadline(journal,operationId))return {state:'gap',reason:'operator-continuation-window-expired'};
    const rows = DELIVERY_PHASES.map(p => p === phase ? existing : journal.deliveryPhase(operationId, p));
    const prior = Object.fromEntries(rows.filter(row => row?.state === 'completed' && row.phase !== phase)
      .map(row => [row.phase, row.current.output]));
    const repeatedFullPoll = !forceVerification && !grant && phase === 'package' && existing?.state === 'completed'
      && prior.route?.route === 'full' && sameFullPoll(rows);
    const phaseGaps = await registry.phasePreflight?.(phase,descriptor,prior,{journal,repeatedFullPoll}) ?? [];
    if (phaseGaps.length) return { state:'gap',reason:phaseGaps[0],integrationGaps:phaseGaps };
    const adapter = registry.adapter(phase, descriptor, prior, {journal});
    if (!adapter) return { state: 'gap', reason: `missing-${phase}-adapter` };
    // Computing/validating immutable input is read-only and precedes reservation.
    let input = existing?.input ?? await adapter.input({ descriptor, prior, journal });
    if (existing?.state === 'completed') {
      // This cache only avoids rereading immutable completed output during
      // observation polls. Every new effect below forces content verification
      // again; a new invocation has an empty cache. It never admits an effect.
      const identity = fingerprint(existing);
      if (!forceVerification && existing.validation?.state !== 'failed' && verificationScope.get(phase) === identity) return existing;
      try {
        await withVerificationPass({ ...scope, descriptor, prior, input, intent: existing, journal }, async context => {
          await adapter.validate(context);
          await adapter.verify(existing.current, context);
        }, { readOnly: true });
        if (existing.validation?.state === 'failed') await verificationEffect(scope, () => journal.recordDeliveryRevalidation(operationId, phase, { state: 'passed', reason: 'retained-producer-result-reverified' }, clock()));
        verificationScope.set(phase, fingerprint(journal.deliveryPhase(operationId, phase)));
        return existing;
      } catch (error) {
        verificationScope.delete(phase);
        const reason = verificationReason(error); await verificationEffect(scope, () => journal.recordDeliveryRevalidation(operationId, phase, { state: 'failed', reason }, clock()));
        return { ...existing, state: 'failed', reason };
      }
    }
    await adapter.validate({ descriptor, prior, input, journal });
    if (!existing) {
      // Fresh admission uses actual hashes, even if an earlier observation poll
      // cached this exact journal record. A changed artifact stops reservation.
      const refused = await verifyPrerequisites(phase);
      if (refused) return refused;
      // This hook may only produce read-only admission evidence. Run after
      // prerequisite verification, before the first outer effect reservation.
      if (adapter.admit) {
        input = await adapter.admit({ descriptor, prior, input, journal });
        readEvidenceFile(descriptor.target, { maximum:256*1024 });
        await assertDeliveryOperator(journal,operationId,registry,{clock,effect:true});
        need(await registry.targetIdentity(descriptor) === descriptor.targetIdentity, 'delivery-target-changed');
        await adapter.validate({ descriptor, prior, input, journal });
      }
    }
    if(!existing)await assertDeliveryOperator(journal,operationId,registry,{clock,effect:true});
    const reservation = journal.reserveDeliveryPhase(operationId, phase, input, clock());
    const context = { descriptor, prior, intent: reservation.intent, journal,
      // An existing parent may advance a never-started child after interruption.
      // Child effects must reverify outer dependencies, even on an observe call.
      beforeNewEffect: async child => {
        // A lost local dispatch receipt must never relaunch an acknowledged job.
        if (!reservation.newlyReserved && prior.route?.route === 'full' && runningJobs.has(phase)) {
          need(!journal.acknowledgedDeliveryJob(operationId, phase, reservation.intent.key,
            runningJobs.get(phase), uncertainDispatches.get(child)), 'running-job-cannot-redispatch');
        }
        await freshDependencies(phase,prior);
      } };
    let result, rejectedObservation;
    try {
      result = await (reservation.newlyReserved ? adapter.execute(context) : adapter.observe(context));
    } catch (error) {
      if (error?.message === 'running-job-cannot-redispatch') return { state: 'gap', reason: error.message };
      result = { state: 'uncertain', externalId: reservation.intent.externalId, reason: 'producer-response-unavailable', receipt: null,
        output: { producerErrorCode: producerErrorCode(error), originalKey: reservation.intent.key, originalOutcomeUncertain: true } };
    }
    try { await adapter.verify(result, context); }
    catch (error) {
      rejectedObservation = result;
      result = { state: 'failed', externalId: reservation.intent.externalId, reason: verificationReason(error), receipt: null,
        output: { verificationFailed: true, originalKey: reservation.intent.key } };
    }
    const recorded = journal.recordDeliveryObservation(operationId, phase, { ...result, key: reservation.intent.key }, clock(), { rejectedObservation });
    if (recorded.state === 'completed') verificationScope.set(phase, fingerprint(recorded));
    if (!grant && prior.route?.route === 'full' && observingFullJob(recorded) && registry.fullPollIdentity) {
      const dispatch = registry.fullPollIdentity({ journal, descriptor, intent: recorded });
      if (dispatch) verificationScope.set(lastFullPoll, { operationId, observation: fingerprint(recorded), dispatch, validated: new Map(verificationScope) });
    }
    progress(journal.deliveryStatus(operationId, clock()));
    return recorded;
  };
  // The live storage window is short. Do the single fresh, complete sweep at
  // the write boundary before polling any phase. Nothing here calls observe
  // or execute on an unverified reservation. Normal verification follows.
  const currentGrant=journal.deliveryOperatorContinuation(operationId);
  if(currentGrant?.proof.bundlePrewrite&&!journal.deliveryPrewriteClaim(operationId)){
    const intent=journal.deliveryPhase(operationId,'package');
    const prior=Object.fromEntries(currentGrant.proof.prerequisites.map(({phase})=>[phase,journal.deliveryPhase(operationId,phase).current.output]));
    const adapter=registry.adapter('package',descriptor,prior,{journal});
    await performBundlePrewrite({journal,descriptor,intent,prior,beforeNewEffect:()=>freshDependencies('package',prior)},adapter,currentGrant,prewritePermit);
  }
  for (const group of groups) {
    // allSettled lets the second CI observation finish even if the first fails.
    const results = await Promise.allSettled(group.map(phase => advance(phase)));
    const failed = results.find(r => r.status === 'rejected'); if (failed) throw failed.reason;
    const pending = results.map(r => r.value).find(r => r.state !== 'completed');
    if (pending) return { ...journal.deliveryStatus(operationId, clock()), capabilityGaps, ...(pending.integrationGaps?{integrationGaps:pending.integrationGaps}:{}), acceptanceGap: pending.state === 'gap' ? pending.reason ?? pending.current?.reason : null };
  }
  return journal.completeDelivery(operationId, clock());
}
// Capturing an exact workflow and attempt is a durable transition, not a
// running build. Observe those original IDs immediately once. All other
// running, ambiguous and unacknowledged outcomes keep the normal poll delay.
function newlyPinnedBuilds(phases, seen) {
  const builds = phases.filter(row => ['private-ci', 'public-ci'].includes(row.phase));
  if (builds.length !== 2 || phases.some(row => row.state === 'uncertain')) return false;
  const active = builds.filter(row => row.state !== 'completed');
  if (!active.length || !active.every(row => row.state === 'running' && row.key
    && row.reason === 'canonical-ci-original-run-captured' && /^[1-9]\d*:[1-9]\d*$/.test(row.externalId))) return false;
  if (active.every(row => seen.has(row.key))) return false;
  for (const row of active) seen.add(row.key);
  return true;
}

export async function deliver(journal, operationId, registry, { clock = Date.now, wait = ms => new Promise(r => setTimeout(r, ms)), progress = () => {}, invocationMs = 60_000, pollMs = 5000, prewritePermit } = {}) {
  need(Number.isSafeInteger(invocationMs) && invocationMs >= 1 && invocationMs <= 86400000 && Number.isSafeInteger(pollMs) && pollMs >= 1 && pollMs <= 30000, 'invalid-delivery-observation-budget');
  const deadline = clock() + invocationMs, verificationScope = new Map(), observedPins = new Set();
  while (true) {
    const result = await stepDelivery(journal, operationId, registry, { clock, progress, verificationScope, prewritePermit });
    if (result.complete || result.closed || result.acceptanceGap || result.phases.some(p => ['failed', 'gap'].includes(p.state)) || clock() >= deadline) return result;
    if (newlyPinnedBuilds(result.phases, observedPins)) continue;
    await wait(Math.min(pollMs, Math.max(0, deadline - clock())));
  }
}
export async function deliveryMain(args) {
  const storage = await routeStorageDelivery(args, fileURLToPath(import.meta.url));
  if (storage.handled) return storage.result;
  if (args[0] === 'preview') {
    need(args.length === 4, 'preview-requires-profile-and-two-commits');
    const { previewDelivery } = await import('./release-delivery-initialize.mjs');
    return previewDelivery(args[1], { private: args[2], public: args[3] });
  }
  const [mode, directory, value, extra] = args;
  need(['start', 'resume', 'status', 'checkpoint', 'reconcile-failure','reconcile-capability','reconcile-prepackage','reconcile-publication','plan-publication-continuation','plan-bundle-prewrite','plan-browser-recovery','reconcile-browser-recovery','plan-first-session','reconcile-first-session'].includes(mode) && (['checkpoint','reconcile-capability','reconcile-prepackage','reconcile-publication','plan-publication-continuation','plan-bundle-prewrite','plan-browser-recovery','reconcile-browser-recovery','plan-first-session','reconcile-first-session'].includes(mode) ? args.length === 4 : args.length === 3), 'invalid-delivery-command');
  const journal = new ReleaseJournal(directory, { create: mode === 'start', readOnly: mode === 'status' || mode === 'plan-bundle-prewrite' || mode === 'plan-publication-continuation' || mode === 'plan-browser-recovery' || mode === 'plan-first-session' });
  try {
    if (mode === 'status') return journal.deliveryStatus(value);
    if (mode === 'plan-bundle-prewrite') { const path=resolve(extra),bytes=readReleaseInputFile(path); return await planBundlePrewrite(journal,value,{path,sha256:sha256(bytes)}); }
    if (['plan-first-session','reconcile-first-session'].includes(mode)){
      const {reconcileFirstSession}=await import('./release-delivery-first-session.mjs');
      const path=resolve(extra),bytes=readReleaseInputFile(path);
      return await reconcileFirstSession(journal,value,{path,sha256:sha256(bytes)},
        {planOnly:mode==='plan-first-session',permit:storage.firstSessionPermit});
    }
    if (['plan-browser-recovery','reconcile-browser-recovery'].includes(mode)) { const path=resolve(extra),bytes=readReleaseInputFile(path);return await reconcilePostinstallBrowser(journal,value,{path,sha256:sha256(bytes)},{planOnly:mode==='plan-browser-recovery'}); }
    if (mode === 'checkpoint') return journal.checkpointDelivery(value, JSON.parse(readReleaseInputFile(resolve(extra))));
    if (mode === 'reconcile-capability') { const path=resolve(extra),bytes=readReleaseInputFile(path); return await reconcileCapabilityGap(journal,value,{path,sha256:sha256(bytes)}); }
    if (mode === 'reconcile-prepackage') { const path=resolve(extra),bytes=readReleaseInputFile(path); return await reconcileExpiredPrepackage(journal,value,{path,sha256:sha256(bytes)}); }
    if (mode === 'reconcile-publication' || mode === 'plan-publication-continuation') { const path=resolve(extra),bytes=readReleaseInputFile(path); return await reconcileExpiredPublication(journal,value,{path,sha256:sha256(bytes)},{planOnly:mode==='plan-publication-continuation'}); }
    const { createDeliveryRegistry } = await import('./release-delivery-adapters.mjs');
    if (mode === 'reconcile-failure') return await reconcileFailedDelivery(journal,value,createDeliveryRegistry());
    let id = value;
    if (mode === 'start') {
      const inputPath = resolve(value), descriptor = normalizedDeliveryDescriptor(JSON.parse(readReleaseInputFile(inputPath)),inputPath);
      if(storage.preJournalProof)journal.initializeReconciledDelivery(descriptor,JSON.parse(readEvidenceFile(storage.preJournalProof)));
      else journal.initializeDelivery(descriptor);
      id = descriptor.operation.id;
    }
    const retained = journal.loadDelivery(id),grant=journal.deliveryOperatorContinuation(id);
    if(grant)verifyContinuationGrant(journal,id);
    const remainingMs = operatorObservationDeadline(journal,id) - Date.now();
    const result=remainingMs<=0&&!grant?{...journal.deliveryStatus(id),observationBudgetExpired:true}
      :await deliver(journal, id, createDeliveryRegistry(), { prewritePermit:storage.prewritePermit, invocationMs: Math.max(1,remainingMs), progress: result => process.stderr.write(JSON.stringify(result) + '\n') });
    const {exportSuccessorProfile}=await import('./release-delivery-initialize.mjs');
    try{return {...result,successor:await exportSuccessorProfile(journal,id)};}
    catch(error){return {...result,successor:{gap:/^[a-z][a-z0-9-]{1,99}$/.test(error.message)?error.message:'successor-profile-evidence-unavailable'}};}
  } finally { journal.close(); }
}
export function deliveryExitCode(mode, result) {
  if(mode==='reconcile-first-session')return (result.release??result).firstSessionAccepted===true?0:2;
  return ['start', 'resume','reconcile-browser-recovery'].includes(mode) && !result.complete ? 2 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { const result = await deliveryMain(process.argv.slice(2)); process.stdout.write(JSON.stringify(result, null, 2) + '\n'); process.exitCode = deliveryExitCode(process.argv[2], result); }
  catch (error) { process.stdout.write(JSON.stringify({ kind: 'nova-release-delivery-error', reason: /^[a-z][a-z0-9-]{1,99}$/.test(error.message) ? error.message : 'delivery-input-or-producer-rejected', automaticReplayPermitted: false }) + '\n'); process.exitCode = 1; }
}
