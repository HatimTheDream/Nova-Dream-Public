import { ComposerMenu } from '../../../ComposerMenu';
import { Archive, ChevronDown, Flag, Mail, MailCheck, Pin, Trash2, Undo } from '../../components/icons';

type Props = {
  pinned: boolean;
  flagged: boolean;
  canModify: boolean;
  inTrash: boolean;
  inInbox: boolean;
  onPin(): void;
  onFlag(): void;
  onReview(action: 'mark-read' | 'mark-unread' | 'archive' | 'delete' | 'restore'): void;
};

export function InboxSelectionActions({ pinned, flagged, canModify, inTrash, inInbox, onPin, onFlag, onReview }: Props) {
  const items = [
    { label: pinned ? 'Unpin' : 'Pin', icon: Pin, run: onPin },
    { label: flagged ? 'Remove flag' : 'Flag', icon: Flag, run: canModify && onFlag },
    { label: 'Mark as read', icon: MailCheck, run: canModify && (() => onReview('mark-read')) },
    { label: 'Mark as unread', icon: Mail, run: canModify && (() => onReview('mark-unread')) },
    { label: 'Archive', icon: Archive, run: canModify && inInbox && (() => onReview('archive')) },
    { label: inTrash ? 'Restore' : 'Move to trash', icon: inTrash ? Undo : Trash2,
      run: canModify && (() => onReview(inTrash ? 'restore' : 'delete')) },
  ];
  return <ComposerMenu label="Actions for selected conversations" text="Actions"
    className="dc-selection-actions" kind="menu" placement="below" icon={<ChevronDown size={16} />}>
    {close => <div className="dc-inbox-action-menu">
      {items.map(({ label, icon: Icon, run }) => <button key={label} type="button" role="menuitem"
        disabled={!run} onClick={run ? () => { close(); run(); } : undefined}>
        <Icon size={16} /><span>{label}</span>
      </button>)}
    </div>}
  </ComposerMenu>;
}
