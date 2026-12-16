import { z } from 'zod';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import { reminderInstant } from '../../../packages/domain/reminders';
import type { ShelfReply } from './dreamclaw/reply-resume';
import type { ReplyLink } from '../../../packages/domain/reply-links';
import type { homeTodayState } from './home-today-state';

type Today = ReturnType<typeof homeTodayState>;
type Row = Entity<Task>;
const waitSchema = z.object({ receipt: z.uuid(), taskId: z.string().min(1).max(200), revision: z.number().int().positive() }).strict();
export type ReplyWait = z.infer<typeof waitSchema>;
const saved = z.object({ scope: z.string(), links: z.array(waitSchema).max(32) }).strict();

/** A hint for this tab only. No titles, email addresses, message contents or changes to saved tasks. */
export function waitScope(snapshot: Pick<Snapshot, 'epoch' | 'deviceId'>, today: Pick<Today, 'date' | 'timezone'>) {
  return JSON.stringify([snapshot.epoch, snapshot.deviceId, today.date, today.timezone]);
}
export function readWaits(raw: string | null, scope: string): ReplyWait[] {
  if (!raw || raw.length > 24000) return [];
  try {
    const state = saved.safeParse(JSON.parse(raw)).data;
    if (!state || state.scope !== scope ||
        new Set(state.links.map(i => i.taskId)).size !== state.links.length ||
        new Set(state.links.map(i => i.receipt)).size !== state.links.length) return [];
    return state.links;
  } catch { return []; }
}
export function changeWait(links: ReplyWait[], receipt: string, task?: Row) {
  const remaining = links.filter(i => i.receipt !== receipt && i.taskId !== task?.id);
  if (!task) return remaining;
  if (remaining.length >= 32) return;
  const item = waitSchema.safeParse({ receipt, taskId: task.id, revision: task.revision }).data;
  if (item) return [...remaining, item];
}

export function linkChoices(today: Today) {
  const visible = new Set([...today.planned, ...today.attention, ...today.other, ...today.routines]);
  return today.ready.filter(t => visible.has(t) && t.revision > 0 && !t.value.trashed &&
    (t.value.status === 'open' || t.value.status === 'active'));
}
export function matchWait(links: ReplyWait[], receipt: string, tasks: Row[]) {
  const link = links.find(i => i.receipt === receipt);
  return link && tasks.find(t => t.id === link.taskId && t.revision === link.revision);
}

/** Return a task to the ordinary ranking early enough to act. Unknown timing never hides a deadline. */
export function waitTiming(task: Task, today: Pick<Today, 'date'|'timezone'>, now: number) {
  const zone = task.timezone ?? today.timezone;
  if (!task.due) return { hold: true };
  if (!task.dueTime) return { hold: task.due >= today.date && zone === today.timezone };
  const due = reminderInstant({ date: task.due, time: task.dueTime, timezone: zone }).instant;
  if (due === null) return { hold: false };
  const checkAt = due - Math.max(15, task.estimateMinutes ?? 0) * 60_000;
  return { due, checkAt, hold: now < checkAt };
}
export function followReplies(today: Today, now: number, shelf: ShelfReply[], links: ReplyWait[], shared: ReplyLink[] = []) {
  const tasks = links.length ? linkChoices(today) : [];
  // Keep yesterday's open follow-ups visible, even if they are no longer on today's plan.
  // Unanswered mail may defer work for at most one day, never beyond its earlier deadline check.
  const saved = shared.flatMap(link => {
    const task = today.active.find(t => t.id === link.taskId && t.revision === link.revision);
    if (!task || task.value.trashed || !['open', 'active'].includes(task.value.status)) return [];
    const reply: ShelfReply = { pointer: link.pointer, receipt: link.id, confirmed: link.confirmed, label: 'Check Reply' };
    const { hold, due, checkAt } = waitTiming(task.value, today, now);
    const until = Math.min(link.attachedAt + 86400000, checkAt ?? Infinity);
    return [{ reply, task, due, checkAt: until, waiting: !link.confirmed && hold && now >= link.attachedAt && now < until }];
  });
  // A local, unsent draft in the same thread is separate work. Suppress only the exact accepted operation.
  const retained = shelf.filter(r => !r.receipt || !shared.some(link => link.ownReceipt === r.receipt));
  const legacy = retained.flatMap(reply => {
    const task = reply.receipt && matchWait(links, reply.receipt, tasks);
    if (!task || saved.some(row => row.task.id === task.id)) return [];
    const { hold, due, checkAt } = waitTiming(task.value, today, now);
    return [{ reply, task, due, checkAt, waiting: !reply.confirmed && hold }];
  });
  const linked = [...saved, ...legacy];
  const parked = new Set(linked.filter(i => i.waiting).map(i => i.task.id));
  const ready = parked.size ? today.ready.filter(t => !parked.has(t.id)) : today.ready;
  const visible = retained.filter(r => !r.confirmed && !linked.some(i => i.reply === r));
  return { linked, ready, visible };
}
