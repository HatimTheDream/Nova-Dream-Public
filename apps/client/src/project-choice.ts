import type { AssistantController } from './useAssistant';
import { conversationWritePending } from './conversation-visibility';
import type { Conversation } from '../../../packages/domain/assistant';
import type { Draft, Snapshot } from '../../../packages/domain/contracts';
import { assistantSpace, type AssistantSpace } from '../../../packages/domain/assistant-space';
import { projectIsDeleted } from '../../../packages/domain/project-organization';

type Projects = Pick<Snapshot, 'projects' | 'projectOrganization'>;
export type ProjectChoice = { id: string; revision: number } | null;

// An explicit null on a saved conversation wins over an older local draft.
// A deleted project can still explain saved context, but is never a new destination.
export function messageProject(snapshot: Projects, draft: Draft, conversation?: Conversation) {
  const owner = conversation ?? draft;
  const projectId = owner.projectId;
  const current = projectId ? snapshot.projects.find(p =>
    p.id === projectId && assistantSpace(p.value) === assistantSpace(owner)) : undefined;
  return { projectId, current };
}

export function canMoveChat(controller: AssistantController, chat: Conversation) {
  return !chat.directAgent && assistantSpace(chat) === 'chat' && !!chat.nativeId && chat.state === 'ready' &&
    !conversationWritePending(chat) && controller.statusRead === 'ready' &&
    controller.connection.state === 'ready' && controller.connection.grantedScopes?.includes('operator.write') === true;
}

// Query only on a move, so rendering the whole sidebar needs no storage scans.
export function pendingChatRequest(device: string, id: string) {
  const draft = 'draft:' + device + ':' + id;
  try {
    return ['submit', 'queue-capture', 'conversation-copy'].some(key =>
      localStorage.getItem('e3:' + key + ':' + draft) != null);
  } catch { return true; }
}

export function projectScope(snapshot: Projects & Pick<Snapshot, 'epoch' | 'deviceId'>, conversation: Conversation) {
  return JSON.stringify([snapshot.epoch, snapshot.deviceId, conversation.id, conversation.revision,
    assistantSpace(conversation), conversation.projectId]);
}

export function projectChoice(snapshot: Projects, id: string): ProjectChoice {
  if (!id) return null;
  const project = snapshot.projects.find(p => p.id === id);
  return { id, revision: project?.revision ?? 0 };
}

export function validDestination(snapshot: Snapshot, space: AssistantSpace, choice: ProjectChoice) {
  if (choice === null) return true;
  return snapshot.projects.some(p => p.id === choice.id && p.revision === choice.revision &&
    assistantSpace(p.value) === space && !projectIsDeleted(snapshot, p.id));
}

export function matchingProjects(projects: Snapshot['projects'], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return projects;
  return projects.filter(({ value }) => {
    const words = (value.name + ' ' + value.purpose).toLowerCase();
    return terms.every(term => words.includes(term));
  });
}

// Keep the original receipt available even if the new conversation dialog
// has closed, or storage cannot be read.
export function pendingProjectRequest(deviceId: string, space: AssistantSpace) {
  const suffix = deviceId + (space === 'work' ? ':work' : '');
  try {
    return ['start-chat', 'new-conversation'].some(k => localStorage.getItem('e3:' + k + ':' + suffix) != null);
  } catch { return true; }
}
