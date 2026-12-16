import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { canonical } from '../packages/domain/contracts.js';
import { request as httpRequest } from 'node:http';
import { WorkerTransport } from './fixtures/assignment-worker.js';
import { defaultAgentActivityPreferences } from '../packages/domain/agent-activity.js';
import { startServer } from '../apps/service/http.js';
import { HostBrowser } from '../apps/service/host-browser.js';
import { PhoneHost } from '../apps/service/phone-host.js';
import { PhoneAccess } from '../apps/service/phone-access.js';
import { Store } from '../apps/service/store.js';
import { captureTeamHandoff } from '../apps/service/team-handoffs.js';
import type { AssistantOperation } from '../packages/domain/assistant.js';
import { routeOwnership, TailscalePhoneTransport } from '../apps/service/phone-transport.js';
import { blankRecord } from '../packages/domain/workspace-records.js';
import { hubLayoutKey, type HubLayout } from '../packages/domain/hub-layout.js';
import { Providers, accountCapabilities } from '../apps/service/providers.js';
import type { ConnectedAccount } from '../packages/domain/accounts.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import jsQR from 'jsqr';

const origin = 'https://phone.example.ts.net:8443';
function call(target: string, path: string, value?: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; data: any; cookie?: string }>((accept, reject) => {
    const req = httpRequest(target + '/api/' + path, { method: value === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Edition3-Client': '1', ...headers } }, response => {
      const chunks: Buffer[] = []; response.on('data', bytes => chunks.push(bytes)); response.on('end', () => accept({ status: response.statusCode!, data: JSON.parse(Buffer.concat(chunks).toString()), cookie: response.headers['set-cookie']?.[0] }));
    }); req.on('error', reject); req.end(value === undefined ? undefined : JSON.stringify(value));
  });
}
const remote = { Host: new URL(origin).host, Origin: origin, 'Tailscale-User-Login': 'owner@example.test' };

async function pairedWorkflow(t: test.TestContext, providers?: Providers, withWorker=false) {
  const directory = mkdtempSync(join(tmpdir(), 'edition3-phone-workflow-'));
  let worker:WorkerTransport|undefined;
  if(withWorker){
    const initial=new Store(directory),epoch=initial.epoch;
    initial.close();worker=new WorkerTransport(directory,epoch);
  }
  const service = await startServer({ directory, port: 0, phonePort: 0, providers, gateway:worker, phoneTransport: { reconcile: async () => ({ state: 'ready', origin, message: 'Fixture private route' }), disable: async () => {} } });
  t.after(async () => { await service.close(); worker?.stopJournal?.();rmSync(directory, { recursive: true, force: true }); });
  const owner = await call(service.origin, 'session', {}), ownerHeaders = { Cookie: owner.cookie!.split(';')[0] };
  const command = () => ({ requestId: randomUUID(), epoch: service.store.epoch });
  await call(service.origin, 'phone/enable', command(), ownerHeaders);
  const challenge = await call(service.origin, 'phone/pairing', command(), ownerHeaders);
  const paired = await call(service.phoneHost.localOrigin, 'pair', { requestId: randomUUID(), code: challenge.data.code, name: 'Workflow phone' }, remote);
  assert.equal(paired.status, 200);
  const headers = { ...remote, Cookie: paired.cookie!.split(';')[0] };
  return { service, worker, command, ownerHeaders, ownerId: owner.data.deviceId, phoneId: paired.data.deviceId, headers, phone: (path: string, value?: unknown) => call(service.phoneHost.localOrigin, path, value, headers) };
}

