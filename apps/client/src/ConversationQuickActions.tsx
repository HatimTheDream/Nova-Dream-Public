import { assistantSpace } from '../../../packages/domain/assistant-space';
import type { Snapshot } from '../../../packages/domain/contracts';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { isConversationVisibilityChange, type Conversation, type ConversationChanges } from '../../../packages/domain/assistant';
import { Archive, ArrowLeft, Copy, ContentIcon, Pin, Folder, Trash2, ArrowRight } from './icons';

export function ConversationQuickActions({ conversation, askDelete, blocked, visibilityBlocked, edit, copyMessages, close, projects, openProjects, children }: { conversation: Conversation; askDelete: (chat: Conversation) => void; blocked: boolean; visibilityBlocked: (hiding: boolean) => boolean; edit: (changes: ConversationChanges) => Promise<unknown>; copyMessages?: () => Promise<void>; close: () => void; projects: Snapshot['projects']; openProjects?: () => void; children?: ReactNode }) {
  const [copyPicker, setCopyPicker] = useState(false);
  const chat = assistantSpace(conversation) === 'chat';
  const [renaming, setRenaming] = useState(false), [name, setName] = useState(conversation.title), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { (root.current?.querySelector<HTMLInputElement>('input') ?? root.current?.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus({ preventScroll: true }); }, [copyPicker, renaming]);
  const save = async (changes: ConversationChanges) => { if (busy || (isConversationVisibilityChange(changes) ? visibilityBlocked(changes.deleted === true || changes.archived === true) : blocked)) return; setBusy(true); setNotice(''); try { await edit(changes); close(); } catch (e) { setNotice(e instanceof Error ? e.message : 'The change could not be confirmed.'); } finally { setBusy(false); } };
  const copy = async (action: () => Promise<void>) => { try { await action(); setNotice('Copied'); } catch { setNotice('Copy was unavailable.'); } };
  return <div ref={root} className="conversation-quick-actions">{copyPicker ? <><button onClick={() => setCopyPicker(false)}><ArrowLeft size={16}/>Back</button><button onClick={() => void copy(() => navigator.clipboard.writeText(conversation.title))}><Copy size={17}/>Copy title</button>{copyMessages && <button onClick={() => void copy(copyMessages)}><Copy size={17}/>Copy loaded messages</button>}</> : renaming ? <form onSubmit={e => { e.preventDefault(); void save({ title: name.trim() }); }}><button type="button" className="text-button" onClick={() => setRenaming(false)}><ArrowLeft size={16}/>Back</button><label>Conversation name<input autoFocus maxLength={150} required value={name} onChange={e => setName(e.target.value)}/></label><div className="button-row"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={busy || blocked || !name.trim()}>{busy ? 'Saving…' : 'Save name'}</button></div></form> : <>
    {!chat && <button disabled={busy || blocked} onClick={() => setRenaming(true)}><ContentIcon size={17}/>Rename</button>}
    <button disabled={busy || blocked} onClick={() => void save({ pinned: !conversation.pinned })}><Pin size={17}/>{conversation.pinned ? 'Unpin' : 'Pin'}</button>
    {chat && openProjects && (conversation.projectId || projects.some(project => assistantSpace(project.value) === 'chat')) &&
      <button disabled={busy || blocked} onClick={() => { close(); openProjects(); }}>
        <Folder size={17}/>Move to project<ArrowRight className="menu-row-arrow" size={15}/>
      </button>}
    {!chat && <button onClick={() => setCopyPicker(true)}><Copy size={17}/>Copy<ArrowRight className="menu-row-arrow" size={15}/></button>}
    {children}
    {children && <hr/>}
    <button disabled={busy || visibilityBlocked(!conversation.deleted && !conversation.archived)} onClick={() => void save(conversation.deleted ? { deleted: false } : { archived: !conversation.archived })}><Archive size={17}/>{conversation.deleted || conversation.archived ? 'Restore chat' : 'Archive'}</button>
    {chat && !conversation.deleted && <button className="chat-delete-action" disabled={busy || visibilityBlocked(true)} aria-haspopup="dialog" onClick={() => { close(); askDelete(conversation); }}><Trash2 size={17}/>Delete chat</button>}
  </>}{notice && <p className="metadata" role="status">{notice}</p>}</div>;
}
