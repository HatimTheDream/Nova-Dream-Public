import assert from 'node:assert/strict';
import test from 'node:test';
import { studioRead } from '../apps/client/src/studio-read';

const scope = { deviceId: 'device', epoch: 'original', cursor: 21 };

test('concurrent Profile and XP feedback share one read only for the same workspace revision', async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.method, 'GET');
    calls.push(url);
    return Response.json({ epoch: scope.epoch });
  });
  const first = studioRead(scope, 3000);
  assert.equal(studioRead({ ...scope }), first);
  const next = studioRead({ ...scope, cursor: 22 });
  const restored = studioRead({ ...scope, epoch: 'restored' });
  const device = studioRead({ ...scope, deviceId: 'other' });
  await Promise.all([first, next, restored, device]);
  assert.equal(calls.length, 4);
  await studioRead({ ...scope, deviceId: 'other' });
  assert.deepEqual(calls, Array(5).fill('/api/profile/progress'));
});

test('an older read cannot evict a pending one, and a failed request allows a fresh retry', async t => {
  const replies: Array<(response: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>(resolve => replies.push(resolve)));
  const old = studioRead(scope);
  const newer = { ...scope, cursor: 22 };
  const pending = studioRead(newer);
  replies[0](Response.json({ epoch: scope.epoch }));
  await old;
  assert.equal(studioRead(newer), pending);
  replies[1](Response.json({ message: 'Offline' }, { status: 503 }));
  await assert.rejects(pending);
  const retry = studioRead(newer);
  assert.notEqual(retry, pending);
  replies[2](Response.json({ epoch: 'checked' }));
  assert.equal((await retry).epoch, 'checked');
});
