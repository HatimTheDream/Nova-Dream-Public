import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultLayout, type Entity, type Snapshot, type Task } from '../packages/domain/contracts';

const symbol = Symbol.for('nova.test.tasks-daily-history'), react = pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
const loader = registerHooks({
  resolve(specifier, context, next) {
    if (/\/apps\/client\/src\/(Tasks|useDailyOrder)\./.test(context.parentURL ?? '')) {
      if (specifier === 'react') return { url: 'nova-task-history:react', shortCircuit: true };
      if (specifier === './api') return { url: 'nova-task-history:api', shortCircuit: true };
      if (['./usePlanningClock', './useReorder', './useTaskCalendar', './useCalendarCompletion'].includes(specifier)) return { url: `nova-task-history:${specifier.slice(2)}`, shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    const fixture = `const f=()=>globalThis[Symbol.for('nova.test.tasks-daily-history')];`;
    if (url === 'nova-task-history:react') return { format: 'module', shortCircuit: true, source: `export * from ${JSON.stringify(react)};${fixture}export const useState=v=>f().state(v);export const useRef=v=>f().ref(v);export const useEffect=()=>{};` };
    if (url === 'nova-task-history:api') return { format: 'module', shortCircuit: true, source: `${fixture}export class ApiError extends Error{};export const readLocal=k=>f().storage.get(k);export const saveLocal=(k,v)=>{if(f().full)return false;f().storage.set(k,v);return true;};export const request=(path,value)=>f().request(path,value);` };
    if (url === 'nova-task-history:usePlanningClock') return { format: 'module', shortCircuit: true, source: `${fixture}export const usePlanningClock=()=>f().now;` };
    if (url === 'nova-task-history:useReorder') return { format: 'module', shortCircuit: true, source: `${fixture}export const useReorder=(ids,save,group)=>{f().groups.set(group,{ids,save});return {order:ids,suppressClick:{current:false},bind:()=>({}),move(){},announcement:''}};` };
    if (url === 'nova-task-history:useTaskCalendar') return { format: 'module', shortCircuit: true, source: `export const useTaskCalendar=()=>({rows:[],state:{sources:[],eventsLimited:false},error:''});` };
    if (url === 'nova-task-history:useCalendarCompletion') return { format: 'module', shortCircuit: true, source: `export const useCalendarCompletion=()=>({records:[],value:()=>({done:false}),error:'',busy:false});` };
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' };
    return next(url, context);
  },
});
const { Tasks } = await import('../apps/client/src/Tasks');
const { TaskTools } = await import('../apps/client/src/TaskTools');
const tools = (tree: any) => elements(tree).find(node => node.type === TaskTools)!;
const rowActions = (tree: any, close = () => {}) => elements(tree).find(node => node.props?.className === 'task-row-menu')!.props.children(close);
const chooseView = (tree: any, value: string) => tools(tree).props.filters.props.chooseView(value);
const searchField = (tree: any) => elements(tools(tree).props.search).find(node => node.type === 'input')!;
const previousSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: () => 'fixture-tab' } });
class Hooks {
  full = false;
  request: (path: string, value: unknown) => Promise<unknown> = async () => { throw Error('Unexpected request'); };
  groups = new Map<string, { ids: string[]; save(ids: string[]): boolean | Promise<boolean> }>();
  slots: any[] = []; index = 0; now = Date.parse('2026-10-19T16:00:00Z'); storage = new Map<string, unknown>();
  state(value: any) { const i = this.index++; if (!(i in this.slots)) this.slots[i] = typeof value === 'function' ? value() : value; return [this.slots[i], (next: any) => { this.slots[i] = typeof next === 'function' ? next(this.slots[i]) : next; }]; }
  ref(value: unknown) { return this.slots[this.index++] ??= { current: value }; }
  render(props: Parameters<typeof Tasks>[0]) { this.index = 0; (globalThis as any)[symbol] = this; return Tasks(props); }
}
function elements(node: any): any[] { return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(elements)]; }
const text = (node: any): string => typeof node === 'string' || typeof node === 'number' ? String(node) : !node || typeof node !== 'object' ? '' : [node.props?.children].flat(Infinity).map(text).join('');
function fixture() {
  const make = (id: string, planned: string, status: Task['status'] = 'open'): Entity<Task> => ({ id, revision: 1, deviceId: 'fixture', updatedAt: '2026-10-19T16:00:00Z', value: { title: id, notes: '', due: '', planned, status } });
  const tasks = [make('ordinary', '2026-10-17'), make('missed-daily', '2026-10-18', 'blocked'), make('current-daily', '2026-10-19'), make('unknown-occurrence', '2026-10-18')];
  const occurrences = tasks.slice(1).map(t => ({ taskId: t.id, routineId: `routine:${t.id}`, templateRevision: 1, date: t.value.planned, timezone: 'UTC', kind: 'task' as const }));
  const snapshot: Snapshot = {
    epoch: 'fixture', cursor: 0, deviceId: 'fixture', tasks, projects: [], routines: [], drafts: [],
    capabilities: { assistant: false, voice: false, reason: 'Isolated Tasks fixture' },
    layout: { id: 'layout:fixture', revision: 1, deviceId: 'fixture', updatedAt: '2026-10-19T16:00:00Z', value: { ...structuredClone(defaultLayout), timezone: 'UTC' } },
    taskState: { occurrences, presentation: { 'missed-daily': { recurrence: { cadence: 'daily', interval: 1 } }, 'current-daily': { recurrence: { cadence: 'daily', interval: 1 } } }, events: [], routineEvents: [], focus: [], orders: [], earnedXp: 0 },
  };
  const created:Partial<Task>[]=[], opened: Entity<Task>[] = [], changed: { task: Entity<Task>; status: Task['status'] }[] = [];
  const props = { snapshot, routineTarget: null, clearRoutineTarget() {}, openCalendar() {}, newTask(value:Partial<Task>) {created.push(value);}, editTask(task: Entity<Task>) { opened.push(task); }, changeStatus(task: Entity<Task>, status: Task['status']) { changed.push({ task, status }); }, async refresh() {}, actions: { busy: false, state: { queue: [] }, async run() { throw Error('Unexpected write'); } } } as unknown as Parameters<typeof Tasks>[0];
  return { hooks: new Hooks(), snapshot, props, opened, changed, created };
}

