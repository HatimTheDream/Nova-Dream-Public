import { z } from 'zod';
import { mailSourceSchema } from './mail-contact.js';

const id = z.string().min(1).max(200).startsWith('task:');
const revision = z.number().int().positive();
export const replyPointerSchema = z.object({
  epoch: z.uuid(), generation: z.uuid(), source: mailSourceSchema,
  messageId: z.string().min(1).max(2048), subject: z.string().max(500), updatedAt: z.number().finite(),
}).strict();
const observation = z.object({
  generation: z.uuid(), source: mailSourceSchema,
  messageId: z.string().min(1).max(2048), sender: z.string().min(1).max(320), at: z.number().finite(),
}).strict();
const base = z.object({ requestId: z.uuid(), epoch: z.uuid(), expectedRevision: z.number().int().nonnegative() }).strict();
export const replyActionSchema = z.discriminatedUnion('action', [
  base.extend({ action: z.literal('link'), receipt: z.uuid(), taskId: id, revision, replace: z.uuid().optional() }),
  base.extend({ action: z.literal('unlink'), id: z.uuid() }),
  base.extend({ action: z.literal('confirm'), id: z.uuid(), observation }),
]);
const link = z.object({
  id: z.uuid(), taskId: id, revision, attachedAt: z.number().finite(), confirmed: z.boolean(),
  pointer: replyPointerSchema, sender: z.string().max(320), ownReceipt: z.uuid().optional(),
}).strict();
export const replyListSchema = z.object({
  epoch: z.uuid(), deviceId: z.string().min(1).max(200), revision: z.number().int().nonnegative(),
  links: z.array(link).max(32),
  unavailable: z.array(link.pick({ id: true, taskId: true, revision: true })).max(32).default([]),
}).strict();
export type ReplyLink = z.infer<typeof link>;
export type ReplyList = z.infer<typeof replyListSchema>;
export type ReplyAction = z.infer<typeof replyActionSchema>;
export type ReplyChange = ReplyAction extends infer A ? A extends ReplyAction ? Omit<A, keyof z.infer<typeof base>> : never : never;
export type Observation = z.infer<typeof observation>;
export type ReplyPointer = z.infer<typeof replyPointerSchema>;

export function sameMailThread(a: ReplyPointer, b: ReplyPointer) {
  return a.epoch === b.epoch && a.generation === b.generation && a.source.provider === b.source.provider &&
    a.source.accountId === b.source.accountId && a.source.threadId === b.source.threadId;
}

// This supports an explicit user confirmation, never a provider verification or permission to send.
export function laterReply(link: Pick<ReplyLink, 'pointer' | 'sender'>, seen?: Observation) {
  return !!seen && !!link.sender && seen.sender.toLowerCase() === link.sender.toLowerCase() &&
    seen.messageId !== link.pointer.messageId && seen.at > link.pointer.updatedAt &&
    seen.generation === link.pointer.generation && seen.source.accountId === link.pointer.source.accountId &&
    seen.source.threadId === link.pointer.source.threadId && seen.source.provider === link.pointer.source.provider;
}
