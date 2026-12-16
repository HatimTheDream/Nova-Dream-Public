import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { Conversation, ConversationChanges, AssistantOperation } from '../packages/domain/assistant';
import type { AssistantController } from '../apps/client/src/useAssistant';
import type { Snapshot } from '../packages/domain/contracts';
import { editConversation } from '../apps/client/src/conversation-edit';
import { canMoveChat, pendingChatRequest } from '../apps/client/src/project-choice';
import { conversationVisibilityBlocked, conversationWritePending } from '../apps/client/src/conversation-visibility';
import { ConversationRestoreStatus } from '../apps/client/src/ConversationRestoreStatus';

const symbol = Symbol.for('nova.test.conversation-visibility');
const react = pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react' && /\/(ConversationSettings|ConversationRow|ConversationReader|ConversationQuickActions)\.tsx$/.test(context.parentURL ?? '')) return { url: 'nova-test:conversation-visibility', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: 'export default {};' };
    if (url === 'nova-test:conversation-visibility') return { format: 'module', shortCircuit: true, source: `export * from ${JSON.stringify(react)};
      export const useState = initial => globalThis[Symbol.for('nova.test.conversation-visibility')].state(initial);
      export const useRef = initial => globalThis[Symbol.for('nova.test.conversation-visibility')].ref(initial);
      export const useEffect = () => {};
      export const useLayoutEffect = () => {};` };
    return next(url, context);
  },
});
const { ConversationSettings } = await import('../apps/client/src/ConversationSettings');
const { ConversationRow, MoveChatDialog } = await import('../apps/client/src/ConversationRow');
const { ConversationReader } = await import('../apps/client/src/ConversationReader');
const { ConversationQuickActions } = await import('../apps/client/src/ConversationQuickActions');
hooks.deregister();

const epoch = '11111111-1111-4111-8111-111111111111';
const conversation = (changes: Partial<Conversation> = {}): Conversation => ({ id: '22222222-2222-4222-8222-222222222222', revision: 4, title: 'Kept chat', projectId: null, archived: false, nativeId: 'native', nativeKey: 'native-key', connectionGeneration: 'generation', state: 'ready', model: null, thinking: null, createdAt: '', updatedAt: '', ...changes });
const pending = { requestId: '33333333-3333-4333-8333-333333333333', model: 'new-model' };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function storageHost() {
  const values = new Map<string, string>(), requests: Record<string, any>[] = [];
  const descriptors = ['localStorage', 'fetch'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  let respond: (input: Record<string, any>) => Promise<Response> = async () => Response.json(conversation());
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) } });
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: async (_url: string, options: RequestInit) => { const input = JSON.parse(String(options.body)); requests.push(input); return respond(input); } });
  return { values, requests, respond: (next: typeof respond) => { respond = next; }, close: () => { for (const [name, descriptor] of descriptors) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); } };
}

test('a saved chat checks only its own device and draft for an unfinished send, queue or copy', t => {
  const h = storageHost(), id = conversation().id;
  t.after(h.close);
  h.values.set('e3:start-chat:device', 'new chat');
  h.values.set('e3:submit:draft:device', 'unrelated draft');
  for (const action of ['submit', 'queue-capture', 'conversation-copy']) {
    const key = `e3:${action}:draft:device:${id}`;
    h.values.set(key, 'unreadable receipt');
    const before = [...h.values];
    assert.equal(pendingChatRequest('device', id), true, action);
    assert.equal(pendingChatRequest('other-device', id), false);
    assert.equal(pendingChatRequest('device', 'other-chat'), false);
    assert.deepEqual([...h.values], before);
    h.values.delete(key);
    assert.equal(pendingChatRequest('device', id), false);
  }
  assert.equal(h.requests.length, 0);
});

test('a chat move pauses when the browser cannot read pending requests', t => {
  const h = storageHost();
  t.after(h.close);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get() { throw Error('Storage unavailable'); },
  });
  assert.equal(pendingChatRequest('device', conversation().id), true);
  assert.equal(h.requests.length, 0);
});