test('linked mail follows the authorized phone session without giving control of a different device’s send', async t => {
  const f = await pairedWorkflow(t), scopes = ['https://www.googleapis.com/auth/gmail.readonly'];
  const id = 'task:' + randomUUID(), receipt = randomUUID(), epoch = f.command().epoch;
  const accountId = randomUUID(), generation = randomUUID(), path = 'mail/reply-links';
  f.service.store.mutate(f.ownerId, { ...f.command(), kind: 'task', entityId: id, expectedRevision: 0,
    payload: { title: 'Review the request', status: 'open', notes: '', planned: '', due: '' } });
  f.service.store.internalWrite('accounts:item:' + accountId, {
    id: accountId, generation, provider: 'google', subject: 'fixture', email: 'tester@example.test', label: 'Example',
    revision: 1, state: 'connected', scopes, capabilities: accountCapabilities('google', scopes),
  });
  f.service.store.internalWrite('mail:delivery:head:' + receipt, { device: f.ownerId, completed: ['send'], review: {
    id: receipt, accountId, epoch, generation, provider: 'google', revision: 3, updatedAt: new Date().toISOString(),
    mode: 'send', state: 'accepted', source: { threadId: 'hello', messageId: 'one', subject: 'Review', from: 'staff@example.test' },
  } });
  const input = { ...f.command(), expectedRevision: 0, action: 'link', taskId: id, revision: 1, receipt };
  assert.equal((await f.phone(path, input)).status, 409);
  assert.equal((await call(f.service.origin, path, input, f.ownerHeaders)).status, 200);
  const linked = await f.phone(path);
  assert.equal(linked.status, 200);
  assert.equal(linked.data.links[0].ownReceipt, undefined);
  assert.equal(linked.data.links[0].taskId, id);
  assert.equal((await f.phone('mail/delivery/read', { epoch, operationId: receipt })).status, 404);
  await call(f.service.origin, 'phone/revoke', { ...f.command(), deviceId: f.phoneId }, f.ownerHeaders);
  assert.equal((await f.phone(path)).status, 401);
});

test('a paired phone can review and change chart roles without changing an agent', async t => {
  const f = await pairedWorkflow(t);
  const id = 'agent:' + randomUUID();
  const agent = f.service.store.mutate(f.ownerId, { ...f.command(), kind: 'agent', entityId: id, expectedRevision: 0,
    payload: { ...blankRecord('agent', 'UTC'), name: 'Jo', position: 'Planner' } });
  const matches = { planner: { id, revision: 1 } };
  const input = { ...f.command(), expectedRevision: 0, matches };
  assert.equal((await f.phone('agents/hub')).data.teamRoles.revision, 0);
  assert.equal((await f.phone('agents/hub/roles')).status, 403);
  assert.equal((await f.phone('agents/hub/roles', input)).status, 200);
  const hub = await call(f.service.origin, 'agents/hub', undefined, f.ownerHeaders);
  assert.deepEqual(hub.data.teamRoles.matches, matches);
  assert.equal((await call(f.service.origin, 'agents/hub/roles', { ...input, ...f.command() }, f.ownerHeaders)).status, 409);
  assert.deepEqual(f.service.store.readEntity('agent', id), agent);
});

test('paired phone can read agent approvals and gather/end the canonical boardroom without dispatching work', async t => {
  const f = await pairedWorkflow(t);
  const agents = ['Researcher', 'Maker'].map(name => f.service.store.mutate(f.ownerId, { ...f.command(), kind: 'agent', entityId: 'agent:' + randomUUID(), expectedRevision: 0, payload: { ...blankRecord('agent', 'UTC'), name, position: name } }));
  const room = f.service.store.internalRead<HubLayout>(hubLayoutKey)!.rooms.find(r => r.template === 'boardroom')!;
  const initial = await f.phone('agents/meetings');
  assert.equal(initial.status, 200); assert.deepEqual(initial.data, f.service.hubMeetings.state());
  const approvals = await f.phone('assignments/approvals');
  assert.equal(approvals.status, 200); assert.deepEqual(approvals.data, (await call(f.service.origin, 'assignments/approvals', undefined, f.ownerHeaders)).data);
  const gather = { ...f.command(), type: 'gather', roomId: room.id, title: 'Phone planning', agenda: 'Review the supplied options.', agentIds: agents.map(a => a.id) };
  const meeting = await f.phone('agents/meetings', gather);
  assert.equal(meeting.status, 200); assert.equal(meeting.data.state, 'gathered');
  assert.deepEqual((await f.phone('agents/meetings', gather)).data, meeting.data);
  assert.equal(f.service.hubMeetings.state().current?.id, meeting.data.id);
  const end = { ...f.command(), type: 'end', meetingId: meeting.data.id, expectedRevision: meeting.data.revision };
  assert.equal((await f.phone('agents/meetings', { ...end, expectedRevision: end.expectedRevision + 1 })).data.code, 'meeting_changed');
  assert.equal((await f.phone('agents/meetings', end)).data.state, 'ended');
  assert.equal(f.service.hubMeetings.state().current, null);
  assert.equal(f.service.hubMeetings.state().history.length, 1);
  assert.equal(f.service.assignments.state().attempts.length, 0);
  assert.equal((await f.phone('agents/meetings', { ...gather, ...f.command(), epoch: randomUUID() })).data.code, 'epoch_changed');
  for (const path of ['phone/pairing', 'accounts/configure', 'agent-skills/operation', 'assistant/runtime/start']) assert.equal((await f.phone(path, {})).data.code, 'desktop_required', path);
  await call(f.service.origin, 'phone/revoke', { ...f.command(), deviceId: f.phoneId }, f.ownerHeaders);
  assert.equal((await f.phone('agents/meetings')).status, 401);
  assert.equal((await f.phone('assignments/approvals')).status, 401);
});

