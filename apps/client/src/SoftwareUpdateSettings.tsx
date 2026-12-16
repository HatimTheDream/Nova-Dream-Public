import { useEffect, useRef, useState } from 'react';
import { readUpdateReceipt, updateInstallRequestSchema, type UpdateInstallRequest, type UpdateStatus } from '../../../packages/domain/software-update';
import { regularOpenClawNotes } from '../../../packages/domain/openclaw-version';
import { ApiError, readLocal, request, saveLocal } from './api';
import { ConnectionChecks, UpdateWork } from './UpdateReadiness';
import { UpdatePlanning } from './UpdatePlanning';
import { History } from './icons';
import { pollReader } from './polling';
import { RefreshReader } from './refresh-reader';
import { clientIdentity, type ClientIdentity } from './client-identity';
import { releaseTitle } from './release-title';

type JobState = NonNullable<UpdateStatus['job']>['state'];
const stages: Record<JobState, string> = {
  waiting: 'Waiting for current work', downloading: 'Downloading update', verifying: 'Verifying update',
  preparing: 'Preparing recovery', installing: 'Installing update', restarting: 'Restarting',
  checking: 'Checking readiness', completed: 'Updated', restored: 'Previous version restored',
  failed: 'Could not update', cancelled: 'Update cancelled',
};
const activeJob = (status?: UpdateStatus) => !!status?.job && !['completed', 'restored', 'failed', 'cancelled'].includes(status.job.state);
const bytes = (value: number) => value < 1024 * 1024 ? `${Math.round(value / 1024)} KB` : `${(value / (1024 * 1024)).toFixed(1)} MB`;
function heading(status?: UpdateStatus, stale = false, pending = false): string {
  if (stale) return status?.job ? 'Reconnecting to update status' : 'Update status unavailable';
  if (pending && !activeJob(status)) return 'Update request unconfirmed';
  if (status?.job && (activeJob(status) || status.availability !== 'available' || (status.release?.releaseId ? status.job.releaseId === status.release.releaseId : status.job.candidateId === status.release?.candidateId))) return stages[status.job.state];
  if (!status?.release && status?.agentUpdate?.state === 'available') return 'OpenClaw update available';
  return !status || status.availability === 'checking' ? 'Checking for updates…'
    : status.availability === 'current' ? 'Up to date' : status.availability === 'available' ? 'Update available'
      : status.availability === 'error' ? 'Could not check for updates' : 'Updates unavailable';
}

// A lost reply retains the same reviewed release, timing and key over reload.
export function retainedUpdateRequest(value: unknown, epoch: string): UpdateInstallRequest | undefined {
  if (!value || typeof value !== 'object') return;
  const {epoch: savedEpoch, candidateId, releaseId, idempotencyKey, when} = value as UpdateInstallRequest;
  const parsed = updateInstallRequestSchema.safeParse({epoch:savedEpoch, candidateId, ...(releaseId !== undefined ? {releaseId} : {}), idempotencyKey, when});
  if (parsed.success && parsed.data.epoch === epoch) return parsed.data;
}
export function confirmedUpdateReceipt(intent: UpdateInstallRequest, response: UpdateStatus) {
  const job = response?.job;
  if (job && readUpdateReceipt({kind:'found', id:job.id, state:job.state, candidateId:job.candidateId, releaseId:job.releaseId, when:intent.when}, intent)) return job;
}

export function sameDisplayedUpdate(displayed: UpdateStatus['job'], actual: UpdateStatus['job']) {
  return !!displayed && !!actual && displayed.id === actual.id && displayed.candidateId === actual.candidateId &&
    displayed.releaseId === actual.releaseId && ['waiting', 'downloading', 'verifying'].includes(actual.state);
}

function sameRequest(a: UpdateInstallRequest | undefined, b: UpdateInstallRequest) {
  return a?.epoch === b.epoch && a.idempotencyKey === b.idempotencyKey && a.candidateId === b.candidateId &&
    a.releaseId === b.releaseId && a.when === b.when;
}

