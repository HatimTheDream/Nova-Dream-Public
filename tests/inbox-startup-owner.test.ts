import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { type TestContext } from 'node:test';
import type { AccountsState } from '../packages/domain/accounts';
import type { Snapshot } from '../packages/domain/contracts';
import { getInboxMailApi } from '../apps/client/src/dreamclaw/inbox-transport';

// Keep the real account reader, scope replacement and session initialization.
// Only the page component and styles are unused by this startup path.
const loader = registerHooks({
  resolve(name, context, next) {
    if (name === './dreamclaw/pages/Inbox') return { url: 'test:inbox-page', shortCircuit: true };
    return next(name, context);
  },
  load(url, context, next) {
    if (url === 'test:inbox-page') return { format: 'module', source: 'export default null', shortCircuit: true };
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return next(url, context);
  },
});
const { prepareInboxStartup } = await import('../apps/client/src/OriginalInbox');
loader.deregister();

const workspace = (epoch: string, deviceId = 'desktop') => ({ epoch, deviceId }) as Snapshot;
const accounts = (revision: number): AccountsState => ({
  clients: [{ provider: 'google', configured: false, revision }], accounts: [], attempts: [], probes: [],
});
function delayed() {
  let reply!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { reply = resolve; });
  return { pending, reply };
}
function reads(t: TestContext, ...replies: (Response | Promise<Response>)[]) {
  const fetch = t.mock.method(globalThis, 'fetch', async (url: unknown, init: RequestInit) => {
    assert.equal(url, '/api/accounts');
    assert.equal(init.method, 'GET');
    const response = replies.shift();
    assert.ok(response, 'unexpected account read');
    return response;
  });
  return () => fetch.mock.callCount();
}

test('a delayed first Inbox read cannot replace a later session even after switching back to the original device', async t => {
  const late = delayed(), owner = workspace('same-epoch');
  const count = reads(t, late.pending, Response.json(accounts(2)), Response.json(accounts(3)));
  const progress: string[] = [];
  const first = prepareInboxStartup(owner, value => progress.push(value.phase));
  await prepareInboxStartup(workspace(owner.epoch, 'other-device'));
  await prepareInboxStartup(owner);
  const current = getInboxMailApi()!;
  late.reply(Response.json(accounts(1)));
  await assert.rejects(first, /mail connection changed/i);
  assert.deepEqual(progress, ['accounts']);
  assert.equal(count(), 3);
  assert.equal(getInboxMailApi(), current);
  current.assertCurrent();
});

test('a delayed Inbox recheck cannot reinstall an old epoch or launch a second preparation', async t => {
  const late = delayed(), owner = workspace('before-restore');
  const count = reads(t, Response.json(accounts(1)), late.pending, Response.json(accounts(2)));
  await prepareInboxStartup(owner);
  const progress: string[] = [];
  const recheck = prepareInboxStartup(owner, value => progress.push(value.phase));
  await prepareInboxStartup(workspace('after-restore'));
  const current = getInboxMailApi()!;
  late.reply(Response.json(accounts(1)));
  await assert.rejects(recheck, /mail connection changed/i);
  assert.deepEqual(progress, []);
  assert.equal(count(), 3);
  assert.equal(getInboxMailApi(), current);
  current.assertCurrent();
});

test('a replacement owns Inbox immediately, even while its accounts are still loading', async t => {
  const late = delayed(), next = delayed(), owner = workspace('outgoing');
  const count = reads(t, Response.json(accounts(1)), late.pending, next.pending);
  await prepareInboxStartup(owner);
  const old = getInboxMailApi();
  const recheck = prepareInboxStartup(owner);
  const replacement = prepareInboxStartup(workspace('incoming'));
  late.reply(Response.json(accounts(2)));
  await assert.rejects(recheck, /mail connection changed/i);
  assert.equal(getInboxMailApi(), old);
  next.reply(Response.json(accounts(3)));
  assert.deepEqual(await replacement, accounts(3));
  assert.notEqual(getInboxMailApi(), old);
  assert.equal(count(), 3);
});

test('reopening with unchanged accounts confirms readiness without replacing the mail session', async t => {
  const owner = workspace('steady');
  const count = reads(t, Response.json(accounts(1)), Response.json(accounts(1)), Response.json(accounts(1)));
  await prepareInboxStartup(owner);
  const current = getInboxMailApi();
  const progress: string[] = [];
  const first = prepareInboxStartup(owner);
  const second = prepareInboxStartup(owner, value => progress.push(value.phase));
  assert.deepEqual(await Promise.all([first, second]), [accounts(1), accounts(1)]);
  assert.deepEqual(progress, ['ready']);
  assert.equal(count(), 2);
  await prepareInboxStartup(owner);
  assert.equal(count(), 3);
  assert.equal(getInboxMailApi(), current);
});

test('one owner shares pending startup and recheck, propagates denial, and confirms changed accounts on retry', async t => {
  const first = delayed(), check = delayed(), owner = workspace('reopened');
  const count = reads(t, first.pending, check.pending, Response.json(accounts(2)), Response.json(accounts(2)));
  const opening = prepareInboxStartup(owner);
  const joined = prepareInboxStartup(owner);
  assert.equal(count(), 1);
  first.reply(Response.json(accounts(1)));
  assert.deepEqual(await Promise.all([opening, joined]), [accounts(1), accounts(1)]);
  const original = getInboxMailApi()!;
  const progress: string[] = [];
  const a = prepareInboxStartup(owner);
  const b = prepareInboxStartup(owner, value => progress.push(value.phase));
  assert.equal(count(), 2);
  check.reply(Response.json({ code: 'forbidden', message: 'Access denied' }, { status: 403 }));
  await Promise.all([assert.rejects(a, /Access denied/), assert.rejects(b, /Access denied/)]);
  assert.deepEqual(progress, []);
  assert.equal(getInboxMailApi(), original);
  assert.deepEqual(await prepareInboxStartup(owner), accounts(2));
  assert.equal(count(), 4);
  assert.throws(original.assertCurrent, /mail connection changed/i);
});