test('paired phone mail opening marks only displayed messages read once and retains provider permission checks', async t => {
  const messages = ['shown', 'newer'].map(id => ({ id, threadId: 'thread', labelIds: ['INBOX', 'UNREAD'], internalDate: String(Date.now()), payload: { headers: [{ name: 'Subject', value: 'Phone fixture' }] } }));
  const writes: string[] = [];
  const providers = new Providers((async (raw, init = {}) => {
    const path = new URL(String(raw)).pathname;
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
    if ((init.method ?? 'GET') === 'GET' && path.endsWith('/threads/thread')) return json({ id: 'thread', messages });
    const match = /\/messages\/([^/]+)(\/modify)?$/.exec(path);
    if (!match) throw new Error('Unexpected fixture provider path');
    const message = messages.find(m => m.id === match[1]); assert(message);
    if ((init.method ?? 'GET') === 'GET') return json(message);
    assert.equal(init.method, 'POST'); assert.equal(match[2], '/modify');
    assert.deepEqual(JSON.parse(String(init.body)), { addLabelIds: [], removeLabelIds: ['UNREAD'] });
    writes.push(message.id); message.labelIds = message.labelIds.filter(label => label !== 'UNREAD');
    return json(message);
  }) as typeof fetch);
  const f = await pairedWorkflow(t, providers), scopes = ['https://www.googleapis.com/auth/gmail.modify'];
  const account: ConnectedAccount = { id: 'google:' + randomUUID().replaceAll('-', ''), generation: randomUUID(), provider: 'google', subject: 'fixture', email: 'phone@example.test', label: 'Phone fixture', revision: 1, state: 'connected', scopes, capabilities: accountCapabilities('google', scopes), connectedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  f.service.store.internalWrite('accounts:item:' + account.id, account);
  f.service.store.internalWrite('accounts:credential:' + account.id, { generation: account.generation, configuration: { provider: 'google', clientId: 'fixture.apps.googleusercontent.com' }, tokens: { accessToken: 'fixture-only', expiresAt: Date.now() + 3600000, scopes } });
  const displayed = { ...f.command(), target: { provider: 'gmail', accountId: account.id, generation: account.generation, threadId: 'thread' }, messageIds: ['shown'] };
  const result = await f.phone('mail/triage/displayed', displayed);
  assert.equal(result.status, 200); assert.equal(result.data.plan.status, 'completed');
  assert.equal((await f.phone('mail/triage/displayed', displayed)).status, 200);
  assert.deepEqual(writes, ['shown']); assert(messages[1].labelIds.includes('UNREAD'));
  const wrongGeneration = await f.phone('mail/triage/displayed', { ...displayed, ...f.command(), target: { ...displayed.target, generation: randomUUID() } });
  assert.equal(wrongGeneration.status, 409);
  f.service.store.internalWrite('accounts:item:' + account.id, { ...account, scopes: ['https://www.googleapis.com/auth/gmail.readonly'] });
  const denied = await f.phone('mail/triage/displayed', { ...displayed, ...f.command(), messageIds: ['newer'] });
  assert.equal(denied.status, 403); assert.notEqual(denied.data.code, 'desktop_required');
  assert.deepEqual(writes, ['shown']);
});

test('phone listener cannot bootstrap desktop access; paired writes share canonical records and revocation survives restart', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'edition3-phone-http-'));
  const transport = { reconcile: async () => ({ state: 'ready' as const, origin, message: 'Fixture private route' }), disable: async () => {} };
  let service = await startServer({ directory, port: 0, phonePort: 0, phoneTransport: transport });
  t.after(async () => { await service.close(); rmSync(directory, { recursive: true, force: true }); });
  const owner = await call(service.origin, 'session', {}), cookie = owner.cookie!.split(';')[0];
  const cmd = () => ({ requestId: randomUUID(), epoch: service.store.epoch });
  assert.equal((await call(service.origin, 'phone/enable', cmd(), { Cookie: cookie })).status, 200);
  const local = service.phoneHost.localOrigin;
  assert.notEqual(local, service.origin);
  assert.equal((await call(local, 'session', {}, { ...remote, Cookie: cookie })).status, 401);
  assert.equal((await call(local, 'session', {}, { Host: new URL(service.origin).host })).status, 403);
  assert.equal((await call(local, 'session', {}, { ...remote, Host: new URL(service.origin).host, 'X-Forwarded-Host': new URL(origin).host })).status, 403);
  assert.equal((await call(local, 'session', {}, { ...remote, 'Tailscale-User-Login': '' })).status, 403);
  assert.equal((await call(local, 'access/context', undefined, remote)).data.requiresPairing, true);
  const challenge = await call(service.origin, 'phone/pairing', cmd(), { Cookie: cookie });
  const pairRequest = { requestId: randomUUID(), code: challenge.data.code, name: 'Fixture phone' };
  const paired = await call(local, 'pair', pairRequest, remote);
  assert.equal(paired.status, 200); assert.match(paired.cookie!, /^__Host-.*; Secure; HttpOnly; SameSite=Strict; Path=\//);
  assert.doesNotMatch(JSON.stringify(paired.data), /token|cookie|code/);
  const phoneCookie = paired.cookie!.split(';')[0], headers = { ...remote, Cookie: phoneCookie };
  assert.equal((await call(local, 'session', {}, headers)).data.deviceId, paired.data.deviceId);
  assert.equal((await call(service.origin, 'snapshot', undefined, { Cookie: phoneCookie })).status, 401);
  for (const path of ['storage/protect', 'phone/enable', 'phone/disable', 'phone/pairing', 'phone/revoke', 'accounts/configure', 'accounts/start', 'assistant/runtime/start', 'assistant/sign-in/start', 'assistant/connection', 'agent-skills/operation', 'future/host/control']) {
    const result = await call(local, path, {}, headers); assert.equal(result.status, 403, path); assert.equal(result.data.code, 'desktop_required', path);
  }
  for (const path of ['storage/state', 'phone/state', 'assistant/sign-in', 'assistant/account', 'assistant/runtime', 'accounts/configuration-receipts/' + randomUUID()]) assert.equal((await call(local, path, undefined, headers)).status, 403, path);
  const taskId = 'task:' + randomUUID();
  const task = { ...cmd(), kind: 'task', entityId: taskId, expectedRevision: 0, payload: { title: 'Shared phone task', notes: '', status: 'open', planned: '', due: '' } };
  const written = await call(local, 'commands', task, headers); assert.equal(written.status, 200, JSON.stringify(written.data));
  assert.equal((await call(service.origin, 'snapshot', undefined, { Cookie: cookie })).data.tasks.find((item: any) => item.id === taskId).value.title, 'Shared phone task');
  const oldPort = local; await service.close();
  await assert.rejects(call(oldPort, 'snapshot', undefined, headers));
  service = await startServer({ directory, port: 0, phonePort: 0, phoneTransport: transport }); await service.phoneHost.reconcile();
  const retry = await call(service.phoneHost.localOrigin, 'pair', pairRequest, remote); assert.equal(retry.cookie, paired.cookie);
  const revoke = { ...cmd(), deviceId: paired.data.deviceId };
  assert.equal((await call(service.origin, 'phone/revoke', revoke, { Cookie: cookie })).status, 200);
  assert.equal((await call(service.phoneHost.localOrigin, 'snapshot', undefined, headers)).data.code, 'phone_pair_required');
  assert.equal((await call(service.phoneHost.localOrigin, 'pair', pairRequest, remote)).status, 401);
  const receipt = await call(service.origin, 'phone/disable', cmd(), { Cookie: cookie }); assert.equal(receipt.data.enabled, false);
  await assert.rejects(call(service.phoneHost.localOrigin, 'snapshot', undefined, headers));
});

