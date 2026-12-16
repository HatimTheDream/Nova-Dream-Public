import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMascotAppearance, defaultMascotAppearance, mascotOptions, portraitOptions, resolveMascotAppearance } from '../packages/domain/mascot-appearance';
import { creatorChoices, creatorColors, creatorDetails, creatorLabels, detailLabels } from '../apps/client/src/nova/square-lynx/creator-state';
import { creatorLooks, portraitLooks, paletteOf, samePalette } from '../apps/client/src/nova/square-lynx/creator-looks';
import { CreatorGallery, CreatorPalettes, CreatorTabs } from '../apps/client/src/nova/square-lynx/CreatorGallery';
import { renderMascot } from '../apps/client/src/nova/square-lynx/mascot-art';

test('eight distinct starting portraits round trip as ordinary mascot recipes', () => {
  assert.equal(creatorLooks.length, 8);
  assert.equal(new Set(creatorLooks.map(item => item.name)).size, 8);
  assert.deepEqual(creatorLooks[0].appearance, defaultMascotAppearance);
  const artworks = new Set<string>();
  for (const { appearance } of creatorLooks) {
    const record = createMascotAppearance(appearance);
    const parsed = resolveMascotAppearance(JSON.parse(JSON.stringify(record)));
    assert.equal(parsed.status, 'ready');
    assert.deepEqual(parsed.appearance, appearance);
    artworks.add(renderMascot(appearance, { uid: 'portrait' }));
  }
  assert.equal(artworks.size, creatorLooks.length);
});

test('every palette replaces only the six colors, including the ink for hidden glasses', () => {
  for (const source of creatorLooks) for (const target of creatorLooks) {
    const patch = paletteOf(target.appearance);
    assert.deepEqual(Object.keys(patch).sort(), [...creatorColors].sort());
    const result = { ...source.appearance, ...patch };
    for (const feature of creatorChoices) assert.equal(result[feature], source.appearance[feature]);
    assert.ok(samePalette(result, target.appearance));
    assert.equal(samePalette(source.appearance, result), source.name === target.name);
    assert.equal(resolveMascotAppearance(createMascotAppearance(result)).status, 'ready');
  }
});

test('feature galleries render the full catalog with a single tab stop and exact selection', () => {
  const appearance = creatorLooks[3].appearance;
  const pick = () => assert.fail('previewing must not edit the draft');
  const tabs = renderToStaticMarkup(createElement(CreatorTabs, { active: 'looks', id: 'example', select: pick }));
  assert.equal(tabs.match(/role="tab"/g)?.length, 6);
  assert.equal(tabs.match(/aria-selected="true"/g)?.length, 1);
  for (const section of ['looks', ...creatorChoices] as const) {
    const html = renderToStaticMarkup(createElement(CreatorGallery, { section, appearance, pick }));
    const expected = section === 'looks' ? creatorLooks.map(item => item.name) : mascotOptions[section].map(option => creatorLabels[option]);
    assert.equal(html.match(/class="mc-tile"/g)?.length, expected.length);
    assert.equal(html.match(/tabindex="0"/gi)?.length, 1);
    assert.equal(html.match(/aria-pressed="true"/g)?.length, 1);
    for (const name of expected) assert.ok(html.includes('title="' + name + '"'));
  }
  const recolored = { ...appearance, ...paletteOf(creatorLooks[4].appearance) };
  const looks = renderToStaticMarkup(createElement(CreatorGallery, { section: 'looks', appearance: recolored, pick }));
  assert.doesNotMatch(looks, /aria-pressed="true"/);
  assert.equal(looks.match(/tabindex="0"/gi)?.length, 1);
  const colors = renderToStaticMarkup(createElement(CreatorPalettes, { appearance: recolored, pick }));
  assert.match(colors, /aria-label="Harbor palette" aria-pressed="true"/);
});

test('each portrait has its own silhouette and keeps the original four choices and six colors', () => {
  const identities = new Set<string>();
  for (const [i, look] of portraitLooks.entries()) {
    const { portrait, ...previous } = look.appearance;
    assert.deepEqual({ name: look.name, appearance: previous }, creatorLooks[i]);
    const parsed = resolveMascotAppearance(createMascotAppearance(look.appearance));
    assert.equal(parsed.status, 'ready');
    assert.deepEqual(parsed.appearance, look.appearance);
    identities.add(creatorDetails.map(key => portrait[key]).join('/'));
  }
  assert.equal(identities.size, 8);
});

test('the detail galleries have a single tab stop, a visible name and no selection on classic artwork', () => {
  const pick = () => assert.fail('browsing details must never edit');
  for (const section of creatorDetails) {
    for (const appearance of [creatorLooks[1].appearance, portraitLooks[1].appearance]) {
      const html = renderToStaticMarkup(createElement(CreatorGallery, { section, appearance, pick }));
      assert.equal(html.match(/class="mc-tile"/g)?.length, portraitOptions[section].length);
      assert.equal(html.match(/tabindex="0"/gi)?.length, 1);
      assert.equal(html.match(/aria-pressed="true"/g)?.length ?? 0, 'portrait' in appearance ? 1 : 0);
      for (const key of portraitOptions[section]) assert.ok(html.includes('title="' + detailLabels[section][key] + '"'));
    }
  }
});
