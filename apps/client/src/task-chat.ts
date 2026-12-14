import type { AssistantOperation } from '../../../packages/domain/assistant';
import type { Draft, Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import { assistantSpace } from '../../../packages/domain/assistant-space';
import { projectIsDeleted } from '../../../packages/domain/project-organization';

export type TaskChatSource = {
  epoch: string;
  deviceId: string;
  id: string;
  revision: number;
  projectId: string | null;
  projectRevision: number;
};

export function captureTask(snapshot: Snapshot, task: Entity<Task>): TaskChatSource | undefined {
  const { projectId, trashed } = task.value;
  if (trashed || !task.revision || !task.value.title.trim()) return;
  const project = projectId ? snapshot.projects.find(p => p.id === projectId) : undefined;
  if (projectId && (!project || projectIsDeleted(snapshot, projectId) || assistantSpace(project.value) !== 'chat')) return;
  return {
    epoch: snapshot.epoch, deviceId: snapshot.deviceId, id: task.id, revision: task.revision,
    projectId: projectId ?? null, projectRevision: project?.revision ?? 0,
  };
}

export function resolveTask(snapshot: Snapshot, source: TaskChatSource) {
  if (snapshot.epoch !== source.epoch || snapshot.deviceId !== source.deviceId) return;
  const task = snapshot.tasks.find(item => item.id === source.id);
  const current = task && captureTask(snapshot, task);
  if (!current || current.revision !== source.revision || current.projectId !== source.projectId ||
    current.projectRevision !== source.projectRevision) return;
  return task;
}

export type TaskQuestion = 'start' | 'plan';

export function taskQuestion(task: Task, question: TaskQuestion, notes: boolean) {
  const ask = question === 'start'
    ? 'Help me choose one small first step for this task.'
    : 'Break this task into a short, practical plan with time estimates.';
  return ask + ' Leave my saved work unchanged.\n\nTask: ' + task.title +
    (notes && task.notes.trim() ? '\nNotes: ' + task.notes : '');
}

export function taskDraftIssue(draft: Draft, source: TaskChatSource) {
  if (draft.workMode && draft.workMode !== 'chat') return 'Switch to Chat mode to add a task prompt.';
  if (draft.conversationId || draft.idea || draft.refineSource || assistantSpace(draft) !== 'chat')
    return 'Keep this draft separate. Start a new Chat draft to work on the task.';
  if (draft.projectId && draft.projectId !== source.projectId)
    return 'This draft belongs to another project. Switch projects before adding the task.';
  return '';
}

// The visible preview owns exactly one insertion. A later edit must never be
// overwritten by a stale button, including when two events share a render.
export function changeTaskPrompt(current: Draft, expected: Draft, source: TaskChatSource, text: string): Draft {
  if (current !== expected || taskDraftIssue(current, source)) throw Error('The draft changed. Review it and try again.');
  if (text.length > 100000) throw Error('This would exceed the draft limit. Shorten the draft or leave out the notes.');
  return { ...current, text };
}

export function taskReplyKey(epoch: string, deviceId: string, conversationId: string) {
  return 'e3:task-chat:' + JSON.stringify([epoch, deviceId, conversationId]);
}

export type TaskInsertion = { id: string; before: string; after: string; prompt: string };
export type TaskReceipt = { source: TaskChatSource; requestId: string; draftRevision: number; confirmed?: true };

// Retried starts come back from JSON. Two identical prompts inserted at
// different times must still have distinct ownership.
export function ownsTaskPrompt(source: TaskChatSource, insertion: TaskInsertion | undefined,
  intent: { taskSource?: TaskChatSource; taskInsertionId?: string }) {
  const original = intent.taskSource;
  return !!original && !!insertion?.id && insertion.id === intent.taskInsertionId &&
    source.epoch === original.epoch && source.deviceId === original.deviceId &&
    source.id === original.id && source.revision === original.revision &&
    source.projectId === original.projectId && source.projectRevision === original.projectRevision;
}

export function submittedTask(snapshot: Snapshot, draft: Draft, source?: TaskChatSource, insertion?: TaskInsertion) {
  if (!source || !insertion || !draft.text.includes(insertion.prompt) ||
      taskDraftIssue(draft, source) || !resolveTask(snapshot, source)) return;
  return source;
}

// An uncertain send may be observed after a reload. A matching conversation
// alone does not prove this task was submitted in it.
export function matchesTaskReceipt(link: TaskReceipt, conversationId: string, operation: AssistantOperation) {
  const { source } = link;
  return operation.requestId === link.requestId && operation.epoch === source.epoch &&
    operation.deviceId === source.deviceId && operation.conversationId === conversationId &&
    operation.context?.draftId === `draft:${source.deviceId}:${conversationId}` &&
    operation.context.draftRevision === link.draftRevision;
}