test('revocation during a slow request body rejects the command before mutation', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'edition3-phone-slow-'));
  const service = await startServer({ directory, port: 0, phonePort: 0, phoneTransport: { reconcile: async () => ({ state: 'ready', origin, message: 'fixture' }), disable: async () => {} } });
  t.after(async () => { await service.close(); rmSync(directory, { recursive: true, force: true }); });
  const cmd = () => ({ requestId: randomUUID(), epoch: service.store.epoch });
  service.phoneAccess.setEnabled('owner', cmd(), true); await service.phoneHost.reconcile();
  const challenge = service.phoneAccess.startPairing('owner', cmd());
  const paired = await call(service.phoneHost.localOrigin, 'pair', { requestId: randomUUID(), code: challenge.code, name: 'Phone' }, remote);
  const entityId = 'task:' + randomUUID();
  const bytes = JSON.stringify({ ...cmd(), kind: 'task', entityId, expectedRevision: 0, payload: { title: 'Must not appear', notes: '', status: 'open', planned: '', due: '' } });
  let req: ReturnType<typeof httpRequest>;
  const done = new Promise<number | undefined>((accept, reject) => {
    req = httpRequest(service.phoneHost.localOrigin + '/api/commands', { method: 'POST', headers: { ...remote, Cookie: paired.cookie!.split(';')[0], 'Content-Type': 'application/json', 'X-Edition3-Client': '1', 'Content-Length': Buffer.byteLength(bytes) } }, res => { res.resume(); res.on('end', () => accept(res.statusCode)); }); req.on('error', reject); req.write(bytes.slice(0, -1));
  });
  await new Promise(accept => setTimeout(accept, 40));
  service.phoneAccess.revoke('owner', { ...cmd(), deviceId: paired.data.deviceId }); req!.end(bytes.slice(-1));
  assert.equal(await done, 401); assert.equal(service.store.readEntity('task', entityId), undefined);
});

