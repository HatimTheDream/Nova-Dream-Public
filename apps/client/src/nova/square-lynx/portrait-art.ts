import type { MascotExpression } from './mascot-art';
import { blend, clip, dark, group, ink, layer, light, paint, path, palette, shade, type Portrait } from './portrait-ink';
import { portraitHead, portraitEars } from './portrait-head';
import { portraitHair } from './portrait-hair';
import { portraitFace } from './portrait-face';
import { portraitMarkings } from './portrait-markings';
import { portraitWardrobe } from './portrait-wardrobe';
import { portraitGlasses } from './portrait-glasses';
import { portraitAccessories } from './portrait-accessories';

/** Internal composition of a validated portrait. Colors are six-digit hex
 * values and all paths, identifiers and animation hooks come from the client. */
export function drawPortrait(a: Portrait, id: string, pose: MascotExpression, size: number) {
  const { fur, trim } = palette(a);
  const backdrop = blend(trim, '#fff9ee', .76);
  const defs = shade(id + '-bg', light(backdrop, .52), blend(backdrop, trim, .15)) +
    shade(id + '-coat', light(fur, .28), blend(fur, trim, .08)) +
    shade(id + '-iris', dark(a.eyes, .34), light(a.eyes, .32)) +
    shade(id + '-cloth', light(a.clothing, .12), blend(a.clothing, ink, .18));
  const hair = portraitHair(a);
  const accessories = portraitAccessories(a);
  const bangs = ['sweep', 'curls', 'bob', 'bun', 'buns'].includes(a.portrait.hair);
  const forehead = !['cap', 'patches', 'sable', 'mask'].includes(a.pattern);
  const markings = portraitMarkings(a);
  const pattern = bangs && forehead
    ? clip(id + '-hairline', 'M0 141H400V310H0Z', markings)
    : markings;
  const head = accessories.back + hair.back + portraitEars(a) + portraitHead(a, id, pattern) +
    portraitFace(a, pose, id) + hair.front + portraitGlasses(a, id) + accessories.front;
  const sparkle = path('M0 -21Q2 -3 17 0Q2 3 0 21Q-3 3 -17 0Q-3 -3 0 -21Z', '#ffec9c', '#a36717', 2.5);
  const accents = pose === 'celebrate' || pose === 'wink'
    ? layer('flash', group(sparkle, 'translate(38 292)')) +
      layer('flash', group(sparkle, 'translate(369 264) scale(.74)'))
    : '';
  const label = [a.face + ' Nova lynx', a.pattern + ' markings', a.outfit, pose].join(', ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="${size}" height="${size}" class="lynx-portrait" data-pose="${pose}" role="img" aria-label="${label}">
    <defs>${defs}</defs>
    <rect width="400" height="400" fill="${paint(id + '-bg')}"/>
    ${portraitWardrobe(a, id)}${layer('head', head)}${accents}
  </svg>`;
}
