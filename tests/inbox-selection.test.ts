import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import type { AccountsState, ConnectedAccount } from '../packages/domain/accounts';
import type { MailTriagePlan } from '../packages/domain/mail-triage';
import { createInboxMailApi, installInboxMailApi } from '../apps/client/src/dreamclaw/inbox-transport';
import { createInboxTriageJournal } from '../apps/client/src/dreamclaw/inbox-triage-journal';
import { checkInboxReview, prepareInboxSelection, type InboxSelection } from '../apps/client/src/dreamclaw/inbox-selection';

function delayed() {
  let finish!: () => void, fail!: (error: Error) => void;
  const pending = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  return { pending, finish, fail };
}

function fixture(t: TestContext, loseFirstReview = false) {
  const scope = { epoch: randomUUID(), deviceId: randomUUID(), windowId: randomUUID() };
  function account(provider: ConnectedAccount['provider']): ConnectedAccount {
    return {
      id: randomUUID(), generation: randomUUID(), provider, state: 'connected', scopes: [],
      label: provider, email: provider + '@example.test', revision: 1, connectedAt: '', updatedAt: '', subject: provider,
      capabilities: { mailRead: true, mailModify: true, mailSend: false, mailDraft: false, calendarRead: false, calendarWrite: false, contactsRead: false },
    };
  }
  const owners = [account('google'), account('microsoft')];
  const accounts: AccountsState = { accounts: owners, clients: [], attempts: [], probes: [] };
  const input: InboxSelection = {
    action: 'mark-unread',
    targets: owners.map(owner => ({
      accountId: owner.id, provider: owner.provider === 'google' ? 'gmail' : 'microsoft',
      generation: owner.generation, threadId: 'same-thread-id',
    })),
  };
  const install = (epoch = scope.epoch) => {
    const api = createInboxMailApi({ ...scope, epoch, accounts }, async () => assert.fail('unexpected provider call'));
    t.after(installInboxMailApi(api));
  };
  install();
  const read = delayed(), review = delayed(), sent = delayed();
  const calls: string[] = [];
  const requests: unknown[] = [];
  const journal = createInboxTriageJournal(scope, async (operation, raw) => {
    calls.push(operation);
    requests.push(structuredClone(raw));
    if (loseFirstReview && requests.length === 1) throw new Error('Lost review response');
    const { writerId, action } = raw as Pick<MailTriagePlan, 'writerId' | 'action'>;
    sent.finish();
    await review.pending;
    return {
      id: randomUUID(), epoch: scope.epoch, writerId, action, revision: 1, digest: 'a'.repeat(64),
      request: 'Mark unread', summary: 'Two conversations', status: 'awaiting_confirmation',
      destructive: false, targets: [], scopes: [], targetCount: 2, messageCount: 2, outcomes: [],
      createdAt: '', expiresAt: '', incompleteAccounts: [],
    };
  }, { read: () => undefined, write: () => true }, async () => {
    calls.push('displayed');
    await read.pending;
    return {};
  });
  let active = true;
  const current = () => active ? accounts : undefined;
  const start = (previous: Promise<unknown> = read.pending) => prepareInboxSelection(input, current, previous, journal);
  const check = (id: string) => checkInboxReview(id, current, journal);
  return { input, owners, accounts, journal, calls, requests, read, review, sent, start, check, install, leave: () => { active = false; } };
}

test('wait for displayed read, retain both original targets and request review only', async t => {
  const f = fixture(t);
  const expected = structuredClone(f.input);
  const action = f.start();
  f.input.targets[0].threadId = 'later-selection';
  f.input.action = 'delete';
  f.accounts.accounts = structuredClone(f.owners);
  await Promise.resolve();
  assert.deepEqual(f.calls, []);
  f.read.finish();
  f.review.finish();
  const { plan } = await action;
  const state = f.journal.store.getState();
  const [{ prepare }] = Object.values(state.records);
  assert.deepEqual(prepare.targets, expected.targets);
  assert.equal(prepare.action, 'mark-unread');
  assert.equal(plan.status, 'awaiting_confirmation');
  assert.equal(state.openId, plan.id);
  assert.deepEqual(f.calls, ['prepare']);
});

