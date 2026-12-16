import test from 'node:test';
import assert from 'node:assert/strict';
import { mascotOptions, portraitOptions, defaultPortrait } from '../packages/domain/mascot-appearance';
import { renderMascot, type MascotExpression } from '../apps/client/src/nova/square-lynx/mascot-art';
import { creatorLooks, portraitLooks } from '../apps/client/src/nova/square-lynx/creator-looks';
import { creatorDetails, normalizeCreatorLocks, shuffleCreatorAppearance } from '../apps/client/src/nova/square-lynx/creator-state';

const original = portraitLooks[0].appearance;
function draw(data: unknown, expression: MascotExpression = 'idle', uid = 'comparison') {
  const svg = renderMascot(data, { expression, uid, size: 40 });
  assert.match(svg, /viewBox="0 0 400 400" width="40" height="40"/);
  assert.doesNotMatch(svg, /(?:NaN|undefined|Infinity|<script|<foreignObject|\son\w+=|href=|url\((?!#))/i);
  const ids = Array.from(svg.matchAll(/ id="([^"]+)"/g), match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const [, ref] of svg.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(ref), ref);
  // A changed accessible name or expression attribute cannot make identical drawings pass.
  return svg.slice(svg.indexOf('>') + 1);
}

test('all 80 original choices and 36 portrait choices change actual artwork within their group', () => {
  const options = { ...mascotOptions, ...portraitOptions };
  assert.equal(Object.values(options).flat().length, 116);
  for (const [key, values] of Object.entries(options)) {
    const artworks = new Set<string>();
    for (const value of values) {
      const data = key in mascotOptions ? { ...original, [key]: value } :
        { ...original, portrait: { ...defaultPortrait, [key]: value } };
      const art = draw(data);
      assert.notEqual(art, draw({ ...data, portrait: undefined }));
      artworks.add(art);
    }
    assert.equal(artworks.size, values.length, key + ' must be visually distinct');
  }
});

test('poses remain distinct without animation and winking always opens the opposite eye', () => {
  for (const { name, appearance } of portraitLooks) {
    const poses = (['idle', 'listening', 'speaking', 'wink', 'celebrate'] as const).map(pose => draw(appearance, pose));
    assert.equal(new Set(poses).size, poses.length, name);
    assert.match(poses[2], /class="lynx-jaw"/);
    assert.match(poses[3], /class="lynx-flash"/);
    assert.match(poses[4], /class="lynx-flash"/);
  }
  for (const face of mascotOptions.face) {
    const data = { ...original, face };
    assert.equal(draw(data, 'wink').match(/class="lynx-pupil"/g)?.length, 1, face);
    assert.equal(draw(data, 'listening').match(/class="lynx-pupil"/g)?.length, 2, face);
  }
});

test('custom tints only color the chosen parts and invalid markup never reaches the SVG', () => {
  const detail = { ...defaultPortrait, hair: 'curls', accessory: 'headphones', hairColor:'#abcdef', accessoryColor:'#c5ab70' };
  const art = draw({ ...original, portrait: detail });
  assert.match(art, /#abcdef/);
  assert.match(art, /#c5ab70/);
  const injection = '"><script>alert(1)</script>';
  assert.equal(draw({ ...original, portrait: { ...detail, hairColor:injection } }), draw(creatorLooks[0].appearance));
  const malformed = renderMascot(original, { uid: injection, size: NaN, expression: injection as MascotExpression });
  assert.doesNotMatch(malformed, /<script|NaN/);
  assert.match(malformed, /data-pose="idle"/);
});

test('Shuffle honors independent detail locks and keeps custom tints on detached copies', () => {
  const portrait = Object.freeze({ ...defaultPortrait, hairColor:'#123abc', accessoryColor:'#987678' });
  const value = Object.freeze({ ...original, portrait });
  for (const key of creatorDetails) {
    const next = shuffleCreatorAppearance(value, normalizeCreatorLocks({ [key]: true }), () => .7);
    assert.ok(next.portrait);
    assert.notEqual(next.portrait, portrait);
    for (const other of creatorDetails) assert.equal(next.portrait[other] === portrait[other], other === key, other);
    assert.equal(next.portrait.hairColor, portrait.hairColor);
    assert.equal(next.portrait.accessoryColor, portrait.accessoryColor);
  }
  const classic = shuffleCreatorAppearance(creatorLooks[0].appearance, normalizeCreatorLocks({ hair: true }));
  assert.ok(!Object.hasOwn(classic, 'portrait'));
});
