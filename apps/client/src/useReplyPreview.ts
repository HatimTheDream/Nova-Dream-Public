import { useEffect, useRef, useState } from 'react';
import type { AssistantOperation } from '../../../packages/domain/assistant';
import { previewLimit, type ReplyUpdate } from '../../../packages/domain/assistant-reply';
import { request } from './api';

type Text = Extract<ReplyUpdate, {state: 'text'}>;
/** This view can paint interim text only. It never merges into history,
 * changes operation state or controls a send, cancellation or saved reply. */
export function useReplyPreview(op: AssistantOperation | undefined, enabled: boolean, reconcile: () => Promise<void>) {
  const [frame, setFrame] = useState<(Text & { owner: string })>();
  const eligible = !!op && enabled && !op.context.directAgent && !op.steerTarget && !op.cancelRequested &&
    ['prepared', 'dispatching', 'accepted', 'running'].includes(op.state) && Number.isSafeInteger(op.lastSequence);
  const id = eligible ? op.id : undefined;
  const conversationId = eligible ? op.conversationId : undefined, epoch = eligible ? op.epoch : undefined;
  const owner = eligible ? JSON.stringify([id, epoch, conversationId, op.deviceId, op.requestId, op.nativeId, op.nativeKey, op.nativeRunId, op.connectionGeneration]) : '';
  const latest = useRef({op, reconcile, owner}); latest.current = {op, reconcile, owner};
  useEffect(() => {
    setFrame(undefined);
    if (!id || !conversationId || !epoch) return;
    let stopped = false, controller: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    // A regular state read can have the same sequence as a longer, in-memory
    // preview. Re-read that last frame on entry and keep independent cursors.
    let after = Math.max(0, (latest.current.op?.lastSequence ?? 0) - 1);
    const read = async () => {
      if (stopped || document.hidden || controller || latest.current.owner !== owner || !latest.current.op) return;
      const transport = new AbortController(); controller = transport;
      const live = () => !stopped && !document.hidden && !transport.signal.aborted && latest.current.owner === owner;
      const params = new URLSearchParams({id,conversationId,epoch,after:String(after)});
      try {
        const next = await request<ReplyUpdate>('assistant/reply?' + params, undefined, transport.signal, 6500);
        if (!live() || next.id !== id || next.epoch !== epoch || next.conversationId !== conversationId ||
          !Number.isSafeInteger(next.sequence) || next.sequence < after) return;
        if (next.state === 'settled') { setFrame(undefined); void latest.current.reconcile().catch(() => undefined); return; }
        if (next.state === 'text') {
          if (next.sequence <= after || typeof next.text !== 'string' || next.text.length > previewLimit) return;
          after = next.sequence;
          setFrame({ ...next, owner });
        } else if (next.state !== 'waiting' || next.sequence !== after) return;
        else if (!next.preview) setFrame(undefined);
        // Coalesce bursts. At most one request at a time, no busy retry loop.
        timer = setTimeout(read, 120);
      } catch {
        // The existing authenticated state/history readers keep working on
        // older services, networks without held requests and failed reads.
        if (live()) setFrame(undefined);
      } finally { if (controller === transport) controller = undefined; }
    };
    const stopRead = () => { clearTimeout(timer); controller?.abort(); controller = undefined; };
    const visibility = () => {
      stopRead(); setFrame(undefined);
      after = Math.max(0, (latest.current.op?.lastSequence ?? 0) - 1);
      if (!document.hidden) void read();
    };
    document.addEventListener('visibilitychange', visibility); void read();
    return () => { stopped = true; stopRead(); document.removeEventListener('visibilitychange', visibility); };
  }, [id, conversationId, epoch, owner]);
  if (!eligible || !frame || frame.owner !== owner || frame.sequence < op.lastSequence ||
      frame.sequence === op.lastSequence && !frame.text.startsWith(op.text)) return op;
  return { ...op, text: frame.text };
}
