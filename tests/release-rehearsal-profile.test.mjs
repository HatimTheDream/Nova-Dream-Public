import test from 'node:test';
import assert from 'node:assert/strict';
import { fullHostFixture } from '../support/full-host-fixture.mjs';
import { fullFactsSpec, verifyFullFacts } from '../scripts/release-delivery-full-host.mjs';
import { RETAINED_BINDINGS_STARTUP_HELPERS as helpers } from '../scripts/release-delivery-startup-retained.mjs';
import { startupReturnProfile, verifyReturnedStartups } from '../scripts/release-rehearsal-profile.mjs';

const marker = { format: 1, kind: 'schema-60-same-runtime', schemaVersion: 60, apiVersion: 1, agentVersion: '2026.9.8' };
function factsFor(version, build) {
  const { facts, descriptor, options, key } = fullHostFixture();
  const spec = fullFactsSpec(descriptor, { ...options, priorVersion: version, priorBuildVersion: build },
    key, null, marker, helpers);
  facts.base = spec.base;
  facts.health.version = version;
  Object.assign(facts.review, { format: 1, kind: 'operator-rehearsal-review', novaVersion: version,
    leaseId: spec.leaseId, helperHashes: { ...helpers }, sameSchemaQualification: marker });
  return { facts, spec };
}

for (const [version, build, reader] of [
  ['2.28.39', '1.0.412', 'capture'], ['2.28.50', '1.0.423', 'ordinary'],
  ['2.29.0', '1.0.424', 'ordinary'], ['2.36.4', '1.0.445', 'ordinary'], ['2.36.5', '1.0.446', 'ordinary'],
  ['2.42.1', '1.0.481', 'ordinary'],
]) {
  test(`select the ${reader} reader before staging from ${version}`, () => {
    const { facts, spec } = factsFor(version, build);
    assert.equal(verifyFullFacts(facts, spec, facts.observedAtMilliseconds), facts.review);
    assert.deepEqual(startupReturnProfile(facts), { version, build, reader });
    for (const change of [
      x => { x.review.helperHashes['install.py'] = 'a'.repeat(64); },
      x => { x.review.novaVersion = '3.0.0'; },
      x => { x.review.sameSchemaQualification.agentVersion = '2026.9.9'; },
      x => { x.review.format = true; },
      x => { x.base.priorBuildVersion = '1.0.0'; },
      x => { x.review.applicationTransition = {}; },
    ]) {
      const altered = structuredClone(facts);
      change(altered);
      assert.throws(() => verifyFullFacts(altered, spec, facts.observedAtMilliseconds));
    }
  });
}

test('refuse unreviewed or mispaired builds with matching host reports', () => {
  for (const pair of [['2.29.0', '1.0.445'], ['2.36.4', '1.0.424'], ['2.37.0', '1.0.446'], ['2.36.5', '1.0.445'], ['2.36.4', '1.0.446'], ['2.42.1', '1.0.480'], ['2.42.0', '1.0.481'], ['2.42.2', '1.0.482']]) {
    const { facts, spec } = factsFor(...pair);
    assert.throws(() => verifyFullFacts(facts, spec, facts.observedAtMilliseconds), /unqualified/);
  }
});

function completed(capture) {
  const pair = capture ? ['2.28.39', '1.0.412'] : ['2.36.4', '1.0.445'];
  const values = { startupProfile: startupReturnProfile(factsFor(...pair).facts),
    stageResult: { helperHashes: helpers, reviewSha256: 'c'.repeat(64) } };
  const rows = {};
  const budgets = [1, 2, 3].map(attempt => {
    const roles = ['capacity', 'fork-observed', 'process', 'ready', 'started'];
    if (capture) roles.push('capture-before');
    if (attempt !== 3) roles.push('closed', ...(capture ? ['capture-closed', 'capture-writer'] : []));
    for (const role of roles) rows[`startup-${attempt}-${role}.json`] = String(attempt).repeat(64);
    return { attempt, receiptSha256: String(attempt).repeat(64) };
  });
  const detail = { reviewSha256: values.stageResult.reviewSha256, startupCapacityBudgets: budgets };
  if (capture) detail.nativeCaptureSourceSha256 = 'd'.repeat(64);
  const observation = { relatedStartupReceiptHashes: rows, actualStartupCapacityReceiptRefs: structuredClone(budgets) };
  return { observation, detail, values, rows };
}

for (const capture of [true, false]) {
  test(`verify exact membership and all budgets in a ${capture ? 24 : 17} record return`, () => {
    const verify = ({ observation, values, detail }) => verifyReturnedStartups(observation, values, detail);
    const valid = completed(capture);
    verify(valid);
    const changes = [
      x => { x.values.startupProfile.reader = capture ? 'ordinary' : 'capture'; },
      x => { delete x.values.startupProfile; },
      x => { x.values.stageResult.helperHashes = {}; },
      x => { x.values.stageResult.reviewSha256 = 'b'.repeat(64); },
      x => { x.detail.nativeCaptureSourceSha256 = null; },
      x => { x.rows['startup-3-closed.json'] = 'a'.repeat(64); },
      x => { x.rows['startup-1-ready.json'] = 'invalid'; },
      x => { x.observation.actualStartupCapacityReceiptRefs.reverse(); },
      x => { x.detail.startupCapacityBudgets[1].attempt = 1; },
      x => { x.rows['startup-3-capacity.json'] = 'd'.repeat(64); },
      ...Object.keys(valid.rows).map(name => x => { delete x.rows[name]; }),
    ];
    for (const change of changes) {
      const copy = structuredClone(valid);
      change(copy);
      assert.throws(() => verify(copy), /full-rehearsal-startup-/);
    }
  });
}
