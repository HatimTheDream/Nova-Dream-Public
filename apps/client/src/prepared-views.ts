import type { Snapshot } from '../../../packages/domain/contracts';
import { addDays, type CalendarRange } from '../../../packages/domain/calendar';
import { dayInZone } from '../../../packages/domain/tasks';
import { calendarWindowIdentity } from './calendar-window';
import { ApiError, readLocal, request } from './api';

let owner = '';
const values = new Map<string, unknown>();
const identity = (snapshot: Pick<Snapshot, 'epoch' | 'deviceId'>) => `${snapshot.epoch}:${snapshot.deviceId}`;
export function readPreparedView<T>(snapshot: Pick<Snapshot, 'epoch' | 'deviceId'>, path: string): T | undefined {
  return owner === identity(snapshot) ? values.get(path) as T | undefined : undefined;
}
export function keepPreparedView(snapshot: Pick<Snapshot, 'epoch' | 'deviceId'>, path: string, value: unknown) {
  if (owner !== identity(snapshot)) { owner = identity(snapshot); values.clear(); }
  values.set(path, value);
  if (values.size > 64) values.delete(values.keys().next().value!);
}
export function calendarViewRange(day: string, timezone: string): CalendarRange {
  const first = day.slice(0, 8) + '01';
  const from = addDays(first, -new Date(first + 'T12:00:00Z').getUTCDay());
  return { from, to: addDays(from, 42), timezone };
}
export const calendarReadPath = (range: CalendarRange) => `calendar/state?${new URLSearchParams(range)}`;
// Only the optional, read-only previews may fall back to a cold load. The
// initial workspace, Inbox, access checks and client updates stay mandatory.
function temporary(error: unknown) {
  return error instanceof DOMException && error.name === 'TimeoutError'
    || error instanceof ApiError && [502, 503, 504].includes(error.status ?? 0)
      && ['host_unavailable', 'temporarily_unavailable', 'service_unavailable', 'request_failed'].includes(error.code);
}

export async function prepareInitialViews(snapshot: Snapshot, signal: AbortSignal, saveData = false) {
  // Inbox also uses this local identity to isolate drafts in duplicated tabs.
  const window = await calendarWindowIdentity();
  signal.throwIfAborted();
  values.clear();
  if (saveData) return;
  const saved = readLocal<{day?:string}>(`e3:original-calendar-view:${snapshot.deviceId}:${window.id}`)
    ?? readLocal<{day?:string}>(`e3:calendar:${snapshot.deviceId}:${window.id}`);
  const range = calendarViewRange(saved?.day ?? dayInZone(snapshot.layout.value.timezone), snapshot.layout.value.timezone);
  const results = await Promise.all(['profile/progress', 'agents/hub?archived=false', calendarReadPath(range)].map(async path => {
    let value: { epoch?: string; deviceId?: string; agents?: unknown; roster?: unknown; layout?: { rooms?: unknown } };
    try {
      value = await request(path, undefined, signal, 3000);
    } catch (error) {
      if (temporary(error)) return { path };
      throw error;
    }
    // Team does not normally report these fields. When present they must agree.
    const calendar = path.startsWith('calendar/');
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        ((calendar || path === 'profile/progress' || 'epoch' in value) && value.epoch !== snapshot.epoch) ||
        ((calendar || 'deviceId' in value) && value.deviceId !== snapshot.deviceId)) {
      throw Error('The workspace changed while preparing its views.');
    }
    if (path.startsWith('agents/') && (!Array.isArray(value.agents) || !Array.isArray(value.roster) || !Array.isArray(value.layout?.rooms))) {
      throw Error('Team data is incomplete.');
    }
    return { path, value };
  }));
  // A failed sibling or an abandoned workspace must never replace the new cache.
  signal.throwIfAborted();
  for (const { path, value } of results) {
    if (value) keepPreparedView(snapshot, path, value);
  }
}
