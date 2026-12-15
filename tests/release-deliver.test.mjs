import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { fullHostIdentity, fullPollIdentity } from '../scripts/release-delivery-full-host.mjs';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ReleaseJournal } from '../scripts/release-coordinate.mjs';
import { ensureDeliverySchema, DELIVERY_PHASES } from '../scripts/release-delivery-journal.mjs';
import { sha256 } from '../scripts/release-plan.mjs';
import { stepDelivery, deliver } from '../scripts/release-deliver.mjs';
import { chooseDeliveryRoute, createSourceAdapter, fixedCommand } from '../scripts/release-delivery-adapters.mjs';
import { createCiAdapter } from '../scripts/release-delivery-ci-adapter.mjs';
import { createCoordinatorInstallationAdapter } from '../scripts/release-delivery-install.mjs';
import { verificationOnce } from '../scripts/release-verification-pass.mjs';
import { createFullPublicationAdapter } from '../scripts/release-delivery-full-publication.mjs';

const digest = text => sha256(String(text));
const root = fileURLToPath(new URL('../support/fixtures', import.meta.url)); if (!existsSync(root)) mkdirSync(root);
const targetPath = join(root, 'synthetic-target.json'); writeFileSync(targetPath, '{"fixture":true}\n');
const target = { path: targetPath, sha256: sha256(readFileSync(targetPath)) };
const baseline = readFileSync(new URL('../scripts/release-coordinate.mjs', import.meta.url), 'utf8');
const baseSchema = baseline.match(/this\.db\.exec\(`(PRAGMA journal_mode=WAL;[\s\S]+?PRAGMA user_version=1; COMMIT;)`\);/)[1].replace('${APPLICATION_ID}', String(0x4e56524c));
function fixture(t, overrides = {}) {
  const journal = Object.create(ReleaseJournal.prototype); journal.db = new DatabaseSync(':memory:'); journal.readOnly = false; journal.directory = root;
  journal.db.exec(baseSchema); t.after(() => journal.close());
  const now = 1791406800000, id = randomUUID();
  const operation = { id, stage: 'draft', candidateId: null, publicCandidateId: null, priorCandidateId: digest('prior'), workspaceEpoch: randomUUID(), version: '2.3.1', buildVersion: '1.0.288',
    agentVersion: '2026.9.8', priorAgentVersion: '2026.9.8', sourceCommits: { private: 'a'.repeat(40), public: 'b'.repeat(40) }, bundleSha256: null, trustedPublicKeySha256: digest('public-key'), changeClass: 'application', helperHashes: null };
  const original = { id: randomUUID(), step: 'total', issuedAtMs: now, remainingMs: [10000, 20000], confidence: 'low', basis: 'Synthetic bound.', reason: 'Original estimate.', nextCheckpointAtMs: now + 300000 };
  const descriptor = { format: 1, operation, sources: { private: { root: '/private', repository: 'Example/Private', commit: operation.sourceCommits.private, baseCommit: 'c'.repeat(40), branch: 'main' },
    public: { root: '/public', repository: 'Example/Public', commit: operation.sourceCommits.public, baseCommit: 'd'.repeat(40), branch: 'main' } }, target,
    targetIdentity: digest('target'), adapterIdentity: digest('registry'), timeline: { startedAtMs: now, original, revisions: [], reviews: [], lastCheckpointAtMs: now }, ...overrides };
  journal.initializeDelivery(descriptor, now); return { journal, descriptor, id, now };
}
function syntheticRegistry(f, behaviors = {}) {
  const counts = {}, keys = {};
  const registry = { identity: async () => f.descriptor.adapterIdentity, targetIdentity: async () => f.descriptor.targetIdentity,
    adapter(phase) {
      if (behaviors[phase] === null) return null;
      const input = async () => ({ phase, source: f.descriptor.operation.sourceCommits });
      const run = mode => async context => {
        counts[`${phase}:${mode}`] = (counts[`${phase}:${mode}`] ?? 0) + 1; (keys[phase] ??= []).push(context.intent.key);
        if (behaviors[phase]?.[mode]) return behaviors[phase][mode](context);
        return { state: 'completed', externalId: `${phase}-original`, reason: 'fixture-completed', receipt: null, output: { phase } };
      };
      return { input, validate: async () => {}, execute: run('execute'), observe: run('observe'), verify: async () => {} };
    } };
  return { registry, counts, keys };
}
const observation = (intent, state, externalId = null) => ({ key: intent.key, state, externalId, reason: `fixture-${state}`, receipt: null, output: state === 'completed' ? { done: true } : null });

test('real delivery step gives browser input the original journal before reservation and retains its input on resume',async t=>{
 const f=fixture(t),g=syntheticRegistry(f),original=g.registry.adapter;let inputs=0;
 g.registry.adapter=(phase,...args)=>{
  const a=original.call(g.registry,phase,...args);
  if(phase==='browser')a.input=async context=>{
   inputs++;assert.equal(context.journal,f.journal);assert.equal(context.journal.directory,root);
   assert.equal(context.descriptor.operation.id,f.id);assert.equal(context.prior.assistant.phase,'assistant');
   assert.equal(context.journal.deliveryPhase(f.id,'browser'),null);
   return {phase,journalDirectory:context.journal.directory,operationId:context.descriptor.operation.id};
  };
  return a;
 };
 assert.equal((await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+1})).complete,true);
 assert.deepEqual(f.journal.deliveryPhase(f.id,'browser').input,{phase:'browser',journalDirectory:root,operationId:f.id});
 assert.equal((await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+2})).complete,true);
 assert.equal(inputs,1);assert.equal(g.counts['browser:execute'],1);assert.equal(g.counts['browser:observe'],undefined);
});

