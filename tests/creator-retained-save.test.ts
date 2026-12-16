import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { Entity, Snapshot } from '../packages/domain/contracts';
import type { AgentDesign, PersonalProfile, RecordValue } from '../packages/domain/workspace-records';
import { blankRecord } from '../packages/domain/workspace-records';
import { createMascotAppearance, defaultMascotAppearance } from '../packages/domain/mascot-appearance';
const key=Symbol.for('nova.test.creator-retained');
const react=pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
const hooks=registerHooks({
 resolve(specifier,context,next){return specifier==='react'&&context.parentURL?.includes('/apps/client/src/')?{url:'nova-test:creator-retained-react',shortCircuit:true}:next(specifier,context);},
 load(url,context,next){if(url==='nova-test:creator-retained-react')return{format:'module',shortCircuit:true,source:`export * from ${JSON.stringify(react)};
 export const useEffect=()=>{};export const useCallback=v=>v;
 export const useState=initial=>{const f=globalThis[Symbol.for('nova.test.creator-retained')],i=f.index++;if(!(i in f.values))f.values[i]=typeof initial==='function'?initial():initial;return[f.values[i],v=>{f.values[i]=typeof v==='function'?v(f.values[i]):v;}];};
 export const useRef=v=>useState(()=>({current:v}))[0];`};if(url.endsWith('.css'))return{format:'module',shortCircuit:true,source:''};return next(url,context);}
});
const {useRetained,retainedWindowId}=await import('../apps/client/src/useWorkspace');
const {RecordEditor}=await import('../apps/client/src/RecordEditor');
const {AgentAccessFields}=await import('../apps/client/src/RecordFields');
hooks.deregister();
const saved:PersonalProfile={name:'Saved Name',position:'Designer',about:'Saved biography',appearance:{...createMascotAppearance()}};
const changed={...createMascotAppearance({...defaultMascotAppearance,face:'adventurous'})};
function fixture(t:any){
 const storage=new Map<string,string>(),state={index:0,values:[] as any[]};
 const properties=[key,'localStorage','window'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)] as const);
 let full=false;Object.defineProperty(globalThis,key,{configurable:true,value:state});Object.defineProperty(globalThis,'window',{configurable:true,value:new EventTarget()});
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>{if(full)throw Error('full');storage.set(k,v);}}});
 t.after(()=>{for(const[k,d]of properties){if(d)Object.defineProperty(globalThis,k,d);else Reflect.deleteProperty(globalThis,k);}});
 const snapshot={epoch:'epoch',deviceId:'device',layout:{value:{timezone:'UTC'}}} as unknown as Snapshot;
 let entity={id:'profile:owner',revision:7,value:saved,updatedAt:'2026-10-15T00:00:00Z'} as Entity<RecordValue>;
 const render=()=>{state.index=0;return useRetained<RecordValue>('profile',entity.id,saved,entity,snapshot,async()=>{},{autoSave:false});};
 const journalKey=`e3:journal:device:${entity.id}:${retainedWindowId}`;
 return{state,storage,snapshot,journalKey,render,full:(v:boolean)=>{full=v;},entity:()=>entity,update:(next:Entity<RecordValue>)=>{entity=next;},remount:()=>{state.values=[];return render();}};
}
function nodes(node:any):any[]{return Array.isArray(node)?node.flatMap(nodes):node?.props?[node,...nodes(node.props.children)]:[];}
for (const existing of [false, true]) test(`all app access stays in the ${existing ? 'edited' : 'new'} agent draft until an explicit save`, async t => {
  const f = fixture(t), id = 'agent:designer', calls: any[] = [];
  const access: AgentDesign['access'] = existing ? { tasks: 'edit', calendar: 'read', browser: 'edit', computer: 'read' } : {};
  const original = { ...blankRecord('agent', 'UTC') as AgentDesign, name: 'Ivy', position: 'Designer', access };
  const entity = existing ? { id, revision: 7, value: original, deviceId: 'device', updatedAt: '2026-10-19T00:00:00Z' } : undefined;
  f.storage.set(`e3:agent-creator-step:device:${id}:${retainedWindowId}`, JSON.stringify('work'));
  t.mock.method(globalThis, 'fetch', async (_url: any, init: RequestInit) => {
    const command = JSON.parse(String(init.body)); calls.push(command);
    return Response.json({ id, revision: existing ? 8 : 1, value: command.payload });
  });
  function render() {
    f.state.index = 0;
    return RecordEditor({ kind: 'agent', id, entity, snapshot: f.snapshot, refresh: async () => {}, editTask() {} });
  }
  const fields = () => nodes(render()).find(n => n.type === AgentAccessFields).props;
  const panel = () => nodes(AgentAccessFields(fields()));
  const selector = (module: string) => panel().find(n => n.props['aria-label'] === `${module} capability`);
  assert.deepEqual(fields().value, access);
  const disclosure = panel().find(n => n.type === 'details');
  assert.ok(disclosure && !disclosure.props.open);
  const additions = nodes(disclosure).find(n => n.type === 'p').props.children.join('');
  assert.match(additions, /Home, Settings/);
  assert.doesNotMatch(additions, /Computer|Browser/);
  assert.equal(additions.includes('Tasks'), !existing);
  const apply = nodes(disclosure).find(n => n.type === 'button');
  assert.equal(apply.props.type, 'button');
  assert.equal(calls.length, 0);
  const review = { open: false, querySelector: () => ({ focus() {} }) };
  const selectAll = () => apply.props.onClick({ currentTarget: { closest: () => review } });
  selectAll();
  assert.deepEqual(fields().value, access, 'A closed review cannot add permissions');
  review.open = true;
  selectAll();
  assert.equal(review.open, false);
  const staged = { ...access, tasks: 'edit', calendar: 'edit', inbox: 'edit', contacts: 'edit', content: 'edit',
    projects: 'edit', profile: 'edit', home: 'edit', settings: 'edit' };
  assert.deepEqual(fields().value, staged);
  assert.equal(selector('browser').props.value, existing ? 'edit' : 'none');
  assert.equal(selector('computer').props.value, existing ? 'read' : 'none');
  assert.equal(panel().some(n => n.type === 'button'), false);
  selector('home').props.onChange({ target: { value: 'read' } });
  selector('inbox').props.onChange({ target: { value: 'none' } });
  if (!existing) {
    const identity = nodes(render()).find(n => n.type?.name === 'RecordFields').props;
    identity.change({ ...identity.value, name: 'Ivy', position: 'Designer' });
  }
  assert.equal(calls.length, 0);
  nodes(render()).find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].expectedRevision, existing ? 7 : 0);
  const { inbox, ...kept } = staged;
  assert.deepEqual(calls[0].payload.access, { ...kept, home: 'read' });
});
test('scoped flush saves only appearance and keeps unrelated edits across ack, reload and the next full save',async t=>{
 const f=fixture(t),calls:any[]=[];
 t.mock.method(globalThis,'fetch',async(_url:any,init:RequestInit)=>{const c=JSON.parse(String(init.body));calls.push(c);return Response.json({...f.entity(),revision:7+calls.length,value:c.payload});});
 f.render().change({...saved,name:'Unsent Name',about:'Unsent biography',appearance:changed});
 const result=await f.render().flush({...saved,appearance:changed});assert.ok(result);
 assert.deepEqual(calls[0].payload,{...saved,appearance:changed});assert.equal(calls[0].expectedRevision,7);
 assert.equal(f.render().revision,8);assert.equal(f.render().dirty,true);assert.equal((f.render().value as PersonalProfile).name,'Unsent Name');
 f.update(result);const restored=f.remount();assert.equal((restored.value as PersonalProfile).about,'Unsent biography');assert.equal(restored.dirty,true);
 await restored.flush();assert.equal(calls[1].expectedRevision,8);assert.equal(calls[1].payload.name,'Unsent Name');assert.deepEqual(calls[1].payload.appearance,changed);assert.equal(f.render().dirty,false);
});
test('lost scoped-save response retains the exact receipt and never substitutes newer fields on retry',async t=>{
 const f=fixture(t),calls:any[]=[];let fail=true;
 t.mock.method(globalThis,'fetch',async(_url:any,init:RequestInit)=>{const c=JSON.parse(String(init.body));calls.push(c);if(fail)throw Error('lost response');return Response.json({...f.entity(),revision:8,value:c.payload});});
 f.render().change({...saved,name:'Keep this draft',appearance:changed});await f.render().flush({...saved,appearance:changed});
 assert.ok(f.render().pending);assert.equal(f.render().networkError,true);
 fail=false;const restored=f.remount();await restored.flush({...saved,name:'Must not replace pending',appearance:null});
 assert.deepEqual(calls[1],calls[0]);assert.equal(f.render().pending,undefined);assert.equal(f.render().dirty,true);assert.equal((f.render().value as PersonalProfile).name,'Keep this draft');
});
test('storage failure and revision conflict block scoped writes without losing the kept draft',async t=>{
 const f=fixture(t);let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({code:'revision_conflict',message:'Changed',current:{...f.entity(),revision:9}},{status:409});});
 f.render().change({...saved,name:'Keep me',appearance:changed});f.full(true);await f.render().flush({...saved,appearance:changed});assert.equal(calls,0);assert.equal(f.render().storageError,true);
 f.full(false);await f.render().flush({...saved,appearance:changed});assert.equal(calls,1);assert.equal(f.render().conflict?.code,'revision_conflict');await f.render().flush({...saved,appearance:null});assert.equal(calls,1);assert.equal((f.render().value as PersonalProfile).name,'Keep me');
});
test('new character goes to the missing identity or to work setup without writing a record', async t => {
  const f = fixture(t), id = 'agent:new';
  const step = `e3:agent-creator-step:device:${id}:${retainedWindowId}`;
  f.storage.set(step, JSON.stringify('appearance'));
  const writes = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const render = () => {
    f.state.index = 0;
    return RecordEditor({ kind: 'agent', id, snapshot: f.snapshot, refresh: async () => {}, editTask() {} });
  };
  const fields = () => nodes(render()).find(node => node.type?.name === 'RecordFields').props;
  assert.equal(fields().appearanceControls.draftOnly, true);
  await fields().appearanceControls.onSaveLook(changed);
  assert.equal(fields().agentStep, 'identity');
  assert.deepEqual(fields().value.appearance, changed);
  fields().change({ ...fields().value, name: 'River', position: 'Independent designer' });
  nodes(render()).find(node => node.props.className === 'agent-look-link').props.onClick();
  assert.equal(fields().agentStep, 'appearance');
  f.full(true);
  await fields().appearanceControls.onSaveLook(changed);
  assert.equal(fields().agentStep, 'appearance', 'failed retention must not advance');
  f.full(false);
  await fields().appearanceControls.onSaveLook(changed);
  assert.equal(fields().agentStep, 'work');
  assert.equal(f.storage.get(step), JSON.stringify('work'));
  assert.equal(fields().value.position, 'Independent designer');
  assert.deepEqual(fields().value.appearance, changed);
  assert.equal(writes.mock.callCount(), 0);
});