test('Tasks opens exact incomplete daily history, exposes original metadata, and never changes it merely by navigating', () => {
  const f = fixture(), before = structuredClone(f.snapshot), initial = f.hooks.render(f.props);
  assert.deepEqual(elements(initial).filter(n => n.props?.className === 'task-open').map(n => n.props.title), ['ordinary', 'unknown-occurrence', 'current-daily']);
  chooseView(initial, 'Daily History');
  const history = f.hooks.render(f.props), row = elements(history).find(n => n.props?.className === 'task-open')!;
  assert.equal(row.props.title, 'missed-daily'); row.props.onClick();
  assert.equal(f.opened[0], f.snapshot.tasks[1]); assert.equal(f.opened[0].value.status, 'blocked');
  const html = renderToStaticMarkup(history);
  assert.match(html, /Blocked/); assert.match(html, /dateTime="2026-10-18"/); assert.match(html, /Search daily history/);
  assert.match(html, /id="task-add-disclosure"[^>]*hidden/); // Mounted writing stays hidden until explicitly opened.
  assert.deepEqual(f.changed, []); assert.deepEqual(f.snapshot, before);
  const reloaded = new Hooks(); reloaded.storage = f.hooks.storage;
  assert.deepEqual(elements(reloaded.render(f.props)).filter(n => n.props?.className === 'task-open').map(n => n.props.title), ['missed-daily']);
});

test('history search stays scoped while global search can still retrieve the missed daily occurrence', () => {
  const f = fixture(); let tree = f.hooks.render(f.props);
  chooseView(tree, 'Daily History'); tree = f.hooks.render(f.props);
  searchField(tree).props.onChange({ target: { value: 'ordinary' } }); tree = f.hooks.render(f.props);
  assert.equal(elements(tree).filter(n => n.props?.className === 'task-open').length, 0);
  chooseView(tree, 'Today'); tree = f.hooks.render(f.props);
  assert.deepEqual(elements(tree).filter(n => n.props?.className === 'task-open').map(n => n.props.title), ['ordinary']);
  searchField(tree).props.onChange({ target: { value: 'missed-daily' } }); tree = f.hooks.render(f.props);
  assert.deepEqual(elements(tree).filter(n => n.props?.className === 'task-open').map(n => n.props.title), ['missed-daily']);
  assert.match(renderToStaticMarkup(tree), /Search Results · All Tasks/); assert.deepEqual(f.changed, []);
});

