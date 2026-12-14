// Prevent overlapping submissions in this page and, where supported, sibling windows.
const active = new Set<string>();
export async function withLocalLock(key: string, inUse: string, work: () => Promise<void>) {
  if (active.has(key)) throw Error(inUse);
  active.add(key);
  try {
    if (typeof navigator === 'undefined' || !navigator.locks) return await work();
    await navigator.locks.request(key, { ifAvailable: true }, async lock => {
      if (!lock) throw Error(inUse);
      await work();
    });
  } finally {
    active.delete(key);
  }
}
