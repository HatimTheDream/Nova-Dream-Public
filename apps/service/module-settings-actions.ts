import { z } from 'zod';
import { appIconSchema, layoutSchema } from '../../packages/domain/contracts.js';
import type { Operation } from './module-actions.js';
import { Fault, type Store } from './store.js';

// An omitted icon must keep its previous value. The complete layout schema
// supplies an initial default, which is inappropriate for a partial edit.
const changeSettings = z
  .object({
    expectedRevision: z.number().int().positive(),
    changes: z
      .object({ ...layoutSchema.shape, appIcon: appIconSchema })
      .partial()
      .strict()
      .refine((changes) => Object.keys(changes).length > 0, 'Choose at least one setting.'),
  })
  .strict();

/** Authorization is checked by ModuleActions on both discovery and application.
 * Capture the merge exactly once, so a lost reply reuses the same store receipt. */
export function createSettingsOperations(store: Store): Record<string, Operation> {
  return {
    'settings.read': {
      title: 'Read shared app settings and their current revision',
      module: 'Settings',
      schema: z.object({}).strict(),
      read: () => ({
        settings: store.readEntity('layout', 'layout'),
        instructions:
          'Use settings.save with the revision and only the requested changes. Check the saved result before reporting success.',
      }),
    },
    'settings.save': {
      title: 'Change shared theme, icon, timezone, navigation or Home settings',
      module: 'Settings',
      write: true,
      schema: changeSettings,
      capture(input, _owner, rememberBefore) {
        const current = store.readEntity('layout', 'layout');
        if (!current || current.revision !== input.expectedRevision) {
          throw new Fault(409, 'revision_conflict', 'Read the current settings before changing them.');
        }
        // Save just the affected values from this exact revision, before an automatic
        // change or a later edit makes the old values unavailable to the reviewer.
        const keys = Object.keys(input.changes) as (keyof typeof current.value)[];
        rememberBefore?.(Object.fromEntries(keys.map(key => [key, current.value[key]])));
        return { ...input, value: layoutSchema.parse({ ...current.value, ...input.changes }) };
      },
      preview: (input) => input.changes,
      run: (action) =>
        store.mutate(action.deviceId, {
          requestId: action.id,
          epoch: action.epoch,
          kind: 'layout',
          entityId: 'layout',
          expectedRevision: action.input.expectedRevision as number,
          payload: action.input.value,
        }),
    },
  };
}