test('a completed-today row remains in its group and row position with a reversible checkbox', () => {
  const f = fixture(); let tree = f.hooks.render(f.props);
  const titles = () => elements(tree).filter(n => n.props?.className === 'task-open').map(n => n.props.title), before = titles();
  elements(tree).find(n => n.type === 'button' && n.props['aria-label'] === 'Complete ordinary')!.props.onClick();
  assert.deepEqual(f.changed, [{ task: f.snapshot.tasks[0], status: 'done' }]);
  f.snapshot.tasks[0].value.status = 'done'; f.snapshot.taskState!.presentation!.ordinary = { completedAt: '2026-10-19T16:00:00Z' };
  tree = f.hooks.render(f.props); assert.deepEqual(titles(), before);
  const checkbox = elements(tree).find(n => n.type === 'button' && n.props['aria-label'] === 'Reopen ordinary')!;
  assert.equal(checkbox.props['aria-pressed'], true); checkbox.props.onClick(); assert.equal(f.changed.at(-1)!.status, 'open');
  assert.match(renderToStaticMarkup(tree), /1 left · 1 done/);
});

test('skipping a routine remains distinct from completion and reopens the original occurrence', () => {
  const f = fixture(), task = f.snapshot.tasks[2];
  task.value.status = 'skipped';
  f.snapshot.taskState!.presentation![task.id].skippedAt = new Date(f.hooks.now).toISOString();
  const tree = f.hooks.render(f.props);
  const skip = elements(tree).find(n => n.type === 'button' && n.props['aria-label'] === 'Reopen skipped current-daily');
  assert.ok(skip);
  assert.equal(skip.props['aria-pressed'], undefined);
  const markup = renderToStaticMarkup(tree);
  assert.match(markup, />1 skipped</);
  assert.doesNotMatch(markup, /\d+ done/);
  skip.props.onClick();
  assert.deepEqual(f.changed, [{ task, status: 'open' }]);
});

test('Daily History reports all matching occurrences when its rendered page is limited', () => {
  const f = fixture(), state = f.snapshot.taskState!;
  for (let n = 0; n < 60; n++) {
    const id = `missed-extra-${n}`;
    f.snapshot.tasks.push({ ...f.snapshot.tasks[1], id, value: { ...f.snapshot.tasks[1].value, title: id } });
    state.occurrences.push({ ...state.occurrences[0], taskId: id });
    state.presentation![id] = { recurrence: { cadence: 'daily', interval: 1 } };
  }
  let tree = f.hooks.render(f.props);
  chooseView(tree, 'Daily History'); tree = f.hooks.render(f.props);
  assert.equal(elements(tree).filter(n => n.props?.className === 'task-open').length, 50);
  assert.match(renderToStaticMarkup(tree), /61 occurrences/);
  assert.equal(elements(tree).find(n => n.type === 'h2' && text(n) === 'Daily History')!.props.className, 'sr-only');
  elements(tree).find(n => n.type === 'button' && text(n) === 'Show 11 more · 11 remaining')!.props.onClick(); tree = f.hooks.render(f.props);
  assert.equal(elements(tree).filter(n => n.props?.className === 'task-open').length, 61);
  assert.match(renderToStaticMarkup(tree), /61 occurrences/);
});

test.after(() => { loader.deregister(); delete (globalThis as any)[symbol]; if (previousSession) Object.defineProperty(globalThis, 'sessionStorage', previousSession); else delete (globalThis as any).sessionStorage; });

test('the date opens Calendar once and follows the workspace day across midnight', () => {
  const f = fixture();
  let opened = 0;
  f.props.openCalendar = () => { opened++; };
  f.snapshot.layout.value.timezone = 'America/Los_Angeles';
  for (const [instant, day] of [['2026-10-19T06:59:59Z', '2026-10-18'], ['2026-10-19T07:00:00Z', '2026-10-19']]) {
    f.hooks.now = Date.parse(instant);
    const tree = f.hooks.render(f.props);
    const [button] = elements(tree).filter(n => n.props?.['aria-label'] === 'Open Calendar');
    const date = elements(button).find(n => n.type === 'time');
    assert.equal(date.props.dateTime, day);
    assert.equal(date.props.id, button.props['aria-describedby']);
    assert.equal(renderToStaticMarkup(tree).match(/aria-label="Open Calendar"/g)?.length, 1);
    button.props.onClick();
  }
  assert.equal(opened, 2);
  assert.deepEqual(f.changed, []);
});