test('real journal prerequisite sweeps share validate/verify bytes, but each child and resume rechecks',async t=>{
 const f=fixture(t),g=syntheticRegistry(f),namespaces=new Map(),counts=new Map(),snapshots=[];
 const artifact=join(root,'verification-sweep-'+f.id);writeFileSync(artifact,'original');
 const adapter=g.registry.adapter.bind(g.registry);let children=0;
 g.registry.adapter=(phase,...args)=>{
  const a=adapter(phase,...args);if(!namespaces.has(phase))namespaces.set(phase,{});
  const pure=c=>verificationOnce(c,namespaces.get(phase),{descriptor:c.descriptor,input:c.input??c.intent.input,journalDirectory:c.journal.directory},()=>{
   counts.set(phase,(counts.get(phase)??0)+1);assert.equal(readFileSync(artifact,'utf8'),'original');return true;
  });
  a.validate=pure;a.verify=(_value,c)=>pure(c);
  if(phase==='publication')a.execute=async c=>{
   counts.clear();await c.beforeNewEffect();snapshots.push(Object.fromEntries(counts));children++;
   counts.clear();await c.beforeNewEffect();snapshots.push(Object.fromEntries(counts));children++;
   writeFileSync(artifact,'changed');
   await c.beforeNewEffect();throw Error('must not reach a third effect');
  };
  return a;
 };
 const result=await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+1});
 assert.equal(result.complete,false);assert.equal(children,2);assert.equal(snapshots.length,2);
 for(const snapshot of snapshots){assert.ok(Object.keys(snapshot).length>5);assert.ok(Object.values(snapshot).every(n=>n===1),JSON.stringify(snapshot));}
 const before=counts.get('private-source');await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+2});
 assert.equal(counts.get('private-source'),before+1);assert.equal(children,2);
 assert.equal(f.journal.deliveryPhase(f.id,'private-source').validation.state,'failed');
});

test('additive schema preserves version-one coordinator records and refuses changed descriptors', t => {
  const f = fixture(t); const oldCount = f.journal.db.prepare('SELECT count(*) AS n FROM operations').get().n;
  assert.equal(f.journal.db.prepare('PRAGMA user_version').get().user_version, 1); ensureDeliverySchema(f.journal);
  assert.equal(f.journal.db.prepare('SELECT count(*) AS n FROM operations').get().n, oldCount);
  assert.equal(f.journal.initializeDelivery(f.descriptor, f.now).operationId, f.id);
  assert.throws(() => f.journal.initializeDelivery({ ...f.descriptor, adapterIdentity: digest('changed') }, f.now), /existing-delivery-input-changed/);
  assert.equal(f.journal.deliveryStatus(f.id, f.now + 123).elapsedMs, 123);
});
test('crash after reservation resumes original key by observation with no dispatch', async t => {
  const f = fixture(t), g = syntheticRegistry(f), phase = 'private-source';
  const reserved = f.journal.reserveDeliveryPhase(f.id, phase, { phase, source: f.descriptor.operation.sourceCommits }, f.now);
  const result = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now + 1 });
  assert.equal(result.complete, true); assert.equal(g.counts[`${phase}:execute`], undefined); assert.equal(g.counts[`${phase}:observe`], 1);
  assert.deepEqual(g.keys[phase], [reserved.intent.key]);
});
test('lost response never repeats publication or Assistant effects and retains original identities', async t => {
  for (const phase of ['publication', 'installation', 'assistant']) {
    const f = fixture(t), g = syntheticRegistry(f, { [phase]: { execute: async () => { throw Error('lost-response'); } } });
    const first = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now + 1 });
    assert.equal(first.complete, false); assert.equal(first.phases.find(p => p.phase === phase).state, 'uncertain');
    const second = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now + 2 });
    assert.equal(second.complete, true); assert.equal(g.counts[`${phase}:execute`], 1); assert.equal(g.counts[`${phase}:observe`], 1);
    assert.equal(new Set(g.keys[phase]).size, 1);
  }
});
test('both CI observations complete; one failure prevents artifacts and every dependent action', async t => {
  const f = fixture(t), g = syntheticRegistry(f, { 'private-ci': { execute: async () => ({ state: 'failed', externalId: 'failed-run:1', reason: 'canonical-ci-failed', receipt: null, output: null }) } });
  const r = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now });
  assert.equal(r.complete, false); assert.equal(g.counts['public-ci:execute'], 1); assert.equal(g.counts['artifacts:execute'], undefined);
});
test('conflicting operation cannot reserve the target and missing browser remains an acceptance gap', async t => {
  const f = fixture(t), changed = structuredClone(f.descriptor); changed.operation.id = randomUUID();
  assert.throws(() => f.journal.initializeDelivery(changed, f.now), /UNIQUE constraint failed/);
  const g = syntheticRegistry(f, { browser: null }); const r = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now });
  assert.equal(r.complete, false); assert.equal(r.acceptanceGap, 'missing-browser-adapter');
  assert.equal(r.phases.find(p => p.phase === 'assistant').state, 'completed');
  assert.throws(() => f.journal.completeDelivery(f.id, f.now), /acceptance-incomplete/);
});

test('read-only admission finishes after prerequisites and before a new parent reservation',async t=>{
  const f=fixture(t),g=syntheticRegistry(f),original=g.registry.adapter;let attempts=0;
  g.registry.adapter=(phase,...args)=>{
    const a=original.call(g.registry,phase,...args);
    if(phase==='installation')a.admit=async context=>{
      attempts++;assert.equal(context.journal.deliveryPhase(f.id,'installation'),null);
      assert.equal(context.journal.deliveryPhase(f.id,'publication').state,'completed');
      if(attempts===1)throw Error('fresh-readonly-capacity-unavailable');
      return {...context.input,admission:{fixtureOnly:true}};
    };
    return a;
  };
  await assert.rejects(stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+1}),/fresh-readonly-capacity-unavailable/);
  assert.equal(f.journal.deliveryPhase(f.id,'installation'),null);assert.equal(g.counts['installation:execute'],undefined);
  assert.equal((await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+2})).complete,true);
  assert.equal(g.counts['publication:execute'],1);assert.equal(g.counts['installation:execute'],1);assert.equal(attempts,2);
  assert.equal(f.journal.deliveryPhase(f.id,'installation').input.admission.fixtureOnly,true);
  await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+3});assert.equal(attempts,2);
});

