import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { request } from '../apps/client/src/api.js';
import { ConditionalReads } from '../apps/client/src/conditional-reads.js';
import { maintenance, maintainSnapshot, usableCopy } from '../apps/client/src/maintenance.js';
import type { Snapshot } from '../packages/domain/contracts.js';

const snapshot = {
  epoch: 'a',
  deviceId: 'device',
  cursor: 3,
  layout: { value: {} },
  drafts: [],
  tasks: [],
  projects: [],
  capabilities: {},
} as unknown as Snapshot;
const etag = '"e3-' + 'a'.repeat(64) + '"';
const complete = () => Response.json(snapshot, { headers: { ETag: etag } });
const mismatch = () => new Response(null, { status: 304, headers: { ETag: '"stale"' } });

test('a mismatched 304 triggers one fresh GET with the same deadline, then reuses its verified result', async (t) => {
  const seen: RequestInit[] = [];
  const queue = [
    complete(),
    mismatch(),
    complete(),
    new Response(null, { status: 304, headers: { ETag: etag } }),
  ];
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    seen.push(init);
    return queue.shift()!;
  });
  for (let read = 0; read < 3; read++) assert.deepEqual(await request('snapshot'), snapshot);
  assert.deepEqual(
    seen.map((init) => new Headers(init.headers).get('if-none-match')),
    [null, etag, null, etag]
  );
  assert.equal(seen[1].signal, seen[2].signal);
  assert.deepEqual(
    maintenance.read().repairs.map((r) => [r.check, r.ok]),
    [['read', true]]
  );
});

test('invalid repairs stop, never repeat mutations, and access loss resets the receipt', async (t) => {
  const queue = [
    Response.json({}),
    complete(),
    mismatch(),
    mismatch(),
    mismatch(),
    Response.json({ message: 'Sign in' }, { status: 403 }),
  ];
  const send = t.mock.method(globalThis, 'fetch', async () => queue.shift()!);
  await request('session', {});
  await request('snapshot');
  await assert.rejects(request('snapshot'));
  assert.equal(maintenance.read().repairs[0]?.ok, false);
  await assert.rejects(request('commands', { id: 'once' }));
  await assert.rejects(request('snapshot'), /Sign in/);
  assert.equal(send.mock.callCount(), 6);
  assert.equal(maintenance.read().repairs.length, 0);
});

test('a delayed ticket cannot evict, repair or overwrite a newer response', () => {
  const reads = new ConditionalReads();
  const path = 'snapshot';
  reads.accept(path, reads.begin(path), etag, '{}');
  const old = reads.begin(path);
  reads.accept(path, reads.begin(path), etag, '{"new":true}');
  reads.forget(path, old);
  assert.equal(reads.repairable(path, old, null), false);
  reads.accept(path, old, etag, '{}');
  assert.equal(reads.begin(path).entry?.json, '{"new":true}');
  reads.clear();
  assert.equal(reads.repairable(path, old, null), false);
});

test('the memory budget drops only the oldest body, and only six anonymous receipts survive', () => {
  const reads = new ConditionalReads();
  reads.clear();
  const body = JSON.stringify('x'.repeat(3 * 1024 * 1024));
  for (const path of ['snapshot', 'assistant/state']) reads.accept(path, reads.begin(path), etag, body);
  assert.equal(reads.begin('snapshot').entry, undefined);
  assert.equal(maintenance.read().held, body.length);
  assert.equal(maintenance.read().repairs[0].check, 'memory');
  for (let i = 0; i < 10; i++) maintenance.record('read', true);
  assert.equal(maintenance.read().repairs.length, 6);
  reads.clear();
  assert.equal(maintenance.read().held, 0);
});

test('only a local desktop gets a verified offline repair, with quota recovery and no draft writes', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    maintenance.reset();
  });
  const key = 'e3:snapshot';
  let writes = 0,
    full = false,
    value = '{';
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem(name: string) {
        assert.equal(name, key);
        return value;
      },
      setItem(name: string, next: string) {
        assert.equal(name, key);
        if (full) throw Error('quota');
        value = next;
        writes++;
      },
    },
  });
  assert.equal(usableCopy({} as Snapshot), false);
  maintainSnapshot(snapshot, false);
  assert.equal(writes, 0);
  maintainSnapshot(snapshot, true);
  assert.deepEqual(JSON.parse(value), snapshot);
  assert.equal(maintenance.read().repairs[0].ok, true);
  maintainSnapshot(snapshot, true);
  assert.equal(maintenance.read().skipped, 1);
  maintainSnapshot({ ...snapshot, cursor: 2 }, true);
  assert.equal(writes, 1);
  full = true;
  const updated = { ...snapshot, cursor: 4 };
  maintainSnapshot(updated, true);
  maintainSnapshot(updated, true);
  assert.equal(maintenance.read().repairs.length, 2);
  assert.deepEqual(JSON.parse(value), snapshot);
  full = false;
  maintainSnapshot(updated, true);
  assert.equal(maintenance.read().repairs[0].ok, true);
  maintainSnapshot({ ...snapshot, epoch: 'b' }, true);
  assert.deepEqual(maintenance.read().repairs, []);
});
