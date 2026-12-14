import { useEffect, useRef, useState } from 'react';
import type { ModuleAction } from '../../../packages/domain/module-actions';
import type { AppDestination } from '../../../packages/domain/app-actions';
import { readLocal, request, saveLocal } from './api';
import { consumeAssistantAppAction, isActiveReview, type AppActionOutcome } from './assistant-app-actions';
import { ActionCard } from './ActionCard';
import { reconcileDecision } from './module-decision';
import { pollReader } from './polling';
import { RefreshReader } from './refresh-reader';
import './module-actions.css';

type Props = {
  conversationId?: string;
  assignmentId?: string;
  epoch: string;
  deviceId?: string;
  onOpenApp?: (destination: AppDestination) => boolean;
  refreshWorkspace: () => Promise<void>;
  working?: boolean;
};
type Feed = {
  reader: RefreshReader<ModuleAction[]>;
  refresh: () => Promise<boolean>;
  interval: () => number;
  matches: (action: ModuleAction) => boolean;
};

const needsReview = (a: ModuleAction) => ['preparing', 'pending', 'unknown', 'applying'].includes(a.state);

function summary(actions: ModuleAction[], waiting: number) {
  if (waiting) return waiting === 1 ? 'Review change' : 'Review ' + waiting + ' changes';
  const applied = actions.filter(a => a.state === 'applied').length;
  const partial = actions.filter(a => a.state === 'partial').length;
  const failed = actions.filter(a => a.state === 'failed').length;
  const counts = [applied && applied + ' applied', partial && partial + ' partial', failed && failed + ' failed'];
  return ['Workspace changes', ...counts.filter(Boolean)].join(' · ');
}

export function ModuleActionTray({ conversationId, assignmentId, epoch, deviceId, onOpenApp, refreshWorkspace, working = false }: Props) {
  const scope = JSON.stringify([conversationId, assignmentId, epoch, deviceId]);
  const [feed, setFeed] = useState<{ scope: string; items: ModuleAction[] }>();
  const [error, setError] = useState('');
  const refreshRef = useRef(refreshWorkspace);
  refreshRef.current = refreshWorkspace;
  const openRef = useRef(onOpenApp);
  openRef.current = onOpenApp;
  const tray = useRef<HTMLDetailsElement>(null);
  const readerRef = useRef<Feed | null>(null);

  useEffect(() => {
    setFeed(undefined);
    setError('');
    if (!conversationId && !assignmentId) return;
    let nextInterval = 30000, signature = '', alive = true, workspaceRead = Promise.resolve();
    let revisions = new Map<string, number>();
    const reader = new RefreshReader<ModuleAction[]>({
      identity: () => scope,
      read: signal => request('assistant/module-actions', assignmentId ? { assignmentId } : { conversationId }, signal),
      accept: next => {
        const inScope = (a: ModuleAction) => a.epoch === epoch && (assignmentId
          ? a.assignmentId === assignmentId : !a.assignmentId && a.conversationId === conversationId);
        const seen = new Map(next.map(a => [a.id, a.revision]));
        if (!next.every(inScope) || seen.size !== next.length) {
          revisions.clear();
          setFeed(undefined);
          throw Error('Could not verify these changes for this conversation. Refresh to try again.');
        }
        revisions = seen;
        setFeed({ scope, items: next });
        setError('');
        nextInterval = next.some(needsReview) ? 3000 : 30000;
        if (deviceId) {
          for (const action of next) reconcileDecision({ action, epoch, deviceId });
        }
        const changed = next.filter(a => ['applied', 'partial'].includes(a.state))
          .map(a => a.id + ':' + a.revision).join('|');
        if (changed !== signature) {
          signature = changed;
          workspaceRead = refreshRef.current().catch(e => {
            if (alive) {
              signature = '';
              setError(e instanceof Error ? e.message : 'Could not refresh the saved result.');
            }
          });
        }
      },
      fail: e => setError(e instanceof Error ? e.message : 'Workspace changes are unavailable.'),
    });
    readerRef.current = {
      reader,
      refresh: async () => {
        await reader.refresh();
        await workspaceRead;
        return alive && !reader.failed;
      },
      interval: () => nextInterval,
      matches: action => revisions.get(action.id) === action.revision,
    };
    return () => {
      alive = false;
      reader.cancel();
      if (readerRef.current?.reader === reader) readerRef.current = null;
    };
  }, [scope]);
  useEffect(() => {
    const current = readerRef.current;
    if (current) return pollReader(current.reader, () => working ? 3000 : current.interval());
  }, [scope, working]);

  useEffect(() => {
    if (feed?.scope !== scope || !deviceId || !openRef.current) return;
    const current = readerRef.current;
    const key = (id: string) => `e3:app-action:${epoch}:${id}`;
    if (!current) return;
    for (const action of feed.items) {
      const visible = () => readerRef.current === current && current.matches(action) && isActiveReview(tray.current);
      void consumeAssistantAppAction(action, {
        epoch, deviceId, visible,
        open: destination => openRef.current?.(destination) ?? false,
        exclusive: async (name, work) => {
          if (!navigator.locks) {
            if (visible()) await request('assistant/app-action', {
              requestId: action.id, epoch, actionId: action.id, state: 'blocked',
              message: 'This browser cannot coordinate app actions safely across windows.',
            });
            return;
          }
          await navigator.locks.request(name, { ifAvailable: true }, async lock => {
            if (lock) await work();
          });
        },
        authorize: async actionId => (await request<{ ready: boolean }>('assistant/app-action-ready', { epoch, actionId })).ready,
        keep: id => !readLocal(key(id)) && saveLocal(key(id), { started: true }),
        previous: id => readLocal<{ outcome?: AppActionOutcome }>(key(id))?.outcome,
        retain: (id, outcome) => { saveLocal(key(id), { outcome }); },
        acknowledge: async (actionId, outcome) => {
          await request('assistant/app-action', { requestId: actionId, epoch, actionId, ...outcome });
        },
      }).catch(error => {
        if (readerRef.current === current) setError(error instanceof Error ? error.message : 'The app action result is unconfirmed.');
      });
    }
  }, [feed, scope, epoch, deviceId]);

  const items = feed?.scope === scope ? feed.items : [];
  const pending = items.filter(needsReview);
  const refresh = readerRef.current?.refresh ?? (async () => false);
  const problem = error && <p className="dc-action-problem" role="status">{error}</p>;
  if (!items.length) return problem || null;

  return <details ref={tray} className="approval-tray module-action-tray" open={pending.length > 0}>
    <summary>{summary(items, pending.length)}</summary>
    <div className="approval-tray-content">
      {problem}
      {(pending.length ? pending : items.slice(0, 5)).map(a =>
        <ActionCard key={scope + a.id + ':' + a.revision} a={a} epoch={epoch}
          deviceId={deviceId ?? ''} refresh={refresh} />
      )}
    </div>
  </details>;
}
