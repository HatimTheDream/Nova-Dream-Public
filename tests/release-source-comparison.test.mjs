import test from 'node:test';
import assert from 'node:assert/strict';
import { compareDeliverySources, readBothEditions } from '../scripts/release-source-comparison.mjs';
import { initializeFixture, enableFrontendFixture } from '../support/delivery-initialize-fixture.mjs';
import { deriveDeliveryConfiguration, initializeDeliveryInput } from '../scripts/release-delivery-initialize.mjs';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const object = c => c.repeat(40);
const changed = (name, mode = '100644') =>
  ':100644 ' + mode + ' ' + object('1') + ' ' + object('2') + ' M\0' + name + '\0';
const metadata = (prior, change = {}) => {
  const version = prior ? '2.36.4' : '2.36.5';
  const name = 'nova-dream-edition-3';
  const edition3 = { apiVersion: 1, schemaVersion: 60, appId: 'synthetic', buildVersion: prior ? '1.0.445' : '1.0.446' };
  return { 'package.json': { name, version, edition3, ...change },
    'package-lock.json': { name, version, packages: { '': { name, version } } },
    'release.json': { version, ...edition3, publishing: false } };
};

function pair() {
  const bases = {}, sources = {}, changes = {}, edits = {};
  for (const side of ['private', 'public']) {
    const prefix = side === 'private' ? 'edition3/' : '';
    sources[side] = { commit: object(side === 'private' ? 'a' : 'b') };
    bases[side] = { manifest: { frontendCompatibility: { format: 2, eligibility: 'client-behavior',
      sourceRevision: object(side === 'private' ? 'c' : 'd'), serviceInputsSha256: 'e'.repeat(64) } } };
    changes[side] = ['apps/client/src/Projects.tsx', 'apps/client/src/styles.css', 'docs/current-update.json',
      'updates/stable.json', ...Object.keys(metadata(false))].map(path => changed(prefix + path)).join('');
  }
  const gitFor = side => async args => {
    if (args[0] === 'merge-base') return '';
    if (args[0] === 'diff') return changes[side];
    assert.equal(args[0], 'show');
    const [commit, path] = args.at(-1).split(':');
    const old = commit === bases[side].manifest.frontendCompatibility.sourceRevision;
    return Buffer.from(JSON.stringify(metadata(old, old ? {} : edits[side])[path.replace(/^edition3\//, '')]));
  };
  return { bases, sources, changes, edits, gitFor };
}

test('browser changes and only official version increments are preliminary interface candidates', async () => {
  const example = pair();
  example.changes.private += changed('historical/README.md');
  const result = await compareDeliverySources(example);
  assert.equal(result.recommendation, 'frontend-candidate');
  assert.equal(result.deliveryAuthorized, false);
  for (const side of ['private','public'])
    assert.deepEqual(result.editions[side].counts, { browser: 2, metadata: 3, excluded: 2, service: 0 });
});

test('one incompatible side, unknown path, build input or transitive change needs full delivery', async () => {
  for (const path of ['apps/client/src/api.ts', 'apps/client/src/upload-body.ts', 'apps/client/src/client-identity.ts',
    'apps/client/src/conditional-reads.ts', 'apps/client/src/config.json', 'apps/service/store.ts',
    'deploy/update-runner/frontend.py', 'packages/domain/src/state.ts', '.github/workflows/quality.yml',
    'updates/unknown.json', 'scripts/release-deliver.mjs']) {
    const example = pair();
    example.changes.public += changed(path);
    assert.equal((await compareDeliverySources(example)).recommendation, 'full-required', path);
  }
  for (const mutate of [
    f => { f.changes.private += changed('.github/workflows/build.yml'); },
    f => { f.edits.private = { dependencies: { another: '2' } }; },
    f => { f.changes.public += changed('apps/client/src/file.ts', '120000'); },
    f => { f.bases.public.manifest.frontendCompatibility.format = 1; }
  ]) {
    const example = pair();
    mutate(example);
    assert.equal((await compareDeliverySources(example)).recommendation, 'full-required');
  }
  const malformed = pair();
  malformed.changes.private += 'truncated';
  await assert.rejects(compareDeliverySources(malformed), /invalid-source-comparison/);
});

test('independent reads overlap and drain both sides before returning an error', async () => {
  let resume, finished = false;
  const gate = new Promise(resolve => { resume = resolve; });
  const reads = readBothEditions(async side => {
    if (side === 'private') { await gate; throw Error('private-failure'); }
    resume();
    await new Promise(resolve => setImmediate(resolve));
    finished = true;
  });
  await assert.rejects(reads, /private-failure/);
  assert.equal(finished, true);
});

function interfaceFixture(t) {
  const f = initializeFixture(t);
  const tool = f.target.artifactTools.node;
  f.target.browserCapability = 'available';
  f.target.browserTools = { format: 1, node: tool, executable: tool, playwright: tool, ssh: tool,
    baseUrl: 'http://127.0.0.1:4383', timeoutMs: 300000, suite: 'tasks-search-focus' };
  enableFrontendFixture(f);
  f.input.interfaceOnly = true;
  const sample = pair();
  f.options.command = (file, args, options) => {
    const side = args[1] === f.profile.sources.private.root ? 'private' : 'public';
    if (args[2] === 'diff') return sample.changes[side];
    if (args[2] === 'show' && args[3] === '--no-textconv') {
      const name = args[4].split(':')[1].replace(/^edition3\//, '');
      const pkg = f.packages[side];
      const values = {'package.json':pkg,'package-lock.json':{...f.locks[side],
        packages:{'':{name:pkg.name,version:pkg.version}}},'release.json':{version:pkg.version,...pkg.edition3}};
      return Buffer.from(JSON.stringify(values[name]));
    }
    return f.command(file, args, options);
  };
  return { f, sample };
}

test('explicit interface-only requests refuse before dependency work and bind the constraint through resume', async t => {
  const {f, sample} = interfaceFixture(t);
  const input = f.put('input.json', f.input);
  const options = {protect:f.protect,clock:()=>f.now,
    derive:(request, profile) => deriveDeliveryConfiguration(request,profile,f.options)};
  sample.changes.private += changed('edition3/apps/service/main.ts');
  await assert.rejects(initializeDeliveryInput(input.path, options), /interface-only-source-incompatible/);
  assert.deepEqual(f.feedEvents, []);
  sample.changes.private = pair().changes.private;
  const initialized = await initializeDeliveryInput(input.path, options);
  assert.equal(JSON.parse(readFileSync(initialized.descriptor.path)).interfaceOnly, true);
  assert.deepEqual(await initializeDeliveryInput(input.path, options), initialized);
  const altered = f.put('different-input.json', {...f.input, interfaceOnly:false});
  await assert.rejects(initializeDeliveryInput(altered.path, options));
});

test('preflight archive handoff pins both sources and copies its reference into the durable request', async t => {
  const {f} = interfaceFixture(t);
  const key = randomUUID(), directory = 'delivery-artifacts-' + key;
  const repositories = Object.fromEntries(['private','public'].map(side => [side, {
    repository:f.profile.sources[side].repository, sourceCommit:f.input.sourceCommits[side], runId:42, runAttempt:1,
    zip:f.put(directory + '/' + side + '/artifact.zip',Buffer.from('mock-' + side)),
  }]));
  const result = { format:1, kind:'nova-delivery-authenticated-artifacts', key, repositories,
    authenticatedGithubCollection:true, rebuilt:false, deliveryQualification:false };
  const handoff = () => f.put(directory + '/result.json',result);
  const options = {protect:f.protect,clock:()=>f.now,
    derive:(request, profile) => deriveDeliveryConfiguration(request,profile,f.options)};
  repositories.public.sourceCommit = f.input.sourceCommits.private;
  f.input.preparedArtifacts = handoff();
  const request = () => f.put('archive-request.json',f.input).path;
  await assert.rejects(initializeDeliveryInput(request(), options), /prepared-source-changed/);
  assert.deepEqual(f.feedEvents, []);
  repositories.public.sourceCommit = f.input.sourceCommits.public;
  f.input.preparedArtifacts = handoff();
  const path = request(), initialized = await initializeDeliveryInput(path, options);
  assert.deepEqual(JSON.parse(readFileSync(initialized.descriptor.path)).preparedArtifacts, f.input.preparedArtifacts);
  f.put(directory + '/public/artifact.zip', Buffer.from('changed-after-preflight'));
  assert.deepEqual(await initializeDeliveryInput(path, options), initialized);
});
