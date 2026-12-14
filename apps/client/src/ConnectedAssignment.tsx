import type { Assignment } from '../../../packages/domain/workspace-records';
import type { Entity, Snapshot } from '../../../packages/domain/contracts';
import { AssignmentRuns } from './AssignmentRuns';
import { useLibraryWorkRoutes } from './LibraryWorkNavigation';
import { ArrowLeft, ArrowRight, FileText } from './icons';
import './connected-work.css';

type Props = {
  entity: Entity<Assignment>;
  snapshot: Snapshot;
  refresh: () => Promise<void>;
  openContent: (id: string) => void;
  targetAttempt?: { id: string; epoch: string };
  clearTarget: () => void;
  back: () => void;
};

export function ConnectedAssignment({ entity, snapshot, back, ...actions }: Props) {
  const routes = useLibraryWorkRoutes();
  const plan = entity.value;
  const project = snapshot.projects.find(item => item.id === plan.projectId);
  const lead = snapshot.records?.agent.find(item => item.id === plan.agentId);
  return <section className="connected-work">
    <div className="compact-actions connected-links">
      <button className="compact-action quiet" onClick={back}><ArrowLeft size={16}/>Back To Work</button>
      {routes && plan.workOrigin && <button className="compact-action quiet" onClick={() => routes.openLibrary(plan.workOrigin!)}>Return To Library<ArrowRight size={16}/></button>}
    </div>
    <header>
      {project && <p className="metadata"><FileText size={16}/>{project.value.name}</p>}
      <h1>{plan.title}</h1>
      {lead && <p className="metadata connected-lead">{lead.value.name}</p>}
    </header>
    <AssignmentRuns entity={entity} snapshot={snapshot} dirty={false} {...actions}/>
    <details className="connected-brief"><summary>Assignment Brief</summary><p>{plan.brief}</p><p>{plan.expectedOutput}</p></details>
  </section>;
}
