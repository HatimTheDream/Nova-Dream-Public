import { z } from 'zod';
import { laterReply, replyActionSchema, replyListSchema, sameMailThread, type ReplyLink, type ReplyList } from '../../packages/domain/reply-links.js';
import type { MailDeliveryService } from './mail-delivery.js';
import { Fault, type Store } from './store.js';

const key = 'workspace:reply-links';
const version = z.number().int().positive();
const item = z.object({
  id: z.uuid(), taskId: z.string().min(1).max(200).startsWith('task:'), revision: version,
  receipt: z.uuid(), owner: z.string().min(1).max(200), operationRevision: version,
  attachedAt: z.number().finite(), confirmed: z.boolean(),
}).strict();
const ledger = z.object({
  epoch: z.uuid(), revision: z.number().int().nonnegative(), rows: z.array(item).max(32),
}).strict().refine(({ rows }) => (['id', 'taskId', 'receipt'] as const).every(k => new Set(rows.map(r => r[k])).size === rows.length));
type Row = z.infer<typeof item>;

export class ReplyLinks {
  constructor(private store: Store, private delivery: Pick<MailDeliveryService, 'followUp'>, private now = Date.now) {}

  private open(taskId: string, revision: number) {
    const task = this.store.readEntity('task', taskId);
    return task && task.revision === revision && !task.value.trashed && ['active', 'open'].includes(task.value.status);
  }

  private saved(): z.infer<typeof ledger> {
    const value = this.store.internalRead<z.infer<typeof ledger>>(key);
    if (!value || value.epoch !== this.store.epoch) return { epoch: this.store.epoch, revision: 0, rows: [] };
    return ledger.parse(value);
  }

  private view(row: Row, device: string): ReplyLink | undefined {
    const { id, taskId, revision, confirmed, attachedAt } = row;
    if (!this.open(taskId, revision)) return;
    const mail = this.delivery.followUp(row.owner, row.receipt);
    if (!mail || mail.version !== row.operationRevision) return;
    return { id, taskId, revision, attachedAt, confirmed, pointer: mail.pointer, sender: mail.sender,
      ...(device === row.owner ? { ownReceipt: row.receipt } : {}) };
  }

  read(device: string): ReplyList {
    const { epoch, revision, rows } = this.saved();
    const links: ReplyLink[] = [], unavailable: ReplyList['unavailable'] = [];
    for (const row of rows) {
      const link = this.view(row, device);
      if (link) links.push(link);
      else if (this.open(row.taskId, row.revision)) {
        // The task owner can release this slot without receiving any mail or delivery identity.
        unavailable.push({ id: row.id, taskId: row.taskId, revision: row.revision });
      }
    }
    return replyListSchema.parse({ epoch, deviceId: device, revision, links, unavailable });
  }

  change(device: string, raw: unknown) {
    const input = replyActionSchema.parse(raw);
    const result = this.store.admit(device, input, { type: 'reply-links.change', ...input }, () => {
      const saved = this.saved();
      const stale = () => new Fault(409, 'reply_link_changed', 'The follow-up changed. Review the latest task and email.');
      if (input.expectedRevision !== saved.revision) throw stale();
      const rows = saved.rows.filter(r => this.open(r.taskId, r.revision));
      if (input.action === 'link') {
        const mail = this.delivery.followUp(device, input.receipt);
        if (!mail || !this.open(input.taskId, input.revision)) throw stale();
        const before = rows.find(r => r.taskId === input.taskId);
        if (before?.id !== input.replace || (before && !this.view(before, device))) throw stale();
        if (before) rows.splice(rows.indexOf(before), 1);
        if (rows.length >= 32) throw new Fault(409, 'reply_link_limit', 'Unlink an earlier follow-up first.');
        for (const row of rows) {
          const other = this.view(row, device);
          if (row.receipt === input.receipt || (other && sameMailThread(mail.pointer, other.pointer)))
            throw new Fault(409, 'reply_thread_linked', 'This conversation already has a task. Unlink it first.');
        }
        rows.unshift({ id: input.requestId, taskId: input.taskId, revision: input.revision, owner: device, receipt: input.receipt,
          operationRevision: mail.version, attachedAt: this.now(), confirmed: false });
      } else {
        const row = rows.find(r => r.id === input.id);
        if (!row) throw stale();
        if (input.action === 'unlink') rows.splice(rows.indexOf(row), 1);
        else {
          const link = this.view(row, device);
          if (!link || link.confirmed || !laterReply(link, input.observation) ||
              input.observation.at > this.now() + 120000) throw stale();
          row.confirmed = true;
        }
      }
      const revision = saved.revision + 1;
      this.store.internalWrite(key, ledger.parse({ epoch: input.epoch, revision, rows }));
      return { revision };
    });
    return { revision: result.value.revision, current: this.read(device) };
  }
}