test('a saved chat move requires current write access and excludes Work and direct agents', t => {
  const chat = conversation(), h = componentHost('row', chat);
  t.after(h.close);
  assert.equal(canMoveChat(h.controller, chat), false);
  h.connect();
  assert.equal(canMoveChat(h.controller, chat), true);
  assert.equal(canMoveChat(h.controller, conversation({ space: 'work' })), false);
  assert.equal(canMoveChat(h.controller, conversation({ directAgent: {
    format: 1, recipient: { agentId: 'agent:reader', agentRevision: 1 },
    createdBy: { requestId: pending.requestId, deviceId: 'device', epoch },
    design: { name: 'Reader', position: 'Reviewer', purpose: '', instructions: '', knowledge: '',
      nonGoals: '', reviewCriteria: '', appearance: null, archived: false },
  } })), false);
  assert.equal(canMoveChat(h.controller, conversation({ pendingSettings: pending })), false);
  h.controller.connection.grantedScopes = ['operator.read'];
  assert.equal(canMoveChat(h.controller, chat), false);
  h.connect();
  Object.assign(h.controller, { statusRead: 'error' });
  assert.equal(canMoveChat(h.controller, chat), false);
});

test('Delete sends its own exact request, clears it after local success, and keeps the original settings request', async () => {
  const h = storageHost(), current = conversation({ pendingSettings: pending });
  const settingsKey = `e3:conversation-edit:${current.id}`, key = `e3:conversation-visibility:${epoch}:${current.id}`;
  const original = JSON.stringify({ ...pending, epoch, conversationId: current.id, expectedRevision: 3 });
  h.values.set(settingsKey, original);
  h.respond(async () => Response.json({ ...current, revision: 5, visibilityRevision: 1, deleted: true, archived: true }));
  try {
    const result = await editConversation(epoch, current, { deleted: true });
    assert.equal(h.requests.length, 1);
    const { requestId, ...input } = h.requests[0];
    assert.notEqual(requestId, pending.requestId);
    assert.deepEqual(input, { epoch, conversationId: current.id, expectedRevision: 4, deleted: true });
    assert.deepEqual(result.pendingSettings, pending);
    assert.equal(h.values.get(settingsKey), original);
    assert.equal(h.values.has(key), false);
  } finally { h.close(); }
});

test('a project change cannot resend a retained permission edit or replace its retry identity', async t => {
  const h = storageHost(), current = conversation();
  t.after(h.close);
  h.respond(async () => { throw Error('Response lost'); });
  await assert.rejects(editConversation(epoch, current, { permissionMode: 'workspace' }), /Response lost/);
  const saved = [...h.values];
  for (const projectId of ['other', null]) {
    await assert.rejects(editConversation(epoch, current, { projectId }), /not confirmed/);
  }
  assert.equal(h.requests.length, 1);
  assert.deepEqual([...h.values], saved);
  h.respond(async () => Response.json(current));
  await editConversation(epoch, current, { permissionMode: 'workspace' });
  assert.deepEqual(h.requests[1], h.requests[0]);
  assert.equal(h.values.size, 0);
});

test('a retained move accepts only the original chat, workspace and complete set of changes', async t => {
  const h = storageHost(), current = conversation(), key = `e3:conversation-edit:${current.id}`;
  t.after(h.close);
  const changes = { title: 'My chat', projectId: 'project' };
  h.respond(async () => { throw Error('Response lost'); });
  await assert.rejects(editConversation(epoch, current, changes), /Response lost/);
  const saved = h.values.get(key);
  assert.ok(saved);
  for (const other of [{ pinned: true }, { projectId: null }, { projectId: 'project' }, { ...changes, projectId: 'other' }]) {
    await assert.rejects(editConversation(epoch, current, other), /not confirmed/);
  }
  const otherId = '44444444-4444-4444-8444-444444444444';
  await assert.rejects(editConversation(otherId, { ...current, revision: 8 }, changes), /not confirmed/);
  assert.equal(h.values.get(key), saved);
  const foreign = JSON.stringify({ ...h.requests[0], conversationId: otherId });
  h.values.set(key, foreign);
  await assert.rejects(editConversation(epoch, current, changes), /not confirmed/);
  assert.equal(h.values.get(key), foreign);
  assert.equal(h.requests.length, 1);
  h.values.set(key, saved);
  h.respond(async () => Response.json({ ...current, ...changes }));
  await editConversation(epoch, current, { projectId: changes.projectId, title: changes.title });
  assert.deepEqual(h.requests[1], h.requests[0]);
  assert.equal(h.values.size, 0);
});