test('unknown original parent never receives another admission or effect dispatch',async t=>{
  const f=fixture(t),g=syntheticRegistry(f,{installation:{execute:async()=>{throw Error('original-response-lost');}}}),original=g.registry.adapter;let admissions=0;
  g.registry.adapter=(phase,...args)=>{const a=original.call(g.registry,phase,...args);if(phase==='installation')a.admit=async c=>{admissions++;return c.input;};return a;};
  await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+1});const key=f.journal.deliveryPhase(f.id,'installation').key;
  await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+2});
  assert.equal(admissions,1);assert.equal(g.counts['installation:execute'],1);assert.equal(g.counts['installation:observe'],1);
  assert.equal(f.journal.deliveryPhase(f.id,'installation').key,key);
});
test('wrong target, changed helper and corrupt retained input stop before producers', async t => {
  const f = fixture(t), g = syntheticRegistry(f); g.registry.targetIdentity = async () => digest('wrong');
  await assert.rejects(stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now }), /target-changed/); assert.deepEqual(g.counts, {});
  g.registry.targetIdentity = async () => f.descriptor.targetIdentity; g.registry.identity = async () => digest('wrong');
  await assert.rejects(stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now }), /adapter-changed/);
  f.journal.db.prepare("UPDATE deliveries SET descriptor_json='{}' WHERE id=?").run(f.id);
  assert.throws(() => f.journal.deliveryStatus(f.id, f.now), /record-hash-mismatch/);
});
test('external IDs, terminal evidence and original deadlines survive repeated resumes', t => {
  const f = fixture(t), r = f.journal.reserveDeliveryPhase(f.id, 'installation', { immutable: true }, f.now);
  f.journal.recordDeliveryObservation(f.id, 'installation', observation(r.intent, 'running', 'job1'), f.now + 1);
  assert.throws(() => f.journal.recordDeliveryObservation(f.id, 'installation', observation(r.intent, 'running', 'job2'), f.now + 2), /external-job-identity-changed/);
  f.journal.recordDeliveryObservation(f.id, 'installation', observation(r.intent, 'completed', 'job1'), f.now + 2);
  f.journal.recordDeliveryObservation(f.id, 'installation', observation(r.intent, 'uncertain'), f.now + 3);
  assert.equal(f.journal.deliveryPhase(f.id, 'installation').state, 'completed');
  const status = f.journal.deliveryStatus(f.id, f.now + 100000); assert.equal(status.originalDeadlineAtMs, f.now + 20000);
  assert.deepEqual(status.originalEstimate, f.descriptor.timeline.original);
  assert.throws(() => f.journal.reserveDeliveryPhase(f.id, 'installation', { immutable: false }, f.now + 4), /phase-input-changed/);
});
test('partial observation window returns resumable state without resetting elapsed time', async t => {
  const f = fixture(t); let now = f.now; const g = syntheticRegistry(f, { 'private-ci': { execute: async () => ({ state: 'running', externalId: 'run1:1', reason: 'canonical-ci-running', receipt: null, output: null }),
    observe: async () => ({ state: 'running', externalId: 'run1:1', reason: 'canonical-ci-running', receipt: null, output: null }) } });
  const r = await deliver(f.journal, f.id, g.registry, { clock: () => now, wait: async ms => { now += ms; }, invocationMs: 5, pollMs: 1 });
  assert.equal(r.elapsedMs, 5); assert.equal(r.complete, false); assert.equal(g.counts['private-ci:execute'], 1); assert.equal(g.counts['private-ci:observe'], 5);
});
test('format-two React-compatible artifacts select frontend; backend/dependency/shared changes and legacy capsules select full', () => {
  const item = { frontendCompatibility: { format: 2, eligibility: 'client-behavior', serviceInputsSha256: digest('same') }, appId: 'nova', apiVersion: 1, schemaVersion: 55 };
  assert.equal(chooseDeliveryRoute({ base: item, target: structuredClone(item), publicBase: item, publicTarget: item }), 'frontend');
  for (const change of ['backend', 'dependency', 'shared-contract']) {
    const target = structuredClone(item); target.frontendCompatibility.serviceInputsSha256 = digest(change);
    assert.equal(chooseDeliveryRoute({ base: item, target, publicBase: item, publicTarget: item }), 'full');
  }
  const legacy = structuredClone(item); legacy.frontendCompatibility.format = 1;
  assert.equal(chooseDeliveryRoute({ base: legacy, target: item, publicBase: item, publicTarget: item }), 'full');
});
test('actual source adapter validates frozen sources and reconciles lost push without a second push', async t => {
  const f = fixture(t); let pushed = false, pushes = 0; const command = async (_bin, args) => {
    if (args.includes('get-url')) return 'https://github.com/Example/Private.git\n';
    if (args.includes('rev-parse')) return args.at(-1).replace('^{commit}', '') + '\n';
    if (args.includes('merge-base')) return '';
    if (args.includes('push')) { pushes++; pushed = true; throw Error('lost-transport-response'); }
    if (args.includes('ls-remote')) return `${pushed ? 'a' : 'c'}`.repeat(40) + '\trefs/heads/main\n';
    throw Error('unexpected command');
  };
  const a = createSourceAdapter('private', command, { git: target, python: target, gitExecPath: root });
  const input = await a.input({ descriptor: f.descriptor }); await a.validate({ descriptor: f.descriptor, input });
  const intent = f.journal.reserveDeliveryPhase(f.id, 'private-source', input, f.now).intent;
  await assert.rejects(a.execute({ intent }), /lost-transport-response/); const r = await a.observe({ intent });
  assert.equal(r.state, 'completed'); assert.equal(pushes, 1);
});

