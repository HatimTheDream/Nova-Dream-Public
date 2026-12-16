import { resolveSquareLynxAppearance } from './square-lynx.js';

export const MASCOT_CATALOG = 'nova-mascot-3' as const;
export const PORTRAIT_CATALOG = 'nova-mascot-4' as const;
const legacyMascotCatalog = 'nova-mascot-1';

/** Frozen revision 1/2 IDs; opening an older recipe never upgrades its shape. */
export const originalMascotOptions = Object.freeze({
  face: Object.freeze(['classic', 'bright', 'calm', 'focused', 'curious', 'cheerful', 'gentle', 'confident'] as const),
  pattern: Object.freeze(['signature', 'freckles', 'blaze', 'rosettes', 'mask', 'patches', 'bands', 'solid'] as const),
  outfit: Object.freeze(['suit', 'knit', 'shirt', 'hoodie', 'cardigan', 'vest', 'turtleneck', 'utility'] as const),
  glasses: Object.freeze(['none', 'round', 'square', 'browline'] as const),
});

export const mascotOptions = Object.freeze({
  face: Object.freeze([...originalMascotOptions.face, 'alert', 'dreamy', 'playful', 'thoughtful', 'determined', 'warm', 'skeptical', 'bashful', 'delighted', 'serene', 'mischievous', 'adventurous'] as const),
  pattern: Object.freeze([...originalMascotOptions.pattern, 'ticked', 'lynx-spots', 'chevrons', 'dappled', 'contour', 'cap', 'tearline', 'mosaic', 'sable', 'ripple', 'crown', 'pinstripe'] as const),
  outfit: Object.freeze([...originalMascotOptions.outfit, 'polo', 'bomber', 'henley', 'denim', 'varsity', 'blazer', 'vneck', 'raincoat', 'scarf', 'tuxedo', 'track', 'overalls'] as const),
  glasses: Object.freeze([...originalMascotOptions.glasses, 'aviator', 'cat-eye', 'oval', 'hexagon', 'octagon', 'club-round', 'wayfarer', 'rectangle', 'panto', 'navigator', 'rimless', 'half-rim', 'sport', 'shield', 'horn-rim', 'keyhole'] as const),
});

export type MascotAppearance = {
  face: typeof mascotOptions.face[number];
  pattern: typeof mascotOptions.pattern[number];
  outfit: typeof mascotOptions.outfit[number];
  glasses: typeof mascotOptions.glasses[number];
  fur: string;
  markings: string;
  eyes: string;
  clothing: string;
  accent: string;
  glassesColor: string;
};

// Only characters with an explicit portrait store these choices. Revisions
// 1–3 retain their exact keys, including the original six-color palette.
export const portraitOptions = Object.freeze({
  ears: Object.freeze(['lynx', 'round', 'tall', 'folded', 'wide', 'notched', 'kit', 'tilted'] as const),
  hair: Object.freeze(['natural', 'flick', 'sweep', 'curls', 'bob', 'crest', 'bun', 'buns'] as const),
  cheeks: Object.freeze(['tufted', 'smooth', 'round', 'ruff', 'swept', 'cloud', 'square', 'tapered'] as const),
  build: Object.freeze(['balanced', 'slim', 'broad', 'round'] as const),
  accessory: Object.freeze(['none', 'headphones', 'bow', 'flower', 'star', 'beret', 'sprout', 'hoops'] as const),
});
export type PortraitChoice = keyof typeof portraitOptions;
export type PortraitDetails = {
  [K in PortraitChoice]: typeof portraitOptions[K][number];
} & {
  /** A null tint follows markings or clothing accents when the palette changes. */
  hairColor: string | null;
  accessoryColor: string | null;
};
export type CharacterAppearance = MascotAppearance & { portrait?: PortraitDetails };
export const defaultPortrait: Readonly<PortraitDetails> = Object.freeze({
  ears: 'lynx', hair: 'natural', cheeks: 'tufted', build: 'balanced', accessory: 'none',
  hairColor: null, accessoryColor: null,
});