test('a conflicting appearance save exposes the existing recovery controls and keeps other writing', async t => {
  const f = fixture(t), id = 'agent:review';
  f.storage.set(`e3:agent-creator-step:device:${id}:${retainedWindowId}`, JSON.stringify('appearance'));
  const value = { ...blankRecord('agent', 'UTC') as AgentDesign, name: 'River', position: 'Researcher', appearance: saved.appearance };
  const entity = { id, revision: 2, value, deviceId: 'device', updatedAt: '2026-10-15T00:00:00Z' };
  const render = () => {
    f.state.index = 0;
    return RecordEditor({ kind: 'agent', id, entity, snapshot: f.snapshot, refresh: async () => {}, editTask() {} });
  };
  const fields = () => nodes(render()).find(node => node.type?.name === 'RecordFields').props;
  const writes = t.mock.method(globalThis, 'fetch', async () => Response.json({
    code: 'revision_conflict', message: 'Changed elsewhere', current: { ...entity, revision: 3 },
  }, { status: 409 }));
  assert.equal(render().props['data-look-only'], true);
  fields().change({ ...value, name: 'Draft name', appearance: changed });
  await fields().appearanceControls.onSaveLook(changed);
  assert.equal(render().props['data-look-only'], undefined);
  assert.ok(nodes(render()).some(node => node.type?.name === 'Conflict'));
  assert.equal(fields().appearanceControls.saveDisabled, true);
  assert.equal(fields().value.name, 'Draft name');
  assert.deepEqual(fields().value.appearance, changed);
  assert.equal(writes.mock.callCount(), 1);
});