function canResubmit(intent: UpdateInstallRequest, value?: UpdateStatus) {
  return value?.availability === 'available' && value.installation.supported && !value.disconnected &&
    !activeJob(value) && value.release?.candidateId === intent.candidateId && value.release?.releaseId === intent.releaseId &&
    (intent.when === 'idle' || !value.blocker);
}

type ViewProps = {
  status?: UpdateStatus; online: boolean; failed: boolean; restricted?: string; busy?: 'check' | 'install' | 'cancel' | 'lookup' | 'forget'; pending: boolean; error?: string; receipt?: string;
  check: () => void; install: () => void; cancel: () => void; retry: () => void;
  interfaceIdentity?: ClientIdentity;
  outcome?: 'missing' | 'detached' | 'legacy'; resubmit?: () => void; forget?: () => void;
};

export function SoftwareUpdateView({ status, online, failed, restricted, busy, pending, error, receipt, check, install, cancel, retry, outcome, resubmit, forget, interfaceIdentity = clientIdentity }: ViewProps) {
  const stale = !online || failed || !!status?.disconnected, job = status?.job, running = activeJob(status);
  const canInstall = !!status?.release && status.availability === 'available' && status.installation.supported && !restricted && !stale && !busy && !running && !pending;
  const agent = status?.installed.agent;
  const agentVersion = stale ? 'Unavailable' : !agent ? 'Checking…' : agent.state === 'ready' ? agent.version ?? 'Version unavailable'
    : agent.state === 'connecting' ? 'Connecting…' : ['unconfigured', 'disconnected'].includes(agent.state) ? 'Not connected' : 'Unavailable';
  const download = job?.state === 'downloading' && job.download && Number.isFinite(job.download.total) && job.download.total > 0 && Number.isFinite(job.download.received) && job.download.received >= 0 ? job.download : undefined;
  const showCancel = !!job && ['waiting', 'downloading', 'verifying'].includes(job.state);
  const canCancel = showCancel && !restricted && !stale && !busy;
  const release = status?.release;
  const readiness = !stale && !restricted && status?.readiness;
  const showOffer = !stale && !pending && !running && status?.availability === 'available';
  const novaChanges = !!release && release.novaVersion !== status?.installed.novaVersion;
  const agentChanges = !!release && release.agentVersion !== status?.installed.agent.version;
  const installLabel = novaChanges && agentChanges ? 'Update all' : agentChanges ? `Update ${agent?.name ?? 'agent'}` : 'Update Nova Dream';
  const agentUpdate = status?.agentUpdate;
  const unpreparedAgent = agentUpdate?.state === 'available' && agentUpdate.version !== release?.agentVersion;
  const notes = agentUpdate?.version && regularOpenClawNotes(agentUpdate.version);
  return <div className="software-update-body">
    <dl className="settings-versions software-update-versions" aria-label="Installed versions">
      <div><dt>Nova Dream interface</dt><dd>{releaseTitle(interfaceIdentity.version, true)}</dd></div>
      <div><dt>Nova Dream service</dt><dd>{status ? `${stale ? 'Last known: ' : ''}${releaseTitle(status.installed.novaVersion, true)}` : online ? 'Checking…' : 'Unavailable'}{showOffer && !readiness && novaChanges && <> → {releaseTitle(release.novaVersion, true)}</>}</dd></div>
      <div><dt>{agent?.name ?? 'Agent service'}</dt><dd>{agentVersion}{showOffer && !readiness && agentChanges ? <> → {release.agentVersion}</> : null}</dd></div>
    </dl>
    <section className="software-update-release" data-panel={!!readiness && !pending && !!release && !running && status?.availability === 'available' ? 'available' : undefined} aria-label="Update availability">
      <div className="software-update-row"><div><h3 role="status">{heading(status, stale, pending)}</h3>
        {showOffer && release && <p>{releaseTitle(release.novaVersion, true)} · {agent?.name ?? 'Agent service'} {release.agentVersion}</p>}
      </div>{release && !running && !pending && status?.availability === 'available' && <button type="button" className="primary" disabled={!canInstall} onClick={install}>{busy === 'install' ? 'Requesting…' : status.blocker ? `${installLabel} when idle` : installLabel}</button>}
        {showCancel && <button type="button" disabled={!canCancel} onClick={cancel}>{busy === 'cancel' ? 'Cancelling…' : 'Cancel update'}</button>}
      </div>
      {showOffer && release && readiness && <UpdateWork readiness={readiness} blocker={status?.blocker}/>}
      {showOffer && release && !!release.notes.length && <ul className="software-update-notes" aria-label="Release notes">{release.notes.slice(0, 3).map((note, index) => <li key={index}>{note}</li>)}</ul>}
      {showOffer && release && release.notes.length > 3 && <details className="software-update-more"><summary>More release notes</summary><ul className="software-update-notes">{release.notes.slice(3).map((note, index) => <li key={index}>{note}</li>)}</ul></details>}
      {running && job?.message && <p className="software-update-message">{stale ? 'Last reported: ' : ''}{job.message}</p>}
      {!running && job?.message && ['failed', 'restored'].includes(job.state) && <p className="software-update-message">{job.message}</p>}
      {download && <div className="software-update-download"><progress aria-label={stale ? 'Last reported download progress' : 'Download progress'} max={download.total} value={Math.min(download.received, download.total)}/><span>{stale ? 'Last reported: ' : ''}{bytes(download.received)} of {bytes(download.total)} downloaded</span></div>}
      {!pending && (!readiness || running) && status?.blocker && (release || running) && status.blocker.message !== job?.message && <p className="software-update-message">{status.blocker.message}</p>}
      {(restricted || status && !status.installation.supported) && <p className="software-update-message">{restricted ?? status?.installation.reason ?? 'Installation is unavailable on this host.'}</p>}
      {!online && <p className="software-update-message">Connect to refresh this host’s update status.</p>}
      {failed && online && <p className="software-update-message">The host could not be reached. The last response is kept; reconnect to confirm the current state.</p>}
      {status && ['error', 'unavailable'].includes(status.availability) && status.error && <p className="software-update-message">{status.error}</p>}
      {pending && <div className="software-update-pending">
        <div><History size={19} aria-hidden="true"/><strong>Saved Request</strong></div>
        <p role="status" className="software-update-message">{outcome === 'missing' ? 'No receipt found. Check again or clear this copy. Retrying uses the same request ID.'
          : outcome === 'detached' ? 'The host saved your request but lost its connection to the job. Retry to reconnect to the same job.'
          : outcome === 'legacy' ? 'This host cannot look up receipts. Retrying can start the saved update and uses the same request ID.'
          : 'Check what happened to your update. This won’t start an installation.'}</p>
        {outcome !== 'legacy' && <button type="button" disabled={stale || !!restricted || !!busy} className={!outcome ? 'primary' : undefined} onClick={retry}>{busy === 'lookup' ? 'Checking receipt…' : 'Check saved request'}</button>}
        {outcome && resubmit && <button type="button" disabled={stale || !!restricted || !!busy} onClick={resubmit}>Retry saved update</button>}
        {outcome === 'missing' && forget && <button type="button" disabled={stale || !!restricted || !!busy} className="update-clear" onClick={forget}>Clear local request</button>}
      </div>}
      {error && <p className="software-update-message" role="alert">{error}</p>}
      {receipt && <p className="software-update-message" role="status">{receipt}</p>}
    </section>
    {readiness && showOffer && release && status && busy !== 'install' &&
      <UpdatePlanning key={[status.installed.candidateId,release.candidateId,release.releaseId].join('/')} status={status}/>}
    {readiness && !pending && <ConnectionChecks readiness={readiness} status={running ? undefined : status}/>}
    {!pending && !stale && !running && (unpreparedAgent || notes && agentUpdate?.releaseNotesUrl === notes) && <div className="update-upstream">
      {unpreparedAgent && <p>OpenClaw {agentUpdate.version} is available. {release ? 'This update uses OpenClaw ' + release.agentVersion + '.' : 'A compatible installation package is not yet available for this host.'}</p>}
      {notes && agentUpdate?.releaseNotesUrl === notes && <a href={notes} target="_blank" rel="noreferrer">OpenClaw release notes</a>}
    </div>}
    <div className="software-update-check"><span>{status?.checkedAt ? `Checked ${new Date(status.checkedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'No successful check yet'}</span><button type="button" disabled={!online || !!restricted || !!busy || status?.availability === 'checking'} onClick={check}>{busy === 'check' || status?.availability === 'checking' ? 'Checking…' : 'Check for updates'}</button></div>
  </div>;
}

export function SoftwareUpdateSettings({ identity, epoch, active, online, restricted }: { identity: string; epoch: string; active: boolean; online: boolean; restricted?: string }) {
  const [open, setOpen] = useState(false), [status, setStatus] = useState<UpdateStatus>();
  const [failed, setFailed] = useState(false), [error, setError] = useState<string>(), [busy, setBusy] = useState<ViewProps['busy']>();
  const [pending, setPending] = useState<UpdateInstallRequest>();
  const [receipt, setReceipt] = useState<string>();
  const [lookup, setLookup] = useState<'missing' | 'detached'>();
  const outcome = status && !status.disconnected && !status.receiptLookup ? 'legacy' : lookup;
  const context = useRef({ identity, epoch, active, online, restricted }); context.current = { identity, epoch, active, online, restricted };
  const latest = useRef<UpdateStatus>(undefined), intent = useRef<UpdateInstallRequest>(undefined), mutation = useRef<AbortController>(undefined);
  const storageKey = (id: string) => `nova-software-update:${id}`;
  const adopt = (value?: UpdateInstallRequest) => {
    intent.current = value; setPending(value); setLookup(undefined);
  };
  const clearOwn = (submitted: UpdateInstallRequest) => {
    const key = storageKey(context.current.identity);
    const other = retainedUpdateRequest(readLocal(key), context.current.epoch);
    if (other && !sameRequest(other, submitted)) { adopt(other); return; }
    if (other && !saveLocal(key, null)) { setError('The saved request could not be cleared. Check its receipt again.'); return; }
    adopt();
  };
  const [reader] = useState(() => new RefreshReader({
    identity: () => context.current.identity,
    read: signal => request<UpdateStatus>('software-update', undefined, signal),
    accept: value => {
      latest.current = value; setStatus(value); setFailed(false);
    },
    fail: () => setFailed(true),
  }));
  useEffect(() => {
    latest.current = undefined; setStatus(undefined); setFailed(false); setError(undefined); setReceipt(undefined); setBusy(undefined);
    adopt(retainedUpdateRequest(readLocal(storageKey(identity)), epoch));
    return () => { reader.cancel(); mutation.current?.abort(); mutation.current = undefined; };
  }, [identity, epoch, reader]);
  useEffect(() => {
    if (!active || !online) return;
    if (!open) { if (!latest.current) void reader.poll(); return () => { if (!mutation.current) reader.cancel(); }; }
    const stop = pollReader(reader, () => activeJob(latest.current) || latest.current?.availability === 'checking' || intent.current ? 3000 : 60000);
    return () => { stop(); if (!mutation.current) reader.cancel(); };
  }, [identity, epoch, active, online, open, reader]);

  async function act(kind: NonNullable<ViewProps['busy']>, retry = false) {
    if (mutation.current || !context.current.online || context.current.restricted) return;
    const captured = context.current, displayedCandidate = status?.release?.candidateId, displayedRelease = status?.release?.releaseId, selectedWhen = status?.blocker ? 'idle' : 'now';
    const abort = new AbortController(); mutation.current = abort; setBusy(kind); setError(undefined); setReceipt(undefined);
    let posted: UpdateInstallRequest | undefined;
    const current = () => mutation.current === abort && captured.identity === context.current.identity && captured.epoch === context.current.epoch && !abort.signal.aborted;
    try {
      // Refresh first: a reconnect or a second tab may already have admitted the job.
      await reader.refresh();
      if (!current()) return;
      if (reader.failed || !context.current.online || context.current.restricted || latest.current?.disconnected) throw new Error('Reconnect to the host before changing this update.');
      const value = latest.current;
      if (kind === 'lookup' || kind === 'forget') {
        const submitted = intent.current;
        if (!submitted || !value?.receiptLookup) return;
        const found = readUpdateReceipt(await request<unknown>('software-update/receipt', submitted, abort.signal), submitted);
        if (!current()) return;
        if (!found) throw new Error('The host did not confirm this receipt. Your request is saved.');
        if (found.kind === 'found') {
          clearOwn(submitted);
          setReceipt(`Saved update request: ${stages[found.state]}.`);
        } else if (found.kind === 'missing' && kind === 'forget' && lookup === 'missing') {
          clearOwn(submitted); setReceipt('Local request cleared. No installation was requested.');
        } else setLookup(found.kind);
      } else if (kind === 'check') {
        await request('software-update/check', { epoch: captured.epoch }, abort.signal);
      } else if (kind === 'cancel') {
        if (!value?.job || !sameDisplayedUpdate(status?.job, value.job)) {
          throw new Error('The active update changed. Review its status before cancelling.');
        }
        await request('software-update/cancel', { epoch: captured.epoch, jobId: value.job.id }, abort.signal);
      } else {
        if (activeJob(value) && !intent.current) return;
        if (retry) {
          if (!intent.current || !outcome) return;
          if (outcome === 'legacy' && value?.receiptLookup || outcome === 'missing' && !canResubmit(intent.current, value)) {
            throw new Error('The update changed. Check the receipt again before retrying.');
          }
        } else if (intent.current) return;
        if (!intent.current) {
          if (value?.availability !== 'available' || !value.release || !value.installation.supported) return;
          const other = retainedUpdateRequest(readLocal(storageKey(captured.identity)), captured.epoch);
          if (other) { adopt(other); throw new Error('Another window saved a request. Check that receipt first.'); }
          if (selectedWhen === 'now' && value.blocker) throw new Error('New work has started. Review the option to update when idle.');
          if (value.release.candidateId !== displayedCandidate || value.release.releaseId !== displayedRelease) throw new Error('The available update changed. Review its release notes before updating.');
          const next: UpdateInstallRequest = { epoch: captured.epoch, candidateId: displayedCandidate, ...(displayedRelease?{releaseId:displayedRelease}:{}), idempotencyKey: crypto.randomUUID(), when: selectedWhen };
          if (!saveLocal(storageKey(captured.identity), next)) throw new Error('Browser storage is needed to retain this update request.');
          adopt(next);
        }
        const submitted = intent.current;
        if (!submitted || !sameRequest(retainedUpdateRequest(readLocal(storageKey(captured.identity)),captured.epoch), submitted)) {
          throw new Error('The saved request changed. Check the receipt in this window.');
        }
        posted = submitted;
        const response=await request<UpdateStatus>('software-update/install', submitted, abort.signal);
        if (current()) {
          const confirmed=confirmedUpdateReceipt(submitted,response);
          if(!confirmed)throw new Error('The host did not confirm the saved update request.');
          latest.current=response;setStatus(response);setFailed(false);clearOwn(submitted);
          if(retry)setReceipt(`Saved update request: ${stages[confirmed.state]}.`);
        }
      }
    } catch (failure) {
      if (current()) {
        if (posted && !retry && failure instanceof ApiError && failure.code === 'update_rejected') clearOwn(posted);
        setError(failure instanceof ApiError ? failure.message : posted && intent.current ? 'The host’s reply was not confirmed. Your update request is saved.' : failure instanceof Error ? failure.message : 'The update request could not be completed.');
      }
    } finally {
      if (current()) { await reader.refresh(); if (current()) { mutation.current = undefined; setBusy(undefined); } }
    }
  }
  return <details className="software-update" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Software Update <span>{status && heading(status, !online || failed || !!status.disconnected, !!pending)}</span></summary>
    {open && <SoftwareUpdateView status={status} online={online} failed={failed} restricted={restricted} busy={busy} pending={!!pending} error={error} receipt={receipt} check={() => void act('check')} install={() => void act('install')} cancel={() => void act('cancel')} outcome={outcome} retry={() => void act('lookup')}
      resubmit={pending && (outcome === 'legacy' || outcome === 'detached' || outcome === 'missing' && canResubmit(pending, status)) ? () => void act('install', true) : undefined}
      forget={() => void act('forget')}/>}
  </details>;
}
