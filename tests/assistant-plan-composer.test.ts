import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { emptyDraft, type Draft } from '../packages/domain/contracts';
import { spaceDraftId, type AssistantSpace } from '../packages/domain/assistant-space';
import { workModes, type WorkMode } from '../packages/domain/work-mode';

const key = Symbol.for('nova.test.plan-composer');
const react = pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
// Exercise the real Editor's event handlers, receipts and mode reconciliation
// effect without timers, subscriptions, uploads or provider effects.
const loader = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('nova-test:')) return { url: specifier, shortCircuit: true };
    if (specifier === 'react' && context.parentURL?.endsWith('/Assistant.tsx')) return { url: 'nova-test:editor-react', shortCircuit: true };
    if (specifier === 'react' && context.parentURL?.endsWith('/useComposerMode.ts')) return { url: 'nova-test:composer-mode-react', shortCircuit: true };
    return specifier === 'react' && context.parentURL?.includes('/apps/client/src/') ? { url: 'nova-test:plan-composer', shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    // Commit the Editor's layout subscriptions, including invalidation between
    // a saved draft copy and a send. Leave provider effects unmounted.
    if (url === 'nova-test:editor-react') return { format: 'module', shortCircuit: true, source: `export * from 'nova-test:plan-composer';
      const changed = (slot, deps) => !slot || !deps || deps.some((v,i) => !Object.is(v,slot.deps[i]));
      export const useMemo = (read, deps) => {
        const state = globalThis[Symbol.for('nova.test.plan-composer')], i = state.index++;
        if (changed(state.values[i], deps)) state.values[i] = { deps, value: read() };
        return state.values[i].value;
      };
      export const useLayoutEffect = (run, deps) => {
        const state = globalThis[Symbol.for('nova.test.plan-composer')], i = state.index++;
        const prior = state.values[i];
        if (!changed(prior, deps)) return;
        state.layout.push(() => { prior?.dispose?.(); state.values[i] = { deps, dispose: run() }; });
      };` };
    if (url === 'nova-test:composer-mode-react') return { format: 'module', shortCircuit: true, source: `export * from 'nova-test:plan-composer';
      export const useEffect = (run, deps) => {
        const state = globalThis[Symbol.for('nova.test.plan-composer')], index = state.index++;
        const prior = state.values[index];
        if (!prior || deps.some((value, offset) => !Object.is(value, prior.deps[offset]))) {
          state.values[index] = { deps }; state.effects.push(run);
        }
      };` };
    if (url === 'nova-test:plan-composer') return { format: 'module', shortCircuit: true, source: `export * from ${JSON.stringify(react)};
      export const useEffect = () => {};
      export const useLayoutEffect = () => {};
      export const useCallback = value => value;
      export const useMemo = read => read();
      export const useSyncExternalStore = (subscribe, read) => read();
      export const useState = initial => {
        const state = globalThis[Symbol.for('nova.test.plan-composer')], index = state.index++;
        if (!(index in state.values)) state.values[index] = typeof initial === 'function' ? initial() : initial;
        return [state.values[index], value => { state.values[index] = typeof value === 'function' ? value(state.values[index]) : value; }];
      };
      export const useRef = value => useState(() => ({ current: value }))[0];` };
    if (url.endsWith('/useAttachments.ts')) return { format: 'module', shortCircuit: true, source: `export const useAttachments = () => ({ staging: false, pending: [], errors: {}, notice: '', add() {}, retry() {}, remove() {} });` };
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return next(url, context);
  },
});
const { Assistant } = await import('../apps/client/src/Assistant');
loader.deregister();

const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children), ...nodes(node.props.footer)] : [];
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

