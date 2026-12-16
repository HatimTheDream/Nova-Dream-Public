import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../apps/service/store.js';
import { MailDeliveryService } from '../apps/service/mail-delivery.js';
import { ReplyLinks } from '../apps/service/reply-links.js';
import { laterReply, sameMailThread } from '../packages/domain/reply-links.js';
import { homeTodayState } from '../apps/client/src/home-today-state.js';
import { followReplies } from '../apps/client/src/reply-wait.js';

const now = Date.parse('2031-06-03T23:50Z'), sender = 'customer@example.test';
function fixture(t: test.TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'reply-links-'));
  const device = randomUUID(), other = randomUUID(), receipt = randomUUID(), taskId = 'task:' + randomUUID();
  let store = new Store(directory);
  const epoch = store.epoch;
  const account = { id: randomUUID(), generation: randomUUID(), state: 'connected', provider: 'google',
    email: 'owner@example.test', capabilities: { mailRead: true } };
  const accepted = { id: receipt, revision: 4, mode: 'send', state: 'accepted', accountId: account.id, epoch,
    provider: account.provider, generation: account.generation, updatedAt: new Date(now).toISOString(),
    writerId: randomUUID(), source: { threadId: 'one', messageId: 'first', subject: 'Planning', from: 'Customer <' + sender + '>' } };
  const update = (patch: Record<string, unknown>) => store.internalWrite('mail:delivery:head:' + receipt, {
    device, review: { ...accepted, ...patch }, completed: ['send'] });
  const connect = (patch: Record<string, unknown>) => store.internalWrite('accounts:item:' + account.id, { ...account, ...patch });
  update({});
  connect({});
  store.internalWrite('mail:delivery:content:' + receipt, { message: { bodyText: 'private text', bcc: ['secret@example.test'] } });
  const task = { title: 'Check the receipt', notes: '', status: 'open', planned: '2031-06-03', due: '' };
  const create = (id = taskId, expectedRevision = 0) => store.mutate(device, {
    requestId: randomUUID(), epoch, entityId: id, kind: 'task', expectedRevision, payload: task,
  });
  create();
  function make() {
    const delivery = new MailDeliveryService(store, {
      state: () => { throw Error('Unnecessary account list'); },
      mailOperation: async () => { throw Error('Must not use provider'); },
    });
    return new ReplyLinks(store, delivery, () => now);
  }
  let links = make();
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const input = { requestId: randomUUID(), action: 'link', epoch, receipt, taskId, revision: 1, expectedRevision: 0 };
  const restart = () => { store.close(); store = new Store(directory); links = make(); };
  return { get store() { return store; }, get links() { return links; }, input, device, other, receipt, taskId, restart,
    create, update, connect, account, accepted };
}

test('only the originating device can link a reviewed, available send to the exact open task', t => {
  const f = fixture(t);
  for (const patch of [{ state: 'prepared' }, { state: 'failed' }, { state: 'uncertain' }, { mode: 'draft' },
    { generation: randomUUID() }, { source: undefined }, { superseded: true }, { id: randomUUID() }, { epoch: randomUUID() }]) {
    f.update(patch);
    assert.throws(() => f.links.change(f.device, f.input));
  }
  f.update({});
  for (const change of [{ revision: 2 }, { taskId: 'task:missing' }, { arbitrary: 'extra' }, { expectedRevision: 1 }, { epoch: randomUUID() }])
    assert.throws(() => f.links.change(f.device, { ...f.input, ...change }));
  assert.throws(() => f.links.change(f.other, f.input));
  assert.equal(f.links.read(f.other).revision, 0);
  const result = f.links.change(f.device, f.input);
  assert.deepEqual(result, f.links.change(f.device, f.input));
  assert.equal(result.current.links[0].ownReceipt, f.receipt);
  assert.throws(() => f.links.change(f.other, f.input));
  assert.throws(() => f.links.change(f.device, { ...f.input, taskId: 'task:changed' }));
});

