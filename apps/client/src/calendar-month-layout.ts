export const monthEventGeometry = { event: 24, more: 24, gap: 2, maximum: 3 };

/** Keep complete rows and reserve room for the count whenever any event is hidden. */
export function monthEventLayout(count: number, availableHeight: number) {
  const total = Math.max(0, Math.floor(count));
  const height = Number.isFinite(availableHeight) ? Math.max(0, availableHeight) : 0;
  const { event, more, gap, maximum } = monthEventGeometry;
  for (let visible = Math.min(total, maximum); visible >= 0; visible--) {
    const hidden = total - visible;
    const needed = visible * event + (hidden ? more : 0) + Math.max(0, visible + Number(hidden > 0) - 1) * gap;
    if (needed <= height) return { visible, hidden, inlineOverflow: false };
  }
  return { visible: 0, hidden: total, inlineOverflow: total > 0 };
}

/** Below 96px per column a title competes with the time and is often
 * reduced to one syllable. Use the full agenda outside the grid. */
export const compactMonth = (gridWidth: number) => gridWidth > 0 && gridWidth < 7 * 96;

export function monthFocusIndex(index: number, key: string, count: number) {
  if (index < 0 || index >= count) return;
  const start = index - index % 7;
  if (key === 'Home') return start;
  if (key === 'End') return Math.min(count - 1, start + 6);
  const delta = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : key === 'ArrowUp' ? -7 : key === 'ArrowDown' ? 7 : 0;
  if (delta) return Math.max(0, Math.min(count - 1, index + delta));
}