function fixture(t: any, kind: 'existing' | 'queue' | 'new', refinement = false, plan?: any, mode: WorkMode = 'plan') {
  const state = { index: 0, values: [] as any[], layout: [] as (() => void)[], effects: [] as (() => void)[] }, storage = new Map<string, string>();
  const time = '2026-09-23T12:00:00Z';
  const file = { id: 'original', name: 'Original.png', mime: 'image/png', size: 10, sha256: 'a'.repeat(64) };
  const refineSource = { outputId: 'output', version: 1, sha256: file.sha256 };
  const conversation = { id: 'conversation', nativeId: 'native', nativeKey: 'key', connectionGeneration: 'generation', revision: 1, title: 'Planning', state: 'ready', projectId: null, archived: false, model: null, thinking: null, createdAt: time, updatedAt: time, ...(refinement ? { refineSource } : {}) };
  let draft: Draft = { ...emptyDraft, text: 'Help with a desk tidy', workMode: mode, ...(kind === 'new' ? {} : { conversationId: conversation.id }), ...(refinement ? { refineSource, attachments: [file] } : {}) };
  const captured = structuredClone(draft);
  let storageFull = false;
  // This fixture models an already acknowledged draft. The real retained-save
  // tests cover dirty/in-flight saves, conflicts and unknown acknowledgements.
  const journal = {
    get value() { return draft; },
    epoch: 'epoch', revision: 1, dirty: false, saving: false, submitBlocked: false,
    retainForNavigation: () => true,
    change(update: Draft | ((value: Draft) => Draft)) {
      draft = typeof update === 'function' ? update(draft) : update;
      return !storageFull;
    },
    flush: async () => {},
    flushForSubmit: async () => ({ value: structuredClone(draft), revision: journal.revision, epoch: journal.epoch }),
  };
  // Commit a controlled field before layout effects. Journal changes between
  // renders intentionally do not change the DOM seen by an earlier handler.
  const frames: (() => void)[] = [];
  const field = {
    value: '', isConnected: true, focused: false, scrollTop: 0, scrollHeight: 120,
    selectionStart: 0, selectionEnd: 0, closest: () => null, getClientRects: () => [{}],
    focus() { this.focused = true; },
    setSelectionRange(start: number, end: number) { this.selectionStart = start; this.selectionEnd = end; },
  };
  let admission: 'pending' | 'accepted' | 'rejected' | 'unknown' = 'pending';
  let release!: () => void;
  let gate = new Promise<void>(resolve => { release = resolve; });
  const calls: { path: string; body: any }[] = [], submitted: Draft[] = [];
  const savedDrafts = new Map<string, Draft>(), capturedRequests = new Map<string, Draft>();
  const values: Record<PropertyKey, unknown> = {
    [key]: state,
    window: { visualViewport: null },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { if (storageFull) throw Error('Browser storage is full'); storage.set(key, value); }, removeItem: (key: string) => storage.delete(key) },
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame: (run: () => void) => frames.push(run),
    fetch: async (path: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); calls.push({ path, body });
      if (path === '/api/commands') { savedDrafts.set(body.entityId, structuredClone(body.payload)); return new Response(JSON.stringify({ id: body.entityId, revision: 2, value: body.payload })); }
      if (['/api/assistant/plan/amend', '/api/assistant/plan/approve'].includes(path)) {
        await gate;
        if (admission === 'unknown') throw Error('Connection interrupted');
        return new Response(JSON.stringify({ id: 'plan-operation', state: 'prepared' }));
      }
      if (!['/api/assistant/submit', '/api/assistant/queue', '/api/assistant/steer'].includes(path)) throw Error(`Unexpected request ${path}`);
      // A replay resolves the immutable original operation, not today's draft.
      if (!capturedRequests.has(body.requestId)) capturedRequests.set(body.requestId, structuredClone(body.draftId === currentDraftId ? draft : savedDrafts.get(body.draftId) ?? draft));
      submitted.push(structuredClone(capturedRequests.get(body.requestId)!));
      await gate;
      if (admission === 'unknown') throw Error('Connection interrupted');
      if (admission === 'rejected') return new Response(JSON.stringify({ code: 'draft_changed', message: 'Draft changed' }), { status: 409 });
      return new Response(JSON.stringify({ id: 'operation', state: 'prepared' }));
    },
  };
  const originals = Reflect.ownKeys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const key of Reflect.ownKeys(values)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: values[key] });
  t.after(() => { for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } });
  const controller = { space: 'chat', selectedId: kind === 'new' ? undefined : conversation.id, conversation: kind === 'new' ? undefined : conversation, conversations: kind === 'new' ? [] : [conversation], statusRead: 'ready', connection: { state: 'ready', generation: 'generation', methods: ['sessions.goal.update', 'sessions.describe'], grantedScopes: ['operator.write'] }, operations: kind === 'queue' ? [{ id: 'active', conversationId: conversation.id, nativeId: 'native', nativeRunId: 'run', state: 'running', context: { project: null, attachments: [], draftId: 'draft:device:conversation', draftRevision: 1, digest: 'context', workMode: mode }, createdAt: time, updatedAt: time }] : [], models: [], outputs: [], queue: [], pins: [], removals: [], plans: plan ? [plan] : [], select() { return true; }, create: async () => conversation, refresh: async () => {}, loadHistory: async () => {} };
  if (plan) Object.assign(controller, { history: { nativeId: 'native', messages: [], hasMore: false, hasNewer: false } });
  const props = { appIcon: 'red', snapshot: { epoch: 'epoch', deviceId: 'device', projects: [], drafts: [], records: {}, capabilities: { assistant: true, voice: false, reason: 'Local composer fixture' } }, legacyJournal: journal, controller, voice: { subscribe: () => () => {}, getSnapshot: () => ({ phase: 'idle', turns: [] }) }, contentActions: {}, refreshWorkspace: async () => {}, openSettings() {}, newProject() {}, editProject() {} } as any;
  // Obtain the Editor through its public parent, then provide the retained journal
  // directly so edits arriving while a request is in flight can be exercised.
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: { index: 0, values: [] } });
  const outer = Assistant({ ...props, controller: { ...controller, selectedId: undefined, conversation: undefined } });
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: state });
  let currentDraftId = kind === 'new' ? 'draft:device' : 'draft:device:conversation';
  const render = () => {
    let tree: any;
    for (let pass = 0; pass < 10; pass++) {
      state.index = 0; tree = (outer.type as any)({ ...outer.props, controller, journal, draftId: currentDraftId });
      const input = nodes(tree).find(n => n.type === 'textarea' && n.props.id === 'assistant-draft');
      if (input) {
        input.props.ref.current = field;
        if (field.value !== input.props.value) {
          field.value = input.props.value;
          field.setSelectionRange(field.value.length, field.value.length);
        }
      }
      for (const commit of state.layout.splice(0)) commit();
      for (const run of frames.splice(0)) run();
      if (!state.effects.length) return tree;
      while (state.effects.length) state.effects.shift()!();
    }
    assert.fail('Composer mode reconciliation did not settle');
  };
  const unmount = () => {
    for (const value of state.values) value?.dispose?.();
    state.values = [];
    state.index = 0;
  };
  t.after(unmount);
  const modeOptions = () => {
    const menu = nodes(render()).find(node => node.type?.name === 'ComposerMenu' && node.props.label === 'Add to message');
    assert.ok(menu); return nodes(menu.props.children(() => {})).filter(node => node.props?.role === 'menuitemradio');
  };
  return {
    get draft() { return draft; }, captured, storage, calls, submitted, savedDrafts, render, field, file,
    welcome() {
      const welcome = nodes(render()).find(node => node.type?.name === 'AssistantWelcome');
      assert.ok(welcome, 'Expected the new conversation welcome');
      return welcome.props as { blocked: boolean; insert: (text: string, expected: Draft) => boolean; undo?: () => void };
    },
    project(id: string, space: AssistantSpace = 'chat', revision = 1) {
      props.snapshot.projects.push({ id, revision, deviceId: 'device', updatedAt: time, value: { name: id, space, purpose: '' } });
    },
    deleteProject(id: string) {
      props.snapshot.projectOrganization = [{ projectId: id, revision: 1, deleted: true }];
    },
    projectControl() {
      const control = nodes(render()).find(node => node.type?.name === 'ConversationProjectControl');
      assert.ok(control, 'Expected the conversation project control');
      return control.props as { blocked: boolean; choose: (id: string | null, revision?: number) => boolean };
    },
    useWorkDraft() {
      controller.space = 'work';
      currentDraftId = spaceDraftId(props.snapshot.deviceId, 'work');
      draft = { ...draft, space: 'work', title: 'New work' };
    },
    startVoice() { props.voice.getSnapshot = () => ({ phase: 'preparing', turns: [] }); },
    recoverWorkspace() { props.snapshot.epoch = 'recovered-epoch'; },
    offline() { controller.statusRead = 'error'; },
    pendingSave() {
      Object.assign(journal, { submitBlocked: true, pending: {
        requestId: 'prior-save', epoch: journal.epoch, kind: 'draft', entityId: currentDraftId,
        expectedRevision: journal.revision, payload: structuredClone(draft),
      } });
    },
    modeOptions,
    hasChip() { return nodes(render()).some(node => node.props?.className === 'work-mode-chip'); },
    selectMode(mode: WorkMode) { const option = modeOptions().find(node => node.key === mode); assert.ok(option); assert.equal(option.props.disabled, false); option.props.onClick(); },
    interruptCreation(retire = false) {
      controller.create = async () => {
        if (retire) unmount();
        else {
          controller.statusRead = 'error'; render();
          controller.statusRead = 'ready'; render();
        }
        return conversation;
      };
    },
    remount() { unmount(); return render(); },
    openCreated() { currentDraftId = 'draft:device:conversation'; const saved = savedDrafts.get(currentDraftId); assert.ok(saved); draft = structuredClone(saved); journal.revision = 2; Object.assign(controller, { selectedId: conversation.id, conversation, conversations: [conversation] }); unmount(); return render(); },
    endReply() { controller.operations = []; },
    beginReply() { controller.operations = [{ id: 'active', conversationId: conversation.id, nativeId: 'native', nativeRunId: 'run', state: 'running', context: { project: null, attachments: [], draftId: currentDraftId, draftRevision: 1, digest: 'context', workMode: mode }, createdAt: time, updatedAt: time }]; },
    async send(steer = false) { const button = nodes(render()).find(node => node.type === 'button' && (steer ? node.props.children === 'Steer current reply' : node.props['aria-label'] === (controller.operations.length ? 'Queue message' : 'Send message'))); assert.ok(button); assert.equal(button.props.disabled, false); button.props.onClick(); await settle(); },
    async finish(outcome: typeof admission) { admission = outcome; release(); await settle(); },
    retry() { admission = 'pending'; gate = new Promise<void>(resolve => { release = resolve; }); },
    edit(update: Partial<Draft>) { journal.change(value => ({ ...value, ...update })); },
    fillStorage() { storageFull = true; },
    draftStorageError(value: boolean) { Object.assign(journal, { dirty: true, storageError: value }); },
    failHistory() { Object.assign(controller, { history: undefined, historyError: 'Transcript is temporarily unavailable.' }); },
  };
}