test('Serve adapter uses parsed ownership and preserves foreign, foreground and public routes', async () => {
  const target = 'http://127.0.0.1:4385', host = 'phone.example.ts.net', key = host + ':8443';
  const own = { TCP: { '8443': { HTTPS: true } }, Web: { [key]: { Handlers: { '/': { Proxy: target } } } } };
  assert.equal(routeOwnership({}, host, target), 'empty'); assert.equal(routeOwnership(own, host, target), 'owned');
  assert.equal(routeOwnership({ ...own, AllowFunnel: { [key]: true } }, host, target), 'conflict');
  assert.equal(routeOwnership({ Foreground: { other: own } }, host, target), 'conflict');
  assert.equal(routeOwnership({ ...own, Web: { [key]: { Handlers: { '/other': { Proxy: target } } } } }, host, target), 'conflict');
  let config: object = {}, failAfterWrite = true; const calls: string[][] = [];
  const transport = new TailscalePhoneTransport(async args => {
    calls.push(args);
    if (args[0] === 'status') return JSON.stringify({ BackendState: 'Running', Self: { DNSName: host + '.' } });
    if (args[1] === 'status') return JSON.stringify(config);
    if (args.at(-1) === 'off') { config = {}; return ''; }
    config = own; if (failAfterWrite) { failAfterWrite = false; throw new Error('lost response'); } return '';
  });
  assert.equal((await transport.reconcile(target, true)).state, 'ready');
  assert.deepEqual(calls.find(args => args.includes('--bg')), ['serve', '--yes', '--bg', '--https=8443', target]);
  calls.length = 0; await transport.reconcile(target, true); assert.equal(calls.some(args => args.includes('--bg')), false);
  config = { ...own, AllowFunnel: { [key]: true } }; calls.length = 0;
  assert.equal((await transport.reconcile(target, true)).state, 'error'); await transport.disable(target);
  assert.equal(calls.some(args => args.includes('--bg') || args.includes('off')), false);
  config = own; await transport.disable(target); assert.deepEqual(calls.at(-1), ['serve', '--https=8443', 'off']);
});

test('closing during private-route setup never leaves a listener or admits phones', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'edition3-phone-close-')), store = new Store(directory), access = new PhoneAccess(store);
  access.setEnabled('owner', { requestId: randomUUID(), epoch: store.epoch }, true);
  let finish!: () => void;
  const reached = new Promise<void>(accept => { finish = accept; });
  let release!: () => void;
  const host = new PhoneHost(access, (_req, res) => res.end('fixture'), 0, { reconcile: async () => { finish(); await new Promise<void>(accept => { release = accept; }); return { state: 'ready', origin, message: 'fixture' }; }, disable: async () => {} });
  try {
    const setting = host.reconcile(); await reached; const closing = host.close(); release(); await Promise.all([setting, closing]);
    assert.equal(host.origin, undefined); await assert.rejects(call(host.localOrigin, 'snapshot'));
  } finally { await host.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('phone QR opens the verified address without pairing credentials and disappears when disabled', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'edition3-phone-qr-')), store = new Store(directory), access = new PhoneAccess(store);
  const command = () => ({ requestId: randomUUID(), epoch: store.epoch });
  access.setEnabled('owner', command(), true);
  const host = new PhoneHost(access, (_req, res) => res.end('fixture'), 0, { reconcile: async () => ({ state: 'ready', origin, message: 'fixture' }), disable: async () => {} });
  try {
    await host.reconcile();
    const qr = host.state().route.qrCodeDataUrl;
    assert.ok(qr); assert.ok(qr.startsWith('data:image/png;base64,'));
    const image = await loadImage(qr), canvas = createCanvas(image.width, image.height), context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height);
    assert.equal(jsQR(new Uint8ClampedArray(pixels.data), image.width, image.height)?.data, origin);
    access.setEnabled('owner', command(), false); await host.reconcile();
    assert.equal(host.state().route.qrCodeDataUrl, undefined); assert.equal(host.origin, undefined);
  } finally { await host.close(); store.close(); rmSync(directory, { recursive: true, force: true }); }
});

