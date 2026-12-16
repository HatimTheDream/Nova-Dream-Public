import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import clsx from 'clsx';
import { useCalendarStore } from '@dreamclaw/stores/calendarStore';
import { daysInMonth, eventsForDate, filterCalendarEvents, firstDayOffset, getDayName, getWeekOrder, toDateStr } from './calendarUtils';
import { getEventColor } from './calendarUtils';
import type { CalendarEvent } from './calendarTypes';
import { compactMonth, monthEventGeometry, monthEventLayout, monthFocusIndex } from '../../../calendar-month-layout';

interface MonthViewProps {
  onDateClick: (date: Date) => void;
  onEventClick: (event: CalendarEvent) => void;
}

interface MonthCell {
  date: Date;
  dateStr: string;
  day: number;
  isOtherMonth: boolean;
  isToday: boolean;
}

function buildGregorianCells(year: number, month: number, weekStart: number): MonthCell[] {
  const offset = firstDayOffset(year, month, weekStart);
  const start = new Date(year, month, 1 - offset);
  const today = toDateStr(new Date());
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const dateStr = toDateStr(date);
    return { date, dateStr, day: date.getDate(), isOtherMonth: date.getMonth() !== month, isToday: dateStr === today };
  });
}

/** Short phone layouts may put the agenda below the fold. Move only this
 * scroller on activation, never on keyboard exploration or background sync. */
function revealAgenda(source: HTMLButtonElement, keyboard: boolean) {
  const pane = source.closest<HTMLElement>('.dc-calendar-layout');
  if (!pane || !pane.isConnected || !pane.clientHeight || source.getAttribute('aria-pressed') !== 'true') return;
  const day = pane.querySelector<HTMLElement>('#calendar-day-agenda');
  if (!day) return;
  const first = day.querySelector('.dc-calendar-agenda-event') ?? day;
  const bounds = pane.getBoundingClientRect(), start = day.getBoundingClientRect().top;
  const clipped = first.getBoundingClientRect().bottom + 8 - bounds.bottom;
  const keep = (keyboard ? source.getBoundingClientRect().top : start) - bounds.top;
  if (clipped > 0 && keep > 0) pane.scrollTop += Math.ceil(Math.min(keep, clipped));
}

