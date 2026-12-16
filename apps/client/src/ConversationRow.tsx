import { canMoveChat, type ProjectChoice, projectChoice, projectScope, validDestination } from './project-choice';
import { ProjectOptions } from './ProjectOptions';
import { assistantSpace } from '../../../packages/domain/assistant-space';
import { useState } from 'react';
import type { Conversation, ConversationChanges } from '../../../packages/domain/assistant';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { AssistantController } from './useAssistant';
import { SidebarRow } from './SidebarRow';
import { Archive, Folder, MessageSquare, RotateCcw, Trash2 } from './icons';
import { ArrowLeft } from './icons';
import { Dialog, formatSaved } from './ui';
import { conversationWorkStatus } from './conversation-work-status';
import { conversationVisibilityBlocked, conversationWritePending } from './conversation-visibility';

export function MoveChatDialog({ target, controller, keepOpen, close }: {
  target: Conversation; controller: AssistantController; keepOpen: boolean; close: () => void;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const current = controller.conversations.find(row => row.id === target.id);
  const changed = !current || current.deleted || current.revision !== target.revision || current.nativeId !== target.nativeId;
  const blocked = !!changed || keepOpen || conversationVisibilityBlocked(target, controller.operations, controller.removals, busy, true);
  const interrupted = controller.operations.some(op => op.conversationId === target.id && op.state === 'unknown');
  const move = async () => {
    if (blocked) return;
    setBusy(true); setError('');
    try { await controller.edit(target, { deleted: true }); close(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Move not confirmed.'); }
    finally { setBusy(false); }
  };
  return <Dialog title="Delete Chat?" size="choice" close={() => { if (!busy) close(); }}>
    <div className="chat-quick-confirm">
      <strong dir="auto">{target.title}</strong>
      <p>Restore this chat and its saved drafts anytime from Deleted.</p>
      {interrupted && <p>Moving this chat does not stop unconfirmed work.</p>}
      {!busy && (changed || blocked || error) && <p className="field-error" role="alert">{changed
        ? 'This chat changed. Close and check it again.' : blocked ? 'Finish the current action first.' : error}</p>}
      <div className="button-row">
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="button" className="danger chat-delete-action" disabled={blocked} onClick={() => void move()}><Trash2 size={16}/>{busy ? 'Moving…' : 'Move To Deleted'}</button>
      </div>
    </div>
  </Dialog>;
}

export function ConversationRow({ conversation, controller, snapshot, selected, hasDraft, updatedAt, open, refreshWorkspace, projectBlocked, keepOpen, askDelete }: { conversation: Conversation; controller: AssistantController; snapshot: Snapshot; selected: boolean; hasDraft: boolean; updatedAt: string; open: () => void; projectBlocked?: boolean; keepOpen?: boolean; askDelete: (chat: Conversation) => void; refreshWorkspace: () => Promise<void> }) {
  const [view, setView] = useState<'actions' | 'rename' | 'project' | 'remove'>('actions');
  const [title, setTitle] = useState(conversation.title), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [opened, setOpened] = useState('');
  const [selection, select] = useState<ProjectChoice>(null);
  const projectId = selection?.id ?? null;
  const active = controller.operations.some(op => op.conversationId === conversation.id && !['completed', 'failed', 'cancelled'].includes(op.state));
  const interrupted = controller.operations.some(op => op.conversationId === conversation.id && op.state === 'unknown');
  const workStatus = conversationWorkStatus(conversation.id, controller);
  const removal = controller.removals?.find(item => item.conversationId === conversation.id && ['prepared', 'unknown'].includes(item.state));
  const blocked = !!removal || !conversation.nativeId || busy || active || conversationWritePending(conversation) || controller.connection.state !== 'ready';
  const lockedProject = blocked || projectBlocked || !canMoveChat(controller, conversation);
  const visibilityBlocked = (hiding: boolean) => (hiding && !!keepOpen) || conversationVisibilityBlocked(conversation, controller.operations, controller.removals, busy, hiding);
  const save = async (changes: ConversationChanges, close: () => void) => {
    setBusy(true); setError('');
    try { await controller.edit(conversation, changes); close(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Change not confirmed.'); }
    finally { setBusy(false); }
  };
  const remove = async (close: () => void) => {
    setBusy(true); setError('');
    try { await controller.remove(conversation); await refreshWorkspace(); close(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Removal was not confirmed.'); }
    finally { setBusy(false); }
  };
  const action = conversation.deleted ? 'Restore' : 'Delete';
  return <SidebarRow
    feedback={conversation.deleted && error && view === 'actions' && <p className="field-error" role="alert">{error}</p>}
    quickAction={<button type="button" className="chat-quick-action" title={keepOpen ? 'Finish the current action first' : action + ' Chat'}
      aria-label={action + ' Chat · ' + conversation.title} disabled={visibilityBlocked(!conversation.deleted)}
      aria-haspopup={conversation.deleted ? undefined : 'dialog'}
      onClick={() => { setError(''); if (conversation.deleted) void save({ deleted: false }, () => setError('')); else askDelete(conversation); }}>
      {conversation.deleted ? <RotateCcw size={17}/> : <Trash2 size={17}/>}
    </button>}
    conversationId={conversation.id} title={conversation.title} icon={<MessageSquare size={16}/>} pinned={conversation.pinned} unread={conversation.unread} attention={interrupted ? 'Interrupted operation needs attention' : undefined} selected={selected} secondary={<>{workStatus ? <strong>{workStatus}</strong> : conversation.state === 'ready' ? formatSaved(updatedAt) : 'Needs status check'}{hasDraft ? ' · Draft' : ''}</>} open={open} kind={view === 'actions' ? 'menu' : 'dialog'} onClose={() => { setView('actions'); setError(''); }}>
      {close => view === 'actions' ? <>
        {conversation.nativeId && <><button role="menuitem" disabled={blocked} onClick={() => void save({ pinned: !conversation.pinned }, close)}>{conversation.pinned ? 'Unpin' : 'Pin'}</button>
        <button role="menuitem" disabled={blocked} onClick={() => { setTitle(conversation.title); setView('rename'); }}>Rename</button>
        {assistantSpace(conversation) === 'chat' && <button role="menuitem" disabled={lockedProject} onClick={() => { setOpened(projectScope(snapshot, conversation)); select(projectChoice(snapshot, conversation.projectId ?? '')); setView('project'); }}><Folder size={17}/>Move to Project</button>}
        <button role="menuitem" disabled={blocked} onClick={() => void save({ unread: !conversation.unread }, close)}>{conversation.unread ? 'Mark read' : 'Mark unread'}</button></>}
        <button role="menuitem" disabled={visibilityBlocked(!conversation.deleted && !conversation.archived)} onClick={() => void save(conversation.deleted ? { deleted: false } : { archived: !conversation.archived }, close)}><Archive size={17}/>{conversation.deleted || conversation.archived ? 'Restore chat' : 'Archive'}</button>
        {conversation.deleted && <button role="menuitem" className="chat-delete-action" disabled={busy || active || conversationWritePending(conversation)} onClick={() => setView('remove')}><Trash2 size={17}/>{removal ? 'Check removal' : 'Remove permanently'}</button>}
        {!conversation.deleted && <button role="menuitem" className="chat-delete-action" disabled={visibilityBlocked(true)} aria-haspopup="dialog" onClick={() => { close(); askDelete(conversation); }}><Trash2 size={17}/>Delete</button>}
        {(active || conversation.pendingSettings) && <p className="metadata">{interrupted ? 'Moving this chat keeps its draft and history; it does not stop unconfirmed work.' : active ? 'Finish the current reply to move this chat.' : 'Settings are awaiting confirmation. You can still move this chat.'}</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
      </> : view === 'remove' ? <div className="chat-action-form">
        <strong>Remove this chat permanently?</strong>
        <p>This removes the chat and its saved drafts from this workspace. You cannot restore it here.</p>
        <p className="metadata">Saved outputs, files and memories stay separate. Native recovery, provider and offline copies may remain.</p>
        <div className="button-row"><button disabled={busy} onClick={close}>Keep chat</button><button className="danger chat-delete-action" disabled={busy || active} onClick={() => void remove(close)}>{busy ? 'Checking…' : removal ? 'Check removal' : 'Remove permanently'}</button></div>
        {error && <p className="field-error" role="alert">{error}</p>}
      </div> : <form className="chat-action-form" onSubmit={event => { event.preventDefault();
        if (blocked) return;
        if (view === 'rename') return void save({ title: title.trim() }, close);
        if (lockedProject || opened !== projectScope(snapshot, conversation) ||
            !validDestination(snapshot, 'chat', selection))
          return setError('The project or chat changed. Reopen this list to continue.');
        if (projectId === conversation.projectId) return close();
        void save({ projectId }, close);
      }}>
        <button type="button" className="text-button" onClick={() => setView('actions')}><ArrowLeft size={17}/>Back</button>
        {view === 'rename' ? <label>Chat name<input autoFocus required maxLength={150} value={title} onChange={event => setTitle(event.target.value)}/></label> : <label>Project<select aria-label="Move chat to Project" disabled={lockedProject} value={projectId ?? ''} onChange={event => select(projectChoice(snapshot, event.target.value))}><option value="">No Project</option><ProjectOptions snapshot={snapshot} selected={projectId} space={assistantSpace(conversation)}/></select></label>}
        <button className="primary" disabled={view === 'rename' ? blocked || !title.trim() : lockedProject}>{busy ? 'Saving…' : view === 'rename' ? 'Save name' : 'Move chat'}</button>
        {error && <p className="field-error" role="alert">{error}</p>}
      </form>}
  </SidebarRow>;
}
