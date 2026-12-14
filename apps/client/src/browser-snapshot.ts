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