test('only a definitive project rejection releases the matching unchanged receipt', async t => {
  const h = storageHost(), current = conversation(), key = `e3:conversation-edit:${current.id}`;
  t.after(h.close);
  const move = { projectId: null };
  for (const code of ['conversation_changed', 'run_unsettled']) {
    h.respond(async () => Response.json({ code, message: 'Not admitted' }, { status: 409 }));
    await assert.rejects(editConversation(epoch, current, move), /Not admitted/);
    assert.equal(h.values.has(key), false);
    h.respond(async input => {
      h.values.set(key, JSON.stringify({ ...input, projectId: 'other' }));
      return Response.json({ code, message: 'Not admitted' }, { status: 409 });
    });
    await assert.rejects(editConversation(epoch, current, move), /Not admitted/);
    assert.equal(JSON.parse(h.values.get(key)!).projectId, 'other');
    h.values.delete(key);
  }
  h.respond(async () => Response.json({ code: 'edit_unknown', message: 'Check status' }, { status: 409 }));
  await assert.rejects(editConversation(epoch, current, move), /Check status/);
  assert.deepEqual(JSON.parse(h.values.get(key)!), h.requests.at(-1));
  await assert.rejects(editConversation(epoch, current, { title: 'Another change' }), /not confirmed/);
});

test('a lost visibility response retains its request identity across unrelated native revision changes', async () => {
  const h = storageHost(), current = conversation({ pendingSettings: pending });
  h.respond(async () => { throw Error('Disconnected after send'); });
  try {
    await assert.rejects(editConversation(epoch, current, { archived: true }), /Disconnected/);
    const first = h.requests[0];
    h.respond(async () => Response.json({ ...current, archived: true, visibilityRevision: 1 }));
    await editConversation(epoch, { ...current, revision: 7 }, { archived: true });
    assert.deepEqual(h.requests[1], first);
    assert.equal(h.values.size, 0);
  } finally { h.close(); }
});

test('a confirmed visibility revision permits Restore without replaying the lost Delete', async () => {
  const h = storageHost(), current = conversation({ pendingSettings: pending });
  h.respond(async () => { throw Error('Response lost'); });
  try {
    await assert.rejects(editConversation(epoch, current, { deleted: true }));
    h.respond(async () => Response.json({ ...current, revision: 6, visibilityRevision: 2, archived: false, deleted: false }));
    await editConversation(epoch, { ...current, revision: 5, visibilityRevision: 1, deleted: true, archived: true }, { deleted: false });
    assert.notEqual(h.requests[0].requestId, h.requests[1].requestId);
    assert.equal(h.requests[1].deleted, false);
    assert.equal(h.requests[1].expectedRevision, 5);
  } finally { h.close(); }
});

test('an unresolved opposite move is not silently replayed or replaced, and another epoch cannot inherit it', async () => {
  const h = storageHost(), current = conversation();
  h.respond(async () => { throw Error('Response lost'); });
  try {
    await assert.rejects(editConversation(epoch, current, { deleted: true }));
    const kept = [...h.values];
    await assert.rejects(editConversation(epoch, current, { deleted: false }), /previous chat move is not confirmed/);
    assert.equal(h.requests.length, 1); assert.deepEqual([...h.values], kept);
    h.respond(async () => Response.json(current));
    await editConversation('44444444-4444-4444-8444-444444444444', current, { deleted: false });
    assert.notEqual(h.requests[0].requestId, h.requests[1].requestId);
    assert.deepEqual([...h.values], kept);
  } finally { h.close(); }
});

test('definite local rejection releases only that move, while native settings retain their original retry', async () => {
  for (const code of ['conversation_changed', 'run_unsettled']) {
    const h = storageHost(), current = conversation({ pendingSettings: pending }), key = `e3:conversation-edit:${conversation().id}`;
    const kept = { requestId: pending.requestId, epoch, conversationId: current.id, expectedRevision: 3, model: 'new-model' };
    h.values.set(key, JSON.stringify(kept));
    h.respond(async () => Response.json({ code, message: 'Not admitted' }, { status: 409 }));
    try {
      await assert.rejects(editConversation(epoch, current, { deleted: true }), /Not admitted/);
      assert.deepEqual([...h.values], [[key, JSON.stringify(kept)]]);
      h.respond(async () => Response.json(current));
      await editConversation(epoch, current, { title: 'A different setting' });
      assert.deepEqual(h.requests[1], kept);
      assert.equal(h.values.has(key), true);
    } finally { h.close(); }
  }
});

