import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { savedChatResult } from '../apps/client/src/saved-chat-result';

function fixture(permanent = false) {
  const owner = { epoch: randomUUID(), deviceId: randomUUID(), windowId: randomUUID() };
  const { epoch } = owner, id = randomUUID(), batchId = randomUUID(), digest = 'a'.repeat(64);
  const scope = { folder: 'deleted', space: 'chat', query: '' };
  const action = permanent ? 'remove' : 'restore';
  const command = { requestId: randomUUID(), batchId, epoch, digest, expectedRevision: 1, decision: permanent ? 'start' : 'apply' };
  const target = { id, revision: 2, title: 'Sample', projectId: null, archived: false, deleted: true, space: 'chat' };
  const saved = { format: 1, batchId, scope, selected: [], pending: { kind: 'decide', command }, ...(permanent ? { owner } : { action }) };
  const batch = {
    format: permanent ? 2 : 1, id: batchId, epoch, digest, revision: 1, action, state: 'review', mode: 'matching',
    scope, targets: [target], outcomes: [{ id, state: 'pending' }], counts: { pending: 1, applied: 0, blocked: 0, unconfirmed: 0 },
    running: false, createdAt: '2026-01-01', updatedAt: '2026-01-01', chunks: [],
    remainder: { observedAt: '2026-01-01', verified: false, capturedRemaining: [id] },
  };
  const key = 'e3:conversation-' + (permanent ? 'permanent-' : '') + 'cleanup:' + epoch + ':' + owner.deviceId + ':' + owner.windowId;
  let raw = JSON.stringify(saved);
  const calls: string[] = [];
  const check = (value: unknown = batch, change?: () => void) => savedChatResult(owner, permanent,
    k => k === key ? raw : null, async (...args) => { assert.equal(args.length, 1); calls.push(args[0]); change?.(); return value; });
  return { check, save: (value: unknown) => { raw = JSON.stringify(value); }, calls, saved, owner, batch, command, id };
}

for (const permanent of [false, true]) test('saved ' + (permanent ? 'removal' : 'move') + ' observes only the exact batch and leaves an unanswered decision unconfirmed', async () => {
  const { check, saved, calls, batch, save } = fixture(permanent);
  const result = await check();
  assert.match(result!.status, /decision is unconfirmed/);
  assert.deepEqual(calls, ['assistant/conversation-cleanup' + (permanent ? '/permanent' : '') + '?id=' + saved.batchId]);
  await assert.rejects(check({ ...batch, epoch: randomUUID() }));
  await assert.rejects(check({ ...batch, digest: 'b'.repeat(64) }));
  await assert.rejects(check(batch, () => save({ ...saved, batchId: randomUUID() })));
  await assert.rejects(check());
  assert.equal(calls.length, 4);
});

test('saved move keeps native restore uncertainty, and mismatched selections are never projected', async () => {
  const { check, save, saved, id, batch } = fixture();
  const result = await check({ ...batch, outcomes: [{ id, state: 'applied', nativeRestorePending: true }] });
  assert.match(result!.rows[0].state, /Restored locally, native status unconfirmed/);
  const pending = { kind: 'prepare', command: { requestId: saved.batchId, epoch: batch.epoch, scope: saved.scope, action: batch.action, targets: [{ id, revision: 1 }] } };
  save({ ...saved, pending });
  await assert.rejects(check());
  await assert.rejects(check({ ...batch, mode: 'selected' }));
  pending.command.targets[0].revision = 2; save({ ...saved, pending });
  assert.match((await check({ ...batch, mode: 'selected' }))!.status, /Review only/);
});

test('only the matching removal chunk can settle a pending observation', async () => {
  const { check, id, command, batch, save, saved, owner, calls } = fixture(true);
  const complete = (chunkId: string) => ({ ...batch, revision: 2, state: 'complete',
    counts: { pending: 0, applied: 1, blocked: 0, unconfirmed: 0 }, remainder: { ...batch.remainder, capturedRemaining: [] },
    outcomes: [{ id, state: 'applied', removalId: randomUUID(), chunkId }],
    chunks: [{ id: chunkId, decision: 'start', startedAt: '2026-01-01', state: 'closed', itemIds: [id] }],
  });
  assert.match((await check(complete(randomUUID())))!.status, /unconfirmed/);
  assert.doesNotMatch((await check(complete(command.requestId)))!.status, /unconfirmed/);
  save({ ...saved, owner: { ...owner, windowId: 'other' } });
  await assert.rejects(check());
  assert.equal(calls.length, 2);
});