function savedPlan() {
  return { id: 'plan', conversationId: 'conversation', epoch: 'epoch', revision: 3, version: 1, state: 'ready', reviewDigest: 'a'.repeat(64), createdAt: '2026-09-23T12:00:00Z', versions: [{ version: 1, digest: 'a'.repeat(64), proposal: { title: 'Plan the update', summary: 'Keep a readable review.', steps: ['Review before implementation'], assumptions: [], verification: ['Approval is explicit'] } }] };
}

test('the Editor keeps its ordinary draft and attachments across Skip, return and amendment writing', async t => {
  const f = fixture(t, 'existing', true, savedPlan());
  f.edit({ text: 'An ordinary message I have not sent.', workMode: 'chat' });
  const kept = structuredClone(f.draft);
  let tree = f.render();
  nodes(tree).find(node => node.props?.['aria-label'] === 'Conversation history').props.ref({}); tree = f.render();
  const decision = nodes(tree).find(node => node.type?.name === 'PlanReviewDecision'); assert.ok(decision);
  assert.ok(nodes(tree).some(node => node.props?.className?.includes('plan-decision-composer')));
  assert.equal(nodes(tree).find(node => node.type === 'textarea' && node.props.id === 'assistant-draft')?.props.value, kept.text);
  decision.props.review.setText('Keep mobile actions compact.'); tree = f.render();
  nodes(tree).find(node => node.type?.name === 'PlanReviewDecision').props.review.skip(); tree = f.render();
  assert.equal(nodes(tree).some(node => node.type?.name === 'PlanReviewDecision'), false);
  assert.equal(nodes(tree).some(node => node.props?.className?.includes('plan-decision-composer')), false);
  assert.deepEqual(f.draft, kept); assert.equal(f.calls.length, 0);
  const card = nodes(tree).find(node => node.type?.name === 'PlanReviewCard'); assert.ok(card);
  card.props.review.openDecision(); tree = f.render();
  const returned = nodes(tree).find(node => node.type?.name === 'PlanReviewDecision'); assert.ok(returned);
  assert.equal(returned.props.review.text, 'Keep mobile actions compact.');
  assert.deepEqual(f.draft, kept); assert.equal(f.calls.length, 0);
});

