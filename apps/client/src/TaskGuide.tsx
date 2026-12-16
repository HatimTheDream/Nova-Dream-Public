import { useRef, useState } from 'react';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import { ArrowRight, Check, CheckSquare2, Clock3, List } from './icons';
import { appendPlan, draftSteps, freshOutline, guidance, projectGuide, starterPlans, suggestOutline } from './task-guide';
import { clearsLastPrerequisite, nextPiece } from './step-plan';
import { usePlanningClock } from './usePlanningClock';
import './task-guide.css';

type Item = Entity<Task>;
type GuideProps = { planning: boolean; plan(value: boolean): void; taskId?: string; editSteps?(): void; value: Task; snapshot: Snapshot; change(patch: Partial<Task>): void; open?: (task: Item) => void };

function Meter({ done, total, name }: { done: number; total: number; name: string }) {
  return <div className="guide-meter">
    <strong>{done} of {total} {name}</strong>
    <progress max={total} value={done} aria-label={name + ' completed'}/>
  </div>;
}
export function PlanPreview({ value, change, close, capture = false }: Pick<GuideProps,'value' | 'change'> & { close(): void; capture?: boolean }) {
  const [choice, pick] = useState(() => suggestOutline(value));
  const [stamp, include] = useState(false);
  const [skipped, skip] = useState<string[]>([]);
  const [estimate, allow] = useState(false);
  const plan = starterPlans.find(p => p.title === choice);
  const options = freshOutline(value,choice);
  const chosen = options.filter(s => !skipped.includes(s.text));
  const minutes = chosen.reduce((n, s) => n + (s.minutes ?? 0), 0);
  const count = chosen.length, limit = 500 - (value.checklist?.length ?? 0);
  const canEstimate = count && minutes <= 1440 && !value.estimateMinutes && !value.checklist?.some(s => !s.done) && chosen.every(s => !!s.minutes);
  return <div className="guide-preview">
    <label>Build From<select autoFocus value={choice} onChange={e => { pick(e.target.value); skip([]); allow(false); include(false); }}>
      <option value="">Choose A Starting Point</option>
      {!capture && <option value="notes">Lines In My Notes</option>}
      {starterPlans.map(s => <option key={s.title}>{s.title}</option>)}
    </select></label>
    {choice === 'notes' && <p>Each line up to 300 characters can become a step. Your notes stay as written. Completed boxes and duplicate steps are left out.</p>}
    {choice && !options.length && <p>No new steps here. Add lines to Notes or choose another starting point.</p>}
    {plan && !!options.length && <p>{choice === suggestOutline(value) && 'Suggested from your title. '}{capture ? 'Choose the steps to include in this task.' : 'Choose what fits. You can edit the steps before saving.'}</p>}
    {options.length > 0 && <div className="guide-items">{options.map(s =>
      <label key={s.text}><input type="checkbox" checked={!skipped.includes(s.text)}
        onChange={e => skip(e.target.checked ? skipped.filter(i => i !== s.text) : [...skipped, s.text])}/>
        <span>{s.text}</span>{plan && <small>{s.minutes} min</small>}</label>)}</div>}
    {plan && !!count && <label className="guide-duration"><input type="checkbox" checked={stamp}
      onChange={e => include(e.target.checked)}/>Include rough minutes on each step</label>}
    {!!canEstimate && <label><input type="checkbox" checked={estimate} onChange={e => allow(e.target.checked)}/>Use {minutes} min as the task estimate</label>}
    {count > limit && <p role="alert">Choose up to {limit} more steps.</p>}
    <div className="guide-controls"><button type="button" className="primary" disabled={!count || count > limit}
      onClick={() => { change(appendPlan(value, draftSteps(chosen, !!plan && stamp), estimate && !!canEstimate)); if (!capture) close(); }}>
      {capture ? 'Add Task With ' : 'Add '}{count || ''} {count === 1 ? 'Step' : 'Steps'}</button>
      <button type="button" onClick={close}>Cancel</button></div>
  </div>;
}

