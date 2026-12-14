import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { milestones, releaseTitle, buildLabel } from '../apps/client/src/release-title.ts';
import titles from '../docs/update-titles.json' with { type: 'json' };
import { recordedDate, releaseCaption } from './release-caption.mjs';
import { changelogEntries } from './github-release.mjs';

const numeric = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const byNumber = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const read = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

export function namedHistory(source, builds, { version, buildVersion }) {
  const entries = changelogEntries(source);
  if (!entries.get(version)?.body || !numeric.test(buildVersion)) throw Error('Missing current changelog or build');
  let previous = -1;
  const covered = new Set();
  for (const [major, first, last, label] of milestones) {
    if (!/^(0|[1-9]\d*)(?:\.[1-9])?(?: [A-Z][a-z]{1,14})?$/.test(label) || first > last || parseFloat(label) <= previous)
      throw Error('Choose a new generation or a single decimal milestone');
    previous = parseFloat(label);
    for (let i = first; i <= last; i++) {
      const range = major + '.' + i;
      if (covered.has(range)) throw Error('Duplicate coverage for ' + range);
      covered.add(range);
    }
  }
  const pairs = new Map(Object.entries(builds));
  const current = pairs.get(version) ?? [];
  if (!current.includes(buildVersion)) {
    if (current.length || [...pairs.values()].some(ids => ids.includes(buildVersion))) throw Error('Review conflicting build identity');
    pairs.set(version, [buildVersion]);
  }
  const used = new Map();
  for (const [key, ids] of pairs) {
    if (!numeric.test(key) || !Array.isArray(ids) || !ids.length || ids.some(id => !numeric.test(id)) || new Set(ids).size !== ids.length)
      throw Error('Invalid build history for ' + key);
    for (const id of ids) used.set(id, (used.get(id) ?? 0) + 1);
  }
  const changelog = source.replace(/^## \[(\d+\.\d+\.\d+)\]([^\n]*)$/gm, (heading, key, suffix) => {
    releaseCaption(key, suffix);
    const alias = ' · ' + releaseTitle(key) + ' — ' + titles[key];
    if (suffix.endsWith(alias)) return heading;
    if (suffix.includes(' · Nova ')) throw Error('Existing alias differs for ' + key);
    return heading + alias;
  });
  const versions = [...new Set([...entries.keys(), ...pairs.keys()])].sort(byNumber);
  const records = versions.filter(key => pairs.has(key)).map(key => '  "' + key + '": ' + JSON.stringify(pairs.get(key)));
  const index = [
    '# Nova Dream release history', '',
    'Look up a generation, title, date, version or build. Every update has its own title. Small fixes keep the same generation. The number on a build counts internal revisions, including previews.',
    'Earlier names are retrospective. This index includes development and unreleased work. A record does not establish installation or publication. See the [changelog](../CHANGELOG.md) for dates, status and changes.', '',
    'Builds come from matching package and release metadata or explicit historical version/build records. A dash means no verified pairing. Multiple builds can share a version. A shared build number needs its version to identify it.', '',
    'Dates come from changelog headings. Where absent, the first verified source date (UTC) is marked separately. These dates are independent of release publication times. In a build such as 1.0.428 the fixed prefix leaves 428 as the build counter.', '',
    '| Name | Exact version | Exact build | Record | Update | Date | Build label |', '| --- | --- | --- | --- | --- | --- | --- |',
  ];
  const usedTitles = new Set();
  for (const key of versions.reverse()) {
    const suffix = entries.get(key)?.suffix ?? '';
    releaseCaption(key, suffix);
    const date = recordedDate(key, suffix);
    const title = titles[key];
    if (usedTitles.has(title.toLowerCase())) throw Error('Choose a distinct title for ' + key);
    usedTitles.add(title.toLowerCase());
    const ids = pairs.get(key);
    const notes = [];
    if (!entries.has(key)) notes.push('Build record only');
    if (!ids) notes.push('Changelog only');
    if (ids?.length > 1) notes.push('Multiple builds');
    if (ids?.some(id => used.get(id) > 1)) notes.push('Shared build number');
    if (date && !suffix.includes(date)) notes.push('Source date UTC');
    if (/unreleased/i.test(suffix)) notes.push('Unreleased');
    index.push('| ' + [releaseTitle(key), key, ids?.join(', ') ?? '—', notes.join(' · ') || 'Changelog and build',
      title, date || '—', ids?.map(buildLabel).join(', ') ?? '—'].join(' | ') + ' |');
  }
  const date = recordedDate(version, entries.get(version).suffix);
  if (!date) throw Error('Record the date of the current update');
  const update = { version, title: titles[version], date: releaseCaption(version, date).split(' · ').at(-1) };
  return {
    'CHANGELOG.md': changelog,
    'docs/current-update.json': JSON.stringify(update, null, 2) + '\n',
    'docs/release-builds.json': '{\n' + records.join(',\n') + '\n}\n',
    'docs/RELEASE-HISTORY.md': index.join('\n') + '\n',
  };
}

export function checkNames(write = false) {
  const release = JSON.parse(read('release.json'));
  const files = namedHistory(read('CHANGELOG.md'), JSON.parse(read('docs/release-builds.json')), release);
  const readme = read('README.md'), section = /<!-- nova-update -->\n[^\n]+\n<!-- \/nova-update -->/;
  if (!section.test(readme)) throw Error('Missing Nova update heading in README');
  const entry = changelogEntries(files['CHANGELOG.md']).get(release.version);
  const caption = releaseCaption(release.version, entry.suffix);
  files['README.md'] = readme.replace(section, '<!-- nova-update -->\n**' + caption + '**\n<!-- /nova-update -->');
  for (const [file, output] of Object.entries(files)) {
    if (write) writeFileSync(file, output);
    else if (read(file) !== output) throw Error('Run npm run version:names -- --write to refresh ' + file);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) checkNames(process.argv[2] === '--write');
