import assert from 'node:assert/strict';
import test from 'node:test';
import { releaseCaption } from '../scripts/release-caption.mjs';
import { checkNames, namedHistory } from '../scripts/release-names.mjs';
import { changelogEntries } from '../scripts/github-release.mjs';

test('all numbered changelog entries, exact build records and generated labels agree', () => checkNames());

test('backfill preserves release text, original dates, unknown builds and many-to-many evidence', () => {
  const text = '## [2.31.0] - 2026-12-13\n\n- Plan.\n\n## [2.30.2] - Unreleased\n\n- Connect.\n';
  const pairs = { '2.0.1': ['1.0.262', '1.0.263'], '2.8.6': ['1.0.317'], '2.9.0': ['1.0.317', '1.0.319'] };
  const release = { version: '2.31.0', buildVersion: '1.0.428' };
  const output = namedHistory(text, pairs, release);
  const log = output['CHANGELOG.md'];
  assert.match(log, /\[2\.30\.2\] - Unreleased · Nova 2\.9 Connect — Planned Tasks at a Glance/);
  for (const [version, entry] of changelogEntries(text)) assert.equal(changelogEntries(log).get(version).body, entry.body);
  const index = output['docs/RELEASE-HISTORY.md'];
  assert.match(index, /2\.30\.2 \| — \| Changelog only/);
  assert.match(index, /1\.0\.262, 1\.0\.263 .*Multiple builds/);
  assert.equal(index.match(/Shared build number/g)?.length, 2);
  assert.deepEqual(namedHistory(log, JSON.parse(output['docs/release-builds.json']), release), output);
  assert.throws(() => namedHistory(log.replace('Focus', 'Other'), pairs, release), /alias differs/);
  assert.throws(() => namedHistory(text, pairs, { ...release, buildVersion: '1.0.317' }), /conflicting build/);
  assert.throws(() => namedHistory(text, { '99.1.0': ['1.0.9'] }, release), /short release name/);
});

test('GitHub titles share the milestone, update title and date', () => {
  assert.equal(releaseCaption('2.31.0', ' - 2026-12-13'), 'Nova 3 Focus — Plan My Day · Dec 13, 2026');
  assert.equal(releaseCaption('2.30.2'), 'Nova 2.9 Connect — Planned Tasks at a Glance · Dec 13, 2026');
  assert.match(releaseCaption('2.30.1'), /^Nova 2\.9 Connect — Library Card Drag Handles/);
  assert.throws(() => releaseCaption('2.31.999999'), /descriptive update title/);
});
