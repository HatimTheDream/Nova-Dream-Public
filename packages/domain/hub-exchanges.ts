import type { TeamConversationAccess, TeamWork } from './team-work.js';
import type { HubMeeting, HubMeetingState } from './hub-meetings.js';

/** Links only. An authenticated reader must already have the corresponding operations and memory. */
export type HubStepLink = {
  teamId: string; revision: number; projectId: string; agentId: string; agentRevision: number;
  operationId: string; conversationId: string; requestId: string; role: string; order: number; time: number;
  from: string[]; live: boolean;
};
export type HubLinks = { epoch: string; memoryRevision: number; steps: HubStepLink[] };
export type LinkSource = TeamWork & { epoch: string; requests?: { submit: string }[] };

export function hubLinks(epoch: string, memoryRevision: number, teams: LinkSource[],
  access: (conversation: string) => TeamConversationAccess | undefined): HubLinks {
  const steps: HubStepLink[] = [];
  // Keep polling bounded and never infer an exchange from neighbouring positions alone.
  const recent = teams.filter(t => t.epoch === epoch).sort((a, b) =>
    Number(b.state === 'running') - Number(a.state === 'running') || b.updatedAt - a.updatedAt).slice(0, 12);
  for (const team of recent) {
    const delivered = new Set<string>();
    team.steps.forEach((step, order) => {
      const { operationId, conversationId, agentId, agentRevision, role } = step;
      const requestId = team.requests?.[order]?.submit;
      if (!operationId || !conversationId || !requestId) return;
      const binding = access(conversationId);
      if (!binding || binding.epoch !== epoch || binding.teamId !== team.id || binding.agentId !== agentId ||
          binding.agentRevision !== agentRevision || binding.role !== role) return;
      const from = [...new Set(binding.handoffIds?.filter(id => delivered.has(id)))];
      steps.push({ teamId: team.id, revision: team.revision, projectId: team.projectId,
        agentId, agentRevision, role, operationId, conversationId, requestId, order, from,
        time: step.finishedAt ?? step.startedAt ?? team.updatedAt,
        live: team.state === 'running' && team.next === order && step.state === 'running' });
      if (step.state === 'complete' && step.handoff?.state === 'completed' && step.handoff.id === operationId)
        delivered.add(operationId);
    });
  }
  return { epoch, memoryRevision, steps };
}

/** A delayed poll may repeat an old revision. Absence in the latest snapshot still removes a meeting. */
export function reconcileMeetings(previous: HubMeetingState | undefined, next: HubMeetingState): HubMeetingState {
  const prior = new Map([...(previous?.current ? [previous.current] : []), ...(previous?.history ?? [])].map(m => [m.id, m]));
  const newer = (m: HubMeeting) => {
    const known = prior.get(m.id);
    return known && known.revision > m.revision ? known : m;
  };
  const current = next.current && newer(next.current);
  const seen = new Set([current?.id]);
  const history = next.history.filter(m => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  }).map(newer);
  return { current, history };
}
