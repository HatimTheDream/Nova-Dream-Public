import { useEffect, useRef, useState } from 'react';
import {
  commandSchema,
  taskSchema,
  type Entity,
  type Snapshot,
  type Task,
} from '../../../packages/domain/contracts';
import { routineSchema, statusNames } from '../../../packages/domain/tasks';
import { taskBlockers, taskDateLabel, taskSearch } from '../../../packages/domain/task-presentation';
import { taskProgressLabel } from './task-list-view';
import { taskWorkOrigin } from '../../../packages/domain/task-work';
import { Bot, CalendarDays, CheckSquare2, Clock3, List, Plus, RefreshCw, Search, X } from './icons';
import { Dialog } from './ui';
import { TaskOccurrenceDetails } from './TaskOccurrenceDetails';
import { PlanPreview } from './TaskGuide';
import { TodayFocus, type TodayRoutes } from './TodayFocus';
import { usePlanningClock } from './usePlanningClock';
import { retainedWindowId } from './useWorkspace';
import { mayLeaveHomeDraft, registerHomeDraftNavigation } from './home-draft-navigation';
import type { useTaskActions } from './useTaskActions';
import {
  homePlanChanges,
  homeQuickTask,
  homeTodayState,
  newHomePlan,
  readHomePlan,
  readHomeQuick,
  taskEstimate,
  type HomePlan,
  type HomeQuick,
} from './home-today-state';
import './home-today.css';

export type HomeTaskActions = ReturnType<typeof useTaskActions>;

