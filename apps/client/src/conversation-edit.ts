import { isConversationVisibilityChange, type Conversation, type ConversationChanges } from '../../../packages/domain/assistant';
import { canonical } from '../../../packages/domain/contracts';
import { ApiError, readLocal, request, saveLocal } from './api';
import { releaseRejectedProjectRequest } from './project-admission';

type EditIntent = ConversationChanges & { requestId: string; epoch: string; conversationId: string; expectedRevision: number };
type VisibilityIntent = { intent: EditIntent; visibilityRevision: number };

/** A project move must never retry an unrelated native setting, or vice versa. */
export async function editConversation(epoch: string, conversation: Conversation, changes: ConversationChanges): Promise<Conversation> {
  const visibility = isConversationVisibilityChange(changes);
  const key = visibility ? `e3:conversation-visibility:${epoch}:${conversation.id}` : `e3:conversation-edit:${conversation.id}`;
  const local = visibility ? readLocal<VisibilityIntent>(key) : undefined;
  const kept = visibility ? local?.intent : readLocal<EditIntent>(key);
  // A removal (projectId: null) is also a project change. The native key omits
  // the epoch, so another workspace's revision cannot settle this receipt.
  const projectEdit = !visibility && (changes.projectId !== undefined || kept?.projectId !== undefined);
  const sameChat = kept?.epoch === epoch && kept.conversationId === conversation.id;
  const settled = kept && (!projectEdit || sameChat) && (visibility
    ? (conversation.visibilityRevision ?? 0) > (local?.visibilityRevision ?? 0)
    : !conversation.pendingSettings && (conversation.revision > kept.expectedRevision || conversation.settingsResult?.requestId === kept.requestId));
  if (settled) localStorage.removeItem(key);
  if ((visibility || projectEdit) && kept && !settled) {
    const retry = { requestId: kept.requestId, epoch, conversationId: conversation.id, expectedRevision: kept.expectedRevision, ...changes };
    if (canonical(kept) !== canonical(retry)) {
      throw new Error(visibility
        ? 'The previous chat move is not confirmed. Check its status before making a different move.'
        : 'The previous change to this chat is not confirmed. Check its status or retry that same change first.');
    }
  }
  const intent = (settled ? undefined : kept) ?? { requestId: crypto.randomUUID(), epoch, conversationId: conversation.id, expectedRevision: conversation.revision, ...changes };
  if (!saveLocal(key, visibility ? { intent, visibilityRevision: local && !settled ? local.visibilityRevision : conversation.visibilityRevision ?? 0 } : intent)) throw new Error('Free browser storage before changing this conversation.');
  const clear = () => {
    const current = visibility ? readLocal<VisibilityIntent>(key)?.intent : readLocal<EditIntent>(key);
    if (current?.requestId === intent.requestId && (!projectEdit || canonical(current) === canonical(intent))) localStorage.removeItem(key);
  };
  try {
    const result = await request<Conversation>('assistant/conversation/edit', intent, undefined, 30000);
    if (visibility || !result.pendingSettings) clear();
    return result;
  } catch (error) {
    // These two conflicts are raised inside admission after checking for a prior receipt.
    const refused = error instanceof ApiError && error.status === 409 &&
      (visibility || projectEdit) && ['conversation_changed', 'run_unsettled'].includes(error.code);
    if (refused || (error instanceof ApiError && error.code === 'edit_rejected')) clear();
    else releaseRejectedProjectRequest(key, intent.requestId, error);
    throw error;
  }
}