export function TaskGuide({ taskId, planning, plan, value, snapshot, change, open, editSteps }: GuideProps) {
  const opener = useRef<HTMLButtonElement>(null);
  const restoreFocus = () => {
    plan(false);
    requestAnimationFrame(() => opener.current?.focus());
  };
  const g = guidance(value, snapshot.tasks);
  if (!value.title.trim() || g.closed) return null;
  const step = g.step;
  const timing = nextPiece(value);
  const next = clearsLastPrerequisite(taskId, snapshot.tasks);
  const last = g.done + 1 === g.total;
  return <section className="task-guide" aria-label="Task guide">
    {!!g.total && <Meter name="steps" done={g.done} total={g.total}/>}
    {g.waiting && <div className="guide-next"><Clock3 size={19}/><div><strong>On Hold</strong><p>{value.waitReason?.trim() || 'Update the status when you’re ready to continue.'}</p></div></div>}
    {!!g.blocked.length && <div className="guide-blockers"><strong>Finish First</strong>
      {g.blocked.map((task,i) => task && open ? <button key={task.id} type="button" onClick={() => open(task)}>
        <span dir="auto">{task.value.title}</span><ArrowRight size={16}/></button>
        : <p key={i}>{task?.value.title ?? 'Unavailable prerequisite · review the linked tasks below.'}</p>)}</div>}
    {g.ready && step && <div className="guide-next"><CheckSquare2 size={20}/><div>
      <strong>Next Step</strong><p dir="auto">{step.text || 'Name this step in Subtasks.'}</p>
      {timing.left && timing.left !== timing.minutes && <small>{timing.left} min across the remaining steps</small>}
      {last && <small>Finishing this step also completes the task when you save.</small>}
    </div></div>}
    <div className="guide-controls">
      {g.ready && step && <button type="button" disabled={!step.text.trim()} onClick={() => change({
        checklist: value.checklist!.map(s => s.id === step.id ? { ...s, done: true } : s),
      })}><Check size={17}/>{last ? 'Finish Task' : 'Finish Step'}</button>}
      {!planning && <button type="button" ref={opener} onClick={() => plan(true)}><List size={17}/>{g.total ? 'Add Steps' : 'Break It Down'}</button>}
      {!!g.total && editSteps && !planning && <button type="button" onClick={editSteps}>Edit Steps</button>}
      {!!value.estimateMinutes && <span><Clock3 size={16}/>{value.estimateMinutes} min planned</span>}
    </div>
    {planning && <PlanPreview value={value} change={change} close={restoreFocus}/>}
    {!planning && next.length > 0 && <details className="guide-after">
      <summary>{next.length === 1 ? 'Unblocks 1 Task' : `Unblocks ${next.length} Tasks`}</summary>
      <p>Finishing this task clears the last prerequisite. Planned dates stay the same.</p>
      <div className="guide-blockers">{next.map(task => <button key={task.id} disabled={!open} type="button" onClick={() => open?.(task)}>
        <span dir="auto">{task.value.title}</span><ArrowRight size={16}/></button>)}</div>
    </details>}
  </section>;
}

export function ProjectGuide({ snapshot, projectId, open, add }: { snapshot: Snapshot; projectId: string; open?: (task: Item) => void; add?: (id: string) => void }) {
  const now = usePlanningClock();
  const g = projectGuide(snapshot,projectId,now);
  const create = add && <button type="button" onClick={() => add(projectId)}>Add Project Task</button>;
  if (!g.total) return create || null;
  return <section className="task-guide project-guide" aria-label="Project progress">
    <Meter done={g.done} total={g.total} name="tasks"/>
    {g.remaining.length > 0 && <p>{[g.minutes ? `${g.minutes} min estimated` : '', g.missing ? `${g.missing} without ${g.missing === 1 ? 'an estimate' : 'estimates'}` : '',
      g.waiting.length ? `${g.waiting.length} on hold` : ''].filter(Boolean).join(' · ')}</p>}
    {g.first ? <><div className="guide-next"><CheckSquare2 size={20}/><div>
      <strong>Next · {g.first.task.value.title}</strong>
      <p>{g.first.step?.text ?? g.first.reason}</p></div></div>
    </>
      : <p>{g.remaining.length ? 'Remaining tasks are scheduled for later or on hold.' : 'All tasks complete.'}</p>}
    {(create || (g.first && open)) && <div className="guide-controls">
      {g.first && open && <button type="button" onClick={() => open(g.first.task)}>
        {g.first.resume ? 'Resume Task' : 'Open Task'} <ArrowRight size={17}/></button>}
      {create}
    </div>}
    {!!g.remaining.length && <details><summary>Open Tasks ({g.remaining.length})</summary>
      <div className="guide-blockers">{g.remaining.map(t => {
        const info = guidance(t.value, snapshot.tasks);
        const hint = info.blocked.length ? 'Needs ' + (info.blocked[0]?.value.title ?? 'a prerequisite')
          : info.waiting ? t.value.waitReason || 'On hold' : [t.value.planned, t.value.plannedTime, t.value.estimateMinutes ? t.value.estimateMinutes + ' min' : ''].filter(Boolean).join(' · ');
        return <button key={t.id} type="button" disabled={!open} onClick={() => open?.(t)}>
          <span dir="auto">{t.value.title}{hint && <small>{hint}</small>}</span><ArrowRight size={16}/></button>;
      })}</div></details>}
  </section>;
}