test('another authorized device can follow and confirm after restart without private delivery data or a task mutation', t => {
  const f = fixture(t);
  const original = f.store.readEntity('task', f.taskId);
  f.links.change(f.device, f.input);
  f.restart();
  const visible = f.links.read(f.other);
  assert.equal(visible.links.length, 1);
  const view = visible.links[0];
  assert.equal(view.ownReceipt, undefined);
  for (const item of [f.receipt, f.device, f.accepted.writerId, 'secret@example.test', 'private text'])
    assert.ok(!JSON.stringify(visible).includes(item));
  assert.equal(view.pointer.source.threadId, 'one');
  assert.ok(!sameMailThread(view.pointer, { ...view.pointer, generation: randomUUID() }));
  const observation = { messageId: 'next', sender, at: now + 60000,
    source: view.pointer.source, generation: view.pointer.generation };
  const action = { action: 'confirm', id: view.id, epoch: f.store.epoch, requestId: randomUUID(), expectedRevision: 1, observation };
  for (const change of [{ messageId: 'first' }, { sender: 'different@example.test' }, { at: now }, { at: now - 1 },
    { generation: randomUUID() }, { source: { ...view.pointer.source, accountId: randomUUID() } },
    { source: { ...view.pointer.source, threadId: 'different' } },
    { source: { ...view.pointer.source, provider: 'microsoft' as const } }]) {
    const bad = { ...observation, ...change };
    assert.ok(!laterReply(view, bad));
    assert.throws(() => f.links.change(f.other, { ...action, observation: bad }));
  }
  assert.throws(() => f.links.change(f.other, { ...action, observation: { ...observation, at: now + 86400000 } }));
  f.links.change(f.other, action);
  assert.equal(f.links.read(f.device).links[0].confirmed, true);
  const stale = { action: 'unlink', id: view.id, epoch: f.store.epoch, requestId: randomUUID(), expectedRevision: 1 };
  assert.throws(() => f.links.change(f.device, stale));
  f.restart();
  assert.deepEqual(f.store.readEntity('task', f.taskId), original);
  assert.ok(f.links.read(f.other).links[0].confirmed);
  f.links.change(f.device, { ...stale, expectedRevision: 2 });
  assert.equal(f.links.change(f.other, action).current.links.length, 0);
  assert.equal(f.links.change(f.device, f.input).current.revision, 3);
});

test('lost permission, stale generation, superseded operation and task edits cannot defer work', t => {
  const f = fixture(t);
  f.links.change(f.device, f.input);
  for (const patch of [{ generation: randomUUID() }, { state: 'disconnected' }, { provider: 'microsoft' }, { capabilities: { mailRead: false } }]) {
    f.connect(patch);
    assert.equal(f.links.read(f.other).links.length, 0);
    assert.deepEqual(f.links.change(f.device, f.input).current.links, []);
  }
  f.connect({});
  assert.equal(f.links.read(f.other).links.length, 1);
  f.update({ revision: 5 });
  assert.equal(f.links.read(f.other).links.length, 0);
  f.update({});
  f.create(f.taskId, 1);
  assert.deepEqual(f.links.read(f.device).links, []);
});

test('32 unavailable links can be released by task without revealing account or sender details', t => {
  const f = fixture(t);
  for (let i = 0; i < 32; i++) {
    const taskId = 'task:' + randomUUID(), receipt = randomUUID();
    f.create(taskId);
    f.store.internalWrite('mail:delivery:head:' + receipt, { device: f.device, review: { ...f.accepted,
      id: receipt, source: { ...f.accepted.source, threadId: 'other-' + i } }, completed: ['send'] });
    f.links.change(f.device, { ...f.input, requestId: randomUUID(), taskId, receipt, expectedRevision: i });
  }
  assert.throws(() => f.links.change(f.device, { ...f.input, expectedRevision: 32 }), /Unlink/);
  f.connect({ generation: randomUUID() });
  const { unavailable, links } = f.links.read(f.other);
  assert.equal(links.length, 0);
  assert.equal(unavailable.length, 32);
  assert.deepEqual(Object.keys(unavailable[0]).sort(), ['id', 'revision', 'taskId']);
  const release = { action: 'unlink', epoch: f.input.epoch, expectedRevision: 32, requestId: randomUUID(), id: unavailable[0].id };
  f.links.change(f.other, release);
  assert.equal(f.links.read(f.other).unavailable.length, 31);
  f.connect({});
  assert.equal(f.links.change(f.device, { ...f.input, expectedRevision: 33 }).current.links.length, 32);
});

test('an open follow-up survives midnight, releases by 24 hours and keeps an unsent draft in the same conversation', t => {
  const f = fixture(t);
  const [link] = f.links.change(f.device, f.input).current.links;
  const next = now + 1800000;
  const snapshot = f.store.snapshot(f.other);
  snapshot.layout.value.timezone = 'UTC';
  const today = homeTodayState(snapshot, next);
  const draft = { pointer: link.pointer, label: 'Resume Reply' };
  const shelf = [draft, { pointer: link.pointer, receipt: f.receipt, label: 'Check Reply' }];
  const linked = followReplies(today, next, shelf, [], [link]);
  assert.equal(linked.linked[0]?.waiting, true);
  assert.deepEqual(linked.visible, [draft]);
  assert.equal(linked.ready.length, 0);
  for (const check of [now - 1, now + 86400000]) {
    const released = followReplies(today, check, [], [], [link]);
    assert.equal(released.linked[0].waiting, false);
    assert.equal(released.ready[0].id, f.taskId);
  }
  const unlinked = followReplies(today, next, [], [], []);
  assert.equal(unlinked.ready[0].id, f.taskId);
});
