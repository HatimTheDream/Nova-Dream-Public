import { useEffect, useId, useRef, useState } from 'react';
import type { Snapshot, Task, Entity } from '../../../packages/domain/contracts';
import type { CalendarState } from '../../../packages/domain/calendar';
import { replyListSchema } from '../../../packages/domain/reply-links';
import { request } from './api';
import type { HomeTaskActions } from './HomeToday';
import { taskEstimate, type homeTodayState } from './home-today-state';
import { CalendarDays, ChevronDown, Clock3, ArrowRight } from './icons';
import { clock, type chooseFocus } from './today-focus';
import { readDay, reviewTime, suggestTimes, type Suggestion } from './day-brief';
import './day-brief.css';

type Props = {
  snapshot: Snapshot; now: number; day: ReturnType<typeof readDay>; today: ReturnType<typeof homeTodayState>;
  focus: ReturnType<typeof chooseFocus>; decisions: number; waiting: number; excluded: Set<string>;
  actions?: HomeTaskActions; linkedRevision?: number; urgent: boolean;
  editTask: (task: Entity<Task>) => void; openCalendar(): void;
  recheck(signal: AbortSignal): Promise<{state: CalendarState; publish(): boolean}>;
};

export function DayBrief(props: Props) {
  const { day, today, focus, now, waiting, decisions, urgent, excluded, editTask } = props;
  const { timezone } = today, title = useId();
  const [open, expand] = useState(false);
  const [hours, zoom] = useState<2 | 4>(2);
  const [message, report] = useState('');
  const [busy, saving] = useState(false);
  const [choice, pick] = useState<Suggestion>();
  const latest = useRef(props);
  latest.current = props;
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  const { blocks, suggestions, missing, unscheduled, limit } = suggestTimes(day, today, focus, now, hours, excluded);
  const done = [...today.planned, ...today.routines].filter(i => i.value.status === 'done').length;
  const summary = [decisions && `${decisions} to review`, today.overdue.length && `${today.overdue.length} overdue`,
    focus.options.length && `${focus.options.length} ready`, waiting && `${waiting} waiting`,
    done && `${done} done`].filter(Boolean);
  const load = taskEstimate(today.planned);
  const duration = [Math.floor(load.minutes/60) && Math.floor(load.minutes/60) + 'h',
    load.minutes % 60 && load.minutes % 60 + 'm'].filter(Boolean).join(' ');
  const same = (i: Suggestion) => choice && choice.task.id === i.task.id && choice.task.revision === i.task.revision &&
    choice.start === i.start && choice.end === i.end && choice.scope === i.scope;
  const held = urgent ? 'Review the expiring request first. Time suggestions will return after that.' : day.hold;
  const scopeChanged = 'Your day changed. Review the latest suggestions.';
  const canApply = !!props.actions && props.linkedRevision !== undefined;
  const clear = () => { report(''); pick(undefined); };
  const apply = async (selected: Suggestion) => {
    if (!same(selected) || active.current || busy || !canApply || held || document.hidden) return;
    const controller = new AbortController();
    active.current = controller;
    saving(true);
    const { snapshot: { epoch, deviceId } } = props;
    try {
      const [reading, raw] = await Promise.all([
        props.recheck(controller.signal),
        request<unknown>('mail/reply-links', undefined, controller.signal)
      ]);
      if (controller.signal.aborted || document.hidden) return;
      const fresh = latest.current;
      const links = replyListSchema.parse(raw);
      if (fresh.snapshot.epoch !== epoch || fresh.snapshot.deviceId !== deviceId || fresh.urgent ||
          links.epoch !== epoch || links.deviceId !== deviceId || fresh.linkedRevision !== props.linkedRevision ||
          links.revision !== props.linkedRevision || [...links.links, ...links.unavailable].some(i => i.taskId === selected.task.id))
        throw Error(scopeChanged);
      const at = Date.now();
      reviewTime(selected, fresh.day, fresh.today, fresh.focus, at, fresh.excluded);
      if (!reading.publish()) throw Error(scopeChanged);
      const change = reviewTime(selected, readDay(reading.state, fresh.snapshot, fresh.today, at), fresh.today,
        fresh.focus, at, fresh.excluded);
      const draft = localStorage.getItem(`e3:task-editor:${deviceId}:${selected.task.id}`);
      if (draft !== null && draft !== 'null') throw Error('Open this task to review the draft already on this device.');
      if (!fresh.actions || fresh.actions.busy || fresh.actions.state.queue.length)
        throw Error('Review the pending task changes before setting a time.');
      const saved = await fresh.actions.run([change], 'Planned time updated');
      if (!controller.signal.aborted) report(saved ? `Planned for ${clock(selected.start, timezone)}. Your deadline is unchanged.` :
        'Check task changes before trying again.');
    } catch (failure) {
      if (!controller.signal.aborted) report(failure instanceof Error && failure.name === 'Error' ?
        failure.message : 'Couldn’t recheck your schedule and follow-ups. Review the latest plan.');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) { saving(false); pick(undefined); }
    }
  };
  const schedule = [...blocks.map(b => ({ ...b, proposal: undefined })),
    ...suggestions.map(s => ({ ...s, key: s.task.id, title: s.task.value.title, tentative: false, proposal: s }))]
    .sort((a,b) => a.start - b.start);
  return <div className="day-brief">
    <button type="button" className="brief-toggle" disabled={busy} aria-expanded={open} aria-controls={title}
      onClick={() => { expand(!open); clear(); }}>
      <Clock3 size={18}/><span className="brief-summary">
        {summary.length ? summary.map(i => <span key={i}>{i}</span>) : 'Today’s schedule'}
        {!!duration && <span className="brief-load">{duration}{load.missing ? '+' : ''} planned</span>}
      </span>
      <strong>{open ? 'Hide Plan' : 'See My Plan'}</strong><ChevronDown size={16}/>
    </button>
    <div className="brief-sheet" id={title} hidden={!open}>
      <div className="brief-header">
        <h2>Until {clock(limit, timezone)}</h2>
        <div role="group" aria-label="Planning window">
          {([2, 4] as const).map(h => <button key={h} type="button" aria-pressed={hours === h} disabled={busy}
            onClick={() => { zoom(h); clear(); }}>Next {h}h</button>)}
        </div>
      </div>
      {held ? <p>{held} {!urgent && <button type="button" onClick={props.openCalendar}>Open Calendar</button>}</p> : <>
        <p className="brief-intro">{timezone.replaceAll('_', ' ')} · 5 min on either side of commitments</p>
        {!schedule.length && <p>No timed commitments or tasks that fit here.</p>}
        <ol className="brief-list" aria-label="Suggested sequence">
          {schedule.map(item => {
            const s = item.proposal, selected = !!s && same(s);
            const collision = !s && blocks.some(b => b.key !== item.key && b.start < item.end && b.end > item.start);
            const label = s ? 'Suggested' : collision ? 'Overlap' : item.tentative ? 'Tentative' : item.task ? 'Planned' : 'Calendar';
            return <li key={item.key} data-kind={s ? 'suggestion' : collision ? 'collision' : 'fixed'}>
              <button type="button" disabled={busy} className="brief-slot" aria-expanded={s && canApply ? !!selected : undefined}
                onClick={() => {
                  clear();
                  if (s && canApply) pick(selected ? undefined : s);
                  else if (item.task) editTask(item.task);
                  else props.openCalendar();
                }}>
                <span>{clock(item.start, timezone)}<small>{clock(item.end, timezone)}</small></span>
                <span>{s ? <Clock3 size={17}/> : <CalendarDays size={17}/>}</span>
                <span><small>{label}</small><b dir="auto">{item.title || 'Event'}</b></span>
                {s && canApply ? <ChevronDown size={16}/> : <ArrowRight size={16}/>}
              </button>
              {selected && s && canApply && <div className="brief-review">
                <p>Set the task’s planned time to {clock(s.start, timezone)} today? This changes only the task time. Calendar availability can change.</p>
                <div><button type="button" className="focus-start" disabled={busy}
                  onClick={() => void apply(s)}>{busy ? 'Rechecking…' : 'Set Planned Time'}</button>
                  <button type="button" disabled={busy} onClick={() => editTask(s.task)}>Edit Task</button>
                  <button type="button" disabled={busy} onClick={clear}>Cancel</button></div>
              </div>}
            </li>;
          })}
        </ol>
        {!!(missing.length || unscheduled.length) && <details className="brief-remainder">
          <summary>{[missing.length && `${missing.length} without estimates`, unscheduled.length && `${unscheduled.length} outside this plan`].filter(Boolean).join(' · ')}</summary>
          {[...unscheduled, ...missing].map(({ task }) => <button key={task.id} type="button" onClick={() => editTask(task)}>
            <span dir="auto">{task.value.title}</span><small>{task.value.estimateMinutes ? task.value.estimateMinutes + ' min' : 'Add Estimate'}</small>
          </button>)}
        </details>}
      </>}
      <div role="status">{message || (choice && !busy && (!!held || !canApply || !suggestions.some(same)) ? scopeChanged : '')}</div>
    </div>
  </div>;
}
