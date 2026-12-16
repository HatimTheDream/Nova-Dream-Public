import { useEffect, useRef, useState } from 'react';
import type { Snapshot, Entity, Task } from '../../../packages/domain/contracts';
import type { ApprovalState } from '../../../packages/domain/approvals';
import type { AssignmentState } from '../../../packages/domain/assignments';
import { dayInZone } from '../../../packages/domain/tasks';
import { addDays, type CalendarState } from '../../../packages/domain/calendar';
import { taskBlockers } from '../../../packages/domain/task-presentation';
import { defaultMascotAppearance, defaultPortrait } from '../../../packages/domain/mascot-appearance';
import { SquareLynx } from './nova/square-lynx/SquareLynx';
import { ArrowRight, CalendarDays, CheckSquare2, Clock3, FileText, MailOpen, Shield } from './icons';
import { createCalendarSync } from './calendar-sync';
import { calendarWindowIdentity } from './calendar-window';
import { keepCalendarTarget, keepProviderCalendarTarget } from './calendar-target';
import { request } from './api';
import { canResume, readReplyShelf, type ReplyResume } from './dreamclaw/reply-resume';
import { keepInboxTarget } from './inbox-target';
import type { AccountsState } from '../../../packages/domain/accounts';
import type { homeTodayState } from './home-today-state';
import { appointments, chooseFocus, clock, focusAppointments, needsOwner, type Appointment } from './today-focus';
import './today-focus.css';
import { DayBrief } from './DayBrief';
import { readDay, nextBoundary, prepareFor } from './day-brief';
import type { HomeTaskActions } from './HomeToday';
import { useRecentTaskHelp } from './RecentTaskHelp';
import { TaskHelpPanel } from './TaskHelpPanel';
import { followReplies } from './reply-wait';
import { useReplyWaits } from './ReplyWait';
import { useReplyLinks } from './useReplyLinks';

export type TodayRoutes = {
  calendar: (prepare: () => void) => void;
  inbox?: (prepare: () => void) => void;
  draft?: (id: string) => void;
  assignment?: (id: string, attempt: string) => void;
};
type Props = { snapshot: Snapshot; now: number; today: ReturnType<typeof homeTodayState>;
  editTask: (task: Entity<Task>) => void; routes: TodayRoutes; actions?: HomeTaskActions; pendingPlan?: string[] };
type Reviews = { state: ApprovalState; attempts: AssignmentState['attempts'] };
const guide = { ...defaultMascotAppearance, portrait: defaultPortrait };
async function readDecisions(signal: AbortSignal): Promise<Reviews> {
  const state = await request<ApprovalState>('assignments/approvals', undefined, signal);
  if (!state.items.some(i => i.snapshot.status === 'pending' || i.action?.state === 'unknown')) return { state, attempts: [] };
  const { attempts } = await request<AssignmentState>('assignments/state', undefined, signal);
  return { state, attempts };
}

