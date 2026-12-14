import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { browserQuote, readableBrowserLine } from '../apps/client/src/browser-snapshot';
import { randomUUID } from 'node:crypto';
import { browserInputSchema } from '../packages/domain/host-browser';
import { gitBranch, githubName } from '../packages/domain/work-repositories';
import { validBrowserUrl, validGitBranch, validGitHubName } from '../packages/domain/work-input';

const fixtureKey = Symbol.for('nova.test.work.input-hooks');
const reactUrl = pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
// Execute the real event handlers without timers, browser effects or a DOM.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react' && context.parentURL?.includes('/apps/client/src/')) return { url: 'nova-test:work-input-react', shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === 'nova-test:work-input-react') return { format: 'module', shortCircuit: true, source: `
      export * from ${JSON.stringify(reactUrl)};
      export const useEffect = () => {};
      export const useLayoutEffect = setup => globalThis[Symbol.for('nova.test.work.input-hooks')].layout?.(setup);
      export const useCallback = value => value;
      export const useMemo = read => read();
      export const useRef = value => ({ current: value });
      export const useState = initial => {
        const fixture = globalThis[Symbol.for('nova.test.work.input-hooks')], index = fixture.index++;
        if (!(index in fixture.values)) fixture.values[index] = typeof initial === 'function' ? initial() : initial;
        return [fixture.values[index], value => { fixture.values[index] = typeof value === 'function' ? value(fixture.values[index]) : value; }];
      };
    ` };
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return next(url, context);
  },
});
const { HostBrowserPanel } = await import('../apps/client/src/HostBrowserPanel');
const { GitHubRepositoryPicker } = await import('../apps/client/src/GitHubRepositoryPicker');
hooks.deregister();

test('lightweight editable field checks agree with their host contracts at boundaries', () => {
  for (const [url, accepted] of [
    ['http://localhost:4384', true], ['https://example.com', true],
    ['https://example.com/' + 'a'.repeat(3980), true], ['https://example.com/' + 'a'.repeat(3982), false],
    ['ftp://example.com', false], ['https://user:password@example.com', false],
    ['not an address', false], ['', false],
  ] as const) {
    assert.equal(validBrowserUrl(url), accepted, url);
    assert.equal(browserInputSchema.safeParse({ action: 'open', url }).success, accepted, url);
  }
  for (const value of ['main', 'feature/change', 'a'.repeat(200), 'a'.repeat(201), '', '-option', 'a..b', 'a b', 'a.lock', '.hidden', 'a//b', 'a@{b', 'a?b', 'a\\b']) {
    assert.equal(validGitBranch(value), gitBranch.safeParse(value).success, value);
  }
  for (const value of ['owner/repository', 'owner/repo-name', 'owner/' + 'a'.repeat(214), 'owner/' + 'a'.repeat(215), '', 'one', 'a/b/c', 'a/b c']) {
    assert.equal(validGitHubName(value), githubName.safeParse(value).success, value);
  }
});

function controls(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(controls);
  return node && typeof node === 'object' && node.props ? [node, ...controls(node.props.children)] : [];
}
function fixture(t: any, values: unknown[], reply?: (path: string, command?: any) => Response) {
  const state = { index: 0, values, layout: undefined as ((setup: () => () => void) => void) | undefined };
  const storage = new Map<string, string>(), requests: any[] = [], paths: string[] = [];
  for (const [key, value] of [[fixtureKey, state], ['localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) }]] as const) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  t.mock.method(globalThis, 'fetch', async (url: unknown, init: RequestInit) => {
    paths.push(String(url));
    if (init.body) requests.push(JSON.parse(String(init.body)));
    if (reply) return reply(String(url), init.body && requests.at(-1));
    return new Response(JSON.stringify({ code: 'client_update', message: 'Reload first.' }), { status: 409 });
  });
  return { state, storage, requests, paths };
}

test('page filtering preserves reference lines locally and distinguishes moved and unavailable tabs', t => {
  const epoch = randomUUID(), tab = { id: 'one', title: 'One', url: 'https://one.example/' };
  const page = { targetId: tab.id, id: randomUUID(), url: tab.url, at: Date.now(),
    text: '  - link "Detail" [ref=e1]\n  - button "Save" [ref=e2]\n- heading "Detail" [ref=e3]' };
  const state = { enabled: true, available: true, tabs: [{...tab}, {...tab, id:'two'}] };
  const f = fixture(t, [state, page, '', false, '', undefined, undefined]);
  function render() {
    f.state.index = 0;
    return controls(HostBrowserPanel({epoch}));
  }
  const reader = () => render().find(node => node.type === 'pre');
  const filter = (value: string) => render().find(node => node.props.type === 'search').props.onChange({target:{value}});
  const repeat = () => render().find(node => node.props.children === 'Observe again');
  assert.equal(render().filter(node => node.props['aria-current']).length, 1);
  assert.equal(reader().props.tabIndex, 0);
  assert.equal(reader().props.children, 'Link · Detail\nButton · Save\nDetail');
  filter('  DETAIL ');
  assert.equal(reader().props.children, 'Link · Detail\nDetail');
  render().find(n => n.props.children === 'References').props.onClick();
  assert.equal(reader().props.children, '  - link "Detail" [ref=e1]\n- heading "Detail" [ref=e3]');
  filter('e2');
  assert.equal(reader().props.children, '  - button "Save" [ref=e2]');
  filter('');
  assert.equal(reader().props.children, page.text);
  state.tabs[0].url = 'https://changed.example/';
  assert.ok(render().some(node => node.props.role === 'status' && /previous page/.test(node.props.children)));
  assert.equal(render().some(node => node.props['aria-current']), false);
  assert.equal(repeat().props.disabled, false);
  state.tabs.shift();
  assert.equal(repeat().props.disabled, true, 'a different tab at the original URL is not the same target');
  state.enabled = false;
  assert.equal(reader(), undefined);
  assert.deepEqual(f.paths, []);
  assert.equal(f.storage.size, 0);
});

test('enlargement stays bound to the captured image and never reads or writes on the host', t => {
  const epoch = randomUUID(), tab = { id: 'a', title: 'A', url: 'https://a.example/' };
  const page = { id: randomUUID(), targetId: tab.id, url: tab.url, at: Date.now(), text: '- heading "A"',
    image: { mimeType: 'image/jpeg', data: 'fixture', width: 1200, height: 800 } };
  const f = fixture(t, [{ enabled: true, available: true, tabs: [tab] }, page]);
  function render() { f.state.index = 0; return controls(HostBrowserPanel({ epoch })); }
  const fullSize = () => render().find(node => node.props['aria-label'] === 'Full-size screenshot');
  assert.equal(fullSize(), undefined);
  render().find(node => node.props['aria-label'] === 'Enlarge screenshot').props.onClick();
  assert.equal(fullSize().props.tabIndex, 0);
  assert.equal(fullSize().props.children.props.src, 'data:image/jpeg;base64,fixture');
  f.state.values[1] = { ...page, id: randomUUID() };
  assert.equal(fullSize(), undefined);
  assert.deepEqual(f.paths, []);
  assert.equal(f.storage.size, 0);
});

test('a late browser observation cannot replace the page after leaving and returning to Work', async t => {
  const epoch = randomUUID(), tab = { id: 'a', title: 'A', url: 'https://a.example/' };
  const previous = { id: randomUUID(), targetId: tab.id, url: tab.url, at: Date.now(), text: 'Earlier capture' };
  const f = fixture(t, [{ enabled: true, available: true, tabs: [tab] }, previous],
    () => Response.json({ ...previous, id: randomUUID(), text: 'Stale result' }));
  let leave = () => {};
  f.state.layout = setup => { leave = setup(); };
  const panel = controls(HostBrowserPanel({ epoch }));
  panel.find(node => node.props.children === 'Observe again').props.onClick();
  leave();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.paths, ['/api/work/browser/observe?target=a']);
  assert.equal(f.state.values[1], previous);
  assert.equal(f.state.values[3], false);
});

test('a foreign epoch or unsupported retained command is never sent by the recovery button', async t => {
  const epoch = randomUUID(), f = fixture(t, []);
  for (const original of [
    { epoch: randomUUID(), requestId: randomUUID(), input: { action: 'open', url: 'https://a.example/' } },
    { epoch, requestId: randomUUID(), input: { action: 'click', ref: 'e2', targetId: 'tab', observationId: randomUUID() } },
  ]) {
    f.state.index = 0;
    f.state.values = [{ enabled: true, available: true, tabs: [] }, undefined, '', false, '', undefined, original];
    f.storage.set('e3:host-browser:' + epoch, JSON.stringify(original));
    const panel = controls(HostBrowserPanel({ epoch }));
    panel.find(node => node.props.children === 'Check original request').props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.requests, []);
    assert.equal(f.state.values[6], original);
  }
});

test('show on page sends one scroll for the chosen reference and follows with a fresh capture', async t => {
  const epoch = randomUUID(), tab = { id: 'a', title: 'A', url: 'https://example.org/' };
  const page = { id: randomUUID(), targetId: tab.id, url: tab.url, at: Date.now(),
    text: '- heading "Info" [ref=e1]\n- link "Return" [ref=e2]\n- button "Send private data" [ref=e3]' };
  const state = { enabled: true, available: true, tabs: [tab] };
  const refreshed = { ...page, id: randomUUID(), text: '- link "Return" [ref=e7]' };
  const f = fixture(t, [state, page], (path, cmd) => Response.json(cmd
    ? { id: cmd.requestId, state: 'completed', targetId: tab.id, message: 'Scrolled.' }
    : path.endsWith('observe?target=a') ? refreshed : state));
  function render() { f.state.index = 0; return controls(HostBrowserPanel({ epoch })); }
  const select = () => render().find(node => node.type === 'select');
  const action = () => render().find(node => node.props.children === 'Show on page');
  assert.equal(action().props.disabled, true);
  select().props.onChange({ target: { value: 'e3' } });
  render().find(node => node.props.type === 'search').props.onChange({ target: { value: 'return' } });
  assert.equal(action().props.disabled, true, 'changing the filter clears selection');
  assert.deepEqual(render().filter(node => node.type === 'option').map(node => node.props.value), ['', 'e2']);
  select().props.onChange({ target: { value: 'e2' } });
  assert.deepEqual(f.paths, []);
  const show = action().props.onClick;
  show(); show();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.requests.map(cmd => cmd.input), [
    { action: 'scroll', ref: 'e2', targetId: tab.id, observationId: page.id },
  ]);
  assert.deepEqual(f.paths, ['/api/work/browser/action', '/api/work/browser/observe?target=a', '/api/work/browser']);
  assert.equal(f.storage.get('e3:host-browser:' + epoch), 'null');
  assert.equal(select().props.value, '');
  assert.deepEqual(render().filter(node => node.type === 'option').map(node => node.props.value), ['', 'e7']);
  assert.equal(action().props.disabled, true);
});

test('duplicate references, moved pages and unreconciled actions cannot initiate another scroll', async t => {
  const epoch = randomUUID(), tab = { id: 'a', title: 'A', url: 'https://a.example/' };
  const page = { id: randomUUID(), targetId: tab.id, url: tab.url, at: Date.now(),
    text: '- link "Detail" [ref=e1]\n- button "Save" [ref=e1]\n- button "Buy" [ref=x]\n- heading "Other" [ref=e2]' };
  const state = { enabled: true, available: true, tabs: [tab] };
  const f = fixture(t, [state, page]);
  function render() { f.state.index = 0; return controls(HostBrowserPanel({ epoch })); }
  const action = () => render().find(node => node.props.children === 'Show on page');
  assert.deepEqual(render().filter(node => node.type === 'option').map(node => node.props.value), ['', 'e2']);
  tab.url = 'https://another.example/';
  assert.equal(action(), undefined);
  tab.url = page.url;
  const choose = (value: string) => render().find(node => node.type === 'select').props.onChange({ target: { value } });
  choose('e1'); action().props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.requests.length, 0);
  choose('e2'); action().props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.paths, ['/api/work/browser/action']);
  assert.equal(action(), undefined);
  assert.deepEqual(JSON.parse(f.storage.get('e3:host-browser:' + epoch)!), f.requests[0]);
  render().find(node => node.props.children === 'Check original request').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.requests.length, 2); assert.deepEqual(f.requests[0], f.requests[1]);
  assert.deepEqual(f.paths, ['/api/work/browser/action', '/api/work/browser/result']);
});

test('two immediate open activations submit one retained request and the form cannot submit it again', async t => {
  const epoch = randomUUID(), url = 'https://one.example/';
  const f = fixture(t, [{enabled: true, available: true, tabs: []}, undefined, url, false, '', undefined, undefined]);
  const form = () => {
    f.state.index = 0;
    return controls(HostBrowserPanel({epoch})).find(node => node.type === 'form');
  };
  const submit = form().props.onSubmit, event = { preventDefault() {} };
  submit(event); submit(event);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0].input, { action: 'open', url });
  assert.deepEqual(JSON.parse(f.storage.get(`e3:host-browser:${epoch}`)!), f.requests[0]);
  form().props.onSubmit(event);
  assert.equal(f.requests.length, 1);
});

test('fresh unsupported browser addresses stay editable without saving or dispatching a request', async t => {
  const f = fixture(t, []);
  for (const url of ['ftp://example.com', 'https://user:pass@example.com', 'https://example.com/' + 'a'.repeat(4000)]) {
    f.state.index = 0; f.state.values = [{ enabled: true, available: true, tabs: [] }, undefined, url, false, '', undefined, undefined];
    const form = controls(HostBrowserPanel({ epoch: randomUUID() })).find(node => node.type === 'form');
    form.props.onSubmit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.storage.size, 0); assert.equal(f.requests.length, 0);
    assert.equal(f.state.values[2], url); assert.equal(f.state.values[6], undefined);
    assert.match(String(f.state.values[4]), /HTTP or HTTPS/);
  }
});

test('a legacy retained address can only reach read-only receipt lookup with the same identity', async t => {
  const epoch = randomUUID(), pending = { requestId: randomUUID(), epoch, input: { action: 'open', url: 'ftp://old-client.example' } };
  const f = fixture(t, [{ enabled: true, available: true, tabs: [] }, undefined, 'https://new.example', false, '', undefined, pending]);
  f.storage.set('e3:host-browser:' + epoch, JSON.stringify(pending));
  const button = controls(HostBrowserPanel({ epoch })).find(node => node.type === 'button' && node.props.children === 'Check original request');
  button.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.paths, ['/api/work/browser/result']);
  assert.deepEqual(f.requests, [pending]); assert.deepEqual(f.state.values[6], pending);
  assert.deepEqual(JSON.parse(f.storage.get(`e3:host-browser:${epoch}`)!), pending);
});


test('receipt checks after a lost reply retain uncertainty, then clear only an exact completion', async t => {
  const epoch = randomUUID(), key = 'e3:host-browser:' + epoch;
  const command = { epoch, requestId: randomUUID(), input: { action: 'close', targetId: 'paper' } };
  const reply = { id: command.requestId, state: 'completed', at: Date.now(), targetId: 'paper', message: 'Saved.' };
  const replies = [
    Response.json({ code: 'browser_receipt_unavailable', message: 'No receipt yet.' }, { status: 404 }),
    Response.json({ ...reply, state: 'running' }),
    Response.json({ ...reply, id: randomUUID() }),
    Response.json({ ...reply, targetId: 'unrelated' }),
    Response.json({ ...reply, targetId: undefined }),
    Response.json({ ...reply, state: 'unknown' }),
    Response.json(reply),
  ];
  const f = fixture(t, [{ enabled: false, available: true, tabs: [] }], () => replies.shift()!);
  f.storage.set(key, JSON.stringify(command));
  const count = replies.length;
  for (let i = 0; i < count; i++) {
    f.state.index = 0;
    const button = controls(HostBrowserPanel({ epoch })).find(n => n.props.children === 'Check original request');
    button.props.onClick();
    button.props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.storage.get(key), i === count - 1 ? 'null' : JSON.stringify(command));
    assert.equal(f.paths.length, i + 1);
  }
  assert.deepEqual(f.paths, Array(count).fill('/api/work/browser/result'));
  assert.deepEqual(f.requests, Array(count).fill(command));
});

test('checking or dismissing a reminder never overwrites a newer request in a sibling tab', async t => {
  const epoch = randomUUID(), key = 'e3:host-browser:' + epoch;
  const original = { epoch, requestId: randomUUID(), input: { action: 'open', url: 'https://one.example/' } };
  const newer = { ...original, requestId: randomUUID() };
  const f = fixture(t, [{ enabled: true, available: true, tabs: [] }]);
  f.storage.set(key, JSON.stringify(original));
  function render() { f.state.index = 0; return controls(HostBrowserPanel({ epoch })); }
  const click = (label: string) => render().find(n => n.props.children === label).props.onClick();
  click('Dismiss');
  assert.equal(f.storage.get(key), JSON.stringify(original));
  f.storage.set(key, JSON.stringify(newer));
  click('Clear reminder');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.storage.get(key), JSON.stringify(newer));
  click('Keep'); click('Check original request');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.paths, []);
  assert.equal(f.storage.get(key), JSON.stringify(newer));
});

test('an expired observation cannot offer enlargement or scroll, and no inactive panel can act', t => {
  const epoch = randomUUID(), tab = { id: 'one', title: 'One', url: 'https://one.example/' };
  const page = { targetId: tab.id, id: randomUUID(), url: tab.url, at: Date.now() - 120_000,
    text: '- link "Map" [ref=e1]', image: { mimeType: 'image/jpeg', data: 'fixture' } };
  const f = fixture(t, [{ enabled: true, available: true, tabs: [tab] }, page, tab.url]);
  const tree = controls(HostBrowserPanel({epoch}));
  assert.equal(tree.find(n => n.props['aria-label'] === 'Enlarge screenshot'), undefined);
  assert.equal(tree.find(n => n.props.children === 'Show on page'), undefined);
  f.state.index = 0;
  const hidden = controls(HostBrowserPanel({epoch, active:false}));
  hidden.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  hidden.find(n => n.props.children === 'Observe again').props.onClick();
  assert.deepEqual(f.paths, []);
  assert.equal(f.storage.size, 0);
});

test('readable lines leave unknown text and ambiguous references intact', () => {
  assert.equal(readableBrowserLine('- heading "Plan" [level=2] [ref=e3]'), 'Plan');
  assert.equal(readableBrowserLine('- button "Choose" [ref=e4]'), 'Button · Choose');
  assert.equal(readableBrowserLine('- paragraph: Next session'), 'Next session');
  for (const source of ['- link "Map" [ref=e1] [ref=e2]', '<button>Choose</button>', '  - foreign "Look" [ref=e7]'])
    assert.equal(readableBrowserLine(source), source);
});

test('a page quote is one selected label with only the site origin', () => {
  const url = 'https://studio.example/private?code=hidden#section';
  const line = '- button "Workshop details" [ref=e6]';
  assert.equal(browserQuote(url, line), 'From https://studio.example\n> Button · Workshop details');
  for (const source of ['file:///notes', 'data:text/plain,private', 'https://a:b@studio.example', 'invalid'])
    assert.equal(browserQuote(source, line), undefined);
  for (const input of [undefined, '- textbox "secret" [ref=e1]', '- link "open\nnow" [ref=e1]',
    '- heading "fake\u202e" [ref=e1]', '- link "map" [ref=e1] [ref=e2]', '- link "' + 'a'.repeat(601) + '"'])
    assert.equal(browserQuote(url, input), undefined);
});

test('quote approval expires with the page and cannot follow a different draft', t => {
  const epoch = randomUUID(), tab = { id: 'one', title: 'One', url: 'https://one.example/' };
  const page = { targetId: tab.id, id: randomUUID(), url: tab.url, at: Date.now(),
    text: '- link "Map" [ref=e1]' };
  const f = fixture(t, [{ enabled: true, available: true, tabs: [tab] }, page]);
  const quotes: string[] = [];
  const render = (draftId = 'a', draftRoom = 100000) => {
    f.state.index = 0;
    return controls(HostBrowserPanel({ epoch, draftId, draftRoom, quote: text => quotes.push(text) }));
  };
  render().find(n => n.type === 'select').props.onChange({ target: { value: 'e1' } });
  render().find(n => n.props.children === 'Quote in draft').props.onClick();
  assert.equal(render('b').find(n => n.props.children === 'Add to draft'), undefined);
  const full = render('a', 3).find(n => n.props.children === 'Add to draft');
  assert.equal(full.props.disabled, true);
  full.props.onClick();
  const add = render().find(n => n.props.children === 'Add to draft');
  assert.ok(add);
  page.at -= 120_000;
  add.props.onClick();
  assert.deepEqual(quotes, []);
  assert.deepEqual(f.paths, []);
  assert.equal(render().find(n => n.props.children === 'Quote in draft'), undefined);
});

test('an unsupported checkout branch is rejected before retention and a corrected selection can dispatch', async t => {
  const epoch = randomUUID(), repo = { id: 1, fullName: 'fixture/repository', defaultBranch: 'main', private: true, archived: false, canPush: true, description: '' };
  const f = fixture(t, [[repo], null, '', repo, [], 'a'.repeat(201), null, [], undefined, false, '']);
  const render = () => { f.state.index = 0; return controls(GitHubRepositoryPicker({ epoch, deviceId: 'device', projectId: 'project', onSelect: () => true })); };
  render().find(node => node.type === 'button' && node.props.children === 'Prepare on host').props.onClick();
  assert.equal(f.storage.size, 0); assert.equal(f.requests.length, 0); assert.equal(f.state.values[8], undefined);
  assert.match(String(f.state.values[10]), /supported repository and branch/);
  f.state.values[5] = 'main';
  render().find(node => node.type === 'button' && node.props.children === 'Prepare on host').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.requests.length, 1); assert.equal(f.requests[0].baseBranch, 'main');
  assert.deepEqual(f.state.values[8], f.requests[0]);
});
