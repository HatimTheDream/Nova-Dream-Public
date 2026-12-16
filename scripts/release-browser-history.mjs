/** Read-only evidence for a fully installed release whose original browser expired. */
import { isDeepStrictEqual as same } from 'node:util';
import { readEvidenceFile, sha256 } from './release-plan.mjs';
import { canonicalBrowser } from './release-delivery-browser-primitives.mjs';

import { verifyDocumentIdentity } from './release-delivery-browser-checks.mjs';
import { RECOVERY_CHECKS, RECOVERY_GAPS } from './release-delivery-postinstall-browser-worker.mjs';
import { DEADLINE_BRANCH as ORDINARY_BRANCH, deadlineTerminal as ordinaryTerminal }
  from './release-delivery-browser-deadline.mjs';
import { verifyPostinstallAdmission } from './release-postinstall-admission.mjs';
import {FIRST_SESSION_BRANCH} from './release-first-session-policy.mjs';

export const DEADLINE_SCOPE = 'current-installed-browser-deadline-recovery';
const DEADLINE_BRANCH = 'operator/project-focus-installed-browser';
export const DEADLINE_REASON = 'browser-original-deadline-exhausted';
const need = (value, reason) => { if (!value) throw Error(reason); };
const json = ref => JSON.parse(readEvidenceFile(ref, { maximum: 8 * 1024 ** 2 }));
const hash = value => sha256(canonicalBrowser(value));

export const DEADLINE_CHECKS = Object.freeze([...RECOVERY_CHECKS.slice(0, 7), 'two-current-documents',
  ...RECOVERY_CHECKS.slice(7, 9), 'saved-reply-after-reload', 'owned-copy-draft-cleaned']);

// All terminal files are from the maintained status transport. No new files
// are added to the expired session and no failed checkpoint is overwritten.
export function deadlineTerminal(request, input, original, prepared) {
  const { response, observation, review } = request.failure;
  const transport = json(response), report = json(review);
  const { transportElapsedMs, ...status } = json(observation);
  const id = input.operationId, { binding, startedAtMs, deadlineAtMs } = original;
  need(request.operationId === id && id === binding.operationId && id !== request.sessionId
    && binding.route === 'full' && binding.options.mode === 'remote'
    && !Object.hasOwn(binding, 'sessionId') && !binding.publicationContinuation && !binding.browserPredecessor
    && binding.windowPolicy?.kind === 'one-prior-then-two-targets'
    && binding.windowPolicy.priorCandidateId === binding.priorCandidateId
    && binding.windowPolicy.targetCandidateId === input.installed.installedHealth.candidateId
    && binding.options.timeoutMs === 1800000 && deadlineAtMs === startedAtMs + binding.options.timeoutMs,
    'deadline-original-window-changed');
  need(report.independentReview === true && report.status === 'passed' && report.operationId === id
    && report.reason === DEADLINE_REASON && same(report.response, response) && same(report.observation, observation)
    && Number.isFinite(transportElapsedMs) && transportElapsedMs >= 0
    && transport.exitCode === 0 && transport.stderr === '' && !transport.uncertain
    && transport.diagnosticsTruncated === false && same(JSON.parse(transport.stdout), status),
    'deadline-transport-review-required');
  need(status.state === 'observed' && status.operationId === id && status.originalSha256 === input.original.sha256
    && /^ActiveState=inactive$/m.test(status.unitState) && /^SubState=dead$/m.test(status.unitState)
    && /^MainPID=0$/m.test(status.unitState) && same(status.ownedPids, []),
    'deadline-original-process-active');

  const { files } = status, { failed, closed, heartbeat } = files;
  const memory = files['memory-browser-closed'], worker = files['worker-identity'];
  need(same(files.prepared, prepared) && prepared.bindingSha256 === hash(binding)
    && prepared.windowPolicy === binding.windowPolicy.kind && prepared.priorWindowCount === 1
    && prepared.twoPriorPages === 'unverified-live' && prepared.epoch === binding.epoch
    && prepared.health.candidateId === binding.priorCandidateId
    && prepared.startedAtMs >= startedAtMs && prepared.startedAtMs < deadlineAtMs
    && worker.operationId === id && worker.originalSha256 === input.original.sha256
    && Number.isSafeInteger(worker.pid) && worker.pid > 1 && files['launch-result'].returncode === 0
    && heartbeat.pid === worker.pid && heartbeat.originalSha256 === worker.originalSha256
    && heartbeat.operationId === id && heartbeat.browserAlive === false,
    'deadline-original-worker-changed');
  need(failed.operationId === id && failed.reason === DEADLINE_REASON && failed.detail === DEADLINE_REASON
    && closed.operationId === id && closed.browserClosed === true && closed.tunnelClosed === true
    && closed.transport === 'remote-direct' && memory.operationId === id && same(closed.memory, memory)
    && memory.maxBytes === 2147483648 && memory.peakBytes > 0 && memory.peakBytes <= memory.maxBytes
    && ['oom', 'oom_kill', 'oom_group_kill'].every(name => memory.events.split('\n')
      .filter(line => line.startsWith(name + ' ')).join('\n') === name + ' 0')
    && [deadlineAtMs, failed.atMs, memory.atMs, closed.atMs, status.observedAtMs]
      .every((ms, i, times) => Number.isSafeInteger(ms) && (!i || ms >= times[i - 1])),
    'deadline-clean-expiry-required');
  need(['acceptance', 'memory-second-page-opened', 'memory-second-page-ready', 'memory-new-page-ready',
    'memory-old-page-reloaded', 'memory-saved-reply-visible'].every(name => files[name] === null),
    'deadline-original-browser-result-present');
  return { filesSha256: hash(files), observedAtMs: status.observedAtMs };
}

