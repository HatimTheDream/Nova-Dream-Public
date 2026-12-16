import { QuestionCard } from './QuestionCard';
import { confirmedQuestion } from './question-transcript';
import { Shield } from './icons';
import { Dialog } from './ui';
import { approvalScope, checkedReview, providerDecisionLabel, reviewIdentity, reviewSummary } from './approval-presentation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ApprovalSnapshot, ReviewApproval } from '../../../packages/domain/approvals';
import type { AssistantController } from './useAssistant';
import { request } from './api';
import { useDeadline } from './useDeadline';
import './approval-requests.css';

type Decision = ApprovalSnapshot['presentation']['allowedDecisions'][number];
const decisionLabels = { 'allow-once': 'Allow once', 'allow-always': 'Always allow', deny: 'Deny' };
function approvalTitle(p: ApprovalSnapshot['presentation']) {
  return p.kind === 'exec' ? 'Run this command?' : p.title;
}
function ApprovalContent({ snapshot }: { snapshot: ApprovalSnapshot }) {
  const p = snapshot.presentation, scope = approvalScope(p);
  return <div className="request-content">
    <strong className="request-title">{approvalTitle(p)}</strong>
    {p.kind === 'exec' ? <>
      <pre tabIndex={0} aria-label="Command to review">{p.commandText}</pre>
      {p.warningText && <p className="approval-warning">{p.warningText}</p>}
      {p.host && <p className="request-context">Host: {p.host}</p>}
    </> : <>
      <p>{p.description}</p>
      {p.kind === 'plugin' && <>
        {p.detail?.trim() ? <pre tabIndex={0} aria-label="Action details">{p.detail}</pre>
          : p.toolName && <p className="request-context">Input details were not supplied for this action.</p>}
        {p.toolName && <p className="request-context">Tool: <code>{p.toolName}</code></p>}
      </>}
    </>}
    {scope && <p className="approval-scope">{scope}</p>}
  </div>;
}

const smallScreen = () => window.matchMedia('(max-width: 800px), (max-height: 760px)');
const subscribe = (change: () => void) => {
  const screen = smallScreen();
  screen.addEventListener('change', change);
  return () => screen.removeEventListener('change', change);
};
const compactView = () => smallScreen().matches;
const wideView = () => false;

type CardProps = {
  item: ReviewApproval; epoch: string; ready: boolean; refresh: () => Promise<void>;
  readOnly?: boolean; deadlineAt?: number; compact?: boolean;
};

