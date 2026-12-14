import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../apps/service/store.js';
import { AssignmentService } from '../apps/service/assignments.js';
import { ModuleActions, type ModuleServices } from '../apps/service/module-actions.js';
import { agentMayUse, type AgentAccess } from '../packages/domain/agent-capabilities.js';
import { blankRecord } from '../packages/domain/workspace-records.js';
import type { ModuleAction } from '../packages/domain/module-actions.js';
import { WorkerTransport } from './fixtures/assignment-worker.js';

const design: AgentAccess = { settings: 'edit', home: 'read' };
test('settings require a pinned grant, live access and Home access, including generic layout saves', () => {
  const check = (pinned: AgentAccess, current: AgentAccess, changes: object) =>
    agentMayUse(pinned, current, 'settings.save', { changes }, true);
  for (const denied of [
    {},
    { home: 'edit' },
    { settings: 'edit' },
    { settings: 'read', home: 'read' },
  ] as AgentAccess[]) {
    assert.equal(check(denied, design, { theme: 'dark' }), false);
    assert.equal(check(design, denied, { theme: 'dark' }), false);
  }
  assert.equal(check(design, design, { theme: 'dark' }), true);
  assert.equal(check(design, design, { widgets: [] }), false);
  assert.equal(agentMayUse(design, design, 'records.save', { kind: 'layout' }, true), false);
  assert.equal(agentMayUse(design, design, 'settings.grant', {}, true), false);
  const both: AgentAccess = { ...design, home: 'edit' };
  assert.equal(check(both, both, { widgets: [] }), true);
});

async function assignmentFixture(t: TestContext, access: AgentAccess) {
  const dir = mkdtempSync(join(tmpdir(), 'nova-settings-'));
  const store = new Store(dir),
    epoch = store.epoch,
    device = store.session().deviceId;
  const gateway = new WorkerTransport(dir, epoch);
  const assignments = new AssignmentService(store, gateway);
  const modules = new ModuleActions({ store, assignments, gateway } as unknown as ModuleServices);
  t.after(async () => {
    await modules.close();
    await assignments.close();
    gateway.stopJournal?.();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const agentId = 'agent:' + randomUUID();
  const agent = {
    ...blankRecord('agent', 'UTC'),
    name: 'Studio helper',
    position: 'Designer',
    access,
  };
  const saveAgent = (access: AgentAccess, expectedRevision: number) =>
    store.mutate(device, {
      epoch,
      requestId: randomUUID(),
      kind: 'agent',
      entityId: agentId,
      expectedRevision,
      payload: { ...agent, access },
    });
  saveAgent(access, 0);
  const plan = store.mutate(device, {
    epoch,
    requestId: randomUUID(),
    kind: 'assignment',
    entityId: 'assignment:' + randomUUID(),
    expectedRevision: 0,
    payload: {
      ...blankRecord('assignment', 'UTC'),
      agentId,
      agentRevision: 1,
      title: 'Switch the theme to dark',
      executionMode: 'work',
    },
  });
  const attempt = assignments.start(device, {
    epoch,
    requestId: randomUUID(),
    assignmentId: plan.id,
    revision: plan.revision,
    projectRevision: null,
  });
  for (let i = 0; i < 100 && assignments.summary(attempt.id).state !== 'running'; i++)
    await new Promise((r) => setTimeout(r, 5));
  await assignments.reconcile(attempt.id);
  const session = assignments.summary(attempt.id);
  const invoke = (operation: string, input: unknown, write = false, toolCallId = randomUUID()) =>
    modules.invoke({
      epoch,
      nativeKey: session.sessionKey,
      nativeId: gateway.nativeId,
      operation,
      input,
      write,
      permissionMode: 'full',
      toolCallId,
    });
  const apply = (action: ModuleAction) =>
    modules.decide(device, {
      epoch,
      requestId: randomUUID(),
      actionId: action.id,
      expectedRevision: action.revision,
      decision: 'apply',
    });
  const saved = () => store.readEntity('layout', 'layout')!;
  const ownerHistory = () => modules.listAssignment(attempt.id);
  return { invoke, apply, saved, saveAgent, ownerHistory };
}

test('an assignment can propose dark mode, apply once after review and lose permission before another edit', async (t) => {
  const { invoke, apply, saved, saveAgent } = await assignmentFixture(t, design);
  const before = saved();
  const catalog = (await invoke('catalog', {})) as { operations: { operation: string }[] };
  assert(catalog.operations.some((entry) => entry.operation === 'settings.save'));
  assert(!catalog.operations.some((entry) => entry.operation === 'app.appearance'));
  const { settings } = (await invoke('settings.read', {})) as { settings: typeof before };
  assert.deepEqual(settings, before);
  const edit = { expectedRevision: settings.revision, changes: { theme: 'dark' } };
  const id = randomUUID();
  const proposal = (await invoke('settings.save', edit, true, id)) as ModuleAction;
  assert.equal(proposal.state, 'pending');
  assert.deepEqual(proposal.preview, edit.changes);
  assert.deepEqual(proposal.before, { theme: before.value.theme });
  assert.deepEqual(saved(), before);
  assert.equal((await apply(proposal)).state, 'applied');
  assert.deepEqual(saved().value, { ...before.value, theme: 'dark' });
  const replay = (await invoke('settings.save', edit, true, id)) as ModuleAction;
  assert.deepEqual(replay.before, proposal.before);
  assert.equal(replay.state, 'applied');
  assert.equal(saved().revision, before.revision + 1);
  await assert.rejects(invoke('settings.save', edit, true), /current settings/);
  const change = (changes: object) =>
    invoke('settings.save', { expectedRevision: saved().revision, changes }, true);
  await assert.rejects(change({ widgets: [] }));
  await assert.rejects(change({ permissionMode: 'full' }));
  const pending = (await change({ theme: 'system' })) as ModuleAction;
  saveAgent({ ...design, settings: 'read' }, 1);
  assert.deepEqual(await invoke('actions.read', {}), []);
  await assert.rejects(apply(pending));
  await assert.rejects(change({ theme: 'light' }));
  assert.equal(saved().value.theme, 'dark');
});

test('revoking Tasks hides its saved proposal from the assignment but preserves Settings and owner history', async (t) => {
  const { invoke, saved, saveAgent, ownerHistory } = await assignmentFixture(t, {
    ...design,
    tasks: 'edit',
  });
  await invoke(
    'records.save',
    { kind: 'task', expectedRevision: 0, changes: { title: 'Plan meeting', notes: 'Private agenda' } },
    true,
  );
  await invoke('settings.save', { expectedRevision: saved().revision, changes: { theme: 'dark' } }, true);
  const original = ownerHistory();
  assert.equal(original.length, 2);
  const task = original.find((action) => action.input.kind === 'task');
  const settings = original.find((action) => action.operation === 'settings.save');
  assert(task?.state === 'pending' && settings?.state === 'pending');
  assert.deepEqual(await invoke('actions.read', {}), original);
  assert.deepEqual(await invoke('actions.read', { id: task.id }), [task]);

  saveAgent(design, 1);
  assert.deepEqual(await invoke('actions.read', { id: task.id }), []);
  assert.deepEqual(await invoke('actions.read', {}), [settings]);
  assert.deepEqual(await invoke('actions.read', { id: settings.id }), [settings]);
  assert.deepEqual(ownerHistory(), original);
});