test('the Editor submits amendments through the saved plan while keeping normal composer writing untouched', async t => {
  const plan = savedPlan(), f = fixture(t, 'existing', true, plan);
  f.edit({ text: 'Keep this normal draft.', workMode: 'chat' }); const kept = structuredClone(f.draft);
  nodes(f.render()).find(node => node.type?.name === 'PlanReviewDecision').props.review.setText('Change only the plan layout.');
  const decision = nodes(f.render()).find(node => node.type?.name === 'PlanReviewDecision');
  void decision.props.review.amend(); await settle();
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0].path, '/api/assistant/plan/amend');
  assert.equal(f.calls[0].body.id, plan.id); assert.equal(f.calls[0].body.version, 1);
  assert.equal(f.calls[0].body.digest, plan.reviewDigest); assert.equal(f.calls[0].body.text, 'Change only the plan layout.');
  assert.equal(f.submitted.length, 0, 'amendments must not be sent as an ordinary conversation draft');
  await f.finish('accepted'); assert.deepEqual(f.draft, kept);
});

test('the saved proposal remains reviewable before transcript mounting and when history fails', t => {
  const plan = savedPlan(), f = fixture(t, 'existing', false, plan);
  let tree = f.render();
  let cards = nodes(tree).filter(node => node.type?.name === 'PlanReviewCard'); assert.equal(cards.length, 1);
  assert.equal(cards[0].props.review.proposal, plan.versions[0].proposal);
  nodes(tree).find(node => node.props?.['aria-label'] === 'Conversation history').props.ref({});
  f.failHistory(); tree = f.render();
  cards = nodes(tree).filter(node => node.type?.name === 'PlanReviewCard'); assert.equal(cards.length, 1);
  const decision = nodes(tree).find(node => node.type?.name === 'PlanReviewDecision'); assert.ok(decision);
  assert.equal(cards[0].props.review, decision.props.review);
  assert.equal(cards[0].props.review.proposal, plan.versions[0].proposal);
  assert.equal(f.calls.length, 0);
});

const featureModes = workModes.filter(mode => mode.id !== 'chat').map(mode => mode.id);
function assertConsumed(f: ReturnType<typeof fixture>) {
  assert.equal(f.hasChip(), false, 'the sent feature must not remain as a composer chip');
  assert.equal(f.modeOptions().some(option => option.props['aria-checked']), false, 'the + menu must not imply a consumed feature applies to the next message');
}

const newChat = (t: TestContext) => fixture(t, 'new', false, undefined, 'chat');

test('a draft can change and clear its project offline without replacing the writing, files or mode', t => {
  const f = fixture(t, 'new', false, undefined, 'research');
  f.offline();
  f.project('studio', 'chat', 3);
  f.edit({ title: 'Workshop', text: 'Keep these notes.', projectId: 'missing', attachments: [f.file] });
  const original = structuredClone(f.draft), control = f.projectControl();
  assert.equal(control.blocked, false);
  assert.equal(control.choose('studio', 3), true);
  assert.deepEqual(f.draft, { ...original, projectId: 'studio' });
  assert.equal(f.projectControl().choose(null), true);
  assert.deepEqual(f.draft, { ...original, projectId: null });
  assert.equal(f.calls.length, 0);
});

test('draft project choices require an active destination in this space at the shown revision', t => {
  const f = newChat(t);
  f.project('work', 'work');
  f.project('deleted');
  f.deleteProject('deleted');
  f.project('studio', 'chat', 2);
  const original = f.draft;
  for (const id of ['missing', 'work', 'deleted', 'studio']) {
    assert.equal(f.projectControl().choose(id, 1), false);
    assert.equal(f.draft, original);
  }
  assert.equal(f.projectControl().choose('studio'), false);
  assert.equal(f.draft, original);
  assert.equal(f.projectControl().choose('studio', 2), true);
  assert.equal(f.draft.projectId, 'studio');
  assert.equal(f.calls.length, 0);
});

test('a project choice keeps newer writing but cannot overwrite a newer project before render', t => {
  const f = newChat(t);
  f.project('one'); f.project('two');
  const stale = f.projectControl();
  f.edit({ projectId: 'one' });
  const changed = f.draft;
  assert.equal(stale.choose('two', 1), false);
  assert.equal(f.draft, changed);
  const current = f.projectControl();
  f.edit({ text: 'New writing', attachments: [f.file] });
  const latest = structuredClone(f.draft);
  f.fillStorage();
  assert.equal(current.choose('two', 1), true);
  assert.deepEqual(f.draft, { ...latest, projectId: 'two' });
  assert.ok(nodes(f.render()).some(node => node.props.role === 'alert'), 'Storage failure must be visible');
  assert.equal(f.calls.length, 0);
});

