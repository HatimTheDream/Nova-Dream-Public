import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { registerDirectChatOwner } from '../apps/client/src/direct-agent-chat';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { emptyDraft, type Snapshot } from '../packages/domain/contracts';
import { registerRecordDraftNavigation } from '../apps/client/src/record-draft-navigation';
import { mayLeaveAssistantDraft, registerAssistantDraftNavigation } from '../apps/client/src/assistant-draft-navigation';

const fixtureKey = Symbol.for('nova.test.draft-navigation-hooks');
const reactUrl = pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
// Exercise the real journal and selection callbacks without starting pollers.
// Ref/state slots persist across renders, including edits made before a render.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react' && context.parentURL?.includes('/apps/client/src/')) return { url: 'nova-test:draft-navigation-react', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'nova-test:draft-navigation-react') return { format: 'module', shortCircuit: true, source: `
      export * from ${JSON.stringify(reactUrl)};
      export const useEffect = () => {};
      export const useLayoutEffect = effect => { globalThis[Symbol.for('nova.test.draft-navigation-hooks')].effects.push(effect); };
      export const useCallback = value => value;
      export const useMemo = read => read();
      export const useSyncExternalStore = (subscribe, read) => read();
      export const useState = initial => {
        const fixture = globalThis[Symbol.for('nova.test.draft-navigation-hooks')], index = fixture.index++;
        if (!(index in fixture.values)) fixture.values[index] = typeof initial === 'function' ? initial() : initial;
        return [fixture.values[index], value => { fixture.values[index] = typeof value === 'function' ? value(fixture.values[index]) : value; }];
      };
      export const useRef = value => useState(() => ({ current: value }))[0];
    ` };
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return next(url, context);
  },
});
const { useRetained, retainedWindowId } = await import('../apps/client/src/useWorkspace');
const { useAssistant } = await import('../apps/client/src/useAssistant');
const { Assistant } = await import('../apps/client/src/Assistant');
const { DeviceVoiceBar } = await import('../apps/client/src/DeviceVoiceBar');
hooks.deregister();

function fixture(t: any) {
  let full = false;
  const storage = new Map<string, string>();
  const snapshot = { epoch: 'epoch', deviceId: 'device', projects: [], drafts: [] } as unknown as Snapshot;
  const original = [fixtureKey, 'window', 'localStorage', 'matchMedia', 'requestAnimationFrame'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { if (full) throw Error('Storage full'); storage.set(key, value); }, removeItem: (key: string) => storage.delete(key) } });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { visualViewport: null } });
  Object.defineProperty(globalThis, 'matchMedia', { configurable: true, value: () => ({ matches: true }) });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, value: (callback: () => void) => { callback(); return 1; } });
  t.after(() => { for (const [key, descriptor] of original) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } });
  function renderer<T>(run: () => T) {
    const state = { index: 0, values: [] as unknown[], effects: [] as (() => (() => void) | void)[] };
    return Object.assign(() => { state.index = 0; Object.defineProperty(globalThis, fixtureKey, { configurable: true, value: state }); return run(); }, { commitLayoutEffects: () => { const cleanups = state.effects.splice(0).map(effect => effect()); return () => { for (const cleanup of cleanups) cleanup?.(); }; } });
  }
  const id = 'draft:device:original';
  const renderJournal = renderer(() => useRetained('draft', id, emptyDraft, undefined, snapshot, async () => {}));
  const renderAssistant = renderer(() => useAssistant(snapshot));
  storage.set('e3:conversation:device', JSON.stringify('original'));
  return { storage, snapshot, renderJournal, renderAssistant, full: (value: boolean) => { full = value; }, journalKey: `e3:journal:device:${id}:${retainedWindowId}`, renderer, id };
}

test('a fresh failed draft write blocks conversation, new-draft and space switches before rerender', async t => {
  const f = fixture(t), journal = f.renderJournal(), controller = f.renderAssistant();
  const unregister = registerAssistantDraftNavigation(journal.retainForNavigation); t.after(unregister);
  const attachment = { id: 'file', name: 'Kept.txt', size: 5, sha256: 'a'.repeat(64), mime: 'text/plain' };
  journal.change(value => ({ ...value, text: 'Previously retained text' }));
  f.full(true);
  journal.change(value => ({ ...value, text: 'The latest unsent writing', attachments: [attachment] }));
  assert.equal(journal.storageError, false, 'the callback must check the journal ref rather than a stale render flag');
  assert.equal(controller.select('other'), false);
  assert.equal(controller.select(null), false);
  assert.equal(controller.switchSpace('work'), false);
  assert.equal(mayLeaveAssistantDraft(), false, 'module departure shares the same fresh retention check');
  await assert.rejects(controller.remove({ id: 'original' } as Parameters<typeof controller.remove>[0]), /Keep the current draft/);
  assert.equal(f.storage.has('e3:conversation-remove:epoch:original'), false, 'removal cannot be captured or sent before retaining the current editor');
  assert.equal(f.renderAssistant().selectedId, 'original');
  assert.equal(f.storage.get('e3:conversation:device'), JSON.stringify('original'));
  assert.equal(f.storage.has('e3:assistant-space:epoch:device'), false);
  assert.equal(f.renderJournal().value.text, 'The latest unsent writing');
  assert.deepEqual(f.renderJournal().value.attachments, [attachment]);

  f.full(false);
  assert.equal(controller.select('other'), true, 'freeing storage makes the original navigation usable again');
  const remount = f.renderer(() => useRetained('draft', f.id, emptyDraft, undefined, f.snapshot, async () => {}));
  assert.equal(remount().value.text, 'The latest unsent writing');
  assert.deepEqual(remount().value.attachments, [attachment]);
  assert.equal(JSON.parse(f.storage.get(f.journalKey)!).dirty, true, 'retention does not falsely acknowledge a host save');
});

test('host acknowledgement releases navigation when local storage fills during the save', async t => {
  const f = fixture(t), journal = f.renderJournal();
  let resolve!: (response: Response) => void, command: any;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => { command = JSON.parse(String(init.body)); return new Promise<Response>(done => { resolve = done; }); });
  journal.change(value => ({ ...value, text: 'Saved by the host' }));
  const saving = journal.flush();
  assert.ok(command);
  f.full(true);
  resolve(new Response(JSON.stringify({ id: f.id, revision: 1, value: command.payload })));
  await saving;
  assert.equal(f.renderJournal().storageError, true);
  assert.equal(f.renderJournal().dirty, false);
  assert.equal(journal.retainForNavigation(), true, 'already acknowledged writing does not trap the owner');
});

test('an old editor cleanup cannot unregister its replacement draft guard', () => {
  const old = registerAssistantDraftNavigation(() => true);
  const current = registerAssistantDraftNavigation(() => false);
  old();
  assert.equal(mayLeaveAssistantDraft(), false);
  current();
  assert.equal(mayLeaveAssistantDraft(), true);
});

test('the actual Editor registers draft protection for row and New Chat controls and releases it on unmount', t => {
  const f = fixture(t), controller = f.renderAssistant();
  const time = '2026-09-20T12:00:00Z';
  const conversation = { id: 'original', nativeId: 'native', nativeKey: 'key', connectionGeneration: 'generation', revision: 1, title: 'Original', state: 'ready', projectId: null, archived: false, model: null, thinking: null, createdAt: time, updatedAt: time };
  const props = { appIcon: 'red', snapshot: { ...f.snapshot, records: {}, drafts: [{ id: f.id, deviceId: 'device', revision: 1, value: { ...emptyDraft, conversationId: 'original', text: 'Original draft' }, updatedAt: time }] },
    controller: { ...controller, conversation, conversations: [conversation, { ...conversation, id: 'other', title: 'Other chat' }], connection: { state: 'ready', generation: 'generation', methods: [], grantedScopes: ['operator.write'] }, statusRead: 'ready' },
    voice: { subscribe: () => () => {}, getSnapshot: () => ({ phase: 'idle', turns: [] }) }, contentActions: {}, refreshWorkspace: async () => {}, openSettings() {}, newProject() {}, editProject() {},
  } as unknown as Parameters<typeof Assistant>[0];
  const outer = f.renderer(() => Assistant(props))();
  const branch = f.renderer(() => (outer.type as any)(outer.props))();
  const renderEditor = f.renderer(() => (branch.type as any)(branch.props));
  const tree = renderEditor();
  const unmount = renderEditor.commitLayoutEffects(); t.after(unmount);
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const controls = nodes(tree);
  f.full(true);
  controls.find(node => node.type === 'textarea').props.onChange({ target: { value: 'Writing that must survive navigation' } });
  controls.find(node => node.type?.name === 'ConversationRow' && node.props.conversation.id === 'other').props.open();
  assert.equal(f.renderAssistant().selectedId, 'original');
  controls.find(node => node.type?.name === 'AssistantOrganizationRailFrame').props.onNewDraft();
  assert.equal(f.renderAssistant().selectedId, 'original');
  assert.equal(mayLeaveAssistantDraft(), false, 'the mounted Editor also protects module departure');
  f.full(false);
  controls.find(node => node.type?.name === 'ConversationRow' && node.props.conversation.id === 'other').props.open();
  assert.equal(f.renderAssistant().selectedId, 'other');
  assert.equal(JSON.parse(f.storage.get(f.journalKey)!).value.text, 'Writing that must survive navigation');
  unmount();
  f.full(true);
  assert.equal(mayLeaveAssistantDraft(), true, 'unmount removes the old editor callback');
});


test('actual Editor source preview, History and Back keep the original conversation draft and mounted tab contents', t => {
  const f = fixture(t), controller = f.renderAssistant(), time = '2026-10-19T12:00:00Z';
  const attachment = { id: 'original-file', name: 'Keep The Original Name.txt', size: 12, sha256: 'a'.repeat(64), mime: 'text/plain' };
  const conversation = { id: 'original', nativeId: 'native', nativeKey: 'key', connectionGeneration: 'generation', revision: 1, title: 'Original', state: 'ready', projectId: null, archived: false, model: null, thinking: null, createdAt: time, updatedAt: time };
  const operation = { id: 'original-reply', conversationId: 'original', state: 'completed', createdAt: time, updatedAt: time, input: 'Original sent input', text: 'Saved result', context: { attachments: [attachment], project: null } };
  let calls = 0; t.mock.method(globalThis, 'fetch', async () => { calls++; throw Error('Inspection must not dispatch'); });
  const props = { appIcon: 'red', snapshot: { ...f.snapshot, records: {}, drafts: [{ id: f.id, deviceId: 'device', revision: 1, value: { ...emptyDraft, conversationId: 'original', text: 'Original draft', attachments: [attachment] }, updatedAt: time }] },
    controller: { ...controller, conversation, conversations: [conversation], operations: [operation], connection: { state: 'ready', generation: 'generation', methods: [], grantedScopes: ['operator.write'] }, statusRead: 'ready' },
    voice: { subscribe: () => () => {}, getSnapshot: () => ({ phase: 'idle', turns: [] }) }, contentActions: {}, refreshWorkspace: async () => {}, openSettings() {}, newProject() {}, editProject() {},
  } as unknown as Parameters<typeof Assistant>[0];
  const outer = f.renderer(() => Assistant(props))();
  const renderBranch = f.renderer(() => (outer.type as any)(outer.props)); let branch = renderBranch();
  const renderEditor = f.renderer(() => (branch.type as any)(branch.props));
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const render = () => { branch = renderBranch(); return nodes(renderEditor()); };
  let controls = render();
  controls.find(node => node.type === 'textarea').props.onChange({ target: { value: 'Newer unsent writing' } });
  controls = render();
  controls.find(node => node.type?.name === 'ConversationHeaderTools').props.sources();
  controls = render();
  let panel = controls.find(node => node.type?.name === 'AssistantSidePanel');
  assert.equal(panel.props.visible, true); assert.equal(panel.props.active, 'sources:next');
  controls.find(node => node.type?.name === 'ConversationSources').props.openFile(attachment);
  controls = render(); panel = controls.find(node => node.type?.name === 'AssistantSidePanel');
  assert.equal(panel.props.active, `file:${attachment.id}:${attachment.sha256}`);
  assert.ok(controls.some(node => node.type?.name === 'ConversationSources'), 'source contents stay mounted behind the exact file preview');
  assert.equal(panel.props.tabs.find((tab: any) => tab.id === panel.props.active).view.returnTabId, 'sources:next');
  controls.find(node => node.type === 'button' && node.props.className === 'text-button workspace-file-return').props.onClick(); controls = render();
  assert.equal(controls.find(node => node.type?.name === 'AssistantSidePanel').props.active, 'sources:next');
  controls.find(node => node.type?.name === 'ConversationHeaderTools').props.runs();
  controls = render(); panel = controls.find(node => node.type?.name === 'AssistantSidePanel');
  assert.equal(panel.props.active, 'history');
  const keptTabs = panel.props.tabs;
  panel.props.close(); controls = render(); panel = controls.find(node => node.type?.name === 'AssistantSidePanel');
  assert.equal(panel.props.visible, false); assert.equal(panel.props.tabs, keptTabs);
  assert.ok(controls.some(node => node.type?.name === 'AssistantRunHistory'), 'Back hides rather than unmounts History');
  assert.equal(controls.find(node => node.type === 'textarea').props.value, 'Newer unsent writing');
  assert.deepEqual(branch.props.journal.value.attachments, [attachment]);
  assert.equal(f.renderAssistant().selectedId, 'original');
  assert.equal(JSON.parse(f.storage.get(f.journalKey)!).value.text, 'Newer unsent writing');
  assert.equal(calls, 0); assert.equal(operation.input, 'Original sent input');
});


// Inspect the exact bound lazy children; their real navigation callbacks are unchanged.
const isProjectManager=(n:any)=>n.type?.name==='PreparedModule'&&typeof n.props.openFile==='function'&&typeof n.props.close==='function'&&'draftId' in n.props&&Array.isArray(n.props.conversations);
const isConversationReader=(n:any)=>n.type?.name==='PreparedModule'&&!!n.props.target?.conversationId&&typeof n.props.change==='function'&&!!n.props.controller;
test('actual Projects panel refuses archived, pin, saved-version and conversation navigation while its writer cannot retain',t=>{
  const f=fixture(t),controller=f.renderAssistant(),time='2026-10-20T12:00:00Z';
  const conversation={id:'original',nativeId:'native',nativeKey:'key',connectionGeneration:'generation',revision:1,title:'Original',state:'ready',projectId:null,archived:false,model:null,thinking:null,createdAt:time,updatedAt:time};
  const archived={...conversation,id:'archived',nativeId:'native:archive',title:'Earlier Chat',archived:true};
  let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Navigation must not dispatch');});
  const props={appIcon:'red',snapshot:{...f.snapshot,records:{},drafts:[{id:f.id,deviceId:'device',revision:1,value:{...emptyDraft,conversationId:'original',text:'Original writing'},updatedAt:time}]},
    controller:{...controller,conversation,conversations:[conversation,archived],connection:{state:'ready',generation:'generation',methods:[],grantedScopes:['operator.write']},statusRead:'ready'},
    voice:{subscribe:()=>()=>{},getSnapshot:()=>({phase:'idle',turns:[]})},contentActions:{},refreshWorkspace:async()=>{},openSettings(){},newProject(){},editProject(){},
  } as unknown as Parameters<typeof Assistant>[0];
  const outer=f.renderer(()=>Assistant(props))(),renderBranch=f.renderer(()=>(outer.type as any)(outer.props));let branch=renderBranch();
  const renderEditor=f.renderer(()=>(branch.type as any)(branch.props));const nodes=(node:any):any[]=>Array.isArray(node)?node.flatMap(nodes):node?.props?[node,...nodes(node.props.children)]:[];
  const render=()=>{branch=renderBranch();return nodes(renderEditor());};let controls=render();
  controls.find(n=>n.type==='button'&&n.props.children==='Manage').props.onClick();controls=render();assert.ok(controls.some(isProjectManager));
  let allowed=false;const unregister=registerRecordDraftNavigation(()=>allowed);t.after(unregister);
  const tools=controls.find(n=>n.type?.name==='ConversationHeaderTools');tools.props.openVersion(archived);controls=render();assert.ok(controls.some(isProjectManager));assert.equal(controls.some(isConversationReader),false);
  tools.props.openPin({conversationId:archived.id,nativeId:archived.nativeId,messageId:'message',messageHash:'a'.repeat(64),role:'assistant'});controls=render();assert.ok(controls.some(isProjectManager));
  controls.find(n=>n.type?.name==='AssistantSidePanel').props.close();controls=render();assert.equal(controls.find(n=>n.type?.name==='AssistantSidePanel').props.visible,true);
  assert.equal(controller.select('other'),false);assert.equal(f.renderAssistant().selectedId,'original');assert.equal(calls,0);assert.equal(f.storage.has('e3:reading:device'),false);
  allowed=true;controls.find(n=>n.type?.name==='ConversationHeaderTools').props.openVersion(archived);controls=render();assert.ok(controls.some(isConversationReader));assert.equal(controls.some(isProjectManager),false);assert.equal(branch.props.journal.value.text,'Original writing');assert.equal(f.renderAssistant().selectedId,'original');assert.equal(calls,0);
});


test('actual Project preview returns to its exact Project and refuses losing a hidden writer', t => {
  const f=fixture(t),controller=f.renderAssistant(),time='2026-10-20T13:00:00Z',file={id:'original-file',name:'Source.txt',size:12,sha256:'a'.repeat(64)};
  const conversation={id:'original',nativeId:'native',nativeKey:'key',connectionGeneration:'generation',revision:1,title:'Original',state:'ready',projectId:null,archived:false,model:null,thinking:null,createdAt:time,updatedAt:time};
  let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Inspection must not dispatch');});
  const props={appIcon:'red',snapshot:{...f.snapshot,records:{},drafts:[{id:f.id,deviceId:'device',revision:1,value:{...emptyDraft,conversationId:'original',text:'Kept Writing'},updatedAt:time}]},controller:{...controller,conversation,conversations:[conversation],connection:{state:'ready',generation:'generation',methods:[],grantedScopes:['operator.write']},statusRead:'ready'},voice:{subscribe:()=>()=>{},getSnapshot:()=>({phase:'idle',turns:[]})},contentActions:{},refreshWorkspace:async()=>{},openSettings(){},newProject(){},editProject(){}} as unknown as Parameters<typeof Assistant>[0];
  const outer=f.renderer(()=>Assistant(props))(),renderBranch=f.renderer(()=>(outer.type as any)(outer.props));let branch=renderBranch();const renderEditor=f.renderer(()=>(branch.type as any)(branch.props));
  const nodes=(node:any):any[]=>Array.isArray(node)?node.flatMap(nodes):node?.props?[node,...nodes(node.props.children)]:[];
  const render=()=>{branch=renderBranch();return nodes(renderEditor());};let controls=render();
  controls.find(n=>n.type==='button'&&n.props.children==='Manage').props.onClick();controls=render();
  controls.find(isProjectManager).props.openFile(file,'origin-project');controls=render();
  let panel=controls.find(n=>n.type?.name==='AssistantSidePanel');const previewId=panel.props.active;
  assert.ok(controls.some(isProjectManager),'original manager stays mounted behind its preview');
  assert.equal(panel.props.tabs.find((tab:any)=>tab.id===previewId).view.returnProjectId,'origin-project');
  let allowed=false;const unregister=registerRecordDraftNavigation(()=>allowed);t.after(unregister);
  controls.find(n=>n.type==='button'&&n.props.className==='text-button workspace-file-return').props.onClick();controls=render();
  assert.equal(controls.find(n=>n.type?.name==='AssistantSidePanel').props.active,previewId,'a hidden writer still guards return');
  allowed=true;controls.find(n=>n.type==='button'&&n.props.className==='text-button workspace-file-return').props.onClick();controls=render();
  assert.deepEqual(controls.find(isProjectManager).props.request.target,{kind:'project',id:'origin-project',tab:'sources'});
  panel=controls.find(n=>n.type?.name==='AssistantSidePanel');panel.props.select(previewId);controls=render();panel=controls.find(n=>n.type?.name==='AssistantSidePanel');panel.props.closeTab('projects');controls=render();
  controls.find(n=>n.type==='button'&&n.props.className==='text-button workspace-file-return').props.onClick();controls=render();
  assert.equal(controls.find(n=>n.type?.name==='AssistantSidePanel').props.visible,false,'a deliberately closed origin returns to the conversation');
  assert.equal(branch.props.journal.value.text,'Kept Writing');assert.equal(f.renderAssistant().selectedId,'original');assert.equal(calls,0);
});


test('combined ordinary and direct selection honor all draft owners before committing the original return view', t => {
  const f=fixture(t);f.snapshot.epoch=randomUUID();const controller=f.renderAssistant();
  const allowed={assistant:true,record:true,direct:true};
  t.after(registerAssistantDraftNavigation(()=>allowed.assistant));t.after(registerRecordDraftNavigation(()=>allowed.record));t.after(registerDirectChatOwner(()=>allowed.direct));
  let accepted=0,calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('Selection cannot dispatch');});
  const viewKey=`e3:direct-chat-view:${f.snapshot.epoch}:device:${retainedWindowId}`;
  const view={write:{key:viewKey,before:null,after:'null'},accept(){accepted++;}};
  for(const owner of ['assistant','record','direct'] as const){
    allowed[owner]=false;const before=[...f.storage];
    assert.equal(controller.select(null),false,owner+' protects ordinary selection');
    assert.equal(controller.selectRetained(null,'chat',view),false,owner+' protects direct return selection');
    assert.equal(f.renderAssistant().selectedId,'original');assert.deepEqual([...f.storage],before);assert.equal(accepted,0);
    allowed[owner]=true;
  }
  assert.equal(controller.selectRetained(null,'chat',view),true);assert.equal(accepted,1);
  assert.equal(f.storage.get(viewKey),'null');assert.equal(f.storage.get('e3:conversation:device'),'null');
  assert.equal(f.renderAssistant().selectedId,null);assert.equal(calls,0);
});


test('setup reload seeds the exact original Work selection without adopting a newer shared pointer or dispatching', t => {
  const f = fixture(t); f.storage.set('e3:assistant-space:epoch:device', JSON.stringify('chat'));
  f.storage.set('e3:conversation:device:work', JSON.stringify('changed-pointer'));
  let calls = 0; t.mock.method(globalThis, 'fetch', async () => { calls++; throw Error('No setup auto-dispatch'); });
  const render = f.renderer(() => useAssistant(f.snapshot, false, { id: 'original-work', space: 'work' }));
  const controller = render(); assert.equal(controller.selectedId, 'original-work'); assert.equal(controller.space, 'work');
  assert.equal(calls, 0); assert.equal(f.storage.get('e3:conversation:device:work'), JSON.stringify('changed-pointer'));
});

test('a spoken reply handoff keeps one Send action and End preserves the typed draft', t => {
  const f = fixture(t), time = '2026-12-14T00:00:00Z';
  const conversation = { id: 'original', nativeId: 'native', nativeKey: 'key', connectionGeneration: 'generation', revision: 1, title: 'Original', state: 'ready', projectId: null, archived: false, model: null, thinking: null, createdAt: time, updatedAt: time };
  const props = {
    appIcon: 'red', snapshot: { ...f.snapshot, records: {} },
    controller: { ...f.renderAssistant(), conversation, conversations: [conversation], connection: { state: 'ready', generation: 'generation', methods: [], grantedScopes: ['operator.write'] }, statusRead: 'ready' },
    voice: { subscribe: () => () => {}, getSnapshot: () => ({ phase: 'idle', turns: [] }) },
    contentActions: {}, refreshWorkspace: async () => {}, openSettings() {}, newProject() {}, editProject() {},
  } as unknown as Parameters<typeof Assistant>[0];
  const outer = f.renderer(() => Assistant(props))();
  const renderBranch = f.renderer(() => (outer.type as any)(outer.props));
  let branch = renderBranch();
  branch.props.voiceHandoff.current = { conversationId: 'original', operationId: 'op', expires: Date.now() + 60000, listenAfter: true };
  const renderEditor = f.renderer(() => (branch.type as any)(branch.props));
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const render = () => {
    branch = renderBranch();
    const editor = nodes(renderEditor());
    const bar = editor.find(node => node.type === DeviceVoiceBar);
    return bar ? [...editor, ...nodes(f.renderer(() => DeviceVoiceBar(bar.props))())] : editor;
  };
  let view = render();
  const buttons = (label: string) => view.filter(node => {
    if (node.type !== 'button') return false;
    const children = [node.props.children].flat().filter(child => typeof child === 'string').join('');
    return (node.props['aria-label'] ?? children) === label;
  });
  const field = () => view.find(n => n.props.id === 'assistant-draft');
  assert.equal(buttons('Talk').length, 1);
  assert.equal(buttons('Dictate a message').length, 0);
  assert.equal(buttons('Device voice').length, 0);
  assert.equal(buttons('Send message').length, 1);
  assert.equal(buttons('Send message')[0].props.disabled, true);
  field().props.onChange({ target: { value: 'Keep this unsent draft' } });
  view = render();
  // This fixture defers effects, including recovery of the pending upload list.
  assert.ok(view.some(n => n.props.children === 'Preparing Files…'));
  assert.equal(buttons('Send message')[0].props.disabled, true, 'typing must not bypass file recovery');
  buttons('End')[0].props.onClick();
  view = render();
  assert.equal(buttons('Talk').length, 0);
  assert.equal(buttons('Dictate a message').length, 1);
  assert.equal(field().props.value, 'Keep this unsent draft');
});

test('actual Editor exposes the original Retry save after reload without a transient network error', async t => {
  const f = fixture(t), controller = f.renderAssistant(), time = '2026-10-21T00:00:00Z';
  const conversation = { id: 'original', nativeId: 'native', nativeKey: 'key', connectionGeneration: 'generation', revision: 1, title: 'Original', state: 'ready', projectId: null, archived: false, model: null, thinking: null, createdAt: time, updatedAt: time };
  const first = { ...emptyDraft, conversationId: 'original', text: 'Original proposal' };
  const pending = { kind: 'draft', entityId: f.id, requestId: randomUUID(), epoch: f.snapshot.epoch, expectedRevision: 1, payload: first };
  f.storage.set(f.journalKey, JSON.stringify({ value: { ...first, text: 'Newer kept writing' }, revision: 1, epoch: f.snapshot.epoch, dirty: true, pending }));
  const calls: { path: string; raw: string }[] = []; let resolve!: (response: Response) => void;
  t.mock.method(globalThis, 'fetch', async (path: any, init: RequestInit) => { calls.push({ path, raw: String(init.body) }); return new Promise<Response>(done => { resolve = done; }); });
  const props = { appIcon: 'red', snapshot: { ...f.snapshot, records: {}, drafts: [{ id: f.id, deviceId: 'device', revision: 1, value: first, updatedAt: time }] },
    controller: { ...controller, conversation, conversations: [conversation], connection: { state: 'ready', generation: 'generation', methods: [], grantedScopes: ['operator.write'] }, statusRead: 'ready' },
    voice: { subscribe: () => () => {}, getSnapshot: () => ({ phase: 'idle', turns: [] }) }, contentActions: {}, refreshWorkspace: async () => {}, openSettings() {}, newProject() {}, editProject() {},
  } as unknown as Parameters<typeof Assistant>[0];
  const outer = f.renderer(() => Assistant(props))(), renderBranch = f.renderer(() => (outer.type as any)(outer.props)); let branch = renderBranch();
  const renderEditor = f.renderer(() => (branch.type as any)(branch.props));
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const render = () => { branch = renderBranch(); return nodes(renderEditor()); };
  let controls = render(); assert.equal(branch.props.journal.networkError, false); assert.equal(calls.length, 0);
  const status = controls.find(n => n.props.className === 'composer-save-error'); assert.ok(status); assert.match(nodes(status).find(n => n.type === 'span').props.children, /save is unconfirmed/);
  const retry = controls.find(n => n.type === 'button' && n.props.children === 'Retry save'); assert.ok(retry); assert.equal(retry.props.disabled, false);
  retry.props.onClick(); controls = render(); assert.equal(calls.length, 1); assert.equal(calls[0].path, '/api/commands'); assert.equal(calls[0].raw, JSON.stringify(pending));
  assert.equal(controls.find(n => n.type === 'button' && n.props.children === 'Retry save')?.props.disabled ?? true, true);
  resolve(Response.json({ id: f.id, deviceId: 'device', revision: 2, value: first, updatedAt: time }));
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  controls = render(); assert.equal(calls.length, 1); assert.equal(branch.props.journal.pending, undefined); assert.equal(branch.props.journal.dirty, true);
  assert.equal(controls.find(n => n.type === 'textarea').props.value, 'Newer kept writing');
});
