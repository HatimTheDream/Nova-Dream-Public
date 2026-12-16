import { saveRolesSchema, teamRolesSchema, type TeamRoles } from '../../packages/domain/team-roles.js';
import { Fault, type Store } from './store.js';

// A role is a chart label. It never participates in assignment or permission checks.
const key = 'workspace:team-roles';

export function readTeamRoles(store: Store): TeamRoles {
  const value = store.internalRead<TeamRoles>(key);
  if (!value || value.epoch !== store.epoch) return { epoch: store.epoch, revision: 0, matches: {} };
  return teamRolesSchema.parse(value);
}

export function saveTeamRoles(store: Store, device: string, raw: unknown) {
  const input = saveRolesSchema.parse(raw);
  const result = store.admit(device, input, { type: 'team-roles.save', ...input }, () => {
    const current = readTeamRoles(store);
    if (current.revision !== input.expectedRevision)
      throw new Fault(409, 'roles_changed', 'Your team changed on another screen. Review the latest matches.');
    for (const binding of Object.values(input.matches)) {
      const profile = binding && store.readEntity('agent', binding.id);
      if (!profile || profile.value.archived || profile.revision !== binding?.revision)
        throw new Fault(409, 'profile_changed', 'A profile changed. Review the affected role.');
    }
    const revision = current.revision + 1;
    store.internalWrite<TeamRoles>(key, { epoch: store.epoch, revision, matches: input.matches });
    return { revision };
  });
  // A replay acknowledges the original write but must never put an older chart back on screen.
  return { revision: result.value.revision, current: readTeamRoles(store) };
}