test('the Work draft uses its own project list and retained first-send and voice requests', t => {
  const f = newChat(t);
  f.useWorkDraft();
  f.project('studio');
  f.project('build', 'work');
  const receipt = JSON.stringify({ requestId: 'original', projectId: 'studio' });
  f.storage.set('e3:start-chat:device', receipt);
  assert.equal(f.projectControl().choose('studio', 1), false);
  assert.equal(f.projectControl().choose('build', 1), true);
  const selected = f.draft;
  for (const key of ['e3:start-chat:device:work', 'e3:new-conversation:device:work']) {
    const saved = JSON.stringify({ requestId: 'work-request', projectId: 'build' });
    f.storage.set(key, saved);
    const locked = f.projectControl();
    assert.equal(locked.blocked, true);
    assert.equal(locked.choose(null), false);
    assert.equal(f.draft, selected);
    assert.equal(f.storage.get(key), saved);
    f.storage.delete(key);
  }
  assert.equal(f.storage.get('e3:start-chat:device'), receipt);
  assert.equal(f.calls.length, 0);
});

for (const [reason, block] of [
  ['a save starts', 'pendingSave'], ['voice starts', 'startVoice'], ['workspace recovery', 'recoverWorkspace'],
] as const) {
  test(`the open project picker cannot edit a draft after ${reason}`, t => {
    const f = newChat(t);
    f.project('studio');
    const original = f.draft, open = f.projectControl();
    f[block]();
    const locked = f.projectControl();
    assert.equal(locked.blocked, true);
    assert.equal(open.choose('studio', 1), false);
    assert.equal(locked.choose('studio', 1), false);
    assert.equal(f.draft, original);
    assert.equal(f.calls.length, 0);
  });
}

test('a pending or unconfirmed first send keeps the original project and exact retry receipt', async t => {
  const f = newChat(t);
  f.project('studio');
  const original = f.draft, open = f.projectControl();
  await f.send();
  assert.equal(open.choose('studio', 1), false);
  const key = 'e3:start-chat:device', receipt = f.storage.get(key);
  assert.ok(receipt);
  await f.finish('unknown');
  assert.equal(open.choose('studio', 1), false);
  f.remount();
  const locked = f.projectControl();
  assert.equal(locked.blocked, true);
  assert.equal(locked.choose('studio', 1), false);
  assert.equal(f.draft, original);
  assert.equal(f.storage.get(key), receipt);
  assert.equal(f.submitted.length, 1);
});

test('a saved chat cannot be moved by the draft callback', t => {
  const f = fixture(t, 'existing');
  f.project('studio');
  const original = f.draft;
  assert.equal(f.projectControl().choose('studio', 1), false);
  assert.equal(f.draft, original);
  assert.equal(f.calls.length, 0);
});

test('a starter appends offline without replacing selected writing, attachments or the chosen project', t => {
  const f = newChat(t);
  f.offline();
  f.project('studio');
  f.edit({ title: 'Workshop', text: 'Keep these notes.', projectId: 'studio', attachments: [f.file] });
  const original = structuredClone(f.draft), prompt = 'Help me choose a first step.';
  const welcome = f.welcome();
  f.field.setSelectionRange(5, 10);
  assert.equal(welcome.blocked, false);
  assert.equal(welcome.insert(prompt, f.draft), true);
  const after = f.welcome();
  assert.deepEqual(f.draft, { ...original, text: original.text + '\n\n' + prompt });
  assert.ok(f.field.focused);
  assert.deepEqual([f.field.selectionStart, f.field.selectionEnd], [f.draft.text.length, f.draft.text.length]);
  assert.equal(f.field.scrollTop, f.field.scrollHeight);
  assert.ok(after.undo);
  f.field.focused = false;
  after.undo();
  assert.deepEqual(f.draft, original);
  assert.equal(f.welcome().undo, undefined);
  assert.ok(f.field.focused);
  assert.deepEqual([f.field.selectionStart, f.field.selectionEnd], [5, 10]);
  assert.equal(f.calls.length, 0);
});

test('starter limits include the separator and a duplicate does not dirty an unchanged draft', t => {
  const f = newChat(t);
  const prompt = 'First step';
  f.edit({ text: prompt });
  const original = f.draft;
  assert.equal(f.welcome().insert(prompt, original), false);
  assert.equal(f.draft, original);
  const limit = 100_000 - prompt.length - 2;
  f.edit({ text: 'x'.repeat(limit + 1) });
  const tooLong = f.draft;
  assert.equal(f.welcome().insert(prompt, tooLong), false);
  assert.ok(f.draft === tooLong);
  f.edit({ text: 'x'.repeat(limit) });
  assert.equal(f.welcome().insert(prompt, f.draft), true);
  assert.equal(f.draft.text.length, 100_000);
  assert.equal(f.calls.length, 0);
});

test('a stale starter cannot replace newer journal writing or move a brief to another project', t => {
  const f = newChat(t);
  f.project('one'); f.project('two');
  f.edit({ projectId: 'one' });
  const beforeTyping = f.draft, first = f.welcome();
  f.edit({ text: 'New writing before the render.' });
  const beforeSwitch = f.draft;
  assert.equal(first.insert('Suggestion', beforeTyping), false);
  assert.equal(f.draft, beforeSwitch);
  const second = f.welcome();
  f.edit({ projectId: 'two' });
  const changed = f.draft;
  assert.equal(second.insert('Project one tasks', beforeSwitch), false);
  assert.equal(f.welcome().insert('Project one tasks', beforeSwitch), false);
  assert.equal(f.draft, changed);
  f.edit({ projectId: 'missing-project' });
  const missing = f.welcome();
  assert.equal(missing.blocked, true);
  assert.equal(missing.insert('Suggestion', f.draft), false);
  assert.equal(f.calls.length, 0);
});