export const defaultMascotAppearance: Readonly<MascotAppearance> = Object.freeze({
  face: 'classic', pattern: 'signature', outfit: 'suit', glasses: 'none',
  fur: '#f7ecd6', markings: '#cf2c40', eyes: '#edac23',
  clothing: '#272930', accent: '#cf2c40', glassesColor: '#25272b',
});

export type MascotAppearanceRecord = {
  schemaVersion: 1;
  catalogRevision: typeof MASCOT_CATALOG | typeof PORTRAIT_CATALOG;
  appearance: CharacterAppearance;
};

const portraitKeys = Object.keys(portraitOptions) as PortraitChoice[];
const tintKeys = ['hairColor', 'accessoryColor'] as const;
const choiceKeys = ['face', 'pattern', 'outfit', 'glasses'] as const;
const legacyColorKeys = ['fur', 'markings', 'eyes', 'clothing', 'accent'] as const;
const colorKeys = [...legacyColorKeys, 'glassesColor'] as const;
const envelopeKeys = ['schemaVersion', 'catalogRevision', 'appearance'];
const colorPattern = /^#[a-f\d]{6}$/i;

/** Inspect data properties without invoking getters, including on malformed
 * in-memory records. JSON-like objects may have a null prototype. */
function dataFields(source: unknown): Record<string, PropertyDescriptor> | undefined {
  if (!source || typeof source !== 'object') return undefined;
  try {
    if (Array.isArray(source)) return undefined;
    const prototype = Object.getPrototypeOf(source);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const fields = Object.getOwnPropertyDescriptors(source);
    for (const key of Reflect.ownKeys(fields)) {
      if (typeof key !== 'string' || key === '__proto__' || key === 'constructor' || key === 'prototype' ||
          !Object.hasOwn(fields[key], 'value')) return undefined;
    }
    return fields;
  } catch {
    // Revoked proxies and throwing reflection traps are invalid input too.
    return undefined;
  }
}

function hasExactly(fields: Record<string, PropertyDescriptor>, keys: readonly string[]): boolean {
  return Object.keys(fields).length === keys.length && keys.every(key => Object.hasOwn(fields, key));
}

function parsePortrait(input: unknown): PortraitDetails | undefined {
  const fields = dataFields(input);
  if (!fields || !hasExactly(fields, [...portraitKeys, ...tintKeys])) return;
  const result = { ...defaultPortrait };
  for (const key of portraitKeys) {
    const value: unknown = fields[key].value;
    if (typeof value !== 'string' || !(portraitOptions[key] as readonly string[]).includes(value)) return;
    Object.assign(result, { [key]: value });
  }
  for (const key of tintKeys) {
    const value: unknown = fields[key].value;
    if (value === null) continue;
    if (typeof value !== 'string' || value.length !== 7 || !colorPattern.test(value)) return;
    result[key] = value.toLowerCase();
  }
  return result;
}

/** A safe editable value: missing or invalid fields use the original look.
 * Saved records use stricter validation below rather than silently repairing. */
export function normalizeMascotAppearance(input: unknown): CharacterAppearance {
  const appearance: CharacterAppearance = { ...defaultMascotAppearance };
  const fields = dataFields(input);
  if (!fields) return appearance;
  for (const key of choiceKeys) {
    const value: unknown = fields[key]?.value;
    if (typeof value === 'string' && (mascotOptions[key] as readonly string[]).includes(value)) {
      // The key's own catalog, rather than another choice's catalog, validated it.
      Object.assign(appearance, { [key]: value });
    }
  }
  for (const key of colorKeys) {
    const value: unknown = fields[key]?.value;
    if (typeof value === 'string' && value.length === 7 && colorPattern.test(value)) appearance[key] = value.toLowerCase();
  }
  const portrait = parsePortrait(fields.portrait?.value);
  if (portrait) appearance.portrait = portrait;
  return appearance;
}

export function createMascotAppearance(input: unknown = defaultMascotAppearance): MascotAppearanceRecord {
  const appearance = normalizeMascotAppearance(input);
  return { schemaVersion: 1, catalogRevision: appearance.portrait ? PORTRAIT_CATALOG : MASCOT_CATALOG, appearance };
}

