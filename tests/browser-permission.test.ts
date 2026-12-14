import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { ManagedRuntime } from '../apps/service/runtime.js';
import { Store } from '../apps/service/store.js';

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'nova-browser-permission-'));
  const store = new Store(directory);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const root = join(directory, 'openclaw-runtime'), config = join(root, 'openclaw.json');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'edition3-runtime.identity'), 'edition3-owned-gateway\n');
  writeFileSync(config, '{}');
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'openclaw', version: '2026.9.8' }));
  const entry = join(directory, 'openclaw.mjs');
  // Preseed both ports. The fixture never reserves a socket or launches an app.
  store.internalWrite('runtime:configuration', { port: 14569, entry, token: 'fixture' });
  store.internalWrite('browser:port', 14567);
  const save = (enabled: boolean, epoch = store.epoch) =>
    store.internalWrite('browser:setting', { enabled, epoch, requestId: randomUUID() });
  const runtime = new ManagedRuntime(store, {
    status: () => ({ state: 'disconnected', methods: [], grantedScopes: [], message: '', modelAuthReady: false }),
    configure: async () => { throw Error('Unexpected gateway connection'); },
  });
  runtime['entry'] = () => entry;
  let reachedLaunch = false;
  runtime['nodePath'] = () => { reachedLaunch = true; throw Error('Stop before spawn'); };

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let starts = 0;
  const grants: boolean[] = [];
  const network = runtime['browserNetwork'];
  t.mock.method(network, 'start', async () => {
    if (++starts === 1) await gate;
    return 'http://127.0.0.1:14568';
  });
  t.mock.method(network, 'enable', (value: boolean) => {
    if (value) assert.equal(JSON.parse(readFileSync(config, 'utf8')).browser.defaultProfile, 'nova-work');
    grants.push(value);
  });
  function launch() {
    const preparing = runtime.start();
    assert.equal(starts, 1, 'startup is waiting for the proxy');
    return async () => {
      release();
      await preparing;
      assert.ok(reachedLaunch, 'startup reached the process boundary');
    };
  }
  return { store, runtime, save, launch, release, grants, config };
}

test('startup restores an unchanged grant only after saving its browser configuration', async t => {
  const f = fixture(t);
  f.save(true);
  const finish = f.launch();
  assert.ok(!f.grants.includes(true));
  await finish();
  assert.equal(f.grants.at(-1), true);
});

for (const change of ['disable', 'different epoch', 'recovery pause']) {
  test(`startup respects a ${change} while the proxy is preparing`, async t => {
    const f = fixture(t);
    f.save(true);
    const finish = f.launch();
    if (change === 'disable') f.save(false);
    if (change === 'different epoch') f.save(true, randomUUID());
    if (change === 'recovery pause') f.store.internalWrite('recovery:state', { held: false, effectsPaused: true });
    await finish();
    assert.ok(!f.grants.includes(true));
  });
}

test('a newer explicit disable wins over startup even if its configuration save fails', async t => {
  const f = fixture(t);
  f.save(true);
  const finish = f.launch();
  f.save(false);
  writeFileSync(f.config, JSON.stringify({ tools: { deny: {} } }));
  await assert.rejects(f.runtime.configureBrowser(false), TypeError);
  writeFileSync(f.config, '{}');
  await finish();
  assert.ok(!f.grants.includes(true));
});

test('a pending opt-in cannot overwrite or re-enable after a concurrent disable', async t => {
  const f = fixture(t);
  f.save(false);
  const enabling = f.runtime.configureBrowser(true);
  f.save(false);
  await f.runtime.configureBrowser(false);
  const disabled = readFileSync(f.config, 'utf8');
  f.release();
  await assert.rejects(enabling, { code: 'browser_changed' });
  assert.equal(readFileSync(f.config, 'utf8'), disabled);
  assert.ok(!f.grants.includes(true));
});

test('a replacement setting with the same disabled value supersedes a pending grant', async t => {
  const f = fixture(t);
  f.save(false);
  const enabling = f.runtime.configureBrowser(true);
  f.save(false);
  f.release();
  await assert.rejects(enabling, { code: 'browser_changed' });
  assert.equal(readFileSync(f.config, 'utf8'), '{}');
  assert.ok(!f.grants.includes(true));
});

test('startup leaves a newer explicit opt-in intact after proxy preparation', async t => {
  const f = fixture(t);
  f.save(false);
  const finish = f.launch();
  f.save(false);
  await f.runtime.configureBrowser(true);
  assert.equal(f.grants.at(-1), true);
  const granted = [...f.grants];
  await finish();
  assert.deepEqual(f.grants, granted);
});
