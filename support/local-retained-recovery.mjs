// Exercise the real encrypted portable format between two local source stages.
// This fixture never moves a real workspace or changes a release registration.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { challenge, closeSource, compare, openSource, settled } from './local-retained-service.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const getModule = (app, path) => import(pathToFileURL(join(app.directory, path)).href);
const native = { status: 'not-configured', notes: ['No native workspace in this offline check.'] };
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export async function priorArchive(host, prior) {
  const { encryptBackup } = await getModule(prior, 'apps/service/backup-crypto.ts');
  const snapshot = host.current.store.captureBackup(prior.version, native);
  const passphrase = randomUUID();
  const bytes = await encryptBackup(snapshot, passphrase);
  return { snapshot, bytes, passphrase };
}

function api(context, origin, target) {
  const headers = { 'X-Edition3-Client': '1', 'X-Edition3-Candidate': target.identity.candidateId, Connection: 'close' };
  const url = origin + '/api/storage/backups';
  return {
    async upload(bytes, epoch) {
      const result = await context.request.post(url + '/upload', { data: bytes,
        headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-Edition3-Epoch': epoch } });
      assert.equal(result.status(), 200);
      return (await result.json()).uploadId;
    },
    async submit(action, data) {
      const result = await context.request.post(url + '/' + action, { data, headers });
      assert.equal(result.status(), 202, action + ' was not accepted');
    },
    async job(id) {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const result = await context.request.get(url, { headers });
        assert.equal(result.status(), 200);
        const matches = (await result.json()).jobs.filter(job => job.id === id);
        assert.equal(matches.length, 1);
        if (matches[0].state === 'ready') return matches[0];
        assert.equal(matches[0].state, 'working');
        await sleep(50);
      }
      throw Error('Original backup request is unsettled. Do not submit it again.');
    },
    async snapshot(status) {
      const result = await context.request.get(origin + '/api/snapshot', { headers });
      assert.equal(result.status(), status);
      return result.json();
    },
  };
}

export async function restoreIsolated(host, context, target, work, workspace, archive, phase) {
  const { decryptBackup } = await getModule(target, 'apps/service/backup-crypto.ts');
  const { Store } = await getModule(target, 'apps/service/store.ts');
  const { canonical } = await getModule(target, 'packages/domain/contracts.ts');
  const { snapshot, bytes, passphrase } = archive;
  const checked = await decryptBackup(bytes, passphrase);
  compare(checked, snapshot);
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 1] ^= 1;
  await assert.rejects(decryptBackup(damaged, passphrase), { code: 'backup_unlock' });
  const broken = structuredClone(checked);
  broken.files[0].sha256 = '0'.repeat(64);
  assert.throws(() => Store.verifyBackup(broken), { code: 'backup_file' });
  phase('refuse-altered-archive-and-attachment');

  const client = api(context, host.origin, target), epoch = snapshot.epoch;
  const uploadId = await client.upload(bytes, epoch);
  const review = { requestId: randomUUID(), uploadId, passphrase, epoch };
  await client.submit('inspect', review);
  const reviewed = await client.job(review.requestId);
  const restore = { ...review, requestId: randomUUID(), reviewId: review.requestId };
  const start = Date.now();
  await client.submit('restore', restore);
  const finished = await client.job(restore.requestId);
  assert.deepEqual(finished.summary, reviewed.summary);
  const directory = join(workspace, 'recovered-workspaces', restore.requestId);
  assert.equal(realpathSync(directory), directory);
  const marker = JSON.parse(readFileSync(join(directory, 'recovery-complete.json'), 'utf8'));
  assert.deepEqual(marker, { jobId: restore.requestId, sourceHash: sha(bytes), summary: reviewed.summary });

  const recovered = new Store(directory);
  try {
    assert.equal(recovered.recoveryHeld, true);
    assert.notEqual(recovered.epoch, epoch);
    const { id, version, createdAt, ...actual } = recovered.captureBackup(target.version, native);
    assert.equal(version, target.version);
    const state = actual.services.find(row => row.id === 'recovery:state');
    const time = state.value.recoveredAt;
    assert(Date.parse(time) >= start && Date.parse(time) <= Date.now());
    assert.deepEqual(state, { id: 'recovery:state', revision: 1, value: {
      held: true, backupId: snapshot.id, sourceEpoch: epoch, recoveredAt: time, native: 'not-configured' } });
    const phone = snapshot.services.find(row => row.id === 'phone:access');
    const expected = { ...snapshot, id, version, createdAt, epoch: recovered.epoch, services: [
      ...snapshot.services.filter(row => !['http:session-cookie', 'phone:access'].includes(row.id)),
      state, { id: 'recovery:retained-archives', revision: 1, value: [] },
      { id: 'phone:access', revision: (phone?.revision ?? 0) + 1, value: { enabled: false } },
    ].sort(byId) };
    compare({ id, version, createdAt, ...actual }, expected);
    for (const name of ['preview.key', join('blobs', work.fileId)])
      assert.notEqual(sha(readFileSync(join(directory, name))), sha(readFileSync(join(workspace, name))));
  } finally { recovered.close(); }
  phase('restore-encrypted-prior-archive-to-new-held-workspace');

  const expected = await settled(host, target, workspace, work);
  const activate = { requestId: randomUUID(), recoveryId: restore.requestId, epoch };
  await client.submit('activate', activate);
  await host.waitForSwitch();
  assert.deepEqual(host.status(), { active: true, switching: false });
  assert.equal(host.current.store.directory, directory);
  assert.equal(host.current.store.recoveryEffectsPaused, true);
  assert.notEqual(host.current.store.epoch, epoch);
  await client.snapshot(401);
  expected.receipts.push({ requestId: activate.requestId, deviceId: work.deviceId,
    digest: sha(canonical({ ...activate, type: 'recovery.activate' })), value: { accepted: true } });
  expected.receipts.sort((a, b) => a.requestId < b.requestId ? -1 : a.requestId > b.requestId ? 1 : 0);
  phase('recovered-copy-pauses-effects-and-refuses-the-original-session');
  return { directory, expected, client, jobs: [reviewed, finished] };
}

