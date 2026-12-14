import { projectIsDeleted } from '../../../packages/domain/project-organization';
import { ComposerMenu } from './ComposerMenu';
import { captureTask, type TaskChatSource } from './task-chat';
import { TaskTools } from './TaskTools';
import { TaskFilters } from './TaskFilters';
import { handleTaskSearchEscape } from './task-search-shortcut';
import { SubtaskFields } from './SubtaskFields';
import { calendarCompletionTarget, type CalendarCompletion } from '../../../packages/domain/calendar-completion';
import { eventDates } from '../../../packages/domain/calendar-time';
import { useCalendarCompletion } from './useCalendarCompletion';
import { syncTaskSubtasks } from '../../../packages/domain/task-subtasks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Entity, Snapshot, Task } from '../../../packages/domain/contracts';
import { dayInZone, nextDay, nextScheduled, statusNames, type Routine } from '../../../packages/domain/tasks';
import { orderTaskView, taskDateLabel, taskSearch, cadenceGroup, cadenceGroups, isDailyOccurrence, isHistoricalDailyOccurrence, taskPresentationContext, taskDestinations, type TaskDestination, type TaskSort } from '../../../packages/domain/task-presentation';
import { ArrowDown, ArrowUp, Sparkles, CalendarDays, Check, ChevronDown, Clock3, ContentIcon, Copy, List,
  MoreHorizontal, Plus, RefreshCw, RotateCcw, Search, Target, Trash2, X } from './icons';
import { Empty } from './ui';
import { RoutineEditor } from './RoutineEditor';
import type { useTaskActions } from './useTaskActions';
import { useDailyOrder } from './useDailyOrder';
import { usePlanningClock } from './usePlanningClock';
import { TaskOccurrenceDetails } from './TaskOccurrenceDetails';
import { orderDailyHistory, selectTaskList, type TaskListScope } from './task-list-view';
import { TodayList } from './TodayList';
import { allVisible, selectedRows, todayLists } from './today-list';
import { NovaAppMark } from './AppIcon';
import { useReorder } from './useReorder';
import { useTaskCalendar } from './useTaskCalendar';
import type { CalendarTaskRow } from './task-calendar-rows';
import { calendarWindowIdentity } from './calendar-window';
import { keepCalendarTarget, keepProviderCalendarTarget } from './calendar-target';
import { addDays } from '../../../packages/domain/calendar';
import { readLocal, saveLocal } from './api';
import './tasks-workspace.css';

const headingDate = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });

type NewRoutineDraft = Entity<Routine> & { quickSource?: { id: string; title: string } };
type Props = { askNova?: (source: TaskChatSource) => void; openCalendar: () => void; routineTarget: { id: string; nonce: string } | null; clearRoutineTarget: () => void; snapshot: Snapshot; newTask: (defaults?: Partial<Task>) => void; editTask: (task: Entity<Task>) => void; changeStatus: (task: Entity<Task>, status: Task['status']) => void; refresh: () => Promise<void>; actions: ReturnType<typeof useTaskActions> };
export function TaskEmptyState({ destination, searching, filtered, calendarStatus, clearFilters }: { destination: string; searching: boolean; filtered: boolean; calendarStatus: 'loading' | 'unavailable' | 'ready'; clearFilters: () => void }) {
  const title = searching ? 'No Saved Tasks Match Your Search.' : filtered ? 'No Tasks Match These Filters.' : destination === 'Today' ? calendarStatus === 'ready' ? 'Nothing planned for today.' : 'No saved tasks for today.' : destination === 'Trash' ? 'Trash Is Empty.' : destination === 'Completed Tasks' ? 'No Completed Tasks Yet.' : destination === 'Daily History' ? 'No Past Daily Occurrences Yet.' : destination === 'Daily Routines' ? 'No Daily Tasks For Today.' : destination === 'To-Do' ? 'No To-Dos For Today.' : "Make Room For What's Ahead.";
  const description = calendarStatus === 'loading' ? 'Calendar items are still loading.' : calendarStatus === 'unavailable' ? 'Calendar items could not be checked. Your saved tasks are available.' : searching || filtered ? 'Try another search or clear the filters.' : destination === 'Trash' ? 'Tasks you move to Trash will appear here.' : destination === 'Completed Tasks' ? 'Tasks and calendar events you complete will appear here.' : destination === 'Daily History' ? 'Past daily occurrences keep their original dates and saved status here.' : destination === 'Daily Routines' ? 'Daily repeating tasks appear here when scheduled. Past occurrences remain in Daily History.' : 'Add a task to plan what comes next.';
  return <div role="status"><Empty title={title} action={(searching || filtered) ? <button type="button" onClick={clearFilters}>Clear Search And Filters</button> : undefined}>{description}</Empty></div>;
}
// Today stores one order, but the two lists can interleave in that order.
// Replace only this group's visible slots so filters and paging stay intact.
function useTaskGroupOrder(group: string, tasks: Entity<Task>[], daily: ReturnType<typeof useDailyOrder>, enabled: boolean) {
  const visible = new Map(tasks.map(task => [task.id, task]));
  const reorder = useReorder([...visible.keys()], next => {
    if (!enabled || next.length !== visible.size || new Set(next).size !== next.length || next.some(id => !visible.has(id))) return false;
    let i = 0;
    return daily.run(daily.ids.map(id => visible.has(id) ? next[i++] : id));
  }, group, { disabled: !enabled, scope: daily.scope });
  return { ...reorder, group, tasks: reorder.order.map(id => visible.get(id)).filter((t): t is Entity<Task> => !!t) };
}