const nodes = (node: any, disabled = false): any[] => node == null || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(child => nodes(child, disabled)) : [{ node, disabled: disabled || !!node.props?.disabled }, ...nodes(node.props?.children, disabled || node.type === 'fieldset' && node.props.disabled)];
const text = (node: any): string => node == null || typeof node === 'boolean' ? '' : typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : text(node.props?.children);
function componentHost(surface: 'settings' | 'row' | 'reader' | 'quick', current: Conversation, operations: AssistantOperation[] = []) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, symbol);
  let cursor = 0, tree: any, closed = 0, target: Conversation | undefined;
  const askDelete = (row: Conversation) => { target = { ...row }; };
  const cells: any[] = [], edits: ConversationChanges[] = [];
  Object.defineProperty(globalThis, symbol, { configurable: true, value: {
    state(initial: any) { const i = cursor++; const cell = cells[i] ??= { value: typeof initial === 'function' ? initial() : initial }; return [cell.value, (next: any) => { cell.value = typeof next === 'function' ? next(cell.value) : next; }]; },
    ref(initial: any) { return cells[cursor++] ??= { current: initial }; },
  } });
  const controller = { operations, removals: [], conversations: [current], connection: { state: 'disconnected', grantedScopes: [] }, plans: [], outputs: [],
    edit: async (_conversation: Conversation, changes: ConversationChanges) => { edits.push(changes); return current; }, checkStatus: async () => true } as unknown as AssistantController;
  const projects = ['project', 'different-project'].map(id => ({
    id, revision: 1, deviceId: 'device', updatedAt: current.updatedAt, value: { name: id, space: 'chat', purpose: '' },
  }));
  const snapshot = { epoch, deviceId: 'device', projects } as unknown as Snapshot;
  function render() {
    cursor = 0;
    if (surface === 'settings') tree = ConversationSettings({ conversation: current, controller, snapshot, close: () => { closed++; } });
    else if (surface === 'quick') tree = ConversationQuickActions({ askDelete, conversation: current, blocked: true, visibilityBlocked: hiding => conversationVisibilityBlocked(current, operations, [], false, hiding), edit: changes => controller.edit(current, changes), close: () => { closed++; }, projects: [] });
    else if (surface === 'row') tree = ConversationRow({ askDelete, conversation: current, controller, snapshot, selected: false, hasDraft: true, updatedAt: '2026-10-04T10:00:00Z', open() {}, refreshWorkspace: async () => {} }).props.children(() => { closed++; });
    else tree = ConversationReader({ target: { epoch, conversationId: current.id, nativeId: current.nativeId! }, snapshot, controller, close() {}, change() {}, sidebarControls: null, navigationCovered: false, refreshWorkspace: async () => {} });
    if (target) tree = MoveChatDialog({ target, controller, keepOpen: false, close() { target = undefined; } });
  }
  function button(label: string) { const found = nodes(tree).find(({ node }) => node.type === 'button' && text(node) === label); assert.ok(found, `Missing ${label}`); return found; }
  render();
  return { edits, controller, snapshot, render, get tree() { return tree; }, get closed() { return closed; }, button,
    connect() {
      Object.assign(controller, { statusRead: 'ready' });
      Object.assign(controller.connection, { state: 'ready', grantedScopes: ['operator.write'] });
      render();
    },
    async click(label: string) { const found = button(label); assert.equal(found.disabled, false, `${label} is disabled`); found.node.props.onClick(); render(); await tick(); render(); },
    input(type: string, value: string) { const found = nodes(tree).find(({ node }) => node.type === type); assert.ok(found); found.node.props.onChange({ target: { value } }); render(); },
    async submit() { nodes(tree).find(({ node }) => node.type === 'form')!.node.props.onSubmit({ preventDefault() {} }); await tick(); render(); },
    close() { if (descriptor) Object.defineProperty(globalThis, symbol, descriptor); else Reflect.deleteProperty(globalThis, symbol); },
  };
}

