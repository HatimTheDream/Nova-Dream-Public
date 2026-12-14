import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { registerHooks } from 'node:module';
import type { ComponentProps, ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DeviceVoiceBar } from '../apps/client/src/DeviceVoiceBar';
import type { DeviceReader } from '../apps/client/src/read-aloud';
import { emptyDraft } from '../packages/domain/contracts';

// Drive the real capture, selection and recovery hooks. Simulate only the
// render loop, recognition device and DOM events, without opening a microphone.
const key = Symbol.for('nova.test.voice-recovery');
const loader = registerHooks({
  resolve(name, from, next) {
    if (name === 'react' && /\/(?:DeviceVoice\.tsx|useVoiceDraft\.ts)/.test(from.parentURL ?? ''))
      return { url: 'nova-test:voice-recovery', shortCircuit: true };
    return next(name, from);
  },
  load(url, from, next) {
    if (url === 'nova-test:voice-recovery') return { format: 'module', shortCircuit: true, source: `
      const host = () => globalThis[Symbol.for('nova.test.voice-recovery')];
      export const useRef = x => host().ref(x);
      export const useState = x => host().state(x);
      export const useLayoutEffect = (f,d) => host().effect(f,d);
      export const useEffect = useLayoutEffect;
    ` };
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return next(url, from);
  },
});
const { useDeviceVoice } = await import('../apps/client/src/DeviceVoice');
const { useVoiceDraft } = await import('../apps/client/src/useVoiceDraft');
loader.deregister();
type Options = Parameters<typeof useDeviceVoice>[0];
type Panel = ReactElement<ComponentProps<typeof DeviceVoiceBar>>;

function fixture(t: TestContext) {
  let cursor = 0, dirty = true, probes = 0, starts = 0, aborts = 0, writes = 0, focused = 0;
  const cells: any[] = [], effects: (() => void)[] = [], frames: (() => void)[] = [];
  const hooks = {
    ref(value: unknown) { return cells[cursor++] ??= { current: value }; },
    state(value: unknown) {
      const i = cursor++;
      const cell = cells[i] ??= { value: typeof value === 'function' ? value() : value };
      return [cell.value, (next: unknown) => {
        if (!Object.is(next, cell.value)) { cell.value = next; dirty = true; }
      }];
    },
    effect(run: () => void | (() => void), deps?: unknown[]) {
      const i = cursor++, last = cells[i];
      if (last && deps && deps.every((v, n) => Object.is(v, last.deps[n]))) return;
      effects.push(() => { last?.cleanup?.(); cells[i] = { deps, cleanup: run() }; });
    },
  };
  let mic!: Speech;
  class Speech {
    processLocally = false;
    onresult!: (event: unknown) => void;
    onerror!: (event: { error: string }) => void;
    onend!: () => void;
    static async available() { probes++; return 'available'; }
    start() { starts++; mic = this; }
    abort() { aborts++; }
    words(final: string, interim = '') {
      const results = [final, interim].map((transcript, i) => ({ isFinal: !i, 0: { transcript } }));
      this.onresult({ results: results.filter(r => r[0].transcript) });
    }
  }
  const globals: Record<PropertyKey, unknown> = {
    [key]: hooks, SpeechRecognition: Speech, window: new EventTarget(),
    document: Object.assign(new EventTarget(), { hasFocus: () => true, querySelector: () => null }),
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (callback: () => void) => frames.push(callback),
  };
  const previous = Reflect.ownKeys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  for (const [k] of previous) Object.defineProperty(globalThis, k, { configurable: true, value: globals[k] });
  t.after(() => {
    for (const cell of cells) cell.cleanup?.();
    for (const [k, old] of previous) {
      if (old) Object.defineProperty(globalThis, k, old);
      else Reflect.deleteProperty(globalThis, k);
    }
  });

  const node = { isConnected: true, closest: () => null, getClientRects: () => [{}] };
  const review = { ...node, focus() { focused++; } };
  const field = {
    ...node, value: 'Notes:', selectionStart: 6, selectionEnd: 6,
    setSelectionRange(start: number, end: number) { this.selectionStart = start; this.selectionEnd = end; },
  };
  const props: Omit<Options, 'draft'> = {
    scope: 'editor', connection: 'first', conversationId: 'chat', operations: [],
    blocked: false, allowRecovery: true, allowFollowUp: true, historyError: false,
    reader: { stop() {}, start: assert.fail } as unknown as DeviceReader,
  };
  let voice!: ReturnType<typeof useDeviceVoice>;
  function render(next: Partial<typeof props> = {}) {
    Object.assign(props, next);
    dirty = true;
    for (let pass = 0; dirty; pass++) {
      assert.ok(pass < 10, 'voice state must settle');
      cursor = 0;
      dirty = false;
      const draft = useVoiceDraft({ current: field as unknown as HTMLTextAreaElement }, {
        value: { ...emptyDraft, text: field.value },
        change(update) {
          const value = typeof update === 'function' ? update({ ...emptyDraft, text: field.value }) : update;
          writes++;
          field.value = value.text;
          return true;
        },
      });
      voice = useDeviceVoice({ ...props, draft });
      const panel = voice.panel as Panel | undefined;
      if (panel?.props.recovery) panel.props.review.current = review as unknown as HTMLSpanElement;
      for (const effect of effects.splice(0)) effect();
    }
    for (const frame of frames.splice(0)) frame();
    return voice;
  }
  return {
    render, field, review, panel: () => (render().panel as Panel).props,
    async hear() { await render().talk(); mic.words('keep', 'these words'); render(); return mic; },
    counts: () => ({ probes, starts, aborts, writes, focused }),
  };
}