test('Tailscale reconnect resumes only a stopped saved network on explicit request', async () => {
  const target = 'http://127.0.0.1:4385', hostname = 'phone.example.ts.net';
  const own = { TCP: { '8443': { HTTPS: true } }, Web: { [hostname + ':8443']: { Handlers: { '/': { Proxy: target } } } } };
  let state = 'Stopped'; const calls: string[][] = [];
  const transport = new TailscalePhoneTransport(async args => {
    calls.push(args);
    if (args[0] === 'status') return JSON.stringify({ BackendState: state, Self: { DNSName: hostname + '.' } });
    if (args[0] === 'up') { assert.deepEqual(args, ['up']); state = 'Running'; throw new Error('connection completed but response was lost'); }
    assert.deepEqual(args, ['serve', 'status', '--json']); return JSON.stringify(own);
  });
  assert.equal((await transport.reconcile(target, false)).state, 'unavailable');
  assert.equal(calls.some(args => args[0] === 'up'), false);
  calls.length = 0; assert.equal((await transport.reconcile(target, true)).state, 'ready');
  assert.equal(calls.filter(args => args[0] === 'up').length, 1);
  calls.length = 0; assert.equal((await transport.reconcile(target, true)).state, 'ready');
  assert.equal(calls.some(args => args[0] === 'up'), false);
  state = 'NeedsLogin'; calls.length = 0;
  assert.equal((await transport.reconcile(target, true)).state, 'unavailable');
  assert.equal(calls.some(args => args[0] === 'up'), false);
});

test('paired phones can inspect host work and browser state without linking a desktop, while host operations retain epoch checks',async t=>{
  const f=await pairedWorkflow(t);
  for(const path of ['work/state','work/team','work/browser'])assert.equal((await f.phone(path)).status,200,path);
  assert.equal((await f.phone('work/browser')).data.enabled,false);
  assert.equal((await f.phone('work/github',{...f.command(),epoch:randomUUID(),action:'disconnect'})).status,409);
  assert.equal((await f.phone('work/team/start',{...f.command(),projectId:'missing',title:'Work',brief:'Check',steps:[{agentId:'a',role:'research'},{agentId:'b',role:'build'}]})).status,409);
});

test('a phone can only check its own browser action while still paired', async t => {
  const f = await pairedWorkflow(t);
  const route = 'work/browser/result';
  const cmd = { ...f.command(), input: { action: 'close', targetId: 'tab1' } };
  assert.equal((await f.phone(route)).data.code, 'desktop_required');
  assert.equal((await f.phone(route, cmd)).data.code, 'browser_receipt_unavailable');
  assert.equal((await f.phone(route, { ...cmd, epoch: randomUUID() })).data.code, 'epoch_changed');
  const saved = { id: cmd.requestId, at: 1234, state: 'unknown', message: 'Unconfirmed' };
  f.service.store.admit(f.phoneId, cmd, { type: 'browser.action', ...cmd }, () => ({ accepted: true }));
  f.service.store.internalWrite('browser:action:' + cmd.requestId, { ...saved, input: cmd.input });
  assert.deepEqual((await f.phone(route, cmd)).data, saved);
  assert.equal((await call(f.service.origin, route, cmd, f.ownerHeaders)).data.code, 'request_reused');
  await call(f.service.origin, 'phone/revoke', { ...f.command(), deviceId: f.phoneId }, f.ownerHeaders);
  assert.equal((await f.phone(route, cmd)).status, 401);
});