test('RecordEditor wires the actual saved preview, appearance-only Save/Cancel, and draft-only Use Look',async t=>{
 const f=fixture(t),calls:any[]=[];
 f.storage.set(f.journalKey,JSON.stringify({value:{...saved,name:'Kept unsaved name',appearance:changed},revision:7,epoch:'epoch',dirty:true}));
 t.mock.method(globalThis,'fetch',async(_url:any,init:RequestInit)=>{const c=JSON.parse(String(init.body));calls.push(c);return Response.json({...f.entity(),revision:8,value:c.payload});});
 const render=(entity:Entity<RecordValue>|undefined=f.entity())=>{f.state.index=0;return RecordEditor({kind:'profile',id:entity?.id??'profile:new',entity,snapshot:f.snapshot,refresh:async()=>{},editTask:()=>{}});};
 const controls=()=>nodes(render()).find(n=>n.type?.name==='RecordFields').props.appearanceControls;
 assert.deepEqual(controls().savedValue,saved.appearance);assert.equal(controls().saveLabel,'Save Look');await controls().onSaveLook(changed);assert.equal(calls[0].payload.name,'Saved Name');
 controls().onCancelLook();const fields=nodes(render()).find(n=>n.type?.name==='RecordFields');assert.equal(fields.props.value.name,'Kept unsaved name');assert.deepEqual(fields.props.value.appearance,changed);
 f.state.values=[];f.state.index=0;const newTree=RecordEditor({kind:'profile',id:'profile:new',snapshot:f.snapshot,refresh:async()=>{},editTask:()=>{}});
 const draft=nodes(newTree).find(n=>n.type?.name==='RecordFields').props.appearanceControls;assert.equal(draft.saveLabel,'Use Look');await draft.onSaveLook(changed);assert.equal(calls.length,1,'incomplete new identity must not be sent to host');
});

