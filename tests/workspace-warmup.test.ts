import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visited, warmFrequentView } from '../apps/client/src/workspace-warmup.js';
import { createModuleRegistry } from '../apps/client/src/preload-lazy.js';

test('start with just the chosen views, reuse a pending load, retry a missed optional view', async () => {
  const registry = createModuleRegistry();
  let daily = 0,
    optional = 0;
  const home = registry.lazy(async () => {
    daily++;
    return { default: () => null };
  });
  const extra = registry.lazy(async () => {
    if (++optional === 1) throw Error('Interrupted');
    return { default: () => null };
  });
  await Promise.all([home.preload(), home.preload()]);
  assert.equal(daily, 1);
  assert.equal(optional, 0);
  await assert.rejects(extra.preload(), /Interrupted/);
  await extra.preload();
  assert.equal(optional, 2);
});

test('warm only a repeated route in the same tab and scope, with no data-saver, unknown key or storage bypass', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  let latest: string | undefined,
    loads = 0;
  const scope = { epoch: 'a', deviceId: 'b' };
  const views = {
    calendar: {
      async preload() {
        loads++;
      },
    },
  };
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: () => latest,
      setItem: (_: string, value: string) => {
        latest = value;
      },
    },
  });
  visited(scope, 'calendar');
  warmFrequentView(scope, views);
  assert.equal(loads, 0);
  visited(scope, 'home');
  visited(scope, 'calendar');
  warmFrequentView(scope, views, true);
  warmFrequentView({ ...scope, epoch: 'other' }, views);
  warmFrequentView({ ...scope, deviceId: 'other' }, views);
  assert.equal(loads, 0);
  warmFrequentView(scope, views);
  assert.equal(loads, 1);
  visited(scope, 'constructor');
  visited(scope, 'constructor');
  warmFrequentView(scope, views);
  latest = '{';
  warmFrequentView(scope, views);
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() {
      throw Error('No storage');
    },
  });
  visited(scope, 'calendar');
  warmFrequentView(scope, views);
  assert.equal(loads, 1);
});
