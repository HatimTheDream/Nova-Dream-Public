import { z } from 'zod';
import type { AccountsState } from '../../../../packages/domain/accounts';
import { mailSourceSchema } from '../../../../packages/domain/mail-contact';
import type { MailDeliveryReview } from '../../../../packages/domain/mail-delivery';
import type { InboxDeliveryRecord, createInboxDeliveryJournal } from './inbox-delivery-journal';
import type { createInboxWriting } from './inbox-writing';
import { readLocal } from '../api';

const schema = z.object({ epoch: z.uuid(), generation: z.uuid(), source: mailSourceSchema,
  messageId: z.string().min(1).max(2048), subject: z.string().max(500), updatedAt: z.number().finite() }).strict();
export type ReplyResume = z.infer<typeof schema>;
export function readReply(value: unknown): ReplyResume | undefined {
  if (!value || typeof value !== 'string' || value.length > 12000) return;
  try { return schema.safeParse(JSON.parse(value)).data; } catch { return; }
}
export function sameReply(a?: ReplyResume, b?: ReplyResume) {
  return !!a && !!b && a.epoch === b.epoch && a.generation === b.generation && a.source.accountId === b.source.accountId &&
    a.source.provider === b.source.provider && a.source.threadId === b.source.threadId && a.messageId === b.messageId;
}

export const retainedWriting = new Map<string, ReturnType<typeof createInboxWriting>>();
export const retainedDelivery = new Map<string, ReturnType<typeof createInboxDeliveryJournal>>();
type Fields = Record<string, string | boolean>;
type Records = Record<string, InboxDeliveryRecord>;
export type ShelfReply = { pointer: ReplyResume; label: string; receipt?: string; confirmed?: boolean };
/** Wait only for this exact accepted send. No draft or uncertain request can move a task. */
export function acceptedReceipt(review: MailDeliveryReview | undefined, pointer: ReplyResume | undefined) {
  if (!review || !pointer || review.mode !== 'send' || review.state !== 'accepted' || review.superseded ||
      review.epoch !== pointer.epoch || review.generation !== pointer.generation || review.accountId !== pointer.source.accountId ||
      review.provider !== pointer.source.provider || review.source?.messageId !== pointer.messageId ||
      review.source.threadId !== pointer.source.threadId) return;
  return z.uuid().safeParse(review.id).data;
}
export function readReplyShelf(epoch: string, device: string, window: { id: string; previous?: string }, withConfirmed = false) {
  function values<T>(key: string) {
    return readLocal<T>(key + window.id) ?? (window.previous ? readLocal<T>(key + window.previous) : undefined);
  }
  const fields = retainedWriting.get(device + ':' + window.id)?.getState().fields ??
    values<Fields>('e3:inbox-writing:' + device + ':') ?? {};
  const records = retainedDelivery.get(epoch + ':' + device + ':' + window.id)?.store.getState().records ??
    values<Records>('e3:inbox-delivery:' + epoch + ':' + device + ':') ?? {};
  return resumeReplies(epoch, fields, records, withConfirmed);
}
export function resumeReplies(epoch: string, fields: Fields, records: Records, withConfirmed = false) {
  const unique = new Map<string, ShelfReply>();
  for (const [key, value] of Object.entries(fields)) {
    if (!key.endsWith(',"replyResume"]')) continue;
    let source: string;
    try { [source] = JSON.parse(key); } catch { continue; }
    const pointer = readReply(value);
    const body = fields[JSON.stringify([source, 'replyBody'])];
    if (!pointer || pointer.epoch !== epoch || typeof source !== 'string' || !source.startsWith('reply:') ||
        typeof body !== 'string' || !body.trim()) continue;
    const record = records[source], review = record?.review;
    if (record && (record.prepare?.epoch !== epoch || record.prepare.generation !== pointer.generation ||
        record.prepare.accountId !== pointer.source.accountId)) continue;
    if (review && (review.source?.threadId !== pointer.source.threadId || review.source?.messageId !== pointer.messageId ||
        review.epoch !== epoch || review.generation !== pointer.generation || review.provider !== pointer.source.provider ||
        review.accountId !== pointer.source.accountId || review.superseded)) continue;
    const receipt = record?.pending ? undefined : acceptedReceipt(review, pointer);
    const confirmed = !!receipt && fields[JSON.stringify([source, 'confirmedReply'])] === receipt;
    if (confirmed && !withConfirmed) continue;
    const label = record?.pending || review?.state === 'uncertain' || review?.state === 'running' ? 'Check Send Status' :
      review?.state === 'accepted' ? 'Sent To Provider · Check Reply' : review?.state === 'prepared' ? 'Review Reply' : 'Resume Reply';
    const id = JSON.stringify([pointer.source.provider, pointer.source.accountId, pointer.source.threadId]);
    if ((unique.get(id)?.pointer.updatedAt ?? -Infinity) < pointer.updatedAt) unique.set(id, { pointer, label, ...(receipt ? { receipt, confirmed } : {}) });
  }
  return [...unique.values()].sort((a,b) => b.pointer.updatedAt - a.pointer.updatedAt);
}
/** A later response is evidence to inspect. Only the owner can mark the outcome confirmed. */
export function responseToReview(review: MailDeliveryReview | undefined, source: ReplyResume | undefined,
  message: { id: string; from: string; date: string; isDraft?: boolean; labelIds?: string[] } | null,
  address: (value: string) => string, own: ReadonlySet<string>) {
  if (!review?.source || !source || !message || review.state !== 'accepted' || review.mode !== 'send' ||
      source.epoch !== review.epoch || source.generation !== review.generation || source.source.accountId !== review.accountId ||
      source.source.provider !== review.provider || review.source.threadId !== source.source.threadId ||
      message.id === review.source.messageId || message.id !== source.messageId || message.isDraft || message.labelIds?.includes('DRAFT') ||
      !(Date.parse(message.date) > Date.parse(review.updatedAt))) return false;
  const sender = address(message.from).toLowerCase();
  return !!sender && !own.has(sender) && sender === address(review.source.from).toLowerCase();
}
export function canResume(pointer: ReplyResume, accounts: AccountsState) {
  return accounts.accounts.some(a => a.id === pointer.source.accountId && a.provider === pointer.source.provider &&
    a.generation === pointer.generation && a.state === 'connected' && a.capabilities.mailRead);
}