export function Tasks({ askNova, snapshot, newTask, editTask, changeStatus, refresh, actions, openCalendar, routineTarget, clearRoutineTarget }: Props) {
  const [view, setView] = useState<TaskDestination>(() => { const kept = readLocal<string>('e3:task-view'); return kept === 'Upcoming' ? 'Scheduled' : kept === 'History' ? 'Completed' : taskDestinations.includes(kept as TaskDestination) ? kept as TaskDestination : 'Today'; });
  const [trash, setTrash] = useState(false), [dailyHistory, setDailyHistory] = useState(() => readLocal<string>('e3:task-view') === 'Daily History'), [calendarError, setCalendarError] = useState('');
  const [project, setProject] = useState('all'), [query, setQuery] = useState(''), [priority, setPriority] = useState('all'), [status, setStatus] = useState('all');
  const searchInput = useRef<HTMLInputElement>(null);
  const [sort, setSort] = useState<TaskSort>('planned');
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(new Map<string, number>());
  const [hidden, setHidden] = useState(allVisible);
  const [limit, setLimit] = useState(50);
  const [expandedTasks, setExpandedTasks] = useState<string[]>([]);
  const toggleSubtasks = (id: string) => setExpandedTasks(current => current.includes(id) ? current.filter(key => key !== id) : [...current, id]);
  const disclosure = (id: string, title: string, checklist: Task['checklist'], inMenu = false) => (
    <button role={inMenu ? 'menuitem' : undefined} className={inMenu ? undefined : 'task-subtask-progress'} title="Subtasks" aria-label={`Subtasks for ${title}`}
      aria-expanded={expandedTasks.includes(id)} aria-controls={expandedTasks.includes(id) ? `subtasks-${id}` : undefined}
      onClick={event => {
        // An empty list switches between a menu item and an inline collapse control.
        if (!inMenu && !checklist?.length) event.currentTarget.closest('.task-row')?.querySelector<HTMLElement>('.task-row-menu > button')?.focus();
        toggleSubtasks(id);
      }}>
      {inMenu ? <><List size={17}/>Subtasks</> : <>{!!checklist?.length && <span>{checklist.filter(i => i.done).length}/{checklist.length}</span>}<ChevronDown size={16}/></>}
    </button>
  );
  const [routine, setRoutine] = useState<NewRoutineDraft | null>(null);
  useEffect(() => { if (!routineTarget) return; const found = snapshot.routines?.find(r => r.id === routineTarget.id); if (found) setRoutine(found); else setCalendarError('This repeating task is no longer available.'); clearRoutineTarget(); }, [routineTarget?.nonce]);
  const quickKey = `e3:quick-task:${snapshot.epoch}:${snapshot.deviceId}`;
  const blankQuick = () => ({ id: `task:${crypto.randomUUID()}`, title: '' });
  const [quick, setQuick] = useState(() => readLocal<{ id: string; title: string }>(quickKey) ?? blankQuick()), [quickError, setQuickError] = useState('');
  const clock = usePlanningClock();
  const today = dayInZone(snapshot.layout.value.timezone, clock), tomorrow = nextDay(today);
  const presentation = taskPresentationContext(snapshot.taskState, snapshot.routines, clock);
  const all = [...snapshot.tasks, ...(snapshot.trashedTasks ?? [])], busy = actions.busy || actions.state.queue.length > 0;
  const scope: TaskListScope = { destination: trash ? 'Trash' : dailyHistory ? 'Daily History' : view, project, query, priority, status };
  const eligible = selectTaskList(snapshot, scope, today, presentation);
  const daily = useDailyOrder(snapshot, today, refresh, presentation);
  const available = new Set(daily.ids);
  const canOrder = view === 'Today' && !selecting && sort === 'planned' && !daily.kept && !daily.busy && !busy
    && !query.trim() && !trash && !dailyHistory && eligible.every(t => available.has(t.id));
  const rows = dailyHistory && !trash && sort === 'planned' ? orderDailyHistory(eligible, presentation) : orderTaskView(eligible, view === 'Completed' && sort === 'planned' ? 'newest' : sort, view === 'Today' && !dailyHistory && !trash ? daily.ids : []);
  const todayBoard = !query.trim() && !trash && !dailyHistory && view === 'Today';
  const calendarEnabled = !trash && !dailyHistory && (todayBoard || view === 'Scheduled' || !!query.trim());
  const [calendarOffset, setCalendarOffset] = useState(0);
  const calendarFrom = view === 'Scheduled' ? addDays(today, calendarOffset * 60) : today;
  const calendar = useTaskCalendar(snapshot, calendarFrom, calendarEnabled);
  const completion = useCalendarCompletion(snapshot, refresh);
  const matchesEvent = (row: CalendarTaskRow) => (project === 'all' || (row.projectId ?? '') === project) && priority === 'all' && (status === 'all' || (completion.value(calendarCompletionTarget(row.event)).done ? status === 'done' : status === 'open')) && (!query.trim() || taskSearch({ title: row.event.title, notes: row.event.notes ?? '', planned: '', due: '', status: 'open' }, query));
  const page = todayBoard ? rows : rows.slice(0, limit);
  // A linked calendar event must not reappear when the task is temporarily hidden.
  const taskIds = new Set(page.map(task => task.id));
  const calendarRows = calendar.rows.filter(row => matchesEvent(row) && !(row.event.taskId && taskIds.has(row.event.taskId)) && (view !== 'Today' || query.trim() || row.date <= today && row.last >= today));
  const dailyIds = new Set(rows.filter(task => isDailyOccurrence(task, presentation)).map(task => task.id));
  const day = todayBoard ? todayLists(rows, dailyIds, calendarRows,
    row => completion.value(calendarCompletionTarget(row.event)).done,
    status === 'all' ? hidden : allVisible, limit) : undefined;
  const todos = useTaskGroupOrder('daily-tasks', day?.todos.tasks ?? [], daily, canOrder);
  const recurring = useTaskGroupOrder('daily-routines', day?.routines.tasks ?? [], daily, canOrder);
  const shown = day ? [...todos.tasks, ...recurring.tasks] : page;

  // Restrict dispatch synchronously. Prune the stored choice too, so a later
  // page, refresh or filter cannot silently restore a hidden selection.
  const selectedTasks = selectedRows(shown, selected);
  useEffect(() => {
    if (selectedTasks.length !== selected.size)
      setSelected(new Map(selectedTasks.map(task => [task.id, task.revision])));
  }, [selectedTasks, selected]);
  const cancelSelection = () => {
    setSelecting(false);
    setSelected(new Map());
  };
  const routines = (snapshot.routines ?? []).filter(r => status === 'all' && (project === 'all' || (r.value.projectId ?? '') === project) && (priority === 'all' || r.value.priority === priority) && (!query.trim() || taskSearch({ ...r.value, status: 'open', planned: '', due: '' }, query, snapshot.projects.find(p => p.id === r.value.projectId)?.value.name)));
  const resetSelection = () => { setSelected(new Map()); setLimit(50); };
  const chooseView = (next: TaskDestination) => { setView(next); setTrash(false); setDailyHistory(false); saveLocal('e3:task-view', next); cancelSelection(); setHidden(allVisible); setLimit(50); };
  const openDailyHistory = () => { setDailyHistory(true); saveLocal('e3:task-view', 'Daily History'); setTrash(false); cancelSelection(); setHidden(allVisible); setLimit(50); };
  const planDefaults = (): Partial<Task> => ({ projectId: project === 'all' || !project || projectIsDeleted(snapshot, project) ? null : project, planned: view === 'Today' ? today : view === 'Scheduled' ? tomorrow : '', bucket: 'capture', timezone: snapshot.layout.value.timezone });
  const update = (task: Entity<Task>, patch: Partial<Task>, label: string) => actions.run([{ task, value: { ...task.value, ...patch } }], label);
  const plan = (task: Entity<Task>, date: string) => update(task, { planned: date, ...(!date ? { plannedTime: '', bucket: 'anytime' as const } : {}) }, date ? `Planned for ${taskDateLabel(date, today).toLowerCase()}` : 'Moved to Anytime');
  const newRoutine = () => { const next = readLocal<NewRoutineDraft>(`e3:new-routine:${snapshot.deviceId}`) ?? { id: `routine:${crypto.randomUUID()}`, revision: 0, deviceId: snapshot.deviceId, updatedAt: new Date().toISOString(), quickSource: quick, value: { title: quick.title.trim(), notes: '', kind: 'task' as const, state: 'active' as const, startsOn: today, timezone: snapshot.layout.value.timezone, cadence: 'daily' as const, weekdays: [1, 2, 3, 4, 5], projectId: project === 'all' || !project || projectIsDeleted(snapshot, project) ? null : project, plannedTime: '', priority: 'normal' as const, estimateMinutes: 0 } }; saveLocal(`e3:new-routine:${snapshot.deviceId}`, next); setRoutine(next); };
  useEffect(() => { if (snapshot.tasks.some(t => t.id === quick.id)) { const next = blankQuick(); setQuick(next); saveLocal(quickKey, next); } }, [snapshot.tasks, quick.id, quickKey]);
  const quickTask = (): Entity<Task> => ({ id: quick.id, revision: 0, deviceId: snapshot.deviceId, updatedAt: new Date().toISOString(), value: { title: quick.title.trim(), notes: '', status: 'open', planned: '', due: '', ...planDefaults() } });
  const addQuick = async () => {
    if (!quick.title.trim() || busy) return;
    if (!saveLocal(quickKey, quick)) { setQuickError('Free browser storage before capturing this task.'); return; }
    setQuickError(''); const task = quickTask();
    // Resume richer writing or its pending receipt instead of submitting a title-only duplicate.
    if (readLocal(`e3:task-editor:${snapshot.deviceId}:${quick.id}`)) { editTask(task); return; }
    const keptRepeat = readLocal<NewRoutineDraft>(`e3:new-routine:${snapshot.deviceId}`);
    if (keptRepeat?.quickSource?.id === quick.id && keptRepeat.quickSource.title === quick.title) { setRoutine(keptRepeat); return; }
    await actions.run([{ task, value: task.value }], 'Task added');
  };
  const canUnplan = (task: Entity<Task>) => task.value.status === 'open' && !isHistoricalDailyOccurrence(task, presentation);
  const canMoveAnytime = selectedTasks.every(canUnplan);
  const batch = async (action: string) => {
    if (!selectedTasks.length || selectedTasks.length > 500 || (action === 'anytime' && !canMoveAnytime)) return;
    const patch: Partial<Task> = action === 'complete' ? { status: 'done' } : action === 'reopen' ? { status: 'open' } : action === 'today' ? { planned: today } : action === 'tomorrow' ? { planned: tomorrow } : action === 'anytime' ? { planned: '', plannedTime: '', bucket: 'anytime' } : action === 'high' ? { priority: 'high' } : action === 'trash' ? { trashed: true } : { trashed: false };
    await actions.run(selectedTasks.map(task => ({ task, value: { ...task.value, ...patch } })), `${selectedTasks.length} ${selectedTasks.length === 1 ? 'task' : 'tasks'} updated`); setSelected(new Map());
  };
  const renderTask = (item: Entity<Task>) => {
        const reorder = dailyIds.has(item.id) ? recurring : todos;
        const index = reorder.order.indexOf(item.id);
        const movable = canOrder && index >= 0 && reorder.order.length > 1;
        const t = item.value, finished = ['done', 'skipped'].includes(t.status), occurrence = snapshot.taskState?.occurrences.find(o => o.taskId === item.id);
        const skipped = t.status === 'skipped';
        const source = askNova && captureTask(snapshot, item);
        const inline = !!t.checklist?.length || expandedTasks.includes(item.id);
        const subtasks = disclosure(item.id, t.title, t.checklist, !inline);
        const checked = selected.get(item.id) === item.revision;
        return <article className={`daily-task ${skipped ? 'skipped' : finished ? 'completed' : ''} ${checked ? 'task-selected' : ''}`} key={item.id} data-reorder-group={reorder.group} data-reorder-item={item.id}>
          {selecting ? (
            <label className="choose-task">
              <input type="checkbox" aria-label={`Select ${t.title}`} checked={checked} disabled={busy}
                aria-describedby={occurrence ? 'occurrence-' + item.id : undefined}
                onChange={() => {
                  const next = new Map(selected);
                  if (checked) next.delete(item.id);
                  else next.set(item.id, item.revision);
                  setSelected(next);
                }}/>
              <span>{t.title}{occurrence && <span id={'occurrence-' + item.id}>
                <TaskOccurrenceDetails occurrence={occurrence} status={t.status}/>
              </span>}</span>
            </label>
          ) : <div className="task-row">{t.trashed ? <Trash2 size={19}/> : <button className={`check-button ${t.status === 'done' ? 'checked' : ''}`} disabled={busy} aria-pressed={skipped ? undefined : finished} aria-label={`${skipped ? 'Reopen skipped' : finished ? 'Reopen' : 'Complete'} ${t.title}`} onClick={() => changeStatus(item, finished ? 'open' : 'done')}>{skipped ? '−' : finished && <Check size={16}/>}</button>}
          <button className="task-open" title={t.title} aria-keyshortcuts={movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined} {...(movable ? reorder.bind(item.id) : {})} onKeyDown={e => { if (movable && e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); reorder.move(item.id, index + (e.key === 'ArrowUp' ? -1 : 1)); } }} onClick={() => { if (!reorder.suppressClick.current) editTask(item); }}><strong>{t.title}</strong>
            {todayBoard && !finished && !dailyIds.has(item.id) && <small className="task-plan-label" data-planned={t.planned === today || undefined}>{[t.status !== 'open' && statusNames[t.status], t.planned === today ? 'Planned' : t.planned && 'Planned ' + taskDateLabel(t.planned, today), t.due && 'Due ' + taskDateLabel(t.due, today), t.estimateMinutes ? t.estimateMinutes + ' min' : ''].filter(Boolean).join(' · ') || 'Not Planned'}</small>}
            {occurrence && (todayBoard && dailyIds.has(item.id) && occurrence.date === today && occurrence.timezone === snapshot.layout.value.timezone
              ? <small className="task-plan-label">{statusNames[t.status]} · <time dateTime={occurrence.date}>Today</time></small>
              : <TaskOccurrenceDetails occurrence={occurrence} status={t.status}/>)}
            {!occurrence && view === 'Completed' && <small className="task-parent-label">Task</small>}{t.parentTaskId && <small className="task-parent-label">Part of {all.find(parent => parent.id === t.parentTaskId)?.value.title ?? 'saved parent task'}</small>}</button>
          {inline && subtasks}
          {view === 'Scheduled' && <span className="task-inline-note">{taskDateLabel(t.planned, today)}</span>}
          <ComposerMenu className="task-row-menu" label={`Actions for ${t.title}`} icon={<MoreHorizontal size={20}/>} align="right" placement="below" kind="menu">
            {close => <div className="task-action-list"
              onFocus={event => event.target.scrollIntoView({block: 'nearest'})}
              onClick={event => { if ((event.target as HTMLElement).closest('button')) close(); }}>
              {!inline && subtasks}
              {t.trashed ? <button role="menuitem" disabled={busy} onClick={() => void update(item, { trashed: false }, 'Task restored')}><RotateCcw size={17}/>Restore Task</button> : <>
                <button role="menuitem" onClick={() => editTask(item)}><ContentIcon size={17}/>{occurrence ? 'Edit This Occurrence' : 'Edit Details'}</button>
                {source && <button role="menuitem" disabled={busy} onClick={() => askNova?.(source)}><Sparkles size={17}/>Ask Nova</button>}
                <button role="menuitem" onClick={() => newTask({ parentTaskId: item.id, projectId: t.projectId, timezone: t.timezone ?? snapshot.layout.value.timezone })}><Plus size={17}/>Add Child Task</button>
                {movable && <>
                  <hr/>
                  {index > 0 && <button role="menuitem" onClick={() => reorder.move(item.id, index - 1)}><ArrowUp size={17}/>Move Earlier</button>}
                  {index < reorder.order.length - 1 && <button role="menuitem" onClick={() => reorder.move(item.id, index + 1)}><ArrowDown size={17}/>Move Later</button>}
                </>}
                <hr/>
                {t.planned !== today && <button role="menuitem" disabled={busy} onClick={() => void plan(item, today)}><CalendarDays size={17}/>Plan Today</button>}
                {t.planned !== tomorrow && <button role="menuitem" disabled={busy} onClick={() => void plan(item, tomorrow)}><CalendarDays size={17}/>Plan Tomorrow</button>}
                {canUnplan(item) && (t.planned || t.plannedTime || t.bucket !== 'anytime') && <button role="menuitem" disabled={busy} onClick={() => void plan(item, '')}><Clock3 size={17}/>Move To Anytime</button>}
                <button role="menuitem" disabled={busy} onClick={() => void update(item, { priority: t.priority === 'high' ? 'normal' : 'high' }, 'Priority updated')}><Target size={17}/>{t.priority === 'high' ? 'Normal Priority' : 'High Priority'}</button>
                {occurrence && !finished && <button role="menuitem" disabled={busy} onClick={() => changeStatus(item, 'skipped')}><X size={17}/>Skip This Occurrence</button>}
                <hr/>
                <button role="menuitem" onClick={() => newTask({ ...t, title: `${t.title} (copy)`.slice(0, 300), status: 'open', trashed: false, reminder: null, checklist: t.checklist?.map(i => ({ ...i, id: crypto.randomUUID(), done: false })), origin: undefined })}><Copy size={17}/>Duplicate</button>
                <button role="menuitem" className="danger-text" disabled={busy} onClick={() => void update(item, { trashed: true }, 'Moved to Trash')}><Trash2 size={17}/>Move To Trash</button>
              </>}
            </div>}
          </ComposerMenu></div>}
          {expandedTasks.includes(item.id) && <div hidden={selecting} id={`subtasks-${item.id}`}><SubtaskFields key={item.id} inline owner={item.id} value={t} snapshot={snapshot} disabled={busy || !!t.trashed} change={patch => actions.run([{ task: item, value: syncTaskSubtasks({ ...t, ...patch }, t) }], 'Subtasks updated')}/></div>}
        </article>;
  };
  const showCalendar = async (row: CalendarTaskRow, saved?: CalendarCompletion) => {
    try {
      const { id } = await calendarWindowIdentity();
      if (row.localId) keepCalendarTarget(snapshot.deviceId, id, row.localId, row.originalDate);
      else {
        const source = calendar.state?.sources.find(s => s.id === row.event.sourceId);
        if (!source && !saved?.generation) throw Error('Refresh Calendar before opening this event.');
        keepProviderCalendarTarget(snapshot.deviceId, id, { epoch: snapshot.epoch, sourceId: row.event.sourceId, generation: source?.generation ?? saved!.generation!, eventId: row.event.id, date: row.date, range: saved?.range ?? calendar.state!.range });
      }
      openCalendar();
    } catch (error) { setCalendarError(error instanceof Error ? error.message : 'This calendar event could not open.'); }
  };
  const renderEvent = (row: CalendarTaskRow, kept?: CalendarCompletion) => {
    const target = calendarCompletionTarget(row.event), { done, saved } = completion.value(target), source = calendar.state?.sources.find(s => s.id === row.event.sourceId);
    const value: Task = { title: row.event.title, notes: row.event.notes ?? '', planned: row.date, due: '', status: done ? 'done' : 'open', checklist: saved?.checklist ?? [] };
    return <article className={`daily-task task-calendar-row ${done ? 'completed' : ''}`} key={row.key}>
      {selecting ? <div className="selection-event">
        <CalendarDays size={18}/><span>{row.event.title}</span><small>Calendar event</small>
      </div> : <div className="task-row"><button className={`check-button ${done ? 'checked' : ''}`} aria-label={`${done ? 'Reopen' : 'Complete'} ${row.event.title}`} aria-pressed={done} disabled={completion.busy} onClick={() => void completion.run({ requestId: crypto.randomUUID(), epoch: snapshot.epoch, target, generation: source?.generation ?? kept?.generation, range: kept?.range ?? calendar.state!.range, expectedRevision: saved?.revision ?? 0, done: !done })}>{done && <Check size={16}/>}</button><button className="task-open" title={row.event.title} onClick={() => void showCalendar(row, kept ?? saved)}><strong>{row.event.title}</strong><small className="task-parent-label">Calendar Event</small></button>{disclosure(row.key, row.event.title, saved?.checklist)}<span className="task-inline-note">{row.date === today ? row.event.interval.kind === 'instant' ? new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit', timeZone: snapshot.layout.value.timezone }).format(new Date(row.event.interval.start)) : 'All day' : taskDateLabel(row.date, today)}</span></div>}
      {expandedTasks.includes(row.key) && <div hidden={selecting} id={`subtasks-${row.key}`}><SubtaskFields key={row.key} inline owner={`calendar:${row.key}`} value={value} snapshot={snapshot} disabled={completion.busy} change={patch => { const next = syncTaskSubtasks({ ...value, ...patch }, value); return completion.run({ requestId: crypto.randomUUID(), epoch: snapshot.epoch, target, generation: source?.generation ?? kept?.generation, range: kept?.range ?? calendar.state!.range, expectedRevision: saved?.revision ?? 0, done: next.status === 'done', checklist: next.checklist }); }}/></div>}
    </article>;
  };
  const renderRoutine = (r: Entity<Routine>) => { const next = nextScheduled(r.value, dayInZone(r.value.timezone, clock)); return <article className="daily-task" key={r.id}><div className="task-row"><span className="task-kind-icon"><RefreshCw size={18}/></span><button className="task-open" title={r.value.title} aria-label={`Edit repeating task: ${r.value.title}`} onClick={() => setRoutine(r)}><strong>{r.value.title}</strong></button><span className="task-inline-note">{r.value.state === 'paused' ? 'Paused' : next ? taskDateLabel(next, today) : 'Finished'}</span></div></article>; };
  const emptyState = (destination: string) => <TaskEmptyState destination={destination} searching={!!query.trim()} filtered={project !== 'all' || priority !== 'all' || status !== 'all'} calendarStatus={!calendarEnabled ? 'ready' : calendar.error ? 'unavailable' : calendar.state ? 'ready' : 'loading'} clearFilters={() => { setQuery(''); setProject('all'); setPriority('all'); setStatus('all'); setHidden(allVisible); resetSelection(); }}/>;
  const group = (title: string, children: ReactNode[], collapsible = false, progress?: string) => {
    if (collapsible && !children.length) return null;
    return <section className="task-group" key={title} aria-label={title}>
      {collapsible && !selecting ? (
        <details open>
          <summary><ChevronDown size={15}/><h2>{title}</h2><span className="count">{children.length}</span></summary>
          {children}
        </details>
      ) : <>
        <div className="task-group-heading">
          <h2 className={dailyHistory && title === 'Daily History' ? 'sr-only' : undefined}>{title}</h2>
          <span className="count">{progress ?? children.length}</span>
        </div>
        {children.length ? children : emptyState(title)}
      </>}
    </section>;
  };
  const scheduledEvents = calendarRows.filter(row => row.last >= today && (row.event.interval.kind !== 'instant' || Date.parse(row.event.interval.end) >= clock));
  const seriesSeen = new Set<string>();
  const nextEvents = scheduledEvents.filter(row => { const id = row.repeatKey ?? (row.localId && row.group !== 'One-offs' ? row.localId : row.key); if (seriesSeen.has(id)) return false; seriesSeen.add(id); return true; });
  const global = !dailyHistory && query.trim().length > 0;
  const includeCompleted = !dailyHistory && !trash && (global || view === 'Completed');
  const liveKeys = new Set(global ? nextEvents.map(row => JSON.stringify([row.event.sourceId, row.event.id])) : []);
  const completedEvents = !includeCompleted ? [] : completion.records
    .filter(r => completion.value(r.target).done && !liveKeys.has(JSON.stringify([r.target.sourceId, r.target.eventId])))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(record => {
      const dates = eventDates(record.event.interval, snapshot.layout.value.timezone);
      const row: CalendarTaskRow = { key: `${record.event.sourceId}:${record.event.id}`, event: { ...record.event, notes: '', location: '', status: 'confirmed' }, date: dates.first, last: dates.last, group: 'One-offs', localId: record.localId, originalDate: record.originalDate, projectId: record.projectId };
      return { record, row };
    }).filter(({ row }) => matchesEvent(row));
  const remaining = day ? [day.todos.more, day.routines.more] :
    [Math.max(0, rows.length - limit), Math.max(0, completedEvents.length - limit)];
  const hiddenCount = remaining[0] + remaining[1];
  const nextCount = Math.min(50, remaining[0]) + Math.min(50, remaining[1]);
  const toggleFinished = (list: keyof typeof hidden) => status !== 'all' ? undefined : () => {
    setHidden(previous => ({ ...previous, [list]: !previous[list] }));
  };
  return <main className="page-scroll tasks-page tasks-workspace" data-reorder-scroll>
    <header className="task-page-heading">
      <div className="task-heading">
        <h1>{trash ? 'Trash' : dailyHistory ? 'Daily History' : view === 'Completed' ? 'Completed Tasks' : view === 'Scheduled' ? 'Upcoming' : view}</h1>
        <button className="compact-action task-date" onClick={openCalendar} title="Open Calendar" aria-label="Open Calendar" aria-describedby="task-date">
          <CalendarDays size={16}/><time id="task-date" dateTime={today}>{headingDate.format(new Date(today + 'T12:00:00Z'))}</time>
        </button>
      </div>
      <TaskTools searchInput={searchInput} query={query} filters={<TaskFilters view={dailyHistory ? 'Daily History' : view} chooseView={value => { if (value === 'Daily History') openDailyHistory(); else if (value === 'Trash') { setTrash(true); setDailyHistory(false); resetSelection(); } else chooseView(value as TaskDestination); }} snapshot={snapshot} project={project} status={status} priority={priority} sort={sort} trash={trash} selecting={selecting} setProject={value => { setProject(value); resetSelection(); }} setStatus={value => { setStatus(value); setHidden(allVisible); resetSelection(); }} setPriority={value => { setPriority(value); resetSelection(); }} setSort={setSort} setTrash={value => { setTrash(value); if (value) { setDailyHistory(false); saveLocal('e3:task-view', view); } resetSelection(); }} setSelecting={value => { setSelecting(value); setSelected(new Map()); }}/>} search={<label className="task-search"><Search size={18}/><input ref={searchInput} aria-label={dailyHistory && !trash ? 'Search daily history' : 'Search tasks'} aria-keyshortcuts="/ Escape" placeholder={dailyHistory && !trash ? 'Search daily history… (/)' : 'Search all tasks… (/)'} value={query} onChange={e => { setQuery(e.target.value); resetSelection(); }} onKeyDown={e => handleTaskSearchEscape(e, query, () => { setQuery(''); resetSelection(); })}/>{query && <button className="icon-button" aria-label="Clear task search" title="Clear search (Esc)" onClick={() => { setQuery(''); resetSelection(); searchInput.current?.focus(); }}><X size={15}/></button>}</label>} add={<form className="task-quick-add" onSubmit={e => { e.preventDefault(); void addQuick(); }}><Plus size={18}/><input aria-label="Quick task title" placeholder={view === 'Today' ? 'Add a task for today…' : 'Add a task…'} maxLength={300} value={quick.title} disabled={busy} onChange={e => { const next = { ...quick, title: e.target.value }; setQuick(next); if (!saveLocal(quickKey, next)) setQuickError('This writing could not be saved on this device.'); }}/><button type="submit" disabled={busy || !quick.title.trim()}>Add</button><ComposerMenu label="Task creation options" icon={<ChevronDown size={14}/>} className="task-inline-create-options" align="right" placement="below" kind="menu">{close => <div className="task-filter-picker"><button type="button" role="menuitem" disabled={busy} onClick={() => { close(); editTask(quickTask()); }}>Task Details</button><button type="button" role="menuitem" disabled={busy} onClick={() => { close(); newRoutine(); }}><RefreshCw size={16}/>Repeating Task</button></div>}</ComposerMenu></form>}/>
    </header>
    {(daily.error || daily.kept) && <div className="notice warning" role="status">
      <span>{daily.error || 'Your order is awaiting confirmation.'}</span>
      {daily.kept && !daily.foreign && <button disabled={daily.busy} onClick={() => daily.kept?.conflict ? daily.review() : void daily.run()}>
        {daily.kept.conflict ? 'Review Kept Order' : 'Save Kept Order'}
      </button>}
      {(daily.kept?.conflict || daily.foreign) && <button disabled={daily.busy} onClick={daily.discard}>Use Saved Order</button>}
    </div>}
    {completion.error && <div className="notice warning" role="alert"><span>{completion.error}</span>{completion.pending && <button onClick={() => void completion.retry()}>Retry Completion</button>}</div>}
    {(calendarError || (!dailyHistory && calendar.error)) && <p className="notice warning" role="alert">{calendarError || calendar.error}</p>}
    <div className="task-content-layout"><div className="task-content-main">
    <section className="card task-board task-list" aria-label={trash ? 'Trash' : dailyHistory ? 'Daily History' : global ? 'Search results' : view}>
      {quickError && <p role="alert">{quickError}</p>}
      {selecting && <div className="task-bulk">
        <label>
          <input type="checkbox" aria-label="Select visible tasks" disabled={!shown.length || busy}
            ref={node => { if (node) node.indeterminate = selectedTasks.length > 0 && selectedTasks.length < shown.length; }}
            checked={shown.length > 0 && shown.length === selectedTasks.length}
            onChange={e => setSelected(new Map(e.target.checked ? shown.map(t => [t.id, t.revision]) : []))}/>
          {selectedTasks.length} selected
        </label>
        <select aria-label="Action for selected tasks" value="" disabled={busy || !selectedTasks.length || selectedTasks.length > 500}
          onChange={e => { if (e.target.value) void batch(e.target.value); }}>
          <option value="">Choose action…</option>{trash ? <option value="restore">Restore Tasks</option> : <><option value="complete">Complete</option>
            <option value="reopen">Mark ready</option>
            <option value="today">Plan Today</option>
            <option value="tomorrow">Plan Tomorrow</option>
            <option value="anytime" disabled={!canMoveAnytime}>Move to Anytime</option>
            <option value="high">High Priority</option>
            <option value="trash">Move To Trash</option></>}
        </select>
        <button type="button" className="text-button" aria-label="Cancel selection" onClick={cancelSelection}>Cancel</button>
        {selectedTasks.length > 500 && <span role="status">Select up to 500 tasks at a time.</span>}
      </div>}
      <span className="sr-only" role="status">{todos.announcement}</span>
      <span className="sr-only" role="status">{recurring.announcement}</span>
      {dailyHistory && !trash ? <>
        <p className="task-history-description">Past daily occurrences keep their original date and status. Incomplete occurrences stay here without carrying forward.</p>
        {group('Daily History', shown.map(renderTask), false, `${rows.length} occurrences`)}
      </> : global || trash || view === 'Completed' ? group(
        trash ? 'Trash' : global ? 'Search Results · All Tasks' : 'Completed Tasks', [
          ...shown.map(renderTask),
          ...(!trash && global ? routines.map(renderRoutine) : []),
          ...(!trash && global ? nextEvents.map(row => renderEvent(row)) : []),
          ...completedEvents.slice(0, limit).map(({ row, record }) => renderEvent(row, record))
        ]
      ) : day ? <div className="task-today-groups">
        {!rows.length && !calendarRows.length && <div className="today-empty">
          <NovaAppMark choice={snapshot.layout.value.appIcon ?? 'red'} width={62} height={62}/>
          {emptyState('Today')}
        </div>}
        <TodayList title="To-Do" group={day.todos} toggle={toggleFinished('todos')}>
          {todos.tasks.map(renderTask)}
          {day.todos.events.map(row => renderEvent(row))}
        </TodayList>
        <TodayList title="Daily Routines" group={day.routines} toggle={toggleFinished('routines')}>
          {recurring.tasks.map(renderTask)}
          {day.routines.events.map(row => renderEvent(row))}
        </TodayList>
      </div> : view === 'Scheduled' ? <>
        {group('One-Offs', [...shown.map(renderTask), ...nextEvents.filter(e => e.group === 'One-offs').map(row => renderEvent(row))], true)}
        {cadenceGroups.map(name => group(name === 'Every two weeks' ? 'Every Two Weeks' : name, [...routines.filter(r => cadenceGroup(r.value) === name).map(renderRoutine), ...nextEvents.filter(e => e.group === name).map(row => renderEvent(row))], true))}
        {!rows.length && !routines.length && !nextEvents.length && emptyState('Scheduled')}
      </> : group(view, shown.map(renderTask))}
      {hiddenCount > 0 && <button className="task-show-more" onClick={() => setLimit(limit + 50)}>Show {nextCount} more · {hiddenCount} remaining</button>}
    </section>
    {!trash && !dailyHistory && view === 'Scheduled' && <div className="task-calendar-range"><span>Calendar dates · {taskDateLabel(calendarFrom, today)}–{taskDateLabel(addDays(calendarFrom, 59), today)}</span><button aria-label="Previous calendar dates" disabled={!calendarOffset} onClick={() => setCalendarOffset(calendarOffset - 1)}>Previous</button><button aria-label="Next calendar dates" onClick={() => setCalendarOffset(calendarOffset + 1)}>Next</button></div>}
    {!dailyHistory && calendar.state && (calendar.state.eventsLimited || calendar.state.sources.some(s => s.selected && ['stale', 'unavailable'].includes(s.state))) && <p className="metadata">Some calendar dates are still syncing. <button className="text-button" onClick={openCalendar}>Open Calendar</button></p>}
    </div></div>
    {routine && <RoutineEditor key={routine.id} routine={routine} snapshot={snapshot} close={() => setRoutine(null)} saved={(_confirmed, clean) => { if (clean) { if (routine.quickSource?.id === quick.id && routine.quickSource.title === quick.title) { const next = blankQuick(); setQuick(next); saveLocal(quickKey, next); } setRoutine(current => current === routine ? null : current); } void refresh(); }}/>}
  </main>;
}