export function TodayFocus({ snapshot, now, today, editTask, routes, actions, pendingPlan = [] }: Props) {
  const { epoch, deviceId } = snapshot, { timezone, date } = today;
  const [calendar, setCalendar] = useState<CalendarState | null>();
  const calendarRead = useRef(0);
  const recheck = async (signal: AbortSignal) => {
    const read = ++calendarRead.current;
    const state = await createCalendarSync(epoch, deviceId).read({ from: date, to: addDays(date, 1), timezone }, signal);
    return { state, publish() {
      if (signal.aborted || read !== calendarRead.current || state.epoch !== epoch || state.deviceId !== deviceId ||
          state.range.from !== date || state.range.to !== addDays(date, 1) || state.range.timezone !== timezone) return false;
      setCalendar(state);
      return true;
    } };
  };
  const [reviews, setReviews] = useState<Reviews | null>();
  const [shelf, setReplies] = useState<ReturnType<typeof readReplyShelf>>([]);
  const [more, setMore] = useState(false);
  const [explain, setExplain] = useState(false);
  const [problem, setProblem] = useState('');
  const pending = useRef(0);
  const minute = Math.floor(now / 60000);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  const { links, update } = useReplyWaits(snapshot, today);
  const inboxEnabled = !!routes.inbox;
  const shared = useReplyLinks(snapshot, inboxEnabled);
  const reviewEnabled = !!routes.assignment && !!snapshot.capabilities.assistant;
  useEffect(() => {
    const controller = new AbortController(), signal = controller.signal;
    if (visible && !document.hidden) {
      const reading = recheck(signal);
      const read = calendarRead.current;
      void reading.then(result => {
        if (!result.publish() && !signal.aborted && read === calendarRead.current) setCalendar(null);
      }).catch(() => { if (!signal.aborted && read === calendarRead.current) setCalendar(null); });
      if (inboxEnabled) void calendarWindowIdentity().then(async identity => {
        if (signal.aborted) return;
        const shelf = readReplyShelf(epoch, deviceId, identity, true)
          .filter(r => !r.confirmed || links.some(i => i.receipt === r.receipt));
        const accounts = shelf.length ? await request<AccountsState>('accounts', undefined, signal) : undefined;
        if (!signal.aborted) setReplies(accounts ? shelf.filter(r => canResume(r.pointer, accounts)) : []);
      }).catch(() => { if (!signal.aborted) setReplies([]); });
      if (reviewEnabled) void readDecisions(signal)
        .then(value => { if (!signal.aborted) setReviews(value); })
        .catch(() => { if (!signal.aborted) setReviews(null); });
    }
    return () => { controller.abort(); pending.current++; calendarRead.current++; };
  }, [date, timezone, epoch, deviceId, reviewEnabled, inboxEnabled, minute, visible]);
  const agenda = calendar && calendar.epoch === epoch && calendar.deviceId === deviceId &&
    calendar.range.from === date && calendar.range.timezone === timezone ? appointments(calendar, now) : [];
  const owner = reviewEnabled && reviews ? needsOwner(reviews.state, reviews.attempts, epoch, now) : [];
  const { ready, visible: replies, linked } = followReplies(today, now, inboxEnabled ? shelf : [], links, shared.list?.links);
  const day = readDay(calendar, snapshot, today, now);
  const focus = chooseFocus({ ...today, ready }, snapshot, now, agenda, nextBoundary(day, now));
  const { first, next, waiting, draft, available } = focus;
  const primary = owner.find(item => !item.uncertain && item.expires - now <= 15 * 60000);
  const {current, remaining, others} = focusAppointments(agenda, now, !!primary);
  const prep = primary || current ? undefined : prepareFor(day, focus, now);
  const prepEvent = prep && others.find(i => JSON.stringify([i.event.sourceId, i.event.id, i.start]) === prep.key);
  const deferred = prep?.task ? focus.deferred.filter(i => i.task !== prep.task) : focus.deferred;
  const firstTask = primary || current || prep ? undefined : first;
  const following = primary || current || prep ? first : next;
  const activeRows = remaining.slice(0, 2), laterEvents = [...remaining.slice(activeRows.length), ...others.filter(e => e !== prepEvent)];
  const nextEvents = activeRows.length ? [] : laterEvents.slice(0, 1);
  const moreEvents = laterEvents.slice(nextEvents.length);
  const eventFirst = !current && !primary && nextEvents[0] && following && (following.deadline === undefined || following.deadline > nextEvents[0].end) &&
    (nextEvents[0].start - now) / 60000 <
    (firstTask?.minutes ?? 0) + (following.minutes ?? Infinity) + 5;
  const dueDuring = current && following?.deadline !== undefined && following.deadline >= now && following.deadline <= current.end;
  const dueLabel = following?.deadline !== undefined && (dueDuring || current && following.deadline >= now && following.deadline - now <= 3_600_000)
    ? 'Due at ' + clock(following.deadline, timezone) : undefined;
  const leadReply = linked.find(i => i.task === firstTask?.task);
  const otherLinks = linked.filter(i => i !== leadReply).sort((a,b) =>
    Number(b.task === following?.task) - Number(a.task === following?.task) ||
    Number(a.waiting) - Number(b.waiting) || (a.due ?? Infinity) - (b.due ?? Infinity));
  const recent = useRecentTaskHelp(snapshot, minute, visible, firstTask?.task.id, following?.task.id ?? deferred[0]?.task.id,
    new Set(linked.map(i => i.task.id)));
  const reason = primary ? `${primary.agent} needs a decision by ${clock(primary.expires, timezone)}.`
    : current ? [clock(current.start, timezone) + ' – ' + clock(current.end, timezone), current.event.location].filter(Boolean).join(' · ')
    : prep ? `Starts at ${clock(prep.start, timezone)}. There’s time to get ready before you begin.` : firstTask?.reason;
  const title = primary?.title ?? prep?.title ?? (current ? current.event.title || 'Calendar Event' : firstTask?.task.value.title);
  const minutes = firstTask?.minutes;
  const reviewRows = owner.filter(i => i.id !== primary?.id);
  const go = async (entry: Appointment) => {
    const token = ++pending.current;
    try {
      const { id } = await calendarWindowIdentity();
      if (pending.current !== token || !calendar) return;
      routes.calendar(() => {
        if (entry.local) keepCalendarTarget(deviceId, id, entry.local.id, entry.local.originalDate);
        else if (entry.generation) keepProviderCalendarTarget(deviceId, id, { epoch, sourceId: entry.event.sourceId,
          generation: entry.generation, eventId: entry.event.id, date, range: calendar.range });
      });
    } catch (error) {
      if (pending.current === token) setProblem(error instanceof Error ? error.message : 'Open Calendar to review this appointment.');
    }
  };
  const resumeMail = async (pointer: ReplyResume) => {
    const token = ++pending.current;
    try {
      const { id } = await calendarWindowIdentity();
      if (pending.current !== token || pointer.epoch !== epoch) return;
      routes.inbox?.(() => keepInboxTarget(deviceId, id, { epoch, source: pointer.source,
        messageId: pointer.messageId, replyGeneration: pointer.generation }));
    } catch { if (pending.current === token) setProblem('Open Inbox to resume. Your reply stays in the original thread.'); }
  };
  const openDecision = (item: typeof owner[number]) => routes.assignment?.(item.assignmentId, item.attemptId);
  const resumeDraft = draft && routes.draft;
  const pausedCount = waiting.length + reviewRows.length + (resumeDraft ? 1 : 0);
  const extraActive = remaining.length - activeRows.length;
  const laterCount = Math.max(0, otherLinks.length - 1) + Math.max(0, replies.length - 1) + moreEvents.length - extraActive + Math.max(0, deferred.length - (following ? 0 : 1));
  const mainCount = pausedCount + laterCount + extraActive;
  const row = (key: string, tone: string, icon: typeof Clock3, label: string, name: string, subtitle: string, action: () => void) => {
    const Icon = icon;
    return <button key={key} className={`focus-row ${tone}`} onClick={action}>
      <span><Icon size={18}/></span><span><small>{label}</small><strong>{name}</strong>{subtitle && <span>{subtitle}</span>}</span><ArrowRight size={16}/>
    </button>;
  };
  const showEvent = (entry: Appointment) => row('event:' + JSON.stringify([entry.event.sourceId, entry.event.id, entry.start]),
    'sky', CalendarDays, [entry.start <= now && 'Now', clock(entry.start, timezone) + ' – ' + clock(entry.end, timezone),
      entry.event.status === 'tentative' && 'Tentative', entry.cached && 'Last saved'].filter(Boolean).join(' · '),
    entry.event.title || 'Calendar Event', entry.event.location, () => void go(entry));
  const showLater = (entry: typeof deferred[number]) => row('later:' + entry.task.id, 'sky', Clock3,
    'Planned · ' + clock(entry.start, timezone), entry.task.value.title, '', () => editTask(entry.task));
  const showReply = ({ pointer, label }: typeof replies[number]) => row('mail:' + JSON.stringify(pointer.source), 'sky',
    MailOpen, label, pointer.subject || 'Email Reply', '', () => void resumeMail(pointer));
  async function remove(receipt: string) {
    if (shared.list?.links.some(link => link.id === receipt)) {
      setProblem(await shared.save({ action: 'unlink', id: receipt }));
    } else setProblem(update(receipt) ?? '');
  }
  const unlink = (i: typeof linked[number]) => <button type="button" className="reply-unlink" disabled={shared.busy}
    aria-label={'Unlink reply from ' + i.task.value.title} onClick={() => void remove(i.reply.receipt!)}>Unlink</button>;
  const linkedRow = (i: typeof linked[number]) => {
    const { task, reply, waiting, due } = i;
    const deadline = !task.value.due ? '' : ' · Due ' + (due !== undefined && dayInZone(timezone, due) === date ? clock(due, timezone) :
      [task.value.due, task.value.dueTime, task.value.dueTime && task.value.timezone].filter(Boolean).join(' '));
    const label = reply.confirmed ? 'Outcome Confirmed · Review Task' : waiting ? 'Waiting For Reply' : 'Check Reply';
    return <div className="reply-follow" key={reply.receipt}>
      {row('linked:' + reply.receipt, waiting ? 'sky' : 'gold', reply.confirmed ? CheckSquare2 : MailOpen,
        label + deadline, task.value.title, reply.pointer.subject,
        () => reply.confirmed ? editTask(task) : void resumeMail(reply.pointer))}
      {unlink(i)}
    </div>;
  };
  const unavailable = (shared.list?.unavailable ?? []).flatMap(link => {
    const task = snapshot.tasks.find(t => t.id === link.taskId && t.revision === link.revision);
    return task ? [{ link, task }] : [];
  });
  const side = !!(unavailable.length || otherLinks.length || recent || replies.length || following || activeRows.length || nextEvents.length || deferred.length || mainCount || shared.warning || problem || calendar === null || calendar?.eventsLimited || reviews === null);
  if (!title && !side && !today.planned.length && !today.routines.length) return null;
  const excluded = new Set([...pendingPlan, ...linked.map(i => i.task.id), ...unavailable.map(i => i.task.id)]);
  const waitingIds = new Set([...waiting.map(i => i.id), ...linked.filter(i => i.waiting).map(i => i.task.id)]);
  return <div className="today-focus">
    <DayBrief snapshot={snapshot} now={now} day={day} today={today} focus={focus} decisions={owner.length}
      waiting={waitingIds.size} excluded={excluded} actions={actions} linkedRevision={shared.busy ? undefined : shared.list?.revision}
      urgent={!!primary} editTask={editTask} openCalendar={() => routes.calendar(() => {})} recheck={recheck}/>
    {title && <section className="focus-main" aria-label="Next action">
      <div className="focus-identity">
        <SquareLynx appearance={guide} size="roster" accessibility={{ mode: 'decorative' }}/>
        <div><small><b>{primary ? 'Needs You' : current ? 'On Your Calendar' : prep ? 'Up Next' : firstTask?.resume ? 'Resume' : 'Now'}</b>{current ? `${Math.ceil((current.end-now)/60000)} min left` : prep ? `In ${Math.ceil((prep.start-now)/60000)} min` : !!minutes && `${minutes} min${firstTask?.stepOnly ? ' step' : ''}`}</small>
          <h2 dir="auto">{title}</h2></div>
      </div>
      <p>{reason}</p>
      {current && !!remaining.length && <p className="focus-step"><b>{remaining.length + 1} events overlap now.</b> Check which one to attend.</p>}
      {leadReply && <p className="focus-step"><b className="reply-subject" dir="auto">{leadReply.reply.pointer.subject}</b>
        {leadReply.reply.confirmed ? 'You confirmed the outcome. Review the task before marking it done.' :
          'Check for a reply before deciding what to do next.'}</p>}
      {!leadReply && firstTask?.step && <p className="focus-step"><b>{firstTask.done}/{firstTask.total} done</b> {firstTask.step.text}</p>}
      {!!minutes && minutes > available && !day.blocks.some(b => b.start <= now && b.task === firstTask?.task) && <p>{available === 0 ? 'Check the current commitment before starting.' : `Only ${available} min until your next commitment. Start with a short step.`}</p>}
      <div className="focus-controls">
        <button className="focus-start" onClick={() => primary ? openDecision(primary) : current ? void go(current) :
          prep?.task ? editTask(prep.task) : prepEvent ? void go(prepEvent) : prep ? routes.calendar(() => {}) :
          leadReply && !leadReply.reply.confirmed ? void resumeMail(leadReply.reply.pointer) : firstTask && editTask(firstTask.task)}>
          {primary ? 'Review Request' : current || prepEvent ? 'Open Event' : prep ? (prep.task ? 'Open Task' : 'Open Calendar') : leadReply ?
            (leadReply.reply.confirmed ? 'Review Task' : 'Check Reply') : firstTask?.resume ? 'Resume Task' : 'Open Task'}<ArrowRight size={17}/>
        </button>
        <button aria-expanded={explain} onClick={() => setExplain(!explain)}>Why This First?</button>
        {leadReply && unlink(leadReply)}
      </div>
      {explain && <p className="focus-note">{primary ? 'This request expires within 15 minutes. Review it in the original assignment before deciding.' :
        current ? 'This confirmed event is on your calendar now. Overlapping events appear in order of their end time. Your task order stays the same.' :
        prep ? 'There isn’t room for a full estimated task and five minutes to switch. The next commitment is already in your plan.' :
        'I check close deadlines, overdue tasks and reserved time first. In a short gap, I favor work that fits with five minutes to switch. Otherwise I resume unfinished work. Your order breaks ties.'}</p>}
      {!leadReply && firstTask && <TaskHelpPanel key={JSON.stringify([snapshot.epoch,firstTask.task.id,firstTask.task.revision])}
        task={firstTask.task} snapshot={snapshot} minute={minute}/>}
    </section>}
    {side && <section className="focus-agenda" aria-label="Day overview">
      <h2>{activeRows.length ? (current ? 'Schedule Conflict' : 'On Your Calendar Now') : dueDuring ? 'Due During This Event' : following || nextEvents.length || deferred.length ? 'Coming Up' : 'Check In'}</h2>
      {activeRows.map(showEvent)}
      {eventFirst && nextEvents.map(showEvent)}
      {otherLinks.slice(0,1).map(linkedRow)}
      {following && !linked.some(i => i.task === following.task) && row('next', dueDuring ? 'gold' : 'leaf', dueDuring ? Clock3 : CheckSquare2,
        [dueLabel ?? (following.resume ? 'Resume' : 'Next'), following.minutes && following.minutes + (following.stepOnly ? ' min step' : ' min')].filter(Boolean).join(' · '),
        following.task.value.title, following.step?.text ?? '', () => editTask(following.task))}
      {!following && deferred.slice(0, 1).map(showLater)}
      {recent}
      {!eventFirst && nextEvents.map(showEvent)}
      {reviewRows.map(i => row('review:' + i.id, 'gold', Shield, i.uncertain ? 'Check Status' : 'Needs You · ' + clock(i.expires, timezone), i.title, i.agent, () => openDecision(i)))}
      {replies.slice(0,1).map(showReply)}
      {resumeDraft && row('draft', 'leaf', FileText, 'Resume Draft', draft.value.title.trim() || 'Assistant Draft', '', () => resumeDraft(draft.id))}
      {(!!waiting.length || !!laterCount || !!extraActive) && <button className="focus-more" aria-expanded={more} onClick={() => setMore(!more)}>
        {[extraActive && `${extraActive} more now`, waiting.length && `${waiting.length} ${linked.length ? 'more waiting' : 'waiting'}`, laterCount && `${laterCount} later`].filter(Boolean).join(' · ')}<span>{more ? 'Hide' : 'Show'}</span></button>}
      {more && <>
        {moreEvents.slice(0,extraActive).map(showEvent)}
        {otherLinks.slice(1).map(linkedRow)}
        {replies.slice(1).map(showReply)}
        {waiting.map(task => row('wait:' + task.id, 'gold', Clock3, 'Waiting', task.value.title,
          task.value.waitReason || taskBlockers(task.value, snapshot.tasks).join(' · ') || 'On hold', () => editTask(task)))}
        {moreEvents.slice(extraActive).map(showEvent)}
        {deferred.slice(following ? 0 : 1).map(showLater)}
      </>}
      {(calendar === null || calendar?.eventsLimited) && <button className="focus-more" onClick={() => routes.calendar(() => {})}>
        {calendar ? 'Some events are missing' : 'Schedule unavailable'} · Open Calendar</button>}
      {reviews === null && <p>Approval status unavailable.</p>}
      {unavailable.length > 0 && <details className="reply-unavailable">
        <summary>{unavailable.length} {unavailable.length === 1 ? 'Follow-Up Needs' : 'Follow-Ups Need'} Review</summary>
        <p>Check the original mail connection or unlink the task. Your task stays open.</p>
        {unavailable.map(({ link, task }) => <div className="reply-follow" key={link.id}>
          <strong dir="auto">{task.value.title}</strong>
          <button type="button" className="reply-unlink" disabled={shared.busy} aria-label={'Unlink unavailable reply from ' + task.value.title}
            onClick={() => void shared.save({ action: 'unlink', id: link.id }).then(setProblem)}>Unlink</button>
        </div>)}
      </details>}
      {problem && <p role="alert">{problem}</p>}
      {shared.warning && <p role="status">{shared.warning} <button type="button" onClick={() => void shared.refresh()}>Retry</button></p>}
    </section>}
  </div>;
}