test('a starter cannot overwrite text still being composed or edit a detached field', t => {
  const f = newChat(t);
  const before = f.draft, starter = f.welcome();
  f.field.value = 'Still composing';
  assert.equal(starter.insert('Suggestion', before), false);
  assert.equal(f.field.value, 'Still composing');
  f.field.value = before.text;
  f.field.isConnected = false;
  assert.equal(starter.insert('Suggestion', before), false);
  assert.equal(f.draft, before);
  assert.equal(f.calls.length, 0);
});

test('a queued starter focus cannot move the caret after the editor becomes blocked', t => {
  const f = newChat(t);
  assert.equal(f.welcome().insert('Start here.', f.draft), true);
  const changed = f.draft;
  f.pendingSave();
  // React commits both changes before the next animation frame.
  assert.equal(f.welcome().blocked, true);
  assert.equal(f.field.focused, false);
  assert.equal(f.field.scrollTop, 0);
  assert.equal(f.draft, changed);
  assert.equal(f.calls.length, 0);
});

test('a late Undo cannot discard newer writing or a deliberate feature selection', t => {
  const f = newChat(t);
  assert.equal(f.welcome().insert('Start here.', f.draft), true);
  const first = f.welcome().undo;
  assert.ok(first);
  f.edit({ text: f.draft.text + ' Also check the venue.' });
  const typed = f.draft;
  first();
  assert.equal(f.draft, typed);
  assert.equal(f.welcome().insert('Try this.', f.draft), true);
  const second = f.welcome().undo;
  assert.ok(second);
  f.selectMode('research');
  const changed = f.draft;
  second();
  assert.equal(f.draft, changed);
  assert.equal(f.draft.workMode, 'research');
  assert.equal(f.calls.length, 0);
});

test('an unconfirmed save blocks the starter handler as well as its control', t => {
  const f = newChat(t);
  const before = f.draft, open = f.welcome();
  f.pendingSave();
  const welcome = f.welcome();
  assert.equal(welcome.blocked, true);
  assert.equal(open.insert('Add a task.', before), false);
  assert.equal(welcome.insert('Add a task.', before), false);
  assert.equal(f.draft, before);
  assert.equal(f.calls.length, 0);
});

test('a pending first send blocks a starter before the next render', async t => {
  const f = newChat(t);
  const before = f.draft, starter = f.welcome();
  await f.send();
  assert.equal(starter.insert('Another topic.', before), false);
  assert.equal(f.draft, before);
  await f.finish('accepted');
  assert.equal(f.submitted.length, 1);
  assert.equal(f.submitted[0].text, before.text);
});

test('a retained first send blocks the starter and keeps the exact receipt for retry', async t => {
  const f = newChat(t);
  const before = f.draft, open = f.welcome();
  await f.send();
  const key = 'e3:start-chat:device', receipt = f.storage.get(key);
  assert.ok(receipt);
  await f.finish('unknown');
  // The synchronous submit latch is now released. The next render has not run.
  assert.equal(open.insert('Another topic.', before), false);
  f.remount();
  const retained = f.welcome();
  assert.equal(retained.blocked, true);
  assert.equal(retained.insert('Another topic.', before), false);
  assert.equal(f.storage.get(key), receipt);
  assert.equal(f.draft, before);
  assert.equal(f.submitted.length, 1);
});

test('a consumed feature remains protected from starters until its original send settles', async t => {
  const f = fixture(t, 'new', false, undefined, 'research');
  const original = f.welcome();
  assert.equal(original.blocked, true);
  assert.equal(original.insert('New question.', f.draft), false);
  await f.send();
  assertConsumed(f);
  const pending = f.welcome();
  assert.equal(pending.blocked, true);
  assert.equal(pending.insert('New question.', f.draft), false);
  assert.deepEqual(f.draft, f.captured);
  await f.finish('accepted');
  assertConsumed(f);
  assert.equal(f.welcome().insert('New question.', f.draft), true);
  assert.equal(f.draft.workMode, 'chat');
  assert.equal(f.draft.text, 'New question.');
  assert.equal(f.submitted.length, 1);
  assert.equal(f.submitted[0].workMode, 'research');
});

