import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLabel, loadedUpdateTitle, releaseTitle } from '../apps/client/src/release-title';

test('milestones are concise and retain one name across maintenance builds', () => {
  assert.equal(releaseTitle('2.42.0'), 'Nova Dream 4.1');
  assert.equal(releaseTitle('2.42.1', true), 'Nova Dream 4.1 (2.42.1)');
  assert.equal(releaseTitle('2.41.10'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.30.0'), 'Nova 2.9 Connect');
  assert.equal(releaseTitle('2.30.2'), 'Nova 2.9 Connect');
  assert.equal(releaseTitle('2.31.0'), 'Nova 3 Focus');
  assert.equal(releaseTitle('2.31.1'), 'Nova 3 Focus');
  assert.equal(releaseTitle('2.31.12', true), 'Nova 3 Focus (2.31.12)');
  assert.equal(releaseTitle('2.36.5'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.36.4'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.36.3'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.36.2'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.36.1'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.36.0'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.35.7'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.35.6'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.35.5'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.35.4'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.35.3'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.35.2'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.35.1'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.35.0'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.34.0'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.33.0'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.32.0'), 'Nova Dream 4.0');
  assert.equal(releaseTitle('2.32.1', true), 'Nova Dream 4.0 (2.32.1)');
  assert.equal(releaseTitle('1.0.0'), 'Nova 1');
  assert.equal(releaseTitle('2.9.0'), 'Nova 2.3');
  assert.equal(buildLabel('1.0.428'), 'Build 428');
  assert.equal(buildLabel('1.2.59'), '1.2.59');
  assert.equal(buildLabel('development'), 'development');
  assert.equal(loadedUpdateTitle('development'), '');
});

test('unmapped and development builds keep the exact version string', () => {
  for (const version of ['development', '0.0.1', '2.31.0-beta', '2.31', '2.31.04', '3.31.0']) {
    assert.equal(releaseTitle(version), version);
    assert.equal(releaseTitle(version, true), version);
  }
});