for (const surface of ['settings', 'row'] as const) {
  test(`${surface}: pending settings and unknown run allow exact Delete/Archive actions while settings stay locked`, async () => {
    const current = conversation({ pendingSettings: pending, state: 'unknown' });
    for (const [label, changes] of [[surface === 'row' ? 'Delete' : 'Move to Deleted', { deleted: true }], ['Archive', { archived: true }]] as const) {
      const h = componentHost(surface, current, [{ conversationId: current.id, state: 'unknown' } as AssistantOperation]);
      try {
        assert.equal(h.button(surface === 'row' ? 'Rename' : 'Save changes').disabled, true);
        assert.equal(h.button('Pin').disabled, true);
        await h.click(label);
        if (label === 'Delete') { assert.deepEqual(h.edits, []); await h.click('Move To Deleted'); }
        assert.deepEqual(h.edits, [changes]); assert.equal(h.closed, 1);
      } finally { h.close(); }
    }
  });

  test(`${surface}: known active work blocks hiding but allows exact Restore chat`, async () => {
    const operation = { conversationId: conversation().id, state: 'running' } as AssistantOperation;
    const active = componentHost(surface, conversation(), [operation]);
    try { assert.equal(active.button(surface === 'row' ? 'Delete' : 'Move to Deleted').disabled, true); assert.equal(active.button('Archive').disabled, true); } finally { active.close(); }
    const restored = componentHost(surface, conversation({ archived: true, deleted: true, pendingSettings: pending }), [operation]);
    try {
      await restored.click('Restore chat'); assert.deepEqual(restored.edits, [{ deleted: false }]);
      if (surface === 'row') assert.equal(restored.button('Remove permanently').disabled, true);
    } finally { restored.close(); }
  });
}

for (const surface of ['settings', 'row'] as const) {
  test(`${surface}: check the destination and chat again before applying a project change`, async () => {
    for (const reason of ['revision', 'deleted', 'space', 'conversation', 'epoch']) {
      const current = conversation(), h = componentHost(surface, current);
      try {
        h.connect();
        if (surface === 'row') await h.click('Move to Project');
        h.input('select', 'project');
        const target = h.snapshot.projects[0];
        if (reason === 'revision') target.revision++;
        if (reason === 'deleted') h.snapshot.projectOrganization = [{ projectId: target.id, deleted: true, revision: 1 }];
        if (reason === 'space') target.value.space = 'work';
        if (reason === 'conversation') current.revision++;
        if (reason === 'epoch') h.snapshot.epoch = 'other';
        h.render();
        await h.submit();
        assert.deepEqual(h.edits, [], reason);
        assert.equal(h.closed, 0);
        assert.ok(nodes(h.tree).some(({ node }) => node.props?.role === 'alert'), reason);
      } finally { h.close(); }
    }
  });

  test(`${surface}: moving or removing a chat sends only the project field`, async () => {
    for (const projectId of ['different-project', null]) {
      const h = componentHost(surface, conversation({ projectId: 'project' }));
      try {
        h.connect();
        if (surface === 'row') await h.click('Move to Project');
        h.input('select', projectId ?? '');
        await h.submit();
        assert.deepEqual(h.edits, [{ projectId }]);
        assert.equal(h.closed, 1);
      } finally { h.close(); }
    }
  });

  test(`${surface}: losing write access or a current status blocks a pending project choice`, async () => {
    for (const reason of ['read-only', 'stale']) {
      const h = componentHost(surface, conversation());
      try {
        h.connect();
        if (surface === 'row') await h.click('Move to Project');
        h.input('select', 'project');
        if (reason === 'read-only') h.controller.connection.grantedScopes = ['operator.read'];
        else Object.assign(h.controller, { statusRead: 'error' });
        h.render();
        await h.submit();
        assert.deepEqual(h.edits, [], reason);
        assert.equal(h.closed, 0);
      } finally { h.close(); }
    }
  });
}

test('a saved Work chat cannot be moved even by submitting the disabled project field', async t => {
  const h = componentHost('settings', conversation({ space: 'work' }));
  t.after(h.close);
  h.snapshot.projects[0].value.space = 'work';
  h.connect();
  assert.equal(nodes(h.tree).find(({ node }) => node.type === 'select').disabled, true);
  h.input('select', 'project');
  await h.submit();
  assert.deepEqual(h.edits, []);
});

test('settings can rename without moving, or close unchanged without an edit', async () => {
  for (const rename of [true, false]) {
    const h = componentHost('settings', conversation({ projectId: 'project' }));
    try {
      h.connect();
      if (rename) h.input('input', 'New title');
      await h.submit();
      assert.deepEqual(h.edits, rename ? [{ title: 'New title' }] : []);
      assert.equal(h.closed, 1);
    } finally { h.close(); }
  }
});

