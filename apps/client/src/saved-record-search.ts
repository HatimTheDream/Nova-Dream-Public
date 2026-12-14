import type { Snapshot } from '../../../packages/domain/contracts';
import { recordKinds, recordTitle, type RecordKind } from '../../../packages/domain/workspace-records';

const labels: Record<RecordKind, string> = { contact: 'Contact', content: 'Content', agent: 'Agent', assignment: 'Assignment plan', profile: 'Profile' };
const fields = ['name', 'title', 'position', 'organization', 'email', 'phone', 'handle', 'notes', 'brief', 'body', 'purpose', 'tags'];
export function savedRecordMatches(snapshot: Pick<Snapshot, 'records'>, query: string, includeEmpty = false) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle && !includeEmpty) return [];
  return recordKinds.flatMap(kind => (snapshot.records?.[kind] ?? []).flatMap(record => {
    const values = record.value as unknown as Record<string, unknown>;
    const text = fields.flatMap(field => typeof values[field] === 'string' ? [values[field]] : Array.isArray(values[field]) ? values[field] : []).join(' ');
    if (needle && !text.toLocaleLowerCase().includes(needle)) return [];
    const projectId = typeof values.projectId === 'string' ? values.projectId : null;
    return [{ kind, id: record.id, revision: record.revision, projectId, title: recordTitle(record.value), label: labels[kind], text, archived: 'archived' in record.value && record.value.archived, updatedAt: record.updatedAt }];
  }));
}
