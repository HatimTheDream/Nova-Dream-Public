import { storedRolesSchema, teamRolesKey, type TeamRoles } from '../../packages/domain/team-roles.js';
import type { Store } from './store.js';

const key = 'workspace:assistant-lead';
type Link = { epoch: string; chartRevision: number; agentId: string; agentRevision: number };

/** The old chart stays valid and never implies permission to use a profile.
 * An old client changing the chart invalidates the link by revision. */
export function currentChart(store: Store): TeamRoles | undefined {
  const raw = store.internalRead<TeamRoles>(teamRolesKey);
  if (!raw || raw.epoch !== store.epoch) return;
  const chart = storedRolesSchema.parse(raw);
  const lead = chart.matches.nova;
  if (!lead) return chart;
  const link = store.internalRead<Link>(key);
  if (link && link.epoch === chart.epoch && link.chartRevision === chart.revision &&
      link.agentId === lead.id && link.agentRevision === lead.revision) return { ...chart, useAsAssistant: true };
  return chart;
}

// Called only inside the reviewed role or portrait transaction.
export function writeChart(store: Store, team: TeamRoles) {
  const { useAsAssistant, ...chart } = team;
  store.internalWrite(teamRolesKey, storedRolesSchema.parse(chart));
  const lead = chart.matches.nova;
  if (useAsAssistant && lead) store.internalWrite<Link>(key, {
    epoch: chart.epoch, chartRevision: chart.revision, agentId: lead.id, agentRevision: lead.revision,
  });
  else if (store.internalRead(key)) store.internalDelete(key);
}
