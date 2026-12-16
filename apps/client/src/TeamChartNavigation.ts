import { createContext, useEffect, useState } from 'react';
import type { TeamChartView } from './team-chart';

// Workspace owns this temporary view. Nothing here is an agent setting or a grant.
export const TeamChartNavigation = createContext<{
  addProjectTask?: (id: string) => void;
  openTask?: (item: import('../../../packages/domain/contracts').Entity<import('../../../packages/domain/contracts').Task>) => void;
  evidence?: import('./hub-conversation').HubEvidence;
  view: TeamChartView;
  change: (view: TeamChartView) => void;
  open: (projectId: string) => void;
  pending?: string;
  consume: () => void;
  back?: () => void;
} | null>(null);

export function useTeamChartNavigation(inAgents: boolean, openAgents: () => boolean, returnToAssistant: () => boolean) {
  const [view, change] = useState<TeamChartView>({});
  const [entry, setEntry] = useState<{ id: string; pending: boolean }>();
  useEffect(() => {
    if (!inAgents) setEntry(undefined);
  }, [inAgents]);
  return {
    view, change,
    open(id: string) {
      if (openAgents()) setEntry({ id, pending: true });
    },
    pending: entry?.pending ? entry.id : undefined,
    consume: () => setEntry(current => current && { ...current, pending: false }),
    back: inAgents && entry && entry.id === view.project ? () => {
      if (returnToAssistant()) setEntry(undefined);
    } : undefined,
  };
}
