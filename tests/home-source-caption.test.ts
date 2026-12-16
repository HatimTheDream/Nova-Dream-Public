import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HomeResource } from '../packages/domain/home-library.js';
import { SourceCaption } from '../apps/client/src/HomeSource.js';

const url = 'https://guide.example.org/maps?region=North#RouteA';
const link: HomeResource = {
 reference: { kind: 'link', id: 'link:1', revision: 3 }, title: 'Winter guide', subtitle: url,
 url, availability: 'current', updatedAt: '2026-12-14T00:00:00Z',
};
const render = (patch: Partial<HomeResource> = {}) => renderToStaticMarkup(createElement(SourceCaption, { item: { ...link, ...patch } }));
const caption = (patch: Partial<HomeResource> = {}) => render(patch).replace(/<[^>]+>/g, '').trim();

test('a descriptive link shows the site once and retains its original address', () => {
 assert.equal(caption(), 'guide.example.org');
 assert.ok(render().includes('title="' + url + '"'));
 const local = 'http://guide.example.org:8080/map';
 assert.equal(caption({ url: local, subtitle: local }), 'http://guide.example.org:8080');
 assert.equal(caption({ subtitle: 'Winter 2026' }), 'Winter 2026 · guide.example.org');
});

test('hostname titles keep distinct paths, queries and fragments for pasted links', () => {
 const title = 'guide.example.org';
 assert.equal(caption({ title }), '/maps?region=North#RouteA');
 const second = url.replace('RouteA', 'RouteB');
 assert.equal(caption({ title, url: second, subtitle: second }), '/maps?region=North#RouteB');
});

test('warnings take priority and unusable addresses are never promoted to a link caption', () => {
 assert.match(caption({ availability: 'missing' }), /^Source unavailable · reference kept/);
 assert.match(caption({ availability: 'changed' }), /^Earlier saved version/);
 assert.equal(caption({ url: 'invalid', subtitle: 'Saved label' }), 'Saved label');
 assert.equal(caption({ reference: { kind: 'note', id: 'note:1', revision: 1 }, subtitle: 'My text' }), 'My text');
});