test('acknowledged appearance remains the saved base while snapshot refresh is delayed, then newer host and epoch win',async t=>{
 const f=fixture(t),calls:any[]=[],second=createMascotAppearance({...defaultMascotAppearance,face:'confident'}),remote=createMascotAppearance({...defaultMascotAppearance,face:'calm'});
 f.storage.set(f.journalKey,JSON.stringify({value:{...saved,name:'Kept unsaved name',appearance:changed},revision:7,epoch:'epoch',dirty:true}));
 t.mock.method(globalThis,'fetch',async(_url:any,init:RequestInit)=>{const c=JSON.parse(String(init.body));calls.push(c);return Response.json({...f.entity(),revision:7+calls.length,value:c.payload});});
 const render=()=>{f.state.index=0;return RecordEditor({kind:'profile',id:f.entity().id,entity:f.entity(),snapshot:f.snapshot,refresh:async()=>{},editTask:()=>{}});};
 const fields=()=>nodes(render()).find(n=>n.type?.name==='RecordFields').props,controls=()=>fields().appearanceControls;
 await controls().onSaveLook(changed);assert.equal(f.entity().revision,7,'refresh deliberately leaves the snapshot behind');assert.deepEqual(controls().savedValue,changed);
 fields().change({...fields().value,appearance:second});controls().onCancelLook();assert.deepEqual(fields().value.appearance,changed);assert.equal(fields().value.name,'Kept unsaved name');
 await controls().onSaveLook(second);assert.equal(calls.length,2);assert.equal(calls[1].expectedRevision,8);assert.equal(calls[1].payload.name,'Saved Name');assert.deepEqual(controls().savedValue,second);
 f.update({...f.entity(),revision:10,value:{...saved,name:'New host name',appearance:remote}});assert.deepEqual(controls().savedValue,remote);controls().onCancelLook();assert.deepEqual(fields().value.appearance,remote);assert.equal(fields().value.name,'Kept unsaved name');
 f.snapshot.epoch='recovered-epoch';f.update({...f.entity(),revision:1,value:saved});assert.deepEqual(controls().savedValue,saved.appearance,'the earlier epoch acknowledgement cannot become a recovered-host base');
});