test('draft attaches to the unchanged frozen coordinator only with original source, target and timeline', t => {
  const f = fixture(t), helperNames = ['install.py', 'recovery.py', 'codex_log_retention.py', 'app_dependencies.py', 'workspace_key.py', 'verify-session-bindings.mjs', 'operator_rehearsal.py'];
  const operation = { ...f.descriptor.operation, stage: 'frozen', candidateId: digest('candidate'), publicCandidateId: digest('public-candidate'), bundleSha256: digest('bundle'), helperHashes: Object.fromEntries(helperNames.map(n => [n, digest(n)])) };
  const d = { format: 1, input: { format: 1, operation, timeline: f.descriptor.timeline, evidence: {}, remainingEstimates: {} }, adapter: { transport: target, installSpec: target } };
  const description = { identity: digest('adapter'), scopeIdentity: f.descriptor.targetIdentity };
  assert.throws(() => f.journal.attachDeliveryCoordinator(f.id, d, { ...description, scopeIdentity: digest('other') }, f.now), /target-changed/);
  const changed = structuredClone(d); changed.input.operation.sourceCommits.public = 'e'.repeat(40);
  assert.throws(() => f.journal.attachDeliveryCoordinator(f.id, changed, description, f.now));
  const frozen = f.journal.attachDeliveryCoordinator(f.id, d, description, f.now);
  assert.equal(frozen.operationId, f.id); assert.equal(f.journal.load(f.id).input.operation.candidateId, operation.candidateId);
  assert.equal(f.journal.loadDelivery(f.id).descriptor.operation.stage, 'draft');
  const rows = f.journal.db.prepare('SELECT * FROM operations').all(); const checkpoints = f.journal.db.prepare('SELECT * FROM checkpoints').all();
  ensureDeliverySchema(f.journal); assert.deepEqual(f.journal.db.prepare('SELECT * FROM operations').all(), rows); assert.deepEqual(f.journal.db.prepare('SELECT * FROM checkpoints').all(), checkpoints);
});
test('overdue deadlines stop new effects, allow observation, and cannot be reset by a newer forecast', async t => {
  const f = fixture(t), g = syntheticRegistry(f), deadline = f.now + 20000;
  await assert.rejects(stepDelivery(f.journal, f.id, g.registry, { clock: () => deadline + 1 }), /overrun-review-required/); assert.deepEqual(g.counts, {});
  const timeline = structuredClone(f.descriptor.timeline); timeline.original.issuedAtMs = deadline;
  assert.throws(() => f.journal.checkpointDelivery(f.id, timeline, deadline + 1), /original-estimate-reset/);
  const good = structuredClone(f.descriptor.timeline); good.lastCheckpointAtMs = deadline + 1;
  good.revisions.push({ ...good.original, id: randomUUID(), issuedAtMs: deadline + 1, nextCheckpointAtMs: deadline + 300001 });
  f.journal.checkpointDelivery(f.id, good, deadline + 1);
  assert.equal(f.journal.deliveryStatus(f.id, deadline + 1).eta.dueReviews.length, 1);
  good.reviews.push({ deadlineId: good.original.id, reviewedAtMs: deadline + 2, action: 'change-approach', reason: 'Synthetic evidence-supported correction.', evidenceSha256: digest('evidence') });
  f.journal.checkpointDelivery(f.id, good, deadline + 2);
  assert.equal(f.journal.deliveryStatus(f.id, deadline + 2).eta.dueReviews.length, 0);
});
test('known missing producer integration stops before source publication', async t => {
  const f = fixture(t), g = syntheticRegistry(f); g.registry.preflight = async () => ['retained-artifact-producer-not-integrated'];
  const result = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now });
  assert.equal(result.complete, false); assert.deepEqual(g.counts, {}); assert.equal(result.integrationGaps[0], 'retained-artifact-producer-not-integrated');
});

