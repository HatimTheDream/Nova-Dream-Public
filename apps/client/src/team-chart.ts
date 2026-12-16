import type { HubAgent, HubMember } from '../../../packages/domain/agent-hub';
import type { Entity } from '../../../packages/domain/contracts';
import type { Assignment } from '../../../packages/domain/workspace-records';

import { roles, type RoleId } from '../../../packages/domain/team-roles';
export { roles, type RoleId };
export type Binding = Pick<HubMember, 'id' | 'revision'>;
export type Matches = Partial<Record<RoleId, Binding>>;
export type TeamChartView = { matches?: Matches; project?: string; focus?: RoleId; office?: boolean };

export function matchedMember(roster: HubMember[], binding?: Binding) {
  if (!binding) return;
  const found = roster.filter(person => person.id === binding.id);
  return found.length === 1 && found[0].revision === binding.revision ? found[0] : undefined;
}

// Suggestions are for review only. A changed or missing identity is never re-linked by position.
export function suggestRoles(roster: HubMember[]): Matches {
  const matches: Matches = {};
  for (const role of roles) {
    const candidates = roster.filter(person => !person.archived && person.position.trim().toLowerCase() === role.title.toLowerCase());
    if (candidates.length === 1) {
      const { id, revision } = candidates[0];
      matches[role.id] = { id, revision };
    }
  }
  return matches;
}

export function validMatches(roster: HubMember[], matches: Matches) {
  const ids = new Set<string>();
  for (const binding of Object.values(matches)) {
    if (!binding || ids.has(binding.id) || !matchedMember(roster, binding)) return false;
    ids.add(binding.id);
  }
  return true;
}

export function chartWork(person: HubMember, assignments: Entity<Assignment>[] | undefined, project?: string, detail?: HubAgent) {
  const work = person.work;
  const plans = assignments?.filter(({ value, id }) => value.agentId === person.id && (!project || value.projectId === project) &&
    (value.agentRevision === person.revision ||
      // Archiving a profile advances its revision. The original active attempt still belongs to it.
      (person.archived && work?.kind === 'active' && work.assignmentId === id)));
  const plan = work?.attemptId && plans?.find(row => row.id === work.assignmentId);
  const captured = detail?.id === person.id && detail.revision === person.revision
    ? [detail.active, detail.latest].find(item => item && item.id === work?.attemptId) : undefined;
  // A saved brief may have been reassigned since its last run. Never use a different run as a fallback.
  const consistent = !captured || !!plan && captured.agentId === person.id && captured.assignmentId === plan.id &&
    captured.agentRevision === plan.value.agentRevision && (!project || captured.projectId === project);
  const exact = plan && consistent ? work : undefined;
  return {
    participates: !!project && !!plans?.some(row => !row.value.archived ||
      (row.id === exact?.assignmentId && exact.kind !== 'result')),
    work: exact,
  };
}

export function chartStatus(member: HubMember, detail?: HubAgent) {
  if (!member.team && detail?.id === member.id && detail.revision === member.revision) {
    if (detail.active?.state === 'unknown') return 'Outcome unknown';
    if (detail.active?.state === 'stopping') return 'Stopping';
    if (detail.active?.state === 'running' && member.status === 'waiting-owner') return 'Needs approval';
  }
  return { working: 'Working', 'waiting-owner': 'Needs review', 'waiting-provider': 'Waiting for worker',
    idle: 'Available', offline: 'Offline', failed: 'Failed' }[member.status] ?? 'Unknown';
}
