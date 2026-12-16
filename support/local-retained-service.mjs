// Portable workspace checks for the disposable source-level upgrade test only.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

const native = { status: 'not-configured', notes: ['Synthetic local workspace with no native account.'] };
const sha = value => createHash('sha256').update(value).digest('hex');
const headers = app => ({ 'X-Edition3-Client': '1', 'X-Edition3-Candidate': app.identity.candidateId });

function inert(service) {
  assert.equal(service.gateway.status().state, 'unconfigured');
  assert.equal(service.runtime.status().state, 'stopped');
  assert.equal(service.phoneAccess.enabled, false);
  assert.equal(service.store.internalRead('runtime:configuration'), undefined);
  assert.equal(service.store.internalRead('gateway:configuration'), undefined);
  assert.deepEqual(service.store.updateEffectsInFlight(), {});
}

export async function openSource(app, directory, port) {
  const { identity, schemaVersion, apiVersion } = app;
  const options = {
    ...identity, directory, port, schemaVersion, clientDirectory: app.clientDirectory,
    // No selector, keys or update transport. The service must serve its own bundled client.
    frontendDelivery: { ...identity, apiVersion, schemaVersion, directory: join(directory, 'no-frontend'),
      publicKeyFile: join(directory, 'unused'), publicKeySha256: sha('absent'), serviceInputsSha256: app.inputsSha256 },
  };
  let host;
  try {
    host = await app.startWorkspaceHost(options);
    assert.equal(new URL(host.origin).hostname, '127.0.0.1');
    inert(host.current);
    return host;
  } catch (error) {
    await (host ?? error.owner)?.close();
    throw error;
  }
}

export async function closeSource(host) {
  const service = host.current;
  await host.close();
  assert.equal(service.drainStatus().closed, true);
}

export async function seed(context, host, app) {
  const { store } = host.current;
  const response = await context.request.post(host.origin + '/api/session', { headers: headers(app) });
  assert.equal(response.status(), 200);
  const { deviceId } = await response.json();
  assert.match(deviceId, /^[a-f0-9-]{36}$/);
  const base = { epoch: store.epoch, expectedRevision: 0 };
  const { emptyDraft } = await import(pathToFileURL(join(app.directory, 'packages/domain/contracts.ts')).href);
  const draft = { ...base, requestId: randomUUID(), kind: 'draft', entityId: 'draft:' + deviceId,
    payload: { ...emptyDraft, title: 'Unsent draft', text: 'Keep this unsent — café 🌱\nالجمعة', attachments: [] } };
  const result = store.mutate(deviceId, draft);
  const task = { ...base, requestId: randomUUID(), kind: 'task', entityId: 'task:retained-work',
    payload: { title: 'Review the session', notes: 'A saved second line\n東京', status: 'open', planned: '', due: '' } };
  store.mutate(deviceId, task);
  store.mutate(deviceId, { ...task, requestId: randomUUID(), expectedRevision: 1, payload: { ...task.payload, status: 'done' } });
  const { blankRecord } = await import(pathToFileURL(join(app.directory, 'packages/domain/workspace-records.ts')).href);
  const planner = store.mutate(deviceId, { ...base, requestId: randomUUID(), kind: 'agent', entityId: 'agent:' + randomUUID(),
    payload: { ...blankRecord('agent', 'UTC'), name: 'Session planner', position: 'Planner' } });
  const file = store.upload(deviceId, randomUUID(), store.epoch, 'worksheet.txt', Buffer.from('desk\n📚\0end').toString('base64'));
  store.mutate(deviceId, { ...base, requestId: randomUUID(), kind: 'project', entityId: 'project:retained-work',
    payload: { name: 'Session planning', purpose: 'Keep attached notes', attachments: [file] } });
  store.internalWrite('qa:pending:synthetic', { state: 'unknown', requestId: randomUUID(), extra: ['preserve', 42] });
  return { draft, result, deviceId, fileId: file.id, planner: { id: planner.id, revision: planner.revision } };
}

function capture(host, app, directory, work) {
  const service = host.current;
  inert(service);
  const { id, createdAt, version, ...state } = service.store.captureBackup(app.version, native);
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.equal(new Date(createdAt).toISOString(), createdAt);
  assert.equal(version, app.version);
  assert.equal(state.epoch, work.draft.epoch);
  assert.equal(state.schema, app.schemaVersion);
  assert(state.entities.some(row => row.id === work.draft.entityId && row.value.text === work.draft.payload.text));
  assert(state.history.length >= 4 && state.receipts.length >= 5);
  assert(state.receipts.some(row => row.requestId === work.draft.requestId && row.deviceId === work.deviceId));
  assert(state.references.some(row => row.fileId === work.fileId && row.entityId === 'project:retained-work'));
  assert(state.services.some(row => row.id === 'qa:pending:synthetic' && row.value.state === 'unknown'));
  // Compare the entire portable export, encrypted file bytes and preview key.
  // Capture identity, observed time and app version were checked above separately.
  return { ...state, keyHash: sha(readFileSync(join(directory, 'preview.key'))),
    blobHash: sha(readFileSync(join(directory, 'blobs', work.fileId))) };
}

export async function settled(host, app, directory, work) {
  const before = capture(host, app, directory, work);
  await sleep(1200); // Cross at least one tasks/reminders tick before declaring the sample stable.
  const after = capture(host, app, directory, work);
  compare(after, before);
  return after;
}

export function compare(actual, expected) {
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  const differences = [...keys].filter(key => !isDeepStrictEqual(actual[key], expected[key]));
  assert.deepEqual(differences, [], 'Unexpected retained families: ' + differences.join(', '));
}

export async function challenge(context, origin, prior, target, work) {
  const url = origin + '/api/commands';
  const send = async (app, data, error) => {
    const response = await context.request.post(url, { headers: headers(app), data });
    const body = await response.json();
    assert.equal(response.status(), error ? 409 : 200);
    if (error) assert.equal(body.code, error);
    else assert.deepEqual(body, work.result);
  };
  const { draft } = work;
  await send(prior, { ...draft, requestId: randomUUID(), expectedRevision: 1 }, 'client_update');
  await send(target, draft);
  await send(target, { ...draft, payload: { ...draft.payload, text: 'Do not replace it' } }, 'request_reused');
  await send(target, { ...draft, requestId: randomUUID(), epoch: randomUUID() }, 'epoch_changed');
  await send(target, { ...draft, requestId: randomUUID() }, 'revision_conflict');
}

export async function savePlanner(context, origin, target, work, before) {
  // This matching was reviewed on the target only. It must survive both a
  // subsequent restart and a failed recovery selection without editing access.
  const input = { requestId: randomUUID(), epoch: work.draft.epoch, expectedRevision: 0, matches: { planner: work.planner } };
  const response = await context.request.post(origin + '/api/agents/hub/roles', { headers: headers(target), data: input });
  assert.equal(response.status(), 200);
  const roles = { epoch: input.epoch, revision: 1, matches: input.matches };
  assert.deepEqual(await response.json(), { revision: 1, current: roles });
  const expected = structuredClone(before);
  const { canonical } = await import(pathToFileURL(join(target.directory, 'packages/domain/contracts.ts')).href);
  expected.receipts.push({ requestId: input.requestId, deviceId: work.deviceId, digest: sha(canonical({ type: 'team-roles.save', ...input })),
    value: { revision: 1 } });
  expected.receipts.sort((a, b) => a.requestId < b.requestId ? -1 : a.requestId > b.requestId ? 1 : 0);
  expected.services.push({ id: 'workspace:team-roles', revision: 1, value: roles });
  expected.services.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return expected;
}
