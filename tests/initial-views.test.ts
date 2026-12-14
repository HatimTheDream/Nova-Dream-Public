import test from 'node:test';
import assert from 'node:assert/strict';
import type { Snapshot } from '../packages/domain/contracts';
import { keepPreparedView, prepareInitialViews, readPreparedView } from '../apps/client/src/prepared-views';
import { preparedCalendarWindow } from '../apps/client/src/calendar-window';

const workspace = (epoch: string) => ({ epoch, deviceId: 'phone', layout: { value: { timezone: 'UTC' } } } as Snapshot);
const profile = 'profile/progress';
const team = 'agents/hub?archived=false';
const hub = { agents: [], roster: [], layout: { rooms: [] } };
const ready = (snap: Snapshot, url: string) => Response.json(url === '/api/' + team ? hub : { epoch: snap.epoch, deviceId: snap.deviceId });
const run = (snap: Snapshot, saveData = false) => prepareInitialViews(snap, new AbortController().signal, saveData);

test('Data Saver keeps the tab identity without speculative endpoint calls', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request'); });
  const snap = workspace('conserve');
  keepPreparedView(snap, profile, { old: true });
  await run(snap, true);
  assert.equal(readPreparedView(snap, profile), undefined);
  assert.ok(preparedCalendarWindow()?.id);
  assert.equal(fetch.mock.callCount(), 0);
});

test('a transient preview failure discards old data and keeps healthy sibling views', async t => {
  const snap = workspace('current');
  keepPreparedView(snap, profile, { old: true });
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.method, 'GET');
    paths.push(url.slice(5));
    if (url === '/api/' + profile) return Response.json({ code: 'temporarily_unavailable' }, { status: 503 });
    if (url === '/api/' + team) return Response.json(hub);
    return ready(snap, url);
  });
  await run(snap);
  assert.equal(paths.length, 3);
  assert.equal(readPreparedView(snap, profile), undefined);
  assert.deepEqual(readPreparedView(snap, team), hub);
  const calendar = paths.find(path => path.startsWith('calendar/state?'))!;
  assert.deepEqual(readPreparedView(snap, calendar), { epoch: snap.epoch, deviceId: snap.deviceId });
});

test('the preview deadline allows the destination to load on demand', async t => {
  const snap = workspace('timeout');
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/api/' + team) throw new DOMException('read deadline', 'TimeoutError');
    return ready(snap, url);
  });
  await run(snap);
  assert.equal(readPreparedView(snap, team), undefined);
  assert.ok(readPreparedView(snap, profile));
});

test('denials, version and workspace changes remain hard failures with no partial publication', async t => {
  for (const [name, path, body, status] of [
    ['denied', profile, { code: 'request_failed' }, 403],
    ['version', profile, { code: 'client_update' }, 503],
    ['pairing', profile, { code: 'phone_pair_required' }, 503],
    ['closing', profile, { code: 'service_closing' }, 503],
    ['missing roster', team, { agents: [] }, 200],
    ['team mismatch', team, { ...hub, epoch: 'other' }, 200],
    ['invalid', profile, {}, 200],
    ['missing device', 'calendar/', { epoch: 'missing device' }, 200],
    ['wrong device', 'calendar/', { epoch: 'wrong device', deviceId: 'other' }, 200],
  ] as const) {
    const snap = workspace(name);
    const fetch = t.mock.method(globalThis, 'fetch', async (url: string) =>
      url.startsWith('/api/' + path) ? Response.json(body, { status }) : ready(snap, url)
    );
    try {
      await assert.rejects(run(snap), name);
      assert.equal(readPreparedView(snap, profile), undefined);
      assert.equal(readPreparedView(snap, team), undefined);
    } finally {
      fetch.mock.restore();
    }
  }
});

test('an abandoned read cannot evict data for a newer owner, even if the transport ignores cancellation', async t => {
  const old = workspace('old'), next = workspace('next');
  const controller = new AbortController();
  let resolve!: (value: Response) => void;
  const gate = new Promise<Response>(accept => { resolve = accept; });
  const fetch = t.mock.method(globalThis, 'fetch', (url: string) =>
    url === '/api/' + profile ? gate : Promise.resolve(ready(old, url))
  );
  const pending = prepareInitialViews(old, controller.signal);
  await new Promise(done => setImmediate(done));
  assert.equal(fetch.mock.callCount(), 3);
  controller.abort();
  keepPreparedView(next, profile, { level: 9 });
  resolve(ready(old, '/api/' + profile));
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(readPreparedView(next, profile), { level: 9 });
  assert.equal(readPreparedView(old, team), undefined);
});

test('an error response with a stalled body keeps its status and blocks the handoff', async t => {
  for (const status of [401, 403, 409, 503]) {
    const snap = workspace('broken-' + status);
    const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url !== '/api/' + profile) return ready(snap, url);
      const response = new Response(null, { status });
      response.text = async () => { throw new DOMException('read deadline', 'TimeoutError'); };
      return response;
    });
    try {
      await assert.rejects(run(snap), { status, code: 'unreadable_error' });
      assert.equal(readPreparedView(snap, team), undefined);
    } finally {
      fetch.mock.restore();
    }
  }
});