test('reviewed changed approach permits a new reservation after two misses while retaining the journal history', t => {
  const f = fixture(t), timeline = structuredClone(f.descriptor.timeline), at = f.now + 50000;
  timeline.revisions.push({ ...timeline.original, id: randomUUID(), issuedAtMs: f.now + 30000,
    remainingMs: [1, 2], nextCheckpointAtMs: f.now + 330000 });
  timeline.lastCheckpointAtMs = at;
  f.journal.checkpointDelivery(f.id, timeline, at);
  assert.throws(() => f.journal.reserveDeliveryPhase(f.id, 'private-source', { testOnly: true }, at), /overrun-review-required/);
  const originalBefore = f.journal.deliveryStatus(f.id, at).originalEstimate;
  timeline.reviews.push({ deadlineId: timeline.original.id, reviewedAtMs: at + 1, action: 'continue-observing',
    reason: 'Earlier miss retained.', evidenceSha256: digest('original-evidence') },
  { deadlineId: timeline.revisions[0].id, reviewedAtMs: at + 1, action: 'change-approach',
    reason: 'New tested correction reviewed before the first effect.', evidenceSha256: digest('new-correction-evidence') });
  timeline.lastCheckpointAtMs = at + 1; f.journal.checkpointDelivery(f.id, timeline, at + 1);
  const reserved = f.journal.reserveDeliveryPhase(f.id, 'private-source', { testOnly: true }, at + 1);
  assert.equal(reserved.newlyReserved, true);
  const status = f.journal.deliveryStatus(f.id, at + 1);
  assert.equal(status.eta.deadlineMisses.total, 2); assert.deepEqual(status.eta.suspendNewAttemptsFor, []);
  assert.deepEqual(status.originalEstimate, originalBefore); assert.equal(status.complete, false);
  assert.equal(f.journal.reserveDeliveryPhase(f.id, 'private-source', { testOnly: true }, at + 2).newlyReserved, false);
});
test('CI adapter binds maintained helper and configured tools and rejects a replacement attempt', async t => {
  const f = fixture(t), tools = { git: target, python: target, gitExecPath: root };
  const a = createCiAdapter('private', { tools, command: async () => { throw Error('must-not-execute'); }, validateTools: () => {} });
  const input = await a.input({ descriptor: f.descriptor });
  assert.deepEqual(input.tools, tools); assert.equal(Object.keys(input.helperHashes).length, 2);
  const intent = f.journal.reserveDeliveryPhase(f.id, 'private-ci', input, f.now).intent;
  await assert.rejects(a.verify({ state: 'running', externalId: '123:2' }, { descriptor: f.descriptor, intent: { ...intent, externalId: '123:1' } }), /ci-run-attempt-changed/);
  await assert.rejects(a.validate({ descriptor: f.descriptor, input: { ...input, tools: { ...tools, gitExecPath: '/ambient' } } }), /ci-input-changed/);
});
test('independent source histories and late corrupt artifact references are refused', t => {
  const f = fixture(t), same = structuredClone(f.descriptor); same.sources.public.root = same.sources.private.root;
  assert.throws(() => f.journal.initializeDelivery(same, f.now));
  const intent = f.journal.reserveDeliveryPhase(f.id, 'artifacts', {}, f.now).intent;
  assert.throws(() => f.journal.recordDeliveryObservation(f.id, 'artifacts', { ...observation(intent, 'completed'), receipt: { ...target, sha256: digest('corrupt') } }, f.now), /evidence-hash-changed/);
  assert.equal(f.journal.deliveryPhase(f.id, 'artifacts').state, 'reserved');
});
test('installation bridge never dispatches from an uncertain outer reservation with no coordinator intent', async () => {
  let calls = 0; const adapter = createCoordinatorInstallationAdapter({ resume: async () => { calls++; throw Error('unexpected'); } });
  const result = await adapter.observe({ descriptor: { operation: { id: randomUUID() } }, journal: { intent: () => null } });
  assert.equal(result.state, 'uncertain'); assert.equal(result.reason, 'original-install-reservation-not-recorded'); assert.equal(calls, 0);
});
test('installation bridge observes the original coordinator key and keeps both acceptance results pending', async () => {
  const operationId = randomUUID(), key = randomUUID(), job = randomUUID(); let calls = 0;
  const stored = { state: 'completed', idempotencyKey: key, externalJobId: job, lastObservation: null };
  const adapter = createCoordinatorInstallationAdapter({ resume: async (_directory, id) => { assert.equal(id, operationId); calls++; return { operationId, intent: stored }; } });
  const context = { descriptor: { operation: { id: operationId } }, journal: { directory: 'synthetic-only', intent: () => stored } };
  const result = await adapter.observe(context); await adapter.verify(result, context);
  assert.equal(calls, 1); assert.equal(result.state, 'completed'); assert.equal(result.output.idempotencyKey, key);
  assert.equal(result.output.savedReplyAccepted, false); assert.equal(result.output.browserAccepted, false);
});
test('durable phase intent survives closing and reopening the original SQLite journal file', async t => {
  const f = fixture(t), path = join(root, `journal-${randomUUID()}.sqlite`);
  const original = Object.create(ReleaseJournal.prototype); original.db = new DatabaseSync(path); original.readOnly = false; original.directory = root;
  original.db.exec(baseSchema); original.initializeDelivery(f.descriptor, f.now);
  const reservation = original.reserveDeliveryPhase(f.id, 'private-source', { phase: 'private-source', source: f.descriptor.operation.sourceCommits }, f.now);
  assert.equal(original.db.prepare('PRAGMA synchronous').get().synchronous, 2); assert.equal(original.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal'); original.close();
  const reopened = Object.create(ReleaseJournal.prototype); reopened.db = new DatabaseSync(path); reopened.readOnly = false; reopened.directory = root; t.after(() => reopened.close());
  reopened.db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  const g = syntheticRegistry({ ...f, journal: reopened });
  const result = await stepDelivery(reopened, f.id, g.registry, { clock: () => f.now + 1 });
  assert.equal(result.complete, true); assert.equal(g.counts['private-source:execute'], undefined); assert.equal(g.keys['private-source'][0], reservation.intent.key);
});
test('positive producer verification failure is failed with its exact bounded reason, not transport uncertainty', async t => {
  const f = fixture(t), g = syntheticRegistry(f), original = g.registry.adapter;
  g.registry.adapter = (...args) => { const adapter = original(...args); if (args[0] === 'private-source') adapter.verify = async () => { throw Error('signature-invalid'); }; return adapter; };
  const result = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now });
  const phase = result.phases.find(p => p.phase === 'private-source'); assert.equal(phase.state, 'failed'); assert.equal(phase.reason, 'signature-invalid');
  assert.equal(g.counts['public-source:execute'], undefined); assert.equal(f.journal.deliveryPhase(f.id, 'private-source').current.output.verificationFailed, true);
});
test('rejected producer claims survive durably without admitting their identity or opening their receipt', async t => {
  const f = fixture(t), claim = { state: 'completed', externalId: 'untrusted-new-job-123', reason: 'fixture-completed',
    receipt: { path: 'must-not-open-this-path', sha256: 'invalid-claimed-digest' }, output: { reply: 'x'.repeat(90000) } };
  const g = syntheticRegistry(f, { 'private-source': { execute: async () => claim } }), original = g.registry.adapter;
  g.registry.adapter = (...args) => { const adapter = original(...args); if (args[0] === 'private-source') adapter.verify = async () => { throw Error('receipt-corrupt'); }; return adapter; };
  const result = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now });
  assert.equal(result.phases[0].state, 'failed');
  const phase = f.journal.deliveryPhase(f.id, 'private-source'); assert.equal(phase.externalId, null); assert.equal(phase.current.receipt, null);
  const row = f.journal.db.prepare("SELECT payload_json FROM delivery_events WHERE operation_id=? AND kind='rejected-producer-observation'").get(f.id);
  const evidence = JSON.parse(row.payload_json); assert.equal(evidence.claim.authority, 'untrusted-rejected-producer-claim');
  assert.equal(evidence.claim.externalId.value, claim.externalId); assert.equal(evidence.claim.receipt.path.value, claim.receipt.path);
  assert.equal(evidence.claim.receipt.sha256.value, claim.receipt.sha256); assert.equal(evidence.claim.output.truncated, true);
  assert.ok(row.payload_json.length < 70000);
  await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now + 1 });
  assert.equal(g.counts['private-source:execute'], 1); assert.equal(g.counts['private-source:observe'], undefined);
  assert.equal(g.counts['public-source:execute'], undefined);
});
test('source transport uses only configured executable and rejects changed bytes before commands', async t => {
  const f = fixture(t), seen = [], tools = { git: target, python: target, gitExecPath: root };
  const a = createSourceAdapter('private', async (bin, args, options) => {
    seen.push({ bin, options });
    if (args.includes('get-url')) return 'https://github.com/Example/Private.git';
    if (args.includes('rev-parse')) return args.at(-1).replace('^{commit}', '');
    return '';
  }, tools);
  const input = await a.input({ descriptor: f.descriptor }); await a.validate({ descriptor: f.descriptor, input });
  assert.ok(seen.length > 0 && seen.every(call => call.bin === target.path && call.options.gitExecPath === root));
  const bad = createSourceAdapter('private', async () => { throw Error('must-not-run'); }, { ...tools, git: { ...target, sha256: digest('tampered') } });
  await assert.rejects(bad.validate({ descriptor: f.descriptor, input: await bad.input({ descriptor: f.descriptor }) }), /evidence-hash-changed/);
});
test('rejected replacement identity retains the prior trusted external job and the new untrusted claim', async t => {
  const f = fixture(t), phase = 'private-source', originalIntent = f.journal.reserveDeliveryPhase(f.id, phase, { phase, source: f.descriptor.operation.sourceCommits }, f.now).intent;
  f.journal.recordDeliveryObservation(f.id, phase, observation(originalIntent, 'running', 'original-trusted-job'), f.now);
  const g = syntheticRegistry(f, { [phase]: { observe: async () => ({ state: 'completed', externalId: 'rejected-new-job', reason: 'fixture-completed', receipt: null, output: {} }) } });
  const original = g.registry.adapter;
  g.registry.adapter = (...args) => { const a = original(...args); if (args[0] === phase) a.verify = async () => { throw Error('service-identity-mismatch'); }; return a; };
  await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now + 1 });
  const retained = f.journal.deliveryPhase(f.id, phase); assert.equal(retained.externalId, 'original-trusted-job'); assert.equal(retained.state, 'failed');
  const event = JSON.parse(f.journal.db.prepare("SELECT payload_json FROM delivery_events WHERE operation_id=? AND kind='rejected-producer-observation'").get(f.id).payload_json);
  assert.equal(event.trustedExternalId, 'original-trusted-job'); assert.equal(event.claim.externalId.value, 'rejected-new-job');
  assert.equal(g.counts[`${phase}:execute`], undefined); assert.equal(g.counts[`${phase}:observe`], 1);
});
test('tampered completed receipt blocks resume before dependent effects without repeating the completed producer', async t => {
  const f = fixture(t), g = syntheticRegistry(f, { 'public-source': null }), path = join(root, `completed-${randomUUID()}.json`);
  writeFileSync(path, 'original'); const retained = { path, sha256: sha256(readFileSync(path)) }, original = g.registry.adapter;
  g.registry.adapter = (...args) => { const adapter = original(...args); if (args[0] === 'private-source') {
    const execute = adapter.execute; adapter.execute = async context => ({ ...await execute(context), receipt: retained });
    adapter.verify = async value => { if (value.state === 'completed') { const { readEvidenceFile } = await import('../scripts/release-plan.mjs'); readEvidenceFile(value.receipt); } };
  } return adapter; };
  const first = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now }); assert.equal(first.acceptanceGap, 'missing-public-source-adapter');
  writeFileSync(path, 'tampered'); const resumed = await stepDelivery(f.journal, f.id, g.registry, { clock: () => f.now + 1 });
  const phase = resumed.phases.find(p => p.phase === 'private-source'); assert.equal(phase.state, 'failed'); assert.equal(phase.reason, 'evidence-hash-changed');
  assert.equal(g.counts['private-source:execute'], 1); assert.equal(g.counts['private-source:observe'], undefined); assert.equal(g.counts['public-source:execute'], undefined);
  assert.equal(f.journal.deliveryPhase(f.id, 'private-source').current.state, 'completed');
});
test('one invocation observes CI beyond sixty seconds and completes without manual resume or duplicate effects', async t => {
  const f = fixture(t); let now = f.now;
  const timeline = structuredClone(f.descriptor.timeline); timeline.original.remainingMs = [60000, 120000];
  // A distinct fixture with this original estimate; never rewrite a stored ETA.
  const g = fixture(t, { timeline }); const registry = syntheticRegistry(g, { 'private-ci': {
    execute: async () => ({ state: 'running', externalId: 'run1:1', reason: 'canonical-ci-running', receipt: null, output: null }),
    observe: async () => now - g.now < 65000 ? { state: 'running', externalId: 'run1:1', reason: 'canonical-ci-running', receipt: null, output: null }
      : { state: 'completed', externalId: 'run1:1', reason: 'canonical-ci-passed', receipt: null, output: { runId: 1 } },
  } });
  const result = await deliver(g.journal, g.id, registry.registry, { invocationMs: 120000, pollMs: 5000, clock: () => now, wait: async ms => { now += ms; } });
  assert.equal(result.complete, true); assert.equal(result.elapsedMs, 65000); assert.equal(registry.counts['private-ci:execute'], 1);
  assert.equal(registry.counts['private-ci:observe'], 13); assert.equal(registry.counts['installation:execute'], 1);
});
test('fixed transport accepts only bounded structured producer refusals on its designated exit code', async () => {
  const body = JSON.stringify({ state: 'failed', reason: 'retained-archive-corrupt', receipt: null, output: { verificationFailed: true }, externalId: null });
  const args = ['-e', `process.stdout.write(${JSON.stringify(body)});process.exit(2)`];
  const value = await fixedCommand(process.execPath, args, { acceptJsonFailure: true, maximum: 8192 });
  assert.equal(JSON.parse(value).reason, 'retained-archive-corrupt');
  await assert.rejects(fixedCommand(process.execPath, args, { maximum: 8192 }), /producer-response-unavailable/);
  await assert.rejects(fixedCommand(process.execPath, ['-e', "process.stdout.write('private unstructured details');process.exit(2)"], { acceptJsonFailure: true, maximum: 8192 }), /producer-response-unavailable/);
});
test('fixed transport carries configured Git execution directory into the local child process', async () => {
  const value = await fixedCommand(process.execPath, ['-e', "process.stdout.write(JSON.stringify({git:process.env.GIT_EXEC_PATH,prompt:process.env.GIT_TERMINAL_PROMPT,noReplace:process.env.GIT_NO_REPLACE_OBJECTS}))"], { gitExecPath: root });
  assert.deepEqual(JSON.parse(value), { git: root, prompt: '0', noReplace: '1' });
});
test('one invocation skips repeated completed hashing during polls but rechecks before the next effect', async t => {
  const f = fixture(t), path = join(root, `poll-retained-${randomUUID()}.json`); writeFileSync(path, 'original');
  const receipt = { path, sha256: sha256(readFileSync(path)) }; let now = f.now, hashes = 0, atFirstWait;
  const g = syntheticRegistry(f, { capacity: {
    execute: async () => ({ state: 'running', externalId: 'capacity1', reason: 'fixture-running', receipt: null, output: null }),
    observe: async () => ({ state: now - f.now >= 15000 ? 'completed' : 'running', externalId: 'capacity1', reason: 'fixture-capacity', receipt: null, output: { capacity: true } }),
  } });
  const original = g.registry.adapter;
  g.registry.adapter = (...args) => { const adapter = original(...args); if (args[0] === 'artifacts') {
    const execute = adapter.execute; adapter.execute = async context => ({ ...await execute(context), receipt });
    adapter.verify = async value => { if (value.state === 'completed') { hashes++; const { readEvidenceFile } = await import('../scripts/release-plan.mjs'); readEvidenceFile(value.receipt); } };
  } return adapter; };
  const result = await deliver(f.journal, f.id, g.registry, { invocationMs: 19000, pollMs: 5000, clock: () => now, wait: async ms => {
    if (atFirstWait === undefined) atFirstWait = hashes; else assert.equal(hashes, atFirstWait, 'pure observation must not repeat completed hashing');
    now += ms; if (now - f.now === 15000) writeFileSync(path, 'tampered');
  } });
  assert.equal(result.phases.find(p => p.phase === 'artifacts').state, 'failed');
  assert.equal(result.phases.find(p => p.phase === 'artifacts').reason, 'evidence-hash-changed');
  assert.equal(hashes, atFirstWait + 1);
  assert.equal(g.counts['artifacts:execute'], 1); assert.equal(g.counts['recovery:execute'], undefined);
});


