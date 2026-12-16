import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startServer } from '../apps/service/http.js';
import { blankRecord } from '../packages/domain/workspace-records.js';
import { saveRolesSchema } from '../packages/domain/team-roles.js';

test('only reviewed, unique profile identities can fill named roles', () => {
  const agent = { id: 'agent:a', revision: 1 };
  const input = { epoch: randomUUID(), requestId: randomUUID(), expectedRevision: 0 };
  for (const matches of [{ extra: agent }, { nova: agent, coach: agent }, { creator: { ...agent, revision: 0 } },
    { admin: { ...agent, id: 'task:x' } }, { admin: { ...agent, permissions: ['write'] } }, { constructor: agent }, JSON.parse('{"__proto__":{}}')]) {
    assert.equal(saveRolesSchema.safeParse({ ...input, matches }).success, false);
  }
  assert.ok(saveRolesSchema.safeParse({ ...input, matches: { planner: agent } }).success);
});

test('chart matches survive an actual service restart across devices, keep authority separate, and reconcile old requests', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'team-roles-'));
  let server = await startServer({ directory, port: 0 });
  try {
    const headers = { 'Content-Type': 'application/json', 'X-Edition3-Client': '1' };
    async function session() {
      const response = await fetch(server.origin + '/api/session', { method: 'POST', headers, body: '{}' });
      assert.equal(response.status, 200);
      return { cookie: response.headers.get('set-cookie')!.split(';')[0], device: (await response.json()).deviceId as string };
    }
    const first = await session(), second = await session();
    assert.notEqual(first.device, second.device);
    const epoch = server.store.epoch;
    const edit = (name: string, id = 'agent:' + randomUUID(), expectedRevision = 0, archived = false) =>
      server.store.mutate(first.device, { requestId: randomUUID(), epoch, kind: 'agent', entityId: id, expectedRevision,
        payload: { ...blankRecord('agent', 'UTC'), name, position: 'Planner', archived } });
    const agent = edit('Taylor'), other = edit('Taylor');
    const submit = (body: unknown, cookie = first.cookie, extra = {}) => fetch(server.origin + '/api/agents/hub/roles', {
      method: 'POST', headers: { ...headers, cookie, ...extra }, body: JSON.stringify(body),
    });
    const read = async (cookie = second.cookie) => {
      const response = await fetch(server.origin + '/api/agents/hub?archived=false', { headers: { cookie } });
      assert.equal(response.status, 200);
      return (await response.json()).teamRoles;
    };
    const matches = { planner: { id: agent.id, revision: 1 } };
    const input = { epoch, requestId: randomUUID(), expectedRevision: 0, matches };
    assert.equal((await submit(input, '')).status, 401);
    assert.equal((await submit(input, first.cookie, { origin: 'https://another.example' })).status, 403);
    assert.equal((await submit({ ...input, epoch: randomUUID() })).status, 409);
    assert.equal((await submit({ ...input, matches: { planner: { id: 'agent:unknown', revision: 1 } } })).status, 409);
    assert.equal((await read()).revision, 0);
    const ack = await submit(input);
    assert.equal(ack.status, 200);
    assert.deepEqual((await ack.json()).current, await read());
    assert.deepEqual((await read()).matches, matches);
    assert.deepEqual(server.store.readEntity('agent', agent.id), agent);
    assert.equal((await submit({ ...input, matches: {} })).status, 409);
    assert.ok((await submit(input, second.cookie)).status >= 400);
    assert.equal((await submit({ ...input, requestId: randomUUID(), matches: {} }, second.cookie)).status, 409);
    await server.close();
    server = await startServer({ directory, port: 0 });
    assert.deepEqual(await read(first.cookie), { epoch, revision: 1, matches });
    assert.deepEqual(await read(), await read(first.cookie));
    edit('Updated', agent.id, 1);
    const replace = { ...input, requestId: randomUUID(), expectedRevision: 1 };
    assert.equal((await submit(replace)).status, 409);
    const archived = edit('Archived', other.id, 1, true);
    assert.equal((await submit({ ...replace, matches: { coach: { id: archived.id, revision: 2 } } })).status, 409);
    assert.equal((await submit({ ...replace, matches: {} }, second.cookie)).status, 200);
    const replay = await (await submit(input)).json();
    assert.equal(replay.revision, 1);
    assert.deepEqual(replay.current, { epoch, revision: 2, matches: {} });
    assert.deepEqual(await read(), replay.current);
  } finally {
    await server.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
