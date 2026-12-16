import { defaultMascotAppearance, defaultPortrait, type MascotAppearance, type PortraitDetails } from '../../../../../packages/domain/mascot-appearance';
import { creatorColors } from './creator-state';

type Styling = Pick<MascotAppearance, 'face' | 'pattern' | 'outfit' | 'glasses'>;
type Palette = Pick<MascotAppearance, typeof creatorColors[number]>;

// Keep the original close-up combinations available without adding portrait fields.
function look(name: string, styling: Styling, colors: Palette) {
  return { name, appearance: { ...styling, ...colors } };
}
export const creatorLooks = [
  { name: 'Original', appearance: { ...defaultMascotAppearance } },
  look('Meadow', { face: 'cheerful', pattern: 'blaze', outfit: 'knit', glasses: 'round' },
    { fur: '#fff1d7', eyes: '#36766a', markings: '#218476', clothing: '#20665d', accent: '#f2ab48', glassesColor: '#343339' }),
  look('Sunrise', { face: 'playful', pattern: 'bands', outfit: 'bomber', glasses: 'none' },
    { fur: '#fce4bb', eyes: '#388793', markings: '#d56339', clothing: '#255971', accent: '#ffc253', glassesColor: '#4e3042' }),
  look('Iris', { face: 'curious', pattern: 'rosettes', outfit: 'turtleneck', glasses: 'cat-eye' },
    { fur: '#f5eaf7', eyes: '#8f62b6', markings: '#79559f', clothing: '#583c7d', accent: '#cdaaec', glassesColor: '#392750' }),
  look('Harbor', { face: 'confident', pattern: 'mask', outfit: 'raincoat', glasses: 'none' },
    { fur: '#e5f5fa', eyes: '#366b9a', markings: '#3879aa', clothing: '#e69a24', accent: '#ffe188', glassesColor: '#193c56' }),
  look('Blossom', { face: 'delighted', pattern: 'freckles', outfit: 'overalls', glasses: 'none' },
    { fur: '#ffe8e4', eyes: '#994561', markings: '#c84565', clothing: '#913351', accent: '#f6a4b2', glassesColor: '#713044' }),
  look('Biscuit', { face: 'warm', pattern: 'ticked', outfit: 'scarf', glasses: 'panto' },
    { fur: '#f3d7ac', eyes: '#956326', markings: '#976039', clothing: '#483036', accent: '#ae3839', glassesColor: '#573627' }),
  look('Graphite', { face: 'focused', pattern: 'chevrons', outfit: 'hoodie', glasses: 'square' },
    { fur: '#e9eff2', eyes: '#30837d', markings: '#45576b', clothing: '#314556', accent: '#54c7b3', glassesColor: '#233548' }),
];

const signatures: Record<string, Partial<PortraitDetails>> = {
  Original: {},
  Meadow: { ears: 'round', cheeks: 'round', hair: 'flick', build: 'round', accessory: 'sprout' },
  Sunrise: { ears: 'tilted', cheeks: 'swept', hair: 'crest', build: 'broad', accessory: 'headphones' },
  Iris: { ears: 'tall', cheeks: 'tapered', hair: 'bun', build: 'slim', accessory: 'star' },
  Harbor: { ears: 'wide', cheeks: 'ruff', hair: 'natural', build: 'broad', accessory: 'beret', accessoryColor: '#214968' },
  Blossom: { ears: 'kit', cheeks: 'cloud', hair: 'buns', build: 'round', accessory: 'flower' },
  Biscuit: { ears: 'folded', cheeks: 'smooth', hair: 'curls', build: 'balanced' },
  Graphite: { ears: 'notched', cheeks: 'square', hair: 'sweep', build: 'slim', accessory: 'hoops' },
};
export const portraitLooks = creatorLooks.map(({ name, appearance }) => ({
  name, appearance: { ...appearance, portrait: { ...defaultPortrait, ...signatures[name] } },
}));

export function paletteOf(appearance: MascotAppearance): Palette {
  const { fur, eyes, markings, clothing, accent, glassesColor } = appearance;
  return { fur, eyes, markings, clothing, accent, glassesColor };
}

export function samePalette(a: MascotAppearance, b: MascotAppearance) {
  return creatorColors.every(field => a[field] === b[field]);
}
