import { ComposerMenu } from '../ComposerMenu';
import { Archive, Mail, MailOpen, Ban, Flag, FlagOff, MoreHorizontal, Pin, PinOff, ReplyAll, Trash2, Undo, Unblock, Unsubscribe } from './components/icons';

type ThreadActions = {
  pinned: boolean;
  flagged: boolean;
  canModify: boolean;
  busy: boolean;
  inTrash: boolean;
  onPin(): void;
  onFlag(): void;
  onDelete(): void;
  onRestore?(): void;
};

export function InboxRowActions(props: ThreadActions & { label: string }) {
  return <ComposerMenu label={props.label} kind="menu" placement="below" align="right"
    icon={<MoreHorizontal size={16} />} className="dc-mail-row-actions">
    {close => threadMenu(props, close)}
  </ComposerMenu>;
}

export function InboxReaderFlag({flagged,canModify,busy,onFlag,className}:{flagged:boolean;canModify:boolean;busy:boolean;onFlag():void;className:string}){
  return <button type="button" disabled={!canModify||busy} onClick={onFlag} aria-pressed={flagged}
    aria-label={flagged?'Remove Flag':'Flag Thread'} title={flagged?'Remove Flag':'Flag Thread'} className={className}><Flag size={12}/></button>;
}

type Props = ThreadActions & {
  unread: boolean;
  inInbox: boolean;
  onRead(): void;
  onArchive(): void;
  canReply: boolean;
  onReplyAll(): void;
  sender: { loading: boolean; canManage?: boolean; blocked?: boolean; error?: string };
  onSender(action: 'unsubscribe' | 'block-sender' | 'unblock-sender'): void;
};

export function InboxThreadMenu(props: Props) {
  return <ComposerMenu label="More Actions" panelLabel="Email Actions" kind="menu" placement="below" align="right"
    icon={<MoreHorizontal size={16} />} className="dc-inbox-thread-menu">
    {close => threadMenu(props, close, props)}
  </ComposerMenu>;
}

// Local pinning stays available even when provider actions are unavailable.
// Close the menu before opening a review so focus follows the confirmation.
function threadMenu({ pinned, flagged, canModify, busy, inTrash, onPin, onFlag, onDelete, onRestore }: ThreadActions,
  close: () => void, reader?: Props) {
  const select = (action?: () => void) => action && (() => { close(); action(); });
  const flag = canModify && !busy ? onFlag : undefined;
  const move = canModify && !busy ? (inTrash ? onRestore : onDelete) : undefined;
  const sender = reader?.sender;
  return <div className="dc-inbox-action-menu">
    <button role="menuitem" type="button" onClick={select(onPin)}>
      {pinned ? <PinOff size={16} /> : <Pin size={16} />}<span>{pinned ? 'Unpin thread' : 'Pin thread'}</span>
    </button>
    <button role="menuitem" type="button" disabled={!flag} onClick={select(flag)}>
      {flagged ? <FlagOff size={16} /> : <Flag size={16} />}<span>{flagged ? 'Remove flag' : 'Flag thread'}</span>
    </button>
    {reader && <button role="menuitem" type="button" disabled={!reader.canReply} onClick={select(reader.onReplyAll)}>
      <ReplyAll size={16} /><span>Reply All</span>
    </button>}
    <button role="menuitem" type="button" disabled={!move} onClick={select(move)}>
      {inTrash ? <Undo size={16}/> : <Trash2 size={16}/>}<span>{inTrash ? 'Restore To Original Folder' : 'Move To Trash'}</span>
    </button>

    {reader && <button role="menuitem" type="button" disabled={!canModify || busy}
      onClick={canModify && !busy ? select(reader.onRead) : undefined}>
      {reader.unread ? <MailOpen size={16} /> : <Mail size={16} />}<span>{reader.unread ? 'Mark as read' : 'Mark as unread'}</span>
    </button>}
    {reader && <button role="menuitem" type="button" disabled={!canModify || busy || !reader.inInbox}
      onClick={canModify && !busy && reader.inInbox ? select(reader.onArchive) : undefined}>
      <Archive size={16} /><span>Archive</span>
    </button>}
    {reader && sender && (sender.canManage === true ? <>
      <hr />
      <button role="menuitem" type="button" disabled={busy || sender.loading} onClick={select(() => reader.onSender('unsubscribe'))}><Unsubscribe size={16} /><span>Unsubscribe From Sender</span></button>
      <button role="menuitem" type="button" disabled={busy || sender.loading} onClick={select(() => reader.onSender(sender.blocked ? 'unblock-sender' : 'block-sender'))}>{sender.blocked ? <Unblock size={16} /> : <Ban size={16} />}<span>{sender.blocked ? 'Unblock Sender' : 'Block Future Mail'}</span></button>
    </> : <p>{sender.loading ? 'Checking sender actions…' : 'Unsubscribe and sender blocking aren’t available for this connection yet.'}</p>)}
    {!canModify && <p>Pinning works on this device. Reconnect in Settings to flag or move mail.</p>}
  </div>;
}
