import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModuleAction } from '../../../packages/domain/module-actions';
import { isActiveReview } from './assistant-app-actions';
import { request } from './api';
import { Check, X } from './icons';
import { typographyStore } from './typography';
import {
  clearInvalid, decisionKey, readDecision, retainChoice, withDecisionLock, type Choice,
} from './module-decision';
import { ModuleActionPreview } from './ModuleActionPreview';

type Props = {
  a: ModuleAction;
  epoch: string;
  deviceId: string;
  refresh: () => Promise<boolean>;
};

const states: Record<ModuleAction['state'], string> = {
  pending: 'For review', applying: 'In progress', preparing: 'Preparing…', unknown: 'Unconfirmed',
  applied: 'Applied', cancelled: 'Cancelled', failed: 'Not applied', partial: 'Partly applied',
};

function title(action: ModuleAction) {
  if (action.operation === 'settings.save') return 'Shared settings';
  if (action.operation === 'app.appearance') return 'Appearance on this device';
  return action.title;
}

function applyLabel(action: ModuleAction) {
  if (action.operation === 'inbox.compose') return action.input.mode === 'send' ? 'Send email' : 'Save draft';
  if (action.operation === 'agents.start') return 'Start assignment';
  return 'Apply';
}

function failure(error: unknown) {
  return error instanceof Error ? error.message : 'This request is unconfirmed. Refresh its status.';
}

function ActionPreview({ a, deviceId }: Pick<Props, 'a' | 'deviceId'>) {
  const appearance = a.operation === 'app.appearance' && a.state === 'pending' && a.deviceId === deviceId;
  const [prior, setPrior] = useState(typographyStore.getSnapshot);
  useEffect(() => {
    if (!appearance) return;
    const receive = () => setPrior(typographyStore.getSnapshot());
    receive();
    return typographyStore.subscribe(receive);
  }, [appearance]);

  const content = <ModuleActionPreview action={appearance ? { ...a, before: prior } : a} />;
  if (a.state === 'pending' || a.state === 'unknown') return content;
  return <details><summary>View details</summary>{content}</details>;
}

export function ActionCard({ a, epoch, deviceId, refresh }: Props) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [verified, setVerified] = useState<string | null>(null);
  const card = useRef<HTMLElement>(null);
  const inProgress = useRef(false);
  const pending = a.state === 'pending';
  const origin = { action: a, deviceId, epoch };
  const held = pending ? readDecision(origin) : undefined;
  const last = held?.kind === 'held' ? held.receipt.last.decision : undefined;
  const reconciling = held?.kind === 'held' || held?.kind === 'invalid';
  const checked = reconciling && verified === held.raw;
  const key = decisionKey(a.id);
  const caption = title(a);
  const deviceAction = a.operation === 'app.appearance' || a.operation === 'app.open';
  const awaitingDevice = deviceAction && a.state === 'unknown' &&
    (a.result as { state?: string })?.state === 'requested';
  const showStatus = reconciling || !pending || a.operation === 'settings.save';

  useEffect(() => {
    if (!pending) return;
    const changed = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        setVerified(null);
        setProblem('Another window updated this review. Refresh its status.');
        void refresh();
      }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [pending, key, refresh]);

  // When the last card closes after a keyboard decision, return to its tray.
  useLayoutEffect(() => {
    const element = card.current;
    return () => {
      if (element?.contains(document.activeElement)) {
        element.closest('.module-action-tray')?.querySelector('summary')?.focus({ preventScroll: true });
      }
    };
  }, []);

  const decide = async (choice: Choice | 'check' | 'refresh' | 'clear') => {
    if (inProgress.current) return;
    inProgress.current = true;
    setBusy(true);
    setProblem('');
    setVerified(null);
    try {
      if (choice === 'refresh') {
        // Read the list only. The service's "check" command can resume an
        // interrupted effect and is deliberately a separate explicit control.
        if (await refresh() && reconciling && held.raw === readDecision(origin).raw) setVerified(held.raw);
        return;
      }
      await withDecisionLock(a.id, async () => {
        if (!isActiveReview(card.current)) return;
        if (choice === 'clear') {
          if (!checked || !clearInvalid(origin, held.raw)) throw Error('Refresh this review before clearing the local copy.');
          return;
        }
        const input = choice === 'check'
          ? { requestId: crypto.randomUUID(), epoch, actionId: a.id, expectedRevision: a.revision, decision: choice }
          : retainChoice(origin, choice, verified);
        await request('assistant/module-action', input, undefined, 30000);
      });
    } catch (error) {
      setProblem(failure(error));
    } finally {
      if (choice !== 'refresh' && card.current) await refresh();
      inProgress.current = false;
      setBusy(false);
    }
  };

  const lastLabel = last === 'cancel' ? 'Cancel' : applyLabel(a);
  const invalid = held?.kind === 'invalid';
  const canChoose = held?.kind === 'empty' || (checked && !invalid);

  return <section className="approval-card module-action" ref={card} data-state={a.state} aria-label={caption}>
    <header className="dc-action-heading">
      <h3>{caption}</h3>
      {showStatus && <span className="dc-action-status">
        {reconciling ? 'Unconfirmed' : pending ? 'All devices' : states[a.state]}
      </span>}
    </header>
    <ActionPreview a={a} deviceId={deviceId} />
    {a.error && !awaitingDevice && <p role="status" className="dc-action-warning">{a.error}</p>}
    {held?.kind === 'unavailable' && <p className="dc-action-warning" role="alert">
      Storage is unavailable. Allow browser storage before deciding.
    </p>}
    {reconciling && <p role="status" className="dc-action-pending">
      {invalid
        ? checked ? 'Still pending. Clear the unmatched local copy to review again. This does not change the proposal.'
          : 'The saved choice does not match this review. Check its status first.'
        : checked ? 'Still pending. Retry your choice or choose a different action.'
          : lastLabel + ' was requested. Check its status before deciding again.'}
    </p>}
    {a.state === 'unknown' && <p className="dc-action-pending">
      {awaitingDevice ? a.deviceId === deviceId
        ? 'Keep Assistant in focus to finish on this device.'
        : 'Open Assistant on the device that requested this change.'
        : a.phase === 'cancel' ? 'Recovery can finish the original cancellation.'
        : a.phase === 'prepare' ? 'Recovery can finish preparing this review.'
        : 'Recovery can finish the original request.'}
    </p>}
    {problem && <p className="dc-action-problem" role="alert">{problem}</p>}
    {(pending || a.state === 'unknown') && <div className="button-row">
      {canChoose && <>
        <button className="dc-action-primary" disabled={busy} onClick={() => void decide('apply')}>
          <Check size={17} />{last === 'apply' ? 'Retry ' + applyLabel(a).toLowerCase() : applyLabel(a)}
        </button>
        <button className="text-button" disabled={busy} onClick={() => void decide('cancel')}>
          <X size={17} />{last === 'cancel' ? 'Retry cancellation' : 'Cancel'}
        </button>
      </>}
      {invalid && checked && <button className="text-button" disabled={busy} onClick={() => void decide('clear')}>
        Clear local copy
      </button>}
      {((reconciling && !checked) || held?.kind === 'unavailable' || a.state === 'unknown') &&
        <button disabled={busy} onClick={() => void decide('refresh')}>Refresh status</button>}
      {a.state === 'unknown' && !awaitingDevice &&
        <button disabled={busy} className="text-button" onClick={() => void decide('check')}>Recover request</button>}
    </div>}
  </section>;
}