test('reconciling a lost appearance-only acknowledgement through Save Changes updates Saved without discarding other writing',async t=>{
 const f=fixture(t),calls:any[]=[];let lost=true,closed=0;
 f.storage.set(f.journalKey,JSON.stringify({value:{...saved,name:'Kept unsaved name',appearance:changed},revision:7,epoch:'epoch',dirty:true}));
 t.mock.method(globalThis,'fetch',async(_url:any,init:RequestInit)=>{const c=JSON.parse(String(init.body));calls.push(c);if(lost)throw Error('lost acknowledgement');return Response.json({...f.entity(),revision:8,value:c.payload});});
 const render=()=>{f.state.index=0;return RecordEditor({kind:'profile',id:f.entity().id,entity:f.entity(),snapshot:f.snapshot,refresh:async()=>{},editTask:()=>{},onSaved:()=>{closed++;}});};
 const fields=()=>nodes(render()).find(n=>n.type?.name==='RecordFields').props;
 await fields().appearanceControls.onSaveLook(changed);lost=false;
 nodes(render()).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await new Promise(resolve=>setTimeout(resolve,0));
 assert.deepEqual(calls[1],calls[0],'reconciliation uses the original appearance receipt');assert.equal(closed,0);assert.deepEqual(fields().appearanceControls.savedValue,changed);
 fields().appearanceControls.onCancelLook();assert.deepEqual(fields().value.appearance,changed);assert.equal(fields().value.name,'Kept unsaved name');
});

test('opening an exact assignment attempt preserves plan writing and the original pending save', async t => {
 const f = fixture(t), id = 'assignment:kept-plan';
 const value = { ...blankRecord('assignment', 'UTC'), title: 'Saved plan', brief: 'Original saved brief' };
 const entity = { id, revision: 7, value, updatedAt: '2026-10-19T00:00:00Z' } as Entity<RecordValue>;
 const writing = { ...value, brief: 'Keep this unfinished brief' };
 const pending = { kind: 'assignment', entityId: id, requestId: 'original-save', epoch: 'epoch', expectedRevision: 7, payload: writing };
 const journalKey = `e3:journal:device:${id}:${retainedWindowId}`;
 const journal = JSON.stringify({ value: writing, revision: 7, epoch: 'epoch', dirty: true, pending });
 f.storage.set(journalKey, journal);
 let mutations = 0, cleared = 0;
 t.mock.method(globalThis, 'fetch', async () => { mutations++; throw Error('No request should run while opening a target'); });
 const render = (attemptId: string) => { f.state.index = 0; return RecordEditor({ kind: 'assignment', id, entity, snapshot: f.snapshot, refresh: async () => {}, editTask: () => {}, targetAttempt: { id: attemptId, epoch: 'epoch' }, clearTargetAttempt: () => { cleared++; } }); };
 for (const attemptId of ['older-attempt', 'another-attempt']) {
  const tree = render(attemptId), fields = nodes(tree).find(n => n.type?.name === 'RecordFields'), runs = nodes(tree).find(n => n.type?.name === 'AssignmentRuns');
  assert.equal(fields.props.value.brief, writing.brief);
  assert.deepEqual(runs.props.targetAttempt, { id: attemptId, epoch: 'epoch' });
  assert.equal(runs.props.dirty, true, 'a retained save continues to block a new start');
  assert.equal(runs.props.entity.id, id);
  assert.equal(f.storage.get(journalKey), journal);
 }
 f.state.values = [];
 const restored = render('another-attempt');
 assert.equal(nodes(restored).find(n => n.type?.name === 'RecordFields').props.value.brief, writing.brief);
 nodes(restored).find(n => n.type?.name === 'AssignmentRuns').props.clearTarget();
 assert.equal(cleared, 1);
 assert.equal(f.storage.get(journalKey), journal);
 assert.equal(mutations, 0);
});
