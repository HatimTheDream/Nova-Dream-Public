import { validBrowserUrl } from '../../../packages/domain/work-input';

/** Page content is untrusted. Keep it as plain text, never a command. Only
 * offer unambiguous numeric or role references for a user-requested scroll. */
export function indexBrowserSnapshot(text?: string) {
  const lines = text?.split('\n') ?? [];
  const seen = new Set<string>();
  const controls = new Map<string, string>();

  for (const line of lines) {
    const markers = [...line.matchAll(/\[ref=(e?\d{1,8})\]/g)];
    for (const [, ref] of markers) {
      if (seen.has(ref)) {
        controls.delete(ref);
        continue;
      }
      seen.add(ref);
      if (markers.length === 1 && /^\s*-\s+[a-z]+\s/.test(line) && controls.size < 400)
        controls.set(ref, line);
    }
  }
  return { lines, controls };
}

/** Display common snapshot lines as prose. Unknown syntax stays verbatim.
 * Keep the original line and references for filtering and scroll validation. */
export function readableBrowserLine(line: string) {
  const content = line.trim().replace(/^- +/, '');
  if (content.startsWith('paragraph: ')) return content.slice(11);
  const match = /^(heading|link|button|textbox|paragraph) "([^"]+)"(?: \[level=\d+\])?(?: \[ref=e?\d{1,8}\])?$/.exec(content);
  if (!match) return line;
  const [, role, label] = match;
  return role === 'heading' || role === 'paragraph'
    ? label
    : role[0].toUpperCase() + role.slice(1) + ' · ' + label;
}

/** Limit the excerpt to a single, readable label. Leave out form fields,
 * raw snapshot syntax, control characters, URL paths and query strings. */
export function browserQuote(url: string, line?: string) {
  if (!line || !validBrowserUrl(url) || !/^\s*- +(heading|link|button|paragraph) "/.test(line)) return;
  const label = readableBrowserLine(line);
  if (label === line || label.length > 600 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(label)) return;
  return `From ${new URL(url).origin}\n> ${label}`;
}
