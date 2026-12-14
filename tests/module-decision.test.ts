import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { ModuleAction } from '../packages/domain/module-actions';
import {
  clearInvalid, decisionKey, readDecision, reconcileDecision, retainChoice, withDecisionLock,
} from '../apps/client/src/module-decision';

function setup() {
  const epoch = randomUUID(), deviceId = randomUUID();
  const action: ModuleAction = {
    id: randomUUID(), epoch, deviceId: randomUUID(), conversationId: randomUUID(),
    operationId: randomUUID(), operation: 'settings.save', inputHash: 'a'.repeat(64),
    input: { changes: { theme: 'dark' } }, title: 'Change settings', revision: 4,
    createdAt: '', updatedAt: '', state: 'pending', external: false, preview: { theme: 'dark' },
  };
  const items = new Map<string, string>();
  const disk = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); },
  };
  const origin = { epoch, deviceId, action };
  const key = decisionKey(action.id);
  const raw = () => items.get(key)!;
  return { disk, origin, action, key, raw };
}

for (const initial of ['apply', 'cancel'] as const) {
  test('lost ' + initial + ' never substitutes an opposite intent or invents a retry', () => {
    const { disk, origin, action, key, raw } = setup();
    const next = initial === 'apply' ? 'cancel' : 'apply';
    const first = retainChoice(origin, initial, null, disk);
    assert.equal(first.decision, initial);
    assert.equal(first.actionId, action.id);
    assert.doesNotMatch(raw(), /dark|theme|Change settings/);
    const checked = raw();
    assert.throws(() => retainChoice(origin, next, null, disk), /Refresh/);
    assert.deepEqual(retainChoice(origin, initial, checked, disk), first);
    const second = retainChoice(origin, next, checked, disk);
    assert.equal(second.decision, next);
    assert.notEqual(second.requestId, first.requestId);
    assert.throws(() => retainChoice(origin, initial, checked, disk), /Refresh/);
    assert.equal(clearInvalid(origin, raw(), disk), false);
    assert.deepEqual(retainChoice(origin, initial, raw(), disk), first);
    assert.deepEqual(retainChoice(origin, next, raw(), disk), second);
    disk.setItem(key, JSON.stringify(first));
    assert.equal(readDecision(origin, disk).kind, 'held');
    const fromLegacy = retainChoice(origin, next, raw(), disk);
    assert.equal(fromLegacy.decision, next);
    assert.notEqual(fromLegacy.requestId, first.requestId);
    assert.deepEqual(retainChoice(origin, initial, raw(), disk), first);
  });
}

test('only a matched later resolution can clear local decisions, including after a reload', () => {
  const { disk, origin, action, key, raw } = setup();
  const saved = retainChoice(origin, 'apply', null, disk);
  const copy = raw();
  for (const state of ['unknown', 'preparing', 'applying', 'pending'] as const) {
    reconcileDecision({ ...origin, action: { ...action, state, revision: 5 } }, disk);
    assert.equal(raw(), copy);
  }
  const done = { ...action, state: 'applied' as const, revision: 5 };
  for (const change of [
    { revision: 4 }, { revision: 3 }, { id: randomUUID() }, { epoch: randomUUID() },
    { conversationId: randomUUID() }, { assignmentId: randomUUID() }, { operationId: randomUUID() },
    { deviceId: randomUUID() }, { operation: 'agents.start' }, { inputHash: 'b'.repeat(64) },
  ]) {
    reconcileDecision({ ...origin, action: { ...done, ...change } }, disk);
    assert.equal(raw(), copy);
  }
  reconcileDecision({ ...origin, deviceId: randomUUID(), action: done }, disk);
  assert.equal(raw(), copy);
  for (const state of ['applied', 'partial', 'cancelled', 'failed'] as const) {
    disk.setItem(key, copy);
    reconcileDecision({ ...origin, action: { ...done, state } }, disk);
    assert.equal(readDecision(origin, disk).kind, 'empty');
  }
  disk.setItem(key, JSON.stringify(saved));
  reconcileDecision({ ...origin, action: done }, disk);
  assert.equal(readDecision(origin, disk).kind, 'empty');
});

test('wrong scope, revision, request, owner or malformed bytes cannot silently become a new choice', () => {
  const { origin, disk, action, raw, key } = setup();
  const input = retainChoice(origin, 'cancel', null, disk);
  const copy = raw();
  for (const changed of [
    { ...origin, epoch: randomUUID() }, { ...origin, deviceId: randomUUID() },
    { ...origin, action: { ...action, revision: 5 } }, { ...origin, action: { ...action, inputHash: 'b' } },
    { ...origin, action: { ...action, assignmentId: randomUUID() } },
    { ...origin, action: { ...action, operation: 'inbox.compose' } },
  ]) {
    assert.equal(readDecision(changed, disk).kind, 'invalid');
    assert.throws(() => retainChoice(changed, 'apply', copy, disk));
    assert.equal(raw(), copy);
  }
  for (const corrupt of [
    'null', '{', 'false', '{}', JSON.stringify({ ...input, actionId: randomUUID() }),
    JSON.stringify({ ...input, requestId: 'invalid' }), JSON.stringify({ ...input, decision: 'check' }),
    JSON.stringify({ ...JSON.parse(copy), earlier: input }),
  ]) {
    disk.setItem(key, corrupt);
    assert.equal(readDecision(origin, disk).kind, 'invalid');
    assert.throws(() => retainChoice(origin, 'apply', corrupt, disk));
    assert.equal(clearInvalid(origin, copy, disk), false);
    assert.equal(raw(), corrupt);
    assert.equal(clearInvalid(origin, corrupt, disk), true);
    assert.equal(disk.getItem(key), null);
  }
});

test('a blocked, full or changed local store does not release a command', () => {
  const { disk, origin } = setup();
  const denied = () => { throw Error('Storage unavailable'); };
  for (const storage of [
    { ...disk, getItem: denied }, { ...disk, setItem: denied }, { ...disk, setItem: () => {} },
    { ...disk, setItem: (key: string) => disk.setItem(key, '{}') },
  ]) assert.throws(() => retainChoice(origin, 'apply', null, storage));
});

test('in-flight work is exclusive per proposal and releases after failure', async () => {
  const key = randomUUID();
  let count = 0;
  await assert.rejects(withDecisionLock(key, async () => {
    await assert.rejects(withDecisionLock(key, async () => { count++; }), /in progress/);
    await withDecisionLock(randomUUID(), async () => { count++; });
    throw Error('Lost response');
  }), /Lost response/);
  await withDecisionLock(key, async () => { count++; });
  assert.equal(count, 2);
});