test('unknown publication retains only a bounded code and resumes the original reservation', async t => {
  const cases = [
    [Error('unprotected-journal-directory'), 'unprotected-journal-directory'],
    [Object.assign(Error('private C:\\secret token=never-copy'), {code:'EACCES'}), 'EACCES'],
    [Error('private C:\\secret token=never-copy'), 'producer-response-unavailable'],
    [Object.assign(Error('private details'), {code:'TOKEN=never-copy'}), 'producer-response-unavailable'],
    [Error('a'.repeat(101)), 'producer-response-unavailable'],
    [{message:{toString:()=> 'apparently-safe',secret:'never-copy'},code:{toString:()=> 'EACCES',secret:'never-copy'}}, 'producer-response-unavailable'],
  ];
  for (const [error, code] of cases) {
    const f=fixture(t),g=syntheticRegistry(f,{publication:{execute:async()=>{throw error;},observe:async()=>{throw error;}}});
    const original=g.registry.adapter;
    g.registry.adapter=(phase,...args)=>{const a=original(phase,...args);if(phase==='publication')a.verify=createFullPublicationAdapter({}).verify;return a;};
    const first=await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+1});
    const retained=f.journal.deliveryPhase(f.id,'publication'), key=retained.key;
    assert.equal(first.complete,false);assert.equal(retained.state,'uncertain');
    assert.equal(retained.current.reason,'producer-response-unavailable');assert.equal(retained.current.receipt,null);
    assert.deepEqual(retained.current.output,{producerErrorCode:code,originalKey:key,originalOutcomeUncertain:true});
    assert.equal(JSON.stringify(retained).includes('never-copy'),false);assert.equal(JSON.stringify(retained).includes('stack'),false);
    assert.equal(g.counts['installation:execute'],undefined);
    await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+2});
    assert.equal(f.journal.deliveryPhase(f.id,'publication').state,'uncertain');
    assert.equal(g.counts['publication:execute'],1);assert.equal(g.counts['publication:observe'],1);
    assert.deepEqual(g.keys.publication,[key,key]);assert.equal(g.counts['installation:execute'],undefined);
  }
});
test('an explicit publication producer failure remains terminal without completed-claim verification',async t=>{
  const f=fixture(t),g=syntheticRegistry(f,{publication:{execute:async()=>({state:'failed',externalId:'original-publication',reason:'publication-proof-rejected',receipt:null,output:{producerRefused:true}})}});
  const original=g.registry.adapter;
  g.registry.adapter=(phase,...args)=>{const a=original(phase,...args);if(phase==='publication')a.verify=createFullPublicationAdapter({}).verify;return a;};
  await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+1});
  const originalFailure=f.journal.deliveryPhase(f.id,'publication');
  assert.equal(originalFailure.state,'failed');assert.equal(originalFailure.current.reason,'publication-proof-rejected');
  assert.deepEqual(originalFailure.current.output,{producerRefused:true});
  await stepDelivery(f.journal,f.id,g.registry,{clock:()=>f.now+2});
  assert.deepEqual(f.journal.deliveryPhase(f.id,'publication'),originalFailure);
  assert.equal(g.counts['publication:execute'],1);assert.equal(g.counts['publication:observe'],undefined);assert.equal(g.counts['installation:execute'],undefined);
});

