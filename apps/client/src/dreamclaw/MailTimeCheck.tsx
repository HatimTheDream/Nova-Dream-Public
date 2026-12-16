import { useEffect, useRef, useState } from 'react';
import { calendarRangeSchema } from '../../../../packages/domain/calendar';
import { inspectMailTime, mailRange, mailTimeSchema, type CheckedTime, type WindowResult } from '../../../../packages/domain/mail-time';
import { dayInZone } from '../../../../packages/domain/tasks';
import { createCalendarSync } from '../calendar-sync';
import { CalendarDays } from '../icons';
import { useInboxHost, useInboxWriting } from './inbox-host';
import './mail-time.css';

export function MailConfirmation({ source, reviewId, revision, busy, confirm, label, staleReply, recipients }: {
  source: string; reviewId: string; revision: number; busy: boolean; confirm: (checked?: CheckedTime) => void;
  label: string; staleReply: boolean; recipients: { to: string[]; cc: string[]; bcc: string[] };
}) {
  const { calendarScope, epoch, scopeVersion } = useInboxHost();
  const timezone = calendarScope?.timezone ?? 'UTC';
  const [active, enable] = useInboxWriting<boolean>(source, 'checkCalendar', false);
  const [date, setDate] = useInboxWriting<string>(source, 'checkDate', dayInZone(timezone, Date.now()));
  const [start, setStart] = useInboxWriting<string>(source, 'checkStart', '');
  const [end, setEnd] = useInboxWriting<string>(source, 'checkEnd', '');
  const identity = JSON.stringify([epoch, scopeVersion, reviewId, revision, timezone, date, start, end, active]);
  const [result, show] = useState<{ identity: string; value: WindowResult }>();
  const [reading, mark] = useState(false);
  const current = result?.identity === identity ? result.value : undefined;
  const flight = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    show(undefined); mark(false);
    return () => { flight.current?.abort(); };
  }, [identity]);
  async function check() {
    if (!calendarScope || reading || busy) return;
    const controller = new AbortController();
    flight.current = controller;
    mark(true); show(undefined);
    try {
      const parsed = mailTimeSchema.safeParse({ date, start, end, timezone });
      if (!parsed.success) throw Error('Choose a day and both times.');
      const range = calendarRangeSchema.parse(mailRange(parsed.data));
      const state = await createCalendarSync(epoch, calendarScope.deviceId).read(range, controller.signal);
      if (!controller.signal.aborted) show({ identity, value: inspectMailTime(parsed.data, state, Date.now()) });
    } catch {
      if (!controller.signal.aborted) show({ identity, value: { message: 'Could not check this time. Open Calendar to refresh the selected day.', overlaps: [] } });
    } finally { if (!controller.signal.aborted) mark(false); }
  }
  return <>
    {staleReply && <p role="alert">The original message or account changed. Keep editing and review the current recipients before sending.</p>}
    {calendarScope && <div className="mail-time">
      <button type="button" aria-expanded={active} disabled={busy} onClick={() => enable(!active)}>
        <CalendarDays size={17}/>{active ? 'Remove Time Check' : 'Check A Time'}</button>
      {active && <div className="mail-time-editor">
        <p>Check the time in your reply against selected calendars. This does not edit your message or reserve a slot.</p>
        <fieldset disabled={busy}>
          <legend>{timezone.replaceAll('_', ' ')}</legend>
          <label>Date<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
          <label>Start<input type="time" value={start} onChange={e => setStart(e.target.value)}/></label>
          <label>End<input type="time" value={end} onChange={e => setEnd(e.target.value)}/></label>
        </fieldset>
        <button type="button" disabled={busy || reading || !start || !end || !date} onClick={() => void check()}>
          {reading ? 'Checking…' : current ? 'Check Again' : 'Check Calendar'}</button>
        {current && <div className="mail-time-result" role="status" data-clear={!!current.checked}>
          <strong>{current.message}</strong>
          {current.overlaps.slice(0, 5).map((item, i) => <p key={i}>{item}</p>)}
          {current.overlaps.length > 5 && <p>And {current.overlaps.length - 5} more</p>}
          {current.next && <p>Next · {new Date(current.next.start).toLocaleTimeString(undefined, { timeZone: timezone, hour: 'numeric', minute: '2-digit' })} · {current.next.title}</p>}
          {current.checked && <p>Nova will check the saved calendar again before sending.</p>}
        </div>}
      </div>}
    </div>}
    <div className="mail-review-target">
      <strong>To</strong> {recipients.to.join(', ') || 'See copies above'}
      {!!recipients.cc.length && <span> · {recipients.cc.length} Cc</span>}
      {!!recipients.bcc.length && <span> · {recipients.bcc.length} Bcc</span>}
      {current?.checked && <div>Checked · {date} · {start}–{end} · {timezone.replaceAll('_', ' ')}</div>}
    </div>
    <button type="button" disabled={busy || staleReply || (active && !current?.checked)}
      className="dc-mail-delivery-confirm" onClick={() => confirm(active ? current?.checked : undefined)}>{label}</button>
  </>;
}