function Daybreak() {
  return <svg className="home-daybreak" viewBox="0 0 160 90" aria-hidden="true" focusable="false">
    <g stroke="var(--action-edge)" strokeWidth="3" strokeLinecap="round" fill="none">
      <path d="M80 9v8m-26 2 6 6m-17 17 8 1m55-24-6 6m17 17-8 1"/>
    </g>
    <circle cx="80" cy="48" r="23" fill="var(--gold)"/>
    <path fill="var(--soft-sky)" d="M2 64q38-39 79-14t77 7v11q-62 20-156-4"/>
    <path fill="color-mix(in srgb,var(--sky) 65%,var(--soft-sky))" d="M35 69q88-54 122-9-33 22-122 9"/>
    <path fill="var(--green)" d="M8 67q35-26 88 3 22 8 49-2-50 29-137-1"/>
    <path fill="var(--soft-gold)" d="M61 81q48-5 12-11t22-15q-36 10-10 13t-2 15z"/>
    <path stroke="var(--text)" strokeWidth="2.5" strokeLinecap="round" d="M118 50V21"/>
    <path fill="var(--brand-red)" d="M119 21q7-4 14-1l9 2-4 6 4 6-10-2q-6-2-13 1z"/>
  </svg>;
}
function focusVisible(control: HTMLElement | null) {
  if (control && !control.closest('[hidden]')) control.focus();
}
function raw(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}
function persist(key: string, expected: string | null | undefined, value: unknown) {
  const encoded = JSON.stringify(value),
    current = localStorage.getItem(key);
  // A previous write may have succeeded even when its verification read failed.
  if (current === encoded) return encoded;
  if (expected === undefined) throw Error('Browser storage is unavailable. Keep this window open.');
  if (current !== expected)
    throw Error('Draft changed in another view. Review both versions before replacing either.');
  localStorage.setItem(key, encoded);
  if (localStorage.getItem(key) !== encoded)
    throw Error('The retained draft could not be verified. Keep this window open.');
  return encoded;
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function retainedOwner(key: string) {
  const value = raw(key);
  if (value === undefined)
    throw Error(
      'Retained task writing could not be checked. Your capture and original drafts are preserved; retry when browser storage is readable.'
    );
  if (value === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === null) return undefined;
    if (object(parsed)) return parsed;
  } catch {
    /* Preserve malformed original bytes. */
  }
  throw Error(
    'Retained task writing needs review. Your capture and original drafts are preserved; no task was added.'
  );
}
function taskEditorOwner(value: Record<string, unknown>, taskId: string) {
  if (
    typeof value.epoch !== 'string' ||
    !value.epoch ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 0 ||
    !object(value.value)
  )
    return false;
  // Empty titles and unfinished date text still belong to the original editor.
  const draft = value.value;
  if (
    !['title', 'planned', 'due'].every((key) => typeof draft[key] === 'string') ||
    !taskSchema.safeParse({ ...draft, title: 'Retained task', planned: '', due: '' }).success
  )
    return false;
  if (value.pending !== undefined) {
    const parsed = commandSchema.safeParse(value.pending);
    if (
      !parsed.success ||
      parsed.data.kind !== 'task' ||
      parsed.data.entityId !== taskId ||
      parsed.data.epoch !== value.epoch ||
      parsed.data.expectedRevision !== value.revision
    )
      return false;
  }
  if (value.confirmation !== undefined) {
    const confirmation = value.confirmation;
    if (
      !object(confirmation) ||
      typeof confirmation.requestId !== 'string' ||
      !object(confirmation.task) ||
      confirmation.task.id !== taskId ||
      !Number.isSafeInteger(confirmation.task.revision) ||
      !taskSchema.safeParse(confirmation.task.value).success
    )
      return false;
  }
  return true;
}
function newRoutineOwner(value: Record<string, unknown>) {
  if (
    typeof value.id !== 'string' ||
    !value.id.startsWith('routine:') ||
    value.revision !== 0 ||
    typeof value.deviceId !== 'string' ||
    typeof value.updatedAt !== 'string' ||
    !object(value.value) ||
    typeof value.value.title !== 'string' ||
    !routineSchema.safeParse({ ...value.value, title: 'Retained routine' }).success
  )
    return false;
  return (
    value.quickSource === undefined ||
    (object(value.quickSource) &&
      typeof value.quickSource.id === 'string' &&
      typeof value.quickSource.title === 'string')
  );
}
export function HomeToday({
  snapshot,
  actions,
  editTask,
  openTasks,
  routes,
}: {
  routes?: TodayRoutes;
  snapshot: Snapshot;
  actions?: HomeTaskActions;
  editTask: (task: Entity<Task>) => void;
  openTasks: () => void;
}) {
  const now = usePlanningClock(),
    today = homeTodayState(snapshot, now);
  const scope = `${snapshot.epoch}:${snapshot.deviceId}:${retainedWindowId}`,
    quickKey = `e3:quick-task:${snapshot.epoch}:${snapshot.deviceId}`,
    planKey = `e3:home-today-plan:${scope}`;
  const readQuick = () => {
    const original = raw(quickKey);
    return {
      scope,
      raw: original,
      value:
        original && original !== 'null'
          ? readHomeQuick(original)
          : { id: 'task:' + crypto.randomUUID(), title: '' },
    };
  };
  const readPlan = () => {
    const original = raw(planKey);
    return {
      scope,
      raw: original,
      value: original && original !== 'null' ? readHomePlan(original) : newHomePlan(snapshot, Date.now()),
    };
  };
  const [quick, setQuick] = useState(readQuick),
    [plan, setPlan] = useState(readPlan);
  const [preview, setPreview] = useState<{ key: string; date: string; timezone: string }>();
  const activePreview = useRef<typeof preview>(undefined);
  const [adding, setAdding] = useState(false),
    [planning, setPlanning] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [limit, setLimit] = useState(50),
    [planLimit, setPlanLimit] = useState(50);
  const input = useRef<HTMLInputElement>(null),
    addTrigger = useRef<HTMLButtonElement>(null),
    flight = useRef(false);
  const unkept = useRef<
    Record<
      string,
      { kind: 'quick' | 'plan'; original: string | null | undefined; value: HomeQuick | HomePlan }
    >
  >({});
  const owner = useRef({ scope, mounted: true, snapshot, actions });
  owner.current = { ...owner.current, scope, snapshot, actions };
  useEffect(() => {
    owner.current.mounted = true;
    return () => {
      owner.current.mounted = false;
    };
  }, [scope]);
  useEffect(
    () =>
      registerHomeDraftNavigation(() => {
        if (!owner.current.mounted || !Object.keys(unkept.current).length) return true;
        setError(
          'Keep this writing before leaving Home. Retry Keeping Writing after browser storage is available.'
        );
        return false;
      }),
    []
  );
  useEffect(() => {
    if (quick.scope !== scope) {
      setQuick(readQuick());
      setPlan(readPlan());
      setPreview(undefined);
      setAdding(false);
      setPlanning(false);
      setError('');
      setNotice('');
    }
  }, [scope, quick.scope]);
  useEffect(() => {
    if (adding && !preview) focusVisible(input.current);
  }, [adding]);
  const current = () => owner.current.mounted && owner.current.scope === scope;
  const busy = !actions || actions.busy || actions.state.queue.length > 0;
  const quickValue = quick.scope === scope ? quick.value : undefined,
    planValue = plan.scope === scope ? plan.value : undefined;
  const savedQuick = quickValue && snapshot.tasks.find((task) => task.id === quickValue.id);
  const starting = !today.tasks.length && !today.attention.length && !today.candidates.length;
  const capturing = starting || adding;
  const previewKey = JSON.stringify([scope, quickValue?.id, quickValue?.title]);
  const canBreakDown = capturing && !!quickValue?.title.trim() && !savedQuick;
  const showingSteps = canBreakDown && preview?.key === previewKey;
  const dayChanged = showingSteps && (preview.date !== today.date || preview.timezone !== today.timezone);
  const reviewToday = () => {
    if (current() && !busy && !flight.current) {
      setAdding(true);
      setPreview({ key: previewKey, date: today.date, timezone: today.timezone });
    }
  };
  activePreview.current = showingSteps ? preview : undefined;
  const closeSteps = () => {
    activePreview.current = undefined;
    setPreview(undefined);
    focusVisible(input.current);
  };
  const canPlan =
    today.candidates.length > 0 || !planValue || !!planValue.query || planValue.changes.length > 0;
  const suggestPlan = !today.planned.length && today.candidates.length > 0;
  const changeQuick = (value: HomeQuick) => {
    if (!current()) return false;
    try {
      const encoded = persist(quickKey, quick.raw, value);
      delete unkept.current[quickKey];
      setQuick({ scope, raw: encoded, value });
      setError('');
      return true;
    } catch (reason) {
      unkept.current[quickKey] = { kind: 'quick', original: quick.raw, value };
      setQuick((previous) => ({ ...previous, value }));
      setError(
        reason instanceof Error ? reason.message : 'Your writing could not be kept. Keep this window open.'
      );
      return false;
    }
  };
  const changePlan = (value: HomePlan) => {
    if (!current()) return false;
    try {
      const encoded = persist(planKey, plan.raw, value);
      delete unkept.current[planKey];
      setPlan({ scope, raw: encoded, value });
      setError('');
      return true;
    } catch (reason) {
      unkept.current[planKey] = { kind: 'plan', original: plan.raw, value };
      setPlan((previous) => ({ ...previous, value }));
      setError(
        reason instanceof Error ? reason.message : 'Your plan could not be kept. Keep this window open.'
      );
      return false;
    }
  };
  const retryKeeping = () => {
    if (!current()) return;
    try {
      for (const [key, kept] of Object.entries(unkept.current)) {
        // A workspace change must never redirect older writing into the new keys.
        const expected = kept.original === undefined && raw(key) === null ? null : kept.original;
        const encoded = persist(key, expected, kept.value);
        delete unkept.current[key];
        if (kept.kind === 'quick' && key === quickKey)
          setQuick({ scope, raw: encoded, value: kept.value as HomeQuick });
        if (kept.kind === 'plan' && key === planKey)
          setPlan({ scope, raw: encoded, value: kept.value as HomePlan });
      }
      setError('');
      setNotice('Writing kept on this device.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Keep this window open.');
    }
  };
  const leave = (next: () => void) => {
    if (current() && mayLeaveHomeDraft()) next();
  };
  const add = async (steps?: Partial<Task>) => {
    if (!quickValue || busy || flight.current || !current() || !quickValue.title.trim()) return;
    if (steps ? !preview || preview !== activePreview.current || !steps.checklist?.length : !!activePreview.current) return;
    if (!changeQuick(quickValue)) return;
    const latest = owner.current.snapshot;
    const saved = latest.tasks.find((task) => task.id === quickValue.id);
    if (saved) {
      leave(() => editTask(saved));
      return;
    }
    let task: Entity<Task>;
    try {
      task = homeQuickTask(quickValue, latest, Date.now());
      if (steps) {
        if (task.value.planned !== preview?.date || task.value.timezone !== preview?.timezone) {
          setError('The planning day changed. Review the title and steps for today.');
          return;
        }
        // Retain the same capture ID and submit one ordinary task. A suggestion
        // can supply only the reviewed checklist and its optional estimate.
        task.value = taskSchema.parse({ ...task.value, checklist: steps.checklist,
          ...(steps.estimateMinutes ? { estimateMinutes: steps.estimateMinutes } : {}) });
      }
    } catch (reason) {
      setError((reason as Error).message);
      return;
    }
    try {
      const retainedEditor = retainedOwner(`e3:task-editor:${latest.deviceId}:${quickValue.id}`);
      if (retainedEditor) {
        if (!taskEditorOwner(retainedEditor, quickValue.id))
          throw Error(
            'The retained Task Details draft needs review. Its original writing and your capture are preserved; no task was added.'
          );
        leave(() => editTask(task));
        return;
      }
      const routine = retainedOwner(`e3:new-routine:${latest.deviceId}`);
      if (routine && !newRoutineOwner(routine))
        throw Error(
          'The retained repeating-task draft needs review. Its original writing and your capture are preserved; no task was added.'
        );
      if (
        object(routine?.quickSource) &&
        routine.quickSource.id === quickValue.id &&
        routine.quickSource.title === quickValue.title
      ) {
        setNotice(
          'A repeating-task draft already uses this capture. In Tasks, open Repeating Task from the capture options to continue it.'
        );
        return;
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Retained task writing could not be checked. Your original drafts are preserved.'
      );
      return;
    }
    flight.current = true;
    setError('');
    setNotice('');
    setAdding(true);
    try {
      const submitted = JSON.stringify(quickValue),
        success = await actions!.run([{ task, value: task.value }], 'Task added to today');
      if (!current()) return;
      if (success && raw(quickKey) === submitted) {
        const next = { id: 'task:' + crypto.randomUUID(), title: '' };
        const encoded = persist(quickKey, submitted, next);
        setQuick({ scope, raw: encoded, value: next });
        setPreview(undefined);
        if (starting || steps) setAdding(false);
        // The Add button mounts on the first confirmed task. Wait for React to
        // commit it, and avoid stealing focus if the user has already moved on.
        requestAnimationFrame(() => {
          if (current() && document.activeElement === document.body) {
            focusVisible(starting || steps ? addTrigger.current : input.current);
          }
        });
      } else if (success) setNotice('Task added. Newer capture writing remains kept.');
    } catch (reason) {
      if (current())
        setError(
          reason instanceof Error ? reason.message : 'The original task save remains available for review.'
        );
    } finally {
      flight.current = false;
    }
  };
  const applyPlan = async () => {
    if (!planValue || busy || flight.current || !current()) return;
    try {
      const changes = homePlanChanges(planValue, owner.current.snapshot, Date.now());
      if (!changes.length) {
        setNotice('No planning dates need to change.');
        return;
      }
      if (!changePlan(planValue)) return;
      flight.current = true;
      const submitted = JSON.stringify(planValue);
      const success = await actions!.run(changes, `Planning dates updated for ${planValue.date}`);
      if (!current()) return;
      if (success && raw(planKey) === submitted) {
        const next = newHomePlan(owner.current.snapshot, Date.now()),
          encoded = persist(planKey, submitted, next);
        setPlan({ scope, raw: encoded, value: next });
        setPlanning(false);
        setNotice('Planning dates updated. Deadlines are unchanged.');
      }
    } catch (reason) {
      if (current()) setError(reason instanceof Error ? reason.message : 'Review the original task changes.');
    } finally {
      flight.current = false;
    }
  };
  const choices =
    planning && planValue ? new Map(planValue.changes.map((row) => [row.id, row.selected])) : undefined;
  const isSelected = (task: Entity<Task>) => choices?.get(task.id) ?? task.value.planned === today.date;
  const selected = planning ? today.candidates.filter(isSelected) : [];
  const estimate = (rows: Entity<Task>[]) => {
    const { minutes, missing } = taskEstimate(rows);
    if (rows.length && !minutes && !missing)
      return rows.every((task) => task.value.status === 'done') ? 'All done' : 'None left open';
    return [
      minutes || !missing ? `${minutes} estimated minutes` : '',
      missing ? `${missing} without an estimate` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const projects = new Map(snapshot.projects.map((project) => [project.id, project.value.name]));
  const query = planning && planValue?.query;
  const planRows = query
    ? today.candidates.filter((task) =>
        taskSearch(task.value, query, projects.get(task.value.projectId ?? ''))
      )
    : today.candidates;
  const togglePlan = (task: Entity<Task>, checked: boolean) => {
    if (!planValue || busy) return;
    const changes = [
      ...planValue.changes.filter((row) => row.id !== task.id),
      { id: task.id, revision: task.revision, selected: checked },
    ];
    if (changes.length > 500) {
      setError('Apply at most 500 task changes at a time. Your current plan is kept.');
      return;
    }
    changePlan({ ...planValue, changes });
  };
  const row = (task: Entity<Task>) => {
    const finished = ['done', 'skipped'].includes(task.value.status),
      occurrence = today.context.occurrences.get(task.id),
      blockers = taskBlockers(task.value, snapshot.tasks);
    const { status, planned, plannedTime, timezone, projectId, estimateMinutes, due, dueTime } = task.value;
    // Only omit occurrence details already conveyed by this day's heading.
    const showOccurrence =
      occurrence && (occurrence.date !== today.date || occurrence.timezone !== today.timezone);
    const zone = timezone && timezone !== today.timezone ? ' ' + timezone.replaceAll('_', ' ') : '';
    const context = [
      projectId && projects.get(projectId),
      !showOccurrence && (occurrence || finished || status === 'active') && statusNames[status],
      !occurrence &&
        planned !== today.date &&
        (planned ? `Planned ${planned}` : task.value.bucket === 'anytime' ? 'Anytime' : 'Unplanned'),
      planned && plannedTime && plannedTime + zone,
      estimateMinutes && `${estimateMinutes} min`,
    ]
      .filter(Boolean)
      .join(' · ');
    const late = today.overdue.includes(task);
    const toggle = () => {
      if (!busy && current())
        void actions!.run(
          [{ task, value: { ...task.value, status: finished ? 'open' : 'done' } }],
          finished ? 'Task reopened' : 'Task completed'
        );
    };
    return (
      <article className={`home-today-task${status === 'done' ? ' completed' : ''}`} key={task.id}>
        {status === 'skipped' ? (
          <button
            className="check-button home-today-task-toggle"
            disabled={busy}
            aria-label={`Reopen skipped ${task.value.title}`}
            onClick={toggle}
          >
            −
          </button>
        ) : (
          <label className="home-today-task-toggle">
            <input
              type="checkbox"
              checked={finished}
              disabled={busy}
              aria-label={`${finished ? 'Reopen' : 'Complete'} ${task.value.title}`}
              onChange={toggle}
            />
          </label>
        )}
        <button className="home-today-task-open" onClick={() => leave(() => editTask(task))}>
          <strong className="preserve-case">{task.value.title}</strong>
          {showOccurrence && <TaskOccurrenceDetails occurrence={occurrence} status={status} />}
          {context && (
            <small>
              {!!(plannedTime || estimateMinutes) && <Clock3 size={14} />}
              {context}
            </small>
          )}
          {taskWorkOrigin(task.value) && (
            <small className="home-today-linked">
              <Bot size={16} />
              {task.value.workResult ? 'Assistant Result Saved' : 'Assistant Work Linked'}
            </small>
          )}
          {(task.value.status === 'waiting' || task.value.status === 'blocked' || blockers.length > 0) && (
            <small>
              {blockers.length
                ? `Waiting on ${blockers.join(', ')}`
                : task.value.waitReason || task.value.status}
            </small>
          )}
          {due && (
            <small className={late ? 'overdue' : ''}>
              {late ? 'Overdue' : 'Deadline'} {due}
              {dueTime ? ` at ${dueTime}${zone}` : ''}
            </small>
          )}
        </button>
      </article>
    );
  };
  const list = (rows: Entity<Task>[]) => (
    <>
      {rows.slice(0, limit).map(row)}
      {rows.length > limit && (
        <button className="compact-action compact-utility" onClick={() => setLimit((value) => value + 50)}>
          Show {Math.min(50, rows.length - limit)} More
        </button>
      )}
    </>
  );
  const group = (title: string, rows: Entity<Task>[]) => {
    if (!rows.length) return null;
    const statuses = rows.map((task) => task.value.status),
      label = taskProgressLabel(statuses);
    return (
      <section className="home-today-group" aria-label={title}>
        <header>
          <h2>
            {title === 'Daily Routines' ? <RefreshCw size={18} /> : <CheckSquare2 size={18} />} {title}
          </h2>
          <span className="metadata" aria-hidden={rows !== today.attention}>
            {label}
          </span>
          {rows !== today.attention && (
            <progress
              aria-label={title}
              aria-valuetext={label}
              max={rows.length}
              value={statuses.filter((status) => status === 'done').length}
            />
          )}
        </header>
        <div className="home-today-list">{list(rows)}</div>
      </section>
    );
  };
  return (
    <section className="home-today" aria-label="Today">
      <header className="home-today-heading">
        <h1 className="page-title">Today</h1>
        <time dateTime={today.date}>
          {new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeZone: today.timezone }).format(now)}
        </time>
        <div className="compact-actions">
          {canPlan && (
            <button
              className={`compact-action compact-utility${suggestPlan && !adding ? ' primary' : ''}`}
              disabled={!actions}
              onClick={() => {
                setPlanning(true);
                setPlanLimit(50);
              }}
            >
              <CalendarDays size={16} />
              Plan Today
            </button>
          )}
          {!starting && !showingSteps && (
            <button
              ref={addTrigger}
              className={`compact-action compact-utility${suggestPlan || adding ? '' : ' primary'}`}
              onClick={() => setAdding((value) => !value)}
              aria-expanded={adding}
              aria-label={adding ? 'Keep capture and close' : undefined}
            >
              {adding ? (
                <>
                  <X size={16} />
                  Close
                </>
              ) : (
                <>
                  <Plus size={16} />
                  {quickValue?.title ? 'Resume Draft' : 'Add'}
                </>
              )}
            </button>
          )}
        </div>
      </header>
      {(!routes || planning || !today.planned.length) && <p className="metadata">
        {today.planned.length > 0 ? (
          <>
            <Clock3 size={16} /> Planned to-dos · {estimate(today.planned)}
          </>
        ) : (
          suggestPlan && 'Choose from your open tasks or add one for today.'
        )}
        {today.overdue.length > 0 && (
          <strong>
            {(today.planned.length > 0 || suggestPlan) && ' · '}
            {today.overdue.length} overdue
          </strong>
        )}
      </p>}
      {capturing && (
        <form
          className={`home-today-capture${starting ? ' home-today-start' : ''}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (!showingSteps) void add();
          }}
        >
          {starting && <Daybreak/>}
          <label className={starting ? undefined : 'sr-only'} htmlFor="home-quick-title">
            {starting ? 'What’s one thing you want to finish today?' : 'Add a task for today'}
          </label>
          <input
            id="home-quick-title"
            ref={input}
            maxLength={300}
            value={quickValue?.title ?? ''}
            disabled={busy || !quickValue}
            readOnly={showingSteps}
            placeholder={starting ? 'Add a task…' : 'Add a task for today…'}
            onFocus={() => setAdding(true)}
            onChange={(event) => {
              setPreview(undefined);
              if (quickValue) changeQuick({ ...quickValue, title: event.target.value });
            }}
          />
          {!showingSteps && <button
            className="primary compact-action compact-utility"
            disabled={busy || !quickValue?.title.trim()}
          >
            {savedQuick ? 'Open Task' : 'Add'}
          </button>}
          {canBreakDown && !showingSteps && <div className="home-quick-option">
            <button type="button" disabled={busy} onClick={reviewToday}>
              <List size={17}/>Break It Down
            </button>
          </div>}
        </form>
      )}
      {dayChanged && <div className="notice warning" role="alert">
        <span>The day changed. These steps haven’t been added. Today is {today.date} in {today.timezone}.</span>
        <button disabled={busy} onClick={reviewToday}>Use Today’s Date</button>
        <button disabled={busy} onClick={closeSteps}>Cancel</button>
      </div>}
      {showingSteps && quickValue && <fieldset className="task-guide home-step-preview" disabled={busy || dayChanged}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented && !busy) {
            event.preventDefault(); event.stopPropagation(); closeSteps();
          }
        }}>
        <legend>Plan Steps</legend>
        <PlanPreview capture key={previewKey} value={{title:quickValue.title.trim(),notes:'',status:'open',planned:today.date,due:''}}
          change={patch => void add(patch)} close={closeSteps}/>
      </fieldset>}
      {capturing && !quickValue && (
        <p role="alert">Unreadable draft kept in this browser. Use Task Details to start another.</p>
      )}
      {capturing && savedQuick && (
        <div className="notice">
          <span>Task already saved. You can reuse the title.</span>
          <button disabled={busy} onClick={() => leave(() => editTask(savedQuick))}>
            Open Saved Task
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (quickValue) changeQuick({ ...quickValue, id: 'task:' + crypto.randomUUID() });
            }}
          >
            Use Title For A New Task
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="notice warning">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {Object.keys(unkept.current).length > 0 && (
        <div className="home-today-unkept">
          <button onClick={retryKeeping}>Retry Keeping Writing</button>
          {Object.keys(unkept.current).some(key => key !== quickKey && key !== planKey) &&
            <p>Writing from a previous workspace is waiting in this window. Retry keeps it only in the original workspace.</p>}
          {Object.entries(unkept.current).map(([key, kept]) => (key === quickKey || key === planKey) && (
            <details key={key}>
              <summary>Writing awaiting browser storage</summary>
              <pre className="home-source-text">{JSON.stringify(kept?.value, null, 2)}</pre>
            </details>
          ))}
        </div>
      )}
      {routes && !planning && (
        <TodayFocus key={`${scope}:${today.date}:${today.timezone}`} today={today} snapshot={snapshot}
          now={now} routes={routes} actions={planValue ? actions : undefined}
          pendingPlan={planValue?.changes.map(row => row.id)} editTask={task => leave(() => editTask(task))}/>
      )}
      <div className="home-today-columns">
        {group('To-Do', today.planned)}
        {group('Daily Routines', today.routines)}
      </div>
      {today.attention.length > 0 && group('Due Or In Progress Outside Your Plan', today.attention)}
      {today.other.length > 0 && (
        <details className="home-today-other">
          <summary>
            Other Open Tasks ({today.other.length})
            {today.other.some((task) => taskWorkOrigin(task.value)) && ' · Assistant Work Linked'}
          </summary>
          {list(today.other)}
        </details>
      )}
      <div className="home-today-continue">
        <button onClick={() => leave(openTasks)}>
          <CheckSquare2 size={20} />
          <span>
            <strong>Tasks</strong>
            <small>All tasks, schedules and daily history</small>
          </span>
        </button>
      </div>
      {planning && (
        <Dialog title="Plan Today" close={() => setPlanning(false)}>
          <p>Unchecked to-dos planned today move to Anytime. Deadlines and routines stay unchanged.</p>
          <p className="metadata home-today-plan-total" role="status">
            {selected.length} selected · {estimate(selected)}
          </p>
          {!planValue ? (
            <p role="alert">Unreadable plan kept in this browser.</p>
          ) : (
            <>
              {(planValue.date !== today.date || planValue.timezone !== today.timezone) && (
                <p role="alert">
                  Plan for {planValue.date} ({planValue.timezone}). Start a fresh review to continue.
                </p>
              )}
              <label className="search-input">
                <Search size={16} />
                <input
                  type="search"
                  maxLength={300}
                  value={planValue.query}
                  onChange={(event) => changePlan({ ...planValue, query: event.target.value })}
                  placeholder="Find a task"
                  aria-label="Find tasks to plan"
                />
              </label>
              <div className="home-today-plan-list">
                {planRows.slice(0, planLimit).map((task) => (
                  <label key={task.id}>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={isSelected(task)}
                      onChange={(event) => togglePlan(task, event.target.checked)}
                    />
                    <span>
                      <strong className="preserve-case">{task.value.title}</strong>
                      <small>
                        {taskDateLabel(task.value.planned, today.date) || 'Unplanned'}
                        {task.value.estimateMinutes
                          ? ` · ${task.value.estimateMinutes} min`
                          : ' · no estimate'}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
              {!planRows.length && (
                <p>
                  {today.candidates.length ? 'No matching to-dos.' : 'No open to-dos are available to plan.'}
                </p>
              )}
              {planRows.length > planLimit && (
                <button onClick={() => setPlanLimit((value) => value + 50)}>
                  Show More ({planRows.length - planLimit} Remaining)
                </button>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {actions?.state.error && <p role="alert">{actions.state.error}</p>}
          {actions?.state.queue.length ? (
            <p role="status">
              {actions.state.undo.length} changes confirmed; {actions.state.queue.length} original changes
              still await confirmation. Use Retry Task Changes to reconcile those exact requests.
            </p>
          ) : (
            actions?.state.notice && <p role="status">{actions.state.notice}</p>
          )}
          <div className="button-row">
            <button onClick={() => setPlanning(false)}>Keep For Later</button>
            <button
              disabled={busy || !planValue}
              onClick={() => changePlan(newHomePlan(snapshot, Date.now()))}
            >
              Start Fresh Review
            </button>
            <button
              className="primary"
              disabled={busy || !planValue || !planValue.changes.length}
              onClick={() => void applyPlan()}
            >
              Apply Planning Dates
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