/** A closed historical observation is evidence about the installed version.
 * It cannot authorize a browser, issue a grant or complete a new delivery. */
export function verifyDeadlineHistory(profile, operation, input, output, authority, readiness) {
  const previous = profile.previousDelivery;
  const provenance = json(profile.operatorProvenance);
  const original = json(input.original);
  const request = json(authority.request);
  const { admission, ...planned } = request;
  const ordinary = request.operatorSources?.private?.branch === ORDINARY_BRANCH;
  const interrupted = Boolean(request.firstSession);
  const branch = interrupted ? FIRST_SESSION_BRANCH : ordinary ? ORDINARY_BRANCH : DEADLINE_BRANCH;
  need(same(request.firstSession,authority.firstSession)&&Boolean(request.firstSessionCloseout)===interrupted,'deadline-first-session-history-changed');
  if(interrupted){
    const saved=json(request.firstSession);
    need(!ordinary&&authority.snapshot.previousGrantSha256===saved.proof.snapshot.previousGrantSha256
      &&same(saved.proof.storageSession,request.firstSessionCloseout.session)
      &&saved.proof.operator.adapterIdentity===authority.operator.adapterIdentity
      &&same(saved.proof.operator.sources,authority.operator.sources)&&saved.proof.startedAtMs<authority.startedAtMs,
      'deadline-prior-session-authority-changed');
    for(const r of Object.values(request.firstSessionCloseout))readEvidenceFile(r,{maximum:8*1024**2});
  }
  if (ordinary) {
    need(authority.snapshot.previousGrantSha256 === null
      && original.binding.fullTarget?.version === '2.36.5'
      && original.binding.fullTarget?.buildVersion === '1.0.446'
      && original.binding.options.timeoutMs === 2700000, 'deadline-ordinary-history-changed');
  }
  need(previous.acceptanceScope === DEADLINE_SCOPE && authority.acceptanceScope === DEADLINE_SCOPE
    && previous.originalTransitionCoverage === 'unverified' && same(previous.transitionCoverageGaps, RECOVERY_GAPS)
    && previous.mailActivityPolicy === 'blocked' && previous.mailFunctionalityCoverage === 'unverified'
    && !Object.hasOwn(previous, 'twoPriorPages')
    && authority.mailActivityPolicy === 'blocked' && authority.mailFunctionalityCoverage === 'unverified'
    && authority.browserKey === authority.snapshot.browserKey
    && authority.browserInputSha256 === authority.snapshot.browserInputSha256
    && original.binding.descriptorSha256 === authority.snapshot.descriptorSha256
    && same(provenance.proof, authority) && provenance.sha256 === hash(authority)
    && provenance.recordedAtMs === authority.startedAtMs, 'deadline-history-coverage-changed');
  need(request.kind === 'nova-postinstall-browser-recovery-request' && request.format === 1
    && !Object.hasOwn(request, 'correction') && same(Object.keys(request.failure).sort(), ['observation','response','review'])
    && same(authority.plan, admission.plan) && same(authority.operator.sources, request.operatorSources)
    && ['private', 'public'].every(side => request.operatorSources[side].branch === branch)
    && request.sessionId === authority.sessionId && request.sessionId === output.sessionId
    && request.durationMs === authority.deadlineAtMs - authority.startedAtMs && request.durationMs === 1200000
    && readiness.kind === 'nova-postinstall-browser-readiness' && readiness.hostWrites === false
    && readiness.originalClosed === true && readiness.remoteRecoveryAbsent === true
    && readiness.operationId === previous.operationId && readiness.sessionId === request.sessionId
    && readiness.requestSha256 === hash(planned) && readiness.inputSha256 === hash(input),
    'deadline-history-authority-changed');
  // Reconstruct what the closed operation was allowed to do at issuance.
  // The historical clock is never passed to a producer or a live grant.
  const plan = json(authority.plan);
  verifyPostinstallAdmission(request, plan, authority.snapshot, authority.operator, authority.startedAtMs);
  const review = json(admission.review);
  const first = json(plan.browserReadiness);
  need(same(review.readiness, plan.browserReadiness) && review.originalTransitionCoverage === 'unverified'
    && review.eventHighWaterMark === authority.snapshot.eventHighWaterMark
    && review.historySha256 === authority.snapshot.historySha256
    && plan.operationId === previous.operationId && plan.plannedAtMs <= authority.startedAtMs
    && ['profile','sessions','sessionDatabase','health','inputSha256','requestSha256']
      .every(key => same(first[key], readiness[key])), 'deadline-history-reviewed-input-changed');
  const prior = original.binding.priorBundledTarget;
  need(input.operationId === previous.operationId && input.operationId === input.installed.operationId
    && operation.operationId === input.operationId && profile.targetIdentity === authority.snapshot.targetIdentity
    && original.binding.epoch === operation.workspaceEpoch && prior.candidateId === operation.priorCandidateId
    && original.binding.priorCandidateId === prior.candidateId && prior.version === operation.priorVersion
    && prior.buildVersion === operation.priorBuildVersion
    && input.installed.installedHealth.candidateId === operation.candidateId
    && input.installed.installedHealth.epoch === operation.workspaceEpoch
    && same(input.fullTarget, original.binding.fullTarget)
    && input.fullTarget.candidateId === operation.candidateId && input.fullTarget.version === operation.version
    && input.fullTarget.buildVersion === operation.buildVersion, 'deadline-history-installed-target-changed');
  const terminal = ordinary || interrupted
    ? ordinaryTerminal(request, input, original, json(input.prepared))
    : deadlineTerminal(request, input, original, json(input.prepared));
  // Both observations and the first check use the host clock. Apply the
  // producer's original readiness limits only across the two machine clocks.
  need(Number.isSafeInteger(readiness.observedAtMs) && terminal.observedAtMs <= readiness.observedAtMs
    && readiness.observedAtMs <= output.checks[0].atMs
    && readiness.observedAtMs <= authority.startedAtMs + 30000
    && authority.startedAtMs - readiness.observedAtMs <= 120000, 'deadline-history-observation-order-changed');
}

export function verifyDeadlineDocuments(input, output, check, draftHash) {
  const pair = check('two-current-documents'), reload = check('saved-reply-after-reload');
  const health = input.installed.installedHealth;
  for (const window of [pair.original, pair.opened, reload.before, reload.after]) {
    verifyDocumentIdentity(window.document, health, { route: 'full' });
    need(window.epoch === health.epoch && Number.isFinite(window.timeOrigin) && window.timeOrigin > 0
      && typeof window.reducedMotion === 'boolean', 'deadline-window-identity-changed');
  }
  need(pair.count === 2 && pair.original.timeOrigin !== pair.opened.timeOrigin && pair.draftSha256 === draftHash
    && same(pair.original, reload.before) && reload.after.timeOrigin > reload.before.timeOrigin
    && same(reload.before.document, reload.after.document) && same(reload.reply, check('existing-saved-reply-visible'))
    && reload.screenshotSha256 === output.screenshot.sha256
    && output.checks.every((c, i) => !i || c.atMs >= output.checks[i - 1].atMs), 'deadline-current-pair-or-reload-changed');
}
