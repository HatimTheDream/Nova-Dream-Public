import { useCallback, useEffect, useRef, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import { replyListSchema, type ReplyAction, type ReplyChange, type ReplyList } from '../../../packages/domain/reply-links';
import { ApiError, request } from './api';

/** Only mount in Inbox and Today. Shared mail references never enter the offline snapshot or a writing journal. */
export function useReplyLinks(snapshot: Snapshot, enabled = true) {
  const { epoch, deviceId } = snapshot;
  const [data, setData] = useState<ReplyList>(), [busy, setBusy] = useState(false);
  const [warning, report] = useState('');
  const attempt = useRef<ReplyAction | undefined>(undefined);
  const series = useRef(0), posting = useRef(false);
  const list = enabled && data?.epoch === epoch && data.deviceId === deviceId ? data : undefined;

  const accept = useCallback((value: unknown) => {
    const current = replyListSchema.parse(value);
    if (current.epoch !== epoch || current.deviceId !== deviceId) throw Error('Scope changed');
    setData(previous => previous && previous.epoch === epoch && previous.deviceId === deviceId &&
      previous.revision > current.revision ? previous : current);
    return current;
  }, [epoch, deviceId]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!enabled || posting.current) return;
    const sequence = ++series.current;
    try {
      const next = await request<ReplyList>('mail/reply-links', undefined, signal);
      if (signal?.aborted || sequence !== series.current) return;
      accept(next);
      report('');
    } catch {
      if (!signal?.aborted && sequence === series.current) {
        setData(undefined);
        report('Follow-ups unavailable. Your tasks are still here.');
      }
    }
  }, [enabled, accept]);

  useEffect(() => {
    attempt.current = undefined;
    posting.current = false;
    setBusy(false);
    report('');
    setData(undefined);
    return () => { series.current++; };
  }, [epoch, deviceId, enabled]);

  // Use the canonical snapshot refresh cadence and recheck permissions on returning to this tab.
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const read = () => { if (!document.hidden) void refresh(controller.signal); };
    read();
    document.addEventListener('visibilitychange', read);
    return () => { document.removeEventListener('visibilitychange', read); controller.abort(); };
  }, [snapshot, enabled, refresh]);

  async function save(change: ReplyChange, revision = list?.revision): Promise<string> {
    if (posting.current) return 'Finish saving this follow-up first.';
    if (!list || revision !== list.revision) return 'Follow-ups changed. Review the latest link.';
    const previous = attempt.current;
    const input = { epoch, requestId: previous?.requestId ?? crypto.randomUUID(), expectedRevision: revision, ...change };
    if (previous && JSON.stringify(input) !== JSON.stringify(previous)) input.requestId = crypto.randomUUID();
    attempt.current = input;
    const id = ++series.current;
    posting.current = true;
    setBusy(true);
    let readAgain = false;
    try {
      const response = await request<{ revision: number; current: ReplyList }>('mail/reply-links', input);
      if (id !== series.current) return 'The workspace changed.';
      if (response.revision !== revision + 1 || response.current.revision < response.revision) throw Error('Missing receipt');
      const current = accept(response.current);
      attempt.current = undefined;
      report('');
      return current.revision !== response.revision ? 'A newer follow-up is available. Review the latest link.' : '';
    } catch (cause) {
      if (id !== series.current) return 'The workspace changed.';
      readAgain = true;
      return cause instanceof ApiError ? cause.message : 'Save not confirmed. Check the latest follow-up before retrying.';
    } finally {
      if (id === series.current) {
        posting.current = false;
        setBusy(false);
        if (readAgain) void refresh();
      }
    }
  }

  return { list, busy, save, refresh, warning };
}
export type ReplyLinksController = ReturnType<typeof useReplyLinks>;
