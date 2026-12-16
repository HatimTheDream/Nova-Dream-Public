import { z } from 'zod';
import { Fault } from './store.js';
import type { AssistantOperation } from '../../packages/domain/assistant.js';
import { previewLimit, type ReplyCursor, type ReplyUpdate } from '../../packages/domain/assistant-reply.js';

const cursor = z.object({
  id: z.uuid(), conversationId: z.uuid(), epoch: z.uuid(),
  after: z.string().regex(/^(0|[1-9][0-9]{0,14})$/).transform(Number),
}).strict();
export function replyCursor(query: URLSearchParams): ReplyCursor {
  const parsed = cursor.safeParse(Object.fromEntries(query));
  if (query.size !== 4 || !parsed.success)
    throw new Fault(400, 'reply_query', 'Choose one active reply.');
  return parsed.data;
}

const held = new Set(['prepared', 'dispatching', 'accepted', 'running']);
const changed = (op: AssistantOperation, after: number) => op.cancelRequested || !held.has(op.state) || op.lastSequence > after;

/** One short read per visible reply. Bound the number of subscribers and
 * return only current text. Waiting never retains a socket or a Store after
 * cancellation. Observe writes by their ID only, never relay event payloads. */
export class ReplyReaders {
  private waiting = new Map<() => void, string>();
  private stopped = false;
  // Some gateway frames contain only the suffix after a full snapshot.
  // Reconstruct contiguous text in memory for preview only. No fragment
  // ever enters the operation record, history, automatic work or a retry.
  private frames = new Map<string, { run: string; item?: string; sequence: number; text: string; base: string }>();
  private generation = 0;
  reset() {
    this.generation++;
    this.frames.clear();
    for (const wake of this.waiting.keys()) wake();
  }
  close() { this.stopped = true; this.reset(); }
  observe(op: AssistantOperation, stream: string, detail: Record<string, unknown>) {
    const prior = this.frames.get(op.id);
    this.frames.delete(op.id);
    if (!op.nativeRunId || op.context.directAgent || op.steerTarget || op.cancelRequested ||
      op.state !== 'running' || !Number.isSafeInteger(op.lastSequence) || op.text.length > previewLimit) return;
    const item = typeof detail.itemId === 'string' && detail.itemId ? detail.itemId : undefined;
    if (stream === 'assistant' && typeof detail.text === 'string') {
      if (this.frames.size >= 24) this.frames.delete(this.frames.keys().next().value!);
      this.frames.set(op.id, { run:op.nativeRunId, sequence:op.lastSequence, item, text:op.text, base:op.text });
      return;
    }
    if (!prior || prior.run !== op.nativeRunId || prior.sequence + 1 !== op.lastSequence || prior.base !== op.text) return;
    if (stream === 'assistant') {
      if (prior.item !== item || typeof detail.delta !== 'string' || detail.replace === true ||
          prior.text.length + detail.delta.length > previewLimit) return;
      prior.text += detail.delta;
    }
    prior.sequence = op.lastSequence;
    this.frames.set(op.id, prior);
  }
  forget(id: string) { this.frames.delete(id); }
  notify(id: string) {
    for (const [wake, key] of this.waiting) if (id === key) wake();
  }
  async read(request: ReplyCursor, signal: AbortSignal, current: () => AssistantOperation): Promise<ReplyUpdate> {
    const { id, conversationId, epoch, after } = request;
    const generation = this.generation;
    const check = () => {
      if (this.stopped || signal.aborted) throw new Fault(503, 'reply_closed', 'Return to this conversation to check the reply.');
      const op = current();
      if (generation !== this.generation || op.id !== id || op.conversationId !== conversationId || op.epoch !== epoch ||
          op.steerTarget || op.context.directAgent || op.lastSequence < after)
        throw new Fault(409, 'reply_changed', 'Check the current conversation.');
      return op;
    };
    const initial = check();
    if (!changed(initial, after)) {
      if (this.waiting.size >= 24) throw new Fault(429, 'reply_busy', 'Use the current conversation status.');
      await new Promise<void>(resolve => {
        const wake = () => {
          clearTimeout(timer);
          this.waiting.delete(wake);
          signal.removeEventListener('abort', wake);
          resolve();
        };
        const timer = setTimeout(wake, 3200);
        this.waiting.set(wake, id);
        signal.addEventListener('abort', wake, { once: true });
      });
    }
    const op = check();
    const key = { id, conversationId, epoch, sequence: op.lastSequence };
    if (op.cancelRequested || !held.has(op.state) || op.text.length > previewLimit) return { ...key, state: 'settled' };
    if (op.lastSequence > after) {
      const frame = this.frames.get(id);
      const text = frame && frame.sequence === op.lastSequence && frame.run === op.nativeRunId &&
        frame.base === op.text ? frame.text : op.text;
      return { ...key, state: 'text', text };
    }
    return { ...key, state: 'waiting', preview: this.frames.has(id) };
  }
}
