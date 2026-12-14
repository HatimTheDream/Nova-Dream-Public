import type { ComponentProps } from 'react';
import { Flag, Pin, ShieldAlert } from '../../components/icons';
import { InboxRowActions } from '../../InboxThreadActions';
import { formatThreadListDate } from './inbox-format';

type Props = {
  thread: { subject: string; messageCount: number; date: string; bucket: string };
  sender: string;
  account?: string;
  preview: string;
  density: 'compact' | 'comfortable' | 'spacious';
  selected: boolean;
  current: boolean;
  reading: boolean;
  unread: boolean;
  onSelect(): void;
  onOpen(): void;
  actions: Omit<ComponentProps<typeof InboxRowActions>, 'label'>;
};

export function InboxThreadRow({ thread, sender, account, preview, density, selected, current,
  reading, unread, onSelect, onOpen, actions }: Props) {
  const subject = thread.subject || '(No subject)';
  const description = [subject, sender, account].filter(Boolean).join(', ');
  return <div data-inbox-row data-density={density} data-unread={unread}
    data-active={selected || (reading && current)} className="dc-thread">
    <label className="dc-mail-row-select">
      <input type="checkbox" checked={selected} onChange={onSelect} aria-label={`Select thread ${description}`} />
    </label>
    <button type="button" data-inbox-thread data-inbox-thread-date={thread.date}
      data-inbox-thread-pinned={actions.pinned} aria-current={current ? 'true' : undefined} onClick={onOpen}>
      <span className="dc-thread-identity">
        <span className="dc-thread-sender">
          <bdi className="dc-mail-sender" title={sender}>{sender}</bdi>
          <span role="img" data-read-state={unread ? 'unread' : 'read'} aria-label={unread ? 'Unread' : 'Read'} />
          {thread.messageCount > 1 && <span className="dc-thread-count" aria-label={`${thread.messageCount} messages`}>{thread.messageCount}</span>}
          {thread.bucket === 'safe_review' && <ShieldAlert size={15} aria-label="Held for safe review" />}
          {actions.pinned && <Pin size={14} aria-label="Pinned" />}
          {actions.flagged && <Flag size={14} aria-label="Flagged" />}
        </span>
        {account && <bdi className="dc-thread-account" title={account} aria-label={`Account: ${account}`}>{account}</bdi>}
      </span>
      <span className="dc-thread-content">
        <bdi className="dc-mail-subject" title={subject}>{subject}</bdi>
        {preview && <bdi className="dc-thread-preview">{preview}</bdi>}
      </span>
      <time dateTime={thread.date} title={thread.date}>{formatThreadListDate(thread.date)}</time>
    </button>
    <InboxRowActions {...actions} label={`Actions for ${description}`} />
  </div>;
}
