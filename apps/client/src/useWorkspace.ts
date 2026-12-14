import { useCallback, useEffect, useRef, useState } from 'react';
import {
  canonical,
  type Command,
  type Entity,
  type Kind,
  type Snapshot,
} from '../../../packages/domain/contracts';
import type { AccessContext } from '../../../packages/domain/phone';
import { ApiError, clientHeaders, commit, fetchSnapshot, readLocal, request, saveLocal } from './api';
import type { DownloadProgress } from './download-progress';
import { maintainSnapshot, maintenance, usableCopy } from './maintenance';
import { startPolling } from './polling';
import { clientIdentity } from './client-identity';
import { startFrontendUpdatePolling } from './frontend-update';
import { mayLeaveRecordDrafts } from './record-draft-navigation';

export function useWorkspace() {
  const [startupPhase, setStartupPhase] = useState<'connecting' | 'session' | 'workspace'>('connecting');
  const [download, setDownload] = useState<DownloadProgress>();
  const [access, setAccess] = useState<AccessContext>();
  const gated = useRef(false);
  const localDesktop = useRef(false);
  const rememberAccess = useCallback((context: AccessContext) => {
    localDesktop.current = context.surface === 'desktop' && globalThis.location?.protocol === 'http:';
    setAccess(context);
    saveLocal('e3:access', context);
  }, []);
  const denyPhone = useCallback((context?: AccessContext) => {
    gated.current = true;
    localDesktop.current = false;
    maintenance.reset();
    setAccess(context ?? { surface: 'phone', requiresPairing: true });
    current.current = undefined;
    setSnapshot(undefined);
    setOnline(false);
    saveLocal('e3:snapshot', null);
  }, []);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const current = useRef<Snapshot | undefined>(undefined);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [updateRequired, setUpdateRequired] = useState(false);
  const [frontendUpdate, setFrontendUpdate] = useState<string | null>(null);
  const [dismissedFrontend, setDismissedFrontend] = useState<string | null>(null);
  const dismissFrontendUpdate = useCallback(() => {
    if (frontendUpdate) setDismissedFrontend(frontendUpdate);
  }, [frontendUpdate]);
  const refreshing = useRef(false);
  const failed = useRef(false);
  const refresh = useCallback(async () => {
    if (refreshing.current || gated.current) return;
    refreshing.current = true;
    try {
      const next = await fetchSnapshot(
        current.current
          ? undefined
          : (progress) => {
              if (!gated.current && !current.current) setDownload(progress);
            }
      );
      if (gated.current) return;
      const replacingOwner =
        !!current.current &&
        (next.epoch !== current.current.epoch || next.deviceId !== current.current.deviceId);
      if (replacingOwner) {
        // The selected workspace can change without this tab navigating. Update
        // access/recovery mode before mounting the new workspace's controls.
        const context = await request<AccessContext>('access/context');
        if (context.requiresPairing) {
          denyPhone(context);
          return;
        }
        if (context.workspaceEpoch && context.workspaceEpoch !== next.epoch) return;
        rememberAccess(context);
      }
      // Access denial above always retires the old workspace immediately. Only
      // an otherwise authorized replacement may wait for current writing.
      if (replacingOwner && !mayLeaveRecordDrafts()) {
        setOnline(false);
        setError('Keep or copy the current writing before opening the recovered workspace.');
        return;
      }
      if (!current.current || replacingOwner || next.cursor >= current.current.cursor) {
        current.current = next;
        setSnapshot(next);
        maintainSnapshot(next, localDesktop.current);
      }
      failed.current = false;
      setOnline(true);
      setError('');
    } catch (reason) {
      failed.current = true;
      if (reason instanceof ApiError && reason.code === 'phone_pair_required') {
        denyPhone();
        return;
      }
      setOnline(false);
      setError(
        reason instanceof ApiError ? reason.message : 'Host unavailable. Your device keeps unsaved drafts.'
      );
    } finally {
      refreshing.current = false;
    }
  }, [denyPhone, rememberAccess]);
  useEffect(() => {
    let alive = true;
    const denied = () => {
      if (alive) denyPhone();
    };
    window.addEventListener('e3:pair-required', denied);
    const outdated = () => {
      if (alive) {
        setUpdateRequired(true);
        setFrontendUpdate(null);
        setOnline(false);
      }
    };
    window.addEventListener('e3:update-required', outdated);
    void request<AccessContext>('access/context')
      .then(async (context) => {
        if (!alive) return;
        rememberAccess(context);
        if (context.requiresPairing) {
          denyPhone(context);
          return;
        }
        setStartupPhase('session');
        await request('session', {});
        if (alive && !gated.current) {
          setStartupPhase('workspace');
          await refresh();
        }
      })
      .catch((reason) => {
        if (!alive) return;
        if (reason instanceof ApiError && reason.code === 'phone_pair_required') {
          denyPhone();
          return;
        }
        // Only a known local desktop may display an offline shared snapshot.
        const context = readLocal<AccessContext>('e3:access');
        if (context?.surface === 'desktop' && location.protocol === 'http:') {
          const cached = readLocal<Snapshot>('e3:snapshot');
          if (usableCopy(cached) && (!context.workspaceEpoch || context.workspaceEpoch === cached.epoch)) {
            current.current = cached;
            setSnapshot(cached);
          }
        }
        setError('Host unavailable. Start the Nova Dream service, then reconnect.');
      });
    const stop = startPolling({
      read: async () => {
        await refresh();
        return !failed.current;
      },
      interval: () => (gated.current ? null : 10000),
      hiddenInterval: 30000,
      immediate: false,
    });
    return () => {
      alive = false;
      stop();
      window.removeEventListener('e3:pair-required', denied);
      window.removeEventListener('e3:update-required', outdated);
    };
  }, [refresh, denyPhone, rememberAccess]);
  useEffect(
    () =>
      startFrontendUpdatePolling({
        identity: {
          candidateId: clientHeaders()['X-Edition3-Candidate'],
          frontendId: clientIdentity.frontendId,
        },
        read: () => request('health'),
        changed: setFrontendUpdate,
        enabled: () => !gated.current,
      }),
    []
  );
  const reconnect = async () => {
    try {
      setError('');
      setDownload(undefined);
      setStartupPhase('connecting');
      const context = await request<AccessContext>('access/context');
      rememberAccess(context);
      if (context.requiresPairing) {
        denyPhone(context);
        return;
      }
      setStartupPhase('session');
      await request('session', {});
      setStartupPhase('workspace');
      gated.current = false;
      await refresh();
    } catch (reason) {
      if (reason instanceof ApiError && reason.code === 'phone_pair_required') denyPhone();
      else setError('The host is still unavailable. Your draft is kept.');
    }
  };
  return {
    snapshot,
    online,
    error,
    refresh,
    reconnect,
    access,
    updateRequired,
    frontendUpdate: frontendUpdate === dismissedFrontend ? null : frontendUpdate,
    dismissFrontendUpdate,
    startupPhase,
    download,
  };
}

