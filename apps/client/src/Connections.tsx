import { SetupRequestControls, useSetupRequest } from './SetupRequestControls';
import { useEffect, useRef, useState } from 'react';
import type { AssistantState } from '../../../packages/domain/assistant';
import { canonical, type Snapshot } from '../../../packages/domain/contracts';
import type { useModelCatalog } from './useModelCatalog';
import { ModelChoices } from './ModelChoices';
import { ArrowRight, AudioLines, ChevronDown, Plus, Sparkles, UserRound } from './icons';
import type { ChatGptSignInStatus, ChatGptSignInMethod, ChatGptAccountStatus } from '../../../packages/domain/sign-in';
import type { VoiceCatalog } from '../../../packages/domain/voice';
import type { RuntimeStatus } from '../../../packages/domain/runtime';
import { ApiError, readLocal, request, saveLocal } from './api';
import { RefreshReader } from './refresh-reader';
import { pollReader } from './polling';
import { ChatGptAccountList } from './ChatGptAccounts';
import { accountIntentWasNotAdmitted, accountSummary, signInProfileReady, accountTime, keepSignInIntent, type AccountOrderIntent, type AccountSignInIntent } from './chatgpt-account-controls';

export function Connections({ snapshot, online, openAssistant, remoteHost = false, recoveryPaused = false, section = 'all', openAccounts, openSetup, catalog }: { catalog?: ReturnType<typeof useModelCatalog>; snapshot: Snapshot; online: boolean; openAssistant: () => void; remoteHost?: boolean; recoveryPaused?: boolean; section?: 'accounts' | 'assistant' | 'all' | null; openAccounts?: () => void; openSetup?: () => void }) {
  const canConnect = online && !recoveryPaused;
  const [assistant, setAssistant] = useState<AssistantState | null>();
  const [runtime, setRuntime] = useState<RuntimeStatus | null>();
  const [signIn, setSignIn] = useState<ChatGptSignInStatus | null>();
  const [account, setAccount] = useState<ChatGptAccountStatus>();
  const [voice, setVoice] = useState<VoiceCatalog>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [address, setAddress] = useState('');
  const [token, setToken] = useState('');
  const [method, setMethod] = useState<ChatGptSignInMethod>(remoteHost ? 'device-code' : 'browser');
  const [accountStale, setAccountStale] = useState(false);
  const host = JSON.stringify([snapshot.epoch, snapshot.deviceId, assistant?.connection.generation, assistant?.connection.url]);
  const active = section !== null;
  const mounted = useRef(true), context = useRef({ snapshot, host, active }); context.current = { snapshot, host, active };
  const [readers] = useState(() => {
    const mayPoll = () => context.current.active;
    const workspace = { mayPoll, identity: () => JSON.stringify([context.current.snapshot.epoch, context.current.snapshot.deviceId]) };
    const owner = { mayPoll, identity: () => context.current.host };
    return [
      new RefreshReader({ ...workspace, read: signal => request<AssistantState>('assistant/state', undefined, signal), accept: setAssistant, fail: () => setAssistant(null) }),
      new RefreshReader({ ...workspace, read: signal => request<RuntimeStatus>('assistant/runtime', undefined, signal), accept: setRuntime, fail: () => setRuntime(null) }),
      new RefreshReader({ ...owner, read: signal => request<ChatGptSignInStatus>('assistant/sign-in', undefined, signal), accept: setSignIn, fail: () => setSignIn(null) }),
      new RefreshReader({ ...owner, read: signal => request<ChatGptAccountStatus>('assistant/account', undefined, signal), accept: value => { setAccount(value); setAccountStale(false); }, fail: () => setAccountStale(true) }),
      new RefreshReader({ ...owner, read: signal => request<VoiceCatalog>('assistant/voice/catalog', undefined, signal), accept: setVoice }),
    ];
  });
  const refresh = () => Promise.all((assistant ? readers : readers.slice(0, 2)).map(reader => reader.refresh())).then(() => undefined);
  useEffect(() => {
    mounted.current = true; setBusy(false); setError(''); setAccountStale(false); setAssistant(undefined); setRuntime(undefined); setSignIn(undefined); setAccount(undefined); setVoice(undefined);
    return () => { mounted.current = false; readers.forEach(reader => reader.cancel()); };
  }, [snapshot.epoch, snapshot.deviceId, readers]);
  const connecting = runtime?.state === 'starting' || assistant?.connection.state === 'connecting';
  const signingIn = signIn?.state === 'starting' || signIn?.state === 'waiting';
  useEffect(() => {
    const stops = readers.slice(0, 2).map(reader => pollReader(reader, () => connecting ? 2000 : 30000));
    return () => { stops.forEach(stop => stop()); };
  }, [snapshot.epoch, snapshot.deviceId, readers, connecting]);
  useEffect(() => {
    setSignIn(undefined); setAccount(undefined); setVoice(undefined); setAccountStale(false);
    if (!assistant) return;
    const stops = readers.slice(3).map((reader, index) => pollReader(reader, () => index === 0 ? 60000 : null));
    return () => { stops.forEach(stop => stop()); readers.slice(2).forEach(reader => reader.cancel()); };
  }, [snapshot.epoch, snapshot.deviceId, !!assistant, assistant?.connection.generation, assistant?.connection.url, readers]);
  useEffect(() => {
    if (assistant) return pollReader(readers[2], () => signingIn ? 2000 : 30000);
  }, [snapshot.epoch, snapshot.deviceId, !!assistant, assistant?.connection.generation, assistant?.connection.url, readers, signingIn]);
  const accountEvidence = JSON.stringify([assistant?.connection.generation, assistant?.connection.modelAuthReady, signIn?.state === 'completed' ? signIn.id : null]);
  const previousAccountEvidence = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!assistant) { previousAccountEvidence.current = undefined; return; }
    const changed = previousAccountEvidence.current !== undefined && previousAccountEvidence.current !== accountEvidence; previousAccountEvidence.current = accountEvidence;
    if (changed && active && !document.hidden) {
      // Account and voice readiness change at authentication boundaries, not on every heartbeat.
      readers.slice(3).forEach(reader => { void reader.refresh(); });
    }
  }, [accountEvidence, readers]);
  const perform = async (action?: () => Promise<unknown>) => {
    const current = () => mounted.current && snapshot.epoch === context.current.snapshot.epoch && snapshot.deviceId === context.current.snapshot.deviceId;
    setBusy(true); setError('');
    try { await action?.(); if (current()) await refresh(); }
    catch (reason) { if (current()) setError(reason instanceof Error ? reason.message : 'Setup has not been confirmed. Check connection status.'); }
    finally { if (current()) setBusy(false); }
  };
  const setup = useSetupRequest(snapshot.epoch, snapshot.deviceId, refresh);
  useEffect(() => {
    if (active && !busy && !setup.busy && !document.hidden) {
      (assistant ? readers : readers.slice(0, 2)).forEach(reader => { void reader.poll(); });
    }
  }, [active]);
  const hostFailed = assistant === null || runtime === null;
  const setupBlocked = busy || !runtime || !assistant || setup.busy || !!setup.journal.pending || !!setup.journal.error;
  const connection = assistant?.connection;
  const ready = connection?.state === 'ready';
  const readOnly = ready && !connection.grantedScopes?.includes('operator.write');
  const accountReady = ready && connection.modelAuthReady;
  const currentCatalog = ready && canConnect && !hostFailed && catalog?.catalogHost ===
    canonical([snapshot.epoch,snapshot.deviceId,connection.generation,connection.url]) ? catalog : undefined;
  const waitingForSignIn = signIn?.state === 'starting' || signIn?.state === 'waiting';
  const signInKey = `e3:chatgpt-signin-request:${snapshot.epoch}`, orderKey = `e3:chatgpt-account-order:${snapshot.epoch}`;
  const legacySignIn = readLocal<AccountSignInIntent>('e3:chatgpt-signin-request');
  const pendingSignIn = readLocal<AccountSignInIntent>(signInKey) ?? (legacySignIn?.epoch === snapshot.epoch ? legacySignIn : undefined);
  const pendingOrder = readLocal<AccountOrderIntent>(orderKey);
  const accountFailed = accountStale || signIn === null;
  const statusCheck = <button disabled={busy || !canConnect} onClick={() => void perform()}>{busy ? 'Checking…' : 'Check status'}</button>;
  const accountBlocked = busy || !canConnect || !assistant || !runtime || !signIn || accountFailed;
  const newAccountBlocked = accountBlocked || !runtime?.canSignIn || waitingForSignIn || !!pendingSignIn || !!pendingOrder;
  const clearIntent = (key: string, requestId: string) => { if (readLocal<{ requestId: string }>(key)?.requestId === requestId) localStorage.removeItem(key); };
  const submitSignIn = async (intent: AccountSignInIntent) => {
    if (!saveLocal(signInKey, intent)) throw new Error('Free browser storage before starting sign-in.');
    const clear = () => { clearIntent(signInKey, intent.requestId); clearIntent('e3:chatgpt-signin-request', intent.requestId); };
    try {
      const result = await request<ChatGptSignInStatus>('assistant/sign-in/start', intent);
      clear();
      if (mounted.current && context.current.host === host) setSignIn(result);
    } catch (reason) { if (reason instanceof ApiError && accountIntentWasNotAdmitted(reason.code)) clear(); throw reason; }
  };
  const startSignIn = (intent: 'add' | 'reconnect', profileId?: string) => submitSignIn(keepSignInIntent(pendingSignIn, { epoch: snapshot.epoch, method, intent, ...(profileId ? { profileId } : {}) }, () => crypto.randomUUID()));
  const reorder = async (profileIds: string[]) => {
    if (pendingOrder && JSON.stringify(pendingOrder.profileIds) !== JSON.stringify(profileIds)) throw new Error('Resume the earlier account change before choosing another order.');
    const intent = pendingOrder ?? { requestId: crypto.randomUUID(), epoch: snapshot.epoch, profileIds };
    if (!saveLocal(orderKey, intent)) throw new Error('Free browser storage before changing account order.');
    try {
      const result = await request<ChatGptAccountStatus>('assistant/account/order', intent);
      clearIntent(orderKey, intent.requestId);
      if (mounted.current && context.current.host === host) setAccount(result);
    } catch (reason) { if (reason instanceof ApiError && accountIntentWasNotAdmitted(reason.code)) clearIntent(orderKey, intent.requestId); throw reason; }
  };
  const profileReady = signInProfileReady(signIn, account, accountReady && !accountStale);
  const unresolvedSignIn = signIn?.state === 'interrupted' && !profileReady;
  const recoveredSignIn = profileReady && (signIn?.state === 'failed' || signIn?.state === 'interrupted');
  const showSignIn = waitingForSignIn || unresolvedSignIn || !!pendingSignIn || !accountReady;
  const knownEmpty = account?.state === 'empty' && !account.profileCount && !accountFailed && !hostFailed;
  const addAccount = <div className="account-sign-in-options">
      {!remoteHost && !waitingForSignIn && <label className="chatgpt-signin-method">Sign-In Method<select value={method} disabled={busy || !!pendingSignIn} onChange={event => setMethod(event.target.value as ChatGptSignInMethod)}><option value="browser">Browser</option><option value="device-code">Device Code</option></select></label>}
      <button className="primary" disabled={newAccountBlocked} onClick={() => void perform(() => startSignIn('add'))}>Sign in to ChatGPT</button>
  </div>;
  // Both views share this single owner. Hiding a view never recreates its readers,
  // pending account intents or gateway secret; the parent keys the owner by workspace/device.
  return <section className="card settings-card settings-connection-owner" data-section={section} hidden={section === null} inert={section === null}>
    {section === 'accounts' ? <div className="account-heading">
      <h2>ChatGPT</h2>
      {openSetup && <button className="account-text-action" onClick={openSetup}>Assistant Setup<ArrowRight size={16}/></button>}
    </div> : <h2 className={section === 'assistant' ? 'sr-only' : undefined}>Assistant Connection</h2>}
    {recoveryPaused && <p className="notice">Connections are paused in this copy. Open Backups & Recovery to review recovery.</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <SetupRequestControls control={setup} enabled={canConnect}/>
    {(hostFailed || (section !== 'assistant' && accountFailed)) && <div className="section-heading settings-connection-status">
      <strong role="status">{hostFailed ? 'Host status unavailable' : 'Account status unavailable'}</strong>
      {statusCheck}
    </div>}
    <div className="settings-assistant-options" hidden={section === 'accounts'} inert={section === 'accounts'}>
    {!hostFailed && <div className="assistant-setup"><div className="section-heading settings-connection-status"
      data-connected={online && !recoveryPaused && ready && !readOnly && accountReady && runtime?.state === 'running' || undefined}><strong>{recoveryPaused ? 'Paused for recovery' : !online ? 'Offline' : !connection || !runtime ? 'Checking connection…' : readOnly ? 'Read-only connection' : accountReady ? 'Ready to work' : connecting ? 'Connecting…' : 'Connection needs attention'}</strong>
      {readOnly ? statusCheck : accountReady && runtime ? <button onClick={openAssistant}>Open Assistant</button> :
        <button className="primary" disabled={!canConnect || setupBlocked || runtime?.state === 'starting'}
          onClick={() => void setup.start('runtime-start')}>
          {!runtime || !connection ? 'Checking this host…' : runtime.state === 'starting' ? 'Starting OpenClaw…' : runtime.state === 'running' ? 'Reconnect this host' : 'Start on this host'}
        </button>}
    </div>
      {readOnly && <p className="metadata" role="status">Sending messages requires write access on this host.</p>}
      {!ready && <p className="metadata" role="status">{connection?.message ?? 'Reading connection status…'}</p>}
      {connection?.pairingRequestId && <p className="notice">OpenClaw needs approval for this device. Request: <code>{connection.pairingRequestId}</code></p>}
      {runtime && ['starting', 'error', 'unavailable'].includes(runtime.state) && <p className={runtime.state === 'starting' ? 'metadata' : 'field-error'} role="status">{runtime.message}{runtime.state === 'starting' && runtime.elapsedSeconds !== undefined && ` · ${runtime.elapsedSeconds < 60 ? `${runtime.elapsedSeconds}s` : `${Math.floor(runtime.elapsedSeconds / 60)}m ${runtime.elapsedSeconds % 60}s`} elapsed`}</p>}
    </div>}
      {catalog && !recoveryPaused && <details className="settings-model-list">
        <summary data-setting="models"><Sparkles size={19}/>Models <span>{currentCatalog?.modelStatus === 'ready'
          ? currentCatalog.models.filter(m=>m.available).length + ' available'
          : currentCatalog?.modelStatus === 'loading' || online && !hostFailed && !connection ? 'Checking…' : 'Check access'}</span><ChevronDown size={16}/></summary>
        {currentCatalog ? <>
          <p className="metadata">Nova checks automatically. Choose a model in Chat.</p>
          <ModelChoices models={currentCatalog.models} retryModels={currentCatalog.retryModels}
            catalogSource={currentCatalog.catalogSource} modelStatus={currentCatalog.modelStatus}/>
        </> : <p className="metadata" role="status">{!online ? 'Connect to this workspace to check models.'
          : hostFailed || connection && !ready ? 'Check the Assistant connection above to see your models.'
          : 'Checking model access for this connection…'}</p>}
      </details>}
      {canConnect && !hostFailed && voice && <div className="voice-readiness"><AudioLines size={19}/><strong>{voice.state === 'available' ? 'Voice connection available' : voice.state === 'unconfigured' ? 'Voice account needed' : voice.state === 'disconnected' ? 'Assistant disconnected' : 'Voice access not confirmed'}</strong>{voice.state !== 'available' && <p className="metadata">{voice.message}</p>}</div>}
      {openAccounts && <button className="settings-manage-accounts" onClick={openAccounts}>
        <UserRound size={19}/>Manage ChatGPT Accounts<ArrowRight size={16}/>
      </button>}
    <details className="settings-details"><summary>Connection Details</summary>
      {canConnect && <p className="metadata">{connection?.message}</p>}
      <div className="connection-facts"><div><span>AI runtime</span><strong>{!canConnect ? recoveryPaused ? 'Paused' : 'Offline' : hostFailed ? 'Unavailable' : !connection ? 'Checking…' : ready ? 'Connected' : connecting ? 'Connecting…' : 'Not connected'}</strong></div><div><span>Model access</span><strong>{canConnect && !hostFailed && accountReady ? 'Available' : 'Not confirmed'}</strong></div></div>
      <button aria-label="Refresh Assistant connection and accounts" disabled={busy || !canConnect} onClick={() => void perform(async () => { await request<ChatGptAccountStatus>('assistant/account?refresh=1'); if (currentCatalog) await currentCatalog.retryModels(); else if (ready) await request('assistant/models'); })}>Refresh connection</button>
      {readOnly && <button disabled={!canConnect || setupBlocked || runtime?.state === 'starting'} onClick={() => void setup.start('runtime-start')}>Reconnect this host</button>}
      {!!signIn?.id && (!showSignIn || signIn.state === 'completed') && <p className="metadata">{recoveredSignIn
        ? 'ChatGPT is connected. The saved account was verified after sign-in.' : <>Last sign-in: {signIn.message}</>}</p>}
      <details className="gateway-options settings-details"><summary>Advanced connection setup</summary><form onSubmit={event => { event.preventDefault(); if (!setupBlocked && canConnect) void setup.start('gateway-connect', { url: address, ...(token ? { token } : {}) }, () => setToken('')); }}><p className="metadata">Use the secure address and connection token from your chosen OpenClaw host.</p><label>Gateway address<input required type="url" placeholder="wss://your-private-host" disabled={setupBlocked} value={address} onChange={event => setAddress(event.target.value)} autoComplete="off" spellCheck={false}/></label><label>Connection token<input type="password" disabled={setupBlocked} value={token} onChange={event => setToken(event.target.value)} autoComplete="off" spellCheck={false} placeholder="Kept only by the private service"/></label><button disabled={setupBlocked || !canConnect || !address}>Connect Gateway</button></form></details>

    </details>
    </div>
    <div hidden={section === 'assistant'} inert={section === 'assistant'}>
    <div className="assistant-setup voice-signin account-main">{section === 'all' && <h3>ChatGPT accounts</h3>}
      {!account ? !hostFailed && !accountFailed && <p>Checking saved account…</p> : account.accounts?.length ? <ChatGptAccountList status={account} stale={accountStale || hostFailed || !canConnect} disabled={newAccountBlocked} reconnect={id => void perform(() => startSignIn('reconnect', id))} reorder={ids => void perform(() => reorder(ids))}/> : <p className="metadata">{knownEmpty ? 'Sign in to use ChatGPT with Nova.' : accountSummary(account)}</p>}
      {account && !knownEmpty && account.state !== 'available' && <p className="metadata">{account.message}</p>}
      {!!signIn?.id && signIn.state !== 'completed' && showSignIn && <p className="metadata" role="status">{waitingForSignIn ? '' : 'Earlier sign-in: '}{signIn.message}</p>}
      {signIn?.state === 'waiting' && (signIn.authorizationUrl || signIn.verificationUrl) && <div className="device-signin">{signIn.userCode && <><span>Your Sign-In Code</span><code>{signIn.userCode}</code></>}<a className="button-link" href={signIn.authorizationUrl ?? signIn.verificationUrl} target="_blank" rel="noopener noreferrer">Continue In Browser</a><p className="metadata">{signIn.method === 'browser' ? 'Finish in a browser on this computer.' : 'Use this code only for the sign-in you started here.'}{accountTime(signIn.expiresAt) ? ` Expires ${accountTime(signIn.expiresAt)}.` : ''}</p></div>}
      <div className="setup-actions">
        {waitingForSignIn && <button disabled={busy || !canConnect || !signIn?.id} onClick={() => void perform(() => request('assistant/sign-in/cancel', { requestId: crypto.randomUUID(), epoch: snapshot.epoch, attemptId: signIn!.id }))}>Stop Sign-In</button>}
        {pendingSignIn && <button disabled={accountBlocked} onClick={() => void perform(() => submitSignIn(pendingSignIn))}>Resume Sign-In</button>}
        {pendingOrder && <button disabled={accountBlocked || waitingForSignIn} onClick={() => void perform(() => reorder(pendingOrder.profileIds))}>Resume Account Change</button>}
      </div>
      {knownEmpty && !waitingForSignIn && !pendingSignIn ? addAccount : <details className="account-more">
        <summary><Plus size={16}/>{account?.profileCount ? 'Add Another Account' : 'Add ChatGPT Account'}</summary>
        {Boolean(account?.profileCount) && <p className="metadata">Use a different ChatGPT account for a separate allowance.</p>}
        {addAccount}
      </details>}
      {remoteHost && waitingForSignIn && <p className="metadata">Use this code on any device. Browser callbacks require a temporary host connection.</p>}
      {runtime && !runtime.canSignIn && !waitingForSignIn && <p className="metadata">Start the Assistant on this host to sign in here. For another host, sign in there.</p>}
    </div>
    </div>
  </section>;
}
