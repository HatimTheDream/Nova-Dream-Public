import type { Snapshot } from '../../../packages/domain/contracts';

type Check = 'read' | 'copy' | 'memory';
type Finding = { check: Check; at: number; ok: boolean };
const empty = () => ({ checked: 0, repairs: [] as Finding[], skipped: 0, held: 0 });
let report = empty(),
  owner = '';
const listeners = new Set<() => void>();
function publish(change: Partial<typeof report>) {
  report = { ...report, ...change };
  listeners.forEach((fn) => fn());
}

// Bounded diagnostics in this window, with no app data, paths or exception messages.
export const maintenance = {
  read: () => report,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  reset() {
    owner = '';
    publish(empty());
  },
  record(check: Check, ok: boolean) {
    const last = report.repairs[0];
    if (!ok && last?.check === check && !last.ok) return;
    publish({ repairs: [{ check, at: Date.now(), ok }, ...report.repairs.slice(0, 5)] });
  },
  held(chars: number, trimmed: boolean) {
    if (report.held !== chars) publish({ held: chars });
    if (trimmed) this.record('memory', true);
  },
};

export function usableCopy(value: Snapshot | undefined): value is Snapshot {
  return (
    !!value?.layout?.value &&
    !!value.epoch &&
    !!value.deviceId &&
    Number.isSafeInteger(value.cursor) &&
    !!value.capabilities &&
    [value.tasks, value.projects, value.drafts].every(Array.isArray)
  );
}

/** Only an authorized desktop can read the offline copy. Update that
 * derived value after acceptance, leaving requests and drafts alone. */
export function maintainSnapshot(next: Snapshot, desktop: boolean) {
  const scope = next.epoch + ':' + next.deviceId;
  if (owner && owner !== scope) publish({ ...empty(), held: report.held });
  owner = scope;
  publish({ checked: Date.now() });
  if (!desktop || !usableCopy(next)) return;
  const key = 'e3:snapshot';
  try {
    const existing = localStorage.getItem(key),
      fresh = JSON.stringify(next);
    const failed = report.repairs.find((row) => row.check === 'copy')?.ok === false;
    if (existing === fresh) {
      publish({ skipped: report.skipped + 1 });
      if (failed) maintenance.record('copy', true);
      return;
    }
    let damaged = false;
    if (existing && existing !== 'null') {
      try {
        const prior = JSON.parse(existing);
        damaged = !usableCopy(prior);
        if (
          !damaged &&
          prior.epoch === next.epoch &&
          prior.deviceId === next.deviceId &&
          prior.cursor > next.cursor
        )
          return;
      } catch {
        damaged = true;
      }
    }
    localStorage.setItem(key, fresh);
    const ok = localStorage.getItem(key) === fresh;
    if (damaged || !ok || failed) maintenance.record('copy', ok);
  } catch {
    maintenance.record('copy', false);
  }
}
