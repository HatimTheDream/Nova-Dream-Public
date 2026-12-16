// [technical major, first minor, last minor, display generation]. Release
// milestones are editorial. Patches share the family but have their own titles.
export const milestones: readonly (readonly [number, number, number, string])[] = [
  [0, 1, 9, '0.1'], [0, 10, 17, '0.2'], [0, 18, 26, '0.3'],
  [0, 27, 34, '0.4'], [0, 35, 45, '0.5'], [0, 46, 55, '0.6'],
  [0, 56, 61, '0.7'], [0, 62, 70, '0.8'], [0, 71, 75, '0.9'],
  [1, 0, 1, '1'], [1, 2, 3, '1.1'], [1, 4, 5, '1.2'],
  [1, 6, 7, '1.3'], [1, 8, 10, '1.4'], [1, 11, 13, '1.5'], [1, 14, 15, '1.6 Lynx'],
  [2, 0, 0, '2'], [2, 1, 5, '2.1'], [2, 6, 8, '2.2'],
  [2, 9, 10, '2.3'], [2, 11, 15, '2.4'], [2, 16, 20, '2.5'],
  [2, 21, 25, '2.6'], [2, 26, 28, '2.7'], [2, 29, 29, '2.8'],
  [2, 30, 30, '2.9 Connect'], [2, 31, 31, '3 Focus'], [2, 32, 41, '4.0'], [2, 42, 42, '4.1'],
];

export function releaseTitle(version: string, includeVersion = false) {
  const parts = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  const group = parts && milestones.find(([major, first, last]) =>
    major === +parts[1] && first <= +parts[2] && last >= +parts[2]);
  if (!group) return version;
  return (parseInt(group[3], 10) >= 4 ? 'Nova Dream ' : 'Nova ') + group[3] + (includeVersion ? ' (' + version + ')' : '');
}

// Only the Nova 1.0.N build series has a confirmed short counter.
export function buildLabel(build: string) {
  return build.replace(/^1\.0\.(0|[1-9]\d*)$/, 'Build $1');
}

declare const __E3_VERSION__: string;
declare const __E3_UPDATE_TITLE__: string;
declare const __E3_UPDATE_DATE__: string;
export function loadedUpdateDate(version: string) {
  return typeof __E3_UPDATE_DATE__ !== 'undefined' && version === __E3_VERSION__ ? __E3_UPDATE_DATE__ : '';
}
export function loadedUpdateTitle(version: string) {
  return typeof __E3_UPDATE_TITLE__ !== 'undefined' && version === __E3_VERSION__ ? __E3_UPDATE_TITLE__ : '';
}