test('already selected CI runs advance immediately once, both original attempts are preserved', async t => {
  const f = fixture(t);
  let now = f.now;
  const waits = [], seen = [];
  const ci = externalId => ({
    execute: async () => ({ state: 'running', externalId, reason: 'canonical-ci-original-run-captured', receipt: null, output: null }),
    observe: async ({intent}) => {
      assert.equal(intent.externalId, externalId);
      seen.push(externalId);
      return {state:'completed',externalId,reason:'canonical-ci-passed',receipt:null,output:{ok:true}};
    },
  });
  const g = syntheticRegistry(f, { 'private-ci':ci('11:1'), 'public-ci':ci('22:2') });
  const status = await deliver(f.journal, f.id, g.registry, {clock:()=>now,wait:async ms=>{waits.push(ms);now+=ms;}});
  assert.equal(status.complete,true);
  assert.deepEqual(waits,[]);
  assert.deepEqual(seen.sort(),['11:1','22:2']);
  assert.equal(g.counts['installation:execute'],1);
});

test('a stalled CI capture or uncertain peer never starts a spin loop', async t => {
  for (const first of ['running', 'uncertain']) {
    const f = fixture(t);
    let now = f.now, count = 0;
    const waits = [];
    const pending = state => ({state,externalId:'21:1',reason:'canonical-ci-original-run-captured',receipt:null,output:null});
    const g = syntheticRegistry(f, { 'public-ci':{
      execute:async()=>pending(first),
      observe:async()=> ++count < 3 ? pending('running') :
        { state:'completed', externalId:'21:1', reason:'canonical-ci-passed', receipt:null, output:{ok:true} }
    }});
    const result = await deliver(f.journal, f.id, g.registry, {clock:()=>now, wait:async ms=>{waits.push(ms);now+=ms;}});
    assert.equal(result.complete,true);
    assert.deepEqual(waits,[5000,5000]);
    assert.equal(g.counts['public-ci:execute'],1);
    assert.equal(g.counts['public-ci:observe'],3);
    assert.equal(g.counts['publication:execute'],1);
  }
});

