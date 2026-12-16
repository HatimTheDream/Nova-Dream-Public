import { useEffect, useState } from 'react';
import type { AccountsState } from '../../../packages/domain/accounts';
import type { Snapshot } from '../../../packages/domain/contracts';
import { request } from './api';
import { calendarWindowIdentity, preparedCalendarWindow } from './calendar-window';
import { createInboxMailApi, installInboxMailApi, getInboxMailApi, subscribeInboxMailScope } from './dreamclaw/inbox-transport';
import { initializeInboxSession, useInboxSessionStore } from './dreamclaw/services/inbox/inboxSession';
import { inboxLoadingPercent, prepareRecentMessages, type InboxStartupProgress } from './inbox-startup-progress';
import { ModuleLoading } from './ModuleLoading';
import { lazy } from './preload-lazy';
import type { InboxSearchRequest } from './search-query-navigation';

// Verify accounts and warm recent messages during startup. Only load the
// reader, dialogs and their styles on the first visit to Inbox.
const InboxWorkspace = lazy(() => import('./InboxWorkspace'));

export type InboxProps = { searchRequest?: InboxSearchRequest; prepare?: boolean; snapshot: Snapshot; openSettings(): void; openCalendar(): void; openContact(id: string): void; refresh(): Promise<void> };
// The original Inbox session deliberately survives leaving its route. Recheck
// account authority before showing it again; only a changed scope invalidates it.
let retainedScope: { key: string; dispose(): void } | undefined;
function acceptMailScope(snapshot: Snapshot, accounts: AccountsState) {
  const fingerprint = JSON.stringify([snapshot.epoch, snapshot.deviceId, accounts.clients, accounts.accounts]);
  if (retainedScope?.key !== fingerprint) {
    retainedScope?.dispose();
    retainedScope = { key: fingerprint, dispose: installInboxMailApi(createInboxMailApi({ epoch: snapshot.epoch, deviceId: snapshot.deviceId, accounts })) };
  }
  return fingerprint;
}
// Preparation starts on the Inbox route and survives navigation away. Reopening
// attaches to the same work instead of starting a second preparation pass.
type InboxStartup = {
  key: string;
  work: Promise<AccountsState>;
  recheck?: Promise<AccountsState>;
  progress: InboxStartupProgress;
  report?: (progress: InboxStartupProgress) => void;
  settled: boolean;
  accounts?: AccountsState;
};
let startup: InboxStartup | undefined;
export function prepareInboxStartup(snapshot: Snapshot, report?: (progress: InboxStartupProgress) => void): Promise<AccountsState> {
  const key = `${snapshot.epoch}:${snapshot.deviceId}`;
  // Returning to the same device after a switch still creates a new owner.
  // A refresh in the open Inbox can also retire the original account scope.
  const scope = retainedScope;
  const accept = (owner: InboxStartup, accounts: AccountsState) => {
    if (startup !== owner || retainedScope !== scope) throw Error('The mail connection changed. Reopen this folder.');
    return acceptMailScope(snapshot, accounts) !== scope?.key;
  };
  if (startup?.key === key && startup.settled && startup.progress.phase === 'ready') {
    const prepared = startup;
    if (report) prepared.report = report;
    return prepared.recheck ??= request<AccountsState>('accounts').then(accounts => {
      if (accept(prepared, accounts)) {
        startup = undefined;
        return prepareInboxStartup(snapshot, prepared.report);
      }
      prepared.report?.(prepared.progress);
      return accounts;
    }).finally(() => { prepared.recheck = undefined; prepared.report = undefined; });
  }
  if (startup?.key === key && !startup.settled) {
    if (report) { report(startup.progress); if (!startup.settled) startup.report = report; }
    return startup.work;
  }
  const state: InboxStartup = { key, work: Promise.resolve(undefined as unknown as AccountsState), progress: { phase: 'accounts', completed: 0 }, report, settled: false };
  startup = state;
  const publish = (progress: InboxStartupProgress) => { state.progress = progress; state.report?.(progress); };
  publish(state.progress);
  const work = (async () => {
    const accounts = await request<AccountsState>('accounts');
    accept(state, accounts);
    const api = getInboxMailApi()!;
    const mailAccounts = accounts.accounts.filter(account => account.capabilities.mailRead && ['connected', 'refreshing'].includes(account.state));
    const firstPagesReady = () => {
      const completed = mailAccounts.filter(account => {
      const page = useInboxSessionStore.getState().folders.inbox.snapshots.find(page => page.account.accountId === account.id);
      return page && (page.threads.length > 0 || ['complete', 'paused', 'error'].includes(page.indexStatus || ''));
      }).length;
      publish({ phase: 'mailboxes', completed, total: mailAccounts.length });
      return completed === mailAccounts.length;
    };
    publish({ phase: 'mailboxes', completed: 0, total: mailAccounts.length });
    const observeInitialization = useInboxSessionStore.subscribe(firstPagesReady);
    try { await initializeInboxSession(); api.assertCurrent(); } finally { observeInitialization(); }
    if (!firstPagesReady()) await new Promise<void>(resolve => {
      const finish = () => { clearTimeout(timer); unsubscribe(); unsubscribeScope(); resolve(); };
      const unsubscribe = useInboxSessionStore.subscribe(() => { if (firstPagesReady()) finish(); });
      const unsubscribeScope = subscribeInboxMailScope(finish);
      const timer = setTimeout(finish, 30000);
    });
    api.assertCurrent();
    const recent = useInboxSessionStore.getState().folders.inbox.snapshots.flatMap(snapshot => snapshot.threads.map(thread => ({ thread, account: snapshot.account })))
      .sort((a, b) => (Date.parse(b.thread.date || '') || 0) - (Date.parse(a.thread.date || '') || 0)).slice(0, 25);
    await prepareRecentMessages(recent, async ({ account, thread }) => {
        api.assertCurrent();
        await api.preloadThread({ provider: account.provider === 'gmail' ? 'google' : 'microsoft', accountId: account.accountId, threadId: thread.id, messageId: thread.sourceMessageId }).catch(() => { api.assertCurrent(); });
    }, publish);
    state.accounts = accounts;
    publish({ phase: 'ready', completed: recent.length, total: recent.length });
    return accounts;
  })();
  state.work = work.finally(() => { state.settled = true; state.report = undefined; }); return state.work;
}
export default function OriginalInbox(props: InboxProps) {
  const prepared = startup?.key === `${props.snapshot.epoch}:${props.snapshot.deviceId}` && startup.settled && startup.progress.phase === 'ready' ? startup : undefined;
  const [identity, setIdentity] = useState(preparedCalendarWindow);
  const [accounts, setAccounts] = useState<AccountsState | undefined>(prepared?.accounts);
  const [progress, setProgress] = useState<InboxStartupProgress>({ phase: 'accounts', completed: 0 });
  const [ready, setReady] = useState(!!prepared && !!identity), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true, first = 0, second = 0;
    setError(''); setProgress({ phase: 'accounts', completed: 0 });
    void Promise.all([calendarWindowIdentity(), props.prepare === false ? Promise.resolve(undefined) : prepareInboxStartup(props.snapshot, value => { if (active) setProgress(value); })]).then(([identity, accounts]) => {
      if (!active) return;
      setIdentity(identity); setAccounts(accounts);
      first = requestAnimationFrame(() => { second = requestAnimationFrame(() => { if (active) setReady(true); }); });
    }).catch(() => { if (active) setError('Your mail needs a moment. Try again when your connection is ready.'); });
    return () => { active = false; cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [props.snapshot.deviceId, props.snapshot.epoch, props.prepare, attempt]);
  return ready && identity ? <InboxWorkspace key={`${props.snapshot.deviceId}:${props.snapshot.epoch}:${identity.id}`} {...props} identity={identity} initialAccounts={accounts} initialScope={retainedScope?.key} acceptMailScope={acceptMailScope}/> : <ModuleLoading module="Inbox" percent={progress.phase === 'accounts' ? undefined : inboxLoadingPercent(progress)}
    stage={progress.phase === 'messages' ? 'Preparing recent messages' : progress.phase === 'mailboxes' ? 'Opening folders' : progress.phase === 'ready' ? 'Opening your inbox' : undefined} error={error} retry={() => setAttempt(value => value + 1)}/>;
}