export function ApprovalCard({ item, epoch, ready, refresh, readOnly = false, deadlineAt, compact = false }: CardProps) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [review, setReview] = useState<string>(), [confirm, setConfirm] = useState<string>();
  const writing = useRef(false);
  const [hold, setHold] = useState<string>();
  const pending = item.snapshot.status === 'pending', sending = item.action?.state === 'sending', unknown = item.action?.state === 'unknown';
  const expiresAt = Math.min(item.snapshot.expiresAtMs, deadlineAt ?? Infinity);
  const validTime = Number.isSafeInteger(expiresAt) && expiresAt > 0 && Number.isFinite(new Date(expiresAt).valueOf());
  const clock = useDeadline(validTime ? expiresAt : 0, pending && !readOnly && validTime);
  const p = item.snapshot.presentation;
  const key = reviewIdentity(item, epoch, expiresAt);
  const current = item.epoch === epoch && ready;
  const waiting = hold !== undefined && hold !== key;
  const recovering = unknown || clock.expired || !!error || waiting;
  const canDecide = pending && validTime && !readOnly && !sending && !recovering;
  const showReview = pending && review === key;
  const choosingAlways = confirm === key && canDecide && current;
  useEffect(() => {
    if (!showReview) setReview(undefined);
    if (!choosingAlways) setConfirm(undefined);
  }, [showReview, choosingAlways]);

  useEffect(() => { if (hold === key) setHold(undefined); }, [key, hold]);

  const check = async (decision?: Decision) => {
    if (writing.current || !current || !pending || sending) return;
    if (decision && (!canDecide || Date.now() >= expiresAt ||
      !p.allowedDecisions.some(value => value === decision) ||
      decision === 'allow-always' && !choosingAlways)) return;
    writing.current = true; setBusy(true); setConfirm(undefined);
    try {
      const result = await request<ReviewApproval>(`assistant/approval/${decision ? 'resolve' : 'check'}`,
        { requestId: crypto.randomUUID(), epoch, id: item.id, ...(decision ? { expectedRevision: item.revision, decision } : {}) },
        undefined, 30000);
      setHold(decision ? 'check' : checkedReview(item, result, epoch, deadlineAt) ?? 'check');
      setError('');
    } catch (reason) {
      setError(reason instanceof Error && reason.message || 'The approval could not be confirmed. Check its status.');
    } finally {
      try { await refresh(); }
      catch { setError('The latest approval status could not load. Check its status before continuing.'); }
      finally { writing.current = false; setBusy(false); }
    }
  };

  const card = <section className="approval-card request-card action-review" data-approval-id={item.id} aria-label="Action approval">
    <ApprovalContent snapshot={item.snapshot}/>
    {pending ? <>
      {readOnly ? <p className="request-context">Approval is unavailable for this saved work.</p>
        : !validTime ? <p className="request-state" role="status">This review deadline is unavailable.</p>
        : sending ? <p className="request-state" role="status">Confirming your decision…</p>
        : unknown ? <p className="request-state" role="status">{item.action?.message ?? 'Your decision is unconfirmed. Check its status before deciding again.'}</p>
        : waiting && !error ? <p className="request-state" role="status">Check the latest status before deciding again.</p>
        : clock.expired ? <p className="request-state" role="status">The review window ended. Check the outcome.</p>
        : <p className="request-context">{!current ? 'Reconnect to review this action.' :
          <>Review available for <time dateTime={new Date(expiresAt).toISOString()}>{clock.remaining}</time>
            {deadlineAt !== undefined && ' · Included in the assignment time limit'}</>}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="request-actions" key={key}>
        {canDecide && Array.from(new Set<Decision>(p.allowedDecisions)).map(decision =>
          <button type="button" data-choice={decision} key={decision}
            className={decision === 'allow-once' ? 'primary request-primary' : 'request-secondary'}
            aria-haspopup={decision === 'allow-always' ? 'dialog' : undefined}
            disabled={busy || !current} onClick={() => {
              if (decision === 'allow-always') setConfirm(key);
              else void check(decision);
            }}>
            <span className="preserve-case">{decisionLabels[decision]}</span>
            {providerDecisionLabel(p, decision) && <bdi className="provider-decision preserve-case"> · {providerDecisionLabel(p, decision)}</bdi>}
          </button>)}
        {recovering && !sending && <button type="button" className="primary request-primary"
          disabled={busy || !current} onClick={() => void check()}>Check status</button>}
      </div>
      {choosingAlways && <Dialog title="Allow Ongoing Access?" size="choice" close={() => setConfirm(undefined)}>
        <div className="approval-card request-card action-review">
          <p className="approval-warning">Matching requests may run again without asking you. Review the scope before continuing.</p>
          <ApprovalContent snapshot={item.snapshot}/>
          <div className="request-actions">
            <button type="button" onClick={() => setConfirm(undefined)}>Go Back</button>
            <button type="button" className="request-secondary" disabled={busy}
              onClick={() => void check('allow-always')}>Confirm Always Allow</button>
          </div>
        </div>
      </Dialog>}
    </> : <p className="request-state">{item.snapshot.status === 'allowed' ? item.snapshot.decision === 'allow-always' ? 'Always allowed' : 'Allowed once' : item.snapshot.status === 'denied' ? 'Denied' : item.snapshot.status === 'expired' ? 'Expired' : 'Cancelled'}{item.snapshot.reason && item.snapshot.reason !== 'user' ? ` · ${item.snapshot.reason.replaceAll('-', ' ')}` : ''}{item.action?.message && item.action.message !== 'Decision confirmed.' && ` · ${item.action.message}`}</p>}
  </section>;

  if (!pending || !compact && !showReview) return card;
  return <>
    <button type="button" className="approval-preview" data-approval-id={item.id} aria-haspopup="dialog" onClick={() => setReview(key)}>
      <Shield size={20}/><span><strong>{approvalTitle(p)}</strong>
        <span>{sending ? 'Confirming your decision' : recovering ? 'Check status' : !current ? 'Reconnect to decide' : reviewSummary(p)}</span>
      </span><b>Review</b>
    </button>
    {showReview && <Dialog title="Review Action" size="choice" close={() => {
      setConfirm(undefined); setReview(undefined);
    }}>{card}</Dialog>}
  </>;
}

function ChatApproval(props: CardProps) {
  const compact = useSyncExternalStore(subscribe, compactView, wideView);
  return <ApprovalCard {...props} compact={compact}/>;
}

export function ApprovalTray({ controller, conversationId, epoch, working }: { controller: AssistantController; conversationId?: string; epoch: string; working: boolean }) {
  const approvals = controller.approvals, questions = controller.questions;
  const pending = approvals?.items.filter(item => item.snapshot.status === 'pending') ?? [], visibleQuestions = questions?.items.filter(item => !item.dismissed) ?? [];
  const here = pending.filter(item => item.conversationId === conversationId), questionHere = visibleQuestions.filter(item => item.conversationId === conversationId && !confirmedQuestion(item));
  const count = here.length + questionHere.length, messages = [approvals?.message, questions?.message].filter(Boolean);
  if (!count && !(working && messages.length)) return null;
  const single = questionHere[0];
  if (!here.length && questionHere.length === 1 && !messages.length && single.snapshot.questions.every(question => !question.isSecret)) return <div className="approval-tray request-tray compact-question-tray"><QuestionCard key={single.id} item={single} epoch={epoch} ready={questions?.state === 'ready'} refresh={controller.refresh} compact/></div>;
  const title = count > 1 ? `${count} requests need your attention` : here.length ? 'Approval needed' : questionHere.length ? questionHere[0].availability === 'missing' || questionHere[0].action ? 'Review request status' : 'Nova needs your answer' : 'Review connection';
  return <details className="approval-tray request-tray" open={count > 0}><summary>{title}</summary><div className="approval-tray-content">{messages.map(message => <p className="request-context" role="status" key={message}>{message}</p>)}{questionHere.map(item => <QuestionCard key={item.id} item={item} epoch={epoch} ready={questions?.state === 'ready'} refresh={controller.refresh}/>)}{here.map(item => <ChatApproval key={item.id} item={item} epoch={epoch} ready={approvals?.state === 'ready' && controller.statusRead === 'ready'} refresh={controller.refresh}/>)}</div></details>;
}