function fullPollFixture(t) {
  const f = fixture(t), directory = join(f.journal.directory, 'delivery-evidence');
  mkdirSync(directory, { recursive: true });
  const seen = [], active = { state: 'running', launch: false, launches: 0 };
  const result = () => ({ state: active.state, externalId: f.id, receipt: null,
    reason: active.state === 'running' ? 'full-maintained-plan-running' : 'fixture-observed',
    output: active.state === 'completed' ? { done: true } : null });
  const { registry, counts } = syntheticRegistry(f, {
    route: { execute: async () => ({ state: 'completed', externalId: f.id, reason: 'fixture-full-route', receipt: null, output: { route: 'full' } }) },
    capacity: {
      execute: async ({ intent }) => {
        active.key = intent.key;
        const stage = join(directory, intent.key + '-full-stage-dispatch.json');
        const plan = join(directory, intent.key + '-full-plan-dispatch.json');
        active.plan = plan;
        writeFileSync(stage, JSON.stringify({ leaseId: fullHostIdentity(intent.key, 'lease'), automaticReplayPermitted: false }));
        writeFileSync(plan, JSON.stringify({ planId: fullHostIdentity(intent.key, 'plan'), valuesSha256: digest('values') }));
        t.after(() => { for (const path of [stage, plan]) rmSync(path, { force: true }); });
        return result();
      },
      observe: async context => {
        if (active.launch) { await context.beforeNewEffect(); active.launches++; }
        return result();
      },
    },
    recovery: { execute: async () => { seen.push('effect'); return { state: 'uncertain', receipt: null, externalId: f.id, reason: 'fixture-hold', output: null }; } },
  });
  registry.fullPollIdentity = fullPollIdentity;
  registry.phasePreflight = async (phase, _descriptor, _prior, options) => {
    if (phase === 'package') seen.push(options.repeatedFullPoll ? 'poll' : 'fresh');
    return [];
  };
  const scope = new Map();
  let now = f.now;
  const step = (verificationScope = scope) => stepDelivery(f.journal, f.id, registry, { verificationScope, clock: () => ++now });
  return { ...f, seen, active, counts, step, tick: () => ++now };
}

test('a repeated full poll avoids duplicate package probes only for that job and rechecks before the next effect', async t => {
  const f = fullPollFixture(t);
  await f.step();
  f.seen.length = 0;
  await f.step();
  await f.step();
  f.active.state = 'completed';
  await f.step();
  assert.deepEqual(f.seen, ['poll', 'poll', 'poll', 'fresh', 'effect']);
  assert.equal(f.counts['capacity:execute'], 1);
  assert.equal(f.counts['capacity:observe'], 3);
});

test('a new invocation, changed validation, changed dispatch or uncertainty require fresh package probes', async t => {
  const f = fullPollFixture(t);
  await f.step();
  f.seen.length = 0;
  f.journal.recordDeliveryRevalidation(f.id, 'package', { state: 'passed', reason: 'fixture-reverified' }, f.tick());
  await f.step();
  writeFileSync(f.active.plan, JSON.stringify({ planId: fullHostIdentity(f.active.key, 'plan'), valuesSha256: digest('other') }));
  await f.step();
  f.active.state = 'uncertain';
  await f.step();
  f.active.state = 'running';
  await f.step();
  await f.step(new Map());
  assert.deepEqual(f.seen, ['fresh', 'fresh', 'poll', 'fresh', 'fresh']);
});

test('lost original dispatch after running and an uncertain poll cannot authorize another launch', async t => {
  const f = fullPollFixture(t);
  await f.step();
  f.active.state = 'uncertain';
  await f.step();
  rmSync(f.active.plan);
  f.active.launch = true;
  assert.equal((await f.step()).acceptanceGap, 'running-job-cannot-redispatch');
  assert.equal((await f.step(new Map())).acceptanceGap, 'running-job-cannot-redispatch');
  assert.equal(f.active.launches, 0);
  assert.equal(f.counts['recovery:execute'], undefined);
});

test('full rehearsal and installation poll identities require an exact running original job', t => {
  const f = fixture(t);
  const intent = { key: randomUUID(), phase: 'recovery', state: 'running', externalId: f.id };
  const read = () => fullPollIdentity({ ...f, intent });
  assert.equal(read(), null);
  const directory = join(f.journal.directory, 'delivery-evidence');
  mkdirSync(directory, { recursive: true });
  const path = join(directory, intent.key + '-full-rehearsal-dispatch.json');
  t.after(() => rmSync(path, { force: true }));
  const receipt = { executionId: fullHostIdentity(intent.key, 'execute'), valuesSha256: digest('bytes'),
    readiness: { ok: true }, readinessSha256: digest('{"ok":true}\n') };
  writeFileSync(path, JSON.stringify(receipt));
  assert.match(read(), /^[a-f0-9]{64}$/);
  writeFileSync(path, JSON.stringify({ ...receipt, readiness: { ok: false } }));
  assert.equal(read(), null);
  intent.phase = 'installation';
  const child = { id: randomUUID(), idempotencyKey: randomUUID(), externalJobId: f.id, state: 'running', inputSha256: digest('install') };
  f.journal.intent = () => child;
  const original = read();
  assert.match(original, /^[a-f0-9]{64}$/);
  child.idempotencyKey = randomUUID();
  assert.notEqual(read(), original);
  child.externalJobId = randomUUID();
  assert.equal(read(), null);
  child.externalJobId = f.id;
  child.state = 'uncertain';
  assert.equal(read(), null);
});

test('an uncertain first dispatch blocks repeating its child, without blocking the next distinct child', async t => {
  for (const [phase, reason, child, refused] of [
    ['capacity', 'full-original-stage-unsettled', 'stage', true],
    ['capacity', 'full-original-stage-unsettled', 'plan', false],
    ['capacity', 'full-original-plan-unsettled', 'plan', true],
    ['capacity', 'full-original-plan-dispatch-unsettled', 'plan', true],
    ['recovery', 'full-original-rehearsal-unsettled', 'rehearsal', true],
    ['recovery', 'full-original-rehearsal-dispatch-unsettled', 'rehearsal', true],
    ['recovery', 'full-original-completion-unavailable', 'rehearsal', true],
  ]) {
    const f = fixture(t);
    const uncertain = () => ({ state: 'uncertain', externalId: f.id, receipt: null, reason, output: null });
    let dispatched = 0;
    const { registry } = syntheticRegistry(f, {
      route: { execute: async () => ({ state: 'completed', externalId: f.id, reason: 'fixture-full-route', receipt: null, output: { route: 'full' } }) },
      [phase]: { execute: uncertain, observe: async context => {
        await context.beforeNewEffect(child);
        dispatched++;
        return uncertain();
      } },
    });
    const step = () => stepDelivery(f.journal, f.id, registry, { clock: () => f.now });
    await step();
    const result = await step();
    assert.equal(result.acceptanceGap, refused ? 'running-job-cannot-redispatch' : null, reason + ' ' + child);
    assert.equal(dispatched, refused ? 0 : 1);
  }
});
