/** Read-only evidence for a fully installed release whose original browser expired. */
import { isDeepStrictEqual as same } from 'node:util';
import { readEvidenceFile, sha256 } from './release-plan.mjs';
import { canonicalBrowser } from './release-delivery-browser-primitives.mjs';

export const DEADLINE_SCOPE = 'current-installed-browser-deadline-recovery';
export const DEADLINE_BRANCH = 'operator/project-focus-installed-browser';
export const DEADLINE_REASON = 'browser-original-deadline-exhausted';
const need = (value, reason) => { if (!value) throw Error(reason); };
const json = ref => JSON.parse(readEvidenceFile(ref, { maximum: 8 * 1024 ** 2 }));
const hash = value => sha256(canonicalBrowser(value));

export const deadlineRequest = request => Boolean(request.failure?.response);

export function originalBrowserSession(binding) {
  return Object.hasOwn(binding, 'sessionId') ? binding.sessionId : binding.operationId;
}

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

export function deadlineGrant(journal, request, browser, grant, now) {
  const id = request.operationId, input = browser.input;
  const original = json(input.original), prepared = json(input.prepared);
  const reviewed = deadlineTerminal(request, input, original, prepared);
  const admission = journal.deliveryReturnedRehearsalAdmission(id);
  need(grant?.proof.kind === 'nova-same-schema-returned-rehearsal-grant'
    && same(grant, journal.deliveryOriginalOperatorContinuation(id))
    && !grant.proof.browserWindowRecovery && !grant.proof.browserReservation && !grant.proof.successor
    && grant.proof.originalHistoryPreserved === true && grant.proof.automaticRenewal === false
    && admission?.admission.grantSha256 === grant.sha256 && admission.eventId > grant.eventId
    && same(admission.admission.session, request.owner.session)
    && admission.recordedAtMs <= original.startedAtMs && grant.proof.expiresAtMs >= original.deadlineAtMs,
    'deadline-original-admitted-grant-required');
  const confirmed = journal.deliveryPhase(id, 'assistant');
  need(confirmed?.state === 'completed' && confirmed.current.observedAtMs >= original.deadlineAtMs
    && browser.createdAtMs >= confirmed.current.observedAtMs && browser.current.observedAtMs >= browser.createdAtMs
    && browser.current.observedAtMs <= reviewed.observedAtMs && reviewed.observedAtMs <= now
    && browser.current.key === browser.key && browser.externalId === id
    && browser.state === 'gap' && browser.current.reason === DEADLINE_REASON
    && browser.current.receipt === null && browser.current.output === null,
    'deadline-late-confirmation-and-original-gap-required');
}

export function verifyRecoveryScope(request, proof) {
  const deadline = deadlineRequest(request);
  need(deadline === (proof.acceptanceScope === DEADLINE_SCOPE)
    && (!deadline || (!request.correction && proof.mailActivityPolicy === 'blocked'
      && proof.mailFunctionalityCoverage === 'unverified'
      && proof.browserKey === proof.snapshot.browserKey && proof.browserInputSha256 === proof.snapshot.browserInputSha256
      && same(proof.plan, request.admission?.plan) && same(proof.operator.sources, request.operatorSources))),
    'deadline-proof-request-mismatch');
}
