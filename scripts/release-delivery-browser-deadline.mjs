/** Read-only evidence for a fully installed release whose original browser expired. */
import { isDeepStrictEqual as same } from 'node:util';
import { readEvidenceFile, sha256 } from './release-plan.mjs';
import { verifyHistoricalStartAdmission } from './release-storage-default.mjs';
import { dirname, resolve } from 'node:path';
import { canonicalBrowser, fullRemoteWindowMs, verifyRemoteWindow, verifyRetainedPreparation } from './release-delivery-browser-primitives.mjs';
import { firstSessionTerminal } from './release-first-session-terminal.mjs';
import { FIRST_SESSION_BRANCH } from './release-first-session-policy.mjs';

export const DEADLINE_SCOPE = 'current-installed-browser-deadline-recovery';
export const DEADLINE_BRANCH = 'operator/faster-updates-installed-browser';
export const DEADLINE_REASON = 'browser-original-deadline-exhausted';
const need = (value, reason) => { if (!value) throw Error(reason); };
const json = ref => JSON.parse(readEvidenceFile(ref, { maximum: 8 * 1024 ** 2 }));
const hash = value => sha256(canonicalBrowser(value));

export const deadlineRequest = request => Boolean(request.failure?.response);

export function originalBrowserSession(binding) {
  return Object.hasOwn(binding, 'sessionId') ? binding.sessionId : binding.operationId;
}

// The worker clears its heartbeat interval before closing Chromium. A final
// pre-close heartbeat cannot certify process exit. Require a separately
// captured PID set, actual exits and manager records from this same unit.
function verifyProcessExit(report, worker, deadline, closed, observed) {
  const data = json(report.processExit);
  need(data.exitCode === 0 && readEvidenceFile(data.stderr).length === 0, 'deadline-exit-probe-failed');
  const rows = readEvidenceFile(data.stdout).toString('utf8').trim().split(/\r?\n/).map(s => JSON.parse(s));
  need(same(rows.map(r => r.kind), ['running', 'edge', 'end', 'events']), 'deadline-exit-samples-required');
  const [start, edge, end, events] = rows;
  const { unit, invocation, tracked } = start;
  const { pid, operationId } = worker;
  const sorted = numbers => [...numbers].sort((a, b) => a - b);
  need(unit === 'nova-browser-' + operationId + '.service' && /^[a-f0-9]{32}$/.test(invocation)
    && [start.atMs, edge.atMs, deadline, closed.atMs, end.atMs, events.atMs, observed]
      .every((v, i, a) => Number.isSafeInteger(v) && (!i || v >= a[i-1]))
    && deadline - edge.atMs <= 5000 && end.atMs - deadline <= 10000
    && tracked.length > 1 && tracked.every(p => Number.isSafeInteger(p) && p > 1)
    && new Set(tracked).size === tracked.length && tracked.includes(pid)
    && [start, edge].every(({ manager, kernel }) => manager.InvocationID === invocation
      && manager.ControlGroup === '/system.slice/' + unit && manager.ActiveState === 'active'
      && manager.SubState === 'running' && manager.MainPID === String(pid)
      && same(sorted(kernel['cgroup.procs'].split('\n').map(Number)), sorted(tracked))),
    'deadline-process-identity-changed');
  const last = end.lastCgroup;
  need(same(end.stillTracked, []) && same(sorted(end.exited.map(p => p.pid)), sorted(tracked))
    && end.exited.every(p => Number.isSafeInteger(p.atMs) && p.atMs >= deadline && p.atMs <= end.atMs
      && (p.pid !== pid || p.atMs >= closed.atMs))
    && last['cgroup.procs'] === '' && /^populated 0$/m.test(last['cgroup.events'])
    && last['memory.peak'] === String(closed.memory.peakBytes)
    && last['memory.max'] === String(closed.memory.maxBytes)
    && last['memory.events'] === closed.memory.events.trim()
    && end.manager.ActiveState === 'inactive' && end.manager.SubState === 'dead' && end.manager.MainPID === '0',
    'deadline-process-exit-incomplete');
  const timedOut = events.records.filter(r => r.UNIT_RESULT === 'timeout');
  need(events.managerStatus === 0 && timedOut.length === 1
    && events.records.some(r => r.markers.includes('runtime') && r.markers.includes('time limit'))
    && events.records.every(r => r._PID === '1' && r.UNIT === unit && r.INVOCATION_ID === invocation
      && /^\d+$/.test(r.__REALTIME_TIMESTAMP) && Number(r.__REALTIME_TIMESTAMP) >= deadline * 1000
      && Number(r.__REALTIME_TIMESTAMP) <= events.atMs * 1000),
    'deadline-manager-timeout-evidence-required');
}

