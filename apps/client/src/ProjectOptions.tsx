import type { Snapshot } from '../../../packages/domain/contracts';

type Choice = { project: Snapshot['projects'][number]; label: string; suffix: string };

function collisions(choices: Choice[]) {
  const groups = new Map<string, Choice[]>();
  for (const choice of choices) {
    const key = choice.label.trim().replace(/\s+/g, ' ').toLowerCase();
    const group = groups.get(key);
    if (group) group.push(choice);
    else groups.set(key, [choice]);
  }
  return [...groups.values()].filter(group => group.length > 1);
}

export function projectLabels(projects: Snapshot['projects'], space?: 'chat' | 'work') {
  const choices: Choice[] = projects.map(project => ({ project, label: project.value.name, suffix: '' }));
  for (const group of collisions(choices)) {
    for (const choice of group) {
      const { value } = choice.project;
      const purpose = (value.purpose ?? '').trim().replace(/\s+/g, ' ').replace(/^(.{36}).+$/u, '$1…');
      const context = value.space === 'work' ? 'Work' : 'Chat';
      choice.label = [choice.label, (!space || !purpose) && context, purpose].filter(Boolean).join(' · ');
    }
  }
  // Identical or truncated purposes still need distinct labels, independent of list order.
  for (const group of collisions(choices)) {
    group.sort((a, b) => a.project.id.localeCompare(b.project.id));
    group.forEach((choice, index) => { choice.suffix = ' (' + (index + 1) + ')'; });
  }
  return new Map(choices.map(choice => [choice.project.id, choice]));
}

export function ProjectOptions({ snapshot, selected, space }: { snapshot: Snapshot; selected?: string | null; space?: 'chat' | 'work' }) {
  const removed = new Set(snapshot.projectOrganization?.filter(row => row.deleted).map(row => row.projectId));
  const visible = snapshot.projects.filter(p => (!space || (p.value.space ?? 'chat') === space) &&
    (!removed.has(p.id) || p.id === selected));
  const choices = projectLabels(visible, space);
  return <>{visible.map(({ id }) => {
    const { label, suffix } = choices.get(id)!;
    const disabled = removed.has(id);
    return <option key={id} value={id} disabled={disabled}>{label}{suffix}{disabled ? ' · Deleted' : ''}</option>;
  })}</>;
}
