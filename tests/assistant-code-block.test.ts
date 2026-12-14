import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { registerHooks } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';

// Drive the real component callbacks while isolating the clipboard. Render the
// actual syntax highlighter to check which attributes reach the scrollable pre.
const key = Symbol.for('nova.test.code-block');
const loader = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react' && context.parentURL?.includes('/Chat/CodeBlock.')) {
      return { url: 'nova-code:hooks', shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url !== 'nova-code:hooks') return next(url, context);
    return {
      format: 'module', shortCircuit: true,
      source: `const hooks = () => globalThis[Symbol.for('nova.test.code-block')];
        export const memo = fn => fn, useId = () => 'block', useMemo = fn => fn();
        export const useState = value => hooks().state(value);
        export const useRef = value => useState({current:value})[0];
        export const useEffect = (fn, deps) => { if (deps.length) hooks().effect(fn, deps[0]); };`
    };
  }
});
const { CodeBlock } = await import('../apps/client/src/dreamclaw/components/Chat/CodeBlock');
loader.deregister();

const code = Array.from({ length: 34 }, (_, index) => `  // ${index + 1} <a> & '⌘'`).join('\n') + '\n';
const nodes = (node: any): any[] => Array.isArray(node)
  ? node.flatMap(nodes)
  : node?.props ? [node, ...nodes(node.props.children)] : [];

function fixture(t: TestContext, writeText: (text: string) => Promise<void>) {
  const slots: any[] = [];
  let index = 0;
  let original: string | undefined;
  let cleanup: (() => void) | undefined;
  (globalThis as any)[key] = {
    state(initial: unknown) {
      const slot = index++;
      if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial;
      return [slots[slot], (value: unknown) => {
        slots[slot] = typeof value === 'function' ? value(slots[slot]) : value;
      }];
    },
    effect(run: () => () => void, source: string) {
      if (source === original) return;
      cleanup?.();
      original = source;
      cleanup = run();
    }
  };
  const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  t.after(() => {
    cleanup?.();
    delete (globalThis as any)[key];
    if (prior) Object.defineProperty(navigator, 'clipboard', prior);
    else Reflect.deleteProperty(navigator, 'clipboard');
  });
  return (source = code) => {
    index = 0;
    const tree: any = CodeBlock({ language: 'js', code: source });
    const [header, body, expand] = tree.props.children;
    const controls = nodes(header.type(header.props));
    const button = (label: string) => controls.find(node => node.type === 'button' &&
      (node.props.children === label || node.props['aria-label'] === label)).props;
    return { body, expand, button, area: controls.find(node => node.type === 'textarea')?.props };
  };
}

test('unwrapped previews and full blocks share a keyboard-scrollable code region', t => {
  const render = fixture(t, async () => assert.fail('Reading must not access the clipboard'));
  const first = render();
  assert.equal(first.body.props.children.split('\n').length, 10);
  assert.equal(first.button('Wrap Lines')['aria-pressed'], true);
  first.button('Wrap Lines').onClick();
  const flat = render();
  assert.equal(flat.body.props.wrapLongLines, false);
  assert.equal(flat.button('Wrap Lines')['aria-controls'], flat.body.props.id);
  assert.equal(flat.expand.props['aria-controls'], flat.body.props.id);
  assert.match(renderToStaticMarkup(flat.body), /<pre [^>]*role="region"[^>]*tabindex="0"/i);
  flat.expand.props.onClick();
  const full = render();
  assert.equal(full.body.props.children, code);
  assert.equal(full.expand.props['aria-expanded'], true);
  full.button('Wrap Lines').onClick();
  assert.equal(render().body.props.tabIndex, undefined);
});

test('denied copy exposes the exact complete plain text and Select All, then permits retry', async t => {
  const writes: string[] = [];
  const render = fixture(t, async text => {
    writes.push(text);
    if (writes.length === 1) throw Error('Denied');
  });
  await render().button('Copy code').onClick();
  const failed = render();
  assert.equal(failed.area.value, code);
  assert.equal(failed.area.readOnly, true);
  assert.equal(failed.expand.props['aria-expanded'], false);
  const calls: string[] = [];
  failed.area.ref.current = { focus: () => calls.push('focus'), select: () => calls.push('select') };
  failed.button('Select All').onClick();
  assert.deepEqual(calls, ['focus', 'select']);
  await failed.button('Copy code').onClick();
  assert.deepEqual(writes, [code, code]);
  assert.equal(render().area, undefined);
  assert.ok(render().button('Code copied'));
});

test('a late clipboard rejection cannot expose an older response under replacement code', async t => {
  let reject!: () => void;
  const render = fixture(t, () => new Promise<void>((_, fail) => { reject = () => fail(Error('Denied')); }));
  const pending = render().button('Copy code').onClick();
  assert.equal(render().button('Copy code')['aria-disabled'], true);
  render('replacement');
  reject();
  await pending;
  assert.equal(render('replacement').area, undefined);
});
