import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AssistantConnection } from '../packages/domain/assistant.js';
import { HostBrowser } from '../apps/service/host-browser.js';
import { Store } from '../apps/service/store.js';
import { BrowserNetwork } from '../apps/service/browser-network.js';
import { ManagedRuntime } from '../apps/service/runtime.js';
class Transport {
  connection: AssistantConnection = {
    state: 'ready',
    url: 'ws://127.0.0.1:4444',
    generation: 'first',
    methods: ['browser.request'],
    grantedScopes: ['operator.admin'],
    message: 'Fixture',
    modelAuthReady: true,
  };
  calls: any[] = [];
  wait?: (path: string) => Promise<void>;
  reply?: { path: string; value: unknown };
  stops = 0;
  fail = false;
  snapshot = '- button "Save" [ref=e1]';
  tabUrl = 'https://example.com/';
  status() {
    return this.connection;
  }
  start() {}
  async stop() { this.stops++; }
  subscribe() {
    return () => {};
  }
  async models() {
    return [];
  }
  attachmentPolicy() {
    return {};
  }
  async request<T>(_method: string, params: any): Promise<T> {
    this.calls.push(params);
    if (this.wait) await this.wait(params.path);
    if (this.reply && this.reply.path === params.path) return this.reply.value as T;
    if (this.fail && params.path === '/act') throw Error('Lost response');
    const response =
      params.path === '/'
        ? { enabled: true, running: true }
        : params.path === '/tabs'
          ? { tabs: [{ targetId: 'tab1', url: this.tabUrl, title: 'Example' }] }
          : params.path === '/snapshot'
            ? { url: 'https://example.com/', snapshot: this.snapshot }
            : params.path === '/screenshot'
              ? {}
              : { targetId: 'tab1', ok: true };
    return response as T;
  }
}
function fixture(t: any, configureRuntime: (enabled: boolean) => Promise<void> = async () => {}) {
  const directory = mkdtempSync(join(tmpdir(), 'nova-browser-')),
    store = new Store(directory),
    transport = new Transport();
  let now = 1000;
  const browser = new HostBrowser(
    store,
    transport,
    () => transport,
    configureRuntime,
    () => now
  );
  t.after(async () => {
    await browser.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    store,
    transport,
    browser,
    advance: () => {
      now += 120001;
    },
  };
}
test('browser stays disabled until selected, uses only the Nova profile, and refuses stale observations', async (t) => {
  const f = fixture(t);
  assert.equal((await f.browser.state()).enabled, false);
  assert.equal(f.transport.calls.length, 0);
  await f.browser.configure('owner', { requestId: randomUUID(), epoch: f.store.epoch, enabled: true });
  const o = await f.browser.observe('owner', 'tab1');
  assert.match(o.text, /Save/);
  assert.equal(o.image, undefined);
  const id = randomUUID();
  assert.equal(
    (await f.browser.act('owner', id, { action: 'click', targetId: 'tab1', ref: 'e1', observationId: o.id }))
      .state,
    'completed'
  );
  assert(f.transport.calls.every((c) => c.query.profile === 'nova-work'));
  f.advance();
  await assert.rejects(
    f.browser.act('owner', randomUUID(), {
      action: 'click',
      targetId: 'tab1',
      ref: 'e1',
      observationId: o.id,
    }),
    /Observe/
  );
  await f.browser.configure('owner', { requestId: randomUUID(), epoch: f.store.epoch, enabled: false });
  await assert.rejects(f.browser.observe('owner', 'tab1'), /Enable/);
});
test('a disconnected browser action is never replayed; reused IDs and revoked task access are rejected', async (t) => {
  const f = fixture(t);
  await f.browser.configure('owner', { requestId: randomUUID(), epoch: f.store.epoch, enabled: true });
  const o = await f.browser.observe('owner', 'tab1'),
    id = randomUUID(),
    input = { action: 'click', targetId: 'tab1', ref: 'e1', observationId: o.id };
  f.transport.fail = true;
  assert.equal((await f.browser.act('owner', id, input)).state, 'unknown');
  assert.equal((await f.browser.act('owner', id, input)).state, 'unknown');
  assert.equal(f.transport.calls.filter((c) => c.path === '/act').length, 1);
  await assert.rejects(f.browser.act('owner', id, { ...input, ref: 'e2' }), /different input/);
  await assert.rejects(
    f.browser.act('owner', randomUUID(), input, () => {
      throw Error('Revoked');
    }),
    /Revoked/
  );
});

test('simultaneous retries make one action and a newer observation invalidates older element references', async (t) => {
  const f = fixture(t);
  await f.browser.configure('owner', { requestId: randomUUID(), epoch: f.store.epoch, enabled: true });
  const old = await f.browser.observe('owner', 'tab1'),
    fresh = await f.browser.observe('owner', 'tab1');
  await assert.rejects(
    f.browser.act('owner', randomUUID(), {
      action: 'click',
      targetId: 'tab1',
      ref: 'e1',
      observationId: old.id,
    }),
    /Observe/
  );
  const id = randomUUID(),
    input = { action: 'click', targetId: 'tab1', ref: 'e1', observationId: fresh.id };
  const results = await Promise.all([f.browser.act('owner', id, input), f.browser.act('owner', id, input)]);
  assert(results.every((r) => r.state === 'completed'));
  assert.equal(f.transport.calls.filter((c) => c.path === '/act').length, 1);
  await assert.rejects(f.browser.act('owner', randomUUID(), input), /Observe/);
});
test('a failed enable never claims that browsing is enabled and an old setting receipt cannot undo a newer choice', async (t) => {
  const f = fixture(t),
    broken = new HostBrowser(
      f.store,
      f.transport,
      () => f.transport,
      async () => {
        throw Error('Config write failed');
      }
    );
  await assert.rejects(
    broken.configure('owner', { requestId: randomUUID(), epoch: f.store.epoch, enabled: true }),
    /Config write/
  );
  assert.equal((await broken.state()).enabled, false);
  await broken.close();
  const first = { requestId: randomUUID(), epoch: f.store.epoch, enabled: true };
  await f.browser.configure('owner', first);
  await f.browser.configure('owner', { requestId: randomUUID(), epoch: f.store.epoch, enabled: false });
  await f.browser.configure('owner', first);
  assert.equal((await f.browser.state()).enabled, false);
});

test('host page actions require the observing device and the same controls even when the URL stays fixed', async (t) => {
  const { browser, store, transport } = fixture(t);
  await browser.configure('owner', { requestId: randomUUID(), epoch: store.epoch, enabled: true });
  const observation = await browser.observe('owner', 'tab1');
  const act = (device: string, ref = 'e1') =>
    browser.act(device, randomUUID(), {
      action: 'click',
      targetId: 'tab1',
      ref,
      observationId: observation.id,
    });
  await assert.rejects(act('other'), /Observe/);
  await assert.rejects(act('owner', 'missing'), /Observe/);
  transport.snapshot = '- button "Delete" [ref=e1]';
  await assert.rejects(act('owner'), /Observe/);
  assert.equal(transport.calls.filter((c) => c.path === '/act').length, 0);
  const fresh = await browser.observe('owner', 'tab1');
  assert.equal(store.internalRead('browser:observation:' + observation.id), undefined);
  assert.equal(store.internalRead('browser:tab:tab1'), fresh.id);
  transport.tabUrl = 'https://example.com/other';
  await assert.rejects(browser.observe('owner', 'tab1'), /Observe/);
});

test('disabling the browser invalidates outstanding reviews even if re-enabled on the same host', async (t) => {
  const { browser, store } = fixture(t);
  const configure = (enabled: boolean) =>
    browser.configure('owner', { epoch: store.epoch, requestId: randomUUID(), enabled });
  await configure(true);
  const observation = await browser.observe('owner', 'tab1');
  await configure(false);
  await configure(true);
  await assert.rejects(
    browser.act('owner', randomUUID(), {
      action: 'click',
      targetId: 'tab1',
      ref: 'e1',
      observationId: observation.id,
    }),
    /Observe/
  );
});

test('a revoked request never reaches the browser after the controller reconnects', async (t) => {
  const { browser, store, transport } = fixture(t);
  await browser.configure('owner', { requestId: randomUUID(), epoch: store.epoch, enabled: true });
  let active = true;
  const result = browser.act('owner', randomUUID(), { action: 'open', url: 'https://example.com/' }, () => {
    if (!active) throw Error('Permission revoked');
  });
  active = false;
  assert.notEqual((await result).state, 'completed');
  assert.equal(transport.calls.filter((c) => c.path === '/tabs/open').length, 0);
  transport.connection.grantedScopes = [];
  await assert.rejects(browser.observe('owner', 'tab1'));
  await assert.rejects(browser.observe('owner', 'tab1'));
});

function pause() {
  let resume!: () => void;
  const promise = new Promise<void>(resolve => { resume = resolve; });
  return { promise, resume };
}

test('revocation during runtime startup rolls back the opt-in before any durable browser grant', async t => {
  const gate = pause(), settings: boolean[] = [];
  let paired = true;
  const { browser, store, transport } = fixture(t, async enabled => {
    settings.push(enabled);
    if (enabled) await gate.promise;
  });
  const cmd = { epoch: store.epoch, requestId: randomUUID(), enabled: true };
  const request = browser.configure('phone', cmd, () => {
    if (!paired) throw Error('Revoked');
  });
  paired = false;
  gate.resume();
  await assert.rejects(request, /Revoked/);
  assert.deepEqual(settings, [true, false]);
  assert.deepEqual(store.internalRead('browser:setting'), { ...cmd, enabled: false });
  assert.equal((await browser.configure('phone', cmd)).enabled, false);
  assert.deepEqual(transport.calls, []);
});

test('revocation during the final tab read preserves the earlier observation and blocks disclosure', async t => {
  const { browser, store, transport } = fixture(t);
  await browser.configure('owner', { epoch: store.epoch, requestId: randomUUID(), enabled: true });
  const earlier = await browser.observe('owner', 'tab1');
  let reads = 0, paired = true;
  const entered = pause(), gate = pause();
  transport.wait = async path => {
    if (path === '/tabs' && ++reads === 2) { entered.resume(); await gate.promise; }
  };
  const request = browser.observe('phone', 'tab1', () => {
    if (!paired) throw Error('Revoked');
  });
  await entered.promise;
  paired = false;
  gate.resume();
  await assert.rejects(request, /Revoked/);
  assert.equal(store.internalRead('browser:tab:tab1'), earlier.id);
  assert.deepEqual(store.internalList<{ id: string }>('browser:observation:').map(item => item.id), [earlier.id]);
});

test('revocation during the first tab read blocks further capture and action preflight', async t => {
  const { browser, store, transport } = fixture(t);
  await browser.configure('owner', { epoch: store.epoch, requestId: randomUUID(), enabled: true });
  const earlier = await browser.observe('phone', 'tab1');
  const id = randomUUID();
  let paired = true;
  const authorize = () => { if (!paired) throw Error('Revoked'); };
  transport.wait = async path => { if (path === '/tabs') paired = false; };
  const before = transport.calls.length;
  await assert.rejects(browser.observe('phone', 'tab1', authorize), /Revoked/);
  paired = true;
  await assert.rejects(browser.act('phone', id, {
    action: 'click', ref: 'e1', targetId: 'tab1', observationId: earlier.id,
  }, authorize), /Revoked/);
  assert.deepEqual(transport.calls.slice(before).map(call => call.path), ['/tabs', '/tabs']);
  assert.equal(store.internalRead('browser:action:' + id), undefined);
  assert.equal(store.internalRead('browser:tab:tab1'), earlier.id);
});

test('read-only receipt requires both exact admission and matching action, without contacting the browser', t => {
  const { browser, store, transport } = fixture(t);
  const cmd = { epoch: store.epoch, requestId: randomUUID(), input: { action: 'open' as const, url: 'https://example.org/' } };
  const intent = { type: 'browser.action', ...cmd }, key = 'browser:action:' + cmd.requestId;
  const check = () => browser.receipt('owner', cmd);
  const missing = { status: 404, code: 'browser_receipt_unavailable' };
  assert.throws(check, missing);
  assert.equal(store.replayAdmission('owner', cmd, intent), undefined);
  const result = { id: cmd.requestId, at: 100, state: 'completed', targetId: 'one', message: 'Confirmed' };
  store.internalWrite(key, { ...result, input: cmd.input });
  assert.throws(check, missing, 'an unrelated action with the same ID has no matching admission');
  store.internalDelete(key);
  store.admit('owner', cmd, intent, () => ({ accepted: true }));
  assert.throws(check, missing, 'admission alone does not imply an outcome');
  assert.equal(store.internalRead(key), undefined);
  assert.throws(() => browser.receipt('other', cmd), { code: 'request_reused' });
  assert.throws(() => browser.receipt('owner', { ...cmd, epoch: randomUUID() }), { code: 'epoch_changed' });
  assert.throws(() => browser.receipt('owner', { ...cmd, input: { ...cmd.input, url: 'https://other.example/' } }), { code: 'request_reused' });
  for (const change of [{ input: { ...cmd.input, url: 'https://other.example/' } }, { id: randomUUID() }, { state: 'other' }]) {
    store.internalWrite(key, { ...result, input: cmd.input, ...change });
    assert.throws(check, missing);
  }
  const incomplete = { ...result, targetId: undefined, input: cmd.input };
  store.internalWrite(key, incomplete);
  assert.equal(check().state, 'unknown', 'a legacy result without a confirmed tab cannot clear a reminder');
  assert.equal(store.internalRead<{state: string}>(key)?.state, 'completed');
  const orphan = { ...result, input: cmd.input, state: 'running' };
  store.internalWrite(key, orphan);
  assert.equal(check().state, 'unknown');
  assert.deepEqual(store.internalRead(key), orphan, 'checking cannot rewrite an interrupted receipt');
  store.internalWrite(key, { ...result, input: cmd.input, privateNote: 'never expose' });
  assert.deepEqual(check(), result);
  assert.deepEqual(browser.result(cmd.requestId), result);
  assert.deepEqual(transport.calls, []);
});

test('checking during tab preflight or dispatch is immediate and never repeats the action', async t => {
  const { browser, store, transport } = fixture(t);
  await browser.configure('owner', { epoch: store.epoch, requestId: randomUUID(), enabled: true });
  const cmd = { epoch: store.epoch, requestId: randomUUID(), input: { action: 'close' as const, targetId: 'tab1' } };
  store.admit('owner', cmd, { type: 'browser.action', ...cmd }, () => ({ accepted: true }));
  const preflight = pause(), dispatch = pause(), entered = pause();
  transport.wait = async path => {
    if (path === '/tabs') await preflight.promise;
    if (path === '/tabs/tab1') { entered.resume(); await dispatch.promise; }
  };
  const work = browser.act('owner', cmd.requestId, cmd.input);
  try {
    assert.equal(store.internalRead('browser:action:' + cmd.requestId), undefined);
    assert.equal(browser.receipt('owner', cmd).state, 'running');
    preflight.resume();
    await entered.promise;
    assert.equal(browser.receipt('owner', cmd).state, 'running');
  } finally {
    preflight.resume();
    dispatch.resume();
  }
  const result = await work;
  assert.equal(result.state, 'completed');
  const count = transport.calls.length;
  assert.deepEqual(browser.receipt('owner', cmd), result);
  assert.deepEqual(await browser.act('owner', cmd.requestId, cmd.input), result);
  assert.equal(transport.calls.length, count);
  assert.equal(transport.calls.filter(c => c.path === '/tabs/tab1').length, 1);
});

test('an opt-in is unavailable until configuration succeeds, and a failed grant cannot be replayed', async t => {
  const gate = pause();
  let attempts = 0;
  const { browser, store, transport } = fixture(t, async () => {
    attempts++;
    await gate.promise;
    throw Error('Could not save');
  });
  const cmd = { epoch: store.epoch, requestId: randomUUID(), enabled: true };
  const work = browser.configure('owner', cmd);
  try {
    assert.equal(store.internalRead<{enabled: boolean}>('browser:setting')?.enabled, false);
    assert.equal((await browser.state()).enabled, false);
    await assert.rejects(browser.observe('owner', 'tab1'), { code: 'browser_disabled' });
    await assert.rejects(browser.act('owner', randomUUID(), { action: 'open', url: 'https://example.org/' }), { code: 'browser_disabled' });
  } finally { gate.resume(); }
  await assert.rejects(work, /Could not save/);
  assert.equal((await browser.configure('owner', cmd)).enabled, false);
  assert.equal(attempts, 1);
  assert.deepEqual(transport.calls, []);
});

test('a failed disable disconnects control and late tab reads cannot restore permission', async t => {
  const { browser, store, transport } = fixture(t, async enabled => {
    if (!enabled) throw Error('Missing config');
  });
  const change = (enabled: boolean) => browser.configure('owner', { epoch: store.epoch, requestId: randomUUID(), enabled });
  await change(true);
  const entered = pause(), gate = pause();
  transport.wait = async path => { if (path === '/tabs') { entered.resume(); await gate.promise; } };
  const read = browser.state();
  await entered.promise;
  try {
    await assert.rejects(change(false), /Missing config/);
    assert.equal(transport.stops, 1);
    assert.equal(transport.calls.filter(c => c.path === '/stop').length, 1);
  } finally { gate.resume(); }
  const result = await read;
  assert.equal(result.enabled, false);
  assert.deepEqual(result.tabs, []);
  await assert.rejects(browser.observe('owner', 'tab1'), { code: 'browser_disabled' });
});

test('network opt-in follows a successful config save and revocation precedes reading the config', async t => {
  const { store, transport } = fixture(t);
  const runtime = new ManagedRuntime(store, { status: () => transport.status(), configure: async () => transport.status() });
  const dir = join(store.directory, 'openclaw-runtime'), config = join(dir, 'openclaw.json');
  mkdirSync(dir, { recursive: true });
  store.internalWrite('browser:port', 14567);
  const grants: boolean[] = [];
  t.mock.method(BrowserNetwork.prototype, 'start', async () => 'http://127.0.0.1:14568');
  t.mock.method(BrowserNetwork.prototype, 'enable', (enabled: boolean) => {
    grants.push(enabled);
    if (enabled) assert.equal(JSON.parse(readFileSync(config, 'utf8')).browser.defaultProfile, 'nova-work');
  });
  writeFileSync(config, JSON.stringify({ tools: { deny: {} } }));
  await assert.rejects(runtime.configureBrowser(true), TypeError);
  assert.deepEqual(grants, [false]);
  writeFileSync(config, '{}');
  await runtime.configureBrowser(true);
  assert.equal(grants.at(-1), true);
  rmSync(config);
  await assert.rejects(runtime.configureBrowser(false), { code: 'browser_runtime' });
  assert.equal(grants.at(-1), false);
});

test('a late response from an earlier grant cannot confirm a request after re-enabling', async t => {
  const { browser, store, transport } = fixture(t);
  const change = (enabled: boolean) => browser.configure('owner', { epoch: store.epoch, requestId: randomUUID(), enabled });
  await change(true);
  const cmd = { epoch: store.epoch, requestId: randomUUID(), input: { action: 'open' as const, url: 'https://example.org/' } };
  store.admit('owner', cmd, { type: 'browser.action', ...cmd }, () => ({ accepted: true }));
  const entered = pause(), gate = pause();
  transport.wait = async path => { if (path === '/tabs/open') { entered.resume(); await gate.promise; } };
  const original = browser.act('owner', cmd.requestId, cmd.input);
  await entered.promise;
  try {
    await change(false);
    assert.equal((await change(true)).enabled, true);
  } finally { gate.resume(); }
  const result = await original;
  assert.equal(result.state, 'unknown');
  assert.deepEqual(browser.receipt('owner', cmd), result);
  assert.equal(transport.calls.filter(c => c.path === '/tabs/open').length, 1);
});

test('a receipt for a different target cannot confirm closing the requested tab', t => {
  const { browser, store } = fixture(t);
  const cmd = { epoch: store.epoch, requestId: randomUUID(), input: { action: 'close' as const, targetId: 'tab1' } };
  store.admit('owner', cmd, { type: 'browser.action', ...cmd }, () => ({ accepted: true }));
  store.internalWrite('browser:action:' + cmd.requestId, {
    id: cmd.requestId, input: cmd.input, targetId: 'tab2', message: 'Confirmed', state: 'completed', at: 100,
  });
  assert.throws(() => browser.receipt('owner', cmd), { code: 'browser_receipt_unavailable' });
});

test('only a matching route acknowledgement confirms an action and its saved receipt', async t => {
  const { browser, store, transport } = fixture(t);
  await browser.configure('owner', { epoch: store.epoch, requestId: randomUUID(), enabled: true });
  const open = { action: 'open', url: 'https://example.org/' } as const;
  const close = { action: 'close', targetId: 'tab1' } as const;
  for (const [path, value, expected] of [
    ['/tabs/open', {}, 'unknown'],
    ['/tabs/open', { ok: true, targetId: ' ' }, 'unknown'],
    ['/tabs/open', { targetId: 'tab2', url: open.url }, 'completed'],
    ['/tabs/tab1', { ok: true }, 'completed'],
    ['/tabs/tab1', { ok: true, targetId: 'other' }, 'unknown'],
    ['/tabs/tab1', {}, 'unknown'],
    ['/act', { ok: true }, 'unknown'],
    ['/act', { ok: true, targetId: 'tab1', blockedByDialog: true }, 'unknown'],
    ['/act', { ok: true, targetId: 'other' }, 'unknown'],
    ['/act', { ok: true, targetId: 'tab1' }, 'completed'],
    ['/act', { ok: false }, 'failed'],
  ] as const) {
    const input = path === '/tabs/open' ? open : path === '/tabs/tab1' ? close : {
      action: 'scroll' as const, targetId: 'tab1', ref: 'e1',
      observationId: (await browser.observe('owner', 'tab1')).id,
    };
    const cmd = { epoch: store.epoch, requestId: randomUUID(), input };
    store.admit('owner', cmd, { type: 'browser.action', ...cmd }, () => ({ accepted: true }));
    transport.reply = { path, value };
    const before = transport.calls.length;
    const result = await browser.act('owner', cmd.requestId, input);
    assert.equal(result.state, expected, path + ' ' + JSON.stringify(value));
    assert.equal(result.targetId, expected !== 'completed' ? undefined : input === open ? 'tab2' : 'tab1');
    assert.deepEqual(browser.receipt('owner', cmd), result);
    assert.deepEqual(await browser.act('owner', cmd.requestId, input), result);
    assert.equal(transport.calls.slice(before).filter(call => call.path === path).length, 1);
  }
});