for (const mode of featureModes) {
  for (const kind of ['existing', 'queue', 'new'] as const) {
    test(`${kind} ${mode} consumes its chip on Send before admission and keeps the captured feature`, async t => {
      const f = fixture(t, kind, false, undefined, mode);
      assert.equal(f.hasChip(), true);
      await f.send(); assertConsumed(f);
      assert.equal(f.draft.workMode, mode, 'pending admission must not mutate the host draft revision');
      assert.equal(f.submitted.length, 1); assert.equal(f.submitted[0].workMode, mode);
      await f.finish('accepted'); assertConsumed(f);
      assert.equal(f.draft.workMode, 'chat'); assert.equal(f.draft.text, '');
      assert.equal(f.captured.workMode, mode); assert.equal(f.submitted[0].workMode, mode);
      if (kind === 'new') assert.equal(f.savedDrafts.get('draft:device:conversation')?.workMode, 'chat', 'the newly created conversation also has a normal next draft');
    });

    test(`${kind} ${mode} rejection preserves writing without restoring the consumed chip`, async t => {
      const f = fixture(t, kind, false, undefined, mode);
      await f.send(); assertConsumed(f); await f.finish('rejected'); assertConsumed(f);
      assert.equal(f.draft.text, f.captured.text); assert.deepEqual(f.draft.attachments, f.captured.attachments);
      assert.equal(f.draft.workMode, 'chat');
      f.remount(); assertConsumed(f);
    });

    test(`${kind} ${mode} unknown outcome keeps the chip consumed across remount and retries the original request`, async t => {
      const f = fixture(t, kind, false, undefined, mode);
      await f.send(); await f.finish('unknown'); assertConsumed(f);
      assert.equal(f.draft.text, f.captured.text);
      const submits = () => f.calls.filter(call => ['/api/assistant/submit', '/api/assistant/queue'].includes(call.path));
      const first = structuredClone(submits()[0].body);
      f.remount(); assertConsumed(f);
      f.retry(); await f.send(); assertConsumed(f); await f.finish('accepted');
      assert.deepEqual(submits()[1].body, first, 'a retry must reconcile the exact original operation');
      assert.equal(f.draft.workMode, 'chat'); assert.equal(f.draft.text, ''); assertConsumed(f);
      assert.equal(f.submitted[0].workMode, mode); assert.equal(f.submitted[1].workMode, mode);
    });

    test(`${kind} ${mode} consumes the old feature while preserving new writing during submission`, async t => {
      const f = fixture(t, kind, false, undefined, mode);
      await f.send(); f.edit({ text: 'An independent next message.' }); await f.finish('accepted');
      assert.equal(f.draft.text, 'An independent next message.'); assert.equal(f.draft.workMode, 'chat'); assertConsumed(f);
      assert.equal(f.submitted[0].text, f.captured.text); assert.equal(f.submitted[0].workMode, mode);
    });

    for (const selected of [mode, mode === 'research' ? 'image' : 'research'] as WorkMode[]) {
      test(`${kind} ${mode} leaves an explicitly selected ${selected} feature intact after its late receipt`, async t => {
        const f = fixture(t, kind, false, undefined, mode);
        await f.send(); f.selectMode(selected);
        assert.equal(f.hasChip(), true);
        await f.finish('accepted');
        assert.equal(f.draft.workMode, selected); assert.equal(f.draft.text, f.captured.text, 'explicitly choosing the next feature creates a new draft intent even when the text matches');
        assert.ok(nodes(f.render()).some(node => node.props?.['aria-label'] === `Turn off ${selected} mode`));
        assert.equal(f.submitted[0].workMode, mode);
      });
    }
  }

  for (const kind of ['existing', 'queue'] as const) {
    test(`${kind} ${mode} refinement consumes the feature but keeps the original output attached`, async t => {
      const f = fixture(t, kind, true, undefined, mode);
      await f.send(); assertConsumed(f); await f.finish('accepted'); assertConsumed(f);
      assert.equal(f.draft.workMode, 'chat'); assert.equal(f.draft.text, '');
      assert.deepEqual(f.draft.attachments, f.captured.attachments); assert.deepEqual(f.draft.refineSource, f.captured.refineSource);
    });
  }

  if (mode !== 'goal') {
    test(`${mode} direction consumes its chip immediately and preserves its feature on an uncertain retry`, async t => {
      const f = fixture(t, 'queue', false, undefined, mode);
      await f.send(true); assertConsumed(f); await f.finish('unknown'); assertConsumed(f);
      const original = structuredClone(f.calls[0].body);
      f.remount(); assertConsumed(f); f.retry(); await f.send(true); await f.finish('accepted');
      assert.equal(f.calls[0].path, '/api/assistant/steer'); assert.deepEqual(f.calls[1].body, original);
      assert.equal(f.draft.workMode, 'chat'); assert.equal(f.submitted[1].workMode, mode); assertConsumed(f);
    });
  }

  test(`a rejected new ${mode} request does not silently apply its consumed feature from the copied conversation`, async t => {
    const f = fixture(t, 'new', false, undefined, mode);
    await f.send(); await f.finish('rejected'); f.openCreated(); assertConsumed(f);
    f.retry(); await f.send();
    assert.equal(f.submitted[1].workMode ?? 'chat', 'chat', 'a fresh send from the copied conversation must use the visible next-message mode');
    await f.finish('accepted'); assertConsumed(f);
  });

  test(`an unknown new ${mode} request reconciles its original feature from the copied conversation without restoring the chip`, async t => {
    const f = fixture(t, 'new', false, undefined, mode);
    await f.send(); await f.finish('unknown');
    const first = structuredClone(f.calls.find(call => call.path === '/api/assistant/submit')!.body);
    f.openCreated(); assertConsumed(f); f.retry(); await f.send(); assertConsumed(f);
    assert.deepEqual(f.calls.filter(call => call.path === '/api/assistant/submit')[1].body, first);
    assert.equal(f.submitted[1].workMode, mode);
    await f.finish('accepted'); assertConsumed(f);
  });

  test(`an old ${mode} receipt does not clear an explicit feature choice made after reopening the editor`, async t => {
    const f = fixture(t, 'existing', false, undefined, mode);
    await f.send(); f.remount(); f.selectMode(mode);
    await f.finish('accepted');
    assert.equal(f.draft.workMode, mode); assert.equal(f.hasChip(), true);
    assert.equal(f.draft.text, f.captured.text);
  });

  test(`queuing after an unknown ${mode} send reconciles it before capturing a fresh Chat follow-up`, async t => {
    const f = fixture(t, 'existing', false, undefined, mode);
    await f.send(); await f.finish('unknown'); assertConsumed(f);
    const first = structuredClone(f.calls[0].body);
    f.beginReply(); f.edit({ text: 'A separate follow-up for the running reply.' });
    f.retry(); await f.send();
    assert.equal(f.calls[1].path, '/api/assistant/submit'); assert.deepEqual(f.calls[1].body, first);
    assert.equal(f.submitted[1].workMode, mode, 'uncertain delivery is reconciled without changing the original request');
    await f.finish('accepted'); assertConsumed(f);
    assert.equal(f.draft.text, 'A separate follow-up for the running reply.');
    f.retry(); await f.send();
    assert.equal(f.calls[2].path, '/api/assistant/queue');
    assert.equal(f.submitted[2].workMode ?? 'chat', 'chat', 'the consumed feature cannot carry into a new queue capture');
    await f.finish('accepted'); assertConsumed(f);
  });

  test(`approving an earlier plan preserves a newly selected ${mode} feature`, async t => {
    const f = fixture(t, 'existing', false, savedPlan());
    f.edit({ text: '' });
    void nodes(f.render()).find(node => node.type?.name === 'PlanReviewDecision').props.review.approve();
    await settle(); f.selectMode(mode); await f.finish('accepted');
    assert.equal(f.calls[0].path, '/api/assistant/plan/approve');
    assert.equal(f.draft.workMode, mode); assert.equal(f.hasChip(), true); assert.equal(f.draft.text, '');
  });

  test(`a normal message after an accepted ${mode} send is captured as Chat`, async t => {
    const f = fixture(t, 'existing', false, undefined, mode);
    await f.send(); await f.finish('accepted'); assertConsumed(f);
    f.edit({ text: 'A new ordinary message.' }); f.retry(); await f.send();
    assert.notEqual(f.calls[1].body.requestId, f.calls[0].body.requestId);
    assert.equal(f.submitted[1].workMode ?? 'chat', 'chat'); assert.equal(f.submitted[1].text, 'A new ordinary message.');
    await f.finish('accepted'); assertConsumed(f); assert.equal(f.draft.text, '');
  });
}