type Journal<T> = {
  value: T;
  revision: number;
  epoch: string;
  dirty: boolean;
  pending?: Command;
  conflict?: { code: string; message: string; current?: Entity<T> };
};
// Each window keeps its own durable proposal. A shared-cookie window must not replace it.
const tabId = (() => {
  try {
    const id = sessionStorage.getItem('e3:tab') ?? crypto.randomUUID();
    sessionStorage.setItem('e3:tab', id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
})();
export const retainedWindowId = tabId;
/** Durable local proposal + immutable retry envelope. Server acknowledgment is a separate state. */
export function useRetained<T>(
  kind: Kind,
  id: string,
  initial: T,
  entity: Entity<T> | undefined,
  snapshot: Snapshot,
  refresh: () => Promise<void>,
  options: {
    autoSave?: boolean;
    initialJournal?: { value?: Journal<T> };
    onAcknowledged?: (command: Command, result: Entity<T>) => void;
  } = {}
) {
  const autoSave = options.autoSave !== false;
  const removedRevision =
    kind === 'draft' ? (snapshot.draftRemovals?.find((item) => item.draftId === id)?.revision ?? 0) : 0;
  const removal = useRef(removedRevision);
  removal.current = removedRevision;
  const key = `e3:journal:${snapshot.deviceId}:${id}:${tabId}`;
  const [journal, setJournal] = useState<Journal<T>>(() => {
    const kept = options.initialJournal ? options.initialJournal.value : readLocal<Journal<T>>(key);
    if (kept && (kept.dirty || kept.pending || kept.revision >= removedRevision)) return kept;
    return {
      value: entity?.value ?? initial,
      revision: entity?.revision ?? removedRevision,
      epoch: snapshot.epoch,
      dirty: false,
    };
  });
  const ref = useRef(journal);
  const acknowledgement = useRef(options.onAcknowledged);
  acknowledgement.current = options.onAcknowledged;
  const [storageError, setStorageError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [networkError, setNetworkError] = useState(false);
  const inFlight = useRef<{ settled: Promise<void>; resolve: () => void } | null>(null);
  const ownerScope = `${key}:${kind}:${snapshot.epoch}`;
  const owner = useRef({ mounted: true, scope: ownerScope, generation: 0 });
  if (owner.current.scope !== ownerScope) {
    owner.current.scope = ownerScope;
    owner.current.generation++;
  }
  useEffect(() => {
    owner.current.mounted = true;
    owner.current.generation++;
    inFlight.current = null;
    setSaving(false);
    return () => {
      owner.current.mounted = false;
      owner.current.generation++;
    };
  }, [ownerScope]);
  const persist = useCallback(
    (next: Journal<T>) => {
      ref.current = next;
      setJournal(next);
      const saved = saveLocal(key, next);
      setStorageError(!saved);
      return saved;
    },
    [key]
  );
  const change = useCallback(
    (update: T | ((current: T) => T)) => {
      const value = typeof update === 'function' ? (update as (v: T) => T)(ref.current.value) : update;
      return persist({ ...ref.current, value, dirty: true });
    },
    [persist]
  );
  const retainForNavigation = useCallback(() => {
    const local = ref.current;
    // Acknowledged work is already on the host. Unsent changes and immutable
    // retry envelopes must survive the editor that currently owns them.
    return (!local.dirty && !local.pending) || persist(local);
  }, [persist]);
  // Explicit editors can finish a failed local acknowledgement after the host
  // saved it. Keeping this current journal never dispatches another command.
  const retainNow = useCallback(() => {
    if (
      !owner.current.mounted ||
      owner.current.scope !== ownerScope ||
      ref.current.conflict?.code === 'local_editor' ||
      !persist(ref.current)
    )
      return false;
    try {
      const kept = localStorage.getItem(key) === JSON.stringify(ref.current);
      setStorageError(!kept);
      return kept;
    } catch {
      setStorageError(true);
      return false;
    }
  }, [ownerScope, persist, key]);
  useEffect(() => {
    const local = ref.current;
    if (local.epoch !== snapshot.epoch && local.dirty) {
      if (!local.conflict)
        persist({
          ...local,
          conflict: {
            code: 'epoch_changed',
            message:
              'The host has changed. Review this kept proposal before saving it to the recovered host.',
          },
        });
    } else if (removedRevision > local.revision && (local.dirty || local.pending)) {
      if (local.conflict?.code !== 'draft_removed')
        persist({
          ...local,
          conflict: {
            code: 'draft_removed',
            message:
              'This saved draft was removed. Your unsent writing is kept here. Review it before keeping it as a new draft.',
          },
        });
    } else if (
      !local.dirty &&
      !local.pending &&
      ((entity?.revision ?? removedRevision) > local.revision || local.epoch !== snapshot.epoch)
    ) {
      persist({
        value: entity?.value ?? initial,
        revision: entity?.revision ?? removedRevision,
        epoch: snapshot.epoch,
        dirty: false,
      });
    }
  }, [entity, snapshot.epoch, removedRevision, initial, persist]);
  const flush = useCallback(
    async (payloadOverride?: T) => {
      const local = ref.current;
      if (
        !owner.current.mounted ||
        owner.current.scope !== ownerScope ||
        !local.dirty ||
        local.conflict ||
        inFlight.current
      )
        return;
      const scope = owner.current.scope,
        generation = owner.current.generation;
      const stillOwns = () =>
        owner.current.mounted && owner.current.scope === scope && owner.current.generation === generation;
      // A scoped explicit save may send a saved-base payload while retaining the
      // full local draft. A pending receipt always wins, including after reload.
      const command = local.pending ?? {
        kind,
        entityId: id,
        requestId: crypto.randomUUID(),
        epoch: local.epoch,
        expectedRevision: local.revision,
        payload: payloadOverride === undefined ? local.value : payloadOverride,
      };
      if (!persist({ ...local, pending: command })) return;
      let settle!: () => void;
      const attempt = {
        settled: new Promise<void>((resolve) => {
          settle = resolve;
        }),
        resolve: () => settle(),
      };
      inFlight.current = attempt;
      setSaving(true);
      try {
        const result = await commit<T>(command);
        // Home or a newly mounted editor may have appended to this durable
        // journal. Its old owner leaves the original receipt for reconciliation.
        if (!stillOwns()) return;
        const latest = ref.current;
        // A response admitted before removal must never restore the removed draft.
        if (result.revision < removal.current) {
          await refresh();
          return;
        }
        persist({
          ...latest,
          revision: result.revision,
          pending: undefined,
          dirty: canonical(latest.value) !== canonical(command.payload),
          conflict: undefined,
        });
        acknowledgement.current?.(command, result);
        setNetworkError(false);
        await refresh();
        if (stillOwns()) return result;
      } catch (error) {
        if (!stillOwns()) return;
        if (
          error instanceof ApiError &&
          [
            'revision_conflict',
            'draft_removed',
            'conversation_removed',
            'conversation_removing',
            'conversation_changed',
            'epoch_changed',
            'request_reused',
            'validation',
            'missing_project',
            'attachment_changed',
            'draft_branch',
            'invalid_target',
            'record_missing',
            'record_quota',
            'missing_agent',
            'agent_changed',
            'source_changed',
            'contact_merged',
          ].includes(error.code)
        ) {
          persist({
            ...ref.current,
            conflict: {
              code: error.code,
              message: error.message,
              current: error.current as Entity<T> | undefined,
            },
          });
          if (error.code === 'draft_removed' || error.code === 'conversation_removed') await refresh();
        } else setNetworkError(true);
      } finally {
        if (inFlight.current === attempt) inFlight.current = null;
        if (stillOwns()) setSaving(false);
        attempt.resolve();
      }
    },
    [id, kind, persist, refresh, ownerScope]
  );
  const flushForSubmit = useCallback(async () => {
    const scope = owner.current.scope,
      generation = owner.current.generation;
    const captured = canonical(ref.current.value);
    const current = () => {
      if (
        !owner.current.mounted ||
        owner.current.scope !== ownerScope ||
        owner.current.scope !== scope ||
        owner.current.generation !== generation
      )
        throw Error('The draft changed location. Reopen it before sending.');
      const local = ref.current;
      if (local.epoch !== snapshot.epoch || local.revision < removal.current)
        throw Error('The saved draft changed. Review it before sending.');
      if (local.conflict) throw Error(local.conflict.message);
      if (canonical(local.value) !== captured)
        throw Error('Your draft changed while it was saving. Press Send again when ready.');
      return local;
    };
    let local = current();
    // Join a save already in progress, but do not replay an uncertain receipt
    // as a side effect of Send. Retry Save reconciles that original request.
    const savingNow = inFlight.current;
    if (local.pending && !savingNow)
      throw Error('Your draft save is unconfirmed. Retry save before sending.');
    if (savingNow) await savingNow.settled;
    local = current();
    if (local.pending) throw Error('Your draft save is unconfirmed. Retry save before sending.');
    if (local.dirty) await flush();
    local = current();
    if (local.pending || local.dirty)
      throw Error('Your draft could not be saved yet. Your writing is kept; retry save before sending.');
    return { value: JSON.parse(captured) as T, revision: local.revision, epoch: local.epoch };
  }, [flush, ownerScope, snapshot.epoch]);
  const autoFlush = useCallback(() => {
    // Timers may start a first save, but only an explicit Retry reconciles an
    // unconfirmed receipt. Read at firing time, including after edits/reload.
    if (!ref.current.pending) void flush();
  }, [flush]);
  useEffect(() => {
    if (!autoSave) return;
    const timer = setTimeout(autoFlush, 600);
    return () => clearTimeout(timer);
  }, [journal.value, autoFlush, autoSave]);
  useEffect(() => {
    if (!autoSave) return;
    const timer = setInterval(autoFlush, 4000);
    return () => clearInterval(timer);
  }, [autoFlush, autoSave]);
  // Another tab sharing the cookie is another editor, never a silent overwrite.
  useEffect(() => {
    const listener = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue || event.newValue === JSON.stringify(ref.current)) return;
      const other = JSON.parse(event.newValue) as Journal<T>;
      if (other.revision < removal.current) return;
      if (!ref.current.dirty) {
        ref.current = other;
        setJournal(other);
      } else if (canonical(other.value) !== canonical(ref.current.value)) {
        setJournal((current) => ({
          ...current,
          conflict: {
            code: 'local_editor',
            message:
              'Another window is editing this same device draft. Both versions are kept in their windows.',
          },
        }));
        ref.current = {
          ...ref.current,
          conflict: {
            code: 'local_editor',
            message: 'Another window is editing this same device draft. Review before saving.',
          },
        };
      }
    };
    window.addEventListener('storage', listener);
    return () => window.removeEventListener('storage', listener);
  }, [key]);
  const reviewedRevision = () =>
    Math.max(
      entity?.revision ?? 0,
      removedRevision,
      ref.current.conflict?.code === 'revision_conflict' ? (ref.current.conflict.current?.revision ?? 0) : 0
    );
  const reapply = () => {
    persist({
      ...ref.current,
      revision: reviewedRevision(),
      epoch: snapshot.epoch,
      pending: undefined,
      conflict: undefined,
      dirty: true,
    });
    void flush();
  };
  const editProposal = () => {
    if (!ref.current.conflict) return;
    persist({
      ...ref.current,
      revision: reviewedRevision(),
      epoch: snapshot.epoch,
      pending: undefined,
      conflict: undefined,
      dirty: true,
    });
  };
  const discard = () => {
    const conflictVersion =
      ref.current.conflict?.code === 'revision_conflict' ? ref.current.conflict.current : undefined;
    const host =
      conflictVersion && conflictVersion.revision > (entity?.revision ?? 0) ? conflictVersion : entity;
    return persist({
      value: host?.value ?? initial,
      revision: host?.revision ?? removedRevision,
      epoch: snapshot.epoch,
      dirty: false,
    });
  };
  const status = storageError
    ? 'Kept in this window · browser storage is full'
    : journal.conflict
      ? 'Review needed · your changes are kept'
      : saving
        ? 'Saving to host…'
        : journal.pending
          ? 'On this device · save unconfirmed; retry save'
          : journal.dirty
            ? networkError
              ? 'On this device · waiting for host'
              : autoSave
                ? 'On this device · saving soon'
                : 'Edits kept on this device · save when ready'
            : journal.revision
              ? 'Saved on host'
              : 'Ready for a draft';
  return {
    value: journal.value,
    revision: journal.revision,
    epoch: journal.epoch,
    pending: journal.pending,
    change,
    retainForNavigation,
    retainNow,
    hasUnsentChanges: () => ref.current.dirty || !!ref.current.pending,
    status,
    saving,
    dirty: journal.dirty,
    conflict: journal.conflict,
    reapply,
    editProposal,
    discard,
    flush,
    flushForSubmit,
    submitBlocked: !!journal.conflict || (!!journal.pending && !saving),
    storageError,
    networkError,
  };
}
