import assert from 'node:assert/strict';
import test from 'node:test';
import type { HomeResource, HomeCollection } from '../packages/domain/home-library';
import { librarySourceIndex, matchLibrarySource, visibleSources } from '../apps/client/src/library-source-index';

const source = (id: string, version: number, hash: string): HomeResource => ({
  title: 'Planning ' + id, subtitle: 'Earlier notes', availability: 'current', updatedAt: '',
  reference: { kind: 'output', id, revision: version, sha256: hash.repeat(64) },
});

test('Library preserves the exact archived source without hiding a changed revision or different capture', () => {
  const original = source('draft:1', 2, 'a');
  const newer = source('draft:1', 3, 'a');
  const other = source('draft:1', 2, 'b');
  const hidden = { ...source('draft:2', 2, 'a'), availability: 'changed' as const };
  const { lookup, loose } = librarySourceIndex({
    resources: [original, newer, other, hidden],
    collections: [{ references: [original.reference], archived: true } as HomeCollection],
  });
  assert.deepEqual(loose, [newer, other]);
  assert.equal(lookup(original.reference), original);
  assert.equal(lookup(hidden.reference), hidden);
  const unknown = { ...original.reference, sha256: undefined };
  assert.equal(lookup(unknown).availability, 'missing');
  assert.equal(lookup(unknown).reference, unknown);
});

test('filtered Library rows keep the displayed drag order and count only matches against the limit', () => {
  const a = source('one', 1, 'a'), b = source('two', 1, 'b');
  assert.equal(matchLibrarySource(a, 'planning'), true);
  assert.equal(matchLibrarySource(b, 'missing'), false);
  assert.deepEqual(visibleSources(['output:missing', 'output:two', 'output:one'], [a, b], 1), [b]);
});
