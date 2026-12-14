import { useId, useState } from 'react';
import type { ConnectedResultDetail } from '../../../packages/domain/connected-work';
import type { Snapshot } from '../../../packages/domain/contracts';
import type { WorkSourceInspection } from '../../../packages/domain/work-sources';
import { MessageSquare } from './icons';
import { reviewHeading } from './connected-result-draft';

/** When the writer included the exact assignment title, the original first line
 * doubles as the heading. Keep every character in the selectable document. */
export function ResultDocument({ text, title }: { text: string | null; title?: string }) {
  if (!text || !title || text.split(/\r?\n/, 1)[0] !== title) return <pre>{text}</pre>;
  return <pre><span className="connected-first-line" role="heading" aria-level={1}>{title}</span>{text.slice(title.length)}</pre>;
}

export function ConnectedReviewPanel({ detail, snapshot, busy, acknowledged, acknowledge, start, check }: {
  detail: ConnectedResultDetail; snapshot: Snapshot; busy: boolean; acknowledged: ReadonlySet<string>;
  acknowledge: (id: string, checked: boolean) => void; start: (id: string, revision: number) => void; check: () => void;
}) {
  const { review } = detail;
  const findingId = useId();
  const eligible = (snapshot.records?.agent ?? []).filter(agent => !agent.value.archived && agent.id !== detail.attempt.agentId);
  const [choice, setChoice] = useState('');
  const selected = eligible.find(agent => agent.id === (choice || (eligible.length === 1 ? eligible[0].id : '')));
  return <section className="connected-review-notes" aria-label="Review Findings">
    <div className="connected-verdict">
      <h2><MessageSquare size={18}/><span role="status">{reviewHeading(review)}</span></h2>
      {review.available && review.attempt && <span className="metadata">{review.attempt.agentName}</span>}
    </div>
    {!review.available && <p>The reviewer no longer has access to the captured inputs.</p>}
    {review.available && (review.report ? <>
      <p>{review.report.summary}</p>
      {review.report.findings.map((finding, index) => <div key={finding.id} className="connected-finding">
        {finding.severity === 'blocking' && <strong>Blocking Finding</strong>}<p id={findingId + index}>{finding.detail}</p>
        {finding.severity === 'advisory' && <label><input type="checkbox" aria-describedby={findingId + index} checked={!!detail.acceptance || acknowledged.has(finding.id)}
          disabled={busy || !!detail.acceptance} onChange={event => acknowledge(finding.id, event.target.checked)}/> Acknowledge Suggestion</label>}
      </div>)}
    </> : <>
      {review.state === 'unknown' && <button className="compact-action primary" disabled={busy} onClick={check}>Check Review Status</button>}
      {['needed', 'failed', 'invalid'].includes(review.state) && (eligible.length ? <>
        <label>Reviewer<select value={selected?.id ?? ''} onChange={event => setChoice(event.target.value)}>
          <option value="">Choose A Reviewer</option>{eligible.map(row => <option key={row.id} value={row.id}>{row.value.name}</option>)}
        </select></label>
        <button type="button" className="compact-action primary" disabled={busy || !selected || !detail.available}
          onClick={() => selected && start(selected.id, selected.revision)}>Request Review</button>
      </> : <p className="metadata">Add an independent reviewer in Agents → Team to review this result.</p>)}
    </>)}
  </section>;
}

export function ConnectedInputs({ inputs }: { inputs: WorkSourceInspection[] }) {
  return <section className="connected-inputs" aria-label="Captured Inputs">
    <h3>Inputs Used <span className="metadata">{inputs.length}</span></h3>
    {inputs.map((source, index) => <details key={source.reference.kind + ':' + source.reference.id}>
      <summary>{source.accessible && source.material ? source.material.title : 'Unavailable Source'} <span className="metadata">· Version {source.reference.revision}</span></summary>
      {source.accessible && source.material ? <>
        <p className="metadata">Input {index + 1} · {source.material.representation === 'reference-only' ? 'Reference Details Only' : source.material.representation === 'result-text' ? 'Saved Result' : 'Saved Text'}</p>
        {source.material.text && <pre>{source.material.text}</pre>}
        {source.material.url && <p className="metadata">{source.material.url}</p>}
        {source.material.omissions.map(text => <p className="metadata" key={text}>{text}</p>)}
      </> : <p>This captured source is no longer accessible.</p>}
    </details>)}
  </section>;
}
