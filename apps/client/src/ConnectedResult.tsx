import { useEffect, useRef, useState } from 'react';
import type { AssignmentAttempt } from '../../../packages/domain/assignments';
import type { Snapshot } from '../../../packages/domain/contracts';
import { ConnectedInputs, ConnectedReviewPanel, ResultDocument } from './ConnectedReviewPanel';
import { useConnectedResult } from './useConnectedResult';
import { reviewCanBeAccepted } from './connected-result-draft';
import { useLibraryWorkRoutes } from './LibraryWorkNavigation';
import { registerRecordDraftNavigation } from './record-draft-navigation';
import { retainedWindowId } from './useWorkspace';
import { Dialog } from './ui';
import { Link2 } from './icons';

export function ConnectedResult({ attempt, snapshot, refresh, openContent, choose }: {
  attempt: AssignmentAttempt; snapshot: Snapshot; refresh: () => Promise<void>; openContent: (id: string) => void;
  choose: (id: string) => void;
}) {
  const routes = useLibraryWorkRoutes();
  const state = useConnectedResult(attempt, snapshot, refresh, (assignmentId, id) => routes?.openWork(assignmentId, id));
  const { detail, subject } = state;
  const [panel, setPanel] = useState<'sources' | 'revision' | null>(null);
  const [acknowledgments, setAcknowledgments] = useState<{ reviewId: string; ids: string[] }>();
  const correctionKey = state.key + ':correction:' + retainedWindowId;
  const [correction, setCorrection] = useState('');
  const [draftError, setDraftError] = useState('');
  const writing = useRef({ text: '', dirty: false, readable: false });
  useEffect(() => {
    try {
      const text = localStorage.getItem(correctionKey) ?? '';
      writing.current = { text, dirty: false, readable: true }; setCorrection(text);
    } catch { setDraftError('The kept correction could not be read. Restore browser storage to continue.'); }
    function retain() {
      if (!writing.current.dirty) return true;
      try { localStorage.setItem(correctionKey, writing.current.text); writing.current.dirty = false; return true; }
      catch { setDraftError('Keep this window open until browser storage can keep your correction.'); return false; }
    }
    function beforeUnload(event: BeforeUnloadEvent) { if (!retain()) { event.preventDefault(); event.returnValue = ''; } }
    window.addEventListener('beforeunload', beforeUnload);
    const unregister = registerRecordDraftNavigation(retain);
    return () => { unregister(); window.removeEventListener('beforeunload', beforeUnload); };
  }, [correctionKey]);
  const changeCorrection = (text: string) => {
    if (!writing.current.readable) return;
    writing.current = { text, dirty: true, readable: true }; setCorrection(text);
    try { localStorage.setItem(correctionKey, text); writing.current.dirty = false; setDraftError(''); }
    catch { setDraftError('Your correction is still in this window. Free browser storage to keep it.'); }
  };
  const command = () => ({ ...subject, requestId: crypto.randomUUID() });
  if (!detail) return <section aria-label="Review Result">{state.readError ? <><p role="alert">{state.readError}</p><button onClick={state.reload}>Check Original Result</button></> : <p role="status">Opening the saved result…</p>}</section>;
  if (!detail.available) return <p role="status">The original result is unavailable under the current source permissions.</p>;
  const reviewId = detail.review.attempt?.id ?? '';
  const acknowledged = new Set(acknowledgments?.reviewId === reviewId ? acknowledgments.ids : []);
  const accept = () => {
    const reviewer = detail.review.attempt;
    if (!reviewer?.result || !reviewCanBeAccepted(detail, acknowledged)) return;
    void state.run({ action: 'accept', input: { ...command(), reviewAttemptId: reviewer.id, reviewSha256: reviewer.result.file.sha256, acknowledgedFindingIds: [...acknowledged] } });
  };
  const review = <ConnectedReviewPanel detail={detail} snapshot={snapshot} busy={state.busy || !!state.pending} acknowledged={acknowledged} check={state.reload}
    acknowledge={(id, checked) => { if (checked) acknowledged.add(id); else acknowledged.delete(id); setAcknowledgments({ reviewId, ids: [...acknowledged] }); }}
    start={(reviewerId, reviewerRevision) => void state.run({ action: 'review', input: { ...command(), reviewerId, reviewerRevision } })}/>;
  const saved = detail.savedContentId;
  const pending = state.pending;
  const number = detail.attempt.connected?.number;
  const pendingLabel = pending && ({ save: 'Save', review: 'Review', revise: 'Revision', accept: 'Acceptance' })[pending.action];
  const status = pendingLabel ? pendingLabel + (state.busy ? ' Pending' : ' Confirmation Needed') : saved ? 'Saved To Content' : detail.acceptance ? 'Accepted' : '';
  const ready = reviewCanBeAccepted(detail, acknowledged);
  return <section className="connected-result" aria-label="Review Result">
    <div className="connected-result-layout">
      <article className="connected-document" aria-label="Original Result Document">
        <p className="metadata">Result {number} · {detail.attempt.agentName} <strong role="status">{status}</strong></p>
        <ResultDocument text={detail.document} title={snapshot.records?.assignment.find(row => row.id === attempt.assignmentId)?.value.title}/>
      </article>
      {review}
    </div>
    {state.error && <p className="field-error" role="alert">{state.error}</p>}
    <div className="compact-actions connected-result-actions">
      {pending ? <button className="compact-action primary" disabled={state.busy} onClick={() => void state.run(pending)}>Check Original {pendingLabel}</button>
        : saved ? <button className="compact-action primary" onClick={() => openContent(saved)}>Open In Content</button>
        : detail.acceptance ? <button className="compact-action primary" disabled={state.busy} onClick={() => void state.run({ action: 'save', input: command() })}>Save To Content</button>
        : <button className="compact-action primary" disabled={state.busy || !ready} onClick={accept}>Accept And Save</button>}
      <button className="compact-action" disabled={state.busy || !!pending} onClick={() => setPanel('revision')}>Request Revision</button>
    </div>
    <div className="compact-actions connected-links">
      <button className="compact-action quiet" onClick={() => setPanel('sources')}><Link2 size={16}/>{detail.inputs.length} {detail.inputs.length === 1 ? 'Source' : 'Sources'}</button>
      {detail.lineage.length > 1 && <select aria-label="Version" value={attempt.id} onChange={event => choose(event.target.value)}>
        {detail.lineage.map(row => <option key={row.attemptId} value={row.attemptId}>Result {row.number}</option>)}
      </select>}
    </div>
    {detail.correction && <details><summary>Revision Instructions</summary><p>{detail.correction}</p>
      {detail.attempt.connected?.baseAttemptId && <button onClick={() => choose(detail.attempt.connected!.baseAttemptId!)}>Open Base Result</button>}</details>}
    {panel && <Dialog title={panel === 'revision' ? 'Request Revision' : 'Inputs Used'} close={() => setPanel(null)}>
      {panel === 'revision' ? <><label>Correction For Result {number}<textarea value={correction} onChange={event => changeCorrection(event.target.value)}
        disabled={!writing.current.readable || state.busy} rows={6} maxLength={20000}/></label>
        {draftError && <p className="field-error" role="alert">{draftError}</p>}
        {state.error && <p role="alert">{state.error}</p>}
        <div className="compact-actions"><button onClick={() => setPanel(null)}>Keep Draft</button>
          <button className="primary" disabled={state.busy || !correction.trim() || !!draftError || !!pending} onClick={() => {
            setPanel(null); void state.run({ action: 'revise', input: { ...command(), correction } });
          }}>Request Revision</button></div></> : <><ConnectedInputs inputs={detail.inputs}/><button className="compact-action" onClick={() => setPanel(null)}>Back</button></>}
    </Dialog>}
  </section>;
}