test('a local daily routine keeps the exact date while a foreign occurrence still exposes its zone', () => {
  const f = fixture();
  const routine = () => elements(f.hooks.render(f.props)).find(n => n.props?.title === 'current-daily');
  const local = elements(routine()).find(n => n.type === 'time');
  assert.equal(local.props.dateTime, '2026-10-19');
  assert.equal(text(local), 'Today');
  f.snapshot.taskState!.occurrences[1].timezone = 'Europe/London';
  const details = renderToStaticMarkup(routine());
  assert.match(details, /Europe\/London/);
  assert.match(details, /dateTime="2026-10-19"/);
});

test('empty subtasks open from Actions and collapse back to it while saved progress stays inline', () => {
  const f = fixture();
  const row = () => elements(f.hooks.render(f.props)).find(n => n.props?.['data-reorder-item'] === 'ordinary');
  const control = (root: any) => elements(root).find(n => n.props?.['aria-label'] === 'Subtasks for ordinary');
  let focused = 0, closed = 0, revealed = 0;
  const menu = () => rowActions(row(), () => { closed++; });
  const event = { currentTarget: { closest: () => ({ querySelector: () => ({ focus() { focused++; } }) }) } };
  const actions = menu();
  const buttons = elements(actions).filter(n => n.type === 'button');
  assert.ok(buttons.length > 1 && buttons.every(n => n.props.role === 'menuitem'));
  actions.props.onFocus({ target: { scrollIntoView({block}: ScrollIntoViewOptions) { if (block === 'nearest') revealed++; } } });
  assert.equal(revealed, 1);
  actions.props.onClick({ target: { closest() { return null; } } });
  assert.equal(closed, 0);
  control(actions).props.onClick(event);
  actions.props.onClick({ target: { closest() { return control(actions); } } });
  assert.equal(closed, 1);
  const expanded = row(), toggle = control(expanded);
  assert.equal(toggle.props['aria-expanded'], true);
  assert.ok(elements(expanded).some(node => node.props?.id === toggle.props['aria-controls']));
  assert.equal(control(menu()), undefined);
  toggle.props.onClick(event);
  assert.equal(focused, 1);
  assert.equal(control(menu()).props['aria-expanded'], false);
  f.snapshot.tasks[0].value.checklist = ['One', 'Two'].map((text, i) => ({ id: crypto.randomUUID(), text, done: i === 0 }));
  assert.equal(control(menu()), undefined);
  assert.equal(text(control(row())), '1/2');
  assert.deepEqual(f.changed, []);
  assert.deepEqual(f.opened, []);
});

test('compact toolbar retains Add Child Task and Duplicate original row callbacks', () => {
 const f=fixture(),tree=f.hooks.render(f.props),before=structuredClone(f.snapshot);
 const buttons=elements(rowActions(tree)).filter(n=>n.type==='button');
 buttons.find(n=>text(n)==='Add Child Task')!.props.onClick();
 buttons.find(n=>text(n)==='Duplicate')!.props.onClick();
 assert.equal(f.created[0].parentTaskId,'ordinary');assert.equal(f.created[0].timezone,'UTC');
 assert.equal(f.created[1].title,'ordinary (copy)');assert.equal(f.created[1].status,'open');assert.equal(f.created[1].reminder,null);
 assert.deepEqual(f.snapshot,before);assert.deepEqual(f.changed,[]);
});

test('planning offers only changes, including clearing a saved time when moving to Anytime', () => {
  const f = fixture();
  const task = f.snapshot.tasks[0].value;
  searchField(f.hooks.render(f.props)).props.onChange({ target: { value: 'ordinary' } });
  const labels = () => {
    const row = elements(f.hooks.render(f.props)).find(n => n.props?.['data-reorder-item'] === 'ordinary');
    return elements(rowActions(row)).filter(n => n.type === 'button').map(text);
  };
  task.planned = '2026-10-19';
  assert.ok(!labels().includes('Plan Today'));
  assert.ok(labels().includes('Plan Tomorrow'));
  task.planned = '2026-10-20';
  assert.ok(labels().includes('Plan Today'));
  assert.ok(!labels().includes('Plan Tomorrow'));
  task.planned = '';
  task.bucket = 'anytime';
  assert.ok(!labels().includes('Move To Anytime'));
  task.plannedTime = '10:30';
  assert.ok(labels().includes('Move To Anytime'));
  assert.deepEqual(f.changed, []);
});

