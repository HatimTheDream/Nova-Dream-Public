import { useRef, useEffect, useState } from 'react';
import type { Draft, Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import type { AssistantOperation } from '../../../packages/domain/assistant';
import { readLocal, saveLocal } from './api';
import { CheckSquare2, List, Sparkles, X } from './icons';
import { captureTask, resolveTask, taskDraftIssue, taskQuestion, taskReplyKey, type TaskChatSource, type TaskQuestion, type TaskInsertion, type TaskReceipt, matchesTaskReceipt } from './task-chat';
import './task-prompt.css';

export type TaskChatProps = {
  taskSource?: TaskChatSource;
  taskInsertion?: TaskInsertion;
  setTaskInsertion?: (value?: TaskInsertion) => void;
  taskLinkError?: (error: string) => void;
  claimTask?: (source: TaskChatSource) => boolean;
  clearTaskSource?: (source: TaskChatSource) => void;
  openSourceTask?: (task: Entity<Task>) => boolean;
};

type Props = {
  snapshot: Snapshot;
  source: TaskChatSource;
  insertion?: TaskInsertion;
  draft: Draft;
  unavailable: boolean;
  change: (next: string, question?: string) => void;
  open: (task: Entity<Task>) => boolean;
  close: () => void;
};

export function TaskPrompt({ snapshot, source, insertion, draft, unavailable, open, close, change }: Props) {
  const [notes, setNotes] = useState(false);
  const [error, setError] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  const task = resolveTask(snapshot, source);
  const issue = !task ? 'The saved task or its project changed. Choose the task again for the latest version.'
    : taskDraftIssue(draft, source) || (unavailable ? 'Finish the current activity or resolve the draft before adding a prompt.' : '');
  const undoable = insertion && insertion.after === draft.text;
  const add = (question: TaskQuestion) => {
    if (!task || issue) return;
    const prompt = taskQuestion(task.value, question, notes);
    if (draft.text.includes(prompt)) { setError('This prompt is already in your draft.'); return; }
    const after = draft.text + (draft.text ? '\n\n' : '') + prompt;
    try {
      change(after, prompt);
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'The draft changed. Review it before adding a prompt.'); }
  };
  const undo = () => {
    if (!insertion || !undoable || unavailable) return;
    try {
      change(insertion.before);
      setError('');
    } catch { setError('The draft changed. Review your writing before undoing.'); }
  };
  return <section className="task-prompt" aria-labelledby="task-prompt-title">
    <div className="task-prompt-heading">
      {task ? <button className="text-button" onClick={() => open(task)}><CheckSquare2 size={17}/>Open task</button> : <span>Saved task</span>}
      <button className="icon-button" aria-label="Dismiss task suggestion" onClick={close}><X size={17}/></button>
    </div>
    <h2 ref={title} tabIndex={-1} id="task-prompt-title" dir="auto">{task?.value.title ?? 'Task unavailable'}</h2>
    {undoable ? <div className="task-prompt-result"><span role="status">Added to your draft</span>
      <button className="text-button" disabled={unavailable} onClick={undo}>Undo</button>
    </div> : issue ? <p role="status">{issue}</p> : <>
      <p>{draft.text ? 'Add a prompt to your draft.' : 'Choose a prompt to draft.'}</p>
      {task?.value.notes.trim() && <label><input type="checkbox" checked={notes} onChange={event => setNotes(event.target.checked)}/>Include saved notes</label>}
      <div className="task-prompt-actions">
        <button className="primary" onClick={() => add('start')}><Sparkles size={17}/>First step</button>
        <button onClick={() => add('plan')}><List size={17}/>Make a plan</button>
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

// Store only a local source reference after an acknowledged submission. Never
// attach the task text to a different conversation or re-read its notes here.
export function TaskReturn({ snapshot, conversationId, operations, open }: {
  snapshot: Snapshot; conversationId: string; operations: AssistantOperation[]; open: (task: Entity<Task>) => boolean;
}) {
  const key = taskReplyKey(snapshot.epoch, snapshot.deviceId, conversationId);
  const [link, setLink] = useState(() => readLocal<TaskReceipt>(key));
  const source = link?.source;
  const current = source && source.deviceId === snapshot.deviceId && source.epoch === snapshot.epoch;
  const observed = current && link && !link.confirmed && operations.some(op => matchesTaskReceipt(link, conversationId, op));
  useEffect(() => {
    if (!observed || !link) return;
    const confirmed = { ...link, confirmed: true as const };
    if (readLocal<TaskReceipt>(key)?.requestId === link.requestId) saveLocal(key, confirmed);
    setLink(confirmed);
  }, [observed, key, link]);
  if (!source || !current || !link?.confirmed && !observed) return null;
  const task = snapshot.tasks.find(item => item.id === source.id);
  if (!task || !captureTask(snapshot, task) || (task.value.projectId ?? null) !== source.projectId) return null;
  return <button className="text-button task-return" onClick={() => open(task)} title={task.value.title}>
    <CheckSquare2 size={16}/>{task.revision === source.revision ? 'Open task' : 'Updated task'}
  </button>;
}