export function MonthView({ onDateClick, onEventClick }: MonthViewProps) {
  const { selectedDate, events, operationalEvents, settings, filter, setView } = useCalendarStore();
  const gridRef = useRef<HTMLDivElement>(null);
  const eventArea = useRef<HTMLDivElement>(null);
  const [eventHeight, setEventHeight] = useState(0);
  const [compact, setCompact] = useState(false);
  const [cursor, setCursor] = useState<{ selection: string; date: string }>();
  const year = selectedDate.getFullYear();
  const month = selectedDate.getMonth();
  const selected = toDateStr(selectedDate);
  const cells = useMemo(() => buildGregorianCells(year, month, settings.weekStartDay), [year, month, settings.weekStartDay]);
  useLayoutEffect(() => {
    const area = eventArea.current;
    const grid = gridRef.current;
    if (!area || !grid) return;
    const measure = () => {
      setEventHeight(area.getBoundingClientRect().height);
      setCompact(compactMonth(grid.clientWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [cells]);
  const weekdayHeaders = useMemo(
    () => getWeekOrder(settings.weekStartDay).map(day => ({
      name: getDayName(day, 'en-US', 'short'), full: getDayName(day, 'en-US', 'long'),
    })),
    [settings.weekStartDay],
  );
  const filteredEvents = useMemo(
    () => filterCalendarEvents([...events, ...operationalEvents], filter),
    [events, operationalEvents, filter],
  );

  const active = cursor?.selection === selected && cells.some(cell => cell.dateStr === cursor.date)
    ? cursor.date : selected;
  const tabStop = cells.some(cell => cell.dateStr === active) ? active : cells[0]?.dateStr;

  const moveFocus = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    const nextIndex = monthFocusIndex(index, event.key, cells.length);
    if (nextIndex === undefined) return;
    event.preventDefault();
    const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>('[data-calendar-day]');
    buttons?.[nextIndex]?.focus();
  };

  return (
    <section role="grid" data-month-counts={compact || undefined} className="flex min-h-0 flex-1 flex-col overflow-hidden" aria-label={`${new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', calendar: 'gregory' }).format(selectedDate)} calendar`} dir="ltr">
      <div className="grid shrink-0 grid-cols-7 border-b border-aegis-border bg-aegis-surface-solid" role="row">
        {weekdayHeaders.map(({ name, full }) => <div key={name} role="columnheader" aria-label={full} className="py-2 text-center text-[10px] font-bold uppercase tracking-[0.08em] text-aegis-text-dim sm:text-[11px]">{name}</div>)}
      </div>
      <div ref={gridRef} role="rowgroup" className="grid min-h-0 flex-1 grid-rows-6 gap-px overflow-hidden bg-aegis-border"
        style={{ '--calendar-event-height': `${monthEventGeometry.event}px`, '--calendar-more-height': `${monthEventGeometry.more}px`, '--calendar-event-gap': `${monthEventGeometry.gap}px` } as CSSProperties}>
        {Array.from({ length: 6 }, (_, week) => <div key={week} role="row" className="grid min-h-0 grid-cols-7 gap-px">
        {cells.slice(week * 7, week * 7 + 7).map((cell, day) => {
          const index = week * 7 + day;
          const dayEvents = eventsForDate(filteredEvents, cell.dateStr);
          const layout = monthEventLayout(compact ? 0 : dayEvents.length, eventHeight);
          const isSelected = cell.dateStr === selected;
          const label = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', calendar: 'gregory' }).format(cell.date);
          const openDay = () => { onDateClick(cell.date); setView('day'); };
          return (
            <div key={cell.dateStr} role="gridcell" aria-selected={isSelected} className={clsx(
              'dc-calendar-month-cell relative flex min-h-0 min-w-0 flex-col bg-aegis-bg p-1 sm:p-1.5',
              cell.isOtherMonth && 'bg-aegis-surface-solid/60',
            )}>
              <button
                type="button"
                data-calendar-day
                tabIndex={cell.dateStr === tabStop ? 0 : -1}
                onFocus={() => setCursor({ selection: selected, date: cell.dateStr })}
                aria-controls={compact ? 'calendar-day-agenda' : undefined}
                aria-label={`${label}, ${dayEvents.length} ${dayEvents.length === 1 ? 'event' : 'events'}${layout.inlineOverflow ? '. Show all events' : ''}`}
                aria-current={cell.isToday ? 'date' : undefined}
                aria-pressed={isSelected}
                data-outside-month={cell.isOtherMonth || undefined}
                onClick={event => {
                  if (layout.inlineOverflow) return openDay();
                  const source = event.currentTarget, keyboard = !event.detail;
                  onDateClick(cell.date);
                  if (compact) requestAnimationFrame(() => revealAgenda(source, keyboard));
                }}
                onKeyDown={(event) => moveFocus(event, index)}
                className="dc-calendar-date"
              >
                <span className="dc-calendar-date-number">{cell.day}</span>
                {compact && <span className="dc-calendar-activity" aria-hidden="true">
                  {dayEvents.length > 0 && <span>{dayEvents.length > 99 ? '99+' : dayEvents.length}</span>}
                </span>}
                {layout.inlineOverflow && <span className="dc-calendar-inline-count" aria-hidden="true">+{layout.hidden}</span>}
              </button>
              <div ref={index === 0 ? eventArea : undefined} className="dc-calendar-month-events">
                {dayEvents.slice(0, layout.visible).map((calendarEvent) => (
                  <button key={calendarEvent.id} type="button" onClick={() => onEventClick(calendarEvent)} aria-label={`${calendarEvent.startTime || 'All day'} · ${calendarEvent.title}`} title={`${calendarEvent.startTime || 'All day'} · ${calendarEvent.title}`}
                    data-calendar-event-id={calendarEvent.id}
                    className="dc-calendar-event-block dc-calendar-month-event preserve-case truncate text-aegis-text transition-[filter] hover:brightness-125"
                    style={{ background: `color-mix(in srgb, ${getEventColor(calendarEvent)} 16%, transparent)`, borderInlineStart: `2px solid ${getEventColor(calendarEvent)}` }}>
                    <span className="hidden lg:inline">{calendarEvent.startTime ? `${calendarEvent.startTime} ` : ''}</span>{calendarEvent.title}
                  </button>
                ))}
                {layout.hidden > 0 && !layout.inlineOverflow && <button type="button" className="dc-calendar-more" onClick={openDay}
                  aria-label={`Show all ${dayEvents.length} events for ${label}`}>+{layout.hidden}<span className="dc-calendar-more-word"> more</span></button>}
              </div>
            </div>
          );
        })}</div>)}
      </div>
      {filteredEvents.length === 0 && <p className="sr-only" role="status">No events visible for this month.</p>}
    </section>
  );
}
