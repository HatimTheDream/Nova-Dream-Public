import { LoadingRing } from '../../../ModuleLoading';
import { calendarDraftKey } from '../../../calendar-edit';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { calendarIsRtl as isRtl } from '@dreamclaw/calendar-i18n';
import {
  AlertCircle,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Layers3,
  Plus,
  RefreshCw,
  Search,
  WifiOff,
} from '@dreamclaw/components/icons';
import clsx from 'clsx';
import { PageTransition } from '@dreamclaw/components/shared/PageTransition';
import { useCalendarEditor, useCalendarStore } from '@dreamclaw/stores/calendarStore';
import { createGregorianMonthRange } from '@dreamclaw/services/calendar/monthQuery';
import { eventsForDate, filterCalendarEvents, toDateStr, calendarPeriodTitle } from './calendarUtils';
import { MonthView } from './MonthView';
import { WeekView } from './WeekView';
import { DayView } from './DayView';
import { EventModal } from './EventModal';
import { eventForDraft } from '@dreamclaw/calendar-editor';
import { UpcomingEvents } from './UpcomingEvents';
import { ALL_SOURCES, SOURCE_META, type CalendarEvent } from './calendarTypes';

const ENGLISH_DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', calendar: 'gregory' });

export default function CalendarPage({ backToReminders }: { backToReminders?: () => void }) {
  const {
    events, operationalEvents, loading, error, selectedDate, view, activeRange, queryState,
    syncMode, lastSyncedAt, sourceStates, filter, host, settings, calendars = [], syncing = false, accountMessages = [],
    setView, setSelectedDate, navigate, goToToday, loadMonth, cancelMonthLoad,
    setFilter,
  } = useCalendarStore();
  const [choosingCalendar, setChoosingCalendar] = useState(false), [calendarChoiceError, setCalendarChoiceError] = useState('');
  const chooseCalendar = async (id: string, selected: boolean) => {
    if (!host.selectCalendar || choosingCalendar) return;
    setChoosingCalendar(true); setCalendarChoiceError('');
    try { await host.selectCalendar(id, selected); }
    catch (error) { setCalendarChoiceError(error instanceof Error ? error.message : 'Calendar visibility could not be saved.'); await loadMonth(undefined, { background: true }); }
    finally { setChoosingCalendar(false); }
  };
  const editor = useCalendarEditor();
  const showModal = editor.open;
  const editingEvent = editor.source ?? (editor.draft?.revision ? eventForDraft(editor.draft) : null);
  const modalDate = selectedDate;

  const selectedRange = useMemo(() => createGregorianMonthRange(selectedDate), [selectedDate.getFullYear(), selectedDate.getMonth()]);

  useEffect(() => {
    void loadMonth(selectedDate);
    return () => { void cancelMonthLoad(); };
  }, [selectedRange.monthKey, loadMonth, cancelMonthLoad]);

  // Operational records and reminders are owned by the Nova Dream host.
  const displayEvents = useMemo(
    () => filterCalendarEvents([...events, ...operationalEvents], filter),
    [events, operationalEvents, filter],
  );
  const sourceCounts = useMemo(() => displayEvents.reduce<Record<string, number>>((counts, event) => {
    counts[event.source] = (counts[event.source] || 0) + 1;
    return counts;
  }, {}), [displayEvents]);
  const visibleSourceOptions = ALL_SOURCES.filter((source) =>
    ['local', 'google', 'microsoft', 'task', 'routines', 'content', 'automation'].includes(source) || sourceCounts[source] > 0,
  );
  const selectedDayEvents = useMemo(
    () => eventsForDate(displayEvents, toDateStr(selectedDate)),
    [displayEvents, selectedDate],
  );

  const emptyDay = loading ? 'Checking this day…' :
    eventsForDate([...events, ...operationalEvents], toDateStr(selectedDate)).some(event => event.status !== 'cancelled')
      ? 'No matches. Check Sources And Filters.'
      : error || queryState === 'partial' || queryState === 'offline-cache'
        ? 'No items visible in the available calendars.' : 'Nothing planned for this day.';

  const handleDateClick = useCallback((date: Date) => {
    setSelectedDate(date);
  }, [setSelectedDate]);
  const handleEventClick = useCallback((event: CalendarEvent) => editor.begin(event), [editor.begin]);
  const handleAddEvent = useCallback((date?: Date) => editor.begin(undefined, date || selectedDate), [editor.begin, selectedDate]);
  const handleCloseModal = editor.close;

  // Single-key commands belong to the focused calendar. The dock, search,
  // section picker and other editors keep their own shortcuts.
  const onCalendarKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey ||
      event.altKey || event.shiftKey || showModal || editor.scopeEvent || editor.providerScope) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target) ||
      target.isContentEditable || target.closest('input,textarea,select,dialog,[role="dialog"],[inert],[hidden],[data-calendar-day],.dc-calendar-week-scroll')) return;
    if (event.key === 'ArrowLeft') navigate(isRtl ? 1 : -1);
    else if (event.key === 'ArrowRight') navigate(isRtl ? -1 : 1);
    else if (event.key === 't') goToToday();
    else if (event.key === 'm') setView('month');
    else if (event.key === 'w') setView('week');
    else if (event.key === 'd') setView('day');
    else if (event.key === 'n' && !event.repeat) handleAddEvent();
    else return;
    event.preventDefault();
  };

  const viewTitle = calendarPeriodTitle(selectedDate,view,settings.weekStartDay);
  const sourceFailures = sourceStates.filter((source) => source.status === 'error').length;

  return (
    <PageTransition className="dc-calendar-page relative h-full min-h-0 overflow-hidden" data-calendar-page>
      <div className="flex h-full min-h-0 flex-col bg-aegis-bg" lang="en" data-calendar-gregorian="true" onKeyDown={onCalendarKey}>
        <header className="dc-calendar-toolbar shrink-0 border-b border-aegis-border bg-aegis-surface-solid px-3 py-3 sm:px-5">
          <div className="dc-calendar-heading">
            <div className="dc-calendar-title"><h1 dir="ltr" aria-live="polite">{viewTitle}</h1>{(syncing||!!lastSyncedAt&&syncMode!=='local-only')&&<p role="status">{syncing?'Syncing Calendars…':`Updated ${new Intl.DateTimeFormat('en-US', {hour:'numeric',minute:'2-digit'}).format(new Date(lastSyncedAt!))}`}</p>}</div>
            <div className="dc-calendar-actions flex items-center gap-2">
              <button type="button" onClick={() => handleAddEvent()} aria-label={editor.draft ? 'Continue Event Draft' : 'New Event'}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-aegis-primary px-3 text-[12px] font-semibold text-aegis-btn-primary-text shadow-sm transition-colors hover:bg-aegis-primary-hover">
                <Plus size={17} /><span className={editor.draft ? undefined : 'calendar-new-label'}>{editor.draft ? 'Continue Draft' : 'New Event'}</span>
              </button>
              <button type="button" onClick={() => void loadMonth(selectedDate, { force: true })} disabled={loading || syncing}
                className="grid h-9 w-9 place-items-center rounded-xl border border-aegis-border bg-aegis-elevated text-aegis-text-muted hover:text-aegis-primary disabled:opacity-50" aria-label="Refresh This Month">
                <RefreshCw size={15} className={loading || syncing ? 'animate-spin motion-reduce:animate-none' : ''} />
              </button>
            </div>
          </div>
          <div className="dc-calendar-controls">
            <div role="group" className="dc-calendar-period-nav flex items-center gap-1.5" aria-label={`Calendar ${view} navigation`}>
              <button type="button" onClick={() => navigate(-1)} aria-label={`Previous ${view}`}
                className="grid h-9 w-9 place-items-center rounded-xl border border-aegis-border bg-aegis-elevated text-aegis-text-muted transition-colors hover:border-aegis-primary/35 hover:text-aegis-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-aegis-primary">
                {isRtl ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
              </button>
              <button type="button" onClick={goToToday}
                className="h-9 rounded-xl border border-aegis-primary/25 bg-aegis-primary-surface px-3 text-[12px] font-semibold text-aegis-primary transition-colors hover:bg-aegis-primary/15">
                Today
              </button>
              <button type="button" onClick={() => navigate(1)} aria-label={`Next ${view}`}
                className="grid h-9 w-9 place-items-center rounded-xl border border-aegis-border bg-aegis-elevated text-aegis-text-muted transition-colors hover:border-aegis-primary/35 hover:text-aegis-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-aegis-primary">
                {isRtl ? <ChevronLeft size={17} /> : <ChevronRight size={17} />}
              </button>
            </div>
              <div role="group" className="dc-calendar-view flex rounded-xl border border-aegis-border bg-aegis-elevated p-1" aria-label="Calendar View">
                {(['day', 'week', 'month'] as const).map((item) => (
                  <button key={item} type="button" onClick={() => setView(item)} aria-pressed={view === item}
                    className={clsx('rounded-lg px-3 py-1.5 text-[11px] font-semibold capitalize transition-colors', view === item ? 'bg-aegis-primary text-aegis-btn-primary-text' : 'text-aegis-text-dim hover:text-aegis-text')}>
                    {item[0].toUpperCase() + item.slice(1)}
                  </button>
                ))}
              </div>
          </div>
        </header>

        {editor.keptDrafts.length>0 && <details className="dc-calendar-kept-drafts"><summary>Other event drafts · {editor.keptDrafts.length}</summary><ul>{editor.keptDrafts.map(draft=><li key={calendarDraftKey(draft)}><button disabled={editor.busy} onClick={()=>editor.resumeKept(calendarDraftKey(draft))}>Continue {draft.originalForm?.title||draft.value.title||'Untitled event'}{draft.originalDate?' · '+draft.originalDate:''}{draft.pending?' · check saved status':''}</button></li>)}</ul></details>}
        {editor.notice && <div role="status" className="border-b border-aegis-border bg-aegis-primary-surface px-4 py-2 text-[12px]">{editor.notice}</div>}
        {(error || queryState === 'partial' || queryState === 'offline-cache') && (
          <div role="status" className={clsx(
            'flex shrink-0 items-center gap-2 border-b px-4 py-2 text-[12px]',
            queryState === 'offline-cache' ? 'border-aegis-primary/20 bg-aegis-primary-surface text-aegis-text-muted' : 'border-[rgb(var(--color-amber-400)/0.25)] bg-[rgb(var(--color-amber-400)/0.08)] text-aegis-text-muted',
          )}>
            {queryState === 'offline-cache' ? <WifiOff size={14} /> : <AlertCircle size={14} />}
            <span className="flex-1">{error || `${sourceFailures} connected source${sourceFailures === 1 ? '' : 's'} could not refresh. Other calendars remain available.`}</span>
            {!loading && <button type="button" onClick={() => void loadMonth(selectedDate, { force: true })} className="font-semibold text-aegis-primary hover:underline">Retry</button>}
          </div>
        )}

        <div data-calendar-view={view} className="dc-calendar-layout grid min-h-0 flex-1 grid-cols-1 overflow-y-auto overflow-x-hidden lg:grid-cols-[minmax(0,1fr)_240px] lg:overflow-hidden">
          <main className="dc-calendar-main relative flex min-h-[500px] min-w-0 flex-col overflow-hidden lg:min-h-0">
            {loading && events.length === 0 ? (
              <div className="grid flex-1 place-items-center"><LoadingRing label="Loading Calendar"/></div>
            ) : view === 'month' ? (
              <MonthView onDateClick={handleDateClick} onEventClick={handleEventClick} />
            ) : view === 'week' ? (
              <WeekView onDateClick={handleDateClick} onEventClick={handleEventClick} />
            ) : (
              <DayView onEventClick={handleEventClick} />
            )}
            {loading && events.length > 0 && <div className="pointer-events-none absolute right-3 top-3"><LoadingRing label="Refreshing Calendar"/></div>}
          </main>

          <aside className="dc-calendar-context grid min-h-0 gap-3 border-t border-aegis-border bg-aegis-surface-solid p-3 sm:grid-cols-2 lg:block lg:overflow-y-auto lg:border-t-0 lg:p-4" style={{ borderInlineStart: '1px solid var(--aegis-border)' }}>
            <section id="calendar-day-agenda" aria-labelledby="selected-day-heading">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 aria-live="polite" id="selected-day-heading" className="text-[12px] font-bold text-aegis-text">{ENGLISH_DAY.format(selectedDate)}</h2>
                  <p className="dc-calendar-day-count" role="status">
                    {selectedDayEvents.length ? `${selectedDayEvents.length} ${selectedDayEvents.length === 1 ? 'item' : 'items'}` : emptyDay}
                  </p>
                </div>
                <button type="button" onClick={() => handleAddEvent(selectedDate)} aria-label={editor.draft ? 'Continue event draft' : 'Add event'} className="dc-calendar-agenda-add text-[11px] font-semibold text-aegis-primary hover:underline">{editor.draft ? 'Continue' : 'Add'}</button>
              </div>
              {selectedDayEvents.length > 0 && (
                <div className="dc-calendar-agenda mt-2 space-y-1.5">
                  {selectedDayEvents.map((event) => (
                    <button key={event.id} type="button" onClick={() => handleEventClick(event)} data-calendar-event-id={event.id} className="dc-calendar-event-block dc-calendar-agenda-event preserve-case block w-full border border-aegis-border bg-aegis-elevated px-3 py-2 text-start">
                      <span className="agenda-time">{event.allDay || !event.startTime ? 'All day' : <>
                        <span>{event.startTime}</span>{event.endTime && <span><span className="sr-only">to </span>{event.endTime}</span>}
                      </>}</span>
                      <span className="agenda-text">
                        <strong dir="auto">{event.title || 'Untitled event'}</strong>
                        <span>{event.source === 'local' ? 'Event' : SOURCE_META[event.source].label}
                          {event.location && <> · <bdi>{event.location}</bdi></>}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <details className="group rounded-xl border border-aegis-border bg-aegis-elevated lg:mt-4">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-[11px] font-semibold text-aegis-text-muted">
                <Layers3 size={14} /><span className="flex-1">Sources And Filters</span><ChevronDown size={13} className="text-aegis-text-dim transition-transform group-open:rotate-180" />
              </summary>
              <div className="border-t border-aegis-border bg-aegis-surface-solid p-3">
                {host.selectCalendar && <div className="mb-3 space-y-2">
                  <p className="text-[11px] font-semibold text-aegis-text">Connected calendars</p>
                  {calendars.map(calendar => <label key={calendar.id} className="flex items-start gap-2 text-[11px] text-aegis-text">
                    <input type="checkbox" className="mt-0.5" checked={calendar.selected} disabled={choosingCalendar || calendar.state === 'unavailable' && !calendar.selected}
                      aria-label={`Show ${calendar.name} (${calendar.accountLabel})`} onChange={event => void chooseCalendar(calendar.id, event.target.checked)}/>
                    <span className="min-w-0"><span className="block break-words">{calendar.name}</span><small className="block break-all text-aegis-text-dim">{calendar.accountLabel}</small>
                      {calendar.state === 'refreshing' ? <small>Syncing…</small> : calendar.message && calendar.state !== 'ready' ? <small className="block text-aegis-text-muted">{calendar.message}</small> : null}</span>
                  </label>)}
                  {accountMessages.filter(account => !calendars.some(calendar => calendar.accountId === account.accountId)).map(account => <p key={account.accountId} className="text-[11px] text-aegis-text-muted">{account.label}: {account.message}</p>)}
                  {calendars.length > 0 && !calendars.some(calendar => calendar.selected) && <p className="text-[11px] text-aegis-text-muted">Choose a calendar to show its events.</p>}
                  {calendarChoiceError && <p role="alert" className="text-[11px] text-aegis-text-muted">{calendarChoiceError}</p>}
                  <button type="button" disabled={loading || syncing || choosingCalendar} onClick={() => void loadMonth(selectedDate, { force: true })} className="text-[11px] font-semibold text-aegis-primary disabled:opacity-50">Refresh Calendar List</button>
                </div>}
                <label className="flex items-center gap-2 rounded-lg border border-aegis-border bg-aegis-elevated px-2.5 py-2">
                  <Search size={13} className="text-aegis-text-dim" />
                  <span className="sr-only">Filter this month</span>
                  <input value={filter.search} onChange={(event) => setFilter({ search: event.target.value })} aria-label="Filter this month" placeholder="Filter this month" className="min-w-0 flex-1 bg-transparent text-[11px] text-aegis-text outline-none" />
                </label>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {visibleSourceOptions.map((source) => {
                    const active = filter.sources.includes(source);
                    const meta = SOURCE_META[source];
                    return (
                      <button key={source} type="button" aria-pressed={active} onClick={() => setFilter({ sources: active ? filter.sources.filter((item) => item !== source) : [...filter.sources, source] })}
                        className={clsx('flex items-center justify-between rounded-lg border px-2 py-1.5 text-[10px]', active ? 'border-aegis-border-hover bg-aegis-primary-surface text-aegis-text' : 'border-transparent text-aegis-text-dim opacity-60')}>
                        <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />{meta.label}</span><span>{sourceCounts[source] || 0}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </details>

            <details className="rounded-xl border border-aegis-border bg-aegis-elevated sm:col-span-2 lg:mt-3">
              <summary className="cursor-pointer list-none px-3 py-2.5 text-[11px] font-semibold text-aegis-text-muted">Later this month</summary>
              <div className="max-h-60 overflow-y-auto border-t border-aegis-border bg-aegis-surface-solid p-2"><UpcomingEvents onEventClick={handleEventClick} maxItems={6} /></div>
            </details>
          </aside>
        </div>

        {showModal && <EventModal key={editor.draft?.id ?? editingEvent?.id ?? "new"} onClose={handleCloseModal} backToReminders={backToReminders} initialDate={modalDate} editEvent={editingEvent} />}
      </div>
    </PageTransition>
  );
}
