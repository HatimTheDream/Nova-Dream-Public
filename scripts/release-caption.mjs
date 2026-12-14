import { releaseTitle } from '../apps/client/src/release-title.ts';
import titles from '../docs/update-titles.json' with { type: 'json' };
import sourceDates from '../docs/source-dates.json' with { type: 'json' };

export function recordedDate(version, suffix = '') {
  const date = /\b\d{4}-\d{2}-\d{2}\b/.exec(suffix)?.[0] ?? sourceDates[version];
  if (!date) return '';
  if (new Date(date).toISOString().slice(0, 10) !== date) throw Error('Invalid update date for ' + version);
  return date;
}

export function releaseCaption(version, suffix = '') {
  const family = releaseTitle(version), title = titles[version];
  if (family === version) throw Error('Assign a short release name for ' + version);
  if (!title || !/^[A-Za-z0-9][A-Za-z0-9&’' /.+()-]{1,65}$/.test(title)) throw Error('Assign a descriptive update title for ' + version);
  const date = recordedDate(version, suffix);
  const label = date && new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return family + ' — ' + title + (label ? ' · ' + label : '');
}
