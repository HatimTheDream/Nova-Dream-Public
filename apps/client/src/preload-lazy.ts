import { createElement, lazy as reactLazy, type ComponentType, type ComponentProps } from 'react';

export function createModuleRegistry() {
  const entries: { load(): Promise<unknown>; ready(): boolean }[] = [];
  function lazy<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
    let component: T | undefined, pending: Promise<{ default: T }> | undefined;
    const preload = (): Promise<{ default: T }> =>
      (pending ??= load()
        .then((result) => {
          component = result.default;
          return result;
        })
        .catch((error) => {
          // React remembers a rejected lazy import. A retry needs a new
          // wrapper, while an already loaded editor keeps its identity.
          pending = undefined;
          selected = undefined;
          Deferred = reactLazy(preload);
          throw error;
        }));
    entries.push({ load: preload, ready: () => !!component });
    let Deferred = reactLazy(preload);
    // Keep one component identity after the first render. A later load must
    // not unmount a form being edited inside the Suspense boundary.
    let selected: typeof Deferred | T | undefined;
    function PreparedModule(props: ComponentProps<T>) {
      selected ??= component ?? Deferred;
      return createElement(selected, props);
    }
    return Object.assign(PreparedModule, { preload });
  }
  async function prepare(report: (completed: number, total: number) => void = () => {}) {
    // Imported modules can register further lazy children. Finish every wave.
    for (;;) {
      const remaining = entries.filter((entry) => !entry.ready());
      report(entries.length - remaining.length, entries.length);
      if (!remaining.length) return;
      await Promise.all(
        remaining.map(async (entry) => {
          await entry.load();
          report(entries.filter((entry) => entry.ready()).length, entries.length);
        })
      );
    }
  }
  return { lazy, prepare };
}
const registry = createModuleRegistry();
export const lazy = registry.lazy;
export const preloadModules = registry.prepare;
