import { useState, useSyncExternalStore } from 'react';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import { dayInZone } from '../../../packages/domain/tasks';
import { homeTodayState } from './home-today-state';
import { changeWait, linkChoices, matchWait, readWaits, waitScope, waitTiming } from './reply-wait';
import { clock } from './today-focus';
import { usePlanningClock } from './usePlanningClock';
import { laterReply, type Observation, type ReplyLink } from '../../../packages/domain/reply-links';
import type { ReplyLinksController } from './useReplyLinks';
import './reply-wait.css';

const key = 'e3:today-reply-links';
const event = 'e3:today-reply-change';
function subscribe(listener: () => void) {
  window.addEventListener(event, listener);
  return () => window.removeEventListener(event, listener);
}
function read() { try { return sessionStorage.getItem(key); } catch { return null; } }
type Row = Entity<Task>;
export function useReplyWaits(snapshot: Snapshot, today: ReturnType<typeof homeTodayState>) {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const scope = waitScope(snapshot, today);
  const links = readWaits(raw, scope);
  function update(receipt: string, task?: Row) {
    if (raw !== read() || scope !== waitScope(snapshot, homeTodayState(snapshot, Date.now())))
      return 'Today changed. Review this link again.';
    const next = changeWait(links, receipt, task);
    if (!next) return 'This tab cannot add another link. Unlink a task first.';
    try {
      if (next.length) sessionStorage.setItem(key, JSON.stringify({ scope, links: next }));
      else sessionStorage.removeItem(key);
    } catch { return 'This tab could not save the change. Your task and message are unchanged.'; }
    window.dispatchEvent(new Event(event));
  }
  return { links, update };
}

type Shared = { snapshot: Snapshot; shared: ReplyLinksController };

export function LinkedReplyPanel({ snapshot, shared, link, seen, remember }: Shared & {
  link: ReplyLink; seen?: Observation; remember: (receipt: string) => void;
}) {
  const [error, report] = useState('');
  const task = snapshot.tasks.find(t => t.id === link.taskId && t.revision === link.revision);
  if (!task) return null;
  const canConfirm = () => !!seen && seen.at <= Date.now() + 120_000 && laterReply(link, seen);
  async function act(confirm: boolean) {
    if (confirm && !canConfirm()) return;
    const problem = await shared.save(confirm && seen ? { action: 'confirm', id: link.id, observation: seen } :
      { action: 'unlink', id: link.id });
    report(problem);
    if (!problem && confirm && link.ownReceipt) remember(link.ownReceipt);
  }
  return <div className="reply-wait-panel linked-reply" aria-label="Linked follow-up">
    <div><strong dir="auto">{task.value.title}</strong>
      <p role="status">{link.confirmed ? 'You confirmed the outcome. Review the task in Today.' : canConfirm()
        ? 'A later reply arrived. Read it before confirming.' : 'Waiting for a reply. This task stays open.'}</p></div>
    <div className="linked-reply-actions">
      {!link.confirmed && canConfirm() && <button type="button" className="primary"
        disabled={shared.busy} onClick={() => void act(true)}>I Confirm The Outcome</button>}
      <button type="button" disabled={shared.busy} onClick={() => void act(false)}>Unlink Task</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function InboxReplyWait({ snapshot, receipt, shared }: Shared & { receipt: string }) {
  const now = usePlanningClock(), today = homeTodayState(snapshot, now);
  const { links, update } = useReplyWaits(snapshot, today);
  const [opened, setOpened] = useState<number>(), [choice, choose] = useState(''), [error, report] = useState('');
  const open = opened !== undefined;
  const tasks = linkChoices(today);
  const linked = matchWait(links, receipt, tasks);
  const id = (task: Row) => JSON.stringify([task.id, task.revision]);
  const selected = tasks.find(t => id(t) === choice);
  const other = shared.list?.links.find(i => i.taskId === selected?.id);
  const stale = open && opened !== shared.list?.revision;
  async function save(task?: Row) {
    if (!task) { report(update(receipt) ?? ''); return; }
    const problem = await shared.save({ action: 'link', receipt, taskId: task.id, revision: task.revision,
      ...(other ? { replace: other.id } : {}) }, opened);
    report(problem);
    if (!problem) {
      if (links.some(item => item.receipt === receipt)) update(receipt);
      setOpened(undefined); choose('');
    }
  }
  if (!tasks.length) return null;
  const timing = selected && waitTiming(selected.value, today, now);
  return <div className="reply-wait-panel">
    {shared.warning ? <p role="alert">{shared.warning} <button type="button" onClick={() => void shared.refresh()}>Retry</button></p> :
      !open ? <>{linked && <p>This tab follows <strong dir="auto">{linked.value.title}</strong>. Choose a task to sync the link.</p>}
        <button type="button" disabled={!shared.list || shared.busy} onClick={() => {
          setOpened(shared.list?.revision); choose(linked ? id(linked) : ''); report('');
        }}>Link To Task</button>
        {linked && <button type="button" onClick={() => void save()}>Unlink In This Tab</button>}</> :
      <div className="reply-wait-pick">
        <label>Task In Today
          <select autoFocus value={selected ? choice : ''} onChange={e => {choose(e.target.value);report('');}}>
            <option value="">Choose a task</option>
            {tasks.map((t,index) => <option key={t.id} value={id(t)}>{index + 1}. {t.value.title}</option>)}
          </select>
        </label>
        {selected && <strong className={selected.value.title.length <= 26 ? 'reply-short-title' : undefined} dir="auto">{selected.value.title}</strong>}
        <p>This link follows you across devices until the task changes. Your task stays open.</p>
        {timing && <p>{timing.hold ? timing.checkAt !== undefined && dayInZone(today.timezone, timing.checkAt) === today.date ?
          'Check again by ' + clock(timing.checkAt, today.timezone) + '.' :
          'Move on while you wait. A near deadline brings the task back.' : 'Check the deadline. This task stays in your queue.'}</p>}
        {other && <p>This replaces the earlier reply link for this task.</p>}
        {stale && <p role="alert">Follow-ups changed. Cancel and reopen to check the latest links.</p>}
        <div><button type="button" disabled={!selected || stale || shared.busy} onClick={() => selected && void save(selected)}>{other ? 'Replace Link' : timing?.hold ? 'Link And Wait' : 'Link Reply'}</button>
          <button type="button" disabled={shared.busy} onClick={() => {setOpened(undefined);choose('');report('');}}>Cancel</button></div>
      </div>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