test('standalone settings actions do not submit dirty name/project fields, while form Save submits them', async () => {
  for (const [label, changes] of [['Move to Deleted', { deleted: true }], ['Archive', { archived: true }], ['Pin', { pinned: true }], ['Mark unread', { unread: true }]] as const) {
    const h = componentHost('settings', conversation());
    try { h.connect(); h.input('input', 'Unsaved name'); h.input('select', 'different-project'); await h.click(label); assert.deepEqual(h.edits, [changes]); } finally { h.close(); }
  }
  const h = componentHost('settings', conversation());
  try { h.connect(); h.input('input', 'Saved name'); h.input('select', 'project'); await h.submit(); assert.deepEqual(h.edits, [{ title: 'Saved name', projectId: 'project' }]); } finally { h.close(); }
});

test('read-only history offers Restore alongside Check original change without submitting pending settings', async () => {
  const h = componentHost('reader', conversation({ archived: true, deleted: true, pendingSettings: pending }));
  try { assert.equal(h.button('Check original change').disabled, false); await h.click('Restore chat'); assert.deepEqual(h.edits, [{ deleted: false }]); } finally { h.close(); }
});

test('header quick actions distinguish local moves from blocked native settings and restore a deleted chat', async () => {
  const current = conversation({ pendingSettings: pending, state: 'unknown' });
  for (const [label, changes] of [['Delete chat', { deleted: true }], ['Archive', { archived: true }]] as const) {
    const h = componentHost('quick', current, [{ conversationId: current.id, state: 'unknown' } as AssistantOperation]);
    try {
      assert.equal(h.button('Pin').disabled, true); await h.click(label);
      if (label === 'Delete chat') { assert.deepEqual(h.edits, []); await h.click('Move To Deleted'); }
      assert.deepEqual(h.edits, [changes]);
    } finally { h.close(); }
  }
  const operation = { conversationId: current.id, state: 'running' } as AssistantOperation;
  const active = componentHost('quick', current, [operation]);
  try { assert.equal(active.button('Delete chat').disabled, true); assert.equal(active.button('Archive').disabled, true); } finally { active.close(); }
  const restored = componentHost('quick', { ...current, archived: true, deleted: true }, [operation]);
  try { await restored.click('Restore chat'); assert.deepEqual(restored.edits, [{ deleted: false }]); } finally { restored.close(); }
});

for (const surface of ['row', 'quick'] as const) test(surface + ': cancelling or encountering a newer chat revision cannot move it', async () => {
  const current = conversation(), h = componentHost(surface, current);
  const action = surface === 'row' ? 'Delete' : 'Delete chat';
  try {
    await h.click(action); await h.click('Cancel');
    assert.deepEqual(h.edits, []);
    await h.click(action);
    current.revision++; h.render();
    const submit = h.button('Move To Deleted');
    assert.equal(submit.disabled, true);
    submit.node.props.onClick(); await tick();
    assert.deepEqual(h.edits, []);
  } finally { h.close(); }
});

test('a pending native restore locks native settings while local visibility remains usable', async () => {
  const current = conversation({ nativeRestorePending: true });
  assert.equal(conversationWritePending(current), true);
  assert.equal(conversationWritePending({ ...current, nativeRestorePending: undefined }), false);
  for (const surface of ['settings', 'row'] as const) {
    const h = componentHost(surface, current);
    try {
      assert.equal(h.button('Pin').disabled, true);
      if (surface === 'settings') assert.equal(h.button('Save changes').disabled, true);
      await h.click(surface === 'row' ? 'Delete' : 'Move to Deleted');
      if (surface === 'row') { assert.deepEqual(h.edits, []); await h.click('Move To Deleted'); }
      assert.deepEqual(h.edits, [{ deleted: true }]);
    } finally { h.close(); }
  }
});

test('pending restore explains reconnect and only calls the existing status check when connected', () => {
  let checked = 0;
  const props = { conversation: conversation({ nativeRestorePending: true }), connected: false, busy: false, checkStatus: () => { checked++; } };
  const offline = ConversationRestoreStatus(props);
  assert.match(text(offline), /Reconnect the Assistant/);
  assert.equal(nodes(offline).find(({ node }) => node.type === 'button').disabled, true);
  const online = ConversationRestoreStatus({ ...props, connected: true });
  const action = nodes(online).find(({ node }) => node.type === 'button');
  assert.equal(action.disabled, false); action.node.props.onClick(); assert.equal(checked, 1);
  assert.equal(ConversationRestoreStatus({ ...props, conversation: conversation() }), null);
});
