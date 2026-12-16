import type { Conversation } from '../../../packages/domain/assistant';
import { assistantSpace } from '../../../packages/domain/assistant-space';
import type { Snapshot } from '../../../packages/domain/contracts';
import { inTaskDestination, taskPresentationContext } from '../../../packages/domain/task-presentation';
import { dayInZone } from '../../../packages/domain/tasks';
import type { ProjectManagerView } from './project-manager-view';

type Project = Snapshot['projects'][number];

const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[’‘]/g, "'").toLowerCase();

// Only the displayed name and purpose are searchable. Never inspect messages,
// workspace paths, instructions or attachments to match a project.
export function projectDirectory(snapshot: Pick<Snapshot,'projects' | 'projectOrganization'>, filter: ProjectManagerView['filter'], query: string) {
  const deleted = new Set(snapshot.projectOrganization?.filter(item => item.deleted).map(item => item.projectId));
  const list = snapshot.projects.filter(item => filter === 'deleted' ? deleted.has(item.id)
    : !deleted.has(item.id) && (filter === 'all' || assistantSpace(item.value) === filter));
  const terms = fold(query).split(/\s+/u).filter(Boolean);
  const matches = (item: Project) => {
    const text = fold(item.value.name + ' ' + (item.value.purpose ?? ''));
    return terms.every(term => text.includes(term));
  };
  return { size: list.length, results: terms.length ? list.filter(matches) : list };
}

export function projectCounts(snapshot: Pick<Snapshot,'tasks' | 'taskState' | 'routines' | 'layout'>,
  conversations: readonly Pick<Conversation,'projectId'>[], now: number) {
  const counts = new Map<string, { conversations: number; tasks: number }>();
  const row = (id: string) => {
    let item = counts.get(id);
    if (!item) { item = { conversations: 0, tasks: 0 }; counts.set(id, item); }
    return item;
  };
  const zone = snapshot.layout.value.timezone;
  const context = taskPresentationContext(snapshot.taskState, snapshot.routines, now);
  const today = dayInZone(zone, now);
  for (const chat of conversations) if (chat.projectId) row(chat.projectId).conversations++;
  for (const task of snapshot.tasks) {
    const project = task.value.projectId;
    if (project && inTaskDestination(task, 'All Open', today, zone, context)) row(project).tasks++;
  }
  return counts;
}
