import { useEffect, useRef, useState } from 'react';
import type { Snapshot } from '../../../packages/domain/contracts';
import { agentRoutineSchema, type AgentRoutine, type AgentRoutineSave, type AgentRoutineState, type AgentRoutineValue } from '../../../packages/domain/agent-routines';
import { ApiError, readLocal, request, saveLocal } from './api';
import { retainedWindowId } from './useWorkspace';
import { Empty } from './ui';
import { Plus } from './icons';
import { AssignmentReview } from './AssignmentReview';
import { intervalClock, routineWithClock, type RoutineClock } from './agent-routine-clock';
import { routineScheduleFields, routineCron } from './agent-routine-schedule';
import { dayInZone } from '../../../packages/domain/tasks';
import './agent-routines.css';
import { HostSchedulesPanel } from './HostSchedulesPanel';
import { RetainedLocalDrafts } from './retained-local-drafts';
import { agentDraftScope, registerAgentDraftNavigation } from './agent-workspace-navigation';

const dateLabel = (at: number, zone: string) => new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(at);
type Index = { selected: string | null; drafts: string[] };
type Draft = { value: AgentRoutineValue; base: AgentRoutineValue; revision: number; pending?: AgentRoutineSave; intervalStart?: RoutineClock };
const warnBeforeLeaving = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
const routineDrafts = new RetainedLocalDrafts<Draft>({ read: readLocal, write: saveLocal }, unsaved => {
  if (typeof window === 'undefined') return;
  if (unsaved) window.addEventListener('beforeunload', warnBeforeLeaving);
  else window.removeEventListener('beforeunload', warnBeforeLeaving);
});
export function AgentRoutines({ snapshot, openPlan }: { snapshot: Snapshot; openPlan: (id: string, attemptId?: string) => void }) {
  const indexKey = `e3:agent-routines:${snapshot.deviceId}:${snapshot.epoch}:${retainedWindowId}`;
  const [index, setIndex] = useState<Index>(() => readLocal(indexKey) ?? { selected: null, drafts: [] });
  const [state, setState] = useState<AgentRoutineState>(), [error, setError] = useState(''), [archived, setArchived] = useState(false), [detail, setDetail] = useState<string>();
  const [older, setOlder] = useState<AgentRoutineState['history']>([]), [cursor, setCursor] = useState<string | null>();
  const mounted = useRef(true), sequence = useRef(0), selection = useRef(index.selected); selection.current = index.selected;
  const beforeLeave = useRef<(() => boolean) | null>(null);
  useEffect(() => registerAgentDraftNavigation(agentDraftScope(snapshot.epoch, snapshot.deviceId, retainedWindowId), () => !beforeLeave.current || beforeLeave.current()), [indexKey]);
  const load = async () => {
    const id = ++sequence.current, selected = selection.current, next = await request<AgentRoutineState>(`agent-routines/state${selected ? `?routineId=${selected}` : ''}`);
    if (mounted.current && id === sequence.current && selected === selection.current) { setState(next); setError(''); } return next;
  };
  useEffect(() => {
    mounted.current = true; let cancelled = false, timer: ReturnType<typeof setTimeout>; setOlder([]); setCursor(undefined); setState(undefined);
    const poll = async () => { try { if (!cancelled && !document.hidden) await load(); } catch (reason) { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Routines could not load.'); } finally { if (!cancelled) timer = setTimeout(() => void poll(), 5000); } };
    void poll(); return () => { cancelled = true; mounted.current = false; sequence.current++; clearTimeout(timer); };
  }, [index.selected, indexKey]);
  const keep = (next: Index) => { if (next.selected !== index.selected && beforeLeave.current && !beforeLeave.current()) return; if (!saveLocal(indexKey, next)) { setError('Free browser storage before changing this selection. Your writing is kept in this window.'); return; } setIndex(next); };
  const create = () => { const id = crypto.randomUUID(); keep({ selected: id, drafts: [...index.drafts, id] }); };
  const entity = state?.routines.find(r => r.id === index.selected), drafts = index.drafts.filter(id => !state?.routines.some(r => r.id === id));
  const nextCursor = cursor === undefined ? state?.nextCursor : cursor;
  const history = [...(state?.history ?? []), ...older.filter(item => !state?.history.some(current => current.id === item.id))];
  const olderHistory = async () => {
    if (!nextCursor) return; const selected = index.selected, seq = sequence.current;
    try { const next = await request<AgentRoutineState>(`agent-routines/state?before=${nextCursor}${selected ? `&routineId=${selected}` : ''}`); if (mounted.current && sequence.current === seq) { setOlder(current => [...current, ...next.history.filter(item => !current.some(old => old.id === item.id))]); setCursor(next.nextCursor); } }
    catch (reason) { if (mounted.current) setError(reason instanceof Error ? reason.message : 'Earlier history could not load.'); }
  };
  return <><div className="record-toolbar"><p className="metadata">Recurring work uses saved assignment plans. This host must be awake and the Assistant connected.</p><button className="primary" onClick={create}><Plus size={18}/>New routine</button></div>
    {!archived && <HostSchedulesPanel/>}
    <div className="record-filters"><label>Show<select value={archived ? 'archived' : 'current'} onChange={e => setArchived(e.target.value === 'archived')}><option value="current">Current routines</option><option value="archived">Archived routines</option></select></label></div>
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className={`record-workspace${index.selected ? ' has-selection' : ''}`}><section className="record-list" aria-label="Routines">
      {drafts.map((id, n) => <button className="card record-list-item" key={id} aria-pressed={index.selected === id} onClick={() => keep({ ...index, selected: id })}><span><strong>Unfinished routine {n + 1}</strong><small>Kept on this device</small></span></button>)}
      {state?.routines.filter(r => r.value.archived === archived).map(r => <button className="card record-list-item" key={r.id} aria-pressed={index.selected === r.id} onClick={() => keep({ ...index, selected: r.id })}><span><strong>{r.value.name}</strong><small>{snapshot.records?.agent.find(a => a.id === r.agentId)?.value.name ?? 'Saved agent'}</small><small>{r.attention ? 'Needs review' : !r.value.enabled ? 'Paused' : r.deferred ? `Waiting For Wake · Due ${dateLabel(r.deferred.scheduledAt, r.value.timezone)}` : r.nextAt ? `Next · ${dateLabel(r.nextAt, r.value.timezone)}` : 'Schedule finished'} · {r.value.timezone}</small></span></button>)}
      {state && !state.routines.some(r => r.value.archived === archived) && !drafts.length && <div className="card"><Empty title={archived ? 'No archived routines.' : 'Give useful work a rhythm.'}>Choose a saved assignment and a schedule. Each result stays available for review.</Empty></div>}
    </section>{index.selected && state && (entity || drafts.includes(index.selected)) && <RoutineEditor key={`${indexKey}:${index.selected}`} id={index.selected} entity={entity} snapshot={snapshot} reload={load} close={() => keep({ ...index, selected: null })} openPlan={openPlan} beforeLeave={beforeLeave}/>}</div>
    <section className="card routine-history"><div className="section-heading"><h2>{index.selected ? 'Routine history' : 'Recent routine activity'}</h2>{index.selected && <button onClick={() => keep({ ...index, selected: null })}>All activity</button>}</div>
      {history.length ? history.map(item => <article key={item.id}><div><strong>{state?.routines.find(r => r.id === item.routineId)?.value.name ?? 'Saved routine'}</strong><p className="metadata">{new Date(item.scheduledAt).toLocaleString()} · schedule version {item.routineRevision}{item.throughAt && item.throughAt > item.scheduledAt ? ` · elapsed window through ${new Date(item.throughAt).toLocaleString()}` : ''}</p><p>{item.attempt ? item.attempt.state === 'returned' ? 'Result ready for review' : item.attempt.message : item.message}</p></div>{item.attempt && <div className="button-row"><button onClick={() => { if (!beforeLeave.current || beforeLeave.current()) openPlan(item.attempt!.assignmentId, item.attemptId); }}>Open assignment & result</button><button onClick={() => setDetail(item.attemptId)}>Saved inputs</button>{item.attempt.result && <a className="output-download" href={`/api/attachments/${item.attempt.result.file.id}`}>Download full result</a>}</div>}</article>) : !state ? <p className="metadata" role="status">{error ? 'Routine history is unavailable. Reconnecting…' : 'Loading routine history…'}</p> : <Empty title="No scheduled runs yet.">Starts, skipped times, and outcomes will appear here.</Empty>}
      {nextCursor && <button onClick={() => void olderHistory()}>Earlier activity</button>}
    </section>{detail && <AssignmentReview id={detail} close={() => setDetail(undefined)}/>}</>;
}

function RoutineEditor({ id, entity, snapshot, reload, close, openPlan, beforeLeave }: { id: string; entity?: AgentRoutine; snapshot: Snapshot; reload: () => Promise<unknown>; close: () => void; openPlan: (id: string, attemptId?: string) => void; beforeLeave: { current: (() => boolean) | null } }) {
  const key = `e3:agent-routine-draft:${snapshot.deviceId}:${snapshot.epoch}:${id}:${retainedWindowId}`;
  const [draft, setDraft] = useState<Draft>(() => { const initial: AgentRoutineValue = entity?.value ?? { name: '', assignmentId: '', assignmentRevision: 1, projectRevision: null, schedule: { kind: 'cron', expression: '0 9 * * *' }, timezone: snapshot.layout?.value.timezone ?? 'UTC', missed: 'skip', enabled: false, archived: false }; return routineDrafts.read(key) ?? { value: initial, base: initial, revision: entity?.revision ?? 0 }; });
  const draftRef = useRef(draft); draftRef.current = draft;
  const [storageError, setStorageError] = useState(() => routineDrafts.unsaved(key));
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [times, setTimes] = useState<number[]>();
  const [customSchedule, setCustomSchedule] = useState(false);
  const [conflict, setConflict] = useState<AgentRoutine>(); const flight = useRef(false), alive = useRef(true), previewSequence = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const dirty = !!draft.intervalStart || JSON.stringify(draft.value) !== JSON.stringify(draft.base);
  const keep = (next: Draft) => { draftRef.current = next; setDraft(next); const saved = routineDrafts.write(key, next); setStorageError(!saved); if (!saved) setError('Your writing is kept in this window only. Free browser storage before saving or leaving.'); return saved; };
  useEffect(() => { const guard = () => keep(draftRef.current); beforeLeave.current = guard; return () => { if (beforeLeave.current === guard) beforeLeave.current = null; }; }, [key, beforeLeave]);
  useEffect(() => { if (entity && entity.revision !== draft.revision && !dirty && !draft.pending && !busy) { previewSequence.current++; setTimes(undefined); keep({ value: entity.value, base: entity.value, revision: entity.revision }); } }, [entity?.revision]);
  const change = (patch: Partial<AgentRoutineValue>) => {
    previewSequence.current++; setTimes(undefined);
    const intervalStart = patch.schedule && patch.schedule.kind !== draft.value.schedule.kind ? undefined
      : patch.timezone !== undefined && draft.value.schedule.kind === 'every' ? draft.intervalStart ?? intervalClock(draft.value) : draft.intervalStart;
    keep({ ...draft, value: { ...draft.value, ...patch }, intervalStart });
  };
  const value = draft.value, plan = snapshot.records?.assignment.find(p => p.id === value.assignmentId);
  const scheduleFields = routineScheduleFields(value.schedule);
  if (customSchedule && value.schedule.kind === 'cron') scheduleFields.kind = 'cron';
  const clock = draft.intervalStart ?? intervalClock(value);
  const changeClock = (patch: Partial<RoutineClock>) => { previewSequence.current++; setTimes(undefined); keep({ ...draft, intervalStart: { ...clock, ...patch } }); };
  const usePlan = (planId: string) => { const selected = snapshot.records?.assignment.find(p => p.id === planId); if (selected) change({ assignmentId: planId, assignmentRevision: selected.revision, projectRevision: snapshot.projects.find(p => p.id === selected.value.projectId)?.revision ?? null }); };
  const preview = async () => {
    const sequence = ++previewSequence.current;
    try { const parsed = agentRoutineSchema.parse(routineWithClock(value, draft.intervalStart)); const next = await request<{ times: number[] }>('agent-routines/preview', parsed); if (alive.current && sequence === previewSequence.current) { setTimes(next.times); setError(''); } }
    catch (reason) { if (alive.current && sequence === previewSequence.current) setError(reason instanceof Error ? reason.message : 'Schedule could not be checked.'); }
  };
  const save = async (proposal = value) => {
    if (flight.current) return;
    if (!draft.pending) { try { proposal = routineWithClock(proposal, draft.intervalStart); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Review the first run time.'); return; } }
    const parsed = agentRoutineSchema.safeParse(proposal); if (!draft.pending && !parsed.success) { setError(parsed.error.issues.map(i => i.message).join(' ')); return; }
    const pending = draft.pending ?? { requestId: crypto.randomUUID(), epoch: snapshot.epoch, id, expectedRevision: draft.revision, value: parsed.success ? parsed.data : proposal };
    if (!keep({ ...draft, value: pending.value, pending })) return;
    flight.current = true; setBusy(true); setError('');
    try {
      const saved = await request<AgentRoutine>('agent-routines/save', pending), next = { value: saved.value, base: saved.value, revision: saved.revision };
      if (alive.current) keep(next); else routineDrafts.write(key, next);
      await reload();
    } catch (reason) {
      if (alive.current) {
        setError(reason instanceof Error ? reason.message : 'Save is unconfirmed. Reconcile the same request.');
        if (reason instanceof ApiError && [400, 409, 507].includes(reason.status ?? 0)) { keep({ ...draft, value: pending.value, pending: undefined }); if (reason.code === 'routine_changed') setConflict(reason.current as unknown as AgentRoutine); }
      }
    } finally { flight.current = false; if (alive.current) setBusy(false); }
  };
  // An unconfirmed save can itself have advanced the host revision. Its exact
  // retained receipt remains retryable even while a newer snapshot is visible.
  const stale = !draft.pending && entity && entity.revision !== draft.revision;
  return <section className="card record-editor" aria-label="Routine editor"><div className="section-heading"><div><span className="eyebrow">{entity ? `Routine · version ${entity.revision}` : 'New routine'}</span><h2>{value.name || 'A steady rhythm'}</h2></div><button onClick={close}>Keep & close</button></div>
    {entity?.deferred && <p role="status" className="notice">{entity.deferred.message} Original Due Time: {dateLabel(entity.deferred.scheduledAt, entity.value.timezone)}.</p>}{entity?.attention && <p role="status" className="field-error">{entity.attention}</p>}
    <form onSubmit={e => { e.preventDefault(); void save(); }}><fieldset disabled={busy || !!draft.pending || value.archived}>
      <label>Name<input required maxLength={240} value={value.name} onChange={e => change({ name: e.target.value })}/></label>
      <label>Saved assignment<select value={value.assignmentId} onChange={e => usePlan(e.target.value)} required><option value="">Choose an assignment</option>{snapshot.records?.assignment.filter(p => !p.value.archived && p.value.state === 'planned' || p.id === value.assignmentId).map(p => <option value={p.id} key={p.id}>{p.value.title} · version {p.revision}</option>)}</select></label>
      {plan && <div className="button-row"><button type="button" onClick={() => { if (keep(draftRef.current)) openPlan(plan.id); }}>Review assignment</button><span className="metadata">Uses saved version {value.assignmentRevision}; Project version {value.projectRevision ?? 'none'}.</span><button type="button" onClick={() => usePlan(plan.id)}>Use current saved versions</button></div>}
      <div className="record-field-grid"><label>Schedule<select value={scheduleFields.kind} onChange={e => { setCustomSchedule(e.target.value === 'cron'); change({ schedule: e.target.value === 'once' ? { kind: 'once', date: (() => { try { return dayInZone(value.timezone, Date.now() + 86400000); } catch { return ''; } })(), time: '09:00' } : e.target.value === 'every' ? { kind: 'every', minutes: 60, anchor: new Date(Math.ceil((Date.now() + 3600000) / 60000) * 60000).toISOString() } : e.target.value === 'daily' || e.target.value === 'weekly' ? routineCron(scheduleFields.time, e.target.value === 'weekly' ? scheduleFields.weekday : '*') : { kind: 'cron', expression: value.schedule.kind === 'cron' ? value.schedule.expression : '0 9 * * *' } }); }}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="cron">Custom cron</option><option value="every">Every interval</option><option value="once">One time</option></select></label><label>Timezone<input required value={value.timezone} onChange={e => change({ timezone: e.target.value })}/></label></div>
      {(scheduleFields.kind === 'daily' || scheduleFields.kind === 'weekly') && <div className="record-field-grid">{scheduleFields.kind === 'weekly' && <label>Weekday<select value={scheduleFields.weekday} onChange={e => change({ schedule: routineCron(scheduleFields.time, e.target.value) })}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label>}<label>Time<input required type="time" value={scheduleFields.time} onChange={e => { if (e.target.value) change({ schedule: routineCron(e.target.value, scheduleFields.kind === 'weekly' ? scheduleFields.weekday : '*') }); }}/></label></div>}
      {value.schedule.kind === 'cron' && scheduleFields.kind === 'cron' && <label>Cron expression<input required maxLength={200} value={value.schedule.expression} onChange={e => change({ schedule: { kind: 'cron', expression: e.target.value } })}/><small className="metadata">Minute · hour · day · month · weekday. For example, 0 9 * * 1-5 runs at 9:00 on weekdays.</small></label>}
      {value.schedule.kind === 'every' && <div className="record-field-grid"><label>Every (minutes)<input type="number" min={1} max={525600} value={value.schedule.minutes} onChange={e => change({ schedule: { ...value.schedule as Extract<AgentRoutineValue['schedule'], { kind: 'every' }>, minutes: Number(e.target.value) } })}/></label><label>First date<input type="date" required value={clock.date} onChange={e => changeClock({ date: e.target.value, overlap: undefined })}/></label><label>First time<input type="time" required value={clock.time} onChange={e => changeClock({ time: e.target.value, overlap: undefined })}/></label><label>If the clock repeats this time<select value={clock.overlap ?? ''} onChange={e => changeClock({ overlap: e.target.value ? e.target.value as 'earlier' | 'later' : undefined })}><option value="">Require a choice</option><option value="earlier">Earlier occurrence</option><option value="later">Later occurrence</option></select></label><p className="metadata">The first time uses the timezone above. Later runs repeat by elapsed minutes, including when the clocks change.</p></div>}
      {value.schedule.kind === 'once' && <div className="record-field-grid"><label>Date<input type="date" required value={value.schedule.date} onChange={e => change({ schedule: { ...value.schedule as Extract<AgentRoutineValue['schedule'], { kind: 'once' }>, date: e.target.value } })}/></label><label>Time<input type="time" required value={value.schedule.time} onChange={e => change({ schedule: { ...value.schedule as Extract<AgentRoutineValue['schedule'], { kind: 'once' }>, time: e.target.value } })}/></label><label>If the clock repeats this time<select value={value.schedule.overlap ?? ''} onChange={e => change({ schedule: { ...value.schedule as Extract<AgentRoutineValue['schedule'], { kind: 'once' }>, overlap: e.target.value ? e.target.value as 'earlier' | 'later' : undefined } })}><option value="">Require a choice</option><option value="earlier">Earlier occurrence</option><option value="later">Later occurrence</option></select></label></div>}
      <label>When this host misses a run<select value={value.missed} onChange={e => change({ missed: e.target.value as AgentRoutineValue['missed'] })}><option value="skip">Skip missed times</option><option value="latest">Run only the latest missed occurrence</option><option value="review">Pause for my review</option></select></label>
      <p className="metadata">Overlapping work and disconnected Assistant sessions are skipped. Runs use the saved assignment and its agent’s capabilities, which may include tools. Review that assignment before enabling. Results stay here for review; scheduling does not authorize external delivery.</p>
      <label className="routine-enable"><input type="checkbox" checked={value.enabled} onChange={e => change({ enabled: e.target.checked })}/>Enable scheduled assignment runs on this host</label>
      <button type="button" onClick={() => void preview()}>Preview upcoming times</button>{times && <ol className="metadata">{times.map(at => <li key={at}>{dateLabel(at, value.timezone)} · {value.timezone}</li>)}{!times.length && <li>No future occurrence.</li>}</ol>}
    </fieldset>{error && <p role="alert" className="field-error">{error}</p>}
    {(conflict || stale) && <div className="routine-conflict"><p>The saved routine changed. Your edits are kept.</p><button type="button" onClick={() => { const current = conflict ?? entity!; keep({ ...draft, base: current.value, revision: current.revision }); setConflict(undefined); setError('Review your edits against the current saved versions, then save.'); }}>Review my edits against the saved version</button><pre>{JSON.stringify((conflict ?? entity)?.value, null, 2)}</pre></div>}
    <div className="record-editor-footer"><span className="metadata">{storageError ? 'Keep this window open · browser storage is full' : draft.pending ? 'Save unconfirmed · same request kept' : dirty ? 'Edits kept on this device' : !entity ? 'New routine · not saved yet' : entity.value.enabled && entity.deferred ? `Waiting For Wake · Due ${dateLabel(entity.deferred.scheduledAt, entity.value.timezone)}` : entity.nextAt ? `Next · ${dateLabel(entity.nextAt, entity.value.timezone)}` : 'Saved schedule is paused or finished'}</span><div className="button-row"><button type="button" disabled={busy || !!draft.pending} onClick={() => { previewSequence.current++; setTimes(undefined); const kept = entity ? keep({ value: entity.value, base: entity.value, revision: entity.revision }) : keep({ value: draft.base, base: draft.base, revision: draft.revision }); setConflict(undefined); if (kept) setError(''); }}>Discard edits</button><button className="primary" disabled={busy || !!conflict || !!stale || (!draft.pending && value.archived)}>{busy ? 'Saving…' : draft.pending ? 'Reconcile save' : value.enabled ? 'Save & enable' : 'Save paused'}</button></div></div></form>
    {entity && <div className="record-archive-row"><button disabled={busy || !!draft.pending || dirty} onClick={() => void save({ ...value, enabled: false, archived: !value.archived })}>{value.archived ? 'Restore paused' : 'Archive routine'}</button><span className="metadata">Archiving keeps history and results. Stop a running attempt from its assignment.</span></div>}
  </section>;
}