for (const operation of ['configure', 'observe', 'act', 'state'] as const) {
  test(`revoking a phone while browser ${operation} waits prevents stale access`, async t => {
    const f = await pairedWorkflow(t);
    const route = {
      configure: 'work/browser/configure', observe: 'work/browser/observe?target=tab1',
      act: 'work/browser/action', state: 'work/browser',
    }[operation];
    const body = operation === 'configure' ? { ...f.command(), enabled: true }
      : operation === 'act' ? { ...f.command(), input: { action: 'close', targetId: 'tab1' } } : undefined;
    let revoked = false, dispatched = false;
    const revoke = async () => {
      const result = await call(f.service.origin, 'phone/revoke', { ...f.command(), deviceId: f.phoneId }, f.ownerHeaders);
      revoked = result.data.revoked === true;
    };
    // Emulate an asynchronous prerequisite without starting any real browser.
    // State simulates an already finished read to exercise the final response guard.
    t.mock.method(HostBrowser.prototype, operation, async (...args: unknown[]) => {
      await revoke();
      if (operation !== 'state') {
        const authorize = args.at(-1);
        if (typeof authorize === 'function') authorize();
        dispatched = true;
      }
      return { message: 'Private page data' };
    });
    const response = await f.phone(route, body);
    assert.equal(revoked, true);
    assert.equal(dispatched, false);
    assert.equal(response.status, 401);
    assert.doesNotMatch(JSON.stringify(response.data), /Private page data/);
  });
}

test('paired phone reads complete team handoffs through the same bounded owner route', async t => {
  const f = await pairedWorkflow(t), teamId = randomUUID(), text = 'x'.repeat(30000) + 'Complete final evidence 🧭';
  const operation = { id: randomUUID(), epoch: f.service.store.epoch, conversationId: randomUUID(), requestId: randomUUID(), nativeId: randomUUID(), nativeKey: 'agent:main:e3:' + randomUUID(), connectionGeneration: randomUUID(), nativeRunId: randomUUID(), state: 'completed', text } as AssistantOperation;
  const handoff = captureTeamHandoff(f.service.store, { epoch: f.service.store.epoch, teamId, stage: 0, attempt: 1, operation });
  f.service.store.internalWrite('team:run:' + teamId, { id: teamId, epoch: f.service.store.epoch, state: 'complete', revision: 1, createdAt: Date.now(), steps: [{ handoff }] });
  const path = `work/team/handoff?teamId=${teamId}&id=${handoff.id}&offset=29999&limit=100`;
  assert.equal((await call(f.service.phoneHost.localOrigin, path, undefined, remote)).status, 401);
  assert.equal((await call(f.service.origin, path)).status, 401);
  const phone = await f.phone(path), owner = await call(f.service.origin, path, undefined, f.ownerHeaders);
  assert.equal(phone.status, 200); assert.deepEqual(phone.data, owner.data);
  assert.equal(phone.data.text, text.slice(29999)); assert.equal(phone.data.nextOffset, null);
  assert.equal((await f.phone(`work/team/handoff?teamId=${teamId}&id=${handoff.id}&limit=24001`)).status, 400);
  assert.equal((await f.phone(`work/team/handoff?teamId=${randomUUID()}&id=${handoff.id}`)).status, 404);
  assert.equal((await f.phone('work/team/handoff', {})).data.code, 'desktop_required');
  await call(f.service.origin, 'phone/revoke', { ...f.command(), deviceId: f.phoneId }, f.ownerHeaders);
  assert.equal((await f.phone(path)).status, 401);
});

test('pairing HTTP rejection binds exact original request without cookie or workspace authority', async t => {
  const f = await pairedWorkflow(t), input = { requestId: randomUUID(), code: '12345678', name: 'Original', expiresAt: Date.now() + 300000 };
  const result = await call(f.service.phoneHost.localOrigin, 'pair', input, remote);
  assert.equal(result.status, 401); assert.equal(result.cookie, undefined);
  assert.deepEqual(result.data.current, { format: 1, requestId: input.requestId, sha256: createHash('sha256').update(canonical(input)).digest('hex'), state: 'rejected', reason: 'code_unavailable' });
  assert.deepEqual((await call(f.service.phoneHost.localOrigin, 'pair', input, remote)).data.current, result.data.current);
  assert.equal((await call(f.service.phoneHost.localOrigin, 'pair', { ...input, name: 'Other' }, remote)).data.code, 'request_reused');
  assert.equal((await call(f.service.phoneHost.localOrigin, 'snapshot', undefined, remote)).status, 401);
});