export function resolveMascotAppearance(source: unknown):
  { status: 'ready'; appearance: CharacterAppearance; source: unknown } |
  { status: 'unconfigured' | 'invalid' | 'unsupported'; source: unknown } {
  if (source == null) return { status: 'unconfigured', source };
  const fields = dataFields(source);
  if (!fields) return { status: 'invalid', source };
  const catalog = fields.catalogRevision?.value as unknown;
  const fullPortrait = catalog === PORTRAIT_CATALOG;
  if (fields.schemaVersion?.value !== 1 || (!fullPortrait && catalog !== MASCOT_CATALOG && catalog !== 'nova-mascot-2' && catalog !== legacyMascotCatalog)) {
    return { status: 'unsupported', source };
  }
  if (!hasExactly(fields, envelopeKeys)) return { status: 'invalid', source };
  const appearance = fields.appearance.value as unknown;
  const choices = dataFields(appearance);
  // Version 1 keeps its exact saved shape. The editable/rendered copy alone
  // receives the original frame ink; opening a record never migrates it.
  const savedColorKeys = catalog === legacyMascotCatalog ? legacyColorKeys : colorKeys;
  const savedOptions = fullPortrait || catalog === MASCOT_CATALOG ? mascotOptions : originalMascotOptions;
  const keys = [...choiceKeys, ...savedColorKeys, ...(fullPortrait ? ['portrait'] : [])];
  if (!choices || !hasExactly(choices, keys)) return { status: 'invalid', source };
  if (fullPortrait && !parsePortrait(choices.portrait.value)) return { status: 'invalid', source };
  for (const key of choiceKeys) {
    const value: unknown = choices[key].value;
    if (typeof value !== 'string' || !(savedOptions[key] as readonly string[]).includes(value)) {
      return { status: 'invalid', source };
    }
  }
  for (const key of savedColorKeys) {
    const value: unknown = choices[key].value;
    if (typeof value !== 'string' || value.length !== 7 || !colorPattern.test(value)) return { status: 'invalid', source };
  }
  return { status: 'ready', appearance: normalizeMascotAppearance(appearance), source };
}

const legacyPatterns = { stripes: 'signature', spots: 'freckles', blaze: 'blaze', solid: 'solid' } as const;
const legacyFaces = { bold: 'classic', sharp: 'focused', soft: 'gentle', calm: 'calm' } as const;
const legacyMarkings = { red: '#cf2e3b', teal: '#1f9e8e', purple: '#7a5af8', gold: '#d9a41b' } as const;

/** Convert only for the editor. Merely opening it must not write a migration:
 * callers keep the original source/renderer until the user chooses a change. */
export function editableMascotAppearance(source: unknown): CharacterAppearance {
  const resolved = resolveMascotAppearance(source);
  if (resolved.status === 'ready') return resolved.appearance;
  const fields = dataFields(source);
  if (!fields || !hasExactly(fields, ['schemaVersion', 'catalogRevision', 'avatarId'])) {
    return { ...defaultMascotAppearance };
  }
  const legacy = resolveSquareLynxAppearance({
    schemaVersion: fields.schemaVersion.value as unknown,
    catalogRevision: fields.catalogRevision.value as unknown,
    avatarId: fields.avatarId.value as unknown,
  });
  if (legacy.status !== 'ready') return { ...defaultMascotAppearance };
  const modules = legacy.modules;
  return {
    face: legacyFaces[modules.face],
    pattern: legacyPatterns[modules.pattern],
    outfit: modules.clothing === 'tie' ? 'suit' : 'shirt',
    glasses: 'none',
    glassesColor: defaultMascotAppearance.glassesColor,
    fur: '#f6e9d2',
    markings: legacyMarkings[modules.colorway],
    eyes: '#e8a020',
    clothing: modules.clothing === 'tie' ? '#232327' : '#2e3d5c',
    accent: legacyMarkings[modules.colorway],
  };
}