// All terminal files are from the maintained status transport. No new files
// are added to the expired session and no failed checkpoint is overwritten.
export function deadlineTerminal(request, input, original, prepared) {
  if (request.firstSession) return firstSessionTerminal(request,input,original,prepared);
  const { response, observation, review } = request.failure;
  const transport = json(response), report = json(review);
  const { transportElapsedMs, ...status } = json(observation);
  const id = input.operationId, { binding, startedAtMs, deadlineAtMs } = original;
  verifyRemoteWindow(binding);
  verifyRetainedPreparation(binding, prepared);
  need(request.operationId === id && id === binding.operationId && id !== request.sessionId
    && binding.route === 'full' && binding.options.mode === 'remote'
    && !Object.hasOwn(binding, 'sessionId') && !binding.publicationContinuation && !binding.browserPredecessor
    && binding.windowPolicy?.kind === 'one-prior-then-two-targets'
    && binding.windowPolicy.priorCandidateId === binding.priorCandidateId
    && binding.windowPolicy.targetCandidateId === input.installed.installedHealth.candidateId
    && binding.options.timeoutMs === fullRemoteWindowMs && deadlineAtMs === startedAtMs + binding.options.timeoutMs,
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
    && heartbeat.operationId === id && heartbeat.transport === 'remote-direct' && heartbeat.tunnelAlive === true
    && typeof heartbeat.browserAlive === 'boolean' && heartbeat.browserAlive === report.browserAliveAtLastHeartbeat
    && Number.isSafeInteger(heartbeat.atMs) && heartbeat.atMs >= prepared.startedAtMs
    && heartbeat.atMs <= failed.atMs && failed.atMs - heartbeat.atMs <= 5000,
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
  verifyProcessExit(report, worker, deadlineAtMs, closed, status.observedAtMs);
  return { filesSha256: hash(files), observedAtMs: status.observedAtMs };
}

export function verifyExpiredWindow(journal, request, browser, grant, now) {
  const id = request.operationId, input = browser.input;
  const original = json(input.original), prepared = json(input.prepared);
  const reviewed = deadlineTerminal(request, input, original, prepared);
  need(grant === null && journal.deliveryOriginalOperatorContinuation(id) === null
    && journal.deliveryOperatorContinuation(id) === null,
    'deadline-original-start-without-continuation-required');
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
  need(same(request.firstSession,proof.firstSession)
    && (request.firstSession ? deadline && proof.snapshot.previousGrantSha256 !== null
      && Object.values(proof.operator.sources).every(s=>s.branch===FIRST_SESSION_BRANCH)
      && json(request.firstSession).proof.snapshot.previousGrantSha256===proof.snapshot.previousGrantSha256
      : deadline === (proof.snapshot.previousGrantSha256 === null))
    && deadline === (proof.acceptanceScope === DEADLINE_SCOPE)
    && (!deadline || (!request.correction && proof.mailActivityPolicy === 'blocked'
      && proof.mailFunctionalityCoverage === 'unverified'
      && proof.browserKey === proof.snapshot.browserKey && proof.browserInputSha256 === proof.snapshot.browserInputSha256
      && same(proof.plan, request.admission?.plan) && same(proof.operator.sources, request.operatorSources))),
    'deadline-proof-request-mismatch');
}

// The ordinary route has no continuation grant. Require the first launch and
// its actual storage admission, not any grant created after the operation.
export function verifyOrdinaryStart(journal, request, descriptor, session, launcher, intent) {
  const id = request.operationId;
  verifyHistoricalStartAdmission(session, launcher, request, journal.directory);
  const delivery = json(session.request), issued = session.issuedAtMilliseconds;
  const dispatch = json(session.dispatch);
  const entry = delivery.deliveryEntry;
  const original = json(journal.deliveryPhase(id, 'browser').input.original);
  const observation = dirname(request.owner.intent.path);
  const root = dirname(dirname(observation));
  need(session.operationId === id && session.kind === 'nova-storage-default-session'
    && session.mode === 'start' && !Object.hasOwn(session, 'operatorContinuation')
    && session.adapterIdentity === descriptor.adapterIdentity
    && same(session.sourceGraph, request.historical.manifest)
    && same(journal.normalizedDeliveryDescriptor(json(session.descriptor), session.descriptor.path), descriptor) && delivery.operationId === id
    && Number.isSafeInteger(issued) && issued <= original.startedAtMs
    && same(session.observationIntent, request.owner.intent)
    && same(session.argv, intent.argv) && same(session.request, intent.request)
    && intent.sameReleaseOperation === true && same(delivery.node, json(descriptor.target).artifactTools.node)
    && same(session.argv, [delivery.node.path, entry.path, 'start', journal.directory, session.descriptor.path])
    && resolve(entry.path) === resolve(request.historical.root, 'scripts', 'release-deliver.mjs')
    && same(launcher.entry, entry) && launcher.mode === 'start' && resolve(launcher.cwd) === resolve(request.historical.root)
    && resolve(observation) === resolve(root, 'observations', 'observation-0001')
    && resolve(session.dispatch.path) === resolve(root, 'release-dispatch.json')
    && dispatch.automaticNewOperationPermitted === false && Number.isSafeInteger(dispatch.startedAtMilliseconds)
    && dispatch.startedAtMilliseconds <= issued && same(dispatch.request, session.request),
    'deadline-original-start-admission-required');
  for (const ref of [entry, session.config, session.sourceGraph, session.sourceReview,
    session.storageReview, session.initialization, delivery.releaseInput, delivery.storageBudget]) {
    readEvidenceFile(ref, { maximum: 8 * 1024 ** 2 });
  }
}
