import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { railDestination } from '../apps/client/src/NavigationRail';
import { ModuleLoading } from '../apps/client/src/ModuleLoading';

test('arrow browsing reaches Settings, stays bounded and ignores non-navigation keys', () => {
  assert.equal(railDestination('Home', 3, 10), 0);
  assert.equal(railDestination('End', 4, 10), 9);
  assert.equal(railDestination('ArrowUp', 0, 10), 0);
  assert.equal(railDestination('ArrowDown', 9, 10), 9);
  assert.equal(railDestination('ArrowUp', 9, 10), 8);
  assert.equal(railDestination('ArrowDown', 0, 10), 1);
  assert.equal(railDestination('ArrowUp', -1, 0), undefined);
  for (const key of [' ', 'Enter', 'Tab', 'a']) assert.equal(railDestination(key, 1, 10), undefined);
});

const loading = (percent?: number) => renderToStaticMarkup(createElement(ModuleLoading,
  { module: 'Inbox', stage: 'Preparing recent messages', percent }));

test('only measured, valid progress appears in the named meter', () => {
  for (const percent of [0, 20, 45.4, 99.999, 100]) {
    const html = loading(percent);
    assert.match(html, /<progress[^>]+aria-label="Loading Inbox"/);
    assert.ok(html.includes(`value="${Math.floor(percent)}"`));
    assert.ok(html.includes(`${Math.floor(percent)}%`));
    assert.match(html, /Preparing recent messages/);
    assert.doesNotMatch(html, /nova-loading-ring/);
  }
  for (const value of [undefined, NaN, Infinity, -1, 101]) {
    const html = loading(value);
    assert.doesNotMatch(html, /<progress|%/);
    assert.match(html, /role="status"/);
    assert.match(html, />Loading Inbox</);
  }
});

test('an error replaces all stale activity, retry is offered only when provided', () => {
  for (const retry of [undefined, () => {}]) {
    const html = renderToStaticMarkup(createElement(ModuleLoading,
      { module: 'Inbox', stage: 'Stale stage', error: 'Check your connection', percent: 60, retry }));
    assert.doesNotMatch(html, /Stale stage|60%|progress|nova-loading-ring/);
    assert.match(html, /role="alert"/);
    assert.match(html, /Check your connection/);
    assert.equal(html.includes('Try Again'), !!retry);
  }
});