test('a connection change keeps the entire caption for explicit insertion into the same editor', async t => {
  const f = fixture(t), mic = await f.hear();
  f.panel().onFollowUp(true);
  const lost = f.render({ connection: 'second', blocked: true });
  assert.ok(lost.reviewing && !lost.listening && !lost.spoken);
  const markup = renderToStaticMarkup(lost.panel);
  assert.match(markup, /Insert words/);
  assert.match(markup, /Discard words/);
  assert.doesNotMatch(markup, /Talk|Listen after|Replies aloud/);
  mic.words('late correction');
  mic.onend();
  await lost.talk();
  assert.equal(f.panel().recovery, 'keep these words');
  assert.equal(f.counts().writes, 0);
  f.field.value = 'New:';
  f.field.selectionStart = f.field.selectionEnd = 4;
  f.render({ connection: 'third', blocked: false });
  assert.equal(f.panel().listenAfter, false);
  const insert = f.panel().onInsert;
  insert();
  insert();
  assert.equal(f.field.value, 'New: keep these words');
  assert.ok(!f.render().reviewing);
  assert.deepEqual(f.counts(), { probes: 1, starts: 1, aborts: 1, writes: 1, focused: 0 });
});

test('navigation interrupts immediately and stays held until review, even before a rerender', async t => {
  const f = fixture(t);
  await f.hear();
  const voice = f.render();
  assert.equal(voice.retainForNavigation(), false);
  assert.equal(f.panel().recovery, 'keep these words');
  assert.equal(f.counts().focused, 1);
  f.render({ blocked: true });
  f.panel().onDiscard();
  assert.equal(voice.retainForNavigation(), true);
  await voice.talk();
  assert.equal(f.render().panel, undefined);
  assert.equal(f.field.value, 'Notes:');
  assert.equal(f.counts().starts, 1);
});

test('a review cannot insert into a hidden, blocked or replacement editor', async t => {
  const f = fixture(t);
  await f.hear();
  window.dispatchEvent(new Event('blur'));
  const insert = f.panel().onInsert;
  f.field.getClientRects = () => [];
  insert();
  f.field.getClientRects = () => [{}];
  f.render({ allowRecovery: false, blocked: true });
  insert();
  assert.equal(f.render({ connection: 'second', allowRecovery: true }).reviewing, true);
  assert.equal(f.render({ scope: 'other', blocked: false }).reviewing, false);
  insert();
  assert.equal(f.counts().writes, 0);
});

test('archiving mid-capture keeps words selectable and lets the owner leave after explicit discard', async t => {
  const f = fixture(t);
  await f.hear();
  f.field.isConnected = false;
  const archived = f.render({ blocked: true, allowRecovery: false });
  const html = renderToStaticMarkup(archived.panel);
  assert.match(html, /Select and copy/);
  assert.match(html, /keep these words/);
  assert.match(html, /Discard words/);
  assert.doesNotMatch(html, /Insert words|Talk|Listen after/);
  assert.equal(archived.retainForNavigation(), false);
  const actions = f.panel();
  assert.equal(f.counts().focused, 1);
  actions.onInsert();
  f.review.isConnected = false;
  actions.onDiscard();
  assert.ok(f.render().reviewing, 'a hidden review cannot discard');
  f.review.isConnected = true;
  f.panel().onDiscard();
  assert.equal(archived.retainForNavigation(), true);
  assert.equal(f.render().open, false);
  assert.equal(f.counts().writes, 0);
});

test('recognition errors keep tentative words for review, while a clean final inserts once', async t => {
  const f = fixture(t), mic = await f.hear();
  mic.onerror({ error: 'network' });
  assert.equal(f.panel().recovery, 'keep these words');
  assert.equal(f.counts().writes, 0);
  f.render({ blocked: true });
  f.panel().onInsert();
  assert.equal(f.field.value, 'Notes: keep these words');
  assert.equal(f.render().open, false);
  f.render({ blocked: false });
  const again = await f.hear();
  again.words('final text');
  again.onend();
  assert.equal(f.field.value, 'Notes: keep these words final text');
  assert.equal(f.counts().writes, 2);
});

test('a change of generation alone cancels a pending microphone and never restarts it', async t => {
  const f = fixture(t);
  const starting = f.render().talk();
  f.render({ connection: 'second' });
  await starting;
  assert.equal(f.render().retainForNavigation(), true);
  assert.equal(f.counts().starts, 0);
  assert.equal(f.counts().probes, 1);
  await f.hear();
  f.render({ connection: 'third' });
  assert.equal(f.panel().recovery, 'keep these words');
  assert.equal(f.counts().starts, 1);
});

test('a completed answer arriving with the new connection cannot restart old playback', t => {
  const f = fixture(t);
  const turn = { operationId: 'op', conversationId: 'chat', expires: Date.now() + 60000, listenAfter: true };
  f.render({ handoff: { current: turn } });
  // The fixture reader fails the test if playback starts.
  const voice = f.render({
    connection: 'second',
    operations: [{ id: 'op', conversationId: 'chat', state: 'completed' }] as Options['operations'],
    history: { conversationId: 'chat', messages: [{
      id: 'message', operationId: 'op', role: 'assistant', delivery: 'completed', text: 'Old reply',
    }] } as Options['history'],
  });
  assert.equal(voice.open, false);
  assert.equal(f.counts().probes, 0);
});

test('ending with tentative words, by voice or by button, keeps them out of the draft', async t => {
  const f = fixture(t);
  const first = await f.hear();
  first.onend();
  assert.equal(f.panel().recovery, 'keep these words');
  f.panel().onDiscard();
  await f.hear();
  f.render().close();
  assert.equal(f.panel().recovery, 'keep these words');
  assert.equal(f.counts().writes, 0);
});
