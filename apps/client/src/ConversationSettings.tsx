import { useState } from 'react';
import { assistantSpace } from '../../../packages/domain/assistant-space';
import type { Conversation, ConversationChanges } from '../../../packages/domain/assistant';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { AssistantController } from './useAssistant';
import { Archive, Trash2 } from './icons';
import { Dialog } from './ui';
import { canMoveChat, projectChoice, projectScope, validDestination } from './project-choice';
import { ProjectOptions } from './ProjectOptions';
import { conversationVisibilityBlocked, conversationWritePending } from './conversation-visibility';

export function ConversationSettings({ snapshot, controller, conversation, close, projectBlocked }: { snapshot: Snapshot; controller: AssistantController; conversation: Conversation; projectBlocked?: boolean; close: () => void }) {
  const [title, setTitle] = useState(conversation.title), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [opened] = useState(() => projectScope(snapshot, conversation));
  const [selection, select] = useState(() => projectChoice(snapshot, conversation.projectId ?? ''));
  const projectId = selection?.id ?? null;
  const lockedProject = projectBlocked || !canMoveChat(controller, conversation);
  const settingsBlocked = busy || conversationWritePending(conversation);
  const visibilityBlocked = (hiding: boolean) => conversationVisibilityBlocked(conversation, controller.operations, controller.removals, busy, hiding);
  const save = (changes: ConversationChanges) => {
    setBusy(true); setError('');
    void controller.edit(conversation, changes).then(close).catch(reason => setError(reason instanceof Error ? reason.message : 'Change not confirmed.')).finally(() => setBusy(false));
  };
  const apply = () => {
    if (settingsBlocked) return;
    if (opened !== projectScope(snapshot, conversation))
      return setError('The conversation changed. Reopen settings to review it.');
    const moved = projectId !== conversation.projectId;
    if (moved && (lockedProject || !validDestination(snapshot, 'chat', selection)))
      return setError('Check the project and conversation before moving this chat.');
    if (!moved && title === conversation.title) return close();
    save({ ...(title !== conversation.title ? { title } : {}), ...(moved ? { projectId } : {}) });
  };
  return <Dialog title="Conversation options" close={close}><form onSubmit={event => { event.preventDefault(); apply(); }}>
    <fieldset disabled={settingsBlocked}>
      <label>Name<input required value={title} maxLength={150} onChange={event => setTitle(event.target.value)}/></label>
      <label>Project<select disabled={lockedProject}
        value={projectId ?? ''} onChange={event => select(projectChoice(snapshot, event.target.value))}><option value="">No Project</option><ProjectOptions snapshot={snapshot} selected={conversation.projectId} space={assistantSpace(conversation)}/></select></label>
      <div className="button-row"><button type="button" onClick={() => save({ pinned: !conversation.pinned })}>{conversation.pinned ? 'Unpin' : 'Pin'}</button><button type="button" onClick={() => save({ unread: !conversation.unread })}>{conversation.unread ? 'Mark read' : 'Mark unread'}</button></div>
    </fieldset>
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="dialog-footer">
      <button type="button" disabled={visibilityBlocked(!conversation.deleted && !conversation.archived)} onClick={() => save(conversation.deleted ? { deleted: false } : { archived: !conversation.archived })}><Archive size={17}/>{conversation.deleted || conversation.archived ? 'Restore chat' : 'Archive'}</button>
      {!conversation.deleted && <button type="button" disabled={visibilityBlocked(true)} onClick={() => save({ deleted: true })}><Trash2 size={17}/>Move to Deleted</button>}
      <button className="primary" disabled={settingsBlocked}>{busy ? 'Saving…' : 'Save changes'}</button>
    </div>
  </form></Dialog>;
}
