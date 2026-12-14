import type { Snapshot } from '../../../packages/domain/contracts';

type Scope = Pick<Snapshot, 'epoch' | 'deviceId'>;
type Hint = { owner: string; route: string; visits: number };
const key = 'e3:warmup';
const owner = (scope: Scope) => scope.epoch + ':' + scope.deviceId;

function previous(scope: Scope): Hint | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (value?.owner === owner(scope) && typeof value.route === 'string') return value;
  } catch {
    /* No storage means no prediction. */
  }
}

/** Keep exactly one hint in this tab. The owner and route are sufficient.
 * Never retain titles, prompts, content, or the route history. */
export function visited(scope: Scope, route: string) {
  if (['home', 'tasks', 'inbox'].includes(route)) return;
  const last = previous(scope);
  const visits = last?.route === route ? 2 : 1;
  if (last?.route === route && last.visits === visits) return;
  try {
    sessionStorage.setItem(key, JSON.stringify({ owner: owner(scope), route, visits }));
  } catch {
    /* A prediction is optional. */
  }
}

export function warmFrequentView(
  scope: Scope,
  modules: Record<string, { preload(): Promise<unknown> }>,
  saveData = false
) {
  if (saveData) return;
  const last = previous(scope);
  if (last?.visits !== 2 || !Object.hasOwn(modules, last.route)) return;
  // A failed prediction must not keep the workspace behind its loading screen.
  void modules[last.route].preload().catch(() => {});
}