test('the first to-do cannot move into a routine and unconfirmed moves keep the exact order for retry', async () => {
  const f = fixture();
  const taskIds = ['current-daily', 'ordinary', 'unknown-occurrence'];
  f.snapshot.taskState!.orders = [{ date: '2026-10-19', timezone: 'UTC', revision: 7, taskIds }];
  const tree = f.hooks.render(f.props);
  const menu = (id: string) => {
    const row = elements(tree).find(n => n.props?.['data-reorder-item'] === id);
    return elements(rowActions(row)).filter(n => n.type === 'button').map(text);
  };
  assert.equal(menu('ordinary').includes('Move Earlier'), false);
  assert.equal(menu('ordinary').includes('Move Later'), true);
  assert.equal(menu('unknown-occurrence').includes('Move Later'), false);
  assert.equal(menu('current-daily').some(label => /Move (Earlier|Later)/.test(label)), false);
  const todos = f.hooks.groups.get('daily-tasks')!;
  assert.deepEqual(todos.ids, ['ordinary', 'unknown-occurrence']);
  assert.equal(await todos.save(['ordinary', 'ordinary']), false);
  assert.equal(await todos.save(['ordinary', 'current-daily']), false);
  assert.equal(f.hooks.storage.size, 0);
  // The fixture rejects the transport after the local copy is saved.
  assert.equal(await todos.save([...todos.ids].reverse()), false);
  const kept = [...f.hooks.storage.values()][0] as { command: { taskIds: string[]; expectedRevision: number } };
  assert.deepEqual(kept.command.taskIds, ['current-daily', 'unknown-occurrence', 'ordinary']);
  assert.equal(kept.command.expectedRevision, 7);
  assert.deepEqual(taskIds, ['current-daily', 'ordinary', 'unknown-occurrence']);
  const retry = f.hooks.render(f.props);
  assert.ok(elements(retry).some(n => n.type === 'button' && text(n) === 'Save Kept Order'));
  assert.equal(await f.hooks.groups.get('daily-tasks')!.save(todos.ids), false);
});

test('a page move preserves hidden and routine slots and never replays a previous workspace command', async () => {
  const f = fixture();
  const all = Array.from({ length: 52 }, (_, i) => 'task-' + i);
  for (const id of all) f.snapshot.tasks.push({ ...f.snapshot.tasks[0], id, value: { ...f.snapshot.tasks[0].value, title: id } });
  const taskIds = ['ordinary', 'current-daily', 'unknown-occurrence', ...all];
  f.snapshot.taskState!.orders = [{ date: '2026-10-19', timezone: 'UTC', revision: 2, taskIds }];
  f.hooks.render(f.props);
  const todos = f.hooks.groups.get('daily-tasks')!;
  // Routines have their own page and never consume a To-Do slot.
  assert.equal(todos.ids.length, 50);
  assert.deepEqual(f.hooks.groups.get('daily-routines')!.ids, ['current-daily']);
  const next = [...todos.ids].reverse();
  await todos.save(next);
  const kept = [...f.hooks.storage.values()][0] as { command: { taskIds: string[] } };
  assert.deepEqual(kept.command.taskIds, [next[0], 'current-daily', ...next.slice(1), ...taskIds.slice(51)]);
  assert.equal(new Set(kept.command.taskIds).size, taskIds.length);
  f.snapshot.epoch = 'replacement';
  const result = renderToStaticMarkup(f.hooks.render(f.props));
  assert.match(result, /previous workspace/);
  assert.doesNotMatch(result, /Save Kept Order|Review Kept Order/);
  assert.deepEqual(f.hooks.groups.get('daily-tasks')!.ids, todos.ids);
});

test('failed local storage offers no empty retry and an accepted order is never retried on refresh failure', async () => {
  const f = fixture();
  let submissions = 0;
  f.hooks.full = true;
  f.hooks.request = async path => { assert.equal(path, 'tasks/order'); submissions++; };
  f.props.refresh = async () => { throw Error('Refresh failed'); };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { removeItem(key: string) { f.hooks.storage.delete(key); } } });
  try {
    f.hooks.render(f.props);
    const save = () => f.hooks.groups.get('daily-tasks')!.save(['unknown-occurrence', 'ordinary']);
    assert.equal(await save(), false);
    const full = renderToStaticMarkup(f.hooks.render(f.props));
    assert.match(full, /Free browser storage/);
    assert.doesNotMatch(full, /Save Kept Order/);
    assert.equal(submissions, 0);
    f.hooks.full = false;
    assert.equal(await save(), true);
    const accepted = renderToStaticMarkup(f.hooks.render(f.props));
    assert.match(accepted, /Order saved/);
    assert.doesNotMatch(accepted, /Save Kept Order/);
    assert.equal(submissions, 1);
    assert.equal(f.hooks.storage.size, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete (globalThis as any).localStorage;
  }
});