test('any stale or unauthorized owner blocks the entire selection without creating a review', async t => {
  const f = fixture(t);
  const original = structuredClone(f.owners[1]);
  const changes: Partial<ConnectedAccount>[] = [
    { generation: randomUUID() }, { id: f.owners[0].id }, { provider: 'google' }, { state: 'reconnect' }, { state: 'disconnected' },
    { capabilities: { ...original.capabilities, mailModify: false } },
    { capabilities: { ...original.capabilities, mailRead: false } },
  ];
  for (const change of changes) {
    f.owners[1] = original;
    const read = delayed();
    const action = f.start(read.pending);
    f.owners[1] = { ...original, ...change };
    read.finish();
    await assert.rejects(action, /account changed|permission/);
  }
  f.owners[1] = original;
  f.input.targets[1].generation = undefined;
  await assert.rejects(f.start(), /account changed/);
  f.input.targets[1].generation = randomUUID();
  await assert.rejects(f.start(), /account changed/);
  f.input.targets[1].generation = original.generation;
  f.input.action = 'block-sender';
  await assert.rejects(f.start(), /sender actions/);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.journal.store.getState().records, {});
});

test('a new mail session or closing the workspace retires the waiting review', async t => {
  const f = fixture(t);
  const stale = f.start();
  f.install(randomUUID());
  f.read.finish();
  await assert.rejects(stale, /connection changed/);
  const abandoned = f.start();
  f.leave();
  await assert.rejects(abandoned, /account changed/);
  assert.deepEqual(f.calls, []);
});

test('a lost displayed read still requires the original journal recovery before any new review', async t => {
  const f = fixture(t);
  const target = { ...f.input.targets[0], generation: f.owners[0].generation };
  const earlier = f.journal.displayed({ target, messageIds: ['message'] });
  const action = f.start(earlier);
  f.read.fail(new Error('lost response'));
  await assert.rejects(earlier, /lost response/);
  await assert.rejects(action, /unconfirmed/);
  assert.deepEqual(f.calls, ['displayed']);
  assert.equal(Object.values(f.journal.store.getState().records)[0].pending, 'prepare');
});

test('a reconnect after dispatch saves the original review without opening it or resending', async t => {
  const f = fixture(t);
  const action = f.start();
  f.read.finish();
  await f.sent.pending;
  f.install();
  f.review.finish();
  await assert.rejects(action, /connection changed/);
  const state = f.journal.store.getState();
  const [record] = Object.values(state.records);
  assert.equal(state.openId, undefined);
  assert.equal(state.busy, false);
  assert.equal(record.pending, undefined);
  assert.equal(record.error, undefined);
  assert.equal(record.plan?.status, 'awaiting_confirmation');
  assert.equal(record.plan?.writerId, record.prepare.writerId);
  assert.deepEqual(f.calls, ['prepare']);
});

test('recovery always keeps the original receipt but opens it only for the current selection owner', async t => {
  for (const change of ['unchanged', 'leave', 'reconnect', 'lost permission', 'already reconnected']) {
    const f = fixture(t, true);
    f.read.finish();
    await assert.rejects(f.start(), /Lost review response/);
    const [id] = Object.keys(f.journal.store.getState().records);
    if (change === 'already reconnected') {
      f.owners[1].generation = randomUUID();
      f.install();
    }
    const check = f.check(id);
    await f.sent.pending;
    if (change === 'leave') f.leave();
    if (change === 'reconnect') f.install();
    if (change === 'lost permission') f.owners[0].capabilities.mailModify = false;
    f.review.finish();
    const plan = await check;
    const state = f.journal.store.getState();
    assert.equal(state.openId, change === 'unchanged' ? plan.id : undefined, change);
    assert.equal(state.records[id].plan?.id, plan.id);
    assert.equal(state.records[id].pending, undefined);
    assert.equal(state.records[id].error, undefined);
    assert.equal(state.busy, false);
    assert.deepEqual(f.calls, ['prepare', 'prepare']);
    assert.deepEqual(f.requests[1], f.requests[0]);
  }
});