test('access context explains only the matching revoked phone session and does not reveal the workspace epoch', async t => {
  const f = await pairedWorkflow(t);
  await call(f.service.origin, 'phone/revoke', { ...f.command(), deviceId: f.phoneId }, f.ownerHeaders);
  const known = await f.phone('access/context'), unknown = await call(f.service.phoneHost.localOrigin, 'access/context', undefined, remote);
  assert.equal(known.data.requiresPairing, true); assert.equal(known.data.pairingReason, 'revoked');
  assert.equal(known.data.epoch, undefined); assert.equal(known.data.workspaceEpoch, undefined);
  assert.equal(unknown.data.pairingReason, 'required');
  assert.equal((await call(f.service.origin, 'access/context', undefined, f.ownerHeaders)).data.pairingReason, undefined);
});

test('paired phone chooses advice from a four-turn review, with stale, replay and revocation checks',async t=>{
  const f=await pairedWorkflow(t,undefined,true);
  const {store,origin,assignments,hubMeetings}=f.service,worker=f.worker!;
  const post=(path:string,value:unknown)=>call(origin,path,value,f.ownerHeaders);
  const ids:string[]=[];
  for(const [i,name] of ['Willow','June','Nina'].entries()){
    const agentId='agent:'+randomUUID();ids.push(agentId);
    store.mutate(f.ownerId,{...f.command(),kind:'agent',entityId:agentId,expectedRevision:0,
      payload:{...blankRecord('agent','UTC'),name,position:'Planning',access:{tasks:'read'}}});
    const {sleep,...prefs}=defaultAgentActivityPreferences();
    assert.equal((await post('agents/activity',{...f.command(),agentId,type:'preferences',expectedRevision:0,
      value:{...prefs,secondOpinion:{when:'ask',limit:1,skills:i===1?['start']:['risk']}}})).status,200);
  }
  const taskId='task:'+randomUUID(),taskRevision=1,path='agents/task-help',save=path+'/decision';
  const task=store.mutate(f.ownerId,{...f.command(),kind:'task',entityId:taskId,expectedRevision:0,
    payload:{title:'Prepare the stage',notes:'Private notes',planned:'',due:'',priority:'normal',status:'active'}});
  const query=path+'?'+new URLSearchParams({taskId,taskRevision:'1'});
  const view=await f.phone(query);
  assert.equal(view.status,200);
  const start={...f.command(),taskId,taskRevision,review:view.data.review,confirmed:true,lead:ids[0],
    helper:ids[1],second:{reviewer:ids[2],focus:'start',check:'risk'}};
  assert.equal((await f.phone(path,start)).status,200);
  for(const [i,text] of ['Where to start?','Place one light.','CHANGE\nTest the outlet first.','ASK\nIs the outlet ready?'].entries()){
    for(let n=0;n<40&&worker.nativeCalls.length<=i;n++){
      await hubMeetings.reconcile();await new Promise(r=>setTimeout(r,15));
    }
    assert.equal(worker.nativeCalls.length,i+1);
    const attempt=hubMeetings.state().current!.turns[i].attemptId!;
    worker.finish(text);await assignments.reconcile(attempt);await hubMeetings.reconcile();
  }
  const decision=(await call(origin,query,undefined,f.ownerHeaders)).data.activity.decision;
  assert.equal(decision.state,'open');assert.equal(decision.options[1].key,'reviewer');
  const choose={...f.command(),taskId,taskRevision,review:decision.review,expectedRevision:0,confirmed:true,choice:'reviewer'};
  assert.equal((await f.phone(save)).status,403);
  assert.equal((await f.phone(save,{...choose,apply:true})).status,400);
  const response=await f.phone(save,choose);
  assert.equal(response.status,200);assert.deepEqual((await f.phone(save,choose)).data,response.data);
  assert.equal((await post(save,{...choose,...f.command(),choice:'owner'})).status,409);
  const current=(await call(origin,query,undefined,f.ownerHeaders)).data.activity.decision;
  assert.equal(current.choice,'reviewer');assert.equal(current.revision,1);
  assert.equal(hubMeetings.state().history[0].adviceChoice?.choice,'reviewer');
  await post('phone/revoke',{...f.command(),deviceId:f.phoneId});
  assert.equal((await f.phone(save,{...choose,...f.command(),expectedRevision:1,choice:'owner'})).status,401);
  assert.deepEqual(store.readEntity('task',taskId),task);
  assert.equal(worker.nativeCalls.length,4);
});
