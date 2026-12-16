import { useEffect, useState } from 'react';
import { request } from './api';
import { retainedWindowId } from './useWorkspace';
import { savedChatResult } from './saved-chat-result';
import './conversation-cleanup.css';

type Props = { epoch: string; deviceId: string; active: boolean };
type Result = Awaited<ReturnType<typeof savedChatResult>>;

export function SavedChatRequests(props: Props) {
  return <div className="conversation-cleanup-panel">
    <p>These are past requests from this window. Checking a result won’t repeat the action.</p>
    {[false, true].map(permanent => <Receipt key={props.epoch + ':' + props.deviceId + ':' + permanent} {...props} permanent={permanent}/>)}
  </div>;
}

function Receipt({ epoch, deviceId, active, permanent }: Props & { permanent: boolean }) {
  const [result, set] = useState<Result | 'loading' | 'failed'>('loading');
  const [attempt, check] = useState(0);
  const [limit, show] = useState(30);
  useEffect(() => {
    if (!active) return;
    let current = true;
    set('loading');
    savedChatResult({ epoch, deviceId, windowId: retainedWindowId }, permanent,
      key => localStorage.getItem(key), path => request(path)).then(
      batch => { if (current) set(batch); },
      () => { if (current) set('failed'); });
    return () => { current = false; };
  }, [active, epoch, deviceId, permanent, attempt]);
  if (!active || !result) return null;
  if (result === 'loading') return <p role="status">Checking…</p>;
  return <section>
    <h3>{permanent ? 'Past Removal' : 'Past Chat Move'}</h3>
    {result === 'failed' ? <p role="alert">The result couldn’t be verified. The original request is still saved.</p> : <>
      <p role="status">{result.status}</p>
      <ul className="cleanup-conversation-list">{result.rows.slice(0, limit).map(target =>
        <li key={target.id}><strong dir="auto">{target.title}</strong><span>{target.state}</span></li>)}</ul>
      {result.rows.length > limit && <button onClick={() => show(limit + 30)}>Show More</button>}
    </>}
    <button onClick={() => check(n => n + 1)}>Check Original Result</button>
  </section>;
}