export async function checkFallback(restore, target, workspace, work, port) {
  // The only file withheld is the fresh key of the test's own detached restore.
  // The original key and workspace never move. The key is put back even on failure.
  const path = join(restore.directory, 'preview.key'), parked = path + '.withheld';
  assert.equal(realpathSync(path), path);
  assert(lstatSync(path).isFile() && lstatSync(path).nlink === 1 && !existsSync(parked));
  const hash = sha(readFileSync(path));
  renameSync(path, parked);
  try {
    const fallback = await openSource(target, workspace, port);
    try {
      assert.equal(fallback.status().active, false);
      assert(fallback.status().error, 'The failed recovery startup must be visible to the owner');
      assert.equal(fallback.current.store.directory, workspace);
      assert.equal(existsSync(path), false, 'Do not generate a replacement key');
      assert.equal(existsSync(join(workspace, 'workspace-selection.json')), false);
      assert.equal((await restore.client.snapshot(200)).deviceId, work.deviceId);
      for (const job of restore.jobs) assert.deepEqual(await restore.client.job(job.id), job);
      compare(await settled(fallback, target, workspace, work), restore.expected);
    } finally { await closeSource(fallback); }
  } finally {
    assert(!existsSync(path), 'Keep the test copy for review if an unexpected key appears');
    renameSync(parked, path);
    assert.equal(sha(readFileSync(path)), hash);
  }
}

// Preserve the entire stopped trial workspace before the target opens it.
// A later target failure must still leave an independent previous-source path.
function inventory(from, copy) {
  const rows = [];
  const walk = (directory, relative) => {
    assert(lstatSync(directory).isDirectory() && !lstatSync(directory).isSymbolicLink());
    if (copy) mkdirSync(join(copy, relative), { mode: 0o700 });
    for (const file of readdirSync(directory).sort()) {
      const path = join(directory, file), name = join(relative, file), stat = lstatSync(path);
      if (stat.isDirectory()) { walk(path, name); continue; }
      assert(stat.isFile() && stat.nlink === 1);
      const bytes = readFileSync(path);
      rows.push([name, sha(bytes)]);
      if (copy) writeFileSync(join(copy, name), bytes, { mode: 0o600, flag: 'wx' });
    }
  };
  walk(from, '');
  return rows;
}

export function preservePrior(scratch) {
  const directory = join(scratch, 'stopped-prior');
  const expected = inventory(join(scratch, 'workspace'), directory);
  assert(expected.some(([name]) => name === 'workspace.sqlite'));
  assert.deepEqual(inventory(directory), expected);
  return { directory, expected };
}

export async function checkRollback(context, pair, preserved, work, baseline) {
  const { directory, expected } = preserved;
  assert.deepEqual(inventory(directory), expected);
  const marker = join(directory, 'edition3.identity'), held = marker + '.withheld';
  assert.equal(realpathSync(marker), marker);
  assert(!existsSync(held));
  renameSync(marker, held);
  try {
    await assert.rejects(async () => {
      const unexpected = await openSource(pair.target, directory, 0);
      await closeSource(unexpected);
    }, /not an? Nova Dream workspace/);
  } finally {
    assert(!existsSync(marker), 'An unrecognized workspace must not acquire a fresh identity');
    renameSync(held, marker);
  }
  assert.deepEqual(inventory(directory), expected, 'The refused startup must not change any retained bytes');
  const previous = await openSource(pair.prior, directory, 0);
  try {
    await challenge(context, previous.origin, pair.target, pair.prior, work);
    compare(await settled(previous, pair.prior, directory, work), baseline);
  } finally { await closeSource(previous); }
}