for (const kind of ['new', 'existing', 'queue'] as const) {
  test(`an unsaved ${kind} draft blocks fresh dispatch immediately and can recover`, async t => {
    const f = fixture(t, kind, false, undefined, 'chat');
    f.draftStorageError(true);
    const label = kind === 'queue' ? 'Queue message' : 'Send message';
    const button = nodes(f.render()).find(node => node.props['aria-label'] === label);
    assert.ok(button?.props.disabled);
    await button.props.onClick();
    await settle();
    assert.equal(f.calls.length, 0);
    assert.equal(f.submitted.length, 0);
    assert.equal(f.draft.text, f.captured.text);
    f.draftStorageError(false);
    await f.send();
    assert.equal(f.submitted.length, 1);
    await f.finish('accepted');
  });
}

for (const kind of ['existing', 'queue', 'steer'] as const) {
  test(`a retained ${kind} receipt stays reachable while newer writing is unsaved`, async t => {
    const f = fixture(t, kind === 'steer' ? 'queue' : kind, false, undefined, 'research');
    await f.send(kind === 'steer');
    await f.finish('unknown');
    const original = structuredClone(f.calls[0]);
    f.edit({ text: 'Newer unsaved writing.' });
    f.draftStorageError(true);
    if (kind === 'queue') f.endReply();
    if (kind === 'existing') f.beginReply();
    f.retry();
    await f.send(kind === 'steer');
    await f.finish('accepted');
    assert.deepEqual(f.calls[1], original);
    assert.equal(f.draft.text, 'Newer unsaved writing.');
  });
}

test('a storage-full Send consumes the feature locally while preserving writing and avoiding an unsafe submission', async t => {
  const f = fixture(t, 'existing', false, undefined, 'research');
  f.fillStorage(); await f.send(); assertConsumed(f);
  assert.equal(f.draft.text, f.captured.text); assert.deepEqual(f.draft.attachments, f.captured.attachments);
  assert.equal(f.calls.length, 0); assert.equal(f.submitted.length, 0);
  assert.ok(nodes(f.render()).some(node => typeof node.props?.children === 'string' && node.props.children.includes('Free browser storage before sending')));
});

for(const kind of ['existing','queue','new'] as const)test(`an acknowledged Idea ${kind} submission clears only its consumed binding`,async t=>{
 const f=fixture(t,kind,false,undefined,'chat'),idea={pursuitId:crypto.randomUUID(),entryId:crypto.randomUUID()};
 f.edit({idea,text:'Exact reviewed pursuit question'});await f.send();
 assert.deepEqual(f.submitted[0].idea,idea);await f.finish('accepted');
 assert.equal(f.draft.idea,undefined);assert.equal(f.draft.text,'');
 for(const draft of f.savedDrafts.values())if(!draft.text)assert.equal(draft.idea,undefined);
});
test('an uncertain Idea submission and newer writing retain their original pursuit binding',async t=>{
 const f=fixture(t,'existing',false,undefined,'chat'),idea={pursuitId:crypto.randomUUID(),entryId:crypto.randomUUID()};
 f.edit({idea});await f.send();await f.finish('unknown');assert.deepEqual(f.draft.idea,idea);
 f.retry();f.edit({text:'Newer follow-up still being written'});await f.send();await f.finish('accepted');
 assert.equal(f.draft.text,'Newer follow-up still being written');assert.deepEqual(f.draft.idea,idea);
});

for (const retire of [true, false]) {
  test(`new conversation keeps the copied writing when ${retire ? 'the editor closes' : 'the same connection returns'} before submit`, async t => {
    const f = fixture(t, 'new');
    f.interruptCreation(retire);
    await f.send();
    assert.equal(f.savedDrafts.get('draft:device:conversation')?.text, f.captured.text);
    assert.equal(f.draft.text, f.captured.text);
    assert.equal(f.submitted.length, 0);
    assert.equal(f.storage.has('e3:start-chat:device'), false);
    assert.equal(f.storage.has('e3:submit:draft:device:conversation'), false);
  });
}
