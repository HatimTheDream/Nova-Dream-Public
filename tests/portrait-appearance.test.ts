import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMascotAppearance, defaultMascotAppearance, defaultPortrait, editableMascotAppearance,
  MASCOT_CATALOG, normalizeMascotAppearance, PORTRAIT_CATALOG, portraitOptions, resolveMascotAppearance,
} from '../packages/domain/mascot-appearance.js';

test('every portrait feature survives serialization separately and retains its colors', () => {
  for (const [key, options] of Object.entries(portraitOptions)) for (const option of options) {
    const portrait = { ...defaultPortrait, [key]: option, hairColor: '#a4cc27', accessoryColor: '#b3256c' };
    const original = { ...defaultMascotAppearance, portrait };
    const stored = createMascotAppearance(original);
    assert.equal(stored.catalogRevision, PORTRAIT_CATALOG);
    assert.ok(JSON.stringify(stored).length < 8192);
    const source = JSON.parse(JSON.stringify(stored));
    const resolved = resolveMascotAppearance(source);
    assert.equal(resolved.status, 'ready');
    assert.equal(resolved.source, source);
    assert.deepEqual(resolved.appearance, original);
    assert.notEqual(resolved.appearance.portrait, source.appearance.portrait);
    assert.deepEqual(editableMascotAppearance(source), original);
  }
});

test('classic and full portraits cannot be silently interchanged or partially repaired on read', () => {
  const previous = createMascotAppearance();
  const current = createMascotAppearance({ ...defaultMascotAppearance, portrait: defaultPortrait });
  assert.equal(previous.catalogRevision, MASCOT_CATALOG);
  assert.equal(Object.hasOwn(previous.appearance, 'portrait'), false);
  assert.equal(resolveMascotAppearance({ ...previous, catalogRevision: PORTRAIT_CATALOG }).status, 'invalid');
  for (const catalogRevision of [MASCOT_CATALOG, 'nova-mascot-2', 'nova-mascot-1']) {
    assert.equal(resolveMascotAppearance({ ...current, catalogRevision }).status, 'invalid');
  }
  const unknown = { ...current, catalogRevision: 'future-portrait' };
  assert.equal(resolveMascotAppearance(unknown).status, 'unsupported');
  assert.equal(resolveMascotAppearance(unknown).source, unknown);
  const bad = [
    null, [], {}, { ...defaultPortrait, hair: 'folded' }, { ...defaultPortrait, ears: 'constructor' },
    { ...defaultPortrait, build: 1 }, { ...defaultPortrait, cheeks: '' }, { ...defaultPortrait, extra: true },
    { ...defaultPortrait, accessoryColor: 'url(#not-a-color)' }, { ...defaultPortrait, hairColor: '#fff' },
    { ...defaultPortrait, hairColor: '#123456\n' }, { ...defaultPortrait, accessoryColor: undefined },
  ];
  for (const portrait of bad) {
    const source = { ...current, appearance: { ...current.appearance, portrait } };
    assert.equal(resolveMascotAppearance(source).status, 'invalid');
    assert.equal(resolveMascotAppearance(source).source, source);
    assert.equal(normalizeMascotAppearance(source.appearance).portrait, undefined);
  }
});

test('portrait validation rejects accessors without reading them and normalizes only detached copies', () => {
  let reads = 0;
  const portrait = Object.defineProperty({ ...defaultPortrait }, 'hair', { get() { reads++; return 'natural'; } });
  const current = createMascotAppearance({ ...defaultMascotAppearance, portrait: defaultPortrait });
  const source = { ...current, appearance: { ...current.appearance, portrait } };
  assert.equal(resolveMascotAppearance(source).status, 'invalid');
  assert.equal(normalizeMascotAppearance(source.appearance).portrait, undefined);
  assert.equal(reads, 0);
  const mixedCase = Object.freeze({ ...defaultPortrait, accessoryColor: '#Fa78BB' });
  const result = editableMascotAppearance({ ...current, appearance: { ...current.appearance, portrait: mixedCase } });
  assert.equal(result.portrait?.accessoryColor, '#fa78bb');
  assert.equal(result.portrait?.hairColor, null);
  assert.equal(mixedCase.accessoryColor, '#Fa78BB');
});
